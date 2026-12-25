import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { RemoteHost, PairRequest, ConfirmRequest, ConfirmAnswer } from './host.js';
import { controlPipe, remoteDir } from './store.js';
import { TerminalWorker } from './terminal-worker.js';
import { DEVX_VERSION } from '../core/types.js';

/** Where `devx remote ...` talks to the running host: a socket that only this user can open. */
export function controlPath(dir = remoteDir()): string {
  if (process.platform === 'win32') return controlPipe(dir);
  return path.join(dir, 'control.sock');
}

type Line = { id?: number; cmd?: string; ev?: string; ok?: boolean; r?: any; err?: string; [k: string]: any };

const MAX_LINE_BUF = 1 * 1024 * 1024;

function lines(socket: net.Socket, onLine: (l: Line) => void): void {
  let buf = '';
  socket.setEncoding('utf8');
  socket.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (raw.length > MAX_LINE_BUF) {
        buf = '';
        socket.destroy(new Error('control line exceeded maximum size'));
        return;
      }
      if (raw.trim()) { try { onLine(JSON.parse(raw)); } catch {} }
    }
    if (buf.length > MAX_LINE_BUF) {
      buf = '';
      socket.destroy(new Error('control line exceeded maximum size'));
    }
  });
}

const write = (socket: net.Socket, msg: Line) => { if (!socket.destroyed) socket.write(JSON.stringify(msg) + '\n'); };

// ───────────────────────── the host side ─────────────────────────

export interface ServeControlOptions {
  hasExtraDeciders?: () => boolean;
  getServeInfo?: () => any;
  onConfirmBroadcast?: (
    req: { id: number; kind: string; title: string; lines: string[]; from: string },
    resolve: (ok: boolean) => boolean,
  ) => void;
  onConfirmDone?: (id: number, ok: boolean) => void;
  onSettingsUpdated?: () => void;
}

export function serveControl(host: RemoteHost, onStop: () => void, dir = remoteDir(), opts?: ServeControlOptions): net.Server {
  const sock = controlPath(dir);
  if (process.platform !== 'win32') { try { fs.unlinkSync(sock); } catch {} }
  let pairing: { socket: net.Socket; decide: ((ok: boolean) => void) | null } | null = null;
  // The terminals that work in a chat (their `hello` registered it): a dangerous wish of a phone is shown to all of them.
  const terminals = new Set<net.Socket>();
  // One question at a time: the first terminal that answers decides, and nobody answering for a minute is a "timeout".
  let pendingConfirm: { id: number; decide: ((a: ConfirmAnswer) => void) | null } | null = null;
  let nextConfirmId = 1;

  // A phone that tries several ways at once (each address, the relay) asks once, not once per way.
  const asking = new Map<string, Promise<boolean>>();
  host.onPairRequest = (r: PairRequest) => {
    const known = asking.get(r.did);
    if (known) return known;
    const answer = new Promise<boolean>((resolve) => {
      if (!pairing || pairing.socket.destroyed) return resolve(false);
      if (pairing.decide) return resolve(false);
      const p = pairing;
      const timer = setTimeout(() => p.decide?.(false), 120_000);
      timer.unref();
      p.decide = (ok) => {
        clearTimeout(timer);
        p.decide = null;
        resolve(ok);
      };
      write(p.socket, { ev: 'pair-request', did: r.did, name: r.name, sas: r.sas, via: r.via });
    });
    asking.set(r.did, answer);
    void answer.finally(() => setTimeout(() => asking.delete(r.did), 5000).unref());
    return answer;
  };

  host.onConfirmRequest = (r: ConfirmRequest) => {
    // A second question while one waits: the person answers one thing at a time, so this one is turned down. It is not a "no"
    // by the person (saying so would be a lie): the phone is told that the computer is busy with another question.
    if (pendingConfirm) return Promise.resolve<ConfirmAnswer>('busy');
    const id = nextConfirmId++;
    const sockets = [...terminals].filter((s) => !s.destroyed);
    const hasExtra = !!opts?.hasExtraDeciders?.();
    if (sockets.length === 0 && !hasExtra) return Promise.resolve<ConfirmAnswer>('nobody');
    return new Promise<ConfirmAnswer>((resolve) => {
      const decide = (answer: ConfirmAnswer) => {
        if (!pendingConfirm || pendingConfirm.id !== id) return;
        pendingConfirm = null;
        clearTimeout(timer);
        for (const s of sockets) write(s, { ev: 'confirm-done', id, ok: answer === 'yes' });
        opts?.onConfirmDone?.(id, answer === 'yes');
        resolve(answer);
      };
      const timer = setTimeout(() => decide('timeout'), 60_000);
      timer.unref();
      pendingConfirm = { id, decide };
      for (const s of sockets) write(s, { ev: 'confirm-request', id, kind: r.kind, title: r.title, lines: r.lines, from: r.from });
      opts?.onConfirmBroadcast?.({ id, kind: r.kind, title: r.title, lines: r.lines, from: r.from }, (ok) => {
        if (!pendingConfirm || pendingConfirm.id !== id) return false;
        decide(ok ? 'yes' : 'no');
        return true;
      });
    });
  };

  const status = () => ({
    pid: process.pid,
    version: DEVX_VERSION,
    name: host.store.settings.name,
    hostId: host.hostId,
    uptime: host.uptime(),
    port: host.directPort(),
    addresses: host.lanAddresses(),
    relay: host.relayStatus(),
    devices: host.store.listDevices().map((d) => ({ did: d.did, name: d.name, addedAt: d.addedAt, lastSeen: d.lastSeen })),
    connected: host.connectedDevices(),
    sessions: host.openSessions(),
    settings: host.store.settings,
    reachability: host.phoneBridge.checkReachability(),
  });

  const server = net.createServer((socket) => {
    // A terminal that works in a chat: its messages are the events of that chat, and the phone's go back to it.
    let terminal: TerminalWorker | null = null;
    socket.on('close', () => {
      terminals.delete(socket);
      if (terminal) {
        host.phoneBridge.cancelCallForSession(terminal.meta.id, 'cancelled_by_pc');
        host.detachTerminal(terminal);
      }
      terminal = null;
      if (pairing?.socket === socket) { pairing.decide?.(false); pairing = null; }
      // The last terminal that could have answered is gone: the waiting phone is told now, not after a minute.
      if (terminals.size === 0 && !opts?.hasExtraDeciders?.()) pendingConfirm?.decide?.('nobody');
    });
    lines(socket, (msg) => {
      if (msg.t === 'hello') {
        // A new hello on the same line means the terminal moved to another chat.
        if (terminal) host.detachTerminal(terminal);
        terminal = new TerminalWorker((m) => write(socket, m as Line), { id: String(msg.id), cwd: String(msg.cwd ?? ''), title: String(msg.title ?? '') });
        const res = host.attachTerminal(terminal);
        write(socket, { t: 'hello_ack', id: msg.id, mode: res.mode, running: res.running });
        terminals.add(socket);
        return;
      }
      if (msg.t && terminal) return terminal.handle(msg);
      const reply = (ok: boolean, r?: any, err?: string) => write(socket, { id: msg.id, ok, r, err });
      try {
        switch (msg.cmd) {
          case 'status': return reply(true, status());
          case 'serve-info': {
            const info = opts?.getServeInfo?.() ?? null;
            return reply(!!info, info ?? undefined, info ? undefined : 'Serve info is not ready yet.');
          }
          case 'pair': {
            const info = host.beginPairing();
            if (pairing && pairing.socket !== socket) {
              pairing.decide?.(false);
            }
            pairing = { socket, decide: null };
            return reply(true, { uri: info.uri, expiresAt: info.expiresAt });
          }
          case 'pair-decision':
            if (pairing?.socket === socket) pairing.decide?.(msg.ok === true);
            return reply(true);
          case 'confirm-decision': {
            if (!pendingConfirm || Number(msg.qid) !== pendingConfirm.id) return reply(false, undefined, 'No question is waiting.');
            pendingConfirm.decide?.(msg.ok === true ? 'yes' : 'no');
            return reply(true);
          }
          case 'revoke': {
            const d = host.store.removeDevice(String(msg.device ?? ''));
            if (d) host.kick(d.did);
            return reply(!!d, d ? { name: d.name } : undefined, d ? undefined : 'No such device.');
          }
          case 'clear-devices': {
            for (const d of host.store.listDevices()) {
              host.kick(d.did);
            }
            host.store.clearAll();
            return reply(true);
          }
          case 'rename': {
            host.store.settings.name = String(msg.name ?? '').trim().slice(0, 40) || host.store.settings.name;
            host.store.saveSettings();
            return reply(true);
          }
          case 'patch-settings': {
            const s = host.store.settings;
            if (typeof msg.allowPhoneMessages === 'boolean') s.allowPhoneMessages = msg.allowPhoneMessages;
            if (typeof msg.allowPhoneCalls === 'boolean') s.allowPhoneCalls = msg.allowPhoneCalls;
            if (typeof msg.defaultPhoneDid === 'string') s.defaultPhoneDid = msg.defaultPhoneDid.trim().slice(0, 128);
            if (typeof msg.phoneCooldownSec === 'number' && Number.isFinite(msg.phoneCooldownSec)) {
              s.phoneCooldownSec = Math.max(0, Math.min(600, Math.round(msg.phoneCooldownSec)));
            }
            if (typeof msg.maxCallDurationSec === 'number' && Number.isFinite(msg.maxCallDurationSec)) {
              s.maxCallDurationSec = Math.max(30, Math.min(900, Math.round(msg.maxCallDurationSec)));
            }
            host.store.saveSettings();
            host.broadcastPhoneSettingsChanged();
            opts?.onSettingsUpdated?.();
            return reply(true, { settings: s, reachability: host.phoneBridge.checkReachability() });
          }
          case 'phone-check': {
            return reply(true, host.phoneBridge.checkReachability(typeof msg.did === 'string' ? msg.did : undefined));
          }
          case 'phone-message': {
            const sid = String(msg.sessionId || 'cli');
            void host.phoneBridge.sendMessage(sid, msg.params ?? {}).then(
              (r) => reply(true, r),
              (err: any) => reply(false, undefined, err?.message ?? String(err)),
            );
            return;
          }
          case 'phone-call': {
            const sid = String(msg.sessionId || 'cli');
            void host.phoneBridge.callPhone(sid, msg.params ?? {}).then(
              (r) => reply(true, r),
              (err: any) => reply(false, undefined, err?.message ?? String(err)),
            );
            return;
          }
          case 'phone-call-end': {
            void host.phoneBridge.endCall(msg.callId, typeof msg.reason === 'string' ? msg.reason : 'agent_done').then(
              (r) => reply(true, r),
              (err: any) => reply(false, undefined, err?.message ?? String(err)),
            );
            return;
          }
          case 'phone-call-cancel': {
            const sid = String(msg.sessionId || 'cli');
            host.phoneBridge.cancelCallForSession(sid, typeof msg.reason === 'string' ? msg.reason : 'cancelled_by_pc');
            return reply(true, { ok: true });
          }
          case 'stop': reply(true); return void setTimeout(onStop, 100);
          default: return reply(false, undefined, `Unknown command ${msg.cmd}`);
        }
      } catch (err: any) {
        reply(false, undefined, err.message);
      }
    });
    socket.on('error', () => {});
  });
  server.listen(sock, () => { if (process.platform !== 'win32') { try { fs.chmodSync(sock, 0o600); } catch {} } });
  return server;
}

// ───────────────────────── the side of `devx remote ...` ─────────────────────────

export class ControlClient {
  private next = 0;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; cleanupAbort?: () => void }>();
  onEvent: (l: Line) => void = () => {};
  onClose: () => void = () => {};

  private constructor(private socket: net.Socket) {
    lines(socket, (l) => {
      if (typeof l.id === 'number') {
        const w = this.waiting.get(l.id);
        if (w) {
          this.waiting.delete(l.id);
          clearTimeout(w.timer);
          w.cleanupAbort?.();
          l.ok ? w.resolve(l.r) : w.reject(new Error(l.err || 'failed'));
        }
      } else if (l.ev) this.onEvent(l);
    });
    socket.on('close', () => {
      for (const w of this.waiting.values()) {
        clearTimeout(w.timer);
        w.cleanupAbort?.();
        w.reject(new Error('closed'));
      }
      this.waiting.clear();
      this.onClose();
    });
  }

  /** Connects to the running host, or null when none is running. */
  static connect(dir = remoteDir()): Promise<ControlClient | null> {
    return new Promise((resolve) => {
      const socket = net.connect(controlPath(dir));
      socket.once('connect', () => resolve(new ControlClient(socket)));
      socket.once('error', () => resolve(null));
    });
  }

  call(cmd: string, args: object = {}, timeoutMs = 15_000, signal?: AbortSignal): Promise<any> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        return reject(new Error(`control command "${cmd}" aborted`));
      }
      const id = ++this.next;
      const onAbort = () => {
        if (!this.waiting.delete(id)) return;
        clearTimeout(timer);
        reject(new Error(`control command "${cmd}" aborted`));
      };
      const cleanupAbort = signal ? () => signal.removeEventListener('abort', onAbort) : undefined;
      const timer = setTimeout(() => {
        if (!this.waiting.delete(id)) return;
        cleanupAbort?.();
        reject(new Error(`control command "${cmd}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      this.waiting.set(id, { resolve, reject, timer, cleanupAbort });
      write(this.socket, { id, cmd, ...args });
    });
  }

  close(): void { this.socket.destroy(); }
}
