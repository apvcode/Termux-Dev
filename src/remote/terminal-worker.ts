import type { Worker } from './host.js';
import type { RtEvent } from './runtime.js';

/**
 * A chat that lives in a terminal (`devx` in a shell), seen by the host as a session like any other. The terminal does the
 * work; the host only passes things along: the phone's messages go to the terminal, what the terminal's agent does comes back
 * as the same events a background session would give. So one chat, with one history, is on both screens.
 */
export class TerminalWorker implements Worker {
  onEvent: (e: RtEvent) => void = () => {};
  onRpc: (method: string, params: any) => Promise<any> = async () => ({});
  onExit: () => void = () => {};
  onMirrorSend: (text: string) => void = () => {};
  onMirrorStop: () => void = () => {};
  /** The terminal says whether its agent is working: the phone's messages join the turn or start one. */
  running = false;

  /** Writes a raw control/event message straight to this terminal socket (used in mirror mode). */
  sendRaw(msg: object): void {
    this.send(msg);
  }

  private next = 0;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

  /** [send] writes one message to the terminal. */
  constructor(private send: (msg: object) => void, readonly meta: { id: string; cwd: string; title: string }) {}

  /** A line from the terminal. */
  handle(msg: any): void {
    if (msg.t === 'event' && msg.e) {
      if (msg.e.e === 'turn_start') this.running = true;
      if (msg.e.e === 'turn_end') this.running = false;
      if (msg.e.e === 'state' && typeof msg.e.running === 'boolean') this.running = msg.e.running;
      this.onEvent(msg.e);
    } else if (msg.t === 'reply' && typeof msg.id === 'number') {
      const w = this.waiting.get(msg.id);
      if (w) { this.waiting.delete(msg.id); clearTimeout(w.timer); msg.ok ? w.resolve(msg.r) : w.reject(new Error(msg.err || 'failed')); }
    } else if (msg.t === 'mirror_send') {
      const text = String(msg.text ?? '').trim();
      if (text) this.onMirrorSend(text);
    } else if (msg.t === 'mirror_stop') {
      this.onMirrorStop();
    }
  }

  private ask(what: string, params: object = {}, timeoutMs = 10_000): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('The terminal does not answer.')); }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
      // The id goes last: a parameter of its own (the id of a file card) must not stand in for the id of the question.
      this.send({ t: 'ask', what, ...params, id });
    });
  }

  /** Asks the terminal to change something about the chat; the terminal says how it went. */
  private control(what: string, value: object): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('The terminal does not answer.')); }, 20_000);
      this.waiting.set(id, { resolve, reject, timer });
      this.send({ t: 'control', id, what, ...value });
    });
  }

  async call(m: string, p: any = {}): Promise<any> {
    switch (m) {
      case 'snapshot': return this.ask('snapshot', { limit: p?.limit });
      case 'send': {
        const queued = this.running;
        this.send({ t: 'send', text: String(p?.text ?? ''), queued });
        return { queued };
      }
      // The mode, the model and the reasoning are the terminal's own: it is asked, and the answer says what it did.
      case 'mode': return this.control('mode', { plan: p?.plan, yolo: p?.yolo, extra: p?.extra });
      case 'model': return this.control('model', { provider: p?.provider, model: p?.model });
      case 'effort': return this.control('effort', { level: p?.level ?? null });
      case 'orchestra': return this.control('orchestra', p ?? {});
      case 'subagents': return this.ask('subagents');
      case 'subagentInspect': return this.ask('subagentInspect', { id: String(p?.id ?? '') });
      case 'subagentSend': return this.control('subagentSend', { id: String(p?.id ?? ''), message: String(p?.message ?? '') });
      case 'subagentStop': return this.control('subagentStop', { id: String(p?.id ?? '') });
      case 'plan': this.send({ t: 'plan', id: String(p?.id ?? ''), choice: String(p?.choice ?? '') }); return { ok: true };
      // The files of this chat: the terminal keeps them and hands out the pieces (the same way a session of its own does).
      // `file`, not `id`: the id of the question is its own, and two `id`s would overwrite each other.
      case 'file': return this.ask('file', { file: String(p?.id ?? ''), offset: Number(p?.offset ?? 0), len: Number(p?.len ?? 1024 * 1024) }, 120_000);
      case 'mediaResolve': return this.ask('mediaResolve', { paths: Array.isArray(p?.paths) ? p.paths : [] }, 20_000);
      case 'stop': this.send({ t: 'stop' }); return {};
      case 'profile': return {};
      case 'busy': return { running: this.running, background: false };
      case 'close': return {};
      case 'commands': return [];
      case 'expand': return { text: null };
      case 'tasks': return [];
      case 'info': return this.ask('info');
      default: throw new Error('This chat is open in the terminal: change that there.');
    }
  }

  kill(): void {
    // The terminal is not ours to stop; its connection simply ends.
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(new Error('closed')); }
    this.waiting.clear();
  }
}
