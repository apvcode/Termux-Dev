import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Identity, newIdentity } from './crypto.js';
import { DeviceRecord } from './secure.js';

/** Where the remote host keeps its keys, the paired phones and its settings. */
export function remoteDir(): string {
  return process.env.DEVX_REMOTE_DIR || path.join(os.homedir(), '.devx', 'remote');
}

/**
 * The named pipe of the control socket on Windows (a unix socket in the folder elsewhere). One per user; a host that keeps its
 * files in a folder of its own (DEVX_REMOTE_DIR: tests, a second copy) gets a pipe of its own too, so two of them never meet.
 */
export function controlPipe(dir = remoteDir()): string {
  const resolvedDir = path.resolve(dir);
  const defaultDir = path.resolve(path.join(os.homedir(), '.devx', 'remote'));
  const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const isCustom = Boolean(process.env.DEVX_REMOTE_DIR) || norm(resolvedDir) !== norm(defaultDir);
  const custom = isCustom ? `-${crypto.createHash('sha1').update(norm(resolvedDir)).digest('hex').slice(0, 8)}` : '';
  return `\\\\.\\pipe\\devx-remote-${os.userInfo().username}${custom}`;
}

export interface RemoteSettings {
  /** What the phone shows as the name of this computer. */
  name: string;
  /** Port of the direct (local network) listener. */
  port: number;
  /** Also listen on the public relay (works from anywhere, e.g. mobile internet). */
  relay: boolean;
  /** Relay brokers by id (see relay.ts); the phone tries them all. */
  brokers: number[];
  /** Folders the phone may start sessions in without being asked more (empty: any folder). */
  startIn?: string;
  /** Allow the PC agent to send messages/notifications to paired phones (requires phone-side opt-in too). */
  allowPhoneMessages?: boolean;
  /** Allow the PC agent to place voice calls to paired phones (requires phone-side opt-in too). */
  allowPhoneCalls?: boolean;
  /** Optional default paired phone DID when multiple phones are connected. */
  defaultPhoneDid?: string;
  /** Minimum cooldown in seconds between consecutive agent phone calls. */
  phoneCooldownSec?: number;
  /** Maximum duration in seconds for a single agent voice call. */
  maxCallDurationSec?: number;
}

export const DEFAULT_SETTINGS = (): RemoteSettings => ({
  name: os.hostname() || 'computer',
  port: 47821,
  relay: true,
  brokers: [0, 1],
  allowPhoneMessages: false,
  allowPhoneCalls: false,
  defaultPhoneDid: '',
  phoneCooldownSec: 30,
  maxCallDurationSec: 60,
});

import { writeFileAtomicSync } from '../core/atomic-file.js';

function writePrivate(file: string, data: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileAtomicSync(file, data);
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export class RemoteStore {
  readonly dir: string;
  private devicesCache: Map<string, DeviceRecord>;
  private devicesMtimeMs = 0;
  private devicesSize = 0;
  identity: Identity;
  settings: RemoteSettings;

  constructor(dir = remoteDir()) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dir, 0o700); } catch {}
    const raw = readJson<{ priv?: string; pub?: string }>(path.join(dir, 'identity.json'), {});
    if (raw.priv && raw.pub) {
      this.identity = { priv: Buffer.from(raw.priv, 'base64'), pub: Buffer.from(raw.pub, 'base64') };
    } else {
      this.identity = newIdentity();
      writePrivate(path.join(dir, 'identity.json'), JSON.stringify({ priv: this.identity.priv.toString('base64'), pub: this.identity.pub.toString('base64') }));
    }
    this.devicesCache = new Map();
    this.reload();
    this.settings = { ...DEFAULT_SETTINGS(), ...readJson<Partial<RemoteSettings>>(path.join(dir, 'settings.json'), {}) };
  }

  private devicesFile(): string {
    return path.join(this.dir, 'devices.json');
  }

  private syncDevicesFromDisk(): void {
    try {
      const st = fs.statSync(this.devicesFile());
      if (st.mtimeMs !== this.devicesMtimeMs || st.size !== this.devicesSize) {
        this.reload();
      }
    } catch {}
  }

  devices = {
    get: (did: string): DeviceRecord | undefined => {
      this.syncDevicesFromDisk();
      return this.devicesCache.get(did);
    },
  };

  listDevices(): DeviceRecord[] {
    this.syncDevicesFromDisk();
    return [...this.devicesCache.values()].sort((a, b) => b.lastSeen - a.lastSeen);
  }

  /** Re-reads the files: another process (`devx remote revoke`) may have changed them. */
  reload(): void {
    const file = this.devicesFile();
    try {
      const st = fs.statSync(file);
      this.devicesMtimeMs = st.mtimeMs;
      this.devicesSize = st.size;
    } catch {
      this.devicesMtimeMs = 0;
      this.devicesSize = 0;
    }
    this.devicesCache = new Map(readJson<DeviceRecord[]>(file, []).map((d) => [d.did, d]));
  }

  addDevice(d: DeviceRecord): void {
    this.devicesCache.set(d.did, d);
    this.saveDevices();
  }

  touch(did: string, force = false): boolean {
    this.syncDevicesFromDisk();
    const d = this.devicesCache.get(did);
    if (!d) return false;
    // Written at most once a minute unless forced: a phone that connects every few seconds must not wear the disk.
    if (!force && Date.now() - d.lastSeen < 60_000) return false;
    d.lastSeen = Date.now();
    this.saveDevices();
    return true;
  }

  removeDevice(didOrName: string): DeviceRecord | undefined {
    this.syncDevicesFromDisk();
    const d = this.devicesCache.get(didOrName) ?? this.listDevices().find((x) => x.name.toLowerCase() === didOrName.toLowerCase() || x.did.startsWith(didOrName));
    if (!d) return undefined;
    this.devicesCache.delete(d.did);
    this.saveDevices();
    return d;
  }

  saveSettings(): void {
    writePrivate(path.join(this.dir, 'settings.json'), JSON.stringify(this.settings, null, 2));
  }

  /** Removes all paired devices, remote settings, marks, and pending upload staging files. */
  clearAll(): number {
    const count = this.devicesCache.size;
    this.devicesCache.clear();
    this.settings = DEFAULT_SETTINGS();
    for (const rel of ['devices.json', 'settings.json', 'marks.json', 'uploads']) {
      try {
        fs.rmSync(path.join(this.dir, rel), { recursive: true, force: true });
      } catch {}
    }
    return count;
  }

  private saveDevices(): void {
    const file = this.devicesFile();
    writePrivate(file, JSON.stringify([...this.devicesCache.values()], null, 2));
    try {
      const st = fs.statSync(file);
      this.devicesMtimeMs = st.mtimeMs;
      this.devicesSize = st.size;
    } catch {}
  }
}
