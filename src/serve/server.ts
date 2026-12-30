import crypto from 'crypto';
import fsSync from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import qrcode from 'qrcode-terminal';
import WebSocket, { WebSocketServer } from 'ws';
import type { CouncilConfig, LLMProvider } from '../core/types.js';
import { DEVX_VERSION } from '../core/types.js';
import { normalizeCouncilConfig } from '../core/council.js';
import { createProvider } from '../providers/index.js';
import { ChatEngine, loadServeRuntimeConfig } from './chat-engine.js';
import { ChatStore } from './chat-store.js';
import { NotebookAI } from './notebook-ai.js';
import { NotebookStore } from './notebook-store.js';
import { PersonalStore } from './personal-store.js';
import {
  ImageJobStore,
  generateImageToLibrary,
  isImageGenConfigured,
  listImageGenerationModels,
  normalizeImageGenSettings,
  readImageGenSettingsFromCfg,
  resumePendingImageJob,
} from './image-gen.js';
import { ThemeStore } from './theme-store.js';
import { StandaloneWidgetStore } from './standalone-widget-store.js';
import {
  registerWorkspaceStudioBridge,
  workspaceCustomWidgetTool,
  workspaceThemeTool,
  workspaceWallpaperTool,
  workspaceWidgetsTool,
} from '../tools/workspace-studio.js';
import {
  type ComputerUseBridgeConfig,
  createHttpComputerUseBridge,
  executeComputerUseTool,
  registerComputerUseBridge,
} from '../tools/computer-use.js';
import { BrowserManager } from '../browser/manager.js';
import { executeBrowserTool } from '../tools/browser.js';
import { SyncEngine } from '../sync/engine.js';
import { plainLine } from '../core/plain-text.js';
import { effectiveReasoning } from '../core/reasoning.js';
import { catalogInfo, installCapabilities, maybeAutoRefreshCatalog, refreshCatalog } from '../core/capabilities.js';
import { customProviders } from '../core/custom-providers.js';
import { ALL_PROVIDERS } from '../cli/providers.js';
import { MCPManager, readClaudeServers, removeUserServer, saveUserServers, userMcpFile } from '../mcp/manager.js';
import {
  MCP_CATALOG,
  detectMcpRuntimes,
  readAntigravityServers,
  readOpenCodeServers,
  runMcpPostInstall,
} from '../mcp/catalog.js';
import type { MCPServerConfig } from '../mcp/types.js';
import { autostartOn, autostartPlan, disableAutostart, enableAutostart } from '../remote/autostart.js';
import { backupPathFor } from '../core/atomic-file.js';
import { CONFIG_PATH, patchGlobalConfig } from '../remote/config.js';
import { ConfirmAnswer, ConfirmRequest, PairRequest, PeerChannel, PeerCtx, RemoteHost, WorkerFactory } from '../remote/host.js';
import { RemoteStore } from '../remote/store.js';
import { ControlClient, serveControl } from '../remote/control.js';
import {
  ServeInfo,
  acquireServeLock,
  defaultDevxDir,
  releaseServeLock,
  removeServeInfo,
  writeServeInfo,
} from './discovery.js';
import { extractBearerToken, generateToken, isAllowedLocalHost, isAllowedOrigin, verifyToken } from './security.js';
import {
  type BackupProgressEvent,
  DESKTOP_BACKUP_ENTRY,
  KDF_ROUNDS,
  LEGACY_KDF_ROUNDS,
  MANIFEST_ENTRY,
  MIN_PASSWORD_LENGTH,
  SECRETS_ENTRY,
  type ZipEntryData,
  type ZipInputEntry,
  buildManifest,
  buildZip,
  defaultBackupFilename,
  openSecrets,
  parseManifest,
  readZipEntries,
  sealSecrets,
  writeFileAtomic,
} from './backup-archive.js';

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
  chatProviderFactory?: (config: any, opts?: { light?: boolean }) => LLMProvider;
  log?: (line: string) => void;
  onStop?: () => void;
}

const DEFAULT_PORT = 47820;
const HELLO_TIMEOUT_MS = 2000;
const DEFAULT_IDLE_GRACE_MS = 5 * 60_000;
const WS_HEARTBEAT_MS = 30_000;
const MAX_PEER_PUT_BATCH_FILES = 128;
const MAX_PEER_UPLOAD_CHUNKS = 2048;
const MAX_PEER_UPLOAD_BYTES = 64 * 1024 * 1024;
const MAX_PEER_UPLOADS = 16;
const MAX_PEER_TOTAL_BUFFERED_BYTES = 128 * 1024 * 1024;

const LIVE_SYNC_MUTATING_METHODS = new Set<string>([
  'chat.create',
  'chat.update',
  'chat.delete',
  'chat.send',
  'chat.edit',
  'chat.regenerate',
  'chat.branch.select',
  'project.create',
  'project.update',
  'project.duplicate',
  'project.delete',
  'notebook.create',
  'notebook.update',
  'notebook.duplicate',
  'notebook.import',
  'notebook.delete',
  'notebook.source.add',
  'notebook.source.toggle',
  'notebook.source.delete',
  'notebook.source.summarize',
  'notebook.source.refresh',
  'space.summary.refresh',
  'notebook.cards.create',
  'notebook.cards.update',
  'notebook.cards.delete',
  'notebook.cards.review',
  'notebook.cards.import',
  'notebook.cards.generate',
  'notebook.map.save',
  'notebook.map.generate',
  'notebook.studyLog.add',
  'persona.update',
  'memory.create',
  'memory.update',
  'memory.delete',
  'memory.clear',
  'memory.summary.update',
  'memory.summary.refresh',
  'memory.summary.revise',
  'skills.create',
  'skills.importZip',
  'skills.update',
  'skills.toggle',
  'skills.delete',
  'library.add',
  'library.upload',
  'library.delete',
  'data.trash.restore',
  'data.clearChats',
  'data.backup.import',
  'data.backup.importZip',
  'settings.patch',
  'provider.add',
  'provider.remove',
  'provider.update',
]);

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
  readonly imageJobStore: ImageJobStore;
  readonly themeStore: ThemeStore;
  readonly widgetStore: StandaloneWidgetStore;
  readonly syncEngine: SyncEngine;
  readonly chatEngine: ChatEngine;

  private configPath?: string;
  private requestedPort: number;
  private withRemote: boolean;
  private withControl: boolean;
  private devOrigin?: string;
  private idleGraceMs: number;
  private chatProviderFactory?: (config: any, opts?: { light?: boolean }) => LLMProvider;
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
  private desktopPairingActive = false;
  private pairHandlerInstalled = false;
  private peerUploads = new Map<string, { path: string; total: number; parts: Map<number, Buffer>; bytes: number; updatedAt: number }>();
  private blobUploads = new Map<string, { tmpFile: string; size: number }>();
  private activeSyncPeerName: string | null = null;
  private peerSyncStartedAt = 0;
  private peerSyncBytes = 0;
  private peerPullFiles = 0;
  private peerPushFiles = 0;
  private peerSyncLastEmitAt = 0;
  private peerSyncIdleTimer: NodeJS.Timeout | null = null;
  private peerAutoPullTimer: NodeJS.Timeout | null = null;
  private peerTransferGen = 0;
  private peerProgress: any = null;
  private peerSyncCancelledAt = 0;
  private peerSyncAbortedUntil = 0;
  private sockets = new Set<WebSocket>();
  private externalWatchers: fsSync.FSWatcher[] = [];
  private vaultWatcher: fsSync.FSWatcher | null = null;
  private extChatsTimer: NodeJS.Timeout | null = null;
  private extVaultTimer: NodeJS.Timeout | null = null;
  private lastVaultPullAt = 0;
  private liveSyncTimer: NodeJS.Timeout | null = null;
  private liveSyncRunning = false;
  private liveSyncPending = false;
  private computerUseBridgeConfig: ComputerUseBridgeConfig | null = null;

  constructor(opts: CoreServerOptions = {}) {
    this.devxDir = opts.devxDir ? path.resolve(opts.devxDir) : defaultDevxDir();
    this.configPath = opts.configPath ? path.resolve(opts.configPath) : undefined;
    this.store = opts.store ?? new RemoteStore(opts.devxDir ? path.join(this.devxDir, 'remote') : undefined);
    this.managedBy = opts.managedBy ?? 'daemon';
    this.requestedPort = opts.port ?? DEFAULT_PORT;
    this.withRemote = opts.withRemote ?? (this.store.listDevices().length > 0);
    this.withControl = opts.withControl ?? true;
    this.devOrigin = opts.devOrigin;
    this.idleGraceMs = opts.idleGraceMs ?? DEFAULT_IDLE_GRACE_MS;
    this.chatProviderFactory = opts.chatProviderFactory;
    this.log = opts.log ?? (() => {});
    this.onStop = opts.onStop;
    this.token = generateToken();

    const computerUseBridge = createHttpComputerUseBridge({
      getConfig: () => this.computerUseBridgeConfig,
      isControlEnabled: () => this.isComputerUseEnabled(),
      isChatVisionEnabled: () => this.isComputerUseChatVisionEnabled(),
    });
    registerComputerUseBridge(computerUseBridge);

    const browser = BrowserManager.getInstance();
    browser.on('state', (st) => {
      this.host.broadcastLocal({ e: 'browser.state', ...st });
    });
    browser.on('frame', (frame) => {
      this.host.broadcastLocal({ e: 'browser.frame', ...frame });
    });
    browser.on('handover', (info) => {
      this.host.broadcastLocal({ e: 'browser.handover', ...info });
    });
    browser.on('action', (act) => {
      this.host.broadcastLocal({ e: 'browser.action', ...act });
    });

    this.host = new RemoteHost(this.store, {
      workerFactory: opts.workerFactory,
      remote: this.withRemote,
      log: this.log,
      onLocalRpc: (ctx, method, params) => this.handleLocalRpc(ctx, method, params),
      onPeerRpc: (ctx, method, params) => this.handlePeerRpc(ctx, method, params),
      onWorkerRpc: (method, params, sessionCtx) => this.handleWorkerRpc(method, params, sessionCtx),
      getStudioEnabled: () => this.isUiCustomizeEnabled(),
      getComputerUseState: () => this.getComputerUseStateSnapshot(),
      onComputerUsePeek: async () => {
        if (!computerUseBridge.isConnected() || (!computerUseBridge.isChatVisionEnabled() && !computerUseBridge.isControlEnabled())) {
          return { ok: false, error: 'Desktop Computer Use bridge is not active.' };
        }
        try {
          const res = await computerUseBridge.call('screenshot', { max_width: 960, quality: 65 }, { timeoutMs: 12_000 });
          const dataBase64 = typeof res?.data === 'string' ? res.data : (typeof res?.base64 === 'string' ? res.base64 : '');
          const mime = typeof res?.mimeType === 'string' ? res.mimeType : (typeof res?.mime === 'string' ? res.mime : 'image/jpeg');
          const sw = typeof res?.screenWidth === 'number' && res.screenWidth > 0 ? res.screenWidth : 0;
          const sh = typeof res?.screenHeight === 'number' && res.screenHeight > 0 ? res.screenHeight : 0;
          const cursor =
            typeof res?.cursorX === 'number' && typeof res?.cursorY === 'number' && sw > 0 && sh > 0
              ? { x: res.cursorX / sw, y: res.cursorY / sh }
              : undefined;
          return { ok: Boolean(dataBase64), mime, dataBase64, cursor, error: dataBase64 ? undefined : 'No screenshot data returned.' };
        } catch (err: any) {
          return { ok: false, error: err?.message ?? 'Screenshot failed.' };
        }
      },
      onComputerUseHint: async (hint) => {
        if (!computerUseBridge.isConnected() || !computerUseBridge.isControlEnabled()) {
          return { ok: false, error: 'Desktop Computer Use control is disabled.' };
        }
        try {
          const info = await computerUseBridge.call('screenshot', { max_width: 960, quality: 50 }, { timeoutMs: 8_000 });
          const iw = typeof info?.width === 'number' && info.width > 0 ? info.width : (typeof info?.screenWidth === 'number' ? info.screenWidth : 1);
          const ih = typeof info?.height === 'number' && info.height > 0 ? info.height : (typeof info?.screenHeight === 'number' ? info.screenHeight : 1);
          await computerUseBridge.call('click', {
            x: Math.round(Math.max(0, Math.min(1, hint.x)) * iw),
            y: Math.round(Math.max(0, Math.min(1, hint.y)) * ih),
            button: 'left',
          }, { timeoutMs: 8_000 });
          return { ok: true };
        } catch (err: any) {
          return { ok: false, error: err?.message ?? 'Click hint failed.' };
        }
      },
    });
    this.host.onChange = () => {
      this.broadcastRemoteDevices();
    };

    this.chatStore = new ChatStore(this.devxDir);
    this.notebookStore = new NotebookStore(this.devxDir, this.chatStore);
    this.notebookAI = new NotebookAI({
      store: this.notebookStore,
      providerFactory: opts.chatProviderFactory,
    });
    this.personalStore = new PersonalStore(this.devxDir, this.chatStore, this.notebookStore);
    this.imageJobStore = new ImageJobStore(this.devxDir);
    this.themeStore = new ThemeStore(this.devxDir);
    this.widgetStore = new StandaloneWidgetStore(this.devxDir);
    registerWorkspaceStudioBridge({
      themeStore: this.themeStore,
      widgetStore: this.widgetStore,
      broadcast: (ev) => this.host.broadcastLocal(ev),
      isEnabled: () => this.isUiCustomizeEnabled(),
      isImageGenEnabled: () => this.isImageGenEnabledForStudio(),
      generateWallpaper: async (prompt, aspectRatio) => {
        const res = await generateImageToLibrary({
          prompt,
          aspectRatio: aspectRatio || '16:9',
          chatId: '__workspace-studio__',
          messageId: `wall-${Date.now().toString(36)}`,
          jobStore: this.imageJobStore,
          chatStore: this.chatStore,
          personalStore: undefined,
          broadcast: () => {},
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.job.blobHash) {
          const latest = this.imageJobStore.get(res.job.id);
          throw new Error(latest?.error || res.job.error || 'Не удалось получить сгенерированное изображение для обоев.');
        }
        const buf = this.chatStore.readBlob(res.job.blobHash);
        if (!buf) {
          throw new Error('Файл сгенерированных обоев не найден.');
        }
        return { buffer: buf, mime: res.job.mime || 'image/png' };
      },
    });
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
      phoneBridge: this.host.phoneBridge,
      broadcast: (ev) => {
        this.host.broadcastLocal(ev);
        if (
          (ev?.e === 'chat.stream' && (ev.kind === 'done' || ev.kind === 'stopped' || ev.kind === 'error')) ||
          (ev?.e === 'chat.updated' && !ev?.inflight)
        ) {
          this.scheduleLiveSync();
        }
      },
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
    void maybeAutoRefreshCatalog().catch(() => {});
    acquireServeLock(this.devxDir);
    try {
      this.startedAt = Date.now();
      await this.host.start();
      this.setupControlOrConfirm();

      this.wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 * 1024 });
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
      this.startExternalWatchers();
      for (const pj of this.imageJobStore.listPending()) {
        if (pj.chatId === '__workspace-studio__') continue;
        void resumePendingImageJob({
          jobId: pj.id,
          jobStore: this.imageJobStore,
          chatStore: this.chatStore,
          personalStore: this.personalStore,
          broadcast: (ev) => this.host.broadcastLocal(ev),
        }).catch(() => {});
      }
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
      if (this.extChatsTimer) {
        clearTimeout(this.extChatsTimer);
        this.extChatsTimer = null;
      }
      if (this.extVaultTimer) {
        clearTimeout(this.extVaultTimer);
        this.extVaultTimer = null;
      }
      if (this.liveSyncTimer) {
        clearTimeout(this.liveSyncTimer);
        this.liveSyncTimer = null;
      }
      for (const w of this.externalWatchers) {
        try { w.close(); } catch {}
      }
      this.externalWatchers = [];
      this.vaultWatcher = null;
      this.chatEngine.stopAll();
      this.syncEngine.stop();
      MCPManager.getInstance().stopAll();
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
        getServeInfo: () => (this.actualPort > 0 ? this.info() : null),
        onConfirmBroadcast: (req, resolve) => {
          this.pendingConfirm = { id: req.id, resolve };
          this.host.broadcastLocal({ e: 'confirm-request', ...req });
        },
        onConfirmDone: (id, ok) => {
          if (this.pendingConfirm?.id === id) this.pendingConfirm = null;
          this.host.broadcastLocal({ e: 'confirm-done', id, ok });
        },
        onSettingsUpdated: () => {
          this.host.broadcastLocal({ e: 'settings.updated', settings: this.readSanitizedSettings() });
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

    let isAlive = true;
    ws.on('pong', () => { isAlive = true; });
    const heartbeat = setInterval(() => {
      if (!isAlive) {
        try { ws.terminate(); } catch {}
        return;
      }
      isAlive = false;
      try { ws.ping(); } catch {}
    }, WS_HEARTBEAT_MS);
    heartbeat.unref?.();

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
      clearInterval(heartbeat);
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
    ctx: PeerCtx,
    method: string,
    params: any,
  ): Promise<{ handled: boolean; result?: any }> {
    const out = await this.dispatchLocalRpc(ctx, method, params);
    if (out.handled && LIVE_SYNC_MUTATING_METHODS.has(method)) {
      this.scheduleLiveSync();
    }
    return out;
  }

  private async dispatchLocalRpc(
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
            reachability: this.host.phoneBridge.checkReachability(),
          },
        };
      }
      case 'phone.reachability': {
        return {
          handled: true,
          result: this.host.phoneBridge.checkReachability(params?.did),
        };
      }
      case 'phone.call.end': {
        return {
          handled: true,
          result: await this.host.phoneBridge.endCall(params?.callId, params?.reason || 'cancelled_by_pc'),
        };
      }
      case 'remote.pair': {
        await this.host.enableRemote();
        this.ensurePairHandler();
        this.desktopPairingActive = true;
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
        const before = this.store.listDevices();
        const removed = before.find((d) => d.did === target);
        if (target) {
          this.store.removeDevice(target);
          this.host.kick(target);
          if (!this.controlServer) {
            try {
              const ctrl = await ControlClient.connect(this.store.dir);
              if (ctrl) {
                await ctrl.call('revoke', { device: target }).catch(() => {});
                ctrl.close();
              }
            } catch {}
          }
        }
        const devices = this.store.listDevices().map((d) => ({ did: d.did, name: d.name, lastSeen: d.lastSeen }));
        this.host.broadcastLocal({ e: 'remote.devices', devices });
        if (devices.length === 0 || (removed && this.activeSyncPeerName === removed.name)) {
          this.clearPeerSyncSession();
          this.syncEngine.cancelSync();
        }
        return { handled: true, result: { ok: true, devices } };
      }
      case 'settings.get':
        return { handled: true, result: { settings: this.readSanitizedSettings() } };
      case 'settings.patch': {
        const patch = params?.patch && typeof params.patch === 'object' ? params.patch : {};
        await patchGlobalConfig((c) => {
          if (typeof patch.language === 'string') c.language = patch.language;
          if (typeof patch.theme === 'string') c.theme = patch.theme;
          if (typeof patch.uiCustomize === 'boolean') c.uiCustomize = patch.uiCustomize;
          if (patch.computerUse && typeof patch.computerUse === 'object') {
            const prev = c.computerUse && typeof c.computerUse === 'object' ? c.computerUse : {};
            c.computerUse = {
              enabled:
                typeof patch.computerUse.enabled === 'boolean'
                  ? patch.computerUse.enabled
                  : Boolean(prev.enabled),
              chatVisionEnabled:
                typeof patch.computerUse.chatVisionEnabled === 'boolean'
                  ? patch.computerUse.chatVisionEnabled
                  : prev.chatVisionEnabled !== false,
            };
          }
          if (patch.council && typeof patch.council === 'object') {
            c.council = normalizeCouncilConfig(patch.council);
          }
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
          if (patch.imageGen && typeof patch.imageGen === 'object') {
            const cur = normalizeImageGenSettings(c.imageGen);
            c.imageGen = {
              enabled:
                typeof patch.imageGen.enabled === 'boolean' ? patch.imageGen.enabled : cur.enabled,
              provider:
                typeof patch.imageGen.provider === 'string' ? patch.imageGen.provider.trim() : cur.provider,
              model:
                typeof patch.imageGen.model === 'string' ? patch.imageGen.model.trim() : cur.model,
              url:
                typeof patch.imageGen.url === 'string'
                  ? patch.imageGen.url.trim().replace(/\/+$/, '')
                  : cur.url,
              localBackend:
                patch.imageGen.localBackend === 'openai' ||
                patch.imageGen.localBackend === 'sdwebui' ||
                patch.imageGen.localBackend === 'comfyui' ||
                patch.imageGen.localBackend === 'auto'
                  ? patch.imageGen.localBackend
                  : cur.localBackend,
            };
          }
          if (typeof patch.imageGenKey === 'string') {
            c.apiKeys = c.apiKeys || {};
            const k = patch.imageGenKey.trim();
            if (k) c.apiKeys['local-image'] = k;
            else delete c.apiKeys['local-image'];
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
          if (typeof patch.remote.allowPhoneMessages === 'boolean') {
            this.store.settings.allowPhoneMessages = patch.remote.allowPhoneMessages;
            changed = true;
          }
          if (typeof patch.remote.allowPhoneCalls === 'boolean') {
            this.store.settings.allowPhoneCalls = patch.remote.allowPhoneCalls;
            changed = true;
          }
          if (typeof patch.remote.defaultPhoneDid === 'string') {
            this.store.settings.defaultPhoneDid = patch.remote.defaultPhoneDid.trim();
            changed = true;
          }
          if (typeof patch.remote.phoneCooldownSec === 'number' && Number.isFinite(patch.remote.phoneCooldownSec)) {
            this.store.settings.phoneCooldownSec = Math.max(0, Math.min(600, Math.round(patch.remote.phoneCooldownSec)));
            changed = true;
          }
          if (typeof patch.remote.maxCallDurationSec === 'number' && Number.isFinite(patch.remote.maxCallDurationSec)) {
            this.store.settings.maxCallDurationSec = Math.max(30, Math.min(900, Math.round(patch.remote.maxCallDurationSec)));
            changed = true;
          }
          if (changed) {
            this.store.saveSettings();
            this.host.broadcastPhoneSettingsChanged();
          }
        }
        const settings = this.readSanitizedSettings();
        this.host.broadcastLocal({ e: 'settings.updated', settings });
        if (patch.uiCustomize !== undefined) {
          this.host.broadcastStudioEnabled(this.isUiCustomizeEnabled());
        }
        if (patch.computerUse !== undefined) {
          const cuState = this.getComputerUseStateSnapshot();
          this.host.broadcastComputerUseState(cuState);
          this.host.broadcastLocal({
            e: 'desktop.computerUse.updated',
            ...cuState,
            capabilities: this.computerUseBridgeConfig?.capabilities,
          });
        }
        if (patch.council !== undefined) {
          this.host.broadcastCouncilConfig(settings.council as CouncilConfig);
        }
        if (
          patch.uiCustomize !== undefined ||
          patch.imageGen !== undefined ||
          patch.imageGenKey !== undefined
        ) {
          this.host.broadcastLocal({ e: 'workspace.theme', ...this.readWorkspaceThemePayload() });
        }
        return { handled: true, result: { settings } };
      }
      case 'desktop.computerUse.register': {
        const url = typeof params?.url === 'string' ? params.url.trim() : '';
        const token = typeof params?.token === 'string' ? params.token.trim() : '';
        if (!url || !token) {
          throw new Error('desktop.computerUse.register requires url and token.');
        }
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          throw new Error('desktop.computerUse.register url is invalid.');
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('desktop.computerUse.register url must use http or https.');
        }
        const host = parsed.hostname.toLowerCase();
        if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') {
          throw new Error('desktop.computerUse.register url must point to a loopback address.');
        }
        this.computerUseBridgeConfig = {
          url: parsed.origin,
          token,
          capabilities: params?.capabilities && typeof params.capabilities === 'object' ? params.capabilities : undefined,
        };
        const cuState = this.getComputerUseStateSnapshot();
        this.host.broadcastComputerUseState(cuState);
        this.host.broadcastLocal({
          e: 'desktop.computerUse.updated',
          ...cuState,
          capabilities: this.computerUseBridgeConfig.capabilities,
        });
        return { handled: true, result: { ok: true, ...cuState, capabilities: this.computerUseBridgeConfig.capabilities } };
      }
      case 'desktop.computerUse.status': {
        const cuState = this.getComputerUseStateSnapshot();
        return {
          handled: true,
          result: {
            ...cuState,
            capabilities: this.computerUseBridgeConfig?.capabilities,
          },
        };
      }
      case 'desktop.computerUse.stop': {
        if (this.computerUseBridgeConfig) {
          await fetch(`${this.computerUseBridgeConfig.url.replace(/\/+$/, '')}/rpc`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${this.computerUseBridgeConfig.token}`,
            },
            body: JSON.stringify({ action: 'stop', params: {} }),
            signal: AbortSignal.timeout(5_000),
          }).catch(() => {});
        }
        return { handled: true, result: { ok: true } };
      }
      case 'desktop.computerUse.resume': {
        if (this.computerUseBridgeConfig) {
          await fetch(`${this.computerUseBridgeConfig.url.replace(/\/+$/, '')}/rpc`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${this.computerUseBridgeConfig.token}`,
            },
            body: JSON.stringify({ action: 'resume', params: {} }),
            signal: AbortSignal.timeout(5_000),
          }).catch(() => {});
        }
        return { handled: true, result: { ok: true } };
      }
      case 'browser.status': {
        return { handled: true, result: BrowserManager.getInstance().getState() };
      }
      case 'browser.open': {
        const url = typeof params?.url === 'string' && params.url.trim() ? params.url.trim() : 'about:blank';
        const st = await BrowserManager.getInstance().navigate(url);
        return { handled: true, result: st };
      }
      case 'browser.navigate': {
        const url = String(params?.url ?? '').trim();
        const st = await BrowserManager.getInstance().navigate(url);
        return { handled: true, result: st };
      }
      case 'browser.back': {
        return { handled: true, result: await BrowserManager.getInstance().back() };
      }
      case 'browser.forward': {
        return { handled: true, result: await BrowserManager.getInstance().forward() };
      }
      case 'browser.reload': {
        return { handled: true, result: await BrowserManager.getInstance().reload() };
      }
      case 'browser.tabs': {
        return { handled: true, result: { tabs: await BrowserManager.getInstance().refreshTabs() } };
      }
      case 'browser.tab.new': {
        return { handled: true, result: await BrowserManager.getInstance().newTab(params?.url ? String(params.url) : 'about:blank') };
      }
      case 'browser.tab.select': {
        return { handled: true, result: await BrowserManager.getInstance().selectTab(String(params?.tabId ?? '')) };
      }
      case 'browser.tab.close': {
        return { handled: true, result: await BrowserManager.getInstance().closeTab(String(params?.tabId ?? '')) };
      }
      case 'browser.input': {
        await BrowserManager.getInstance().dispatchUserInput(params ?? {});
        return { handled: true, result: { ok: true } };
      }
      case 'browser.screencast.start': {
        const mgr = BrowserManager.getInstance();
        if (mgr.getState().running) await mgr.startScreencast().catch(() => {});
        return { handled: true, result: { ok: true } };
      }
      case 'browser.screencast.stop': {
        await BrowserManager.getInstance().stopScreencast().catch(() => {});
        return { handled: true, result: { ok: true } };
      }
      case 'browser.resize': {
        const w = Number(params?.width) || 900;
        const h = Number(params?.height) || 800;
        return { handled: true, result: await BrowserManager.getInstance().setViewport(w, h) };
      }
      case 'browser.screenshot': {
        const shot = await BrowserManager.getInstance().screenshot({ fullPage: Boolean(params?.fullPage) });
        return { handled: true, result: shot };
      }
      case 'browser.mute': {
        return { handled: true, result: await BrowserManager.getInstance().setMuted(Boolean(params?.muted)) };
      }
      case 'browser.control': {
        return { handled: true, result: BrowserManager.getInstance().setUserControl(Boolean(params?.userControl)) };
      }
      case 'browser.console': {
        return { handled: true, result: { entries: BrowserManager.getInstance().getConsole(Number(params?.limit) || 50) } };
      }
      case 'browser.network': {
        return { handled: true, result: { entries: BrowserManager.getInstance().getNetwork(Number(params?.limit) || 50) } };
      }
      case 'browser.close': {
        await BrowserManager.getInstance().close();
        return { handled: true, result: { ok: true } };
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
        const manager = MCPManager.getInstance();
        const shouldLive = params?.live === true;
        if (shouldLive) {
          await Promise.race([
            manager.init().catch(() => []),
            new Promise((resolve) => setTimeout(resolve, 4000)),
          ]);
        }
        const liveStatuses = new Map(manager.getStatuses().map((s) => [s.name, s]));
        const seen = new Set<string>();
        const servers: any[] = [];
        for (const [name, cfg] of Object.entries(map)) {
          seen.add(name);
          const live = liveStatuses.get(name);
          servers.push({
            name,
            command: cfg?.command,
            args: Array.isArray(cfg?.args) ? cfg.args : undefined,
            url: cfg?.url,
            env: cfg?.env && typeof cfg.env === 'object' ? cfg.env : undefined,
            headers: cfg?.headers && typeof cfg.headers === 'object' ? cfg.headers : undefined,
            hasEnv: Boolean(cfg?.env && Object.keys(cfg.env).length > 0),
            envKeys: cfg?.env && typeof cfg.env === 'object' ? Object.keys(cfg.env) : [],
            headerKeys: cfg?.headers && typeof cfg.headers === 'object' ? Object.keys(cfg.headers) : [],
            disabled: live ? live.status === 'disabled' : Boolean(cfg?.disabled),
            lazy: live?.lazy ?? cfg?.lazy,
            status: live ? live.status : cfg?.disabled ? 'disabled' : 'idle',
            toolsCount: live?.toolsCount ?? 0,
            tools: live?.tools ?? [],
            error: live?.error,
            scope: live?.scope ?? 'user',
            source: live?.source ?? '~/.devx/mcp.json',
          });
        }
        for (const live of liveStatuses.values()) {
          if (seen.has(live.name)) continue;
          servers.push({
            name: live.name,
            command: live.command,
            hasEnv: false,
            envKeys: [],
            headerKeys: [],
            disabled: live.status === 'disabled',
            lazy: live.lazy,
            status: live.status,
            toolsCount: live.toolsCount,
            tools: live.tools,
            error: live.error,
            scope: live.scope ?? 'user',
            source: live.source ?? '',
          });
        }
        return { handled: true, result: { servers } };
      }
      case 'mcp.catalog': {
        const file = userMcpFile();
        let raw: any = {};
        try { raw = JSON.parse(fsSync.readFileSync(file, 'utf8')); } catch {}
        const map: Record<string, MCPServerConfig> = raw?.mcpServers && typeof raw.mcpServers === 'object' ? raw.mcpServers : {};
        return {
          handled: true,
          result: {
            items: MCP_CATALOG,
            runtimes: detectMcpRuntimes(),
            installed: Object.keys(map),
          },
        };
      }
      case 'mcp.add': {
        const name = String(params?.name ?? '').trim();
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) {
          throw new Error('Server name must be 1-40 characters (letters, numbers, -, _).');
        }
        const nested = params?.config && typeof params.config === 'object' ? params.config : null;
        const src = nested ?? params;
        const url = typeof src?.url === 'string' ? src.url.trim() : '';
        const command = typeof src?.command === 'string' ? src.command.trim() : '';
        let cfg: MCPServerConfig;
        if (url) {
          let parsed: URL;
          try { parsed = new URL(url); } catch { throw new Error('The MCP URL is not valid.'); }
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new Error('The MCP URL must start with http:// or https://');
          }
          cfg = { url: parsed.toString() };
          if (src?.headers && typeof src.headers === 'object' && !Array.isArray(src.headers)) {
            const headers: Record<string, string> = {};
            for (const [k, v] of Object.entries(src.headers)) {
              const key = String(k).replace(/[\r\n]/g, '').trim();
              const val = String(v ?? '').replace(/[\r\n]/g, '');
              if (key) headers[key] = val;
            }
            if (Object.keys(headers).length > 0) cfg.headers = headers;
          }
        } else if (command) {
          const args = Array.isArray(src?.args) ? src.args.map(String).filter(Boolean) : undefined;
          cfg = args && args.length > 0 ? { command, args } : { command };
          if (src?.env && typeof src.env === 'object' && !Array.isArray(src.env)) {
            const env: Record<string, string> = {};
            for (const [k, v] of Object.entries(src.env)) {
              const key = String(k).trim();
              if (key) env[key] = String(v ?? '');
            }
            if (Object.keys(env).length > 0) cfg.env = env;
          }
        } else {
          throw new Error('Specify either command or url for the MCP server.');
        }
        if (typeof src?.lazy === 'boolean') cfg.lazy = src.lazy;
        if (typeof src?.disabled === 'boolean') cfg.disabled = src.disabled;
        saveUserServers({ [name]: cfg }, true);
        this.host.broadcastLocal({ e: 'mcp.updated' });
        void runMcpPostInstall(name, cfg)
          .catch(() => {})
          .finally(() => {
            void MCPManager.getInstance()
              .reload()
              .then(() => this.host.broadcastLocal({ e: 'mcp.updated' }))
              .catch(() => {});
          });
        return { handled: true, result: { added: true, name } };
      }
      case 'mcp.toggle': {
        const name = String(params?.name ?? '').trim();
        if (!name) throw new Error('Server name is required.');
        const disabled = Boolean(params?.disabled);
        const manager = MCPManager.getInstance();
        await manager.init().catch(() => []);
        let status = await manager.setEnabled(name, !disabled);
        if (!status) {
          await manager.reload().catch(() => []);
          status = await manager.setEnabled(name, !disabled);
        }
        this.host.broadcastLocal({ e: 'mcp.updated' });
        return { handled: true, result: { name, disabled, status: status ?? null } };
      }
      case 'mcp.reconnect': {
        const name = String(params?.name ?? '').trim();
        const manager = MCPManager.getInstance();
        await manager.init().catch(() => []);
        let status = null;
        if (name) {
          let serverCfg: MCPServerConfig | undefined;
          try {
            const raw = JSON.parse(fsSync.readFileSync(userMcpFile(), 'utf8'));
            if (raw?.mcpServers?.[name] && typeof raw.mcpServers[name] === 'object') {
              serverCfg = raw.mcpServers[name] as MCPServerConfig;
            }
          } catch {}
          await runMcpPostInstall(name, serverCfg).catch(() => {});
          status = (await manager.reconnect(name)) ?? null;
          if (!status) {
            await manager.reload().catch(() => []);
            status = manager.getStatus(name) ?? null;
          }
        } else {
          await manager.reload().catch(() => []);
        }
        this.host.broadcastLocal({ e: 'mcp.updated' });
        return { handled: true, result: { ok: true, name, status } };
      }
      case 'mcp.import': {
        const source = String(params?.source ?? '').trim();
        let found: Record<string, MCPServerConfig> = {};
        if (source === 'antigravity') found = readAntigravityServers();
        else if (source === 'claude') found = readClaudeServers();
        else if (source === 'opencode') found = readOpenCodeServers();
        else throw new Error('Unknown import source.');
        const imported = saveUserServers(found, false);
        this.host.broadcastLocal({ e: 'mcp.updated' });
        if (imported.length > 0) {
          void MCPManager.getInstance()
            .reload()
            .then(() => this.host.broadcastLocal({ e: 'mcp.updated' }))
            .catch(() => {});
        }
        return { handled: true, result: { source, imported, total: Object.keys(found).length } };
      }
      case 'mcp.remove': {
        const name = String(params?.name ?? '').trim();
        const removed = name ? removeUserServer(name) : false;
        if (removed) {
          this.host.broadcastLocal({ e: 'mcp.updated' });
          void MCPManager.getInstance()
            .reload()
            .then(() => this.host.broadcastLocal({ e: 'mcp.updated' }))
            .catch(() => {});
        }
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
          reasoningEffort: params?.reasoningEffort !== undefined ? params.reasoningEffort : nb?.reasoningEffort ?? undefined,
          temporary: params?.temporary === true,
        });
        this.host.broadcastLocal({ e: 'chat.list.updated' });
        return { handled: true, result: { chat } };
      }
      case 'chat.get': {
        const data = this.chatStore.getChatData(String(params?.chatId ?? ''));
        if (!data) throw new Error('Chat not found');
        const live = this.chatEngine.getLiveSnapshot(data.chat.id);
        return { handled: true, result: live ? { ...data, live } : data };
      }
      case 'chat.update': {
        const spaceIdRaw = params?.spaceId;
        const spaceKindRaw = params?.spaceKind;
        let spaceNameResolved: string | null | undefined;
        if (typeof spaceIdRaw === 'string' && spaceIdRaw && spaceKindRaw && spaceKindRaw !== 'project') {
          const nb = this.notebookStore.getNotebook(spaceIdRaw);
          spaceNameResolved = nb?.name ?? undefined;
        }
        const chat = this.chatStore.updateChat(String(params?.chatId ?? ''), {
          title: typeof params?.title === 'string' ? params.title : undefined,
          pinned: typeof params?.pinned === 'boolean' ? params.pinned : undefined,
          archived: typeof params?.archived === 'boolean' ? params.archived : undefined,
          locked: typeof params?.locked === 'boolean' ? params.locked : undefined,
          model: params?.model !== undefined ? params.model : undefined,
          reasoningEffort: params?.reasoningEffort !== undefined ? params.reasoningEffort : undefined,
          projectId: params?.projectId !== undefined ? params.projectId : undefined,
          spaceId: spaceIdRaw !== undefined ? spaceIdRaw : undefined,
          spaceKind:
            spaceKindRaw === 'notebook'
              ? 'ideas'
              : spaceKindRaw === 'study' || spaceKindRaw === 'ideas' || spaceKindRaw === 'project' || spaceKindRaw === null
                ? spaceKindRaw
                : undefined,
          spaceName: spaceNameResolved,
        });
        if (!chat) throw new Error('Chat not found');
        this.host.broadcastLocal({ e: 'chat.updated', chatId: chat.id });
        this.host.broadcastLocal({ e: 'chat.list.updated' });
        return { handled: true, result: { chat } };
      }
      case 'chat.delete': {
        const chatId = String(params?.chatId ?? '');
        this.chatEngine.stop(chatId);
        const snap = this.chatStore.getChatData(chatId);
        const deleted = this.chatStore.deleteChat(chatId);
        if (deleted) {
          if (snap) {
            this.personalStore.addToTrash({
              id: snap.chat.id,
              kind: 'chat',
              title: snap.chat.title || 'Чат',
              payload: snap,
            });
          }
          this.syncEngine.recordLocalDeletions([
            { type: 'Chat', id: chatId },
            ...(snap?.messages ?? []).map((m) => ({ type: 'Message' as const, id: m.id })),
          ]);
          this.host.broadcastLocal({ e: 'chat.list.updated' });
        }
        return { handled: true, result: { deleted } };
      }
      case 'chat.send': {
        const res = await this.chatEngine.sendMessage({
          chatId: String(params?.chatId ?? ''),
          text: String(params?.text ?? ''),
          parentId: params?.parentId !== undefined ? params.parentId : undefined,
          attachments: Array.isArray(params?.attachments) ? params.attachments : undefined,
          webSearch: params?.webSearch === true,
          tools: typeof params?.tools === 'boolean' ? params.tools : undefined,
          terminal: typeof params?.terminal === 'boolean' ? params.terminal : undefined,
          model: typeof params?.model === 'string' ? params.model : undefined,
          provider: typeof params?.provider === 'string' ? params.provider : undefined,
          reasoningEffort: params?.reasoningEffort !== undefined ? params.reasoningEffort : undefined,
          userName: typeof params?.userName === 'string' ? params.userName : undefined,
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
          tools: typeof params?.tools === 'boolean' ? params.tools : undefined,
          terminal: typeof params?.terminal === 'boolean' ? params.terminal : undefined,
          model: typeof params?.model === 'string' ? params.model : undefined,
          provider: typeof params?.provider === 'string' ? params.provider : undefined,
          reasoningEffort: params?.reasoningEffort !== undefined ? params.reasoningEffort : undefined,
          userName: typeof params?.userName === 'string' ? params.userName : undefined,
        });
        return { handled: true, result: res };
      }
      case 'chat.regenerate': {
        const res = await this.chatEngine.regenerate({
          chatId: String(params?.chatId ?? ''),
          messageId: String(params?.messageId ?? ''),
          webSearch: params?.webSearch === true,
          tools: typeof params?.tools === 'boolean' ? params.tools : undefined,
          terminal: typeof params?.terminal === 'boolean' ? params.terminal : undefined,
          model: typeof params?.model === 'string' ? params.model : undefined,
          provider: typeof params?.provider === 'string' ? params.provider : undefined,
          reasoningEffort: params?.reasoningEffort !== undefined ? params.reasoningEffort : undefined,
          modifier: typeof params?.modifier === 'string' ? params.modifier : undefined,
          userName: typeof params?.userName === 'string' ? params.userName : undefined,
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
      case 'chat.compact': {
        const res = await this.chatEngine.compactChat({
          chatId: String(params?.chatId ?? ''),
          provider: typeof params?.provider === 'string' ? params.provider : undefined,
          model: typeof params?.model === 'string' ? params.model : undefined,
        });
        return { handled: true, result: res };
      }
      case 'chat.compact.cancel': {
        const cancelled = this.chatEngine.cancelCompaction(String(params?.chatId ?? ''));
        return { handled: true, result: { cancelled } };
      }
      case 'reasoning.caps': {
        const cfg = loadServeRuntimeConfig(
          typeof params?.provider === 'string' ? params.provider : undefined,
          typeof params?.model === 'string' ? params.model : undefined,
        );
        const { caps, level } = effectiveReasoning({ ...cfg, effortOverride: undefined });
        return {
          handled: true,
          result: {
            supported: caps.supported,
            levels: [...caps.levels],
            alwaysOn: !!caps.alwaysOn,
            level: level ?? null,
          },
        };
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
      case 'project.get': {
        const projectId = String(params?.projectId ?? '');
        const project = this.chatStore.getProject(projectId);
        if (!project) throw new Error('Project not found');
        const sources = this.notebookStore.listSources(projectId);
        const memoryNotes = this.personalStore.listMemory({ spaceId: projectId });
        return { handled: true, result: { project, sources, memoryNotes } };
      }
      case 'project.create': {
        const project = this.chatStore.createProject({
          name: String(params?.name ?? ''),
          description: typeof params?.description === 'string' ? params.description : '',
          instructions: typeof params?.instructions === 'string' ? params.instructions : '',
          look: params?.look,
          useNotes: typeof params?.useNotes === 'boolean' ? params.useNotes : true,
          defaultModel: params?.defaultModel ?? null,
          reasoningEffort: params?.reasoningEffort ?? null,
          cheatsheet: typeof params?.cheatsheet === 'string' ? params.cheatsheet : '',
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
          useNotes: typeof params?.useNotes === 'boolean' ? params.useNotes : undefined,
          defaultModel: params?.defaultModel !== undefined ? params.defaultModel : undefined,
          reasoningEffort: params?.reasoningEffort !== undefined ? params.reasoningEffort : undefined,
          cheatsheet: typeof params?.cheatsheet === 'string' ? params.cheatsheet : undefined,
          summary: typeof params?.summary === 'string' ? params.summary : undefined,
          summaryAt: typeof params?.summaryAt === 'number' ? params.summaryAt : undefined,
          pinned: typeof params?.pinned === 'boolean' ? params.pinned : undefined,
          archived: typeof params?.archived === 'boolean' ? params.archived : undefined,
        });
        if (!project) throw new Error('Project not found');
        this.host.broadcastLocal({ e: 'project.list.updated' });
        this.host.broadcastLocal({ e: 'project.updated', projectId: project.id });
        this.host.broadcastLocal({ e: 'chat.list.updated' });
        return { handled: true, result: { project } };
      }
      case 'project.duplicate': {
        const src = this.chatStore.getProject(String(params?.projectId ?? ''));
        if (!src) throw new Error('Project not found');
        const project = this.chatStore.createProject({
          name: `${src.name} (копия)`.slice(0, 80),
          description: src.description,
          instructions: src.instructions,
          look: src.look,
          defaultModel: src.defaultModel,
        });
        this.host.broadcastLocal({ e: 'project.list.updated' });
        return { handled: true, result: { project } };
      }
      case 'project.delete': {
        const projectId = String(params?.projectId ?? '');
        const proj = this.chatStore.getProject(projectId);
        const deleted = this.chatStore.deleteProject(projectId);
        if (deleted) {
          if (proj) {
            this.personalStore.addToTrash({
              id: proj.id,
              kind: 'project',
              title: proj.name || 'Проект',
              payload: { project: proj },
            });
          }
          this.syncEngine.recordLocalDeletions([{ type: 'Project', id: projectId }]);
          this.host.broadcastLocal({ e: 'project.list.updated' });
          this.host.broadcastLocal({ e: 'chat.list.updated' });
        }
        return { handled: true, result: { deleted } };
      }
      case 'blob.upload.begin': {
        fsSync.mkdirSync(this.chatStore.blobsDir, { recursive: true, mode: 0o700 });
        const uploadId = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
        const tmpFile = path.join(this.chatStore.blobsDir, `.upload-${uploadId}.tmp`);
        fsSync.writeFileSync(tmpFile, Buffer.alloc(0), { mode: 0o600 });
        this.blobUploads.set(uploadId, { tmpFile, size: 0 });
        return { handled: true, result: { uploadId } };
      }
      case 'blob.upload.chunk': {
        const uploadId = String(params?.uploadId ?? '');
        const entry = this.blobUploads.get(uploadId);
        if (!entry) throw new Error('Upload session not found');
        const chunk = Buffer.from(String(params?.dataBase64 ?? ''), 'base64');
        const nextSize = entry.size + chunk.length;
        if (nextSize > 5 * 1024 * 1024 * 1024) {
          this.blobUploads.delete(uploadId);
          try { fsSync.rmSync(entry.tmpFile, { force: true }); } catch {}
          throw new Error('File exceeds 5 GB limit');
        }
        fsSync.appendFileSync(entry.tmpFile, chunk);
        entry.size = nextSize;
        return { handled: true, result: { received: entry.size } };
      }
      case 'blob.upload.finish': {
        const uploadId = String(params?.uploadId ?? '');
        const entry = this.blobUploads.get(uploadId);
        if (!entry) throw new Error('Upload session not found');
        this.blobUploads.delete(uploadId);
        const saved = this.chatStore.saveBlobFromFile(entry.tmpFile);
        return { handled: true, result: saved };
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
        const notebookId = String(params?.notebookId ?? '');
        const data = this.notebookStore.getNotebookData(notebookId);
        if (!data) throw new Error('Notebook not found');
        const memoryNotes = this.personalStore.listMemory({ spaceId: notebookId });
        return { handled: true, result: { ...data, memoryNotes } };
      }
      case 'notebook.update': {
        const notebook = this.notebookStore.updateNotebook(String(params?.notebookId ?? ''), {
          kind: params?.kind,
          name: typeof params?.name === 'string' ? params.name : undefined,
          description: typeof params?.description === 'string' ? params.description : undefined,
          instructions: typeof params?.instructions === 'string' ? params.instructions : undefined,
          goal: typeof params?.goal === 'string' ? params.goal : undefined,
          look: params?.look,
          useNotes: typeof params?.useNotes === 'boolean' ? params.useNotes : undefined,
          defaultModel: params?.defaultModel !== undefined ? params.defaultModel : undefined,
          reasoningEffort: params?.reasoningEffort !== undefined ? params.reasoningEffort : undefined,
          cheatsheet: typeof params?.cheatsheet === 'string' ? params.cheatsheet : undefined,
          deadline: params?.deadline !== undefined ? params.deadline : undefined,
          lessons: Array.isArray(params?.lessons) ? params.lessons : undefined,
          studyLog: params?.studyLog && typeof params.studyLog === 'object' ? params.studyLog : undefined,
          lastExam: params?.lastExam !== undefined ? params.lastExam : undefined,
          pinned: typeof params?.pinned === 'boolean' ? params.pinned : undefined,
          archived: typeof params?.archived === 'boolean' ? params.archived : undefined,
        });
        if (!notebook) throw new Error('Notebook not found');
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId: notebook.id });
        return { handled: true, result: { notebook } };
      }
      case 'notebook.duplicate': {
        const notebook = this.notebookStore.duplicateNotebook(String(params?.notebookId ?? ''));
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        return { handled: true, result: { notebook } };
      }
      case 'notebook.export': {
        const nbId = String(params?.notebookId ?? '');
        const format = String(params?.format ?? 'md');
        const out =
          format === 'devxbook'
            ? this.notebookStore.exportNotebookPackage(nbId)
            : format === 'anki'
              ? this.notebookStore.exportCardsTsv(nbId)
              : format === 'csv'
                ? this.notebookStore.exportCardsCsv(nbId)
                : this.notebookStore.exportNotebookMarkdown(nbId);
        return { handled: true, result: out };
      }
      case 'notebook.cheatsheet.pdf': {
        const nbId = String(params?.notebookId ?? '');
        const full = this.notebookStore.getNotebookData(nbId);
        if (!full) throw new Error('Notebook not found');
        const { notebook, cards } = full;
        const sections: string[] = [];
        const rawSheet = String(notebook.cheatsheet || '').trim();
        if (rawSheet) {
          sections.push(rawSheet);
        }
        const cardsList = Array.isArray(cards) ? cards : [];
        if (cardsList.length > 0 && rawSheet.length < 400) {
          sections.push('## Ключевые карточки');
          for (const c of cardsList.slice(0, 28)) {
            sections.push(`- **${String(c.front || '').replace(/\n+/g, ' ').trim()}** — ${String(c.back || '').replace(/\n+/g, ' ').trim()}`);
          }
        }
        if (sections.length === 0) {
          sections.push('Шпаргалка пока пуста. Попроси DevX заполнить её по источникам блокнота.');
        }
        const { createCheatsheetPdfBuffer } = await import('./doc-tools.js');
        const safeName =
          String(notebook.name || 'cheatsheet')
            .replace(/[^\p{L}\p{N}_-]+/gu, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 48) || 'cheatsheet';
        const out = await createCheatsheetPdfBuffer(notebook.name || 'Шпаргалка', sections.join('\n\n'));
        return {
          handled: true,
          result: {
            filename: `${safeName}-cheatsheet.pdf`,
            mime: 'application/pdf',
            base64: out.buffer.toString('base64'),
            pageCount: out.pageCount,
          },
        };
      }
      case 'notebook.import': {
        const notebook = this.notebookStore.importNotebookPackage(params?.pkg);
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        return { handled: true, result: { notebook } };
      }
      case 'notebook.cards.import': {
        const notebookId = String(params?.notebookId ?? '');
        const cards = this.notebookStore.importCardsText(notebookId, String(params?.text ?? ''));
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        return { handled: true, result: { cards } };
      }
      case 'notebook.studyLog.add': {
        const notebookId = String(params?.notebookId ?? '');
        const minutes = Number(params?.minutes ?? 0);
        const notebook = this.notebookStore.logStudyMinutes(notebookId, minutes);
        if (!notebook) throw new Error('Notebook not found');
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        return { handled: true, result: { notebook } };
      }
      case 'notebook.delete': {
        const notebookId = String(params?.notebookId ?? '');
        const nb = this.notebookStore.getNotebook(notebookId);
        const sources = nb ? this.notebookStore.listSources(notebookId) : [];
        const cards = nb ? this.notebookStore.listCards(notebookId) : [];
        const map = nb ? this.notebookStore.getConceptMap(notebookId) : null;
        const deleted = this.notebookStore.deleteNotebook(notebookId);
        if (deleted) {
          if (nb) {
            this.personalStore.addToTrash({
              id: nb.id,
              kind: 'notebook',
              title: nb.name || 'Блокнот',
              payload: { notebook: nb, sources, cards, conceptMap: map },
            });
          }
          this.syncEngine.recordLocalDeletions([
            { type: 'Notebook', id: notebookId },
            ...sources.map((s) => ({ type: 'Source' as const, id: s.id })),
            ...cards.map((c) => ({ type: 'Flashcard' as const, id: c.id })),
            ...(map ? [{ type: 'ConceptMap' as const, id: notebookId }] : []),
          ]);
          this.host.broadcastLocal({ e: 'notebook.list.updated' });
        }
        return { handled: true, result: { deleted } };
      }
      case 'notebook.source.add': {
        const notebookId = String(params?.notebookId ?? params?.spaceId ?? '');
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
            blobHash: typeof params?.blobHash === 'string' ? params.blobHash : undefined,
            mime: typeof params?.mime === 'string' ? params.mime : undefined,
            url: typeof params?.url === 'string' ? params.url : null,
            summary: typeof params?.summary === 'string' ? params.summary : undefined,
          });
        }
        if (!source.summary && params?.summarize === true) {
          void this.notebookAI
            .summarizeSource(notebookId, source.id)
            .then(() => {
              this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
              this.host.broadcastLocal({ e: 'project.updated', projectId: notebookId });
            })
            .catch(() => {});
        }
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        this.host.broadcastLocal({ e: 'project.updated', projectId: notebookId });
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        return { handled: true, result: { source } };
      }
      case 'notebook.source.toggle': {
        const notebookId = String(params?.notebookId ?? params?.spaceId ?? '');
        const source = this.notebookStore.toggleSource(
          notebookId,
          String(params?.sourceId ?? ''),
          params?.enabled !== undefined ? Boolean(params.enabled) : undefined,
        );
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        this.host.broadcastLocal({ e: 'project.updated', projectId: notebookId });
        return { handled: true, result: { source } };
      }
      case 'notebook.source.delete': {
        const notebookId = String(params?.notebookId ?? params?.spaceId ?? '');
        const sourceId = String(params?.sourceId ?? '');
        const deleted = this.notebookStore.deleteSource(notebookId, sourceId);
        if (deleted) {
          this.syncEngine.recordLocalDeletions([{ type: 'Source', id: sourceId }]);
          this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
          this.host.broadcastLocal({ e: 'project.updated', projectId: notebookId });
          this.host.broadcastLocal({ e: 'notebook.list.updated' });
        }
        return { handled: true, result: { deleted } };
      }
      case 'notebook.source.read': {
        const res = this.notebookStore.readSourceText(
          String(params?.notebookId ?? params?.spaceId ?? ''),
          String(params?.sourceId ?? ''),
        );
        return { handled: true, result: res };
      }
      case 'notebook.source.summarize': {
        const spaceId = String(params?.notebookId ?? params?.spaceId ?? '');
        const sourceId = String(params?.sourceId ?? '');
        const source = await this.notebookAI.summarizeSource(spaceId, sourceId);
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId: spaceId });
        this.host.broadcastLocal({ e: 'project.updated', projectId: spaceId });
        return { handled: true, result: { source } };
      }
      case 'notebook.source.refresh': {
        const spaceId = String(params?.notebookId ?? params?.spaceId ?? '');
        const sourceId = String(params?.sourceId ?? '');
        const source = await this.notebookAI.refreshSiteSource(spaceId, sourceId);
        void this.notebookAI
          .summarizeSource(spaceId, sourceId)
          .then(() => {
            this.host.broadcastLocal({ e: 'notebook.updated', notebookId: spaceId });
            this.host.broadcastLocal({ e: 'project.updated', projectId: spaceId });
          })
          .catch(() => {});
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId: spaceId });
        this.host.broadcastLocal({ e: 'project.updated', projectId: spaceId });
        return { handled: true, result: { source } };
      }
      case 'space.summary.refresh': {
        const spaceId = String(params?.spaceId ?? params?.notebookId ?? '');
        const notes = this.personalStore.listMemory({ spaceId }).map((m) => m.text);
        const text = await this.notebookAI.refreshSpaceSummary(spaceId, notes);
        const now = Date.now();
        if (this.notebookStore.getNotebook(spaceId)) {
          this.notebookStore.updateNotebook(spaceId, { summary: text, summaryAt: now });
          this.host.broadcastLocal({ e: 'notebook.updated', notebookId: spaceId });
        } else if (this.chatStore.getProject(spaceId)) {
          this.chatStore.updateProject(spaceId, { summary: text, summaryAt: now });
          this.host.broadcastLocal({ e: 'project.updated', projectId: spaceId });
        }
        return { handled: true, result: { summary: text, summaryAt: now } };
      }
      case 'notebook.cards.create': {
        const notebookId = String(params?.notebookId ?? '');
        const card = this.notebookStore.createCard(notebookId, {
          front: String(params?.front ?? ''),
          back: String(params?.back ?? ''),
          topic: typeof params?.topic === 'string' ? params.topic : '',
          blobHash:
            params?.blobHash === null
              ? null
              : typeof params?.blobHash === 'string'
                ? params.blobHash
                : undefined,
          imageMime:
            params?.imageMime === null
              ? null
              : typeof params?.imageMime === 'string'
                ? params.imageMime
                : undefined,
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
          blobHash:
            params?.blobHash === null
              ? null
              : typeof params?.blobHash === 'string'
                ? params.blobHash
                : undefined,
          imageMime:
            params?.imageMime === null
              ? null
              : typeof params?.imageMime === 'string'
                ? params.imageMime
                : undefined,
        });
        this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        return { handled: true, result: { card } };
      }
      case 'notebook.cards.delete': {
        const notebookId = String(params?.notebookId ?? '');
        const cardId = String(params?.cardId ?? '');
        const deleted = this.notebookStore.deleteCard(notebookId, cardId);
        if (deleted) {
          this.syncEngine.recordLocalDeletions([{ type: 'Flashcard', id: cardId }]);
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
          reactionsEnabled:
            typeof params?.reactionsEnabled === 'boolean' ? params.reactionsEnabled : undefined,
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
        const memId = String(params?.id ?? '');
        const deleted = this.personalStore.deleteMemory(memId);
        if (deleted) {
          this.syncEngine.recordLocalDeletions([{ type: 'MemoryNote', id: memId }]);
          this.host.broadcastLocal({ e: 'memory.updated' });
        }
        return { handled: true, result: { deleted } };
      }
      case 'memory.clear': {
        const existingIds = this.personalStore.listMemory({ includeExpired: true }).map((m) => m.id);
        const cleared = this.personalStore.clearMemoryNotes();
        if (existingIds.length > 0) {
          this.syncEngine.recordLocalDeletions(
            existingIds.map((id) => ({ type: 'MemoryNote' as const, id })),
          );
        }
        this.host.broadcastLocal({ e: 'memory.updated' });
        return { handled: true, result: { cleared } };
      }
      case 'memory.settings.get': {
        return { handled: true, result: { settings: this.personalStore.getMemorySettings() } };
      }
      case 'memory.settings.update': {
        const settings = this.personalStore.updateMemorySettings({
          enabled: typeof params?.enabled === 'boolean' ? params.enabled : undefined,
          summaryModel: params?.summaryModel !== undefined ? params.summaryModel : undefined,
        });
        this.host.broadcastLocal({ e: 'memory.updated' });
        return { handled: true, result: { settings } };
      }
      case 'memory.summary.get': {
        return { handled: true, result: { summary: this.personalStore.getMemorySummary() } };
      }
      case 'memory.summary.update': {
        const text = typeof params?.text === 'string' ? params.text : undefined;
        const cur = this.personalStore.getMemorySummary();
        const isClearing = text !== undefined && !text.trim();
        const summary = this.personalStore.updateMemorySummary({
          text: isClearing ? '' : text,
          at: text !== undefined ? (isClearing ? 0 : Date.now()) : undefined,
          manual: isClearing ? false : params?.manual !== undefined ? Boolean(params.manual) : cur.manual,
          stale: isClearing ? true : params?.stale !== undefined ? Boolean(params.stale) : false,
          seen: params?.seen !== undefined ? Boolean(params.seen) : true,
        });
        this.host.broadcastLocal({ e: 'memory.updated' });
        return { handled: true, result: { summary } };
      }
      case 'memory.summary.refresh': {
        const memSettings = this.personalStore.getMemorySettings();
        const curSummary = this.personalStore.getMemorySummary();
        const notes = this.personalStore
          .listMemory({ includeExpired: false })
          .filter((n) => n.scope === 'person')
          .sort((a, b) => a.createdAt - b.createdAt);
        const recentChats = this.chatStore.listChats({ archived: false }).slice(0, 30);
        if (notes.length === 0 && recentChats.length === 0) {
          throw new Error('Нет заметок памяти или чатов для построения сводки.');
        }
        const cfg = loadServeRuntimeConfig(
          memSettings.summaryModel?.provider,
          memSettings.summaryModel?.model,
        );
        const provider = (this.chatProviderFactory ?? ((c) => createProvider(c, { light: true })))(cfg);
        const notesText = notes.map((n) => `- ${n.text}`).join('\n');
        let chatsDigest = '';
        for (const ch of recentChats) {
          const full = this.chatStore.getChatData(ch.id);
          if (!full) continue;
          const msgs = full.messages.filter((m) => !m.deletedAt && m.role === 'user' && m.content.trim());
          if (!msgs.length) continue;
          const pick = [...msgs.slice(0, 2), ...msgs.slice(-3)].filter(
            (m, i, arr) => arr.findIndex((x) => x.id === m.id) === i,
          );
          const snippets = pick.map((m) => `- ${m.content.replace(/\s+/g, ' ').trim().slice(0, 240)}`);
          const lastAssistant = [...full.messages]
            .reverse()
            .find((m) => !m.deletedAt && m.role === 'assistant' && m.content.trim());
          const tail = lastAssistant
            ? `\n(last answer began: ${lastAssistant.content.replace(/\s+/g, ' ').trim().slice(0, 200)})`
            : '';
          const block = `\n### ${ch.title}\n${snippets.join('\n')}${tail}\n`;
          if (chatsDigest.length + block.length > 14000) break;
          chatsDigest += block;
        }
        const today = new Date().toISOString().slice(0, 10);
        const prompt =
          `Below is what a chat assistant knows about one person: saved notes (chronological, oldest first) and the person's messages from recent chats. Write a concise, accurate overview in Markdown to show on the "Memory" screen and use in future chats.\n` +
          `- Markdown: 3 to 7 short sections with headings ("## Heading"). Max 2800 characters in all.\n` +
          `- Include a dedicated section "## Правила и стиль" (or "## Rules & Style" matching the user's language) with EVERY explicit formatting preference, writing rule, prohibition, punctuation choice (e.g. dashes/hyphens/emoji), and tone requirement from the saved notes as short, concrete bullet points. Never omit or soften them.\n` +
          `- Saved notes are authoritative and exact: do NOT drop a fact from the saved notes just because it was absent from the previous summary or recent chats. Only drop a fact if a newer note/message explicitly contradicts it or if it is a dated event that has passed.\n` +
          `- Speak to the person directly in the second person ("ты" in Russian), calmly, without flattery.\n` +
          `- Say only what the notes and messages really say. Leave out one-off requests, small talk, and secrets (passwords, keys, tokens).\n` +
          `- Today is ${today}. What was said later matters more than what was said earlier.\n` +
          `- Answer with the overview only.` +
          (curSummary.text && !curSummary.manual
            ? `\n\n## Previous summary (reference only; saved notes below take priority)\n${curSummary.text}`
            : '') +
          (notesText ? `\n\n## Saved memory notes (oldest first)\n${notesText}` : '') +
          (chatsDigest ? `\n\n## Recent conversations\n${chatsDigest}` : '');
        const resp = await provider.chat({
          messages: [
            { role: 'system', content: 'You maintain a concise, accurate user memory overview in Markdown.' },
            { role: 'user', content: prompt },
          ],
        });
        const newText = (resp.content || '').trim();
        if (!newText) throw new Error('Модель вернула пустую сводку.');
        const updated = this.personalStore.updateMemorySummary({
          prev: curSummary.text,
          text: newText,
          at: Date.now(),
          manual: false,
          stale: false,
          seen: false,
        });
        this.host.broadcastLocal({ e: 'memory.updated' });
        return { handled: true, result: { summary: updated } };
      }
      case 'memory.summary.revise': {
        const instruction = String(params?.instruction ?? '').trim();
        if (!instruction) throw new Error('Укажите, что поправить в сводке.');
        const memSettings = this.personalStore.getMemorySettings();
        const curSummary = this.personalStore.getMemorySummary();
        const notes = this.personalStore
          .listMemory({ includeExpired: false })
          .filter((n) => n.scope === 'person')
          .sort((a, b) => a.createdAt - b.createdAt);
        const notesText = notes.map((n) => `- ${n.text}`).join('\n');
        const cfg = loadServeRuntimeConfig(
          memSettings.summaryModel?.provider,
          memSettings.summaryModel?.model,
        );
        const provider = (this.chatProviderFactory ?? ((c) => createProvider(c, { light: true })))(cfg);
        const resp = await provider.chat({
          messages: [
            {
              role: 'system',
              content:
                'Revise the user memory overview according to the requested correction. Keep Markdown ## section format (preserving the rules/style section) and the same language, max 3000 characters. Return only the updated Markdown.',
            },
            {
              role: 'user',
              content:
                `Current overview:\n${curSummary.text || '(empty)'}` +
                `\n\nSaved memory notes (for reference):\n${notesText || '(none)'}` +
                `\n\nRequested change:\n${instruction}`,
            },
          ],
        });
        const newText = (resp.content || '').trim();
        if (!newText) throw new Error('Модель вернула пустую сводку.');
        const updated = this.personalStore.updateMemorySummary({
          prev: curSummary.text,
          text: newText,
          at: Date.now(),
          manual: true,
          stale: false,
          seen: true,
        });
        this.host.broadcastLocal({ e: 'memory.updated' });
        return { handled: true, result: { summary: updated } };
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
      case 'skills.importZip': {
        const skills = await this.personalStore.importSkillsZip(String(params?.dataBase64 ?? ''));
        this.host.broadcastLocal({ e: 'skills.updated' });
        return { handled: true, result: { skills } };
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
        const skillId = String(params?.id ?? '');
        const deleted = this.personalStore.deleteSkill(skillId);
        if (deleted) {
          this.syncEngine.recordLocalDeletions([{ type: 'Skill', id: skillId }]);
          this.host.broadcastLocal({ e: 'skills.updated' });
        }
        return { handled: true, result: { deleted } };
      }
      case 'skills.suggestMeta': {
        const body = String(params?.instructionsMarkdown ?? '').trim();
        if (!body) throw new Error('Instructions required');
        try {
          const memSettings = this.personalStore.getMemorySettings();
          const cfg = loadServeRuntimeConfig(
            memSettings.summaryModel?.provider,
            memSettings.summaryModel?.model,
          );
          const provider = (this.chatProviderFactory ?? ((c) => createProvider(c, { light: true })))(cfg);
          const resp = await provider.chat({
            messages: [
              {
                role: 'system',
                content:
                  'Generate a short kebab-case skill name (2-3 Latin words, <=40 chars) and a 1-2 sentence description (<=200 chars, in the language of the instructions). Respond ONLY with JSON: {"name":"...","description":"..."}.',
              },
              { role: 'user', content: body.slice(0, 6000) },
            ],
          });
          const raw = (resp.content || '').trim();
          const m = raw.match(/\{[\s\S]*\}/);
          if (m) {
            const parsed = JSON.parse(m[0]);
            if (parsed?.name && parsed?.description) {
              return {
                handled: true,
                result: {
                  name: String(parsed.name).slice(0, 48),
                  description: String(parsed.description).slice(0, 300),
                },
              };
            }
          }
        } catch {}
        const words = body
          .replace(/^#+\s*/gm, '')
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 3)
          .join('-')
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '')
          .slice(0, 36);
        const firstLine =
          body
            .split(/\r?\n/)
            .map((l) => l.replace(/^#+\s*/, '').trim())
            .find(Boolean) ?? 'Пользовательский навык';
        return {
          handled: true,
          result: {
            name: words || `skill-${Date.now().toString(36).slice(-4)}`,
            description: firstLine.slice(0, 150),
          },
        };
      }
      case 'providers.overrides.get': {
        return { handled: true, result: { overrides: this.personalStore.getProviderOverrides() } };
      }
      case 'providers.overrides.set': {
        const providerId = String(params?.providerId ?? '').trim();
        if (!providerId) throw new Error('providerId required');
        const overrides = this.personalStore.setProviderOverrides(providerId, {
          customModels: Array.isArray(params?.customModels) ? params.customModels : [],
          overrides: params?.overrides && typeof params.overrides === 'object' ? params.overrides : {},
        });
        return { handled: true, result: { overrides } };
      }
      case 'catalog.info': {
        return { handled: true, result: catalogInfo() };
      }
      case 'catalog.refresh': {
        const result = await refreshCatalog();
        return { handled: true, result };
      }
      case 'library.list': {
        const files = this.personalStore.listLibrary({
          search: typeof params?.search === 'string' ? params.search : undefined,
          kind: params?.kind,
        });
        return { handled: true, result: { files } };
      }
      case 'library.get': {
        const id = typeof params?.id === 'string' ? params.id.trim() : '';
        const file = id ? this.personalStore.getLibraryFile(id) : null;
        return { handled: true, result: { file } };
      }
      case 'library.upload': {
        const file = this.personalStore.uploadLibraryFile({
          name: String(params?.name ?? 'file'),
          mime: typeof params?.mime === 'string' ? params.mime : undefined,
          dataBase64: typeof params?.dataBase64 === 'string' ? params.dataBase64 : undefined,
          blobHash: typeof params?.blobHash === 'string' ? params.blobHash : undefined,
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
          name: typeof params?.name === 'string' ? params.name : undefined,
        });
        return { handled: true, result: content };
      }
      case 'library.thumb': {
        const dataUrl = await this.personalStore.getLibraryThumb({
          id: typeof params?.id === 'string' ? params.id : undefined,
          blobHash: typeof params?.blobHash === 'string' ? params.blobHash : undefined,
          mime: typeof params?.mime === 'string' ? params.mime : undefined,
          kind: typeof params?.kind === 'string' ? params.kind : undefined,
          name: typeof params?.name === 'string' ? params.name : undefined,
        });
        return { handled: true, result: { dataUrl } };
      }
      case 'library.pdf.page': {
        const page = await this.personalStore.getPdfPreviewPage({
          id: typeof params?.id === 'string' ? params.id : undefined,
          blobHash: typeof params?.blobHash === 'string' ? params.blobHash : undefined,
          page: typeof params?.page === 'number' ? params.page : Number(params?.page) || 1,
        });
        return { handled: true, result: page };
      }
      case 'library.delete': {
        const del = this.personalStore.deleteLibraryEntry(String(params?.id ?? ''), {
          blobHash: typeof params?.blobHash === 'string' ? params.blobHash : undefined,
          everywhere: params?.everywhere === true,
        });
        if (del.deletedIds.length > 0) {
          this.syncEngine.recordLocalDeletions(
            del.deletedIds.map((id) => ({ type: 'LibraryFile' as const, id })),
          );
        }
        if (del.deleted) this.host.broadcastLocal({ e: 'library.updated' });
        for (const chatId of del.affectedChatIds) {
          this.host.broadcastLocal({ e: 'chat.updated', chatId });
        }
        if (del.affectedChatIds.length > 0) {
          this.host.broadcastLocal({ e: 'chat.list.updated' });
        }
        for (const notebookId of del.affectedNotebookIds) {
          this.host.broadcastLocal({ e: 'notebook.updated', notebookId });
        }
        if (del.affectedNotebookIds.length > 0) {
          this.host.broadcastLocal({ e: 'notebook.list.updated' });
        }
        return { handled: true, result: { deleted: del.deleted } };
      }
      case 'data.clearChats': {
        if (params?.confirm !== true) {
          throw new Error('Confirmation required');
        }
        if (this.extChatsTimer) {
        clearTimeout(this.extChatsTimer);
        this.extChatsTimer = null;
      }
      if (this.extVaultTimer) {
        clearTimeout(this.extVaultTimer);
        this.extVaultTimer = null;
      }
      if (this.liveSyncTimer) {
        clearTimeout(this.liveSyncTimer);
        this.liveSyncTimer = null;
      }
      for (const w of this.externalWatchers) {
        try { w.close(); } catch {}
      }
      this.externalWatchers = [];
      this.vaultWatcher = null;
      this.chatEngine.stopAll();
        const clearedChatRefs = this.chatStore
          .listChats({ archived: true })
          .map((c) => ({ type: 'Chat' as const, id: c.id }));
        if (clearedChatRefs.length > 0) {
          this.syncEngine.recordLocalDeletions(clearedChatRefs);
        }
        const chatStats = this.chatStore.clearChatsOnly();
        this.host.broadcastLocal({ e: 'chat.list.updated' });
        return {
          handled: true,
          result: {
            ok: true,
            cleared: {
              ...chatStats,
            },
          },
        };
      }
      case 'data.clearAll': {
        if (params?.confirm !== true) {
          throw new Error('Confirmation required');
        }
        if (this.extChatsTimer) {
        clearTimeout(this.extChatsTimer);
        this.extChatsTimer = null;
      }
      if (this.extVaultTimer) {
        clearTimeout(this.extVaultTimer);
        this.extVaultTimer = null;
      }
      if (this.liveSyncTimer) {
        clearTimeout(this.liveSyncTimer);
        this.liveSyncTimer = null;
      }
      for (const w of this.externalWatchers) {
        try { w.close(); } catch {}
      }
      this.externalWatchers = [];
      this.vaultWatcher = null;
      this.chatEngine.stopAll();
        const chatStats = this.chatStore.clearAll();
        const notebookStats = this.notebookStore.clearAll();
        const personalStats = this.personalStore.clearAll();
        this.clearPeerSyncSession();
        this.syncEngine.wipeAllSyncData();
        const remoteStats = await this.host.wipeAllSessionsAndRemote();
        if (!this.controlServer) {
          try {
            const ctrl = await ControlClient.connect(this.store.dir);
            if (ctrl) {
              await ctrl.call('clear-devices').catch(() => {});
              ctrl.close();
            }
          } catch {}
        }

        // Preserve devx CLI config (cfgFile, backupPathFor(cfgFile), userMcpFile()) and providers.
        // Only clear Desktop-specific runtime directories.
        for (const target of [
          path.join(this.devxDir, 'mcp-state.json'),
          path.join(this.devxDir, 'sandbox'),
          path.join(this.devxDir, 'backups'),
          path.join(this.devxDir, 'uploads'),
        ]) {
          try {
            fsSync.rmSync(target, { recursive: true, force: true });
          } catch {}
        }

        const sanitizedSettings = this.readSanitizedSettings();
        this.host.broadcastLocal({ e: 'chat.list.updated' });
        this.host.broadcastLocal({ e: 'project.list.updated' });
        this.host.broadcastLocal({ e: 'notebook.list.updated' });
        this.host.broadcastLocal({ e: 'library.updated' });
        this.host.broadcastLocal({ e: 'memory.updated' });
        this.host.broadcastLocal({ e: 'skills.updated' });
        this.host.broadcastLocal({ e: 'mcp.updated' });
        this.host.broadcastLocal({ e: 'settings.updated', settings: sanitizedSettings });
        return {
          handled: true,
          result: {
            ok: true,
            cleared: {
              ...chatStats,
              ...notebookStats,
              ...personalStats,
              ...remoteStats,
            },
          },
        };
      }
      case 'theme.state': {
        return {
          handled: true,
          result: this.readWorkspaceThemePayload(),
        };
      }
      case 'widget.list': {
        return {
          handled: true,
          result: this.widgetStore.getPayload(),
        };
      }
      case 'widget.create': {
        const raw = params?.widget && typeof params.widget === 'object' ? params.widget : params;
        const created = this.widgetStore.create({
          id: raw?.id,
          name: String(raw?.name || 'Виджет'),
          description: raw?.description,
          enabled: raw?.enabled !== false,
          locked: raw?.locked === true,
          trackCursor: raw?.trackCursor === true,
          kind: raw?.kind,
          anchor: raw?.anchor,
          scope: raw?.scope,
          visibility: raw?.visibility,
          transform: raw?.transform,
          svg: raw?.svg,
          imageBuffer: raw?.imageBase64 ? Buffer.from(String(raw.imageBase64), 'base64') : undefined,
          imageMime: raw?.imageMime,
          imageName: raw?.imageName,
          gradient: raw?.gradient,
          fit: raw?.fit,
          rendering: raw?.rendering,
          fx: raw?.fx,
          tint: raw?.tint,
          text: raw?.text,
          icon: raw?.icon,
          accentColor: raw?.accentColor,
        });
        const payload = this.widgetStore.getPayload();
        this.host.broadcastLocal({
          e: 'workspace.widgets',
          ...payload,
          lastChange: { label: `Создан виджет «${created.name}»`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: { ...payload, widget: created } };
      }
      case 'widget.update': {
        const id = String(params?.id || '').trim();
        const patch = params?.patch && typeof params.patch === 'object' ? params.patch : {};
        const updated = this.widgetStore.update(id, patch);
        const payload = this.widgetStore.getPayload();
        this.host.broadcastLocal({
          e: 'workspace.widgets',
          ...payload,
          lastChange: { label: `Обновлён виджет «${updated.name}»`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: { ...payload, widget: updated } };
      }
      case 'widget.toggle': {
        const id = String(params?.id || '').trim();
        const updated = this.widgetStore.toggle(id, typeof params?.enabled === 'boolean' ? params.enabled : undefined);
        const payload = this.widgetStore.getPayload();
        this.host.broadcastLocal({
          e: 'workspace.widgets',
          ...payload,
          lastChange: {
            label: updated.enabled ? `Показан виджет «${updated.name}»` : `Скрыт виджет «${updated.name}»`,
            source: 'user',
            timestamp: Date.now(),
          },
        });
        return { handled: true, result: { ...payload, widget: updated } };
      }
      case 'widget.delete': {
        const id = String(params?.id || '').trim();
        const removed = this.widgetStore.remove(id);
        const payload = this.widgetStore.getPayload();
        this.host.broadcastLocal({
          e: 'workspace.widgets',
          ...payload,
          lastChange: { label: `Удалён виджет «${removed.name}»`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: { ...payload, removedId: removed.id } };
      }
      case 'widget.duplicate': {
        const id = String(params?.id || '').trim();
        const copy = this.widgetStore.duplicate(id);
        const payload = this.widgetStore.getPayload();
        this.host.broadcastLocal({
          e: 'workspace.widgets',
          ...payload,
          lastChange: { label: `Дублирован виджет «${copy.name}»`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: { ...payload, widget: copy } };
      }
      case 'widget.export': {
        const id = String(params?.id || '').trim();
        const pkg = this.widgetStore.exportPackage(id);
        return { handled: true, result: { package: pkg } };
      }
      case 'widget.import': {
        const imported = this.widgetStore.importPackage(params?.package);
        const payload = this.widgetStore.getPayload();
        this.host.broadcastLocal({
          e: 'workspace.widgets',
          ...payload,
          lastChange: { label: `Импортирован виджет «${imported.name}»`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: { ...payload, imported } };
      }
      case 'theme.patch': {
        const patch = params?.patch && typeof params.patch === 'object' ? params.patch : {};
        const label = typeof params?.label === 'string' && params.label.trim() ? params.label.trim() : 'Настройки пользователя';
        const { payload, historyId, warnings } = this.themeStore.patchConfig(patch, label);
        const full = {
          state: payload.state,
          resolvedAssets: payload.resolvedAssets,
          presets: this.themeStore.listCustomThemes(),
          uiCustomizeEnabled: this.isUiCustomizeEnabled(),
          imageGenEnabled: this.isImageGenEnabledForStudio(),
        };
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { historyId, label, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: warnings?.length ? { ...full, warnings } : full };
      }
      case 'theme.undo': {
        const payload = this.themeStore.undo();
        const full = {
          state: payload.state,
          resolvedAssets: payload.resolvedAssets,
          presets: this.themeStore.listCustomThemes(),
          uiCustomizeEnabled: this.isUiCustomizeEnabled(),
          imageGenEnabled: this.isImageGenEnabledForStudio(),
        };
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { label: 'Откат темы', source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: full };
      }
      case 'theme.revert': {
        const historyId = String(params?.historyId || '');
        const payload = this.themeStore.revertTo(historyId, { selective: params?.selective === true });
        const full = {
          state: payload.state,
          resolvedAssets: payload.resolvedAssets,
          presets: this.themeStore.listCustomThemes(),
          uiCustomizeEnabled: this.isUiCustomizeEnabled(),
          imageGenEnabled: this.isImageGenEnabledForStudio(),
        };
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { label: 'Возврат состояния темы', source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: full };
      }
      case 'theme.reset': {
        const baseTheme = typeof params?.baseTheme === 'string' ? params.baseTheme : undefined;
        const payload = this.themeStore.reset(baseTheme);
        const full = {
          state: payload.state,
          resolvedAssets: payload.resolvedAssets,
          presets: this.themeStore.listCustomThemes(),
          uiCustomizeEnabled: this.isUiCustomizeEnabled(),
          imageGenEnabled: this.isImageGenEnabledForStudio(),
        };
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { historyId: payload.historyId, label: 'Тема сброшена', source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: full };
      }
      case 'theme.preset.save': {
        const name = String(params?.name || '').trim();
        const description = typeof params?.description === 'string' ? params.description : undefined;
        const id = typeof params?.id === 'string' ? params.id : undefined;
        const saved = this.themeStore.saveCurrentAsTheme(name, description, id);
        const full = this.readWorkspaceThemePayload();
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { label: `Сохранена тема «${saved.name}»`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: { ...full, saved } };
      }
      case 'theme.preset.rename': {
        const id = String(params?.id || '').trim();
        const name = String(params?.name || '').trim();
        const description = typeof params?.description === 'string' ? params.description : undefined;
        const renamed = this.themeStore.renameCustomTheme(id, name, description);
        const full = this.readWorkspaceThemePayload();
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { label: `Переименована тема «${renamed.name}»`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: { ...full, renamed } };
      }
      case 'theme.preset.apply': {
        const id = String(params?.id || '').trim();
        const { historyId, meta } = this.themeStore.applyCustomTheme(id);
        const full = this.readWorkspaceThemePayload();
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { historyId, label: `Тема «${meta.name}»`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: full };
      }
      case 'theme.preset.delete': {
        const id = String(params?.id || '').trim();
        this.themeStore.deleteCustomTheme(id);
        const full = this.readWorkspaceThemePayload();
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { label: 'Удалена кастомная тема', source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: full };
      }
      case 'theme.preset.export': {
        const id = String(params?.id || '').trim();
        const pkg = this.themeStore.exportThemePackage(id);
        return { handled: true, result: { package: pkg } };
      }
      case 'theme.preset.import': {
        const imported = this.themeStore.importThemePackage(params?.package);
        const full = this.readWorkspaceThemePayload();
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { label: `Импортирована тема «${imported.name}»`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: { ...full, imported } };
      }
      case 'theme.asset.upload': {
        const layer = params?.layer as 'home' | 'chat' | 'chatColumn' | 'composerCap' | 'composerSurface';
        if (!['home', 'chat', 'chatColumn', 'composerCap', 'composerSurface'].includes(layer)) {
          throw new Error('Invalid wallpaper layer');
        }
        const name = String(params?.name || 'wallpaper.png');
        const cleanMime = String(params?.mime || '').toLowerCase().split(';')[0].trim();
        const b64 = String(params?.base64 || '').replace(/^data:[^;]+;base64,/i, '');
        const buf = Buffer.from(b64, 'base64');
        const asset = cleanMime === 'image/svg+xml' || name.toLowerCase().endsWith('.svg')
          ? this.themeStore.saveSvgAsset(buf.toString('utf8'), path.basename(name, path.extname(name)))
          : this.themeStore.saveAssetBuffer(buf, cleanMime || path.extname(name), undefined, name);
        const opts = params?.options && typeof params.options === 'object' ? params.options : {};
        const resetStale: Record<string, null> = {};
        for (const k of ['blur', 'rendering', 'heightPx', 'offsetYPx'] as const) {
          if (!(k in opts)) resetStale[k] = null;
        }
        const { historyId } = this.themeStore.patchConfig(
          {
            wallpapers: {
              [layer]: {
                ...resetStale,
                fit: 'cover',
                opacity: layer === 'chat' ? 0.55 : 1,
                dim: layer === 'chat' ? 0.35 : 0,
                ...opts,
                asset,
                gradient: '' as any,
              },
            },
          },
          `Загружены обои (${layer})`,
        );
        const full = this.readWorkspaceThemePayload();
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { historyId, label: `Загружены обои (${layer})`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: full };
      }
      case 'theme.wallpaper.generate': {
        const layer = params?.layer as 'home' | 'chat' | 'chatColumn' | 'composerCap' | 'composerSurface';
        if (!['home', 'chat', 'chatColumn', 'composerCap', 'composerSurface'].includes(layer)) {
          throw new Error('Invalid wallpaper layer');
        }
        const prompt = String(params?.prompt || '').trim();
        if (!prompt) throw new Error('Введите описание для обоев');
        if (!this.isImageGenEnabledForStudio()) {
          throw new Error('Генерация изображений не включена в Настройках → Возможности и MCP.');
        }
        const gen = await generateImageToLibrary({
          prompt,
          aspectRatio: typeof params?.aspectRatio === 'string' ? params.aspectRatio : '16:9',
          chatId: '__workspace-studio__',
          messageId: `wall-${Date.now().toString(36)}`,
          jobStore: this.imageJobStore,
          chatStore: this.chatStore,
          personalStore: undefined,
          broadcast: () => {},
          signal: AbortSignal.timeout(120_000),
        });
        if (!gen.job.blobHash) {
          const latest = this.imageJobStore.get(gen.job.id);
          throw new Error(latest?.error || gen.job.error || 'Не удалось сгенерировать обои.');
        }
        const buf = this.chatStore.readBlob(gen.job.blobHash);
        if (!buf) throw new Error('Файл сгенерированных обоев не найден.');
        const asset = this.themeStore.saveAssetBuffer(buf, gen.job.mime || 'image/png', undefined, `gen-${layer}`);
        const { historyId } = this.themeStore.patchConfig(
          {
            wallpapers: {
              [layer]: {
                blur: null as any,
                rendering: null as any,
                heightPx: null as any,
                offsetYPx: null as any,
                fit: 'cover',
                opacity: layer === 'chat' ? 0.55 : 1,
                dim: layer === 'chat' ? 0.35 : 0,
                asset,
                gradient: '' as any,
              },
            },
          },
          `Сгенерированы обои (${layer})`,
        );
        const full = this.readWorkspaceThemePayload();
        this.host.broadcastLocal({
          e: 'workspace.theme',
          ...full,
          lastChange: { historyId, label: `Сгенерированы обои (${layer})`, source: 'user', timestamp: Date.now() },
        });
        return { handled: true, result: full };
      }
      case 'data.backup.export': {
        return {
          handled: true,
          result: this.buildDesktopBackupPayload(),
        };
      }
      case 'data.backup.import': {
        const backup = params?.backup;
        if (!backup || typeof backup !== 'object' || backup.version !== 1) {
          throw new Error('Это не копия DevX или файл повреждён.');
        }
        this.stopWatchersForRestore();
        this.applyDesktopBackupPayload(backup);
        this.broadcastAllDataUpdated();
        return { handled: true, result: { ok: true } };
      }
      case 'data.backup.exportZip': {
        const password = typeof params?.password === 'string' && params.password.length > 0 ? params.password : undefined;
        if (password !== undefined && password.length < MIN_PASSWORD_LENGTH) {
          throw new Error(`Пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символа.`);
        }
        const includeKeys = params?.includeKeys !== false;
        const targetPath = typeof params?.targetPath === 'string' && params.targetPath.trim() ? params.targetPath.trim() : undefined;
        const now = Date.now();
        const filename = defaultBackupFilename(now);

        const { backup, stats } = this.buildDesktopBackupPayload();
        const backupJson = Buffer.from(JSON.stringify(backup), 'utf8');
        const totalFiles = password ? 2 : 1;
        const totalBytes = backupJson.length;
        let lastEmitAt = 0;
        const emit = (phase: BackupProgressEvent['phase'], doneFiles: number, doneBytes: number, force = false) => {
          const t = Date.now();
          if (!force && t - lastEmitAt < 120) return;
          lastEmitAt = t;
          this.emitBackupProgress({ mode: 'export', phase, doneFiles, totalFiles, doneBytes, totalBytes });
        };

        emit('pack', 0, 0, true);
        const manifest = buildManifest(DEVX_VERSION, now, Boolean(password), KDF_ROUNDS);
        const entries: ZipInputEntry[] = [
          { name: MANIFEST_ENTRY, data: Buffer.from(JSON.stringify(manifest), 'utf8') },
          { name: DESKTOP_BACKUP_ENTRY, data: backupJson },
        ];
        emit('pack', 1, backupJson.length);

        let hasSecrets = false;
        if (password) {
          emit('secrets', 1, backupJson.length, true);
          const secrets = includeKeys ? this.readBackupSecretsFromConfig() : {};
          const sealed = sealSecrets({ secrets, files: {} }, password, KDF_ROUNDS);
          entries.push({ name: SECRETS_ENTRY, data: sealed, compress: false });
          hasSecrets = true;
        }

        const zipBuffer = buildZip(entries, now);
        if (targetPath) {
          writeFileAtomic(targetPath, zipBuffer);
        }
        emit('done', totalFiles, totalBytes, true);

        if (targetPath) {
          return {
            handled: true,
            result: { ok: true, path: targetPath, bytes: zipBuffer.length, stats, hasSecrets },
          };
        }
        return {
          handled: true,
          result: { base64: zipBuffer.toString('base64'), filename, bytes: zipBuffer.length, stats, hasSecrets },
        };
      }
      case 'data.backup.inspectZip': {
        const zipBuffer = this.loadZipBuffer(params);
        const totalBytes = zipBuffer.length;
        this.emitBackupProgress({ mode: 'inspect', phase: 'inspect', doneFiles: 0, totalFiles: 0, doneBytes: 0, totalBytes });

        const entries = readZipEntries(zipBuffer);
        const entryMap = new Map<string, ZipEntryData>();
        for (const e of entries) entryMap.set(e.name, e);

        const manifestEntry = entryMap.get(MANIFEST_ENTRY);
        if (!manifestEntry) {
          throw new Error('Это не резервная копия DevX.');
        }
        const manifest = parseManifest(manifestEntry.data);
        const hasSecrets = entryMap.has(SECRETS_ENTRY);

        const desktopEntry = entryMap.get(DESKTOP_BACKUP_ENTRY);
        let source: 'desktop' | 'android' = 'android';
        let chats = 0;
        let projects = 0;
        let memoryFiles = 0;
        let skills = 0;
        let attachments = 0;

        if (desktopEntry) {
          source = 'desktop';
          try {
            const parsed = JSON.parse(desktopEntry.data.toString('utf8'));
            chats = Array.isArray(parsed?.chats) ? parsed.chats.length : 0;
            const projCount = Array.isArray(parsed?.projects) ? parsed.projects.length : 0;
            const nbCount = Array.isArray(parsed?.notebooks) ? parsed.notebooks.length : 0;
            projects = projCount + nbCount;
            memoryFiles = Array.isArray(parsed?.memoryNotes) ? parsed.memoryNotes.length : 0;
            skills = Array.isArray(parsed?.skills) ? parsed.skills.length : 0;
            if (Array.isArray(parsed?.chats)) {
              for (const c of parsed.chats) {
                if (Array.isArray(c?.attachments)) attachments += c.attachments.length;
              }
            }
          } catch {
            throw new Error('Это не копия DevX или файл повреждён.');
          }
        } else {
          for (const e of entries) {
            if (!e.name.startsWith('files/')) continue;
            const rel = e.name.slice('files/'.length);
            const first = rel.split('/')[0];
            if (first === 'chats' && rel.endsWith('.json')) chats++;
            else if (first === 'attachments') attachments++;
            else if (rel === 'projects.json') {
              try {
                const arr = JSON.parse(e.data.toString('utf8'));
                if (Array.isArray(arr)) projects = arr.length;
              } catch {}
            } else if (rel.startsWith('memory') || rel.startsWith('project_')) {
              memoryFiles++;
            }
          }
        }

        const totalFiles = entries.length;
        this.emitBackupProgress({ mode: 'inspect', phase: 'inspect', doneFiles: totalFiles, totalFiles, doneBytes: totalBytes, totalBytes });

        return {
          handled: true,
          result: {
            manifest,
            hasSecrets,
            source,
            preview: {
              chats,
              projects,
              memoryFiles,
              skills,
              attachments,
              hasSecrets,
              at: manifest.at,
              version: manifest.version,
              source,
            },
          },
        };
      }
      case 'data.backup.importZip': {
        const zipBuffer = this.loadZipBuffer(params);
        const totalBytes = zipBuffer.length;
        const password = typeof params?.password === 'string' && params.password.length > 0 ? params.password : undefined;
        let lastEmitAt = 0;
        const emit = (phase: BackupProgressEvent['phase'], doneFiles: number, totalFiles: number, doneBytes: number, force = false) => {
          const t = Date.now();
          if (!force && t - lastEmitAt < 120) return;
          lastEmitAt = t;
          this.emitBackupProgress({ mode: 'restore', phase, doneFiles, totalFiles, doneBytes, totalBytes });
        };

        emit('unpack', 0, 0, 0, true);
        const entries = readZipEntries(zipBuffer);
        const entryMap = new Map<string, ZipEntryData>();
        for (const e of entries) entryMap.set(e.name, e);

        const manifestEntry = entryMap.get(MANIFEST_ENTRY);
        if (!manifestEntry) {
          throw new Error('Это не резервная копия DevX.');
        }
        const manifest = parseManifest(manifestEntry.data);
        const secretsEntry = entryMap.get(SECRETS_ENTRY);
        const totalFiles = entries.length;
        emit('unpack', totalFiles, totalFiles, totalBytes, true);

        // Decrypt and validate secrets BEFORE modifying any store.
        let openedSecrets: Record<string, string> | null = null;
        if (secretsEntry) {
          if (!password) {
            throw new Error('WRONG_PASSWORD: Для восстановления секретов требуется пароль.');
          }
          emit('secrets', totalFiles, totalFiles, totalBytes, true);
          const rounds = manifest.kdf?.rounds || LEGACY_KDF_ROUNDS;
          const vault = openSecrets(secretsEntry.data, password, rounds);
          openedSecrets = vault.secrets;
        }

        const desktopEntry = entryMap.get(DESKTOP_BACKUP_ENTRY);
        let parsedDesktop: any = null;
        if (desktopEntry) {
          try {
            parsedDesktop = JSON.parse(desktopEntry.data.toString('utf8'));
          } catch {
            throw new Error('Это не копия DevX или файл повреждён.');
          }
          if (!parsedDesktop || typeof parsedDesktop !== 'object' || parsedDesktop.version !== 1) {
            throw new Error('Это не копия DevX или файл повреждён.');
          }
        }

        emit('apply', 0, totalFiles, totalBytes, true);
        this.stopWatchersForRestore();

        if (parsedDesktop) {
          this.applyDesktopBackupPayload(parsedDesktop);
        } else {
          this.importAndroidBackupEntries(entries);
        }

        let restoredKeys = 0;
        if (openedSecrets) {
          restoredKeys = this.restoreSecretsToConfig(openedSecrets);
        }

        this.broadcastAllDataUpdated();
        emit('done', totalFiles, totalFiles, totalBytes, true);

        return { handled: true, result: { ok: true, restoredKeys } };
      }
      case 'data.trash.list': {
        return { handled: true, result: { items: this.personalStore.listTrash() } };
      }
      case 'data.trash.restore': {
        const id = String(params?.id ?? '');
        const item = this.personalStore.restoreTrashItem(id);
        if (!item) throw new Error('Элемент не найден в корзине');
        if (item.kind === 'chat' && item.payload?.chat) {
          this.chatStore.importChat(item.payload.chat, item.payload.messages ?? [], item.payload.attachments ?? []);
          this.host.broadcastLocal({ e: 'chat.list.updated' });
        } else if (item.kind === 'project' && item.payload?.project) {
          this.chatStore.importProject(item.payload.project);
          this.host.broadcastLocal({ e: 'project.list.updated' });
        } else if (item.kind === 'notebook' && item.payload?.notebook) {
          this.notebookStore.importNotebook(item.payload.notebook);
          for (const src of item.payload.sources ?? []) this.notebookStore.importSource(src);
          for (const card of item.payload.cards ?? []) this.notebookStore.importCard(card);
          if (item.payload.conceptMap) this.notebookStore.importConceptMap(item.payload.conceptMap);
          this.host.broadcastLocal({ e: 'notebook.list.updated' });
        }
        return { handled: true, result: { restored: true, items: this.personalStore.listTrash() } };
      }
      case 'data.trash.delete': {
        const deleted = this.personalStore.deleteTrashItem(String(params?.id ?? ''));
        return { handled: true, result: { deleted, items: this.personalStore.listTrash() } };
      }
      case 'data.trash.empty': {
        const count = this.personalStore.emptyTrash();
        return { handled: true, result: { count, items: [] } };
      }
      case 'sync.status': {
        const st = this.syncEngine.status();
        return {
          handled: true,
          result: {
            status: {
              ...st,
              activePeerName: this.activeSyncPeerName,
              syncing: st.syncing || Boolean(this.activeSyncPeerName),
              progress: st.progress ?? this.peerProgress,
            },
          },
        };
      }
      case 'sync.cancel': {
        const now = Date.now();
        this.peerSyncCancelledAt = now;
        this.peerSyncAbortedUntil = now + 15_000;
        this.peerUploads.clear();
        this.clearPeerSyncSession(true);
        this.syncEngine.cancelSync();
        this.host.broadcastSyncCancel();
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
        this.ensureVaultWatcher();
        return { handled: true, result: { status } };
      }
      case 'sync.categories.set': {
        const cats = params?.categories && typeof params.categories === 'object' ? params.categories : {};
        const st = this.syncEngine.setCategories(cats);
        return {
          handled: true,
          result: {
            status: {
              ...st,
              activePeerName: this.activeSyncPeerName,
              syncing: st.syncing || Boolean(this.activeSyncPeerName),
              progress: st.progress ?? this.peerProgress,
            },
          },
        };
      }
      case 'sync.direction.set': {
        const st = this.syncEngine.setDirection(params?.direction);
        return {
          handled: true,
          result: {
            status: {
              ...st,
              activePeerName: this.activeSyncPeerName,
              syncing: st.syncing || Boolean(this.activeSyncPeerName),
              progress: st.progress ?? this.peerProgress,
            },
          },
        };
      }
      case 'sync.live.set': {
        const st = this.syncEngine.setLiveSync(params?.liveSync === true);
        if (st.liveSync) this.scheduleLiveSync();
        return {
          handled: true,
          result: {
            status: {
              ...st,
              activePeerName: this.activeSyncPeerName,
              syncing: st.syncing || Boolean(this.activeSyncPeerName),
              progress: st.progress ?? this.peerProgress,
            },
          },
        };
      }
      case 'sync.test': {
        const res = await this.syncEngine.testConnection(params?.backend);
        return { handled: true, result: res };
      }
      case 'sync.now': {
        this.peerSyncAbortedUntil = 0;
        const vaultDir = path.join(this.devxDir, 'sync-vault');
        if (fsSync.existsSync(path.join(vaultDir, 'meta.json')) && !this.syncEngine.status().configured) {
          await this.syncEngine.ensurePeerVault(vaultDir);
        }
        this.lastVaultPullAt = Date.now();
        const stats = await this.syncEngine.syncNow();
        this.lastVaultPullAt = Date.now();
        const notifiedPeers = this.host.broadcastSyncRequest(this.syncEngine.status().deviceName);
        if (notifiedPeers > 0 && !this.activeSyncPeerName) {
          this.activeSyncPeerName = 'Телефон';
          this.peerSyncStartedAt = Date.now();
          this.peerSyncBytes = 0;
          this.peerPullFiles = 0;
          this.peerPushFiles = 0;
          this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: this.activeSyncPeerName, did: null });
          if (this.peerSyncIdleTimer) clearTimeout(this.peerSyncIdleTimer);
          this.peerSyncIdleTimer = setTimeout(() => {
            this.clearPeerSyncSession(true);
          }, 12_000);
          this.peerSyncIdleTimer.unref?.();
        }
        const st = this.syncEngine.status();
        const fullStatus = {
          ...st,
          activePeerName: this.activeSyncPeerName,
          syncing: st.syncing || Boolean(this.activeSyncPeerName),
          progress: st.progress ?? this.peerProgress,
        };
        if (notifiedPeers === 0) {
          this.host.broadcastLocal({ e: 'sync.updated', stats, status: fullStatus });
        }
        return { handled: true, result: { stats, status: fullStatus, notifiedPeers } };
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
        this.ensureVaultWatcher();
        return { handled: true, result: res };
      }
      case 'sync.disable': {
        const status = this.syncEngine.disable(params?.clearConfig === true);
        return { handled: true, result: { status } };
      }
      case 'card.states.list': {
        const cardFile = path.join(this.devxDir, 'card-states.json');
        let states: Record<string, any> = {};
        try {
          if (fsSync.existsSync(cardFile)) {
            states = JSON.parse(fsSync.readFileSync(cardFile, 'utf8')) || {};
          }
        } catch {}
        return { handled: true, result: { states } };
      }
      case 'card.states.set': {
        const key = String(params?.key ?? '').trim();
        if (!key) throw new Error('card key is required');
        const rawSt = params?.state ?? {};
        const entry = {
          v: rawSt.v && typeof rawSt.v === 'object' ? rawSt.v : {},
          o: rawSt.o && typeof rawSt.o === 'object' ? rawSt.o : {},
          c: Boolean(rawSt.c),
          s: Boolean(rawSt.s),
          t: Number(rawSt.t) || Date.now(),
        };
        const cardFile = path.join(this.devxDir, 'card-states.json');
        let all: Record<string, any> = {};
        try {
          if (fsSync.existsSync(cardFile)) {
            all = JSON.parse(fsSync.readFileSync(cardFile, 'utf8')) || {};
          }
        } catch {}
        all[key] = entry;
        const entries = Object.entries(all);
        if (entries.length > 100) {
          entries.sort((a, b) => Number(a[1]?.t || 0) - Number(b[1]?.t || 0));
          for (const [oldKey] of entries.slice(0, entries.length - 90)) {
            delete all[oldKey];
          }
        }
        fsSync.mkdirSync(this.devxDir, { recursive: true, mode: 0o700 });
        fsSync.writeFileSync(cardFile, JSON.stringify(all), { mode: 0o600 });
        this.host.broadcastLocal({ e: 'card.state', key, state: entry });
        this.scheduleLiveSync();
        const st = this.syncEngine.status();
        if (st.configured && st.enabled) {
          this.host.broadcastSyncRequest(st.deviceName);
        }
        return { handled: true, result: { ok: true, state: entry } };
      }
      case 'link.preview': {
        const rawUrl = String(params?.url ?? '').trim();
        const preview = await fetchLinkPreview(rawUrl);
        return { handled: true, result: { preview } };
      }
      case 'imageGen.models': {
        const provider = String(params?.provider ?? '').trim();
        const url = typeof params?.url === 'string' ? params.url : undefined;
        const apiKey = typeof params?.apiKey === 'string' ? params.apiKey : undefined;
        const localBackend =
          params?.localBackend === 'openai' ||
          params?.localBackend === 'sdwebui' ||
          params?.localBackend === 'comfyui'
            ? params.localBackend
            : 'auto';
        const res = await listImageGenerationModels({ provider, url, apiKey, localBackend });
        return { handled: true, result: res };
      }
      case 'imageGen.retryJob': {
        const jobId = String(params?.jobId ?? '').trim();
        if (!jobId) throw new Error('jobId is required');
        const job = await resumePendingImageJob({
          jobId,
          jobStore: this.imageJobStore,
          chatStore: this.chatStore,
          personalStore: this.personalStore,
          broadcast: (ev) => this.host.broadcastLocal(ev),
        });
        return { handled: true, result: { job } };
      }
      case 'imageGen.jobs.list': {
        return { handled: true, result: { jobs: this.imageJobStore.listPending() } };
      }
      default:
        return { handled: false };
    }
  }

  private clearPeerSyncSession(emitDone = false): void {
    if (this.peerSyncIdleTimer) {
      clearTimeout(this.peerSyncIdleTimer);
      this.peerSyncIdleTimer = null;
    }
    if (this.peerAutoPullTimer) {
      clearTimeout(this.peerAutoPullTimer);
      this.peerAutoPullTimer = null;
    }
    this.activeSyncPeerName = null;
    this.peerSyncStartedAt = 0;
    this.peerSyncBytes = 0;
    this.peerPullFiles = 0;
    this.peerPushFiles = 0;
    this.peerSyncLastEmitAt = 0;
    this.peerProgress = null;
    this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: null, did: null });
    if (emitDone) {
      this.host.broadcastLocal({
        e: 'sync.progress',
        progress: {
          phase: 'done',
          label: 'Готово',
          pullTotal: 0,
          pullDone: 0,
          pushTotal: 0,
          pushDone: 0,
          merged: 0,
        },
      });
    }
    if (this.liveSyncPending && !this.stopping) {
      this.liveSyncPending = false;
      this.scheduleLiveSync();
    }
  }

  private scheduleLiveSync(): void {
    if (this.stopping) return;
    const st = this.syncEngine.status();
    if (!st.configured || !st.enabled || !st.liveSync) return;
    if (this.liveSyncRunning || st.syncing || Boolean(this.activeSyncPeerName)) {
      this.liveSyncPending = true;
      return;
    }
    if (this.liveSyncTimer) clearTimeout(this.liveSyncTimer);
    this.liveSyncTimer = setTimeout(() => {
      this.liveSyncTimer = null;
      if (this.stopping) return;
      const cur = this.syncEngine.status();
      if (!cur.configured || !cur.enabled || !cur.liveSync) return;
      if (this.liveSyncRunning || cur.syncing || Boolean(this.activeSyncPeerName)) {
        this.liveSyncPending = true;
        return;
      }
      this.liveSyncRunning = true;
      this.liveSyncPending = false;
      void (async () => {
        try {
          const vaultDir = path.join(this.devxDir, 'sync-vault');
          if (fsSync.existsSync(path.join(vaultDir, 'meta.json')) && !this.syncEngine.status().configured) {
            await this.syncEngine.ensurePeerVault(vaultDir);
          }
          this.lastVaultPullAt = Date.now();
          const stats = await this.syncEngine.syncNow();
          this.lastVaultPullAt = Date.now();
          if (stats.pushed > 0 || stats.merged > 0) {
            this.host.broadcastSyncRequest(this.syncEngine.status().deviceName);
          }
        } catch {} finally {
          this.liveSyncRunning = false;
          if (this.liveSyncPending && !this.stopping) {
            this.liveSyncPending = false;
            this.scheduleLiveSync();
          }
        }
      })();
    }, 1200);
    this.liveSyncTimer.unref?.();
  }

  private startExternalWatchers(): void {
    const chatsDir = path.join(this.devxDir, 'chats');
    try {
      if (fsSync.existsSync(chatsDir)) {
        const w = fsSync.watch(chatsDir, (_ev, filename) => {
          if (this.stopping) return;
          if (filename && !String(filename).endsWith('.json')) return;
          if (this.extChatsTimer) clearTimeout(this.extChatsTimer);
          this.extChatsTimer = setTimeout(() => {
            this.extChatsTimer = null;
            if (this.stopping) return;
            this.host.broadcastLocal({ e: 'chat.list.updated' });
          }, 450);
          this.extChatsTimer.unref?.();
        });
        w.unref?.();
        this.externalWatchers.push(w);
      }
    } catch {}

    this.ensureVaultWatcher();
  }

  private ensureVaultWatcher(): void {
    if (this.stopping || this.vaultWatcher) return;
    const vaultSyncDir = path.join(this.devxDir, 'sync-vault', 'devx-sync');
    try {
      if (fsSync.existsSync(vaultSyncDir)) {
        const w = fsSync.watch(vaultSyncDir, { recursive: true }, () => {
          if (this.stopping || this.activeSyncPeerName || this.syncEngine.status().syncing) return;
          if (Date.now() - this.lastVaultPullAt < 2500) return;
          if (this.extVaultTimer) clearTimeout(this.extVaultTimer);
          this.extVaultTimer = setTimeout(() => {
            this.extVaultTimer = null;
            if (this.stopping || this.activeSyncPeerName || this.syncEngine.status().syncing) return;
            if (Date.now() - this.lastVaultPullAt < 2500) return;
            const vaultDir = path.join(this.devxDir, 'sync-vault');
            void (async () => {
              try {
                await this.syncEngine.ensurePeerVault(vaultDir);
                this.lastVaultPullAt = Date.now();
                const stats = await this.syncEngine.syncNow();
                this.lastVaultPullAt = Date.now();
                if (stats.pulled > 0 || stats.merged > 0) {
                  this.host.broadcastLocal({
                    e: 'sync.updated',
                    stats,
                    status: this.syncEngine.status(),
                  });
                  this.host.broadcastLocal({ e: 'chat.list.updated' });
                }
              } catch {}
            })();
          }, 1200);
          this.extVaultTimer.unref?.();
        });
        w.unref?.();
        this.vaultWatcher = w;
        this.externalWatchers.push(w);
      }
    } catch {}
  }

  private ensurePairHandler(): void {
    if (this.pairHandlerInstalled) return;
    this.pairHandlerInstalled = true;
    const prevHandler = this.host.onPairRequest;
    this.host.onPairRequest = async (req: PairRequest) => {
      // Let control.sock CLI pairing handle the request first when active (returns false immediately when idle).
      const cliOk = await prevHandler(req);
      if (cliOk) return true;
      const hasDesktopClients = this.host.connectedClients().some((c) => c.type !== 'phone');
      if (!this.desktopPairingActive || !hasDesktopClients) return false;
      return new Promise<boolean>((resolve) => {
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
    };
  }

  private broadcastRemoteDevices(): void {
    try {
      const devices = this.store.listDevices().map((d) => ({
        did: d.did,
        name: d.name,
        lastSeen: d.lastSeen,
      }));
      this.host.broadcastLocal({ e: 'remote.devices', devices });
    } catch {}
  }

  private schedulePeerVaultPull(ctx: PeerCtx): void {
    if (this.peerAutoPullTimer) clearTimeout(this.peerAutoPullTimer);
    this.peerAutoPullTimer = setTimeout(() => {
      this.peerAutoPullTimer = null;
      if (this.peerUploads.size > 0) {
        this.schedulePeerVaultPull(ctx);
        return;
      }
      const genAtStart = this.peerTransferGen;
      const vaultDir = path.join(this.devxDir, 'sync-vault');
      void (async () => {
        try {
          await this.syncEngine.ensurePeerVault(vaultDir);
          this.lastVaultPullAt = Date.now();
          const stats = await this.syncEngine.syncNow();
          this.lastVaultPullAt = Date.now();
          const st = this.syncEngine.status();
          this.store.touch(ctx.did, true);
          this.broadcastRemoteDevices();
          if (stats.pulled > 0 || stats.merged > 0) {
            this.host.broadcastLocal({ e: 'chat.list.updated' });
            this.host.broadcastLocal({ e: 'project.list.updated' });
            this.host.broadcastLocal({ e: 'notebook.list.updated' });
          }
          if (this.peerTransferGen === genAtStart && this.peerUploads.size === 0) {
            this.host.broadcastLocal({
              e: 'sync.updated',
              stats,
              status: { ...st, activePeerName: null, syncing: false, progress: null },
              deviceName: ctx.name,
            });
          }
        } catch {}
        if (this.peerTransferGen === genAtStart && this.peerUploads.size === 0) {
          this.clearPeerSyncSession(true);
        }
      })();
    }, 8000);
    this.peerAutoPullTimer.unref?.();
  }

  private recordPeerTransfer(
    ctx: PeerCtx,
    dir: 'pulling' | 'pushing',
    bytes: number,
    filesCount: number,
  ): void {
    this.peerTransferGen += 1;
    const peerLabel = ctx.name || 'Телефон';
    if (this.activeSyncPeerName !== peerLabel) {
      this.activeSyncPeerName = peerLabel;
      this.peerSyncStartedAt = Date.now();
      this.peerSyncBytes = 0;
      this.peerPullFiles = 0;
      this.peerPushFiles = 0;
      this.peerSyncLastEmitAt = 0;
      this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: peerLabel, did: ctx.did });
    }
    if (!this.peerSyncStartedAt) this.peerSyncStartedAt = Date.now();
    this.peerSyncBytes += Math.max(0, bytes);
    if (dir === 'pulling') this.peerPullFiles += Math.max(0, filesCount);
    else this.peerPushFiles += Math.max(0, filesCount);

    if (this.peerSyncIdleTimer) clearTimeout(this.peerSyncIdleTimer);
    this.peerSyncIdleTimer = setTimeout(() => {
      this.clearPeerSyncSession(true);
    }, 25_000);
    this.peerSyncIdleTimer.unref?.();

    const now = Date.now();
    const elapsedSec = Math.max(0.05, (now - this.peerSyncStartedAt) / 1000);
    const speed = Math.round(this.peerSyncBytes / elapsedSec);
    const prog = {
      phase: dir,
      label: dir === 'pushing' ? 'Передача на телефон...' : 'Приём с телефона...',
      pullTotal: 0,
      pullDone: this.peerPullFiles,
      pushTotal: 0,
      pushDone: this.peerPushFiles,
      merged: 0,
      bytesTransferred: this.peerSyncBytes,
      bytesPerSec: speed,
      startedAt: this.peerSyncStartedAt,
      detail: `${this.peerPullFiles + this.peerPushFiles} файлов`,
    };
    this.peerProgress = prog;
    if (this.peerSyncLastEmitAt > 0 && now - this.peerSyncLastEmitAt < 100) return;
    this.peerSyncLastEmitAt = now;
    this.host.broadcastLocal({
      e: 'sync.progress',
      progress: prog,
    });
  }

  private async handlePeerRpc(ctx: PeerCtx, method: string, params: any): Promise<{ handled: boolean; result?: any }> {
    const vaultDir = path.join(this.devxDir, 'sync-vault');
    if (method.startsWith('sync.peer.')) {
      const now = Date.now();
      if (method === 'sync.peer.info' && now - this.peerSyncCancelledAt > 1500) {
        this.peerSyncAbortedUntil = 0;
      } else if (now < this.peerSyncAbortedUntil) {
        throw new Error('Синхронизация отменена на ПК');
      }
    }
    switch (method) {
      case 'sync.peer.info': {
        this.store.touch(ctx.did, true);
        this.broadcastRemoteDevices();
        const info = await this.syncEngine.ensurePeerVault(vaultDir);
        this.ensureVaultWatcher();
        this.activeSyncPeerName = ctx.name || 'Телефон';
        this.peerSyncStartedAt = Date.now();
        this.peerSyncBytes = 0;
        this.peerPullFiles = 0;
        this.peerPushFiles = 0;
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
          this.recordPeerTransfer(ctx, 'pushing', 0, 0);
        }
      }
      case 'sync.peer.getBatch': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        const paths = Array.isArray(params?.paths) ? params.paths.slice(0, 128).map(String) : [];
        const files: Array<{ path: string; found: boolean; dataBase64?: string }> = [];
        let totalBytes = 0;
        const maxBatchBytes = 2 * 1024 * 1024;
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
        this.recordPeerTransfer(ctx, 'pushing', totalBytes, files.filter((f) => f.found).length);
        return { handled: true, result: { files } };
      }
      case 'sync.peer.putBatch': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        const files = Array.isArray(params?.files) ? params.files.slice(0, MAX_PEER_PUT_BATCH_FILES) : [];
        let batchBytes = 0;
        await Promise.all(
          files.map(async (f: any) => {
            const relPath = String(f?.path ?? '');
            const buf = Buffer.from(String(f?.dataBase64 ?? ''), 'base64');
            if (buf.length > MAX_PEER_UPLOAD_BYTES) {
              throw new Error(`Upload exceeds max file size (${MAX_PEER_UPLOAD_BYTES} bytes)`);
            }
            batchBytes += buf.length;
            if (batchBytes > MAX_PEER_UPLOAD_BYTES) {
              throw new Error(`Batch upload exceeds max size (${MAX_PEER_UPLOAD_BYTES} bytes)`);
            }
            if (relPath) await backend.put(relPath, buf);
          }),
        );
        this.recordPeerTransfer(ctx, 'pulling', batchBytes, files.length);
        this.schedulePeerVaultPull(ctx);
        return { handled: true, result: { ok: true, count: files.length } };
      }
      case 'sync.peer.list': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        const reqDir = String(params?.dir ?? '').replace(/\/+$/, '');
        if (this.syncEngine.getDirection() === 'pull' && reqDir === 'indices') {
          return { handled: true, result: { entries: [] } };
        }
        const entries = await backend.list(reqDir);
        return { handled: true, result: { entries } };
      }
      case 'sync.peer.get': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        const relPath = String(params?.path ?? '');
        const offset = Math.max(0, Number(params?.offset || 0));
        const len = Math.min(Math.max(1, Number(params?.len || 512 * 1024)), 1024 * 1024);
        let total = 0;
        let slice: Buffer;
        if (typeof backend.getSlice === 'function') {
          const res = await backend.getSlice(relPath, offset, len);
          if (!res) return { handled: true, result: { found: false } };
          total = res.total;
          slice = res.data;
        } else {
          const buf = await backend.get(relPath);
          if (!buf) return { handled: true, result: { found: false } };
          total = buf.length;
          slice = buf.subarray(offset, offset + len);
        }
        this.recordPeerTransfer(ctx, 'pushing', slice.length, offset === 0 ? 1 : 0);
        return {
          handled: true,
          result: {
            found: true,
            total,
            offset,
            dataBase64: slice.toString('base64'),
          },
        };
      }
      case 'sync.peer.put': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        const relPath = String(params?.path ?? '');
        const chunk = Buffer.from(String(params?.dataBase64 ?? ''), 'base64');
        const rawTotal = Number(params?.totalChunks ?? 1);
        if (!Number.isFinite(rawTotal) || rawTotal < 1 || rawTotal > MAX_PEER_UPLOAD_CHUNKS) {
          throw new Error(`Invalid upload chunk count ${params?.totalChunks}`);
        }
        const totalChunks = Math.floor(rawTotal);
        const chunkIndex = Math.floor(Number(params?.chunkIndex ?? 0));
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= totalChunks) {
          throw new Error(`Invalid upload chunk index ${chunkIndex} of ${totalChunks}`);
        }
        if (chunk.length > MAX_PEER_UPLOAD_BYTES) {
          throw new Error(`Upload exceeds max file size (${MAX_PEER_UPLOAD_BYTES} bytes)`);
        }
        this.recordPeerTransfer(ctx, 'pulling', chunk.length, totalChunks <= 1 || chunkIndex === 0 ? 1 : 0);
        if (totalChunks <= 1) {
          await backend.put(relPath, chunk);
          this.schedulePeerVaultPull(ctx);
          return { handled: true, result: { ok: true } };
        }
        const uploadId = String(params?.uploadId ?? '');
        const key = `${ctx.did}:${uploadId}`;
        const nowTs = Date.now();
        for (const [k, v] of this.peerUploads) {
          if (nowTs - v.updatedAt > 10 * 60_000) this.peerUploads.delete(k);
        }
        let entry = this.peerUploads.get(key);
        if (!entry) {
          if (this.peerUploads.size >= MAX_PEER_UPLOADS) {
            throw new Error(`Too many concurrent peer uploads (max ${MAX_PEER_UPLOADS})`);
          }
          entry = { path: relPath, total: totalChunks, parts: new Map(), bytes: 0, updatedAt: nowTs };
          this.peerUploads.set(key, entry);
        } else if (entry.total !== totalChunks || entry.path !== relPath) {
          throw new Error('Upload metadata mismatch');
        }
        const prevPart = entry.parts.get(chunkIndex);
        const nextEntryBytes = entry.bytes - (prevPart?.length ?? 0) + chunk.length;
        if (nextEntryBytes > MAX_PEER_UPLOAD_BYTES) {
          this.peerUploads.delete(key);
          throw new Error(`Upload exceeds max file size (${MAX_PEER_UPLOAD_BYTES} bytes)`);
        }
        let totalBuffered = 0;
        for (const u of this.peerUploads.values()) totalBuffered += u.bytes;
        const nextTotalBuffered = totalBuffered - (prevPart?.length ?? 0) + chunk.length;
        if (nextTotalBuffered > MAX_PEER_TOTAL_BUFFERED_BYTES) {
          throw new Error('Global peer upload buffer limit reached');
        }
        entry.updatedAt = nowTs;
        entry.bytes = nextEntryBytes;
        entry.parts.set(chunkIndex, chunk);
        if (entry.parts.size === entry.total) {
          this.peerUploads.delete(key);
          const ordered: Buffer[] = [];
          for (let i = 0; i < entry.total; i++) {
            const part = entry.parts.get(i);
            if (!part) throw new Error(`Missing upload chunk ${i}`);
            ordered.push(part);
          }
          await backend.put(entry.path, Buffer.concat(ordered));
          if (!entry.path.startsWith('blobs/')) {
            this.schedulePeerVaultPull(ctx);
          }
        }
        return { handled: true, result: { ok: true } };
      }
      case 'sync.peer.delete': {
        const { backend } = await this.syncEngine.ensurePeerVault(vaultDir);
        await backend.delete(String(params?.path ?? ''));
        return { handled: true, result: { ok: true } };
      }
      case 'sync.peer.pull': {
        const skipPull = params?.skipPull === true;
        if (!skipPull) {
          await this.syncEngine.ensurePeerVault(vaultDir);
        }
        if (this.peerSyncIdleTimer) {
          clearTimeout(this.peerSyncIdleTimer);
          this.peerSyncIdleTimer = null;
        }
        if (this.peerAutoPullTimer) {
          clearTimeout(this.peerAutoPullTimer);
          this.peerAutoPullTimer = null;
        }
        this.activeSyncPeerName = ctx.name || 'Телефон';
        this.host.broadcastLocal({ e: 'sync.peer.active', deviceName: this.activeSyncPeerName, did: ctx.did });
        try {
          let stats: any;
          if (skipPull) {
            stats = { pulled: 0, pushed: 0, merged: 0, blobsUp: 0, blobsDown: 0, at: Date.now() };
          } else {
            this.lastVaultPullAt = Date.now();
            stats = await this.syncEngine.syncNow();
            this.lastVaultPullAt = Date.now();
          }
          const st = this.syncEngine.status();
          this.store.touch(ctx.did, true);
          this.broadcastRemoteDevices();
          if (stats.pulled > 0 || stats.merged > 0) {
            this.host.broadcastLocal({ e: 'chat.list.updated' });
            this.host.broadcastLocal({ e: 'project.list.updated' });
            this.host.broadcastLocal({ e: 'notebook.list.updated' });
          }
          this.host.broadcastLocal({
            e: 'sync.updated',
            stats,
            status: { ...st, activePeerName: null, syncing: false, progress: null },
            deviceName: ctx.name,
          });
          return { handled: true, result: { ok: true, stats } };
        } finally {
          this.clearPeerSyncSession(true);
        }
      }
      default:
        return { handled: false };
    }
  }

  private async handleWorkerRpc(
    method: string,
    params: any,
    sessionCtx?: { hasUntrustedPeer?: boolean },
  ): Promise<{ handled: boolean; result?: any }> {
    if (method === 'workspace.studio.available') {
      return { handled: true, result: { enabled: this.isUiCustomizeEnabled() } };
    }
    if (method === 'workspace.studio.exec') {
      if (sessionCtx?.hasUntrustedPeer) {
        throw new Error('Workspace studio is not allowed while a remote phone client is attached.');
      }
      const toolName = String(params?.tool || '');
      const args = params?.args ?? {};
      const tool =
        toolName === 'workspace_theme'
          ? workspaceThemeTool
          : toolName === 'workspace_wallpaper'
            ? workspaceWallpaperTool
            : toolName === 'workspace_widgets'
              ? workspaceWidgetsTool
              : toolName === 'workspace_custom_widget'
                ? workspaceCustomWidgetTool
                : null;
      if (!tool) throw new Error(`Unknown workspace studio tool: ${toolName}`);
      tool.validateArgs(args);
      const result = await tool.execute(args);
      return { handled: true, result: { result } };
    }
    if (method === 'computer.use.exec') {
      const toolName = String(params?.tool || '');
      const args = params?.args ?? {};
      const res = await executeComputerUseTool(toolName, args, { allowControl: this.isComputerUseEnabled() });
      return { handled: true, result: res };
    }
    if (method === 'browser.exec') {
      const toolName = String(params?.tool || '');
      const args = params?.args ?? {};
      const res = await executeBrowserTool(toolName, args);
      return { handled: true, result: res };
    }
    return { handled: false };
  }

  private isComputerUseEnabled(): boolean {
    try {
      const cfg = JSON.parse(fsSync.readFileSync(this.configPath || CONFIG_PATH(), 'utf8'));
      return Boolean(cfg?.computerUse?.enabled);
    } catch {
      return false;
    }
  }

  private isComputerUseChatVisionEnabled(): boolean {
    try {
      const cfg = JSON.parse(fsSync.readFileSync(this.configPath || CONFIG_PATH(), 'utf8'));
      return cfg?.computerUse?.chatVisionEnabled !== false;
    } catch {
      return true;
    }
  }

  private getComputerUseStateSnapshot() {
    return {
      connected: Boolean(this.computerUseBridgeConfig?.url && this.computerUseBridgeConfig?.token),
      enabled: this.isComputerUseEnabled(),
      chatVisionEnabled: this.isComputerUseChatVisionEnabled(),
    };
  }

  private isUiCustomizeEnabled(): boolean {
    try {
      const cfg = JSON.parse(fsSync.readFileSync(this.configPath || CONFIG_PATH(), 'utf8'));
      return cfg.uiCustomize !== false;
    } catch {
      return true;
    }
  }

  private isImageGenEnabledForStudio(): boolean {
    try {
      const cfg = JSON.parse(fsSync.readFileSync(this.configPath || CONFIG_PATH(), 'utf8'));
      return isImageGenConfigured(readImageGenSettingsFromCfg(cfg));
    } catch {
      return false;
    }
  }

  private readWorkspaceThemePayload() {
    const payload = this.themeStore.getState();
    return {
      state: payload.state,
      resolvedAssets: payload.resolvedAssets,
      presets: this.themeStore.listCustomThemes(),
      uiCustomizeEnabled: this.isUiCustomizeEnabled(),
      imageGenEnabled: this.isImageGenEnabledForStudio(),
    };
  }

  private readSanitizedSettings() {
    let cfg: any = {};
    try { cfg = JSON.parse(fsSync.readFileSync(this.configPath || CONFIG_PATH(), 'utf8')); } catch {}
    return {
      language: typeof cfg.language === 'string' ? cfg.language : 'en',
      theme: typeof cfg.theme === 'string' ? cfg.theme : 'black',
      uiCustomize: cfg.uiCustomize !== false,
      computerUse: {
        enabled: Boolean(cfg?.computerUse?.enabled),
        chatVisionEnabled: cfg?.computerUse?.chatVisionEnabled !== false,
      },
      council: normalizeCouncilConfig(cfg?.council),
      provider: typeof cfg.provider === 'string' ? cfg.provider : '',
      model: typeof cfg.model === 'string' ? cfg.model : '',
      maxIterations: Number(cfg.maxIterations) || 50,
      maxContextTokens: Number(cfg.maxContextTokens) || 0,
      imageGen: readImageGenSettingsFromCfg(cfg),
      remote: {
        enabled: this.host.isRemoteActive(),
        name: this.store.settings.name,
        port: this.store.settings.port,
        relay: this.store.settings.relay,
        allowPhoneMessages: Boolean(this.store.settings.allowPhoneMessages),
        allowPhoneCalls: Boolean(this.store.settings.allowPhoneCalls),
        defaultPhoneDid: this.store.settings.defaultPhoneDid || '',
        phoneCooldownSec: this.store.settings.phoneCooldownSec ?? 30,
        maxCallDurationSec: this.store.settings.maxCallDurationSec ?? 60,
        ttsReady: this.host.phoneBridge.checkReachability().ttsReady,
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
    if (this.chatEngine.hasActiveRuns() || (await this.host.hasActiveWork())) {
      this.scheduleIdleCheck();
      return;
    }
    await this.stop();
  }

  private emitBackupProgress(ev: BackupProgressEvent): void {
    this.host.broadcastLocal({ e: 'backup.progress', ...ev });
  }

  private buildDesktopBackupPayload() {
    const chats = this.chatStore
      .listChats({ archived: true })
      .map((c) => this.chatStore.getChatData(c.id))
      .filter(Boolean);
    const projects = this.chatStore.listProjects(true);
    const notebooks = this.notebookStore.listNotebooks(true).map((nb) => ({
      notebook: nb,
      sources: this.notebookStore.listSources(nb.id),
      cards: this.notebookStore.listCards(nb.id),
      conceptMap: this.notebookStore.getConceptMap(nb.id),
    }));
    const backup = {
      version: 1,
      createdAt: Date.now(),
      persona: this.personalStore.getPersona(),
      memoryNotes: this.personalStore.listMemory({ includeExpired: true }),
      memorySummary: this.personalStore.getMemorySummary(),
      memorySettings: this.personalStore.getMemorySettings(),
      skills: this.personalStore.listSkills().filter((s) => !s.builtin),
      providerOverrides: this.personalStore.getProviderOverrides(),
      workspaceThemes: this.themeStore.exportAllForBackup(),
      projects,
      chats,
      notebooks,
    };
    return {
      backup,
      stats: {
        chats: chats.length,
        projects: projects.length + notebooks.length,
        memoryFiles: backup.memoryNotes.length,
        skills: backup.skills.length,
      },
    };
  }

  private stopWatchersForRestore(): void {
    if (this.extChatsTimer) {
      clearTimeout(this.extChatsTimer);
      this.extChatsTimer = null;
    }
    if (this.extVaultTimer) {
      clearTimeout(this.extVaultTimer);
      this.extVaultTimer = null;
    }
    if (this.liveSyncTimer) {
      clearTimeout(this.liveSyncTimer);
      this.liveSyncTimer = null;
    }
    for (const w of this.externalWatchers) {
      try { w.close(); } catch {}
    }
    this.externalWatchers = [];
    this.vaultWatcher = null;
    this.chatEngine.stopAll();
  }

  private applyDesktopBackupPayload(backup: any): void {
    if (backup.persona) this.personalStore.importPersona(backup.persona);
    if (Array.isArray(backup.memoryNotes)) {
      for (const n of backup.memoryNotes) this.personalStore.importMemoryNote(n);
    }
    if (backup.memorySummary) this.personalStore.updateMemorySummary(backup.memorySummary);
    if (backup.memorySettings) this.personalStore.updateMemorySettings(backup.memorySettings);
    if (Array.isArray(backup.skills)) {
      for (const sk of backup.skills) this.personalStore.importSkill(sk);
    }
    if (backup.providerOverrides && typeof backup.providerOverrides === 'object') {
      for (const [pid, entry] of Object.entries<any>(backup.providerOverrides)) {
        this.personalStore.setProviderOverrides(pid, entry);
      }
    }
    if (backup.workspaceThemes) {
      this.themeStore.importAllFromBackup(backup.workspaceThemes);
      this.host.broadcastLocal({ e: 'workspace.theme', ...this.readWorkspaceThemePayload() });
    }
    if (Array.isArray(backup.projects)) {
      for (const p of backup.projects) this.chatStore.importProject(p);
    }
    if (Array.isArray(backup.chats)) {
      for (const full of backup.chats) {
        if (full?.chat) this.chatStore.importChat(full.chat, full.messages ?? [], full.attachments ?? []);
      }
    }
    if (Array.isArray(backup.notebooks)) {
      for (const item of backup.notebooks) {
        if (item?.notebook) {
          this.notebookStore.importNotebook(item.notebook);
          for (const src of item.sources ?? []) this.notebookStore.importSource(src);
          for (const card of item.cards ?? []) this.notebookStore.importCard(card);
          if (item.conceptMap) this.notebookStore.importConceptMap(item.conceptMap);
        }
      }
    }
  }

  private broadcastAllDataUpdated(): void {
    this.host.broadcastLocal({ e: 'chat.list.updated' });
    this.host.broadcastLocal({ e: 'project.list.updated' });
    this.host.broadcastLocal({ e: 'notebook.list.updated' });
    this.host.broadcastLocal({ e: 'memory.updated' });
    this.host.broadcastLocal({ e: 'skills.updated' });
  }

  private loadZipBuffer(params: any): Buffer {
    const sourcePath = typeof params?.sourcePath === 'string' && params.sourcePath.trim() ? params.sourcePath.trim() : '';
    if (sourcePath) {
      if (!fsSync.existsSync(sourcePath)) {
        throw new Error(`Файл резервной копии не найден: ${sourcePath}`);
      }
      return fsSync.readFileSync(sourcePath);
    }
    const base64 = typeof params?.base64 === 'string' ? params.base64.trim() : '';
    if (base64) {
      return Buffer.from(base64, 'base64');
    }
    throw new Error('Не указан файл резервной копии.');
  }

  private readBackupSecretsFromConfig(): Record<string, string> {
    const secrets: Record<string, string> = {};
    try {
      const cfg = JSON.parse(fsSync.readFileSync(this.configPath || CONFIG_PATH(), 'utf8'));
      if (cfg?.apiKeys && typeof cfg.apiKeys === 'object') {
        for (const [provider, val] of Object.entries(cfg.apiKeys)) {
          if (typeof val === 'string' && val.trim()) {
            secrets[`api_key:${provider}`] = val;
          }
        }
      }
      if (
        typeof cfg?.provider === 'string' &&
        cfg.provider.trim() &&
        typeof cfg?.apiKey === 'string' &&
        cfg.apiKey.trim() &&
        !secrets[`api_key:${cfg.provider.trim()}`]
      ) {
        secrets[`api_key:${cfg.provider.trim()}`] = cfg.apiKey;
      }
    } catch {}
    return secrets;
  }

  private restoreSecretsToConfig(secrets: Record<string, string>): number {
    const restored: Array<[string, string]> = [];
    for (const [k, v] of Object.entries(secrets)) {
      if (!k.startsWith('api_key:') || typeof v !== 'string' || !v.trim()) continue;
      const provider = k.slice('api_key:'.length).trim();
      if (provider) restored.push([provider, v]);
    }
    if (restored.length === 0) return 0;

    patchGlobalConfig((c) => {
      c.apiKeys = c.apiKeys && typeof c.apiKeys === 'object' ? { ...c.apiKeys } : {};
      for (const [provider, key] of restored) {
        c.apiKeys[provider] = key;
        if (c.provider === provider) c.apiKey = key;
      }
    });
    return restored.length;
  }

  private importAndroidBackupEntries(entries: ZipEntryData[]): void {
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.name.startsWith('files/')) continue;
      const rel = entry.name.slice('files/'.length);
      if (rel === 'projects.json') {
        try {
          const arr = JSON.parse(entry.data.toString('utf8'));
          if (Array.isArray(arr)) {
            for (const p of arr) {
              if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id.trim()) continue;
              this.chatStore.importProject({
                ...p,
                id: p.id.trim(),
                name: typeof p.name === 'string' && p.name.trim() ? p.name : p.id.trim(),
              });
            }
          }
        } catch {}
      } else if (rel.startsWith('chats/') && rel.endsWith('.json')) {
        try {
          const parsed = JSON.parse(entry.data.toString('utf8'));
          if (parsed?.chat?.id) {
            this.chatStore.importChat(parsed.chat, parsed.messages ?? [], parsed.attachments ?? []);
          } else if (typeof parsed?.id === 'string' && parsed.id.trim()) {
            const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
            const { messages: _m, attachments: _a, ...rest } = parsed;
            this.chatStore.importChat(
              {
                schemaVersion: 1,
                type: 'Chat',
                createdAt: typeof rest.createdAt === 'number' ? rest.createdAt : now,
                updatedAt: typeof rest.updatedAt === 'number' ? rest.updatedAt : now,
                ...rest,
                id: rest.id.trim(),
              },
              messages,
              Array.isArray(parsed.attachments) ? parsed.attachments : [],
            );
          }
        } catch {}
      } else if (rel.startsWith('memory') && rel.endsWith('.json')) {
        try {
          const parsed = JSON.parse(entry.data.toString('utf8'));
          const items = Array.isArray(parsed) ? parsed : [parsed];
          for (const item of items) {
            if (!item || typeof item !== 'object') continue;
            const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
            if (!id) continue;
            this.personalStore.importMemoryNote({
              schemaVersion: 1,
              type: 'MemoryNote',
              id,
              kind: typeof item.kind === 'string' ? item.kind : 'fact',
              text: typeof item.text === 'string' ? item.text : String(item.content ?? ''),
              scope: item.scope && typeof item.scope === 'object' ? item.scope : { kind: 'global' },
              confidence: typeof item.confidence === 'number' ? item.confidence : 1,
              importance: typeof item.importance === 'number' ? item.importance : 1,
              pinned: Boolean(item.pinned),
              source: typeof item.source === 'string' ? item.source : 'android-backup',
              createdAt: typeof item.createdAt === 'number' ? item.createdAt : now,
              updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : now,
              deletedAt: null,
            } as any);
          }
        } catch {}
      }
    }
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

const linkPreviewCache = new Map<string, { title: string; description: string; image: string | null; host: string } | null>();

function isPublicHttpsUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return false;
    return true;
  } catch {
    return false;
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function extractMetaTag(html: string, names: string[]): string | null {
  for (const name of names) {
    const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']+)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${name}["']`, 'i');
    const m = html.match(re1) || html.match(re2);
    if (m?.[1]?.trim()) return decodeHtmlEntities(m[1].trim());
  }
  return null;
}

async function fetchLinkPreview(rawUrl: string): Promise<{ title: string; description: string; image: string | null; host: string } | null> {
  if (!isPublicHttpsUrl(rawUrl)) return null;
  if (linkPreviewCache.has(rawUrl)) return linkPreviewCache.get(rawUrl) ?? null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(rawUrl, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DevX/1.0)', Accept: 'text/html' },
    }).finally(() => clearTimeout(timer));
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.toLowerCase().includes('html')) {
      linkPreviewCache.set(rawUrl, null);
      return null;
    }
    const html = (await res.text()).slice(0, 250_000);
    const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim();
    const title = extractMetaTag(html, ['og:title', 'twitter:title']) || (titleTag ? decodeHtmlEntities(titleTag) : '') || new URL(rawUrl).hostname;
    const description = (extractMetaTag(html, ['og:description', 'description', 'twitter:description']) || '').slice(0, 220);
    const rawImg = extractMetaTag(html, ['og:image', 'twitter:image']);
    let image: string | null = null;
    if (rawImg) {
      try {
        const resolved = new URL(rawImg, rawUrl).toString();
        if (resolved.startsWith('https://')) image = resolved;
      } catch {}
    }
    const preview = {
      title,
      description,
      image,
      host: new URL(rawUrl).hostname.replace(/^www\./i, ''),
    };
    linkPreviewCache.set(rawUrl, preview);
    return preview;
  } catch {
    linkPreviewCache.set(rawUrl, null);
    return null;
  }
}
