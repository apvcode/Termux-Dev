import crypto from 'crypto';
import fsSync from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import qrcode from 'qrcode-terminal';
import WebSocket, { WebSocketServer } from 'ws';
import type { LLMProvider } from '../core/types.js';
import { DEVX_VERSION } from '../core/types.js';
import { ChatEngine } from './chat-engine.js';
import { ChatStore } from './chat-store.js';
import { NotebookAI } from './notebook-ai.js';
import { NotebookStore } from './notebook-store.js';
import { PersonalStore } from './personal-store.js';
import { SyncEngine } from '../sync/engine.js';
import { plainLine } from '../core/plain-text.js';
import { installCapabilities } from '../core/capabilities.js';
import { customProviders } from '../core/custom-providers.js';
import { ALL_PROVIDERS } from '../cli/providers.js';
import { removeUserServer, saveUserServers, userMcpFile } from '../mcp/manager.js';
import type { MCPServerConfig } from '../mcp/types.js';
import { autostartOn, autostartPlan, disableAutostart, enableAutostart } from '../remote/autostart.js';
import { CONFIG_PATH, patchGlobalConfig } from '../remote/config.js';
import { ConfirmAnswer, ConfirmRequest, PeerChannel, PeerCtx, RemoteHost, WorkerFactory } from '../remote/host.js';
import { RemoteStore } from '../remote/store.js';
import { serveControl } from '../remote/control.js';
import {
  ServeInfo,
  acquireServeLock,
  defaultDevxDir,
  releaseServeLock,
  removeServeInfo,
  writeServeInfo,
} from './discovery.js';
import { extractBearerToken, generateToken, isAllowedLocalHost, isAllowedOrigin, verifyToken } from './security.js';

export interface CoreServerOptions {
  devxDir?: string;
  configPath?: string;
  store?: RemoteStore;
  port?: number;
  managedBy?: 'daemon' | 'managed';
  withRemote?: boolean;
  withControl?: boolean;
  devOrigin?: string;
  idleGraceMs?: number;
  workerFactory?: WorkerFactory;
  chatProviderFactory?: (config: any) => LLMProvider;
  log?: (line: string) => void;
  onStop?: () => void;
}

const DEFAULT_PORT = 47820;
const HELLO_TIMEOUT_MS = 2000;
const DEFAULT_IDLE_GRACE_MS = 30_000;

export class CoreServer {
  readonly devxDir: string;
  readonly store: RemoteStore;
  readonly host: RemoteHost;
  readonly managedBy: 'daemon' | 'managed';
  readonly token: string;
  readonly chatStore: ChatStore;
  readonly notebookStore: NotebookStore;
  readonly notebookAI: NotebookAI;
  readonly personalStore: PersonalStore;
  readonly syncEngine: SyncEngine;
  readonly chatEngine: ChatEngine;

  private requestedPort: number;
  private withRemote: boolean;
  private withControl: boolean;
  private devOrigin?: string;
  private idleGraceMs: number;
  private log: (line: string) => void;
  private onStop?: () => void;

  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private controlServer: net.Server | null = null;
  private actualPort = 0;
  private startedAt = 0;
  private stopping = false;
  private stopPromise: Promise<void> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private pendingConfirm: { id: number; resolve: (ok: boolean) => boolean } | null = null;
  private nextConfirmId = 1;
  private pendingPair: { id: number; resolve: (ok: boolean) => void; timer: NodeJS.Timeout } | null = null;
  private nextPairId = 1;
  private peerUploads = new Map<string, { path: string; total: number; parts: Map<number, Buffer> }>();
  private activeSyncPeerName: string | null = null;
  private sockets = new Set<WebSocket>();

  constructor(opts: CoreServerOptions = {}) {
    this.devxDir = opts.devxDir ? path.resolve(opts.devxDir) : defaultDevxDir();
    this.store = opts.store ?? new RemoteStore(opts.devxDir ? path.join(this.devxDir, 'remote') : undefined);
    this.managedBy = opts.managedBy ?? 'daemon';
    this.requestedPort = opts.port ?? DEFAULT_PORT;
    this.withRemote = opts.withRemote ?? false;
    this.withControl = opts.withControl ?? true;
    this.devOrigin = opts.devOrigin;
    this.idleGraceMs = opts.idleGraceMs ?? DEFAULT_IDLE_GRACE_MS;
    this.log = opts.log ?? (() => {});
    this.onStop = opts.onStop;
    this.token = generateToken();

    this.host = new RemoteHost(this.store, {
      workerFactory: opts.workerFactory,
      remote: this.withRemote,
      log: this.log,
      onLocalRpc: (ctx, method, params) => this.handleLocalRpc(ctx, method, params),
      onPeerRpc: (ctx, method, params) => this.handlePeerRpc(ctx, method, params),
    });

    this.chatStore = new ChatStore(this.devxDir);
    this.notebookStore = new NotebookStore(this.devxDir, this.chatStore);
    this.notebookAI = new NotebookAI({
      store: this.notebookStore,
      providerFactory: opts.chatProviderFactory,
    });
    this.personalStore = new PersonalStore(this.devxDir, this.chatStore, this.notebookStore);
    this.syncEngine = new SyncEngine({
      devxDir: this.devxDir,
      configPath: opts.configPath,
      chatStore: this.chatStore,
      notebookStore: this.notebookStore,
      personalStore: this.personalStore,
      broadcast: (ev) => this.host.broadcastLocal(ev),
      log: this.log,
    });
    this.chatEngine = new ChatEngine({
      store: this.chatStore,
      notebookStore: this.notebookStore,
      personalStore: this.personalStore,
      broadcast: (ev) => this.host.broadcastLocal(ev),
      providerFactory: opts.chatProviderFactory,
      log: this.log,
    });
  }

  get port(): number {
    return this.actualPort;
  }

  info(): ServeInfo {
    return {
      version: 1,
      pid: process.pid,
      port: this.actualPort,
      wsUrl: `ws://127.0.0.1:${this.actualPort}/ws`,
      httpUrl: `http://127.0.0.1:${this.actualPort}`,
      token: this.token,
      startedAt: this.startedAt,
      managedBy: this.managedBy,
      devxVersion: DEVX_VERSION,
      hostId: this.host.hostId,
      capabilities: ['agent', 'chat', 'remote', 'sync'],
    };
  }

  async start(): Promise<ServeInfo> {
    installCapabilities();
    acquireServeLock(this.devxDir);
    try {
      this.startedAt = Date.now();
      await this.host.start();
      this.setupControlOrConfirm();

      this.wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
      this.httpServer = http.createServer((req, res) => this.handleHttp(req, res));
      this.httpServer.on('upgrade', (req, socket, head) => this.handleUpgrade(req, socket as net.Socket, head));

      const candidates =
        this.requestedPort === 0
          ? [0]
          : [this.requestedPort, this.requestedPort + 1, this.requestedPort + 2, this.requestedPort + 3, 0];

      let boundPort = 0;
      for (const candidate of candidates) {
        try {
          boundPort = await this.listenLoopback(candidate);
          break;
        } catch (err: any) {
          if (err?.code !== 'EADDRINUSE' || candidate === 0) throw err;
        }
      }
      this.actualPort = boundPort;

      const info = this.info();
      writeServeInfo(info, this.devxDir);
      this.log(`devx serve started (${this.managedBy}) on 127.0.0.1:${this.actualPort}`);
      return info;
    } catch (err) {
      await this.stop().catch(() => {});
      throw err;
    } finally {
      releaseServeLock(this.devxDir);
    }
  }

  async stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    this.stopping = true;
    this.stopPromise = (async () => {
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
      }
      if (this.pendingConfirm) {
        this.pendingConfirm.resolve(false);
        this.pendingConfirm = null;
      }
      this.chatEngine.stopAll();
      this.syncEngine.stop();
      for (const ws of [...this.sockets]) {
        try { ws.close(1001, 'Server stopping'); } catch {}
      }
      this.sockets.clear();
      try { this.controlServer?.close(); } catch {}
      this.controlServer = null;
      if (this.wss) {
        await new Promise<void>((resolve) => this.wss!.close(() => resolve())).catch(() => {});
        this.wss = null;
      }
      if (this.httpServer) {
        await new Promise<void>((resolve) => this.httpServer!.close(() => resolve())).catch(() => {});
        this.httpServer = null;
      }
      await this.host.stop().catch(() => {});
      removeServeInfo(this.devxDir, process.pid);
      this.log('devx serve stopped');
      this.onStop?.();
    })();
    return this.stopPromise;
  }

  private listenLoopback(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const srv = this.httpServer!;
      const onError = (err: Error) => {
        srv.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        srv.off('error', onError);
        const addr = srv.address();
        if (!addr || typeof addr === 'string') return reject(new Error('Failed to resolve bound port'));
        resolve(addr.port);
      };
      srv.once('error', onError);
      srv.once('listening', onListening);
      srv.listen(port, '127.0.0.1');
    });
  }

  private setupControlOrConfirm(): void {
    if (this.withControl) {
      this.controlServer = serveControl(this.host, () => void this.stop(), this.store.dir, {
        hasExtraDeciders: () => this.host.connectedClients().some((c) => c.type !== 'phone'),
        onConfirmBroadcast: (req, resolve) => {
          this.pendingConfirm = { id: req.id, resolve };
          this.host.broadcastLocal({ e: 'confirm-request', ...req });
        },
        onConfirmDone: (id, ok) => {
          if (this.pendingConfirm?.id === id) this.pendingConfirm = null;
          this.host.broadcastLocal({ e: 'confirm-done', id, ok });
        },
      });
      return;
    }

    this.host.onConfirmRequest = (r: ConfirmRequest) => {
      if (this.pendingConfirm) return Promise.resolve<ConfirmAnswer>('busy');
      const hasClients = this.host.connectedClients().some((c) => c.type !== 'phone');
      if (!hasClients) return Promise.resolve<ConfirmAnswer>('nobody');
      const id = this.nextConfirmId++;
      return new Promise<ConfirmAnswer>((resolve) => {
        let done = false;
        const finish = (answer: ConfirmAnswer) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (this.pendingConfirm?.id === id) this.pendingConfirm = null;
          this.host.broadcastLocal({ e: 'confirm-done', id, ok: answer === 'yes' });
          resolve(answer);
        };
        const timer = setTimeout(() => finish('timeout'), 60_000);
        timer.unref();
        this.pendingConfirm = {
          id,
          resolve: (ok: boolean) => {
            if (done) return false;
            finish(ok ? 'yes' : 'no');
            return true;
          },
        };
        this.host.broadcastLocal({
          e: 'confirm-request',
          id,
          kind: r.kind,
          title: r.title,
          lines: r.lines,
          from: r.from,
        });
      });
    };
  }

  private handleHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (!isAllowedLocalHost(req.headers.host, this.actualPort)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    const urlPath = (req.url || '').split('?')[0];
    if (req.method === 'GET' && urlPath === '/healthz') {
      const token = extractBearerToken(req.headers.authorization);
      if (!verifyToken(this.token, token)) {
        res.writeHead(401, { 'Content-Type': 'text/plain' });
        res.end('Unauthorized');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(
        JSON.stringify({
          ok: true,
          pid: process.pid,
          hostId: this.host.hostId,
          version: DEVX_VERSION,
          managedBy: this.managedBy,
          uptime: this.host.uptime(),
        }),
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }

  private handleUpgrade(req: http.IncomingMessage, socket: net.Socket, head: Buffer): void {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!isAllowedLocalHost(req.headers.host, this.actualPort) || !isAllowedOrigin(req.headers.origin, this.devOrigin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    this.wss!.handleUpgrade(req, socket, head, (ws) => this.handleWsConnection(ws, req));
  }

  private handleWsConnection(ws: WebSocket, req: http.IncomingMessage): void {
    this.sockets.add(ws);
    const headerToken = extractBearerToken(req.headers.authorization);
    const headerAuthed = headerToken !== null && verifyToken(this.token, headerToken);

    let attached: ReturnType<RemoteHost['attachLocalPeer']> | null = null;
    const helloTimer = setTimeout(() => {
      if (!attached) {
        try { ws.close(4001, 'Unauthorized'); } catch {}
      }
    }, HELLO_TIMEOUT_MS);
    helloTimer.unref();

    ws.on('message', (data) => {
      let msg: any;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        if (!attached) {
          try { ws.close(4001, 'Unauthorized'); } catch {}
        }
        return;
      }

      if (!attached) {
        if (msg?.k !== 'req' || typeof msg.id !== 'number' || msg.m !== 'hello') {
          clearTimeout(helloTimer);
          try { ws.close(4001, 'Unauthorized'); } catch {}
          return;
        }
        const payloadToken = msg.p?.token;
        if (!headerAuthed && !verifyToken(this.token, payloadToken)) {
          clearTimeout(helloTimer);
          try { ws.close(4001, 'Unauthorized'); } catch {}
          return;
        }
        clearTimeout(helloTimer);
        if (this.idleTimer) {
          clearTimeout(this.idleTimer);
          this.idleTimer = null;
        }

        const clientType: 'cli' | 'desktop' = msg.p?.clientType === 'cli' ? 'cli' : 'desktop';
        const clientName = plainLine(msg.p?.name || clientType, 60) || clientType;
        const clientId = `${clientType}-${crypto.randomBytes(6).toString('hex')}`;
        const channel: PeerChannel = {
          link: { kind: 'local-ws' },
          send: (out: any) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify(out));
            }
          },
          close: () => {
            try { ws.close(); } catch {}
          },
        };
        attached = this.host.attachLocalPeer(channel, { id: clientId, clientType, name: clientName });
        attached.ctx.profile = {
          name: typeof msg.p?.name === 'string' ? plainLine(msg.p.name, 60) : undefined,
          memory: msg.p?.memory === true,
        };
        ws.send(
          JSON.stringify({
            k: 'res',
            id: msg.id,
            ok: true,
            r: {
              host: this.host.hostInfo(),
              sessions: this.host.openSessions(),
              clientId,
            },
          }),
        );
        return;
      }

      void attached.onMessage(msg);
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      this.sockets.delete(ws);
      if (attached) {
        attached.onClose();
        attached = null;
        this.scheduleIdleCheck();
      }
    });

    ws.on('error', () => {});
  }

  private async handleLocalRpc(
    _ctx: PeerCtx,
    method: string,
    params: any,
  ): Promise<{ handled: boolean; result?: any }> {
    switch (method) {
      case 'serve.status':
        return {
          handled: true,
          result: {
            pid: process.pid,
            version: DEVX_VERSION,
            uptime: this.host.uptime(),
            managedBy: this.managedBy,
            port: this.actualPort,
            clients: this.host.connectedClients(),
            sessions: this.host.openSessions(),
            remote: {
              running: this.host.isRemoteActive(),
              port: this.host.directPort(),
              relay: this.host.relayStatus(),
              connectedPhones: this.host.connectedDevices(),
            },
          },
        };
      case 'serve.shutdown':
        this.host.broadcastLocal({ e: 'serve.stopping', reason: 'shutdown' });
        setImmediate(() => void this.stop());
        return { handled: true, result: { stopping: true } };
      case 'confirm.decision': {
        if (!this.pendingConfirm || Number(params?.qid) !== this.pendingConfirm.id) {
          return { handled: true, result: { ok: false } };
        }
        const resolved = this.pendingConfirm.resolve(params?.ok === true);
        return { handled: true, result: { ok: resolved } };
      }
      case 'remote.enable': {
        await this.host.enableRemote();
        return { handled: true, result: { running: true, port: this.host.directPort() } };
      }
      case 'remote.status': {
        return {
          handled: true,
          result: {
            running: this.host.isRemoteActive(),
            port: this.host.directPort(),
            name: this.store.settings.name,
            devices: this.store.listDevices().map((d) => ({ did: d.did, name: d.name, lastSeen: d.lastSeen })),
          },
        };
      }
      case 'remote.pair': {
        await this.host.enableRemote();
        this.host.onPairRequest = (req) =>
          new Promise<boolean>((resolve) => {
            if (this.pendingPair) {
              clearTimeout(this.pendingPair.timer);
              this.pendingPair.resolve(false);
            }
            const id = this.nextPairId++;
            const timer = setTimeout(() => {
              if (this.pendingPair?.id === id) {
                this.pendingPair = null;
                resolve(false);
              }
            }, 60_000);
            timer.unref();
            this.pendingPair = {
              id,
              timer,
              resolve: (ok) => {
                clearTimeout(timer);
                if (this.pendingPair?.id === id) this.pendingPair = null;
                this.host.broadcastLocal({ e: 'remote.devices', devices: this.store.listDevices().map((d) => ({ did: d.did, name: d.name, lastSeen: d.lastSeen })) });
                resolve(ok);
              },
            };
            this.host.broadcastLocal({
              e: 'remote.pair.request',
              id,
              name: req.name,
              sas: req.sas,
              via: req.via,
            });
          });
        const pair = this.host.beginPairing();
        const qrModules = await generateQrMatrix(pair.uri);
        return {
          handled: true,
          result: {
            uri: pair.uri,
            expiresAt: pair.expiresAt,
            qrModules,
            running: this.host.isRemoteActive(),
            port: this.host.directPort(),
            devices: this.store.listDevices().map((d) => ({ did: d.did, name: d.name, lastSeen: d.lastSeen })),
          },
        };
      }
      case 'remote.pair.decision': {
        if (!this.pendingPair || Number(params?.id) !== this.pendingPair.id) {
          return { handled: true, result: { ok: false } };
        }
        this.pendingPair.resolve(params?.ok === true);
        return { handled: true, result: { ok: true } };
      }
      case 'remote.device.remove': {
        const target = String(params?.did ?? '').trim();
        if (target) this.store.removeDevice(target);
        const devices = this.store.listDevices().map((d) => ({ did: d.did, name: d.name, lastSeen: d.lastSeen }));
        this.host.broadcastLocal({ e: 'remote.devices', devices });
        return { handled: true, result: { ok: true, devices } };
      }
      case 'settings.get':
        return { handled: true, result: { settings: this.readSanitizedSettings() } };
      case 'settings.patch': {
        const patch = params?.patch && typeof params.patch === 'object' ? params.patch : {};
        await patchGlobalConfig((c) => {
          if (typeof patch.language === 'string') c.language = patch.language;
          if (typeof patch.theme === 'string') c.theme = patch.theme;
          if (typeof patch.model === 'string') c.model = patch.model;
          if (typeof patch.maxIterations === 'number' && Number.isFinite(patch.maxIterations) && patch.maxIterations >= 1) {
            c.maxIterations = Math.round(patch.maxIterations);
          }
          if (typeof patch.maxContextTokens === 'number' && Number.isFinite(patch.maxContextTokens) && patch.maxContextTokens >= 0) {
            c.maxContextTokens = Math.round(patch.maxContextTokens);
          }
          if (typeof patch.provider === 'string' && patch.provider.trim()) {
            const pid = patch.provider.trim();
            c.provider = pid;
            const custom = customProviders(c)[pid];
            const listed = ALL_PROVIDERS.find((p) => p.value === pid);
            const nextBase = c.baseUrls?.[pid] || custom?.baseUrl || listed?.baseUrl;
            if (nextBase) c.baseUrl = nextBase;
            if (c.apiKeys?.[pid] !== undefined) c.apiKey = c.apiKeys[pid];
          }
        });
        if (patch.remote && typeof patch.remote === 'object') {
          let changed = false;
          if (typeof patch.remote.name === 'string' && patch.remote.name.trim()) {
            this.store.settings.name = plainLine(patch.remote.name, 40) || this.store.settings.name;
            changed = true;
          }
          if (typeof patch.remote.relay === 'boolean') {
            this.store.settings.relay = patch.remote.relay;
            changed = true;
          }
          if (changed) this.store.saveSettings();
        }
        const settings = this.readSanitizedSettings();
        this.host.broadcastLocal({ e: 'settings.updated', settings });
        return { handled: true, result: { settings } };
      }
      case 'settings.autostart.get':
        return { handled: true, result: { supported: !!autostartPlan(), enabled: autostartOn() } };
      case 'settings.autostart.set':
        if (params?.enabled) enableAutostart();
        else disableAutostart();
        return { handled: true, result: { enabled: autostartOn() } };
      case 'mcp.list': {
        const file = userMcpFile();
        let raw: any = {};
        try { raw = JSON.parse(fsSync.readFileSync(file, 'utf8')); } catch {}
        const map: Record<string, MCPServerConfig> = raw?.mcpServers && typeof raw.mcpServers === 'object' ? raw.mcpServers : {};
        const servers = Object.entries(map).map(([name, cfg]) => ({
          name,
          command: cfg?.command,
          args: Array.isArray(cfg?.args) ? cfg.args : undefined,
          url: cfg?.url,
          hasEnv: Boolean(cfg?.env && Object.keys(cfg.env).length > 0),
        }));
        return { handled: true, result: { servers } };
      }
      case 'mcp.add': {
        const name = String(params?.name ?? '').trim();
        if (!name) throw new Error('Give the MCP server a name.');
        const url = typeof params?.url === 'string' ? params.url.trim() : '';
        const command = typeof params?.command === 'string' ? params.command.trim() : '';
        let cfg: MCPServerConfig;
        if (url) {
          let parsed: URL;
          try { parsed = new URL(url); } catch { throw new Error('The MCP URL is not valid.'); }
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new Error('The MCP URL must start with http:// or https://');
          }
          cfg = { url: parsed.toString() };
        } else if (command) {
          const args = Array.isArray(params?.args) ? params.args.map(String).filter(Boolean) : undefined;
          cfg = args && args.length > 0 ? { command, args } : { command };
        } else {
          throw new Error('Specify either command or url for the MCP server.');
        }
        saveUserServers({ [name]: cfg }, true);
        this.host.broadcastLocal({ e: 'mcp.updated' });
        return { handled: true, result: { added: true, name } };
      }
      case 'mcp.remove': {
        const name = String(params?.name ?? '').trim();
        const removed = name ? removeUserServer(name) : false;
        if (removed) this.host.broadcastLocal({ e: 'mcp.updated' });
        return { handled: true, result: { removed } };
      }
      case 'chat.list': {
        const chats = this.chatStore.listChats({
          search: typeof params?.search === 'string' ? params.search : undefined,
          projectId: params?.projectId !== undefined ? params.projectId : undefined,
          archived: params?.archived === true,
        });
        return { handled: true, result: { chats } };
      }
      case 'chat.create': {
        const nbId = typeof params?.notebookId === 'string' && params.notebookId ? params.notebookId : null;
        const nb = nbId ? this.notebookStore.getNotebook(nbId) : null;
        if (nbId && !nb) throw new Error('Notebook not found');
        const chat = this.chatStore.createChat({
          title: typeof params?.title === 'string' ? params.title : undefined,
          projectId: nb ? null : params?.projectId ?? null,
          spaceKind: nb ? nb.kind : undefined,
          spaceId: nb ? nb.id : undefined,
          spaceName: nb ? nb.name : undefined,
          model: params?.model ?? nb?.defaultModel ?? null,
          temporary: params?.temporary === true,
        });
        this.host.broadcastLocal({ e: 'chat.list.updated' });
        return { handled: true, result: { chat } };
      }
      case 'chat.get': {
        const data = this.chatStore.getChatData(String(params?.chatId ?? ''));
        if (!data) throw new Error('Chat not found');
        return { handled: true, result: data };
      }
      case 'chat.update': {
        const chat = this.chatStore.updateChat(String(params?.chatId ?? ''), {
          title: typeof params?.title === 'string' ? params.title : undefined,
          pinned: typeof params?.pinned === 'boolean' ? params.pinned : undefined,
          archived: typeof params?.archived === 'boolean' ? params.archived : undefined,
          locked: typeof params?.locked === 'boolean' ? params.locked : undefined,
          model: params?.model !== undefined ? params.model : undefined,
          projectId: params?.projectId !== undefined ? params.projectId : undefined,
        });
        if (!chat) throw new Error('Chat not found');
        this.host.broadcastLocal({ e: 'chat.updated', chatId: chat.id });
        this.host.broadcastLocal({ e: 'chat.list.updated' });
        return { handled: true, result: { chat } };
      }
      case 'chat.delete': {
        const chatId = String(params?.chatId ?? '');
        this.chatEngine.stop(chatId);
        const deleted = this.chatStore.deleteChat(chatId);
        if (deleted) this.host.broadcastLocal({ e: 'chat.list.updated' });
        return { handled: true, result: { deleted } };
      }
      case 'chat.send': {
        const res = await this.chatEngine.sendMessage({
          chatId: String(params?.chatId ?? ''),
          text: String(params?.text ?? ''),
          parentId: params?.parentId !== undefined ? params.parentId : undefined,
          attachments: Array.isArray(params?.attachments) ? params.attachments : undefined,
          webSearch: params?.webSearch === true,
          model: typeof params?.model === 'string' ? params.model : undefined,
          provider: typeof params?.provider === 'string' ? params.provider : undefined,
        });
        return { handled: true, result: res };
      }
      case 'chat.edit': {
        const res = await this.chatEngine.editMessage({
          chatId: String(params?.chatId ?? ''),
          messageId: String(params?.messageId ?? ''),
          text: String(params?.text ?? ''),
          attachments: Array.isArray(params?.attachments) ? params.attachments : undefined,
          webSearch: params?.webSearch === true,
          model: typeof params?.model === 'string' ? params.model : undefined,
          provider: typeof params?.provider === 'string' ? params.provider : undefined,
        });
        return { handled: true, result: res };
      }
      case 'chat.regenerate': {
        const res = await this.chatEngine.regenerate({
          chatId: String(params?.chatId ?? ''),
          messageId: String(params?.messageId ?? ''),
          webSearch: params?.webSearch === true,
          model: typeof params?.model === 'string' ? params.model : undefined,
          provider: typeof params?.provider === 'string' ? params.provider : undefined,
        });
        return { handled: true, result: res };
      }
      case 'chat.branch.select': {
        const data = this.chatStore.selectBranch(
          String(params?.chatId ?? ''),
          params?.parentId ?? null,
          String(params?.childId ?? ''),
        );
        this.host.broadcastLocal({ e: 'chat.updated', chatId: data.chat.id });
        return { handled: true, result: data };
      }
      case 'chat.stop': {
        const stopped = this.chatEngine.stop(String(params?.chatId ?? ''));
        return { handled: true, result: { stopped } };
      }
      case 'chat.answer': {
        const ok = this.chatEngine.answerQuestion(
          String(params?.chatId ?? ''),
          Number(params?.qid),
          Array.isArray(params?.answers) ? params.answers : [],
        );
        return { handled: true, result: { ok } };
      }
      case 'project.list': {
        const projects = this.chatStore.listProjects(params?.includeArchived === true);
        return { handled: true, result: { projects } };
      }
      case 'project.create': {
        const project = this.chatStore.createProject({
          name: String(params?.name ?? ''),
          description: typeof params?.description === 'string' ? params.description : '',
          instructions: typeof params?.instructions === 'string' ? params.instructions : '',
          look: params?.look,
          defaultModel: params?.defaultModel ?? null,
        });
        this.host.broadcastLocal({ e: 'project.list.updated' });
        return { handled: true, result: { project } };
      }
      case 'project.update': {
        const project = this.chatStore.updateProject(String(params?.projectId ?? ''), {
          name: typeof params?.name === 'string' ? params.name : undefined,
          description: typeof params?.description === 'string' ? params.description : undefined,
          instructions: typeof params?.instructions === 'string' ? params.instructions : undefined,
          look: params?.look,
          defaultModel: params?.defaultModel !== undefined ? params.defaultModel : undefined,
          pinned: typeof params?.pinned === 'boolean' ? params.pinned : undefined,
          archived: typeof params?.archived === 'boolean' ? params.archived : undefined,
        });
        if (!project) throw new Error('Project not found');
        this.host.broadcastLocal({ e: 'project.list.updated' });
        this.host.broadcastLocal({ e: 'chat.list.updated' });
        return { handled: true, result: { project } };
      }
      case 'project.delete': {
        const deleted = this.chatStore.deleteProject(String(params?.projectId ?? ''));
        if (deleted) {
          this.host.broadcastLocal({ e: 'project.list.updated' });
          this.host.broadcastLocal({ e: 'chat.list.updated' });
        }
        return { handled: true, result: { deleted } };
      }
      case 'blob.get': {
        const hash = String(params?.hash ?? '');
        const buf = this.chatStore.readBlob(hash);
        if (!buf) throw new Error('Blob not found');
        const base64 = buf.toString('base64');
        const mime = typeof params?.mime === 'string' && params.mime ? params.mime : 'application/octet-stream';
        return { handled: true, result: { base64, dataUrl: `data:${mime};base64,${base64}` } };
      }
      case 'notebook.list': {
        const notebooks = this.notebookStore.listNotebooks(params?.includeArchived === true);
        return { handled: true, result: { notebooks } };
      }
      case 'notebook.create': {
        const notebook = this.notebookStore.createNotebook({
          name: String(params?.name ?? ''),
          kind: params?.kind === 'ideas' ? 'ideas' : 'study',
          description: typeof params?.description === 'string' ? params.description : '',
          instructions: typeof params?.instructions === 'string' ? params.instructions : '',
          goal: typeof params?.goal === 'string' ? params.goal : '',
          look: params?.look,
          defaultModel: params?.defaultModel ?? null,
          cheatsheet: typeof params?.cheatsheet === 'string' ? params.cheatsheet : '',
        });
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        return { handled: true, result: { notebook } };
      }
      case 'notebook.get': {
        const data = this.notebookStore.getNotebookData(String(params?.notebookId ?? ''));
        if (!data) throw new Error('Notebook not found');
        return { handled: true, result: data };
      }
      case 'notebook.update': {
        const notebook = this.notebookStore.updateNotebook(String(params?.notebookId ?? ''), {
          kind: params?.kind,
          name: typeof params?.name === 'string' ? params.name : undefined,
          description: typeof params?.description === 'string' ? params.description : undefined,
          instructions: typeof params?.instructions === 'string' ? params.instructions : undefined,
          goal: typeof params?.goal === 'string' ? params.goal : undefined,
          look: params?.look,
          defaultModel: params?.defaultModel !== undefined ? params.defaultModel : undefined,
          cheatsheet: typeof params?.cheatsheet === 'string' ? params.cheatsheet : undefined,
          pinned: typeof params?.pinned === 'boolean' ? params.pinned : undefined,
          archived: typeof params?.archived === 'boolean' ? params.archived : undefined,
        });
        if (!notebook) throw new Error('Notebook not found');
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId: notebook.id });
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        return { handled: true, result: { notebook } };
      }
      case 'notebook.delete': {
        const notebookId = String(params?.notebookId ?? '');
        const deleted = this.notebookStore.deleteNotebook(notebookId);
        if (deleted) this.host.broadcastLocal({ e: 'notebook.list.updated' });
        return { handled: true, result: { deleted } };
      }
      case 'notebook.source.add': {
        const notebookId = String(params?.notebookId ?? '');
        let source;
        if (params?.kind === 'web' && typeof params?.url === 'string' && !params?.text && !params?.dataBase64) {
          source = await this.notebookAI.addWebSource(
            notebookId,
            params.url,
            typeof params?.title === 'string' ? params.title : undefined,
          );
        } else {
          source = this.notebookStore.addSource(notebookId, {
            kind: params?.kind,
            title: String(params?.title ?? 'Источник'),
            text: typeof params?.text === 'string' ? params.text : undefined,
            dataBase64: typeof params?.dataBase64 === 'string' ? params.dataBase64 : undefined,
            mime: typeof params?.mime === 'string' ? params.mime : undefined,
            url: typeof params?.url === 'string' ? params.url : null,
          });
        }
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        return { handled: true, result: { source } };
      }
      case 'notebook.source.toggle': {
        const notebookId = String(params?.notebookId ?? '');
        const source = this.notebookStore.toggleSource(
          notebookId,
          String(params?.sourceId ?? ''),
          params?.enabled !== undefined ? Boolean(params.enabled) : undefined,
        );
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        return { handled: true, result: { source } };
      }
      case 'notebook.source.delete': {
        const notebookId = String(params?.notebookId ?? '');
        const deleted = this.notebookStore.deleteSource(notebookId, String(params?.sourceId ?? ''));
        if (deleted) {
          this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
          this.host.broadcastLocal({ e: 'notebook.list.updated' });
        }
        return { handled: true, result: { deleted } };
      }
      case 'notebook.source.read': {
        const res = this.notebookStore.readSourceText(
          String(params?.notebookId ?? ''),
          String(params?.sourceId ?? ''),
        );
        return { handled: true, result: res };
      }
      case 'notebook.cards.create': {
        const notebookId = String(params?.notebookId ?? '');
        const card = this.notebookStore.createCard(notebookId, {
          front: String(params?.front ?? ''),
          back: String(params?.back ?? ''),
          topic: typeof params?.topic === 'string' ? params.topic : '',
        });
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        return { handled: true, result: { card } };
      }
      case 'notebook.cards.update': {
        const notebookId = String(params?.notebookId ?? '');
        const card = this.notebookStore.updateCard(notebookId, String(params?.cardId ?? ''), {
          front: typeof params?.front === 'string' ? params.front : undefined,
          back: typeof params?.back === 'string' ? params.back : undefined,
          topic: typeof params?.topic === 'string' ? params.topic : undefined,
        });
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        return { handled: true, result: { card } };
      }
      case 'notebook.cards.delete': {
        const notebookId = String(params?.notebookId ?? '');
        const deleted = this.notebookStore.deleteCard(notebookId, String(params?.cardId ?? ''));
        if (deleted) {
          this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
          this.host.broadcastLocal({ e: 'notebook.list.updated' });
        }
        return { handled: true, result: { deleted } };
      }
      case 'notebook.cards.review': {
        const notebookId = String(params?.notebookId ?? '');
        const card = this.notebookStore.reviewCard(
          notebookId,
          String(params?.cardId ?? ''),
          params?.rating,
        );
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        return { handled: true, result: { card } };
      }
      case 'notebook.cards.generate': {
        const notebookId = String(params?.notebookId ?? '');
        const cards = await this.notebookAI.generateFlashcards(
          notebookId,
          typeof params?.count === 'number' ? params.count : 8,
        );
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        return { handled: true, result: { cards } };
      }
      case 'notebook.map.save': {
        const notebookId = String(params?.notebookId ?? '');
        const conceptMap = this.notebookStore.saveConceptMap(
          notebookId,
          Array.isArray(params?.concepts) ? params.concepts : [],
          Array.isArray(params?.links) ? params.links : [],
        );
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        return { handled: true, result: { conceptMap } };
      }
      case 'notebook.map.generate': {
        const notebookId = String(params?.notebookId ?? '');
        const conceptMap = await this.notebookAI.generateConceptMap(notebookId);
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        return { handled: true, result: { conceptMap } };
      }
      case 'persona.get': {
        return { handled: true, result: { persona: this.personalStore.getPersona() } };
      }
      case 'persona.update': {
        const persona = this.personalStore.updatePersona({
          assistantName: typeof params?.assistantName === 'string' ? params.assistantName : undefined,
          stylePreset: params?.stylePreset !== undefined ? params.stylePreset : undefined,
          traits: params?.traits && typeof params.traits === 'object' ? params.traits : undefined,
          customInstructions:
            typeof params?.customInstructions === 'string' ? params.customInstructions : undefined,
        });
        this.host.broadcastLocal({ e: 'persona.updated', persona });
        return { handled: true, result: { persona } };
      }
      case 'memory.list': {
        const notes = this.personalStore.listMemory({
          scope: params?.scope,
          spaceId: params?.spaceId !== undefined ? params.spaceId : undefined,
          search: typeof params?.search === 'string' ? params.search : undefined,
          includeExpired: params?.includeExpired === true,
        });
        return { handled: true, result: { notes } };
      }
      case 'memory.create': {
        const note = this.personalStore.createMemory({
          text: String(params?.text ?? ''),
          scope: params?.scope,
          spaceId: params?.spaceId ?? null,
          expiresAt: params?.expiresAt ?? null,
        });
        this.host.broadcastLocal({ e: 'memory.updated' });
        return { handled: true, result: { note } };
      }
      case 'memory.update': {
        const note = this.personalStore.updateMemory(String(params?.id ?? ''), {
          text: typeof params?.text === 'string' ? params.text : undefined,
          expiresAt: params?.expiresAt !== undefined ? params.expiresAt : undefined,
        });
        if (!note) throw new Error('Memory note not found');
        this.host.broadcastLocal({ e: 'memory.updated' });
        return { handled: true, result: { note } };
      }
      case 'memory.delete': {
        const deleted = this.personalStore.deleteMemory(String(params?.id ?? ''));
        if (deleted) this.host.broadcastLocal({ e: 'memory.updated' });
        return { handled: true, result: { deleted } };
      }
      case 'skills.list': {
        const skills = this.personalStore.listSkills();
        return { handled: true, result: { skills } };
      }
      case 'skills.create': {
        const skill = this.personalStore.createSkill({
          name: String(params?.name ?? ''),
          description: typeof params?.description === 'string' ? params.description : '',
          slashCommand: params?.slashCommand ?? null,
          instructionsMarkdown:
            typeof params?.instructionsMarkdown === 'string' ? params.instructionsMarkdown : '',
          scope: params?.scope,
          projectId: params?.projectId ?? null,
          enabled: params?.enabled,
        });
        this.host.broadcastLocal({ e: 'skills.updated' });
        return { handled: true, result: { skill } };
      }
      case 'skills.update': {
        const skill = this.personalStore.updateSkill(String(params?.id ?? ''), {
          name: typeof params?.name === 'string' ? params.name : undefined,
          description: typeof params?.description === 'string' ? params.description : undefined,
          slashCommand: params?.slashCommand !== undefined ? params.slashCommand : undefined,
          instructionsMarkdown:
            typeof params?.instructionsMarkdown === 'string'
              ? params.instructionsMarkdown
              : undefined,
          enabled: typeof params?.enabled === 'boolean' ? params.enabled : undefined,
        });
        if (!skill) throw new Error('Skill not found');
        this.host.broadcastLocal({ e: 'skills.updated' });
        return { handled: true, result: { skill } };
      }
      case 'skills.toggle': {
        const skill = this.personalStore.toggleSkill(
          String(params?.id ?? ''),
          params?.enabled !== undefined ? Boolean(params.enabled) : undefined,
        );
        this.host.broadcastLocal({ e: 'skills.updated' });
        return { handled: true, result: { skill } };
      }
      case 'skills.delete': {
        const deleted = this.personalStore.deleteSkill(String(params?.id ?? ''));
        if (deleted) this.host.broadcastLocal({ e: 'skills.updated' });
        return { handled: true, result: { deleted } };
      }
      case 'library.list': {
        const files = this.personalStore.listLibrary({
          search: typeof params?.search === 'string' ? params.search : undefined,
          kind: params?.kind,
        });
        return { handled: true, result: { files } };
      }
      case 'library.upload': {
        const file = this.personalStore.uploadLibraryFile({
          name: String(params?.name ?? 'file'),
          mime: typeof params?.mime === 'string' ? params.mime : undefined,
          dataBase64: typeof params?.dataBase64 === 'string' ? params.dataBase64 : undefined,
          text: typeof params?.text === 'string' ? params.text : undefined,
          summary: typeof params?.summary === 'string' ? params.summary : undefined,
        });
        this.host.broadcastLocal({ e: 'library.updated' });
        return { handled: true, result: { file } };
      }
      case 'library.read': {
        const content = this.personalStore.readLibraryFile({
          id: typeof params?.id === 'string' ? params.id : undefined,
          blobHash: typeof params?.blobHash === 'string' ? params.blobHash : undefined,
          mime: typeof params?.mime === 'string' ? params.mime : undefined,
        });
        return { handled: true, result: content };
      }
      case 'library.delete': {
        const deleted = this.personalStore.deleteLibraryFile(String(params?.id ?? ''));
        if (deleted) this.host.broadcastLocal({ e: 'library.updated' });
        return { handled: true, result: { deleted } };
      }
      case 'sync.status': {
        return {
          handled: true,
          result: { status: { ...this.syncEngine.status(), activePeerName: this.activeSyncPeerName } },
        };
      }
      case 'sync.cancel': {
        this.syncEngine.cancelSync();
        this.activeSyncPeerName = null;
        this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: null, did: null });
        return {
          handled: true,
          result: { status: { ...this.syncEngine.status(), activePeerName: null } },
        };
      }
      case 'sync.configure': {
        const status = await this.syncEngine.configure({
          backend: params?.backend,
          deviceName: typeof params?.deviceName === 'string' ? params.deviceName : undefined,
          srkBase64: typeof params?.srkBase64 === 'string' ? params.srkBase64 : undefined,
          passphrase: typeof params?.passphrase === 'string' ? params.passphrase : undefined,
          autoIntervalMs: typeof params?.autoIntervalMs === 'number' ? params.autoIntervalMs : undefined,
          enabled: params?.enabled,
        });
        return { handled: true, result: { status } };
      }
      case 'sync.test': {
        const res = await this.syncEngine.testConnection(params?.backend);
        return { handled: true, result: res };
      }
      case 'sync.now': {
        const stats = await this.syncEngine.syncNow();
        return { handled: true, result: { stats, status: this.syncEngine.status() } };
      }
      case 'sync.pair.export': {
        const pairing = this.syncEngine.exportPairing({
          includeCredentials: params?.includeCredentials === true,
        });
        return { handled: true, result: pairing };
      }
      case 'sync.pair.import': {
        const res = await this.syncEngine.importPairing({
          code: String(params?.code ?? ''),
          folderPath: typeof params?.folderPath === 'string' ? params.folderPath : undefined,
          webdavPassword: typeof params?.webdavPassword === 'string' ? params.webdavPassword : undefined,
          deviceName: typeof params?.deviceName === 'string' ? params.deviceName : undefined,
        });
        return { handled: true, result: res };
      }
      case 'sync.disable': {
        const status = this.syncEngine.disable(params?.clearConfig === true);
        return { handled: true, result: { status } };
      }
      default:
        return { handled: false };
    }
  }

  private async handlePeerRpc(ctx: PeerCtx, method: string, params: any): Promise<{ handled: boolean; result?: any }> {
    const vaultDir = path.join(this.devxDir, 'sync-vault');
    switch (method) {
      case 'sync.peer.info': {
        const info = await this.syncEngine.ensurePeerVault(vaultDir);
        this.activeSyncPeerName = ctx.name || 'Телефон';
        this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: this.activeSyncPeerName, did: ctx.did });
        try {
          await this.syncEngine.syncNow();
          return {
            handled: true,
            result: {
              vaultId: info.vaultId,
              epoch: info.epoch,
              srk: info.srk,
              deviceName: info.deviceName,
            },
          };
        } finally {
          this.activeSyncPeerName = null;
          this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: null, did: null });
        }
      }
      case 'sync.peer.getBatch': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        if (this.activeSyncPeerName !== ctx.name) {
          this.activeSyncPeerName = ctx.name || 'Телефон';
          this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: this.activeSyncPeerName, did: ctx.did });
        }
        const paths = Array.isArray(params?.paths) ? params.paths.slice(0, 64).map(String) : [];
        const files: Array<{ path: string; found: boolean; dataBase64?: string }> = [];
        let totalBytes = 0;
        const maxBatchBytes = 512 * 1024;
        const bufs = await Promise.all(paths.map(async (p: string) => ({ p, buf: await backend.get(p) })));
        for (const { p, buf } of bufs) {
          if (!buf) {
            files.push({ path: p, found: false });
          } else if (files.length > 0 && totalBytes + buf.length > maxBatchBytes) {
            break;
          } else {
            totalBytes += buf.length;
            files.push({ path: p, found: true, dataBase64: buf.toString('base64') });
          }
        }
        return { handled: true, result: { files } };
      }
      case 'sync.peer.putBatch': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        if (this.activeSyncPeerName !== ctx.name) {
          this.activeSyncPeerName = ctx.name || 'Телефон';
          this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: this.activeSyncPeerName, did: ctx.did });
        }
        const files = Array.isArray(params?.files) ? params.files : [];
        await Promise.all(
          files.map(async (f: any) => {
            const relPath = String(f?.path ?? '');
            const buf = Buffer.from(String(f?.dataBase64 ?? ''), 'base64');
            if (relPath) await backend.put(relPath, buf);
          }),
        );
        return { handled: true, result: { ok: true, count: files.length } };
      }
      case 'sync.peer.list': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        const entries = await backend.list(String(params?.dir ?? ''));
        return { handled: true, result: { entries } };
      }
      case 'sync.peer.get': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        const buf = await backend.get(String(params?.path ?? ''));
        if (!buf) return { handled: true, result: { found: false } };
        const offset = Math.max(0, Number(params?.offset || 0));
        const len = Math.min(Math.max(1, Number(params?.len || 384 * 1024)), 512 * 1024);
        const slice = buf.subarray(offset, offset + len);
        return {
          handled: true,
          result: {
            found: true,
            total: buf.length,
            offset,
            dataBase64: slice.toString('base64'),
          },
        };
      }
      case 'sync.peer.put': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        const relPath = String(params?.path ?? '');
        const chunk = Buffer.from(String(params?.dataBase64 ?? ''), 'base64');
        const totalChunks = Math.max(1, Number(params?.totalChunks || 1));
        if (totalChunks <= 1) {
          await backend.put(relPath, chunk);
          return { handled: true, result: { ok: true } };
        }
        const uploadId = String(params?.uploadId ?? '');
        const chunkIndex = Number(params?.chunkIndex ?? 0);
        const key = `${ctx.did}:${uploadId}`;
        let entry = this.peerUploads.get(key);
        if (!entry) {
          entry = { path: relPath, total: totalChunks, parts: new Map() };
          this.peerUploads.set(key, entry);
        }
        entry.parts.set(chunkIndex, chunk);
        if (entry.parts.size === entry.total) {
          const ordered: Buffer[] = [];
          for (let i = 0; i < entry.total; i++) {
            const part = entry.parts.get(i);
            if (!part) throw new Error(`Missing upload chunk ${i}`);
            ordered.push(part);
          }
          this.peerUploads.delete(key);
          await backend.put(entry.path, Buffer.concat(ordered));
        }
        return { handled: true, result: { ok: true } };
      }
      case 'sync.peer.delete': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        await backend.delete(String(params?.path ?? ''));
        return { handled: true, result: { ok: true } };
      }
      case 'sync.peer.pull': {
        await this.syncEngine.ensurePeerVault(vaultDir);
        this.activeSyncPeerName = ctx.name || 'Телефон';
        this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: this.activeSyncPeerName, did: ctx.did });
        try {
          const stats = await this.syncEngine.syncNow();
          this.host.broadcastLocal({ e: 'sync.updated', stats, status: this.syncEngine.status(), deviceName: ctx.name });
          return { handled: true, result: { ok: true, stats } };
        } finally {
          this.activeSyncPeerName = null;
          this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: null, did: null });
        }
      }
      default:
        return { handled: false };
    }
  }

  private readSanitizedSettings() {
    let cfg: any = {};
    try { cfg = JSON.parse(fsSync.readFileSync(CONFIG_PATH(), 'utf8')); } catch {}
    return {
      language: typeof cfg.language === 'string' ? cfg.language : 'en',
      theme: typeof cfg.theme === 'string' ? cfg.theme : 'black',
      provider: typeof cfg.provider === 'string' ? cfg.provider : '',
      model: typeof cfg.model === 'string' ? cfg.model : '',
      maxIterations: Number(cfg.maxIterations) || 50,
      maxContextTokens: Number(cfg.maxContextTokens) || 0,
      remote: {
        enabled: this.host.isRemoteActive(),
        name: this.store.settings.name,
        port: this.store.settings.port,
        relay: this.store.settings.relay,
      },
      autostart: autostartOn(),
    };
  }

  private scheduleIdleCheck(): void {
    if (this.managedBy !== 'managed' || this.stopping) return;
    if (this.host.connectedClients().length > 0 || this.host.isRemoteActive()) return;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      void this.checkIdleShutdown();
    }, this.idleGraceMs);
    this.idleTimer.unref();
  }

  private async checkIdleShutdown(): Promise<void> {
    if (this.managedBy !== 'managed' || this.stopping) return;
    if (this.host.connectedClients().length > 0 || this.host.isRemoteActive()) return;
    if (this.host.openSessions().some((s) => s.running)) {
      this.scheduleIdleCheck();
      return;
    }
    await this.stop();
  }
}

async function generateQrMatrix(text: string): Promise<boolean[][]> {
  return await new Promise((resolve) => {
    qrcode.generate(text, { small: false }, (ascii: string) => {
      const rows: boolean[][] = [];
      for (const line of ascii.split('\n')) {
        const matches = [...line.matchAll(/\u001b\[(40|47)m  \u001b\[0m/g)];
        if (matches.length > 0) {
          rows.push(matches.map((m) => m[1] === '40'));
        }
      }
      resolve(rows);
    });
  });
}
