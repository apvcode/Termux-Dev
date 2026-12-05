import crypto from 'crypto';
import http from 'http';
import net from 'net';
import path from 'path';
import WebSocket, { WebSocketServer } from 'ws';
import { DEVX_VERSION } from '../core/types.js';
import { plainLine } from '../core/plain-text.js';
import { installCapabilities } from '../core/capabilities.js';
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
  store?: RemoteStore;
  port?: number;
  managedBy?: 'daemon' | 'managed';
  withRemote?: boolean;
  withControl?: boolean;
  devOrigin?: string;
  idleGraceMs?: number;
  workerFactory?: WorkerFactory;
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
      capabilities: ['agent', 'remote'],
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
      default:
        return { handled: false };
    }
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
