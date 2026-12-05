import os from 'os';
import WebSocket from 'ws';
import { DEVX_VERSION } from '../core/types.js';
import { ServeInfo, defaultDevxDir, probeServe } from './discovery.js';

export interface CoreClientConnectOptions {
  devxDir?: string;
  info?: ServeInfo;
  clientType?: 'cli' | 'desktop';
  name?: string;
  timeoutMs?: number;
}

/** Local WebSocket RPC client for `devx serve`. */
export class CoreClient {
  private next = 0;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private closed = false;
  readonly info: ServeInfo;
  readonly clientId: string;
  readonly helloResult: any;

  onEvent: (s: string, n: number, e: any) => void = () => {};
  onGlobal: (e: any) => void = () => {};
  onClose: () => void = () => {};

  private constructor(private ws: WebSocket, info: ServeInfo, helloResult: any) {
    this.info = info;
    this.helloResult = helloResult;
    this.clientId = String(helloResult?.clientId ?? '');

    ws.on('message', (data) => {
      let msg: any;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg?.k === 'res' && typeof msg.id === 'number') {
        const w = this.waiting.get(msg.id);
        if (!w) return;
        this.waiting.delete(msg.id);
        clearTimeout(w.timer);
        if (msg.ok) w.resolve(msg.r);
        else w.reject(new Error(msg.err || 'Request failed'));
      } else if (msg?.k === 'ev') {
        this.onEvent(String(msg.s ?? ''), Number(msg.n ?? 0), msg.e);
      } else if (msg?.k === 'g') {
        this.onGlobal(msg.e);
      }
    });

    ws.on('close', () => {
      this.closed = true;
      for (const w of this.waiting.values()) {
        clearTimeout(w.timer);
        w.reject(new Error('Connection closed'));
      }
      this.waiting.clear();
      this.onClose();
    });
  }

  /** Connects to a running `devx serve` and completes the authenticated `hello` handshake. */
  static async connect(opts: CoreClientConnectOptions = {}): Promise<CoreClient | null> {
    const info = opts.info ?? (await probeServe(opts.devxDir ?? defaultDevxDir()));
    if (!info) return null;

    const timeoutMs = opts.timeoutMs ?? 5000;
    const ws = new WebSocket(info.wsUrl, {
      headers: { Authorization: `Bearer ${info.token}` },
      handshakeTimeout: timeoutMs,
    });

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch {}
        reject(new Error('Timed out connecting to devx serve.'));
      }, timeoutMs);
      timer.unref();

      ws.once('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });

      ws.once('open', () => {
        const helloId = 1;
        const onFirst = (data: WebSocket.RawData) => {
          let msg: any;
          try { msg = JSON.parse(data.toString()); } catch { return; }
          if (msg?.k !== 'res' || msg.id !== helloId) return;
          ws.off('message', onFirst);
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!msg.ok) {
            try { ws.close(); } catch {}
            return reject(new Error(msg.err || 'hello failed'));
          }
          const client = new CoreClient(ws, info, msg.r);
          client.next = helloId;
          resolve(client);
        };
        ws.on('message', onFirst);
        ws.send(JSON.stringify({
          k: 'req',
          id: helloId,
          m: 'hello',
          p: {
            token: info.token,
            clientType: opts.clientType ?? 'cli',
            clientVersion: DEVX_VERSION,
            name: opts.name ?? os.hostname(),
            memory: false,
          },
        }));
      });
    });
  }

  call(m: string, p: any = {}, timeoutMs = 30_000): Promise<any> {
    if (this.closed || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Connection closed'));
    }
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`${m}: request timed out`));
      }, timeoutMs);
      timer.unref();
      this.waiting.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ k: 'req', id, m, p }));
    });
  }

  close(): void {
    this.closed = true;
    try { this.ws.close(); } catch {}
  }
}
