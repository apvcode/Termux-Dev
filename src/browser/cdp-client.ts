import { execFileSync } from 'child_process';
import fsSync from 'fs';
import path from 'path';
import WebSocket from 'ws';
import { resolveBinaryOnPath } from '../core/win-proc.js';

export interface CdpTarget {
  id: string;
  title: string;
  url: string;
  type: string;
  webSocketDebuggerUrl?: string;
}

function whichBinary(name: string): string | null {
  const found = resolveBinaryOnPath(name);
  if (found) return found;
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
      windowsHide: true,
    });
    const first = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    return first && fsSync.existsSync(first) ? first : null;
  } catch {
    return null;
  }
}

export function findBrowserBinary(): string | null {
  const envBin = process.env.DEVX_BROWSER_BIN?.trim();
  if (envBin && fsSync.existsSync(envBin)) return envBin;

  if (process.platform === 'darwin') {
    const macPaths = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
    for (const p of macPaths) {
      if (fsSync.existsSync(p)) return p;
    }
  } else if (process.platform === 'win32') {
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const localApp = (process.env.LOCALAPPDATA || '').trim();
    const winPaths = [
      path.win32.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.win32.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ...(localApp ? [path.win32.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
      path.win32.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.win32.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ...(localApp ? [path.win32.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe')] : []),
      path.win32.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.win32.join(pf86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      ...(localApp ? [path.win32.join(localApp, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')] : []),
      path.win32.join(pf, 'Chromium', 'Application', 'chrome.exe'),
      ...(localApp ? [path.win32.join(localApp, 'Chromium', 'Application', 'chrome.exe')] : []),
    ];
    for (const p of winPaths) {
      if (p && fsSync.existsSync(p)) return p;
    }
    for (const bin of ['chrome.exe', 'msedge.exe', 'brave.exe', 'chromium.exe']) {
      const found = whichBinary(bin);
      if (found) return found;
    }
  } else {
    const linuxBins = [
      'chromium',
      'chromium-browser',
      'google-chrome',
      'google-chrome-stable',
      'brave-browser',
    ];
    for (const bin of linuxBins) {
      const found = whichBinary(bin);
      if (found) return found;
    }
    const linuxPaths = [
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/snap/bin/chromium',
    ];
    for (const p of linuxPaths) {
      if (fsSync.existsSync(p)) return p;
    }
  }

  return null;
}

export async function listCdpTargets(port: number): Promise<CdpTarget[]> {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`CDP /json/list failed: ${res.status}`);
  const data = (await res.json()) as CdpTarget[];
  return Array.isArray(data) ? data : [];
}

export async function createCdpTarget(port: number, url = 'about:blank'): Promise<CdpTarget> {
  const encoded = encodeURIComponent(url);
  let res = await fetch(`http://127.0.0.1:${port}/json/new?${encoded}`, {
    method: 'PUT',
    signal: AbortSignal.timeout(5000),
  });
  if (res.status === 405) {
    res = await fetch(`http://127.0.0.1:${port}/json/new?${encoded}`, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    });
  }
  if (!res.ok) throw new Error(`CDP /json/new failed: ${res.status}`);
  return (await res.json()) as CdpTarget;
}

export async function closeCdpTarget(port: number, targetId: string): Promise<void> {
  try {
    await fetch(`http://127.0.0.1:${port}/json/close/${encodeURIComponent(targetId)}`, {
      signal: AbortSignal.timeout(3000),
    });
  } catch {}
}

type EventHandler = (params: any) => void;

export class CdpSession {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private handlers = new Map<string, Set<EventHandler>>();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      let msg: any;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || `CDP error ${msg.error.code}`));
        } else {
          entry.resolve(msg.result ?? {});
        }
        return;
      }
      if (typeof msg.method === 'string') {
        const set = this.handlers.get(msg.method);
        if (set) {
          for (const h of set) {
            try {
              h(msg.params ?? {});
            } catch {}
          }
        }
      }
    });
    ws.on('close', () => this.handleClose(new Error('CDP session closed')));
    ws.on('error', (err) => this.handleClose(err instanceof Error ? err : new Error(String(err))));
  }

  static connect(wsUrl: string, timeoutMs = 8000): Promise<CdpSession> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, {
        perMessageDeflate: false,
        maxPayload: 32 * 1024 * 1024,
      });
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(new Error(`CDP WebSocket connect timeout: ${wsUrl}`));
      }, timeoutMs);
      ws.once('open', () => {
        clearTimeout(timer);
        resolve(new CdpSession(ws));
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  private handleClose(err: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  isOpen(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  send<T = any>(method: string, params?: Record<string, any>, timeoutMs = 15_000): Promise<T> {
    if (!this.isOpen()) {
      return Promise.reject(new Error(`CDP session not open (${method})`));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params: params ?? {} }));
      } catch (err: any) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  on(event: string, handler: EventHandler): void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
  }

  off(event: string, handler: EventHandler): void {
    this.handlers.get(event)?.delete(handler);
  }

  close(): void {
    if (this.closed) return;
    this.handleClose(new Error('CDP session closed by caller'));
    try {
      this.ws.close();
    } catch {}
  }
}
