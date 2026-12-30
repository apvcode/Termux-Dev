import fs from 'fs';
import net from 'net';
import path from 'path';
import { controlPipe, remoteDir } from './store.js';
import type { RtEvent } from './runtime.js';
import { plainBlock } from '../core/plain-text.js';
import { MediaRef, mediaForPath, mediaFromResult, publicMedia, readMediaChunk } from './media.js';
import { setPhoneAttached } from '../tools/send-file.js';
import { isCredentialStore, isSecretFile } from '../permissions/guard.js';
import { isPathInsideRoot } from '../core/win-proc.js';

/** True when [file] is [folder] itself or under it, with symlinks followed (a link out of the folder is not in it). */
function insideFolder(folder: string, file: string): boolean {
  try {
    const root = fs.realpathSync(folder);
    const real = fs.realpathSync(file);
    return isPathInsideRoot(root, real);
  } catch { return false; }
}

/** The same socket `devx remote` talks to the host over (see control.ts; this file avoids loading the host itself). */
function controlPath(): string {
  if (process.platform === 'win32') return controlPipe();
  return path.join(remoteDir(), 'control.sock');
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters)` : text);
const TOOL_RESULT_CAP = 6000;
const TOOL_ARGS_CAP = 1500;
const BG_NOTE_MARK = '[devx · background tasks]';
const ACTIVE_PLAN_NOTE_MARK = '[devx · active plan]';

export interface TerminalChatState {
  id: string;
  title: string;
  cwd: string;
  model: string;
  provider?: string;
  plan: boolean;
  yolo: boolean;
  extra: boolean;
  /** What the model of this chat can do with reasoning, and where it stands (see core/reasoning.ts). */
  effort: { supported: boolean; levels: string[]; level: string | null; alwaysOn: boolean };
  cost: number;
  costEstimated: boolean;
  ctxUsed: number;
  ctxLimit: number;
}

export interface TerminalLinkOptions {
  /** The chat as the phone draws it. */
  items: () => any[];
  state: () => TerminalChatState;
}

/** A dangerous change a phone asked for: it is done only when the person here says yes. */
export interface ConfirmQuestion {
  id: number;
  kind: string;
  title: string;
  lines: string[];
  from: string;
}

/**
 * The terminal's side of a shared chat. While a host (`devx remote start`) runs, the terminal tells it which chat it works in
 * and passes on what the agent does; a phone that opens that chat sees it live, and what the phone writes arrives here as if it
 * had been typed. Without a host nothing happens: this keeps trying quietly, and costs nothing.
 */
export class TerminalLink {
  /** A message from the phone: it is answered as soon as the agent is free (or joins the turn that runs). */
  private inbox: string[] = [];
  /** Phone messages the agent has taken but not yet echoed: the echo says "queued_taken" for them. */
  private taken: string[] = [];
  private socket: net.Socket | null = null;
  private retry: NodeJS.Timeout | null = null;
  private closed = false;
  private registered: { id: string; title: string } | null = null;
  private running = false;
  private mirroring = false;
  private live = { text: '', reasoning: '', tools: new Map<string, RtEvent>(), startedAt: 0 };
  /** The pictures and files this chat handed to the phone (by id), so that it can fetch their bytes piece by piece. */
  private media = new Map<string, MediaRef>();

  /** Called when the phone sends a message while the prompt waits (the prompt is closed so that the message is taken up). */
  onWake: (() => void) | null = null;
  /** The phone answered the plan card: "go" (work starts), "compact" (the talk is shortened, then work starts) or "edit". */
  onPlan: ((choice: string) => void) | null = null;
  /** The phone pressed stop. */
  onStop: (() => void) | null = null;
  /** A phone asked for something dangerous (an MCP server, an API key): the person here answers, see [takeConfirm]. */
  onConfirm: (() => void) | null = null;
  /** The phone changes how this chat works (plan or agent mode, approvals, the model, the reasoning effort): done here, on this screen. */
  onControl: ((what: string, value: any, reply: (ok: boolean, err?: string) => void) => void) | null = null;
  /** Fired when this CLI attached to an already-running host session in live mirror mode. */
  onMirrorAttach: ((info: { id: string; running: boolean }) => void) | null = null;
  /** Fired for each live event coming from the mirrored host worker. */
  onMirrorEvent: ((e: RtEvent) => void) | null = null;
  /** Fired for live call transcript lines belonging to this terminal session. */
  onCallTranscript: ((ev: { callId: string; speaker: string; text: string; line: string }) => void) | null = null;
  private confirms: ConfirmQuestion[] = [];

  isMirroring(): boolean { return this.mirroring; }

  sendMirrorMessage(text: string): void {
    if (!this.mirroring) return;
    this.write({ t: 'mirror_send', text });
  }

  stopMirror(): void {
    if (!this.mirroring) return;
    this.write({ t: 'mirror_stop' });
  }

  constructor(private opts: TerminalLinkOptions) {}

  start(): void { this.connect(); }

  /** Retries connecting immediately if not currently connected (used when `devx serve` is discovered). */
  reconnectNow(): void {
    if (this.closed || this.socket) return;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    this.connect();
  }

  close(): void {
    this.closed = true;
    setPhoneAttached(false);
    if (this.retry) clearTimeout(this.retry);
    this.socket?.destroy();
    this.socket = null;
  }

  private connect(): void {
    if (this.closed || this.socket) return;
    const socket = net.connect(controlPath());
    let buf = '';
    socket.setEncoding('utf8');
    socket.once('connect', () => {
      this.socket = socket;
      // A phone can reach this chat: send_file is worth offering to the model (before this, there was nobody to send to).
      setPhoneAttached(true);
      // A link to a host must never keep the terminal alive on its own.
      socket.unref();
      if (this.registered) this.hello(this.registered.id, this.registered.title);
    });
    socket.on('data', (d: string) => {
      buf += d;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (raw.trim()) { try { this.onHost(JSON.parse(raw)); } catch {} }
      }
    });
    const lost = () => {
      if (this.socket === socket) { this.socket = null; setPhoneAttached(false); }
      socket.destroy();
      if (!this.closed && !this.retry) this.retry = setTimeout(() => { this.retry = null; this.connect(); }, 8000);
      this.retry?.unref();
    };
    socket.on('error', lost);
    socket.on('close', lost);
  }

  private write(msg: object): void {
    if (this.socket && !this.socket.destroyed) this.socket.write(JSON.stringify(msg) + '\n');
  }

  private hello(id: string, title: string): void {
    this.mirroring = false;
    const s = this.opts.state();
    this.write({ t: 'hello', id, cwd: s.cwd, title });
    this.pushState();
  }

  /** The chat the terminal is in now (call it often: it only says something when the chat changed). A chat with no message yet stays private. */
  sync(id: string, title: string, hasMessages: boolean): void {
    if (!hasMessages) return;
    if (this.registered?.id === id && this.registered.title === title) return;
    const idChanged = this.registered?.id !== id;
    this.registered = { id, title };
    if (idChanged) this.hello(id, title);
    else this.pushState();
  }

  pushState(): void {
    if (this.mirroring) return;
    const s = this.opts.state();
    this.event({
      e: 'state', id: s.id, title: s.title, cwd: s.cwd, running: this.running, plan: s.plan, yolo: s.yolo, extra: s.extra,
      model: s.model, provider: s.provider ?? '', effort: s.effort ?? { supported: false, levels: [], level: null, alwaysOn: false },
      cost: s.cost, costEstimated: s.costEstimated, ctx: { used: s.ctxUsed, limit: s.ctxLimit }, trusted: true, mcpPending: 0, queued: this.inbox.length, terminal: true,
    });
  }

  private onHost(msg: any): void {
    if (msg.t === 'hello_ack') {
      this.mirroring = msg.mode === 'mirror';
      if (this.mirroring) {
        this.running = !!msg.running;
        this.onMirrorAttach?.({ id: String(msg.id ?? ''), running: !!msg.running });
      }
      return;
    }
    if (msg.t === 'mirror_ev' && msg.e) {
      if (msg.e.e === 'turn_start') this.running = true;
      if (msg.e.e === 'turn_end') {
        this.running = false;
        this.mirroring = false;
      }
      this.onMirrorEvent?.(msg.e);
      return;
    }
    if (msg.t === 'call_transcript') {
      this.onCallTranscript?.({
        callId: String(msg.callId ?? ''),
        speaker: String(msg.speaker ?? 'system'),
        text: plainBlock(msg.text ?? ''),
        line: plainBlock(msg.line ?? ''),
      });
      return;
    }
    if (msg.t === 'send') {
      // The words are a phone's: a terminal would read an escape sequence in them as a command (a cleared screen, a card that
      // looks like devx's own), so they arrive as plain text, line breaks and all (see core/plain-text.ts).
      const text = plainBlock(msg.text).trim();
      if (!text) return;
      this.inbox.push(text);
      if (this.running) this.event({ e: 'queued', n: this.inbox.length, text: text.slice(0, 200) });
      this.onWake?.();
    } else if (msg.t === 'stop') {
      this.onStop?.();
    } else if (msg.t === 'plan') {
      // A plan waits for the person here; the phone's answer is the same answer as a word typed at the keyboard.
      const choice = String(msg.choice ?? '');
      if (choice === 'go' || choice === 'compact' || choice === 'edit') this.onPlan?.(choice);
    } else if (msg.t === 'control') {
      // The person on the phone set a mode, a model or an effort: the terminal applies it (the chat there shows the change).
      const done = (ok: boolean, err?: string) => {
        this.write({ t: 'reply', id: msg.id, ok, r: { ok }, err: ok ? undefined : err });
        this.pushState();
      };
      if (!this.onControl) return done(false, 'This chat is open in a terminal: change that there.');
      try { this.onControl(String(msg.what ?? ''), msg, done); } catch (err: any) { done(false, err?.message ?? 'failed'); }
    } else if (msg.ev === 'confirm-request') {
      // The host shows the question to every terminal in this chat; the first answer ends it for all.
      this.confirms.push({ id: Number(msg.id), kind: String(msg.kind ?? ''), title: String(msg.title ?? ''), lines: Array.isArray(msg.lines) ? msg.lines.map(String) : [], from: String(msg.from ?? '') });
      this.onConfirm?.();
    } else if (msg.ev === 'confirm-done') {
      // Answered somewhere else (or nobody did): it is not asked here anymore.
      this.confirms = this.confirms.filter((q) => q.id !== Number(msg.id));
    } else if (msg.t === 'ask') {
      const reply = (ok: boolean, r?: any, err?: string) => this.write({ t: 'reply', id: msg.id, ok, r, err });
      try {
        if (msg.what === 'snapshot') {
          const limit = Number(msg.limit) > 0 ? Number(msg.limit) : 120;
          const all = this.opts.items();
          reply(true, {
            e: 'snapshot', state: this.stateEvent(), items: all.slice(-limit), more: Math.max(0, all.length - limit),
            live: this.running ? { text: this.live.text, reasoning: clip(this.live.reasoning, 20000), tools: [...this.live.tools.values()], perm: null, ask: null, plan: null, startedAt: this.live.startedAt } : null,
          });
        } else if (msg.what === 'info') {
          reply(true, { state: this.stateEvent(), usage: {}, context: {} });
        } else if (msg.what === 'file') {
          this.filePiece(msg).then((chunk) => reply(true, chunk), (err: any) => reply(false, undefined, err?.message ?? 'failed'));
        } else if (msg.what === 'mediaResolve') {
          reply(true, { items: this.resolvePaths(Array.isArray(msg.paths) ? msg.paths : []) });
        } else reply(false, undefined, 'unknown');
      } catch (err: any) { reply(false, undefined, err?.message ?? 'failed'); }
    }
  }

  /** A piece of a file this chat made for the phone: the bytes come from the disk at that offset, never whole. */
  private async filePiece(msg: any): Promise<any> {
    const ref = this.media.get(String(msg.file ?? ''));
    if (!ref) throw new Error('That file is not part of this chat.');
    return readMediaChunk(ref, Number(msg.offset ?? 0), Number(msg.len ?? 1024 * 1024));
  }

  /**
   * A picture or file the agent named by its path in an answer (a devx-image card): it is registered and the phone may fetch it.
   * Only what this chat showed, or a file of its folder, and never a secret (a key, a .env): the phone is not a way out for those.
   */
  private resolvePaths(paths: string[]): any[] {
    const cwd = this.opts.state().cwd;
    return paths.slice(0, 12).map((p) => {
      const ref = mediaForPath(String(p), cwd);
      if (!ref) return { path: String(p), error: 'not a file that can be shown' };
      const known = this.media.has(ref.id);
      const real = (() => { try { return fs.realpathSync(ref.path); } catch { return ref.path; } })();
      if (!known && (isCredentialStore(real) || isSecretFile(real))) return { path: String(p), error: 'a secret file is not shown to a phone' };
      if (!known && !insideFolder(cwd, ref.path)) return { path: String(p), error: 'only a file of this chat\'s folder can be shown' };
      this.media.set(ref.id, ref);
      return { path: String(p), ...publicMedia(ref) };
    });
  }

  private stateEvent(): any {
    const s = this.opts.state();
    return {
      e: 'state', id: s.id, title: s.title, cwd: s.cwd, running: this.running, plan: s.plan, yolo: s.yolo, extra: s.extra,
      model: s.model, provider: s.provider ?? '', effort: s.effort ?? { supported: false, levels: [], level: null, alwaysOn: false },
      cost: s.cost, costEstimated: s.costEstimated, ctx: { used: s.ctxUsed, limit: s.ctxLimit }, trusted: true, mcpPending: 0, queued: this.inbox.length, terminal: true,
    };
  }

  // ───────────────────────── the phone's messages ─────────────────────────

  /** Words for the prompt as if they were typed here (an answer the phone gave that the prompt must see). */
  inject(text: string): void {
    const words = plainBlock(text).trim();
    if (!words) return;
    this.inbox.push(words);
    this.onWake?.();
  }

  hasPending(): boolean { return this.inbox.length > 0; }

  /** The question of a phone that waits for a yes, if any (it is asked again while it is not answered). */
  nextConfirm(): ConfirmQuestion | undefined { return this.confirms[0]; }

  /** The answer of the person here; the host gives it to the phone, or to another terminal that was faster. */
  answerConfirm(id: number, ok: boolean): void {
    this.confirms = this.confirms.filter((q) => q.id !== id);
    this.write({ cmd: 'confirm-decision', qid: id, ok });
  }

  /** The first message from the phone (the prompt answers it as if it had been typed). */
  takeFirst(): string | undefined { return this.inbox.shift(); }

  /** All of them, for the turn that runs: they join it like messages typed meanwhile. */
  takeAll(): string[] {
    const all = this.inbox.splice(0);
    this.taken.push(...all);
    return all;
  }

  // ───────────────────────── what the agent does ─────────────────────────

  event(e: RtEvent): void {
    if (this.mirroring) return;
    this.write({ t: 'event', e });
  }

  /** A turn begins; [userText] is what started it (a message typed here, or one the phone sent). */
  turnStart(userText?: string): void {
    this.running = true;
    this.live = { text: '', reasoning: '', tools: new Map(), startedAt: Date.now() };
    this.event({ e: 'turn_start', at: this.live.startedAt });
    if (userText) {
      const clean = userText.split('\n\n--- Attached Files ---')[0].slice(0, 4000);
      if (clean.startsWith(ACTIVE_PLAN_NOTE_MARK)) {
        // Silent reminder injected to preserve prompt cache.
      } else if (clean.startsWith(BG_NOTE_MARK)) {
        this.event({ e: 'note', kind: 'bg', text: clean.slice(BG_NOTE_MARK.length).trim() });
      } else {
        this.event({ e: 'user', text: clean, files: [], images: 0 });
      }
    }
    this.pushState();
  }

  /** One event of the agent (the same ones the terminal draws). */
  agentEvent(event: any): void {
    switch (event.type) {
      case 'reasoning_delta': this.live.reasoning += event.delta; this.event({ e: 'reasoning', d: event.delta }); break;
      case 'text_delta': this.live.text += event.delta; this.event({ e: 'text', d: event.delta }); break;
      case 'text': this.live.text += event.content; this.event({ e: 'text', d: event.content }); break;
      case 'tool_start': {
        // What was said before a tool is a finished paragraph.
        this.live.text = '';
        this.live.reasoning = '';
        const ev: RtEvent = { e: 'tool_start', id: event.id, name: event.name, desc: event.actionDesc, args: clip(String(event.argsRaw ?? ''), TOOL_ARGS_CAP) };
        this.live.tools.set(event.id, ev);
        this.event(ev);
        // A question is answered at the keyboard of the terminal.
        if (event.name === 'ask_questions') this.event({ e: 'note', text: 'The assistant asks a question: it is answered in the terminal.' });
        break;
      }
      case 'tool_end': {
        this.live.tools.delete(event.id);
        this.event({ e: 'tool_end', id: event.id, name: event.name, result: clip(String(event.result ?? ''), TOOL_RESULT_CAP), size: String(event.result ?? '').length });
        // A file the agent handed over (send_file) or a picture it looked at is offered to the phone as a card.
        const ref = mediaFromResult(event.name, String(event.result ?? ''), this.opts.state().cwd);
        if (ref) { this.media.set(ref.id, ref); this.event({ e: 'media', ...publicMedia(ref) }); }
        break;
      }
      case 'user_message': {
        const text = String(event.content ?? '').split('\n\n--- Attached Files ---')[0].slice(0, 4000);
        const at = this.taken.indexOf(text);
        if (at >= 0) { this.taken.splice(at, 1); this.event({ e: 'queued_taken', text: text.slice(0, 400) }); }
        else if (text.startsWith(ACTIVE_PLAN_NOTE_MARK)) break;
        else if (text.startsWith(BG_NOTE_MARK)) { this.event({ e: 'note', kind: 'bg', text: text.slice(BG_NOTE_MARK.length).trim() }); }
        else this.event({ e: 'user', text, files: [], images: 0 });
        break;
      }
      case 'background_note': {
        const noteText = String(event.content ?? '');
        if (noteText.startsWith(ACTIVE_PLAN_NOTE_MARK)) break;
        this.event({ e: 'note', kind: 'bg', text: noteText.replace(/^\[devx · background tasks\]\s*/i, '').trim() });
        break;
      }
      case 'reconnecting': this.event({ e: 'reconnecting', attempt: event.attempt, max: event.maxAttempts, reason: event.reason }); break;
      case 'reconnected': this.event({ e: 'reconnected' }); break;
      case 'system': this.event({ e: 'system', text: event.message }); break;
      case 'error': this.event({ e: 'error', text: event.message, fatal: event.isFatal }); break;
    }
  }

  turnEnd(info: { ms: number; tools: number; cost: number; aborted: boolean; failed?: string | null }): void {
    this.running = false;
    this.taken = [];
    this.event({ e: 'turn_end', ms: info.ms, cost: info.cost, tools: info.tools, tokensOut: 0, tokensIn: 0, aborted: info.aborted, failed: info.failed ?? null });
    this.pushState();
  }
}
