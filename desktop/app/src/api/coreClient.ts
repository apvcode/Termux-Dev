import { trStatic } from '../i18n';

export interface CoreConnectionInfo {
  wsUrl: string;
  token: string;
}

export interface ServeStatus {
  pid: number;
  version: string;
  uptime: number;
  managedBy: 'daemon' | 'managed';
  port: number;
  clients: Array<{ id: string; type: 'cli' | 'desktop' | 'phone'; name: string; connectedAt: number; via: string }>;
  sessions: Array<{ id: string; cwd: string; running: boolean; peers: number; title?: string }>;
  remote: { running: boolean; port: number; relay: Array<{ url: string; connected: boolean }>; connectedPhones: Array<{ did: string; name: string }> };
}

export interface SessionListItem {
  id: string;
  title: string;
  cwd: string | null;
  model: string;
  updatedAt: number;
  createdAt: number;
  messages: number;
  pinned?: boolean;
  open: boolean;
  running: boolean;
  status: 'unread' | 'error' | 'ask' | null;
  terminal: boolean;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

let activeCoreClient: DesktopCoreClient | null = null;

export function getActiveCoreClient(): DesktopCoreClient | null {
  return activeCoreClient;
}

export class DesktopCoreClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: number }>();
  private closedByUser = false;
  private reconnectTimer: number | null = null;

  onEvent: (s: string, n: number, e: any) => void = () => {};
  onGlobal: (e: any) => void = () => {};
  private globalListeners = new Set<(e: any) => void>();
  onStateChange: (state: 'connecting' | 'connected' | 'detached' | 'error', detail?: string) => void = () => {};

  addGlobalListener(fn: (e: any) => void): () => void {
    this.globalListeners.add(fn);
    return () => {
      this.globalListeners.delete(fn);
    };
  }

  async connect(): Promise<void> {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.closedByUser = false;
    if (!isTauriRuntime()) {
      this.onStateChange('detached', trStatic('Запущено вне оболочки Tauri'));
      return;
    }

    this.onStateChange('connecting');
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const conn = await invoke<CoreConnectionInfo>('bootstrap_core');
      await this.openWs(conn);
      this.onStateChange('connected');
    } catch (err: any) {
      this.onStateChange('error', err?.message ?? String(err));
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser) void this.connect();
    }, 2000);
  }

  private openWs(conn: CoreConnectionInfo): Promise<void> {
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      try { prev.close(); } catch {}
    }
    activeCoreClient = this;
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(conn.wsUrl);
      this.ws = ws;
      let settled = false;

      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch {}
        reject(new Error(trStatic('Таймаут подключения к devx serve')));
      }, 5000);

      ws.addEventListener('open', () => {
        const helloId = this.nextId++;
        const onFirst = (ev: MessageEvent) => {
          let msg: any;
          try { msg = JSON.parse(String(ev.data)); } catch { return; }
          if (msg?.k !== 'res' || msg.id !== helloId) return;
          ws.removeEventListener('message', onFirst);
          window.clearTimeout(timer);
          if (settled) return;
          settled = true;
          if (!msg.ok) {
            try { ws.close(); } catch {}
            return reject(new Error(msg.err || trStatic('Ошибка авторизации hello')));
          }
          resolve();
        };
        ws.addEventListener('message', onFirst);
        ws.send(JSON.stringify({
          k: 'req',
          id: helloId,
          m: 'hello',
          p: { token: conn.token, clientType: 'desktop', name: 'DevX Desktop' },
        }));
      });

      ws.addEventListener('message', (ev) => {
        let msg: any;
        try { msg = JSON.parse(String(ev.data)); } catch { return; }
        if (msg?.k === 'res' && typeof msg.id === 'number') {
          const w = this.waiting.get(msg.id);
          if (!w) return;
          this.waiting.delete(msg.id);
          window.clearTimeout(w.timer);
          if (msg.ok) w.resolve(msg.r);
          else w.reject(new Error(msg.err || 'Request failed'));
        } else if (msg?.k === 'ev') {
          this.onEvent(String(msg.s ?? ''), Number(msg.n ?? 0), msg.e);
        } else if (msg?.k === 'g') {
          this.onGlobal(msg.e);
          for (const listener of this.globalListeners) listener(msg.e);
        }
      });

      ws.addEventListener('close', () => {
        if (this.ws !== ws) return;
        for (const w of this.waiting.values()) {
          window.clearTimeout(w.timer);
          w.reject(new Error(trStatic('Соединение с ядром закрыто')));
        }
        this.waiting.clear();
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          if (this.closedByUser) return;
          reject(new Error(trStatic('Не удалось открыть WebSocket к devx serve')));
        } else {
          if (this.closedByUser) return;
          this.onStateChange('error', trStatic('Соединение с devx serve прервано'));
          this.scheduleReconnect();
        }
      });
    });
  }

  call<T = any>(m: string, p: any = {}, timeoutMs = 15000): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(trStatic('Нет подключения к ядру')));
    }
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const msg = trStatic('{0}: превышено время ожидания', m);
      const timer = window.setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(msg));
      }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
      try {
        this.ws!.send(JSON.stringify({ k: 'req', id, m, p }));
      } catch (err: any) {
        window.clearTimeout(timer);
        this.waiting.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  close(): void {
    this.closedByUser = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const entry of this.waiting.values()) {
      window.clearTimeout(entry.timer);
      entry.reject(new Error('client closed'));
    }
    this.waiting.clear();
    try { this.ws?.close(); } catch {}
    this.ws = null;
    if (activeCoreClient === this) {
      activeCoreClient = null;
    }
  }
}
