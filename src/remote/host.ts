import crypto from 'crypto';
import fs from 'fs/promises';
import fsSync from 'fs';
import os from 'os';
import path from 'path';
import { fork, ChildProcess } from 'child_process';
import { fileURLToPath } from 'url';
import { DEVX_VERSION } from '../core/types.js';
import type { TerminalWorker } from './terminal-worker.js';
import { SessionManager } from '../core/session.js';
import { clearChatIndexCache, loadChatIndex, searchEntries } from '../core/chat-search.js';
import { ALL_PROVIDERS } from '../cli/providers.js';
import { addCustomProvider, checkBaseUrl, customProviders, removeCustomProvider } from '../core/custom-providers.js';
import { anthropicOnlyModels, formatFromBaseUrl, refreshFormats } from '../core/formats.js';
import { effectiveReasoning } from '../core/reasoning.js';
import { detectExternalAgents, getExternalAgentUsage, isExternalAgentProvider, listExternalAgentModels } from '../acp/index.js';
import { hostIdOf } from './crypto.js';
import { Link, Peer, acceptLink } from './secure.js';
import { DirectServer, listenDirect } from './links.js';
import { RelayHost } from './relay.js';
import { RemoteStore } from './store.js';
import { CONFIG_PATH, patchGlobalConfig } from './config.js';
import type { RtEvent } from './runtime.js';
import { RELAY_MEDIA_CHUNK_BYTES } from './media.js';
import { createWorkerApi } from './worker-api.js';
import { plainLine } from '../core/plain-text.js';
import { expandTilde, isPathInsideRoot, killProcessTree, normalizePathForCompare } from '../core/win-proc.js';
import { writeFileAtomic } from '../core/atomic-file.js';
import {
  isDeletableProjectRel,
  isWritableProjectRel,
  PROJECT_WRITE_MAX_BYTES,
  projectInfo,
  readProjectFile,
} from '../core/project-context.js';
import * as gitBrowser from './git-browser.js';
import { PhoneBridge, type ConnectedPhoneSnapshot } from './phone-bridge.js';

// ───────────────────────── workers ─────────────────────────

/** One running session, wherever it lives (a child process; in tests, this process). */
export interface Worker {
  call(m: string, p?: any, timeoutMs?: number): Promise<any>;
  notify?: (msg: any) => void;
  onEvent: (e: RtEvent) => void;
  onRpc: (method: string, params: any) => Promise<any>;
  onExit: () => void;
  kill(): void;
}

export type WorkerFactory = (cwd: string) => Promise<Worker>;

const workerEntry = () => {
  const raw = process.env.DEVX_WORKER_ENTRY || fileURLToPath(new URL('./worker-main.js', import.meta.url));
  return process.platform === 'win32' ? raw.replace(/^\\\\\?\\/, '') : raw;
};

export const spawnProcessWorker: WorkerFactory = (cwd) => new Promise((resolve, reject) => {
  const proc: ChildProcess = fork(workerEntry(), [], {
    cwd,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env: { ...process.env, DEVX_REMOTE_WORKER: '1' },
    windowsHide: true,
  } as any);
  let stderrBuf = '';
  if (proc.stderr) {
    proc.stderr.on('data', (chunk: Buffer | string) => {
      if (!ready && stderrBuf.length < 2048) {
        stderrBuf += String(chunk).slice(0, 2048 - stderrBuf.length);
      }
    });
  }
  let next = 0;
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  const safeSend = (m: any) => { try { if (proc.connected) proc.send(m); } catch {} };
  const w: Worker = {
    onEvent: () => {}, onRpc: async () => { throw new Error('no host'); }, onExit: () => {},
    notify: (msg: any) => safeSend(msg),
    call: (m, p, timeoutMs = 60_000) => new Promise((res, rej) => {
      if (!proc.connected) return rej(new Error('the session process is gone'));
      const id = ++next;
      const timer = setTimeout(() => { waiting.delete(id); rej(new Error(`${m}: no answer`)); }, timeoutMs);
      waiting.set(id, { resolve: res, reject: rej, timer });
      try { proc.send({ id, m, p }); } catch (e) { clearTimeout(timer); waiting.delete(id); rej(e); }
    }),
    kill: () => { killProcessTree(proc.pid, proc, false); },
  };
  let ready = false;
  proc.on('message', (msg: any) => {
    if (msg?.ready) {
      ready = true;
      proc.stderr?.resume();
      return resolve(w);
    }
    if (msg?.ev) return w.onEvent(msg.ev);
    if (typeof msg?.rpc === 'number') {
      w.onRpc(msg.m, msg.p).then(
        (r) => safeSend({ rpcRes: msg.rpc, ok: true, r }),
        (e) => safeSend({ rpcRes: msg.rpc, ok: false, err: e?.message ?? String(e) }),
      );
      return;
    }
    if (typeof msg?.id === 'number') {
      const c = waiting.get(msg.id);
      if (!c) return;
      waiting.delete(msg.id);
      clearTimeout(c.timer);
      msg.ok ? c.resolve(msg.r) : c.reject(new Error(msg.err));
    }
  });
  proc.on('exit', () => {
    for (const c of waiting.values()) { clearTimeout(c.timer); c.reject(new Error('the session process ended')); }
    waiting.clear();
    if (!ready) {
      const detail = stderrBuf.trim();
      reject(new Error(detail ? `the session process did not start: ${detail}` : 'the session process did not start'));
    }
    w.onExit();
  });
  proc.on('error', (e) => { if (!ready) reject(e); });
});

/** For tests: a session that runs in this process with a fake model. */
export function inProcessWorkerFactory(providerFactory: (config: any, light?: boolean) => any): WorkerFactory {
  return async () => {
    const w: Worker = { onEvent: () => {}, onRpc: async () => '', onExit: () => {}, call: async () => ({}), kill: () => {} };
    const api = createWorkerApi({ emit: (e) => w.onEvent(e), rpc: (m, p) => w.onRpc(m, p), providerFactory });
    w.call = (m, p) => api.call(m, p ?? {});
    return w;
  };
}

const EVENT_HISTORY_MAX = 500;

export interface PeerChannel {
  send(msg: any): void;
  close(): void;
  link?: { kind: string };
}

export type PeerClientType = 'phone' | 'cli' | 'desktop';

interface OpenSession {
  worker: Worker;
  id: string;
  cwd: string;
  seq: number;
  history: Array<{ n: number; e: RtEvent }>;
  peers: Set<PeerCtx>;
  lastActive: number;
  /** Something was sent in it (or it is an old chat): a new chat nobody has written in is not kept. */
  used: boolean;
  /** A permission, a question or a plan waits for an answer (orange on the phone). */
  pending: Set<string>;
  /** The chat runs in a terminal; the host only passes things along. */
  terminal?: boolean;
  /** Terminal CLI viewers attached in live mirror mode while a host worker is actively running. */
  mirrors?: Set<TerminalWorker>;
  /** Deltas waiting to be sent: many small pieces of text become one message every few milliseconds. */
  batch: { e: 'text' | 'reasoning'; d: string } | null;
  flush: NodeJS.Timeout | null;
  /** Coalesced latest `tool_gen` progress event waiting for its ~180 ms throttle window. */
  pendingToolGen: RtEvent | null;
  toolGenTimer: NodeJS.Timeout | null;
  state: RtEvent | null;
}

export interface PeerCtx {
  peer: PeerChannel;
  did: string;
  name: string;
  clientType: PeerClientType;
  trusted: boolean;
  connectedAt: number;
  /** What the phone says about its owner and capabilities. */
  profile: {
    name?: string;
    memory?: boolean;
    allowMessages?: boolean;
    allowCalls?: boolean;
    asrReady?: boolean;
    wakeConfigured?: boolean;
    ttsCodec?: string;
    protocolVersion?: number;
  };
  attached: Set<OpenSession>;
  rpcWaiting: Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>;
}

interface Upload {
  uid: string;
  name: string;
  mime: string;
  size: number;
  file: string;
  got: number;
  owner: string;
  at: number;
  /** The same file sent again after a break comes to these bytes: the pieces already on the disk are kept. */
  key: string;
  /** Serializes concurrent upload.chunk calls for the same upload. */
  chain?: Promise<unknown>;
}

/** Words a phone puts on the screen of the terminal: one line of plain text, no escape or control characters (see core/plain-text.ts). */
const clean = (s: unknown, max = 200): string => plainLine(s, max);

/** A path the prompt of a terminal takes as an attachment: `@/a/b.txt`, or `@"/a/b c.txt"` for a path with odd characters. */
export const atMention = (file: string): string => (/^[A-Za-z0-9_\-./\u0400-\u04FF]+$/.test(file) ? `@${file}` : `@"${file}"`);

// A phone sends what a person attached: a film, an archive of a project, a backup. Five gigabytes, piece by piece.
const MAX_UPLOAD = 5 * 1024 * 1024 * 1024;
const MAX_CONCURRENT_UPLOADS = 8;
/** Free space kept for the rest of the system when a file comes in: a full disk breaks everything else too. */
const UPLOAD_RESERVE = 256 * 1024 * 1024;
/** An upload that nobody continues for this long is dropped (and its bytes with it). */
const UPLOAD_IDLE_MS = 30 * 60_000;
const IDLE_WORKER_MS = 10 * 60_000;
/**
 * What the phone gets when the person at this computer did not say yes. Three kinds of "no", told apart so the phone can say
 * which one happened: nobody there, nobody answering for a minute, a plain no.
 */
const REFUSED_NO = 'Not allowed: the person at the computer said no.';
const REFUSED_NOBODY = 'Not allowed: no devx terminal is open in this chat, so nobody answered.';
const REFUSED_TIMEOUT = 'Not allowed: nobody answered at the computer within a minute.';
const REFUSED_BUSY = 'Not allowed: the computer is already asking the person something else.';
/** A chat that lives in a terminal is steered there: the host only passes words along (see terminal-worker.ts). */
const TERMINAL_ONLY = 'This chat is open in the terminal: change that there.';

export interface HostOptions {
  workerFactory?: WorkerFactory;
  log?: (line: string) => void;
  /** Brokers by id or full address; the phone is told the ids (see relay.ts). */
  brokers?: Array<number | string>;
  /** Port 0 picks a free one (tests). */
  port?: number;
  bindHost?: string;
  /** Start direct WS and MQTT relay listeners in `start()` (default: true). */
  remote?: boolean;
  /** Optional handler for trusted local-client RPCs (`serve.*`, `confirm.decision`, etc.). */
  onLocalRpc?: (ctx: PeerCtx, method: string, params: any) => Promise<{ handled: boolean; result?: any }>;
  /** Optional handler for peer RPCs from paired phones (e.g. `sync.peer.*`). */
  onPeerRpc?: (ctx: PeerCtx, method: string, params: any) => Promise<{ handled: boolean; result?: any }>;
  /** Optional handler for RPCs initiated by session child workers (e.g. `workspace.studio.*`). */
  onWorkerRpc?: (method: string, params: any, sessionCtx?: { hasUntrustedPeer?: boolean }) => Promise<{ handled: boolean; result?: any }>;
  /** Optional getter returning whether Workspace Studio is enabled for new/running workers. */
  getStudioEnabled?: () => boolean;
  getComputerUseState?: () => { connected: boolean; enabled: boolean; chatVisionEnabled: boolean };
  onComputerUsePeek?: () => Promise<{ ok: boolean; mime?: string; dataBase64?: string; cursor?: { x: number; y: number }; error?: string }>;
  onComputerUseHint?: (hint: { x: number; y: number; text?: string }) => Promise<{ ok: boolean; error?: string }>;
}

export interface PairInfo {
  uri: string;
  expiresAt: number;
}

export interface PairRequest {
  did: string;
  name: string;
  sas: string;
  via: Link['kind'];
}

/** What a phone wants to do on this computer that needs a "yes" from the person at a terminal. */
export interface ConfirmRequest {
  /** Short name of the kind: `mcp`, `provider`, `trust`. */
  kind: 'mcp' | 'provider' | 'trust';
  /** One line: what is about to happen. */
  title: string;
  /** The details worth a look (the command, the address). Never the key itself. */
  lines: string[];
  /** The phone that asked. */
  from: string;
}

/**
 * What the person at the computer answered: a "yes", a "no", nobody there, nobody in a minute, or a question that was already
 * waiting (one question at a time, so the second wish of a phone is turned down without pretending the person said no).
 */
export type ConfirmAnswer = 'yes' | 'no' | 'nobody' | 'timeout' | 'busy';

/** The program that holds the phones' connections and the sessions they work in. */
export class RemoteHost {
  readonly store: RemoteStore;
  readonly phoneBridge: PhoneBridge;
  private phoneConnectWaiters = new Set<{ targetDid?: string; resolve: (snap: ConnectedPhoneSnapshot | null) => void; timer: NodeJS.Timeout }>();
  private opts: HostOptions;
  private direct: DirectServer | null = null;
  private relay: RelayHost | null = null;
  private peers = new Set<PeerCtx>();
  private sessions = new Set<OpenSession>();
  private uploads = new Map<string, Upload>();
  private tokens = new Map<string, number>();
  private modelsCache = new Map<string, { models: Array<{ id: string; name: string; context: number | null; viaAnthropic?: boolean; effort?: { supported: boolean; levels: string[]; alwaysOn: boolean } }>; at: number }>();
  private reaper: NodeJS.Timeout | null = null;
  private startedAt = Date.now();
  private workerFactory: WorkerFactory;
  /** Who decides about a new phone (the terminal that ran `devx remote pair`). Nobody: refuse. */
  onPairRequest: (r: PairRequest) => Promise<boolean> = async () => false;
  /**
   * Who decides about a dangerous change a paired phone asks for (a program that becomes an MCP server, an API key in the
   * config). Nobody at a terminal: `nobody`. Without it the phone's request fails.
   */
  onConfirmRequest: (r: ConfirmRequest) => Promise<ConfirmAnswer> = async () => 'nobody';
  /** Something changed that the screens of `devx remote` may want to show. */
  onChange: () => void = () => {};

  constructor(store: RemoteStore, opts: HostOptions = {}) {
    this.store = store;
    this.opts = opts;
    this.workerFactory = opts.workerFactory ?? spawnProcessWorker;
    this.phoneBridge = new PhoneBridge({
      getSettings: () => this.store.settings,
      getPairedCount: () => this.store.listDevices().length,
      connectedPhoneProfiles: () => this.connectedPhoneProfiles(),
      isWakeConfigured: () => this.isWakeConfigured(),
      triggerWakePush: (kind, sessionId) => this.triggerWakePush(kind, sessionId),
      waitForPhoneConnect: (targetDid, timeoutMs) => this.waitForPhoneConnect(targetDid, timeoutMs),
      sendPeerRpc: (did, method, params, timeoutMs) => this.sendPeerRpc(did, method, params, timeoutMs),
      sendPeerGlobal: (did, event) => this.sendPeerGlobal(did, event),
      broadcastLocal: (event) => this.broadcastLocal(event),
      onMessageReplyToSession: (sessionId, text) => {
        const s = this.byId(sessionId);
        if (s && text) {
          void s.worker.call('send', { text: `[Phone reply] ${text}`, files: [] }).catch(() => null);
        }
      },
      onCallTranscript: (sessionId, entry) => {
        const s = this.byId(sessionId);
        if (!s || !entry.text) return;
        const line = entry.speaker === 'agent'
          ? `Агент: ${entry.text}`
          : entry.speaker === 'user'
            ? `Вы: ${entry.text}`
            : entry.text;
        this.send(s, { e: 'note', kind: 'call', text: line });
        void s.worker.call('recordCallTranscript', { line }).catch(() => null);
        if (s.terminal) {
          (s.worker as any).sendRaw?.({ t: 'call_transcript', callId: entry.callId, speaker: entry.speaker, text: entry.text, line });
        }
      },
    });
    try {
      const raw = JSON.parse(fsSync.readFileSync(path.join(this.store.dir, 'marks.json'), 'utf8'));
      for (const [id, kind] of Object.entries<any>(raw)) if (kind === 'unread' || kind === 'error') this.marks.set(id, kind);
    } catch {}
  }

  /**
   * What each chat tells the phone: "unread" (the agent finished and nobody has looked), "error" (the provider failed).
   * Kept in a small file, so that it survives the host. A chat that waits for an answer is "ask" while it is open.
   */
  private marks = new Map<string, 'unread' | 'error'>();

  private setMark(id: string, kind: 'unread' | 'error' | null): void {
    if (!id || (this.marks.get(id) ?? null) === kind) return;
    if (kind) this.marks.set(id, kind); else this.marks.delete(id);
    try { fsSync.writeFileSync(path.join(this.store.dir, 'marks.json'), JSON.stringify(Object.fromEntries(this.marks)), { mode: 0o600 }); } catch {}
    this.broadcastGlobal({ e: 'sessions' });
  }

  private statusOf(id: string): 'unread' | 'error' | 'ask' | null {
    const mark = this.marks.get(id);
    if (mark === 'error') return 'error';
    const open = [...this.sessions].find((x) => x.id === id);
    if (open && open.pending.size > 0) return 'ask';
    return mark ?? null;
  }

  /** How many chats want a look: the number on the phone's button. */
  private attention() {
    const ids = new Set<string>([...this.marks.keys(), ...[...this.sessions].filter((x) => x.pending.size > 0).map((x) => x.id)]);
    let unread = 0, ask = 0, error = 0;
    for (const id of ids) { const st = this.statusOf(id); if (st === 'unread') unread++; else if (st === 'ask') ask++; else if (st === 'error') error++; }
    return { unread, ask, error, total: unread + ask + error };
  }

  private log(line: string) { this.opts.log?.(line); }

  get hostId(): string { return hostIdOf(this.store.identity.pub); }

  // ───────────────────────── life ─────────────────────────

  async start(): Promise<{ port: number }> {
    await this.cleanupOrphanedUploads();
    if (this.opts.remote !== false) {
      await this.enableRemote();
    }
    this.reaper = setInterval(() => void this.reapIdle(), 60_000);
    this.reaper.unref();
    return { port: this.direct?.port ?? 0 };
  }

  private async cleanupOrphanedUploads(): Promise<void> {
    const uploadsRoot = path.join(this.store.dir, 'uploads');
    const entries = await fs.readdir(uploadsRoot).catch(() => [] as string[]);
    for (const name of entries) {
      if (this.uploads.has(name)) continue;
      await fs.rm(path.join(uploadsRoot, name), { recursive: true, force: true }).catch(() => {});
    }
  }

  /** Starts the remote phone listeners (direct WS + MQTT relay) if they are not running yet. */
  async enableRemote(): Promise<{ port: number }> {
    if (this.direct || this.relay) return { port: this.direct?.port ?? 0 };
    const onLink = (link: Link) => acceptLink(link, this.hooks());
    const port = this.opts.port ?? this.store.settings.port;
    // The port is taken (another devx, or a host that is still shutting down): take the next one, so that
    // the QR code never points at somebody else's listener. The relay works regardless.
    for (const candidate of [port, port + 1, port + 2, port + 3, 0]) {
      try {
        this.direct = await listenDirect(candidate, (link) => onLink(link), this.opts.bindHost);
        if (candidate !== port) this.log(`port ${port} is taken: listening on ${this.direct.port}`);
        break;
      } catch (err: any) {
        this.log(`direct listener failed on port ${candidate}: ${err.message}`);
        if (err?.code !== 'EADDRINUSE') break;
      }
    }
    const brokers = this.opts.brokers ?? (this.store.settings.relay ? this.store.settings.brokers : []);
    if (brokers.length > 0) {
      this.relay = new RelayHost(this.hostId, (link) => onLink(link), (line) => this.log(line));
      this.relay.start(brokers);
    }
    return { port: this.direct?.port ?? 0 };
  }

  isRemoteActive(): boolean {
    return !!this.direct || !!this.relay;
  }

  async stop(): Promise<void> {
    if (this.reaper) clearInterval(this.reaper);
    for (const p of this.peers) p.peer.close();
    await this.relay?.stop();
    await this.direct?.close();
    for (const s of this.sessions) {
      this.clearSessionTimers(s);
      void s.worker.call('close').catch(() => null);
      setTimeout(() => s.worker.kill(), 500).unref();
    }
    this.sessions.clear();
  }

  /** Stops remote phone listeners/sessions and clears paired devices while preserving saved agent sessions. */
  async wipeAllSessionsAndRemote(): Promise<{ sessions: number; devices: number }> {
    for (const s of [...this.sessions]) {
      this.clearSessionTimers(s);
      try {
        void s.worker.call('close').catch(() => null);
        s.worker.kill();
      } catch {}
    }
    this.sessions.clear();
    this.marks.clear();
    this.tokens.clear();
    for (const u of this.uploads.values()) {
      void fs.rm(path.dirname(u.file), { recursive: true, force: true }).catch(() => {});
    }
    this.uploads.clear();

    for (const p of [...this.peers]) {
      if (p.clientType === 'phone') {
        try { p.peer.close(); } catch {}
      }
    }
    try { await this.relay?.stop(); } catch {}
    this.relay = null;
    try { await this.direct?.close(); } catch {}
    this.direct = null;
    for (const w of [...this.phoneConnectWaiters]) {
      clearTimeout(w.timer);
      w.resolve(null);
    }
    this.phoneConnectWaiters.clear();
    this.phoneBridge.cancelAll('reset');

    const devices = this.store.clearAll();
    clearChatIndexCache();
    this.broadcastGlobal({ e: 'sessions' });
    this.broadcastLocal({ e: 'remote.devices', devices: [] });
    return { sessions: 0, devices };
  }

  private hooks() {
    return {
      identity: this.store.identity,
      devices: this.store.devices,
      checkToken: (t: Buffer) => this.tokenValid(t),
      consumeToken: (t: Buffer) => void this.tokens.delete(t.toString('hex')),
      askPair: (r: PairRequest & { pub: Buffer }) => this.onPairRequest({ did: r.did, name: r.name, sas: r.sas, via: r.via }),
      addDevice: (d: any) => { this.store.addDevice(d); this.onChange(); },
      hostInfo: () => this.hostInfo(),
      onPeer: (peer: Peer) => this.attachPeer(peer),
      log: (line: string) => this.log(line),
    };
  }

  hostInfo() {
    return { name: this.store.settings.name, os: `${os.platform()} ${os.arch()}`, version: DEVX_VERSION, home: os.homedir(), hostId: this.hostId, protocol: 1, addresses: this.lanAddresses() };
  }

  // ───────────────────────── pairing ─────────────────────────

  lanAddresses(): string[] {
    const port = this.direct?.port ?? this.store.settings.port;
    const out: string[] = [];
    for (const list of Object.values(os.networkInterfaces())) {
      for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) out.push(`${i.address}:${port}`);
    }
    return out;
  }

  beginPairing(): PairInfo {
    const token = crypto.randomBytes(16);
    const expiresAt = Date.now() + 5 * 60_000;
    this.tokens.set(token.toString('hex'), expiresAt);
    const payload = {
      v: 1,
      hp: this.store.identity.pub.toString('base64url'),
      t: token.toString('base64url'),
      n: this.store.settings.name,
      a: this.lanAddresses(),
      r: this.opts.brokers?.filter((b): b is number => typeof b === 'number') ?? (this.store.settings.relay ? this.store.settings.brokers : []),
    };
    return { uri: `devx1:${Buffer.from(JSON.stringify(payload)).toString('base64url')}`, expiresAt };
  }

  private tokenValid(t: Buffer): boolean {
    const exp = this.tokens.get(t.toString('hex'));
    if (!exp) return false;
    if (exp < Date.now()) { this.tokens.delete(t.toString('hex')); return false; }
    return true;
  }

  // ───────────────────────── peers ─────────────────────────

  private attachPeer(peer: Peer): void {
    // Defensive guard: if a fresh direct LAN link was just established for this phone, don't let a lagging relay handshake replace it.
    if (peer.link.kind === 'relay') {
      const freshDirect = [...this.peers].find(
        (old) => old.clientType === 'phone' && old.did === peer.did && old.peer.link?.kind === 'direct' && Date.now() - old.connectedAt < 4000,
      );
      if (freshDirect) {
        try { peer.close(); } catch {}
        this.log(`dropped lagging relay socket for ${peer.name} (fresh direct active)`);
        return;
      }
    }
    // Replace any existing zombie sockets for the same device ID so RPCs (calls/messages) always target the live link.
    for (const old of [...this.peers]) {
      if (old.clientType === 'phone' && old.did === peer.did) {
        this.peers.delete(old);
        for (const s of old.attached) {
          s.peers.delete(old);
        }
        old.attached.clear();
        for (const w of old.rpcWaiting.values()) {
          clearTimeout(w.timer);
          w.reject(new Error('replaced by newer connection'));
        }
        old.rpcWaiting.clear();
        try { old.peer.close(); } catch {}
        this.log(`replaced stale phone socket: ${old.name}`);
      }
    }
    const ctx: PeerCtx = {
      peer, did: peer.did, name: peer.name, clientType: 'phone', trusted: false, connectedAt: Date.now(),
      profile: {}, attached: new Set(), rpcWaiting: new Map(),
    };
    this.peers.add(ctx);
    this.store.touch(peer.did, true);
    this.log(`phone connected: ${peer.name} via ${peer.link.kind}`);
    this.onChange();
    peer.onMessage = (msg) => void this.onMessage(ctx, msg);
    peer.onClose = () => {
      if (!this.peers.has(ctx)) return;
      this.peers.delete(ctx);
      this.store.touch(ctx.did, true);
      for (const s of ctx.attached) {
        s.peers.delete(ctx);
        if (s.peers.size > 0) void s.worker.call('profile', this.profileFor(s)).catch(() => null);
        this.dropIfEmpty(s);
      }
      for (const w of ctx.rpcWaiting.values()) { clearTimeout(w.timer); w.reject(new Error('the phone disconnected')); }
      if (![...this.peers].some((p) => p.did === ctx.did && p.clientType === 'phone')) {
        this.phoneBridge.handlePhoneDisconnected(ctx.did);
      }
      this.log(`phone left: ${ctx.name}`);
      this.onChange();
    };
  }

  /** Attaches a trusted local client (`cli` or `desktop`) connected over `devx serve` loopback WebSocket. */
  attachLocalPeer(peer: PeerChannel, meta: { id: string; clientType: 'cli' | 'desktop'; name: string }) {
    const ctx: PeerCtx = {
      peer, did: meta.id, name: meta.name, clientType: meta.clientType, trusted: true, connectedAt: Date.now(),
      profile: {}, attached: new Set(), rpcWaiting: new Map(),
    };
    this.peers.add(ctx);
    this.log(`local ${meta.clientType} connected: ${meta.name}`);
    this.onChange();
    return {
      ctx,
      onMessage: (msg: any) => this.onMessage(ctx, msg),
      onClose: () => {
        this.peers.delete(ctx);
        for (const s of ctx.attached) {
          s.peers.delete(ctx);
          if (s.peers.size > 0) void s.worker.call('profile', this.profileFor(s)).catch(() => null);
          this.dropIfEmpty(s);
        }
        for (const w of ctx.rpcWaiting.values()) { clearTimeout(w.timer); w.reject(new Error('the client disconnected')); }
        this.log(`local ${meta.clientType} left: ${meta.name}`);
        this.onChange();
      },
    };
  }

  /** Disconnects a phone that was removed. */
  kick(did: string): void {
    for (const p of [...this.peers]) if (p.did === did) p.peer.close();
  }

  connectedDevices(): Array<{ did: string; name: string; via: string }> {
    return [...this.peers]
      .filter((p) => p.clientType === 'phone')
      .map((p) => ({ did: p.did, name: p.name, via: p.peer.link?.kind ?? 'relay' }));
  }

  connectedPhoneProfiles(): ConnectedPhoneSnapshot[] {
    const devs = new Map(this.store.listDevices().map((d) => [d.did, d]));
    return [...this.peers]
      .filter((p) => p.clientType === 'phone')
      .map((p) => ({
        did: p.did,
        name: p.name,
        via: p.peer.link?.kind ?? 'relay',
        lastSeen: devs.get(p.did)?.lastSeen ?? p.connectedAt,
        profile: { ...p.profile },
      }));
  }

  isWakeConfigured(): boolean {
    return Boolean(this.readPushUrl());
  }

  async triggerWakePush(kind: 'call' | 'message', sessionId: string): Promise<boolean> {
    if (!this.readPushUrl()) return false;
    await this.sendWakePush(kind, sessionId);
    return true;
  }

  private notifyPhoneConnected(ctx: PeerCtx): void {
    if (ctx.clientType !== 'phone') return;
    const snap: ConnectedPhoneSnapshot = {
      did: ctx.did,
      name: ctx.name,
      via: ctx.peer.link?.kind ?? 'relay',
      lastSeen: Date.now(),
      profile: { ...ctx.profile },
    };
    for (const w of [...this.phoneConnectWaiters]) {
      if (!w.targetDid || w.targetDid === ctx.did) {
        this.phoneConnectWaiters.delete(w);
        clearTimeout(w.timer);
        w.resolve(snap);
      }
    }
  }

  waitForPhoneConnect(targetDid?: string, timeoutMs = 20_000): Promise<ConnectedPhoneSnapshot | null> {
    const existing = this.connectedPhoneProfiles().find((p) =>
      (!targetDid || p.did === targetDid)
      && (p.profile.protocolVersion !== undefined || p.profile.allowMessages !== undefined || p.profile.allowCalls !== undefined)
    );
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve) => {
      const waiter = {
        targetDid,
        resolve,
        timer: setTimeout(() => {
          this.phoneConnectWaiters.delete(waiter);
          resolve(null);
        }, timeoutMs),
      };
      waiter.timer.unref?.();
      this.phoneConnectWaiters.add(waiter);
    });
  }

  sendPeerRpc(did: string, method: string, params: any, timeoutMs = 15_000): Promise<any> {
    const ctx = [...this.peers]
      .filter((p) => p.did === did && p.clientType === 'phone')
      .sort((a, b) => b.connectedAt - a.connectedAt)[0];
    if (!ctx) return Promise.reject(new Error('Phone is not connected.'));
    return new Promise((resolve, reject) => {
      const id = crypto.randomBytes(4).toString('hex');
      const timer = setTimeout(() => {
        ctx.rpcWaiting.delete(id);
        reject(new Error(`${method}: phone did not answer in time`));
      }, timeoutMs);
      timer.unref?.();
      ctx.rpcWaiting.set(id, { resolve, reject, timer });
      ctx.peer.send({ k: 'rpc', id, m: method, p: params });
    });
  }

  sendPeerGlobal(did: string, event: RtEvent): boolean {
    const ctx = [...this.peers]
      .filter((p) => p.did === did && p.clientType === 'phone')
      .sort((a, b) => b.connectedAt - a.connectedAt)[0];
    if (!ctx) return false;
    ctx.peer.send({ k: 'g', e: event });
    return true;
  }

  broadcastPhoneSettingsChanged(): void {
    for (const s of this.sessions) {
      if (s.peers.size > 0) void s.worker.call('profile', this.profileFor(s)).catch(() => null);
    }
  }

  connectedClients(): Array<{ id: string; type: PeerClientType; name: string; connectedAt: number; via: string }> {
    return [...this.peers].map((p) => ({
      id: p.did,
      type: p.clientType,
      name: p.name,
      connectedAt: p.connectedAt,
      via: p.peer.link?.kind ?? 'local-ws',
    }));
  }

  openSessions(): Array<{ id: string; cwd: string; running: boolean; peers: number; title?: string }> {
    return [...this.sessions].map((s) => ({ id: s.id, cwd: s.cwd, running: !!s.state?.running, peers: s.peers.size, title: s.state?.title }));
  }

  async hasActiveWork(): Promise<boolean> {
    for (const s of [...this.sessions]) {
      if (s.terminal || s.state?.running || s.pending.size > 0) return true;
      const busy = await s.worker
        .call('busy', {}, 5000)
        .catch(() => ({ running: false, background: false, planWaiting: false, subagents: false }));
      if (busy.running || busy.background || busy.planWaiting || busy.subagents) return true;
    }
    return false;
  }

  relayStatus() { return this.relay?.status() ?? []; }
  directPort(): number { return this.direct?.port ?? 0; }
  uptime(): number { return Date.now() - this.startedAt; }

  private async onMessage(ctx: PeerCtx, msg: any): Promise<void> {
    if (!ctx.trusted && this.store.touch(ctx.did)) {
      this.onChange();
    }
    if (msg.k === 'rpc.res') {
      const w = ctx.rpcWaiting.get(msg.id);
      if (w) { ctx.rpcWaiting.delete(msg.id); clearTimeout(w.timer); msg.ok ? w.resolve(msg.r) : w.reject(new Error(msg.err || 'failed')); }
      return;
    }
    if (msg.k !== 'req' || typeof msg.id !== 'number' || typeof msg.m !== 'string') return;
    try {
      const r = await this.handle(ctx, msg.m, msg.p ?? {});
      ctx.peer.send({ k: 'res', id: msg.id, ok: true, r });
    } catch (err: any) {
      ctx.peer.send({ k: 'res', id: msg.id, ok: false, err: err?.message ?? String(err) });
    }
  }

  // ───────────────────────── requests ─────────────────────────

  private async handle(ctx: PeerCtx, m: string, p: any): Promise<any> {
    if (ctx.trusted && this.opts.onLocalRpc) {
      const local = await this.opts.onLocalRpc(ctx, m, p);
      if (local.handled) return local.result;
    }
    if (this.opts.onPeerRpc) {
      const peer = await this.opts.onPeerRpc(ctx, m, p);
      if (peer.handled) return peer.result;
    }
    switch (m) {
      case 'hello': {
        ctx.profile = {
          name: typeof p.name === 'string' ? plainLine(p.name, 60) : undefined,
          memory: p.memory === true,
          allowMessages: p.allowMessages === true,
          allowCalls: p.allowCalls === true,
          asrReady: p.asrReady === true,
          wakeConfigured: p.wakeConfigured === true,
          ttsCodec: typeof p.ttsCodec === 'string' ? plainLine(p.ttsCodec, 16) : undefined,
          protocolVersion: typeof p.protocolVersion === 'number' ? p.protocolVersion : undefined,
        };
        for (const s of ctx.attached) void s.worker.call('profile', this.profileFor(s)).catch(() => null);
        this.notifyPhoneConnected(ctx);
        this.onChange();
        return { host: this.hostInfo(), sessions: this.openSessions() };
      }
      case 'profile.update': {
        ctx.profile = {
          ...ctx.profile,
          ...(typeof p.name === 'string' ? { name: plainLine(p.name, 60) } : {}),
          ...(typeof p.memory === 'boolean' ? { memory: p.memory } : {}),
          ...(typeof p.allowMessages === 'boolean' ? { allowMessages: p.allowMessages } : {}),
          ...(typeof p.allowCalls === 'boolean' ? { allowCalls: p.allowCalls } : {}),
          ...(typeof p.asrReady === 'boolean' ? { asrReady: p.asrReady } : {}),
          ...(typeof p.wakeConfigured === 'boolean' ? { wakeConfigured: p.wakeConfigured } : {}),
          ...(typeof p.ttsCodec === 'string' ? { ttsCodec: plainLine(p.ttsCodec, 16) } : {}),
          ...(typeof p.protocolVersion === 'number' ? { protocolVersion: p.protocolVersion } : {}),
        };
        for (const s of ctx.attached) void s.worker.call('profile', this.profileFor(s)).catch(() => null);
        this.notifyPhoneConnected(ctx);
        this.onChange();
        return { ok: true };
      }
      case 'phone.message.reply':
        return this.phoneBridge.handleMessageReply(ctx.did, p);
      case 'call.accept':
        return this.phoneBridge.handleCallAccept(p);
      case 'call.decline':
        return this.phoneBridge.handleCallDecline(p);
      case 'call.playback_done':
        return this.phoneBridge.handleCallPlaybackDone(p);
      case 'call.transcript':
        return this.phoneBridge.handleCallTranscript(p);
      case 'call.end':
        return this.phoneBridge.handleCallEndFromPhone(p);
      case 'call.audio.get':
        return this.phoneBridge.getCallAudioChunk(p, ctx.peer.link?.kind === 'relay');
      case 'sessions.list': return this.listSessions(p);
      case 'attention': return this.attention();
      case 'session.open': return this.openSession(ctx, p);
      case 'session.detach': {
        const s = this.byId(p.s);
        if (s) {
          s.peers.delete(ctx);
          ctx.attached.delete(s);
          if (s.peers.size > 0) void s.worker.call('profile', this.profileFor(s)).catch(() => null);
          this.dropIfEmpty(s);
        }
        return {};
      }
      case 'session.delete': return this.deleteSession(String(p.id));
      case 'session.rename': {
        const id = String(p.id ?? p.s ?? '');
        const title = plainLine(p.title, 200);
        if (!title) return {};
        const open = this.byId(id);
        if (open) {
          await open.worker.call('rename', { title });
        } else if (id) {
          await SessionManager.updateMeta(id, { title });
        }
        clearChatIndexCache();
        this.broadcastGlobal({ e: 'sessions' });
        return {};
      }
      case 'session.pin': {
        const id = String(p.id ?? p.s ?? '');
        const pinned = Boolean(p.pinned);
        const open = this.byId(id);
        if (open) {
          await open.worker.call('pin', { pinned });
        } else if (id) {
          await SessionManager.updateMeta(id, { pinned });
        }
        clearChatIndexCache();
        this.broadcastGlobal({ e: 'sessions' });
        return {};
      }
      case 'dirs.list': return this.listDirs(ctx, p.path);
      case 'models.list': return this.listModels(p.provider, p?.force === true);
      case 'models.listAll': return this.listAllModels(p?.force === true);
      case 'providers.list': return this.listProviders();
      case 'subscriptions.list': return { subscriptions: detectExternalAgents(p?.force === true) };
      case 'subscriptions.usage': {
        const force = p?.force === true;
        if (typeof p?.provider === 'string' && p.provider) {
          const id = p.provider.trim();
          const res = await getExternalAgentUsage(id, force);
          return { usage: { [id]: res } };
        }
        const installed = detectExternalAgents(false).filter((a) => a.installed);
        const entries = await Promise.all(installed.map(async (a) => [a.id, await getExternalAgentUsage(a.id, force)] as const));
        return { usage: Object.fromEntries(entries) };
      }
      case 'provider.add': {
        const name = String(p.name ?? '').trim();
        // What cannot be added is not worth a question at the computer: the person is asked about things that will happen.
        const url = checkBaseUrl(String(p.baseUrl ?? ''));
        if (!url.ok) throw new Error(url.reason === 'scheme' ? 'The address must start with http:// or https://' : 'The address is not valid.');
        if (!name) throw new Error('Give the provider a name.');
        await this.guard(ctx, {
          kind: 'provider',
          title: `Add the provider "${name}" to this computer?`,
          lines: [`address: ${String(p.baseUrl ?? '')}`, p.apiKey ? 'It saves an API key into ~/.devxrc.json.' : 'No API key.'],
        });
        return this.addProvider(p);
      }
      case 'provider.key': {
        const id = await this.validateProviderId(p.id);
        await this.guard(ctx, {
          kind: 'provider',
          title: `Save the API key of "${id}" on this computer?`,
          lines: ['It goes into ~/.devxrc.json, in plain text.'],
        });
        return this.setProviderKey({ id, apiKey: String(p.apiKey ?? '') });
      }
      case 'provider.remove': {
        const id = String(p.id ?? '');
        // A provider that is not there is not a question for the person either.
        if (!customProviders(await this.readConfig())[id]) throw new Error('No such provider.');
        // The key cannot be read back from anywhere: deleting it is as final as saving a new one.
        await this.guard(ctx, {
          kind: 'provider',
          title: `Remove the provider "${id}" and its API key from this computer?`,
          lines: ['Its address and key are deleted from ~/.devxrc.json.'],
        });
        return this.removeProvider(id);
      }
      case 'upload.begin': return this.uploadBegin(ctx, p);
      case 'upload.chunk': return this.uploadChunk(ctx, p);
      case 'upload.end': return this.uploadEnd(ctx, p);
      case 'git.repos': {
        const root = await this.assertRoot(ctx, p.root);
        return { repos: await gitBrowser.scanRepos(root) };
      }
      case 'git.status': {
        const repo = await this.assertRoot(ctx, p.repo);
        return gitBrowser.repoStatus(repo);
      }
      case 'git.log': {
        const repo = await this.assertRoot(ctx, p.repo);
        return gitBrowser.repoLog(repo, {
          skip: Number(p.skip ?? 0),
          limit: Number(p.limit ?? 60),
          file: typeof p.file === 'string' && p.file ? p.file : undefined,
        });
      }
      case 'git.show': {
        const repo = await this.assertRoot(ctx, p.repo);
        return gitBrowser.commitShow(repo, String(p.hash ?? ''));
      }
      case 'git.diff': {
        const repo = await this.assertRoot(ctx, p.repo);
        return {
          diff: await gitBrowser.workingDiff(repo, String(p.file ?? ''), p.staged === true, { trusted: ctx.trusted }),
        };
      }
      case 'git.stage': {
        const repo = await this.assertRoot(ctx, p.repo);
        const paths = Array.isArray(p.paths) ? p.paths.map(String) : [];
        await this.guard(ctx, {
          kind: 'trust',
          title: `Git: stage ${paths.length} file(s) in ${path.basename(repo)}?`,
          lines: [repo, ...paths.slice(0, 8)],
        });
        await gitBrowser.stage(repo, paths);
        return { ok: true };
      }
      case 'git.unstage': {
        const repo = await this.assertRoot(ctx, p.repo);
        const paths = Array.isArray(p.paths) ? p.paths.map(String) : [];
        await this.guard(ctx, {
          kind: 'trust',
          title: `Git: unstage ${paths.length} file(s) in ${path.basename(repo)}?`,
          lines: [repo, ...paths.slice(0, 8)],
        });
        await gitBrowser.unstage(repo, paths);
        return { ok: true };
      }
      case 'git.stageAll': {
        const repo = await this.assertRoot(ctx, p.repo);
        await this.guard(ctx, {
          kind: 'trust',
          title: `Git: stage all changes in ${path.basename(repo)}?`,
          lines: [repo],
        });
        await gitBrowser.stageAll(repo);
        return { ok: true };
      }
      case 'git.unstageAll': {
        const repo = await this.assertRoot(ctx, p.repo);
        await this.guard(ctx, {
          kind: 'trust',
          title: `Git: unstage all changes in ${path.basename(repo)}?`,
          lines: [repo],
        });
        await gitBrowser.unstageAll(repo);
        return { ok: true };
      }
      case 'git.commit': {
        const repo = await this.assertRoot(ctx, p.repo);
        const message = String(p.message ?? '');
        await this.guard(ctx, {
          kind: 'trust',
          title: `Git: commit in ${path.basename(repo)}?`,
          lines: [repo, message.split(/\r?\n/)[0] || '(empty)'],
        });
        return gitBrowser.commit(repo, message);
      }
      case 'git.push': {
        const repo = await this.assertRoot(ctx, p.repo);
        await this.guard(ctx, {
          kind: 'trust',
          title: `Git: push ${path.basename(repo)}?`,
          lines: [repo],
        });
        return gitBrowser.push(repo);
      }
      case 'git.pull': {
        const repo = await this.assertRoot(ctx, p.repo);
        await this.guard(ctx, {
          kind: 'trust',
          title: `Git: pull ${path.basename(repo)}?`,
          lines: [repo],
        });
        return gitBrowser.pull(repo);
      }
      case 'git.fetch': {
        const repo = await this.assertRoot(ctx, p.repo);
        return gitBrowser.fetch(repo);
      }
      case 'git.init': {
        const dir = await this.assertRoot(ctx, p.dir);
        await this.guard(ctx, {
          kind: 'trust',
          title: `Git: init repository in ${path.basename(dir)}?`,
          lines: [dir],
        });
        return gitBrowser.init(dir);
      }
      case 'fs.list': {
        const root = await this.assertRoot(ctx, p.root);
        return gitBrowser.listDir(root, typeof p.rel === 'string' ? p.rel : '', { trusted: ctx.trusted });
      }
      case 'fs.read': {
        const root = await this.assertRoot(ctx, p.root);
        return gitBrowser.readFile(root, String(p.rel ?? ''), { trusted: ctx.trusted });
      }
      case 'project.info': {
        const root = await this.assertRoot(ctx, p.root);
        return projectInfo(root);
      }
      case 'project.file.read': {
        const root = await this.assertRoot(ctx, p.root);
        const rel = String(p.rel ?? '');
        return readProjectFile(root, rel);
      }
      case 'project.file.write': {
        const root = await this.assertRoot(ctx, p.root);
        const rel = String(p.rel ?? '').trim();
        if (!isWritableProjectRel(rel)) {
          throw new Error(`Disallowed project file path: ${rel}`);
        }
        const content = typeof p.content === 'string' ? p.content : '';
        if (Buffer.byteLength(content, 'utf8') > PROJECT_WRITE_MAX_BYTES) {
          throw new Error(`File exceeds maximum size (${PROJECT_WRITE_MAX_BYTES} bytes).`);
        }
        const full = path.resolve(root, rel);
        if (!isPathInsideRoot(root, full)) {
          throw new Error(`Path escapes project root: ${rel}`);
        }
        await fs.mkdir(path.dirname(full), { recursive: true });
        await writeFileAtomic(full, content);
        return { ok: true, path: full, rel };
      }
      case 'project.file.delete': {
        const root = await this.assertRoot(ctx, p.root);
        const rel = String(p.rel ?? '').trim();
        if (!isDeletableProjectRel(rel)) {
          throw new Error(`Only project rules and workflows can be deleted: ${rel}`);
        }
        const full = path.resolve(root, rel);
        if (!isPathInsideRoot(root, full)) {
          throw new Error(`Path escapes project root: ${rel}`);
        }
        try {
          await fs.unlink(full);
        } catch (err: any) {
          if (err?.code !== 'ENOENT') throw err;
        }
        return { ok: true, rel };
      }
      case 'push.status': {
        return { configured: Boolean(this.readPushUrl()), url: this.readPushUrl() ?? '' };
      }
      case 'push.set': {
        const url = String(p.url ?? '').trim();
        if (url) {
          let parsed: URL;
          try { parsed = new URL(url); } catch { throw new Error('Invalid push URL.'); }
          const host = parsed.hostname.toLowerCase();
          const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
          if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
            throw new Error('Push URL must use https:// (http:// is allowed only for localhost).');
          }
          await this.savePushUrl(parsed.toString());
        } else {
          await this.savePushUrl(null);
        }
        return { ok: true, configured: Boolean(this.readPushUrl()), overriddenByEnv: Boolean(process.env.DEVX_REMOTE_PUSH_URL) };
      }
      case 'cu.peek': {
        if (!this.opts.onComputerUsePeek) {
          return { ok: false, error: 'Desktop Computer Use bridge is not active.' };
        }
        return this.opts.onComputerUsePeek();
      }
      case 'cu.hint': {
        if (!this.opts.onComputerUseHint) {
          return { ok: false, error: 'Desktop Computer Use bridge is not active.' };
        }
        const x = Number(p.x);
        const y = Number(p.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          return { ok: false, error: 'Invalid coordinates.' };
        }
        return this.opts.onComputerUseHint({ x, y, text: typeof p.text === 'string' ? p.text : undefined });
      }
    }
    // Everything else belongs to a session the phone has open.
    const s = this.byId(String(p.s ?? ''));
    if (!s) throw new Error('That session is not open.');
    s.lastActive = Date.now();
    switch (m) {
      case 'session.send': {
        s.used = true;
        this.setMark(s.id, null);
        if (ctx.trusted) this.phoneBridge.cancelCallForSession(s.id, 'cancelled_by_pc');
        const files = await this.takeUploads(ctx, s, Array.isArray(p.files) ? p.files : []);
        // A chat that runs in a terminal has no file block of the host's: its prompt reads `@path` mentions, so the files the
        // phone sent become mentions in the text (they are already in the chat's folder, see takeUploads).
        if (s.terminal && files.length > 0) {
          const text = [String(p.text ?? '').trim(), ...files.map((f) => atMention(f.path))].filter((x) => x.length > 0).join('\n');
          return s.worker.call('send', { text, files: [] });
        }
        return s.worker.call('send', { text: String(p.text ?? ''), files });
      }
      case 'session.stop': return s.worker.call('stop');
      case 'session.mode': {
        // "Everything" (no question at all, dangerous commands and secret files included) can be switched on from the phone:
        // the person who holds both the phone and the computer is the same one. The menu asks twice before it is set.
        return s.worker.call('mode', { plan: p.plan, yolo: p.yolo, extra: typeof p.extra === 'boolean' ? p.extra : undefined });
      }
      case 'session.model': return s.worker.call('model', { provider: p.provider, model: String(p.model) });
      case 'session.effort': return s.worker.call('effort', { level: p.level ?? null });
      case 'session.orchestra': return s.worker.call('orchestra', p ?? {});
      case 'session.subagents': return s.worker.call('subagents');
      case 'session.subagentInspect': return s.worker.call('subagentInspect', { id: String(p.id ?? '') });
      case 'session.subagentSend': return s.worker.call('subagentSend', { id: String(p.id ?? ''), message: String(p.message ?? '') });
      case 'session.subagentStop': return s.worker.call('subagentStop', { id: String(p.id ?? '') });
      // A title is shown on this computer too (the chat list of `devx remote status`): words, not escape sequences.
      case 'session.rename': { await s.worker.call('rename', { title: plainLine(p.title, 200) }); clearChatIndexCache(); this.broadcastGlobal({ e: 'sessions' }); return {}; }
      case 'session.compact': return s.worker.call('compact', {}, 180_000);
      case 'session.compact.cancel': return s.worker.call('compactCancel');
      case 'session.regenerate': { s.used = true; return s.worker.call('regenerate', { turnIndex: p.turnIndex }); }
      case 'session.edit': { s.used = true; return s.worker.call('edit', { turnIndex: p.turnIndex, text: String(p.text ?? '') }); }
      case 'session.undo': return s.worker.call('undo');
      case 'session.info': return s.worker.call('info');
      case 'session.tasks': return s.worker.call('tasks');
      case 'session.stopTask': return s.worker.call('stopTask', { id: p.id });
      case 'session.queueRemove': return s.worker.call('queueRemove', { id: p.id });
      case 'session.queueSendNow': return s.worker.call('queueSendNow', { id: p.id });
      case 'session.trust': {
        // Nothing to ask about in a chat that lives in a terminal: the folder is trusted there or not (fail before the card).
        if (s.terminal) throw new Error(TERMINAL_ONLY);
        // Trusting a folder lets its .devx.json set hooks (commands), autoApprove, baseUrl and the API key: a decision of
        // the person at this computer, as much as adding a provider.
        await this.guard(ctx, {
          kind: 'trust',
          title: `Trust the folder ${s.cwd} on this computer?`,
          lines: ['Its .devx.json may then set hooks (commands that run by themselves), autoApprove, baseUrl and the API key.'],
        });
        return s.worker.call('trust');
      }
      case 'session.mcp': {
        // The MCP servers of a chat that runs in a terminal are managed at that terminal: no card is shown for nothing.
        if (s.terminal) throw new Error(TERMINAL_ONLY);
        const args = String(p.args ?? '');
        const sub = args.trim().split(/\s+/)[0]?.toLowerCase();
        // Adding a server means a program that will run on this computer: the person at a terminal says yes.
        if (sub === 'add' || sub === 'import') {
          const [, name, command] = args.trim().split(/\s+/);
          await this.guard(ctx, {
            kind: 'mcp',
            title: sub === 'import' ? 'Import the MCP servers of Claude Code into devx?' : `Add the MCP server "${name ?? ''}"?`,
            lines: sub === 'import' ? ['They are taken from ~/.claude.json and saved to ~/.devx/mcp.json.'] : [`command: ${[command, ...args.trim().split(/\s+/).slice(3)].join(' ')}`],
          });
        }
        return s.worker.call('mcp', { args }, 120_000);
      }
      case 'session.reset': { const r = await s.worker.call('reset'); return r; }
      case 'media.resolve': return s.worker.call('mediaResolve', { paths: Array.isArray(p.paths) ? p.paths : [] });
      case 'file.get': {
        const rawLen = Number(p.len ?? 1024 * 1024);
        const len = ctx.peer.link?.kind === 'relay' ? Math.min(rawLen, RELAY_MEDIA_CHUNK_BYTES) : rawLen;
        return s.worker.call('file', { id: String(p.id ?? ''), offset: Number(p.offset ?? 0), len }, 120_000);
      }
      case 'session.snapshot': {
        this.flush(s);
        const snap = await s.worker.call('snapshot', { limit: p.limit });
        return { ...this.stripUntrustedSnapshotImages(ctx, snap), seq: s.seq };
      }
      case 'session.replay': {
        const fromSeq = Number(p.fromSeq ?? 0);
        if (!Number.isFinite(fromSeq) || fromSeq < 0) return { events: [], resetRequired: true, currentSeq: s.seq };
        if (fromSeq >= s.seq) return { events: [], resetRequired: false, currentSeq: s.seq };
        if (s.history.length === 0 || s.history[0].n > fromSeq + 1) {
          return { events: [], resetRequired: true, currentSeq: s.seq };
        }
        return { events: s.history.filter((x) => x.n > fromSeq), resetRequired: false, currentSeq: s.seq };
      }
      case 'commands.list': return s.worker.call('commands');
      case 'session.expand': return s.worker.call('expand', { line: String(p.line ?? '') });
      case 'session.btw': return s.worker.call('btw', { question: String(p.question ?? '') }, 300_000);
      case 'session.btw.stop': return s.worker.call('btwStop');
      case 'session.btw.reset': return s.worker.call('btwReset');
      case 'session.diff': return s.worker.call('diff');
      case 'session.commitPreview': return s.worker.call('commitPreview', { message: p.message ? String(p.message) : undefined }, 120_000);
      case 'session.commit': return s.worker.call('commit', { message: String(p.message ?? '') }, 120_000);
      case 'session.initAgents': return s.worker.call('initAgents');
      case 'session.rewindList': return s.worker.call('rewindList');
      case 'session.rewindTo': return s.worker.call('rewindTo', { turnIndex: Number(p.turnIndex ?? -1), restoreFiles: p.restoreFiles !== false });
      case 'session.revertTurnFiles': return s.worker.call('revertTurnFiles', { turnIndex: Number(p.turnIndex ?? -1) });
      case 'session.permissions': return s.worker.call('permissions', { action: p.action ? String(p.action) : 'list' });
      case 'session.memory': return s.worker.call('memory', { action: p.action ? String(p.action) : 'get', fact: p.fact ? String(p.fact) : '' });
      case 'session.doctor': return s.worker.call('doctor');
      case 'session.export': return s.worker.call('export', { format: p.format ? String(p.format) : 'markdown' });
      case 'session.files': return s.worker.call('files', { query: p.query ? String(p.query) : '' });
      case 'perm.answer': return s.worker.call('perm', { id: p.id, answer: String(p.answer) });
      case 'ask.answer': return s.worker.call('ask', { id: p.id, answers: p.answers ?? [] });
      // The plan's id is compared as a string: a phone may send it as text or as a number, and only these three answers mean
      // anything ("go" starts the work, "compact" shortens the talk that made the plan first, "edit" asks for changes).
      case 'plan.decide': {
        const choice = String(p.choice ?? '');
        if (choice !== 'go' && choice !== 'compact' && choice !== 'edit') throw new Error('Unknown answer to the plan.');
        const note = typeof p.note === 'string' && p.note.trim() ? p.note.trim().slice(0, 4000) : undefined;
        return s.worker.call('plan', { id: String(p.id ?? ''), choice, ...(note ? { note } : {}) });
      }
      default: throw new Error(`Unknown request: ${m}`);
    }
  }

  private byId(id: string): OpenSession | undefined {
    for (const s of this.sessions) if (s.id === id) return s;
    return undefined;
  }

  /** Asks the person at a terminal; anything but a "yes" fails the phone's request with a sentence it can show. */
  private async guard(ctx: PeerCtx, r: Omit<ConfirmRequest, 'from'>): Promise<void> {
    if (ctx.trusted) return;
    // What the phone chose is shown on a terminal (a provider's name, an address, a command): text, never escapes.
    const question: ConfirmRequest = { kind: r.kind, title: clean(r.title), lines: r.lines.map((l) => clean(l)), from: clean(ctx.name, 60) };
    const answer = await this.onConfirmRequest(question);
    if (answer === 'yes') return;
    this.log(`not allowed for the phone ${question.from} (${answer}): ${question.title}`);
    throw new Error(
      answer === 'no' ? REFUSED_NO
        : answer === 'timeout' ? REFUSED_TIMEOUT
        : answer === 'busy' ? REFUSED_BUSY
        : REFUSED_NOBODY
    );
  }

  private profileFor(s: OpenSession): { name?: string; memory?: boolean; clientType: PeerClientType; phone: boolean; phoneTools?: boolean } {
    const hasPhone = [...s.peers].some((p) => p.clientType === 'phone');
    const hasDesktop = [...s.peers].some((p) => p.clientType === 'desktop');
    const clientType: PeerClientType = hasDesktop ? 'desktop' : hasPhone ? 'phone' : 'cli';
    const holders = [...s.peers].filter((p) => p.profile.name || p.profile.memory);
    const last = holders[holders.length - 1];
    const phoneTools = Boolean(this.store.settings.allowPhoneMessages || this.store.settings.allowPhoneCalls);
    return { name: last?.profile.name, memory: hasPhone && holders.some((p) => p.profile.memory), clientType, phone: hasPhone, phoneTools };
  }

  // ───────────────────────── sessions ─────────────────────────

  private async listSessions(p: { q?: string; limit?: number }) {
    const entries = await loadChatIndex();
    const open = new Map([...this.sessions].map((s) => [s.id, s]));
    const row = (e: (typeof entries)[number]) => ({
      id: e.id, title: e.title, cwd: e.cwd ?? null, model: e.model, updatedAt: e.updatedAt, createdAt: e.createdAt, messages: e.messageCount,
      pinned: Boolean(e.pinned),
      open: open.has(e.id), running: !!open.get(e.id)?.state?.running, status: this.statusOf(e.id), terminal: !!open.get(e.id)?.terminal,
    });
    const q = (p.q ?? '').trim();
    if (q) {
      const hits = searchEntries(entries, q, { limit: p.limit ?? 30 });
      return { sessions: hits.map((h) => ({ ...row(h.entry), snippet: h.snippets[0]?.text.slice(0, 200) ?? '' })) };
    }
    const rows = entries.slice(0, p.limit ?? 200).map(row);
    // A chat that was just written in but is not saved yet is still shown; an empty new one is not.
    for (const s of this.sessions) if (s.used && !rows.some((r) => r.id === s.id)) rows.unshift({ id: s.id, title: s.state?.title ?? 'New Session', cwd: s.cwd, model: String(s.state?.model ?? ''), updatedAt: Date.now(), createdAt: Date.now(), messages: 0, pinned: false, open: true, running: !!s.state?.running, status: this.statusOf(s.id), terminal: !!s.terminal });
    rows.sort((a, b) => (a.pinned === b.pinned ? b.updatedAt - a.updatedAt : a.pinned ? -1 : 1));
    return { sessions: rows };
  }

  private async openSession(ctx: PeerCtx, p: { id?: string; cwd?: string; plan?: boolean; yolo?: boolean; extra?: boolean; orchestra?: any }) {
    let s = p.id ? this.byId(p.id) : undefined;
    if (!s) {
      let cwd = p.cwd;
      if (p.id && !cwd) {
        cwd = await SessionManager.getSessionCwd(p.id);
        if (!cwd) {
          const entries = await loadChatIndex();
          cwd = entries.find((e) => e.id === p.id)?.cwd;
        }
        cwd = cwd ?? os.homedir();
      }
      cwd = path.resolve(String(cwd || os.homedir()).replace(/^~(?=\/|$)/, os.homedir()));
      if (!ctx.trusted && !p.id && !(await this.isAllowedPath(cwd))) {
        throw new Error(`Directory is not allowed: ${cwd}`);
      }
      const st = await fs.stat(cwd).catch(() => null);
      if (!st?.isDirectory()) {
        if (!p.id) throw new Error(`The folder ${cwd} does not exist on the computer.`);
        // The folder of an old chat was moved or deleted: the chat still opens (its words are what the person wants), in the home folder.
        cwd = os.homedir();
      }
      s = await this.spawn(
        cwd,
        p.id,
        p.plan,
        ctx.clientType,
        !p.id && typeof p.yolo === 'boolean' ? p.yolo : undefined,
        !p.id && typeof p.extra === 'boolean' ? p.extra : undefined,
        !p.id && p.orchestra && typeof p.orchestra === 'object' ? p.orchestra : undefined,
      );
    }
    s.peers.add(ctx);
    ctx.attached.add(s);
    this.setMark(s.id, null);
    void s.worker.call('profile', this.profileFor(s)).catch(() => null);
    this.flush(s);
    const snap = await s.worker.call('snapshot', ctx.clientType === 'desktop' ? { limit: 2000 } : {});
    s.state = snap.state;
    return { s: s.id, ...this.stripUntrustedSnapshotImages(ctx, snap), seq: s.seq };
  }

  private stripUntrustedSnapshotImages(ctx: PeerCtx, snap: any): any {
    // Paired phones receive tool preview images (read_file on screenshots, computer_screenshot, etc.)
    // so the remote chat matches Desktop 1-to-1.
    void ctx;
    return snap;
  }

  /**
   * A terminal tells the host it is working in a chat.
   * - If a background worker of the host is actively running or waiting for approval, the terminal attaches as a live
   *   mirror instead of killing the worker, so neither CLI nor Desktop loses the active turn.
   * - If the background worker is idle, the terminal takes over and peers silently reload (never showing a fake /undo).
   */
  attachTerminal(worker: TerminalWorker): { mode: 'takeover' | 'mirror'; running: boolean } {
    const { id, cwd } = worker.meta;
    const old = this.byId(id);

    if (old && !old.terminal && (old.state?.running || old.pending.size > 0)) {
      if (!old.mirrors) old.mirrors = new Set();
      old.mirrors.add(worker);
      worker.onMirrorSend = (text: string) => {
        void old.worker.call('send', { text }).catch(() => null);
      };
      worker.onMirrorStop = () => {
        void old.worker.call('stop').catch(() => null);
      };
      worker.onExit = () => {
        old.mirrors?.delete(worker);
      };
      return { mode: 'mirror', running: !!old.state?.running };
    }

    const s: OpenSession = { worker, id, cwd, seq: old?.seq ?? 0, history: old?.history ?? [], peers: old?.peers ?? new Set(), lastActive: Date.now(), used: true, pending: new Set(), terminal: true, mirrors: old?.mirrors, batch: null, flush: null, pendingToolGen: null, toolGenTimer: null, state: null };
    if (old) { this.clearSessionTimers(old); this.sessions.delete(old); old.worker.onExit = () => {}; void old.worker.call('close').catch(() => null); setTimeout(() => old.worker.kill(), 500).unref(); }
    worker.onEvent = (e) => this.onSessionEvent(s, e);
    worker.onExit = () => {
      this.clearSessionTimers(s);
      this.sessions.delete(s);
      if (s.peers.size > 0) {
        // Keep Desktop / phones connected by handing the chat back to a background host worker.
        const carriedPeers = new Set(s.peers);
        for (const ctx of carriedPeers) ctx.attached.delete(s);
        void this.spawn(s.cwd, s.id).then(
          (bg) => {
            for (const ctx of carriedPeers) {
              bg.peers.add(ctx);
              ctx.attached.add(bg);
            }
            void bg.worker.call('profile', this.profileFor(bg)).catch(() => null);
            this.send(bg, { e: 'reload', id: bg.id, prevId: s.id }, s.id);
            this.onChange();
            this.broadcastGlobal({ e: 'sessions' });
          },
          () => {
            for (const ctx of carriedPeers) {
              ctx.peer.send({ k: 'ev', s: s.id, n: ++s.seq, e: { e: 'gone' } });
            }
            this.onChange();
            this.broadcastGlobal({ e: 'sessions' });
          },
        );
        return;
      }
      this.onChange();
      this.broadcastGlobal({ e: 'sessions' });
    };
    this.sessions.add(s);
    for (const ctx of s.peers) ctx.attached.add(s);
    // The peers that were looking at the old copy silently refresh from the terminal.
    if (old && s.peers.size > 0) this.send(s, { e: 'reload', id: s.id, prevId: old.id }, old.id);
    this.onChange();
    clearChatIndexCache();
    this.broadcastGlobal({ e: 'sessions' });
    return { mode: 'takeover', running: false };
  }

  /** The terminal closed or moved to another chat. */
  detachTerminal(worker: TerminalWorker): void {
    for (const s of this.sessions) {
      if (s.worker === worker) {
        worker.onExit();
        return;
      }
      if (s.mirrors?.has(worker)) {
        s.mirrors.delete(worker);
        return;
      }
    }
  }

  /** Push live Workspace Studio enable/disable state to all running child workers. */
  broadcastStudioEnabled(enabled: boolean): void {
    for (const s of this.sessions) {
      try { s.worker.notify?.({ studioEnabled: enabled }); } catch {}
    }
  }

  /** Push live Computer Use availability state to all running child workers. */
  private pushFile(): string {
    return path.join(this.store.dir, 'push.json');
  }

  private readPushUrl(): string | null {
    if (process.env.DEVX_REMOTE_PUSH_URL) return process.env.DEVX_REMOTE_PUSH_URL.trim() || null;
    try {
      const raw = JSON.parse(fsSync.readFileSync(this.pushFile(), 'utf8'));
      return typeof raw?.url === 'string' && raw.url.trim() ? raw.url.trim() : null;
    } catch {
      return null;
    }
  }

  private async savePushUrl(url: string | null): Promise<void> {
    if (!url) {
      try { await fs.unlink(this.pushFile()); } catch {}
      return;
    }
    await fs.mkdir(this.store.dir, { recursive: true });
    await fs.writeFile(this.pushFile(), JSON.stringify({ url }, null, 2), 'utf8');
  }

  private async sendWakePush(kind: string, sessionId: string): Promise<void> {
    const url = this.readPushUrl();
    if (!url) return;
    try {
      // Zero-content wake-up ping: no prompts, code, or secrets ever touch the push relay.
      await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Title': 'DevX Wake',
          'Priority': kind === 'perm' || kind === 'ask' ? '4' : '3',
        },
        body: JSON.stringify({ app: 'devx', kind, s: sessionId, at: Date.now() }),
        signal: AbortSignal.timeout(4000),
      });
    } catch {}
  }

  broadcastComputerUseState(state: { connected: boolean; enabled: boolean; chatVisionEnabled: boolean }): void {
    for (const s of this.sessions) {
      try { s.worker.notify?.({ computerUseState: state }); } catch {}
    }
  }

  broadcastCouncilConfig(council: any): void {
    for (const s of this.sessions) {
      try { s.worker.notify?.({ councilConfig: council }); } catch {}
    }
  }

  private async spawn(cwd: string, sessionId?: string, plan?: boolean, clientType?: PeerClientType, yolo?: boolean, extra?: boolean, orchestra?: any): Promise<OpenSession> {
    const worker = await this.workerFactory(cwd);
    const s: OpenSession = { worker, id: '', cwd, seq: 0, history: [], peers: new Set(), lastActive: Date.now(), used: !!sessionId, pending: new Set(), batch: null, flush: null, pendingToolGen: null, toolGenTimer: null, state: null };
    worker.onEvent = (e) => this.onSessionEvent(s, e);
    worker.onRpc = (method, params) => this.onWorkerRpc(s, method, params);
    if (this.opts.getStudioEnabled) {
      try { worker.notify?.({ studioEnabled: this.opts.getStudioEnabled() }); } catch {}
    }
    if (this.opts.getComputerUseState) {
      try { worker.notify?.({ computerUseState: this.opts.getComputerUseState() }); } catch {}
    }
    worker.onExit = () => {
      this.clearSessionTimers(s);
      this.sessions.delete(s);
      for (const ctx of s.peers) { ctx.attached.delete(s); ctx.peer.send({ k: 'ev', s: s.id, n: ++s.seq, e: { e: 'gone' } }); }
      this.onChange();
    };
    try {
      const r = await worker.call('init', { cwd, sessionId, planMode: plan, yolo, extra, orchestra, clientType }, 120_000);
      s.id = r.id;
    } catch (err) {
      worker.kill();
      throw err;
    }
    this.sessions.add(s);
    this.onChange();
    return s;
  }

  private onSessionEvent(s: OpenSession, e: RtEvent): void {
    s.lastActive = Date.now();
    if (e.e === 'text' || e.e === 'reasoning') {
      if (s.batch && s.batch.e !== e.e) this.flush(s);
      s.batch = s.batch ? { e: e.e, d: s.batch.d + e.d } : { e: e.e, d: e.d };
      if (!s.flush) s.flush = setTimeout(() => this.flush(s), 40);
      return;
    }
    if (e.e === 'tool_gen') {
      this.flush(s);
      s.pendingToolGen = e;
      if (!s.toolGenTimer) s.toolGenTimer = setTimeout(() => this.flushToolGen(s), 180);
      return;
    }
    this.flush(s);
    if (e.e === 'tool_end' || e.e === 'turn_end' || e.e === 'reset') {
      this.clearToolGen(s);
    } else {
      this.flushToolGen(s);
    }
    if (e.e === 'perm' || e.e === 'ask' || e.e === 'plan') {
      s.pending.add(e.e);
      this.broadcastGlobal({ e: 'sessions' });
      void this.sendWakePush(e.e, s.id);
    }
    if (e.e === 'perm_done' || e.e === 'ask_done' || e.e === 'plan_done') { s.pending.delete(e.e.replace('_done', '')); this.broadcastGlobal({ e: 'sessions' }); }
    if (e.e === 'turn_start') {
      s.pending.clear();
      if (s.state) s.state = { ...s.state, running: true };
      this.setMark(s.id, null);
      this.broadcastGlobal({ e: 'sessions' });
    }
    if (e.e === 'error') this.setMark(s.id, 'error');
    if (e.e === 'turn_end') {
      s.pending.clear();
      if (s.state) s.state = { ...s.state, running: false };
      if (!e.aborted) {
        if (s.peers.size === 0) void this.sendWakePush(e.failed ? 'error' : 'turn_end', s.id);
        if (e.failed) this.setMark(s.id, 'error');
        else if (s.peers.size === 0 && !s.terminal) this.setMark(s.id, 'unread');
      }
    }
    if (e.e === 'state') {
      const changedTitle = s.state?.title !== e.title;
      const changedRunning = s.state?.running !== e.running;
      s.state = e;
      if (e.id && e.id !== s.id) {
        const prevId = s.id;
        s.id = e.id;
        clearChatIndexCache();
        this.broadcastGlobal({ e: 'sessions' });
        this.send(s, { ...e, prevId }, prevId);
        return;
      }
      if (changedTitle || changedRunning) { clearChatIndexCache(); this.broadcastGlobal({ e: 'sessions' }); }
    }
    if (e.e === 'reset' && e.id) {
      const prevId = s.id;
      s.id = e.id;
      s.seq = 0;
      s.history = [];
      s.pending.clear();
      s.state = s.state ? { ...s.state, id: e.id, running: false } : null;
      clearChatIndexCache();
      this.broadcastGlobal({ e: 'sessions' });
      this.send(s, { ...e, id: e.id, prevId }, prevId);
      return;
    }
    if (e.e === 'turn_end') { clearChatIndexCache(); this.broadcastGlobal({ e: 'sessions' }); }
    this.send(s, e);
  }

  private clearSessionTimers(s: OpenSession): void {
    if (s.flush) { clearTimeout(s.flush); s.flush = null; }
    s.batch = null;
    this.clearToolGen(s);
  }

  private flushToolGen(s: OpenSession): void {
    if (s.toolGenTimer) { clearTimeout(s.toolGenTimer); s.toolGenTimer = null; }
    if (!s.pendingToolGen) return;
    const ev = s.pendingToolGen;
    s.pendingToolGen = null;
    this.send(s, ev);
  }

  private clearToolGen(s: OpenSession): void {
    if (s.toolGenTimer) { clearTimeout(s.toolGenTimer); s.toolGenTimer = null; }
    s.pendingToolGen = null;
  }

  private flush(s: OpenSession): void {
    if (s.flush) { clearTimeout(s.flush); s.flush = null; }
    if (!s.batch) return;
    const b = s.batch;
    s.batch = null;
    this.send(s, { e: b.e, d: b.d });
  }

  private send(s: OpenSession, e: RtEvent, overrideSessionId?: string): void {
    const n = ++s.seq;
    // Never retain heavy base64 tool images inside the 500-event replay buffer.
    const storedEvent: RtEvent =
      e.e === 'tool_end' && (e as any).images
        ? (({ images: _omit, ...rest }) => rest)(e as any) as RtEvent
        : e;
    s.history.push({ n, e: storedEvent });
    if (s.history.length > EVENT_HISTORY_MAX) s.history.shift();
    const targetId = overrideSessionId ?? s.id;
    for (const ctx of s.peers) {
      ctx.peer.send({ k: 'ev', s: targetId, n, e });
    }
    if (s.mirrors && s.mirrors.size > 0) {
      for (const m of s.mirrors) {
        try { m.sendRaw({ t: 'mirror_ev', e }); } catch {}
      }
    }
  }

  private broadcastGlobal(e: RtEvent): void {
    for (const ctx of this.peers) ctx.peer.send({ k: 'g', e });
  }

  /** Broadcasts a global event exclusively to trusted local clients (`cli`, `desktop`). */
  broadcastLocal(e: RtEvent): void {
    for (const ctx of this.peers) if (ctx.trusted) ctx.peer.send({ k: 'g', e });
  }

  /** Asks connected remote phones/peers to run DXS1 sync against this host. */
  broadcastSyncRequest(fromName?: string): number {
    let sent = 0;
    for (const ctx of this.peers) {
      if (!ctx.trusted) {
        ctx.peer.send({ k: 'g', e: { e: 'sync.request', from: fromName || null, at: Date.now() } });
        sent += 1;
      }
    }
    return sent;
  }

  /** Tells connected remote phones/peers to cancel any active DXS1 sync. */
  broadcastSyncCancel(): number {
    let sent = 0;
    for (const ctx of this.peers) {
      if (!ctx.trusted) {
        ctx.peer.send({ k: 'g', e: { e: 'sync.cancel', at: Date.now() } });
        sent += 1;
      }
    }
    return sent;
  }

  connectedRemotePeersCount(): number {
    let n = 0;
    for (const ctx of this.peers) if (!ctx.trusted) n += 1;
    return n;
  }

  private async onWorkerRpc(s: OpenSession, method: string, params: any): Promise<any> {
    if (method === 'phone_check') {
      return this.phoneBridge.checkReachability(params?.did);
    }
    if (method === 'phone_message') {
      return this.phoneBridge.sendMessage(s.id, params ?? {});
    }
    if (method === 'phone_call') {
      return this.phoneBridge.callPhone(s.id, params ?? {});
    }
    if (method === 'phone_call_end') {
      return this.phoneBridge.endCall(params?.callId, params?.reason || 'agent_done');
    }
    if (method !== 'phone_memory') {
      if (this.opts.onWorkerRpc) {
        const hasUntrustedPeer = [...s.peers].some((p) => !p.trusted);
        const res = await this.opts.onWorkerRpc(method, params, { hasUntrustedPeer });
        if (res?.handled) return res.result;
      }
      throw new Error('unknown');
    }
    const holders = [...s.peers].filter((p) => p.profile.memory);
    const ctx = holders[holders.length - 1];
    if (!ctx) throw new Error('no connected phone shares its memory');
    return new Promise((resolve, reject) => {
      const id = crypto.randomBytes(4).toString('hex');
      const timer = setTimeout(() => { ctx.rpcWaiting.delete(id); reject(new Error('the phone did not answer in time')); }, 15_000);
      ctx.rpcWaiting.set(id, { resolve, reject, timer });
      ctx.peer.send({ k: 'rpc', id, m: 'memory', p: params });
    });
  }

  private async deleteSession(id: string): Promise<{ deleted: boolean }> {
    this.setMark(id, null);
    const open = this.byId(id);
    if (open) {
      this.clearSessionTimers(open);
      await open.worker.call('close').catch(() => null);
      open.worker.kill();
      this.sessions.delete(open);
    }
    const ok = await SessionManager.deleteSession(id);
    clearChatIndexCache();
    this.broadcastGlobal({ e: 'sessions' });
    this.onChange();
    return { deleted: ok };
  }

  /** A new chat that nobody wrote in is gone as soon as the phone leaves it: nothing stays behind on the computer. */
  private dropIfEmpty(s: OpenSession): void {
    if (s.used || s.peers.size > 0 || s.state?.running || s.pending.size > 0) return;
    this.clearSessionTimers(s);
    void s.worker.call('close').catch(() => null);
    setTimeout(() => s.worker.kill(), 500).unref();
    this.sessions.delete(s);
    this.onChange();
  }

  private async reapIdle(): Promise<void> {
    for (const s of [...this.sessions]) {
      if (s.terminal || s.peers.size > 0 || Date.now() - s.lastActive < IDLE_WORKER_MS) continue;
      if (s.pending.size > 0) { s.lastActive = Date.now(); continue; }
      const busy = await s.worker
        .call('busy', {}, 5000)
        .catch(() => ({ running: true, background: false, planWaiting: false, subagents: false }));
      if (busy.running || busy.background || busy.planWaiting || busy.subagents) { s.lastActive = Date.now(); continue; }
      this.clearSessionTimers(s);
      void s.worker.call('close').catch(() => null);
      setTimeout(() => s.worker.kill(), 500).unref();
      this.sessions.delete(s);
    }
    for (const [k, t] of this.tokens) if (t < Date.now()) this.tokens.delete(k);
    for (const u of this.uploads.values()) if (Date.now() - u.at > UPLOAD_IDLE_MS) { this.uploads.delete(u.uid); void fs.rm(path.dirname(u.file), { recursive: true, force: true }); }
  }

  // ───────────────────────── folders ─────────────────────────

  private async allowedWorkspaceRoots(): Promise<string[]> {
    const startIn = this.store.settings.startIn?.trim();
    if (startIn) {
      const expanded = path.resolve(startIn.replace(/^~(?=\/|$)/, os.homedir()));
      return [await fs.realpath(expanded).catch(() => expanded)];
    }
    const candidates = new Set<string>([os.homedir(), os.tmpdir()]);
    for (const s of this.sessions) {
      if (s.cwd) candidates.add(path.resolve(s.cwd));
    }
    const indexed = await loadChatIndex().catch(() => []);
    for (const e of indexed) {
      if (e.cwd) candidates.add(path.resolve(e.cwd));
    }
    const resolved: string[] = [];
    for (const c of candidates) {
      resolved.push(await fs.realpath(c).catch(() => c));
    }
    return resolved;
  }

  private async realpathOrAncestor(target: string): Promise<string> {
    const abs = path.resolve(target);
    try {
      return await fs.realpath(abs);
    } catch {
      const tail: string[] = [];
      let cur = abs;
      while (true) {
        const parent = path.dirname(cur);
        if (parent === cur) return abs;
        tail.unshift(path.basename(cur));
        cur = parent;
        try {
          const realParent = await fs.realpath(cur);
          return path.join(realParent, ...tail);
        } catch {}
      }
    }
  }

  private async isAllowedPath(resolved: string): Promise<boolean> {
    const realResolved = await this.realpathOrAncestor(resolved);
    const roots = await this.allowedWorkspaceRoots();
    for (const r of roots) {
      if (gitBrowser.isInside(r, realResolved)) return true;
    }
    return false;
  }

  private async assertRoot(ctx: PeerCtx, raw: unknown): Promise<string> {
    const str = String(raw ?? '').trim();
    if (!str) throw new Error('Directory path is required.');
    const home = os.homedir();
    const expanded = str.replace(/^~(?=[\\/]|$)/, home);
    if (!path.isAbsolute(expanded)) throw new Error(`Path must be absolute: ${str}`);
    const resolved = path.resolve(expanded);
    const stat = await fs.stat(resolved).catch(() => null);
    if (!stat || !stat.isDirectory()) throw new Error(`Directory not found: ${resolved}`);
    if (ctx.trusted) return resolved;

    const realResolved = await fs.realpath(resolved).catch(() => resolved);
    const startIn = this.store.settings.startIn?.trim();
    if (startIn) {
      const base = path.resolve(startIn.replace(/^~(?=[\\/]|$)/, home));
      const realBase = await fs.realpath(base).catch(() => base);
      if (gitBrowser.isInside(realBase, realResolved)) {
        return resolved;
      }
      throw new Error(`Directory is not allowed: ${resolved}`);
    }

    const knownCwds = new Set<string>();
    for (const s of this.sessions) {
      if (s.cwd) knownCwds.add(path.resolve(s.cwd));
    }
    const indexed = await loadChatIndex().catch(() => []);
    for (const e of indexed) {
      if (e.cwd) knownCwds.add(path.resolve(e.cwd));
    }
    for (const c of knownCwds) {
      const realC = await fs.realpath(c).catch(() => c);
      if (gitBrowser.isInside(realC, realResolved)) {
        return resolved;
      }
    }
    throw new Error(`Directory is not allowed: ${resolved}`);
  }

  private async listDirs(ctx: PeerCtx, raw?: string) {
    const home = os.homedir();
    const startIn = this.store.settings.startIn?.trim();
    const defaultDir = !ctx.trusted && startIn
      ? path.resolve(expandTilde(startIn))
      : home;
    const dir = path.resolve(raw ? expandTilde(String(raw)) : defaultDir);
    if (!ctx.trusted && !(await this.isAllowedPath(dir))) {
      throw new Error(`Directory is not allowed: ${dir}`);
    }
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => { throw new Error(`Cannot open ${dir}`); });
    const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => e.name).sort((a, b) => a.localeCompare(b));
    let tmpRoot = path.resolve(os.tmpdir());
    try { tmpRoot = fsSync.realpathSync.native(tmpRoot); } catch {}
    const tmpRootNorm = normalizePathForCompare(tmpRoot);
    const isValidRecent = (rawPath: string): boolean => {
      const resolved = path.resolve(rawPath);
      const norm = normalizePathForCompare(resolved);
      if (
        norm === '/tmp' ||
        norm.startsWith('/tmp/') ||
        norm === '/private/tmp' ||
        norm.startsWith('/private/tmp/') ||
        norm === tmpRootNorm ||
        norm.startsWith(tmpRootNorm + (process.platform === 'win32' ? '\\' : '/')) ||
        norm.includes('/appdata/local/temp') ||
        norm.includes('\\appdata\\local\\temp') ||
        /^[a-z]:\\windows\\temp(?:\\|$)/i.test(norm) ||
        norm.includes('devx-media-')
      ) {
        return false;
      }
      try {
        return fsSync.existsSync(resolved) && fsSync.statSync(resolved).isDirectory();
      } catch {
        return false;
      }
    };
    const seenRecent = new Set<string>();
    const allRecent: string[] = [];
    for (const entry of await loadChatIndex()) {
      const c = entry.cwd;
      if (!c || !isValidRecent(c)) continue;
      const key = normalizePathForCompare(path.resolve(c));
      if (seenRecent.has(key)) continue;
      seenRecent.add(key);
      allRecent.push(c);
      if (allRecent.length >= 10) break;
    }
    const recent = ctx.trusted
      ? allRecent
      : (await Promise.all(allRecent.map(async (c) => ((await this.isAllowedPath(path.resolve(c))) ? c : null)))).filter((c): c is string => c !== null);
    const parentRaw = path.dirname(dir);
    const parent = parentRaw === dir || (!ctx.trusted && !(await this.isAllowedPath(parentRaw))) ? null : parentRaw;
    let drives: string[] | undefined;
    if (process.platform === 'win32' && ctx.trusted) {
      drives = [];
      for (let code = 65; code <= 90; code++) {
        const root = `${String.fromCharCode(code)}:\\`;
        try {
          if (fsSync.existsSync(root)) drives.push(root);
        } catch {}
      }
    }
    return { path: dir, parent, home, dirs, recent, ...(drives ? { drives } : {}) };
  }

  // ───────────────────────── providers and models ─────────────────────────

  private async readConfig(): Promise<any> {
    try { return JSON.parse(await fs.readFile(CONFIG_PATH(), 'utf8')); } catch { return {}; }
  }

  private async listProviders() {
    const c = await this.readConfig();
    const custom = customProviders(c);
    const out: any[] = [];
    for (const [id, cp] of Object.entries(custom)) out.push({ id, name: cp.name, baseUrl: cp.baseUrl, hasKey: !!c.apiKeys?.[id], custom: true, current: c.provider === id });
    for (const pr of ALL_PROVIDERS) {
      const hasKey = !!c.apiKeys?.[pr.value];
      if (hasKey || c.provider === pr.value) out.push({ id: pr.value, name: pr.label, baseUrl: c.baseUrls?.[pr.value] || pr.baseUrl, hasKey, custom: false, current: c.provider === pr.value });
    }
    const subscriptions = detectExternalAgents();
    for (const ag of subscriptions) {
      if (ag.installed) {
        out.push({
          id: ag.id,
          name: ag.name,
          baseUrl: `${ag.protocol}://${ag.command}`,
          hasKey: true,
          custom: false,
          current: c.provider === ag.id,
          subscription: true,
          installed: true,
          protocol: ag.protocol,
          loginHint: ag.loginHint,
          installHint: ag.installHint,
        });
      }
    }
    // Providers that are not set up yet, so that one can be added from the list.
    const available = ALL_PROVIDERS.filter((pr) => !c.apiKeys?.[pr.value] && c.provider !== pr.value).map((pr) => ({ id: pr.value, name: pr.label, baseUrl: pr.baseUrl }));
    return { providers: out, available, subscriptions, current: { provider: c.provider, model: c.model } };
  }

  private async listModels(providerId?: string, force = false) {
    const c = await this.readConfig();
    const id = providerId || c.provider;
    const now = Date.now();
    const cached = this.modelsCache.get(id);
    if (!force && cached && now - cached.at < 300_000) {
      return { provider: id, models: cached.models, cached: true };
    }
    if (isExternalAgentProvider(id)) {
      const models = await listExternalAgentModels(id, force);
      this.modelsCache.set(id, { models, at: Date.now() });
      return { provider: id, models };
    }
    const listed = ALL_PROVIDERS.find((p) => p.value === id);
    const baseUrl: string = c.baseUrls?.[id] || customProviders(c)[id]?.baseUrl || listed?.baseUrl || c.baseUrl;
    const apiKey: string = c.apiKeys?.[id] ?? (id === c.provider ? c.apiKey : '') ?? '';
    if (!baseUrl) throw new Error('Unknown provider.');
    const headers: Record<string, string> = {};
    if (formatFromBaseUrl(baseUrl) === 'anthropic') {
      headers['anthropic-version'] = '2023-06-01';
      if (apiKey) headers['x-api-key'] = apiKey;
    } else if (apiKey && apiKey !== 'no-key' && apiKey !== 'ollama') headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, { headers, signal: AbortSignal.timeout(10_000) }).catch((e) => { throw new Error(`Cannot reach the provider: ${e.message}`); });
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'The provider rejected the API key.' : `The provider answered HTTP ${res.status}.`);
    const data: any = await res.json().catch(() => ({}));
    const rawModels: Array<{ id: string; name: string; context: number | null; viaAnthropic?: boolean }> = (Array.isArray(data?.data) ? data.data : []).map((m: any) => ({ id: String(m.id), name: m.name || m.display_name || m.id, context: m.context_length || m.max_context_length || m.limit?.context || null }));
    // Refresh wire formats in the background (without blocking model list display) and merge any known Anthropic-only models.
    if (c.probeEndpoints !== false) {
      void refreshFormats({ baseUrl, apiKey }).catch(() => null);
      const known = new Set(rawModels.map((m) => m.id.toLowerCase()));
      for (const mid of anthropicOnlyModels(baseUrl)) if (!known.has(mid.toLowerCase())) rawModels.push({ id: mid, name: mid, context: null, viaAnthropic: true });
    }
    const models = rawModels.map((m) => {
      const { caps } = effectiveReasoning({ ...c, model: m.id, baseUrl });
      return {
        ...m,
        effort: { supported: caps.supported, levels: [...caps.levels], alwaysOn: !!caps.alwaysOn },
      };
    });
    this.modelsCache.set(id, { models, at: Date.now() });
    return { provider: id, models };
  }

  private async listAllModels(force = false) {
    const { providers } = await this.listProviders();
    const targets = providers.filter((p) => p.hasKey || p.custom || p.current || p.id === 'ollama' || p.id === 'lmstudio');
    const results = await Promise.allSettled(targets.map((p) => this.listModels(p.id, force)));
    return {
      providers: targets.map((p, idx) => {
        const r = results[idx];
        if (r.status === 'fulfilled') {
          return { id: p.id, name: p.name, current: p.current, models: r.value.models };
        }
        return {
          id: p.id,
          name: p.name,
          current: p.current,
          models: this.modelsCache.get(p.id)?.models ?? [],
          error: r.reason?.message || 'Failed to load models',
        };
      }),
    };
  }

  private async addProvider(p: { name: string; baseUrl: string; apiKey?: string }) {
    const url = checkBaseUrl(String(p.baseUrl ?? ''));
    if (!url.ok) throw new Error(url.reason === 'scheme' ? 'The address must start with http:// or https://' : 'The address is not valid.');
    const name = String(p.name ?? '').trim();
    if (!name) throw new Error('Give the provider a name.');
    let id = '';
    await patchGlobalConfig((c) => { id = addCustomProvider(c, { name, baseUrl: url.url, apiKey: String(p.apiKey ?? '') || 'no-key' }, ALL_PROVIDERS.map((x) => x.value)); });
    this.modelsCache.delete(id);
    return { id };
  }

  private async validateProviderId(raw: unknown): Promise<string> {
    if (typeof raw !== 'string') throw new Error('Unknown provider.');
    const id = raw.trim();
    if (!id || id === '__proto__' || id === 'constructor' || id === 'prototype') {
      throw new Error('Unknown provider.');
    }
    if (isExternalAgentProvider(id)) return id;
    const c = await this.readConfig();
    const isBuiltIn = ALL_PROVIDERS.some((x) => x.value === id);
    const isCustom = Object.prototype.hasOwnProperty.call(customProviders(c), id);
    if (!isBuiltIn && !isCustom) {
      throw new Error('No such provider.');
    }
    return id;
  }

  private async setProviderKey(p: { id: string; apiKey: string }) {
    const id = await this.validateProviderId(p.id);
    const listed = ALL_PROVIDERS.find((x) => x.value === id);
    await patchGlobalConfig((c) => {
      c.apiKeys = { ...(c.apiKeys || {}), [id]: String(p.apiKey) };
      if (listed && !Object.prototype.hasOwnProperty.call(customProviders(c), id)) {
        c.baseUrls = { ...(c.baseUrls || {}), [id]: c.baseUrls?.[id] || listed.baseUrl };
      }
      if (c.provider === id) c.apiKey = String(p.apiKey);
    });
    this.modelsCache.delete(id);
    return {};
  }

  private async removeProvider(id: string) {
    let removed = false;
    await patchGlobalConfig((c) => { removed = removeCustomProvider(c, id).removed; });
    this.modelsCache.delete(id);
    return { removed };
  }

  // ───────────────────────── files from the phone ─────────────────────────

  private async uploadBegin(ctx: PeerCtx, p: { name: string; mime: string; size: number }) {
    const size = Number(p.size);
    if (!Number.isFinite(size) || size < 0 || size > MAX_UPLOAD) throw new Error(`Files up to ${MAX_UPLOAD / 1073741824} GB can be sent.`);
    const name = safeName(String(p.name || 'file'));
    // The disk has to have room for it before the first piece is written: finding out halfway through is too late.
    const room = await fs.statfs(this.store.dir).then((st) => Number(st.bavail) * Number(st.bsize)).catch(() => Infinity);
    if (room !== Infinity && size + UPLOAD_RESERVE > room) {
      throw new Error(`Not enough room on this computer: ${(size / 1073741824).toFixed(2)} GB to save, ${(room / 1073741824).toFixed(2)} GB free.`);
    }
    // The same file sent again after a break continues where it stopped: a five gigabyte film is not sent twice.
    const key = crypto.createHash('sha1').update(`${ctx.did}:${name}:${size}`).digest('hex').slice(0, 16);
    const earlier = [...this.uploads.values()].find((u) => u.key === key && u.owner === ctx.did && Date.now() - u.at < UPLOAD_IDLE_MS);
    if (earlier) {
      earlier.at = Date.now();
      earlier.mime = String(p.mime || earlier.mime);
      return { uid: earlier.uid, got: earlier.got, resume: true };
    }
    if (this.uploads.size >= MAX_CONCURRENT_UPLOADS) {
      throw new Error(`Too many concurrent uploads (max ${MAX_CONCURRENT_UPLOADS}).`);
    }
    const uid = crypto.randomBytes(8).toString('hex');
    const dir = path.join(this.store.dir, 'uploads', uid);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, name);
    await fs.writeFile(file, '');
    this.uploads.set(uid, { uid, name, mime: String(p.mime || 'application/octet-stream'), size, file, got: 0, owner: ctx.did, at: Date.now(), key });
    return { uid, got: 0, resume: false };
  }

  private async uploadChunk(ctx: PeerCtx, p: { uid: string; data: string; offset?: number }) {
    const u = this.uploads.get(p.uid);
    if (!u || u.owner !== ctx.did) throw new Error('Unknown upload.');
    const prev = u.chain ?? Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
      const cur = this.uploads.get(p.uid);
      if (!cur || cur.owner !== ctx.did) throw new Error('Unknown upload.');
      const buf = Buffer.from(String(p.data), 'base64');
      // A piece that is already on the disk (the answer to it was lost on the way) is not written twice.
      const offset = Number.isFinite(Number(p.offset)) ? Number(p.offset) : cur.got;
      if (offset > cur.got) throw new Error(`A piece is missing: ${cur.got} of ${cur.size} bytes are here.`);
      if (offset + buf.length <= cur.got) { cur.at = Date.now(); return { got: cur.got }; }
      const start = Math.max(0, cur.got - offset);
      const part = buf.subarray(start);
      if (cur.got + part.length > cur.size) throw new Error('More data than announced.');
      await fs.appendFile(cur.file, part);
      cur.got += part.length;
      cur.at = Date.now();
      return { got: cur.got };
    });
    u.chain = run;
    return run;
  }

  private async uploadEnd(ctx: PeerCtx, p: { uid: string }) {
    const u = this.uploads.get(p.uid);
    if (!u || u.owner !== ctx.did) throw new Error('Unknown upload.');
    if (u.got !== u.size) throw new Error(`The file is incomplete (${u.got} of ${u.size} bytes).`);
    return { name: u.name, size: u.size };
  }

  /** The files the phone sent move into the folder of the chat, where the agent can reach them. */
  private async takeUploads(ctx: PeerCtx, s: OpenSession, uids: string[]) {
    const out: Array<{ name: string; mime: string; path: string }> = [];
    if (uids.length === 0) return out;
    const dest = path.join(s.cwd, '.devx', 'uploads');
    await fs.mkdir(dest, { recursive: true });
    for (const uid of uids) {
      const u = this.uploads.get(uid);
      if (!u || u.owner !== ctx.did || u.got !== u.size) throw new Error('A file is not fully uploaded.');
      let target = path.join(dest, u.name);
      for (let n = 2; fsSync.existsSync(target); n++) target = path.join(dest, `${path.parse(u.name).name}-${n}${path.extname(u.name)}`);
      try {
        await fs.rename(u.file, target);
      } catch (err: any) {
        if (err?.code === 'EXDEV' || err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES') {
          await fs.copyFile(u.file, target);
        } else {
          throw err;
        }
      }
      await fs.rm(path.dirname(u.file), { recursive: true, force: true });
      this.uploads.delete(uid);
      out.push({ name: path.basename(target), mime: u.mime, path: target });
    }
    return out;
  }
}

export function safeName(name: string): string {
  const base = path.basename(name).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '');
  return base.slice(0, 120) || 'file';
}
