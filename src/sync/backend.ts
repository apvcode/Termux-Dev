import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type SyncBackendConfig =
  | { type: 'folder'; path: string }
  | { type: 'webdav'; url: string; user?: string; password?: string };

export interface SyncBackend {
  readonly kind: 'folder' | 'webdav';
  get(relPath: string): Promise<Buffer | null>;
  getSlice?(relPath: string, offset: number, len: number): Promise<{ total: number; data: Buffer } | null>;
  put(relPath: string, data: Buffer): Promise<void>;
  list(relDir: string): Promise<string[]>;
  delete(relPath: string): Promise<void>;
  test(): Promise<{ ok: boolean; detail?: string }>;
}

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY', 'EAGAIN']);

function normalizeRelPath(rel: string): string {
  const cleaned = rel.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  const parts = cleaned.split('/').filter(Boolean);
  for (const seg of parts) {
    if (seg === '.' || seg === '..') throw new Error(`Invalid sync relative path: ${rel}`);
  }
  return parts.join('/');
}

function isIgnoredEntry(name: string): boolean {
  return (
    !name ||
    name.startsWith('.') ||
    name.endsWith('.tmp') ||
    name.includes('.sync-conflict-') ||
    name.toLowerCase().includes('conflicted copy')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export class FolderSyncBackend implements SyncBackend {
  readonly kind = 'folder' as const;
  readonly vaultRoot: string;
  readonly stagingDir: string;

  constructor(
    rootDir: string,
    private deviceId: string,
  ) {
    if (!rootDir || typeof rootDir !== 'string') {
      throw new Error('Не указана папка для синхронизации');
    }
    this.vaultRoot = path.join(path.resolve(rootDir), 'devx-sync', 'v1');
    this.stagingDir = path.join(this.vaultRoot, 'staging');
  }

  private resolveSafe(relPath: string): string {
    const clean = normalizeRelPath(relPath);
    const full = path.resolve(this.vaultRoot, clean);
    if (full !== this.vaultRoot && !full.startsWith(this.vaultRoot + path.sep)) {
      throw new Error(`Path escapes sync root: ${relPath}`);
    }
    return full;
  }

  async get(relPath: string): Promise<Buffer | null> {
    const target = this.resolveSafe(relPath);
    try {
      return fs.readFileSync(target);
    } catch (err: any) {
      if (err?.code === 'ENOENT') return null;
      throw err;
    }
  }

  async getSlice(relPath: string, offset: number, len: number): Promise<{ total: number; data: Buffer } | null> {
    const target = this.resolveSafe(relPath);
    let fd: number;
    try {
      fd = fs.openSync(target, 'r');
    } catch (err: any) {
      if (err?.code === 'ENOENT') return null;
      throw err;
    }
    try {
      const total = fs.fstatSync(fd).size;
      const safeOffset = Math.max(0, Math.min(total, offset));
      const toRead = Math.max(0, Math.min(len, total - safeOffset));
      const data = Buffer.allocUnsafe(toRead);
      let readTotal = 0;
      while (readTotal < toRead) {
        const n = fs.readSync(fd, data, readTotal, toRead - readTotal, safeOffset + readTotal);
        if (n <= 0) break;
        readTotal += n;
      }
      return { total, data: readTotal === data.length ? data : data.subarray(0, readTotal) };
    } finally {
      fs.closeSync(fd);
    }
  }

  async put(relPath: string, data: Buffer): Promise<void> {
    const target = this.resolveSafe(relPath);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.mkdirSync(this.stagingDir, { recursive: true, mode: 0o700 });

    const tmp = path.join(
      this.stagingDir,
      `${this.deviceId.slice(0, 12)}-${crypto.randomBytes(6).toString('hex')}.tmp`,
    );
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }

    let delay = 40;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        fs.renameSync(tmp, target);
        return;
      } catch (err: any) {
        if (!RETRY_CODES.has(err?.code) || attempt === 5) {
          try { fs.unlinkSync(tmp); } catch {}
          throw err;
        }
        await sleepMs(delay);
        delay *= 2;
      }
    }
  }

  async list(relDir: string): Promise<string[]> {
    const dir = this.resolveSafe(relDir);
    try {
      return fs
        .readdirSync(dir)
        .filter((name) => !isIgnoredEntry(name))
        .sort();
    } catch (err: any) {
      if (err?.code === 'ENOENT') return [];
      throw err;
    }
  }

  async delete(relPath: string): Promise<void> {
    const target = this.resolveSafe(relPath);
    try {
      fs.unlinkSync(target);
    } catch (err: any) {
      if (err?.code !== 'ENOENT') throw err;
    }
  }

  async test(): Promise<{ ok: boolean; detail?: string }> {
    try {
      fs.mkdirSync(this.stagingDir, { recursive: true, mode: 0o700 });
      const probe = path.join(this.stagingDir, `.probe-${process.pid}.tmp`);
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return { ok: true, detail: this.vaultRoot };
    } catch (err: any) {
      return { ok: false, detail: err?.message || 'Folder is not writable' };
    }
  }
}

export class WebDavSyncBackend implements SyncBackend {
  readonly kind = 'webdav' as const;
  private baseUrl: string;
  private authHeader: string | null;
  private ensuredDirs = new Set<string>();
  private supportsMove = true;

  constructor(opts: {
    url: string;
    user?: string;
    password?: string;
    deviceId: string;
  }) {
    const u = new URL(opts.url.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new Error('WebDAV URL must start with http:// or https://');
    }
    const cleanBase = u.toString().replace(/\/+$/, '');
    this.baseUrl = cleanBase.endsWith('/devx-sync/v1') ? cleanBase : `${cleanBase}/devx-sync/v1`;
    this.authHeader =
      opts.user || opts.password
        ? `Basic ${Buffer.from(`${opts.user || ''}:${opts.password || ''}`).toString('base64')}`
        : null;
    this.deviceId = opts.deviceId;
  }

  private deviceId: string;

  private buildUrl(relPath: string): string {
    const clean = normalizeRelPath(relPath);
    if (!clean) return `${this.baseUrl}/`;
    const encoded = clean.split('/').map(encodeURIComponent).join('/');
    return `${this.baseUrl}/${encoded}`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const out: Record<string, string> = { ...extra };
    if (this.authHeader) out.Authorization = this.authHeader;
    return out;
  }

  private async ensureDir(relDir: string): Promise<void> {
    const clean = normalizeRelPath(relDir);
    const segments = clean ? clean.split('/') : [];
    const ancestors = ['devx-sync', 'devx-sync/v1'];
    let cur = '';
    for (const seg of segments) {
      cur = cur ? `${cur}/${seg}` : seg;
      ancestors.push(cur);
    }

    // Ensure root /devx-sync and /devx-sync/v1 first
    const rootOrigin = new URL(this.baseUrl).origin;
    const rootPathParts = new URL(this.baseUrl).pathname.replace(/\/+$/, '').split('/').filter(Boolean);
    let walk = '';
    for (const part of rootPathParts) {
      walk += `/${part}`;
      if (this.ensuredDirs.has(walk)) continue;
      const res = await fetch(`${rootOrigin}${walk}/`, {
        method: 'MKCOL',
        headers: this.headers(),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok || res.status === 405 || res.status === 301 || res.status === 409) {
        this.ensuredDirs.add(walk);
      } else if (res.status >= 400) {
        throw new Error(`WebDAV MKCOL failed (${res.status}) for ${walk}`);
      }
    }

    // Ensure subdirs inside v1
    cur = '';
    for (const seg of segments) {
      cur = cur ? `${cur}/${seg}` : seg;
      const key = `v1/${cur}`;
      if (this.ensuredDirs.has(key)) continue;
      const url = `${this.buildUrl(cur)}/`;
      const res = await fetch(url, {
        method: 'MKCOL',
        headers: this.headers(),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok || res.status === 405 || res.status === 301) {
        this.ensuredDirs.add(key);
      } else if (!res.ok && res.status !== 409) {
        throw new Error(`WebDAV MKCOL failed (${res.status}) for ${cur}`);
      } else {
        this.ensuredDirs.add(key);
      }
    }
  }

  private async fetchWithRetry(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const retryStatuses = new Set([429, 502, 503, 504]);
    let lastErr: unknown;
    let delay = 250;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
        if (!retryStatuses.has(res.status) || attempt === 2) return res;
        await res.body?.cancel().catch(() => {});
      } catch (err) {
        lastErr = err;
        if (attempt === 2) throw err;
      }
      await sleepMs(delay);
      delay *= 2;
    }
    throw lastErr;
  }

  async get(relPath: string): Promise<Buffer | null> {
    const res = await this.fetchWithRetry(
      this.buildUrl(relPath),
      { method: 'GET', headers: this.headers() },
      120_000,
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`WebDAV GET failed (${res.status}) for ${relPath}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async put(relPath: string, data: Buffer): Promise<void> {
    const clean = normalizeRelPath(relPath);
    const dir = clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : '';
    await this.ensureDir(dir);

    const targetUrl = this.buildUrl(clean);

    if (this.supportsMove) {
      try {
        await this.ensureDir('staging');
        const tmpRel = `staging/${this.deviceId.slice(0, 12)}-${crypto.randomBytes(6).toString('hex')}.tmp`;
        const tmpUrl = this.buildUrl(tmpRel);
        const putTmp = await this.fetchWithRetry(
          tmpUrl,
          {
            method: 'PUT',
            headers: this.headers({ 'Content-Type': 'application/octet-stream' }),
            body: new Uint8Array(data),
          },
          120_000,
        );
        if (!putTmp.ok) throw new Error(`WebDAV PUT failed (${putTmp.status})`);
        const moveRes = await this.fetchWithRetry(
          tmpUrl,
          {
            method: 'MOVE',
            headers: this.headers({ Destination: targetUrl, Overwrite: 'T' }),
          },
          30_000,
        );
        if (moveRes.ok || moveRes.status === 201 || moveRes.status === 204) return;
        if (moveRes.status === 403 || moveRes.status === 405 || moveRes.status === 501) {
          this.supportsMove = false;
          await this.delete(tmpRel).catch(() => {});
        } else {
          throw new Error(`WebDAV MOVE failed (${moveRes.status})`);
        }
      } catch (err) {
        if (this.supportsMove) throw err;
      }
    }

    const res = await this.fetchWithRetry(
      targetUrl,
      {
        method: 'PUT',
        headers: this.headers({ 'Content-Type': 'application/octet-stream' }),
        body: new Uint8Array(data),
      },
      120_000,
    );
    if (!res.ok) throw new Error(`WebDAV PUT failed (${res.status}) for ${clean}`);
  }

  async list(relDir: string): Promise<string[]> {
    const clean = normalizeRelPath(relDir);
    const dirUrl = `${this.buildUrl(clean)}${clean ? '/' : ''}`;
    const res = await this.fetchWithRetry(
      dirUrl,
      {
        method: 'PROPFIND',
        headers: this.headers({
          Depth: '1',
          'Content-Type': 'application/xml; charset=utf-8',
        }),
        body: '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/></D:prop></D:propfind>',
      },
      15_000,
    );
    if (res.status === 404) return [];
    if (!res.ok && res.status !== 207) {
      throw new Error(`WebDAV PROPFIND failed (${res.status}) for ${clean}`);
    }

    const xml = await res.text();
    const basePathname = new URL(dirUrl).pathname.replace(/\/+$/, '');
    const hrefRe = /<(?:[a-zA-Z0-9_-]+:)?href[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?href>/gi;
    const names = new Set<string>();
    let match: RegExpExecArray | null;
    while ((match = hrefRe.exec(xml)) !== null) {
      const rawHref = match[1].trim();
      let pathname = rawHref;
      try {
        if (/^https?:\/\//i.test(rawHref)) pathname = new URL(rawHref).pathname;
      } catch {}
      pathname = decodeURIComponent(pathname).replace(/\/+$/, '');
      if (pathname === decodeURIComponent(basePathname)) continue;
      if (!pathname.startsWith(decodeURIComponent(basePathname) + '/')) continue;
      const tail = pathname.slice(decodeURIComponent(basePathname).length + 1);
      if (!tail || tail.includes('/')) continue;
      if (!isIgnoredEntry(tail)) names.add(tail);
    }
    return Array.from(names).sort();
  }

  async delete(relPath: string): Promise<void> {
    const res = await this.fetchWithRetry(
      this.buildUrl(relPath),
      { method: 'DELETE', headers: this.headers() },
      15_000,
    );
    if (!res.ok && res.status !== 404) {
      throw new Error(`WebDAV DELETE failed (${res.status}) for ${relPath}`);
    }
  }

  async test(): Promise<{ ok: boolean; detail?: string }> {
    try {
      await this.ensureDir('');
      await this.list('');
      return { ok: true, detail: this.baseUrl };
    } catch (err: any) {
      return { ok: false, detail: err?.message || 'WebDAV connection failed' };
    }
  }
}

export function createSyncBackend(
  cfg: SyncBackendConfig,
  deviceId: string,
): SyncBackend {
  if (cfg.type === 'folder') {
    return new FolderSyncBackend(cfg.path, deviceId);
  }
  if (cfg.type === 'webdav') {
    return new WebDavSyncBackend({
      url: cfg.url,
      user: cfg.user,
      password: cfg.password,
      deviceId,
    });
  }
  throw new Error('Unsupported sync backend type');
}
