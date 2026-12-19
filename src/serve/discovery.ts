import { execFileSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { renameSyncRetry } from '../core/atomic-file.js';

export interface ServeInfo {
  version: 1;
  pid: number;
  port: number;
  wsUrl: string;
  httpUrl: string;
  token: string;
  startedAt: number;
  managedBy: 'daemon' | 'managed';
  devxVersion: string;
  hostId: string;
  capabilities: string[];
}

const STALE_LOCK_MS = 15_000;

/** Root `~/.devx` directory (overridable via `DEVX_HOME` for tests/isolation). */
export function defaultDevxDir(): string {
  return process.env.DEVX_HOME ? path.resolve(process.env.DEVX_HOME) : path.join(os.homedir(), '.devx');
}

export function serveInfoPath(dir = defaultDevxDir()): string {
  return path.join(dir, 'serve.json');
}

export function serveLockPath(dir = defaultDevxDir()): string {
  return path.join(dir, 'serve.lock');
}

/** Atomically writes `~/.devx/serve.json` with restrictive owner-only permissions. */
export function writeServeInfo(info: ServeInfo, dir = defaultDevxDir()): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch {}
  const target = serveInfoPath(dir);
  const tmp = path.join(dir, `.serve.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(info, null, 2), { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  renameSyncRetry(tmp, target);
  if (process.platform === 'win32') {
    try {
      const user = os.userInfo().username;
      execFileSync('icacls', [target, '/inheritance:r', '/grant:r', `${user}:F`], {
        stdio: 'ignore',
        timeout: 3000,
        windowsHide: true,
      });
    } catch {}
  }
}

/** Reads and validates `~/.devx/serve.json`, rejecting files with insecure POSIX permissions or wrong owner. */
export function readServeInfo(dir = defaultDevxDir()): ServeInfo | null {
  const file = serveInfoPath(dir);
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    if (process.platform !== 'win32') {
      if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return null;
      if ((st.mode & 0o077) !== 0) return null;
    }
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (
      !raw ||
      raw.version !== 1 ||
      typeof raw.pid !== 'number' ||
      !Number.isInteger(raw.pid) ||
      raw.pid <= 0 ||
      typeof raw.port !== 'number' ||
      !Number.isInteger(raw.port) ||
      raw.port <= 0 ||
      typeof raw.wsUrl !== 'string' ||
      typeof raw.httpUrl !== 'string' ||
      typeof raw.token !== 'string' ||
      raw.token.length === 0 ||
      typeof raw.hostId !== 'string'
    ) {
      return null;
    }
    return raw as ServeInfo;
  } catch {
    return null;
  }
}

/** Removes `~/.devx/serve.json` (optionally only when its `pid` matches `expectedPid`). */
export function removeServeInfo(dir = defaultDevxDir(), expectedPid?: number): void {
  const file = serveInfoPath(dir);
  try {
    if (expectedPid !== undefined) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw?.pid !== expectedPid) return;
    }
    fs.rmSync(file, { force: true });
  } catch {}
}

/** Checks whether a process with `pid` currently exists. */
export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === 'EPERM';
  }
}

/** Acquires the exclusive startup lock `~/.devx/serve.lock`, reclaiming stale locks from dead processes. */
export function acquireServeLock(dir = defaultDevxDir()): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lockPath = serveLockPath(dir);
  const payload = JSON.stringify({ pid: process.pid, startedAt: Date.now() });
  try {
    fs.writeFileSync(lockPath, payload, { flag: 'wx', mode: 0o600 });
    return;
  } catch (err: any) {
    if (err?.code !== 'EEXIST') throw err;
  }
  let stale = false;
  try {
    const existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const pid = Number(existing?.pid);
    const startedAt = Number(existing?.startedAt ?? 0);
    if (!Number.isInteger(pid) || pid <= 0 || (!isPidAlive(pid) && Date.now() - startedAt > STALE_LOCK_MS)) {
      stale = true;
    }
  } catch {
    stale = true;
  }
  if (!stale) throw new Error('Another devx serve startup is in progress.');
  fs.rmSync(lockPath, { force: true });
  fs.writeFileSync(lockPath, payload, { flag: 'wx', mode: 0o600 });
}

export function releaseServeLock(dir = defaultDevxDir()): void {
  try {
    const lockPath = serveLockPath(dir);
    const raw = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (raw?.pid === process.pid) fs.rmSync(lockPath, { force: true });
  } catch {}
}

/** Discovers and actively probes a running `devx serve` via `/healthz`, cleaning stale `serve.json` if dead. */
export async function probeServe(dir = defaultDevxDir(), timeoutMs = 500): Promise<ServeInfo | null> {
  const info = readServeInfo(dir);
  if (!info) return null;
  if (!isPidAlive(info.pid)) {
    removeServeInfo(dir, info.pid);
    return null;
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (res: ServeInfo | null) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    let req: http.ClientRequest;
    try {
      req = http.get(
        `${info.httpUrl}/healthz`,
        { headers: { Authorization: `Bearer ${info.token}` }, timeout: timeoutMs },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => { body += chunk; });
          res.on('end', () => {
            if (res.statusCode !== 200) return done(null);
            try {
              const json = JSON.parse(body);
              if (json?.ok === true && json?.pid === info.pid && json?.hostId === info.hostId) {
                return done(info);
              }
            } catch {}
            done(null);
          });
        },
      );
    } catch {
      return done(null);
    }
    req.on('timeout', () => {
      req.destroy();
      if (!isPidAlive(info.pid)) removeServeInfo(dir, info.pid);
      done(null);
    });
    req.on('error', () => {
      if (!isPidAlive(info.pid)) removeServeInfo(dir, info.pid);
      done(null);
    });
  });
}
