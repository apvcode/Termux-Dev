import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { renameSyncRetry } from '../core/atomic-file.js';
import { ALL_PROVIDERS } from '../cli/providers.js';
import { customProviders, listCustomProviders } from '../core/custom-providers.js';
import { resolveFormat } from '../core/formats.js';
import { writeSecureFile } from '../core/secure-file.js';
import { CONFIG_PATH } from '../remote/config.js';
import type { ChatStore, MessageRecord } from '../serve/chat-store.js';
import type { NotebookStore } from '../serve/notebook-store.js';
import type { PersonalStore } from '../serve/personal-store.js';
import {
  SyncBackend,
  SyncBackendConfig,
  createSyncBackend,
} from './backend.js';
import {
  PassphraseWrap,
  VaultKeys,
  computeSas,
  deriveVaultKeys,
  generateSrk,
  opaqueBlobId,
  opaqueId,
  openFile,
  sealFile,
  unwrapSrkWithPassphrase,
  wrapSrkWithPassphrase,
} from './crypto.js';
import {
  HlcClock,
  RecordType,
  SyncEnvelope,
  compareHlc,
  formatHlc,
  mergeEnvelope,
  normalizeDeviceId,
} from './hlc.js';

export interface SyncCategories {
  providers: boolean;
  chats: boolean;
  projects: boolean;
  notebooks: boolean;
  library: boolean;
  persona: boolean;
  memoryNotes: boolean;
  memorySummary: boolean;
  settings: boolean;
}

export const DEFAULT_SYNC_CATEGORIES: SyncCategories = {
  providers: true,
  chats: true,
  projects: true,
  notebooks: true,
  library: true,
  persona: true,
  memoryNotes: true,
  memorySummary: true,
  settings: true,
};

export function normalizeSyncCategories(raw?: Partial<SyncCategories> | null): SyncCategories {
  return {
    providers: raw?.providers !== false,
    chats: raw?.chats !== false,
    projects: raw?.projects !== false,
    notebooks: raw?.notebooks !== false,
    library: raw?.library !== false,
    persona: raw?.persona !== false,
    memoryNotes: raw?.memoryNotes !== false,
    memorySummary: raw?.memorySummary !== false,
    settings: raw?.settings !== false,
  };
}

export function isRecordAllowed(
  type: RecordType,
  id: string,
  cats: SyncCategories,
  payload?: Record<string, any> | null,
): boolean {
  switch (type) {
    case 'Provider':
      return cats.providers;
    case 'Chat':
    case 'Message':
    case 'CardState':
      return cats.chats;
    case 'Project':
      return cats.projects;
    case 'Source':
      if (payload?.spaceKind === 'project') return cats.projects;
      return cats.notebooks;
    case 'Notebook':
    case 'Flashcard':
    case 'ConceptMap':
      return cats.notebooks;
    case 'LibraryFile':
      return cats.library;
    case 'Persona':
    case 'Skill':
      return cats.persona;
    case 'MemoryNote':
      return id === 'summary' ? cats.memorySummary : cats.memoryNotes;
    case 'Settings':
      return cats.settings;
    default:
      return true;
  }
}

export type SyncDirection = 'both' | 'pull' | 'push';

export function normalizeSyncDirection(raw: any): SyncDirection {
  return raw === 'pull' || raw === 'push' ? raw : 'both';
}

export interface SyncConfigFile {
  enabled: boolean;
  deviceId: string;
  deviceName: string;
  backend: SyncBackendConfig | null;
  srkBase64: string;
  epoch: number;
  vaultId: string;
  autoIntervalMs: number;
  direction?: SyncDirection;
  liveSync?: boolean;
  categories?: Partial<SyncCategories>;
  lastSyncAt: number | null;
  lastError: string | null;
}

export interface SyncStats {
  pulled: number;
  pushed: number;
  merged: number;
  blobsUp: number;
  blobsDown: number;
  at: number;
}

interface SyncStateFile {
  hlc: { pt: number; lc: number };
  localSeq: number;
  cursors: Record<string, number>;
  uploadedBlobs: string[];
  envelopes: Record<string, SyncEnvelope>;
  pendingPushKeys?: string[];
}

interface VaultManifest {
  formatVersion: 1;
  vaultId: string;
  epoch: number;
  createdAt: number;
  recoveryWrap?: PassphraseWrap | null;
}

interface IndexEntry {
  type: RecordType;
  id: string;
  opaqueId: string;
  hlc: string;
  deleted: boolean;
}

interface IndexHead {
  deviceId: string;
  lastSeq: number;
  updatedAt: number;
  hlc: string;
}

interface IndexSegment {
  deviceId: string;
  seq: number;
  entries: IndexEntry[];
}

export interface SyncEngineOptions {
  devxDir: string;
  configPath?: string;
  chatStore: ChatStore;
  notebookStore: NotebookStore;
  personalStore: PersonalStore;
  broadcast: (ev: any) => void;
  log?: (line: string) => void;
}

const DEFAULT_AUTO_INTERVAL_MS = 30_000;

function writeAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  renameSyncRetry(tmp, file);
}

function readJsonSafe<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function padSeq(seq: number): string {
  return String(seq).padStart(6, '0');
}

function recordRelPath(type: RecordType, opId: string): string {
  return `records/${type}/${opId.slice(0, 2)}/${opId}.enc`;
}

export const MAX_SYNC_BLOB_BYTES = 2 * 1024 * 1024 * 1024;
export const SYNC_BLOB_CHUNK_SIZE = 16 * 1024 * 1024;

function blobRelPath(opBlobId: string): string {
  return `blobs/${opBlobId.slice(0, 2)}/${opBlobId}.0.enc`;
}

function blobManifestRelPath(opBlobId: string): string {
  return `blobs/${opBlobId.slice(0, 2)}/${opBlobId}.manifest.enc`;
}

function blobPartRelPath(opBlobId: string, partIndex: number): string {
  return `blobs/${opBlobId.slice(0, 2)}/${opBlobId}.p${partIndex}.enc`;
}

function valuesStructurallyEqual(a: any, b: any): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!valuesStructurallyEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
  const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || b[k] === undefined) return false;
    if (!valuesStructurallyEqual(a[k], b[k])) return false;
  }
  return true;
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as NodeJS.ErrnoException).code;
  if (code === 'ENOENT') return true;
  const msg = String((err as Error).message || '');
  return /\bnot found\b/i.test(msg);
}

function recordApplyOrder(type: RecordType): number {
  switch (type) {
    case 'Chat':
      return 1;
    case 'Message':
    case 'Source':
    case 'Flashcard':
    case 'ConceptMap':
      return 2;
    default:
      return 0;
  }
}

function normalizeProviderBaseUrl(url: string): string {
  return String(url || '')
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '')
    .replace(/\/v1$/, '');
}

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const cur = idx++;
      if (cur >= items.length) break;
      await fn(items[cur]);
    }
  });
  await Promise.all(workers);
}

export interface SyncProgress {
  phase: 'counting' | 'pulling' | 'pushing' | 'applying' | 'done';
  label: string;
  pullTotal: number;
  pullDone: number;
  pushTotal: number;
  pushDone: number;
  merged: number;
  bytesTransferred?: number;
  bytesPerSec?: number;
  blobsUp?: number;
  blobsDown?: number;
  startedAt?: number;
  etaSec?: number | null;
  detail?: string;
}

export class SyncEngine {
  readonly configFile: string;
  readonly stateFile: string;
  private globalConfigPath: string;
  private chatStore: ChatStore;
  private notebookStore: NotebookStore;
  private personalStore: PersonalStore;
  private broadcast: (ev: any) => void;
  private log: (line: string) => void;

  private syncing = false;
  private cancelRequested = false;
  private syncPromise: Promise<SyncStats> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private lastStats: SyncStats | null = null;
  private currentProgress: SyncProgress | null = null;
  private activeDeletes = new Set<string>();

  private isInternalPeerVault(cfg: SyncConfigFile | null): boolean {
    if (!cfg?.backend || cfg.backend.type !== 'folder') return false;
    try {
      const target = path.resolve(cfg.backend.path);
      const internal = path.resolve(path.dirname(this.configFile), 'sync-vault');
      return target === internal;
    } catch {
      return false;
    }
  }

  cancelSync(): void {
    this.cancelRequested = true;
    this.syncing = false;
    this.syncPromise = null;
    this.currentProgress = null;
    this.stopTimer();
    try {
      this.broadcast({
        e: 'sync.progress',
        progress: {
          phase: 'done',
          label: 'Отменено',
          pullTotal: 0,
          pullDone: 0,
          pushTotal: 0,
          pushDone: 0,
          merged: 0,
        },
      });
      this.broadcast({ e: 'sync.status', status: this.status() });
    } catch {}
  }

  resetLocalSyncState(): void {
    this.cancelRequested = true;
    this.syncing = false;
    this.syncPromise = null;
    this.currentProgress = null;
    this.lastStats = null;
    this.stopTimer();
    try {
      fs.unlinkSync(this.stateFile);
    } catch {}
    const cfg = this.readConfig();
    if (cfg && cfg.enabled) {
      this.writeConfig({ ...cfg, enabled: false, lastSyncAt: null, lastError: null });
    }
    try {
      this.broadcast({ e: 'sync.status', status: this.status() });
    } catch {}
  }

  /** Removes sync configuration, local sync state, and internal peer vault directory completely. */
  wipeAllSyncData(): void {
    this.cancelRequested = true;
    this.syncing = false;
    this.syncPromise = null;
    this.currentProgress = null;
    this.lastStats = null;
    this.stopTimer();
    for (const target of [
      this.stateFile,
      this.configFile,
      path.join(path.dirname(this.configFile), 'sync-vault'),
    ]) {
      try {
        fs.rmSync(target, { recursive: true, force: true });
      } catch {}
    }
    try {
      this.broadcast({ e: 'sync.status', status: this.status() });
    } catch {}
  }

  constructor(opts: SyncEngineOptions) {
    this.configFile = path.join(opts.devxDir, 'sync-config.json');
    this.stateFile = path.join(opts.devxDir, 'sync-state.json');
    this.globalConfigPath = opts.configPath || CONFIG_PATH();
    this.chatStore = opts.chatStore;
    this.notebookStore = opts.notebookStore;
    this.personalStore = opts.personalStore;
    this.broadcast = opts.broadcast;
    this.log = opts.log ?? (() => {});

    const cfg = this.readConfig();
    if (cfg?.enabled && cfg.backend && cfg.srkBase64 && !this.isInternalPeerVault(cfg)) {
      this.startTimer(cfg.autoIntervalMs);
    }
  }

  private readConfig(): SyncConfigFile | null {
    const raw = readJsonSafe<SyncConfigFile | null>(this.configFile, null);
    if (!raw || typeof raw.deviceId !== 'string') return null;
    return raw;
  }

  private writeConfig(cfg: SyncConfigFile): void {
    writeAtomic(this.configFile, JSON.stringify(cfg, null, 2));
  }

  private readState(): SyncStateFile {
    const raw = readJsonSafe<Partial<SyncStateFile> | null>(this.stateFile, null);
    return {
      hlc: raw?.hlc && typeof raw.hlc.pt === 'number' ? raw.hlc : { pt: 0, lc: 0 },
      localSeq: Number(raw?.localSeq) || 0,
      cursors: raw?.cursors && typeof raw.cursors === 'object' ? raw.cursors : {},
      uploadedBlobs: Array.isArray(raw?.uploadedBlobs) ? raw!.uploadedBlobs : [],
      envelopes: raw?.envelopes && typeof raw.envelopes === 'object' ? raw.envelopes : {},
      pendingPushKeys: Array.isArray(raw?.pendingPushKeys) ? raw.pendingPushKeys.map(String) : [],
    };
  }

  private writeState(st: SyncStateFile): void {
    writeAtomic(this.stateFile, JSON.stringify(st, null, 2));
  }

  /** Persists immediate sync tombstones when entities are deleted so older remote state cannot resurrect them. */
  recordLocalDeletions(entries: Array<{ type: RecordType; id: string }>): void {
    if (!Array.isArray(entries) || entries.length === 0) return;
    const cfg = this.readConfig();
    if (!cfg?.deviceId) return;
    const keysSet = new Set(
      entries
        .filter((e) => e && e.type && typeof e.id === 'string' && e.id.length > 0)
        .map((e) => `${e.type}:${e.id}`),
    );
    if (keysSet.size === 0 && this.activeDeletes.size === 0) return;

    if (this.syncing) {
      for (const k of keysSet) this.activeDeletes.add(k);
      return;
    }

    for (const k of this.activeDeletes) keysSet.add(k);
    this.activeDeletes.clear();

    const state = this.readState();
    const clock = new HlcClock(cfg.deviceId, state.hlc);
    const cats = normalizeSyncCategories(cfg.categories);
    const added = this.applyDeletionKeysToState(state, clock, cfg.deviceId, cats, keysSet);
    if (added.size === 0) return;
    state.pendingPushKeys = Array.from(new Set([...(state.pendingPushKeys || []), ...added]));
    const st = clock.exportState();
    state.hlc = { pt: st.pt, lc: st.lc };
    this.writeState(state);
  }

  private applyDeletionKeysToState(
    state: SyncStateFile,
    clock: HlcClock,
    deviceId: string,
    cats: SyncCategories,
    keys: Iterable<string>,
  ): Set<string> {
    const added = new Set<string>();
    const deletedChatIds = new Set<string>();
    const deletedNotebookIds = new Set<string>();
    const now = Date.now();

    for (const key of keys) {
      const sep = key.indexOf(':');
      if (sep <= 0) continue;
      const type = key.slice(0, sep) as RecordType;
      const id = key.slice(sep + 1);
      if (!isRecordAllowed(type, id, cats, state.envelopes[key]?.payload)) continue;
      const hlc = clock.tick(now);
      state.envelopes[key] = {
        id,
        type,
        hlc,
        deviceId,
        deleted: true,
        deletedAt: now,
        schemaVersion: 1,
        payload: null,
      };
      added.add(key);
      if (type === 'Chat') deletedChatIds.add(id);
      else if (type === 'Notebook') deletedNotebookIds.add(id);
    }

    if (deletedChatIds.size > 0 || deletedNotebookIds.size > 0) {
      for (const [ek, env] of Object.entries(state.envelopes)) {
        if (env.deleted) continue;
        if (!isRecordAllowed(env.type, env.id, cats, env.payload)) continue;
        const isDeletedMsg =
          env.type === 'Message' && deletedChatIds.has(String(env.payload?.chatId ?? ''));
        const isDeletedNbChild =
          (env.type === 'Source' || env.type === 'Flashcard' || env.type === 'ConceptMap') &&
          deletedNotebookIds.has(
            String(
              env.type === 'ConceptMap'
                ? env.id
                : env.payload?.notebookId ?? env.payload?.spaceId ?? '',
            ),
          );
        if (!isDeletedMsg && !isDeletedNbChild) continue;
        const hlc = clock.tick(now);
        state.envelopes[ek] = {
          id: env.id,
          type: env.type,
          hlc,
          deviceId,
          deleted: true,
          deletedAt: now,
          schemaVersion: 1,
          payload: null,
        };
        added.add(ek);
      }
    }

    return added;
  }

  private deleteFromLocalStoreByKey(key: string): void {
    const sep = key.indexOf(':');
    if (sep <= 0) return;
    const type = key.slice(0, sep) as RecordType;
    const id = key.slice(sep + 1);
    try {
      switch (type) {
        case 'Project':
          this.chatStore.deleteProject(id);
          break;
        case 'Chat':
          this.chatStore.deleteChat(id);
          break;
        case 'Notebook':
          this.notebookStore.deleteNotebook(id);
          break;
        default:
          break;
      }
    } catch {}
  }

  private shouldSkipOrphanChild(env: SyncEnvelope, state: SyncStateFile, deviceId: string): boolean {
    if (env.deleted || !env.payload) return false;
    if (env.type === 'Message') {
      const chatId = String(env.payload.chatId ?? '');
      if (!chatId) return false;
      if (state.envelopes[`Chat:${chatId}`]?.deleted) return true;
      if (!this.chatStore.getChatData(chatId)) {
        const trashed = this.personalStore.listTrash().find((t) => t.kind === 'chat' && t.id === chatId);
        if (trashed && compareHlc(env.hlc, formatHlc(trashed.deletedAt, 0, deviceId)) <= 0) {
          return true;
        }
      }
    } else if (env.type === 'Source' || env.type === 'Flashcard' || env.type === 'ConceptMap') {
      const nbId = String(
        env.type === 'ConceptMap'
          ? env.id
          : env.payload.notebookId ?? env.payload.spaceId ?? '',
      );
      if (nbId && state.envelopes[`Notebook:${nbId}`]?.deleted) return true;
    }
    return false;
  }

  private startTimer(intervalMs: number): void {
    this.stopTimer();
    const ms = Math.max(5_000, Number(intervalMs) || DEFAULT_AUTO_INTERVAL_MS);
    this.timer = setInterval(() => {
      if (!this.syncing) {
        void this.syncNow().catch(() => {});
      }
    }, ms);
    this.timer.unref();
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  stop(): void {
    this.stopTimer();
  }

  status() {
    const cfg = this.readConfig();
    let backendSummary: any = null;
    if (cfg?.backend?.type === 'folder') {
      backendSummary = { type: 'folder', path: cfg.backend.path };
    } else if (cfg?.backend?.type === 'webdav') {
      backendSummary = {
        type: 'webdav',
        url: cfg.backend.url,
        user: cfg.backend.user || '',
        hasPassword: Boolean(cfg.backend.password),
      };
    }
    return {
      configured: Boolean(cfg?.backend && cfg?.srkBase64),
      enabled: Boolean(cfg?.enabled),
      deviceId: cfg?.deviceId || null,
      deviceName: cfg?.deviceName || os.hostname(),
      vaultId: cfg?.vaultId || null,
      epoch: cfg?.epoch || 1,
      autoIntervalMs: cfg?.autoIntervalMs || DEFAULT_AUTO_INTERVAL_MS,
      direction: normalizeSyncDirection(cfg?.direction),
      liveSync: Boolean(cfg?.liveSync),
      categories: normalizeSyncCategories(cfg?.categories),
      backend: backendSummary,
      syncing: this.syncing,
      progress: this.currentProgress,
      lastSyncAt: cfg?.lastSyncAt || null,
      lastError: cfg?.lastError || null,
      lastStats: this.lastStats,
    };
  }

  getDirection(): SyncDirection {
    return normalizeSyncDirection(this.readConfig()?.direction);
  }

  setDirection(rawDir: any) {
    const dir = normalizeSyncDirection(rawDir);
    const existing = this.readConfig();
    if (existing) {
      this.writeConfig({ ...existing, direction: dir });
    } else {
      this.writeConfig({
        enabled: false,
        deviceId: normalizeDeviceId(crypto.randomBytes(16).toString('hex')),
        deviceName: os.hostname().slice(0, 60),
        backend: null,
        srkBase64: '',
        epoch: 1,
        vaultId: '',
        autoIntervalMs: DEFAULT_AUTO_INTERVAL_MS,
        direction: dir,
        categories: DEFAULT_SYNC_CATEGORIES,
        lastSyncAt: null,
        lastError: null,
      });
    }
    const st = this.status();
    this.broadcast({ e: 'sync.status', status: st });
    return st;
  }

  setLiveSync(enabled: boolean) {
    const existing = this.readConfig();
    if (!existing) return this.status();
    this.writeConfig({ ...existing, liveSync: Boolean(enabled) });
    const st = this.status();
    this.broadcast({ e: 'sync.status', status: st });
    return st;
  }

  setCategories(patch: Partial<SyncCategories>) {
    const existing = this.readConfig();
    const prevCats = normalizeSyncCategories(existing?.categories);
    const mergedCats = normalizeSyncCategories({ ...(existing?.categories || {}), ...patch });
    const reenabled = (Object.keys(DEFAULT_SYNC_CATEGORIES) as Array<keyof SyncCategories>).some(
      (k) => !prevCats[k] && mergedCats[k],
    );
    if (existing) {
      this.writeConfig({ ...existing, categories: mergedCats });
    } else {
      this.writeConfig({
        enabled: false,
        deviceId: normalizeDeviceId(crypto.randomBytes(16).toString('hex')),
        deviceName: os.hostname().slice(0, 60),
        backend: null,
        srkBase64: '',
        epoch: 1,
        vaultId: '',
        autoIntervalMs: DEFAULT_AUTO_INTERVAL_MS,
        direction: 'both',
        categories: mergedCats,
        lastSyncAt: null,
        lastError: null,
      });
    }
    if (reenabled) {
      const state = this.readState();
      if (Object.keys(state.cursors).length > 0) {
        state.cursors = {};
        this.writeState(state);
      }
    }
    const st = this.status();
    this.broadcast({ e: 'sync.status', status: st });
    return st;
  }

  async testConnection(backendCfg?: SyncBackendConfig): Promise<{ ok: boolean; detail?: string }> {
    const cfg = this.readConfig();
    const targetBackend = backendCfg ?? cfg?.backend;
    if (!targetBackend) return { ok: false, detail: 'Хранилище синхронизации не настроено' };
    const devId = cfg?.deviceId || normalizeDeviceId(crypto.randomBytes(16).toString('hex'));
    const backend = createSyncBackend(targetBackend, devId);
    return backend.test();
  }

  /** Ensures a local encrypted vault exists when acting as a direct-sync peer for a phone. */
  async ensurePeerVault(defaultVaultDir: string): Promise<{
    backend: SyncBackend;
    vaultId: string;
    epoch: number;
    srk: string;
    deviceName: string;
  }> {
    let cfg = this.readConfig();
    if (!cfg?.backend || !cfg?.srkBase64) {
      fs.mkdirSync(defaultVaultDir, { recursive: true });
      await this.configure({
        backend: { type: 'folder', path: defaultVaultDir },
        enabled: true,
      });
      cfg = this.readConfig();
    }
    if (!cfg?.backend || !cfg?.srkBase64 || !cfg?.deviceId || !cfg?.vaultId) {
      throw new Error('Failed to initialize peer sync vault');
    }
    return {
      backend: createSyncBackend(cfg.backend, cfg.deviceId),
      vaultId: cfg.vaultId,
      epoch: cfg.epoch || 1,
      srk: cfg.srkBase64,
      deviceName: cfg.deviceName || os.hostname(),
    };
  }

  async configure(opts: {
    backend: SyncBackendConfig;
    deviceName?: string;
    srkBase64?: string;
    passphrase?: string;
    autoIntervalMs?: number;
    enabled?: boolean;
  }) {
    const existing = this.readConfig();
    const deviceId =
      existing?.deviceId || normalizeDeviceId(crypto.randomBytes(16).toString('hex'));
    const deviceName = (opts.deviceName || existing?.deviceName || os.hostname()).slice(0, 60);

    // Preserve existing WebDAV password if left blank on re-save
    let backendCfg: SyncBackendConfig = opts.backend;
    if (
      backendCfg.type === 'webdav' &&
      !backendCfg.password &&
      existing?.backend?.type === 'webdav' &&
      existing.backend.url === backendCfg.url
    ) {
      backendCfg = { ...backendCfg, password: existing.backend.password };
    }

    const backend = createSyncBackend(backendCfg, deviceId);
    const probe = await backend.test();
    if (!probe.ok) {
      throw new Error(probe.detail || 'Не удалось подключиться к хранилищу');
    }

    const existingVaultBuf = await backend.get('vault.json');
    let srk: Buffer;
    let epoch = 1;

    if (opts.srkBase64) {
      srk = Buffer.from(opts.srkBase64, 'base64');
      if (srk.length !== 32) throw new Error('Invalid SRK length');
      if (existingVaultBuf) {
        const parsedVault = JSON.parse(existingVaultBuf.toString('utf8')) as VaultManifest;
        epoch = Number(parsedVault.epoch) || 1;
      }
    } else if (existingVaultBuf) {
      const parsedVault = JSON.parse(existingVaultBuf.toString('utf8')) as VaultManifest;
      epoch = Number(parsedVault.epoch) || 1;
      if (existing?.srkBase64 && existing.vaultId === parsedVault.vaultId) {
        srk = Buffer.from(existing.srkBase64, 'base64');
      } else if (opts.passphrase && parsedVault.recoveryWrap) {
        srk = unwrapSrkWithPassphrase(parsedVault.recoveryWrap, opts.passphrase);
      } else {
        throw new Error(
          'В этой папке/WebDAV уже есть vault. Подключитесь через код спаривания или введите пароль восстановления.',
        );
      }
    } else {
      srk = existing?.srkBase64 ? Buffer.from(existing.srkBase64, 'base64') : generateSrk();
    }

    const keys = deriveVaultKeys(srk, epoch);

    if (!existingVaultBuf) {
      const manifest: VaultManifest = {
        formatVersion: 1,
        vaultId: keys.vaultId,
        epoch,
        createdAt: Date.now(),
        recoveryWrap: opts.passphrase ? wrapSrkWithPassphrase(srk, opts.passphrase) : null,
      };
      await backend.put('vault.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    } else if (opts.passphrase) {
      const parsedVault = JSON.parse(existingVaultBuf.toString('utf8')) as VaultManifest;
      if (!parsedVault.recoveryWrap) {
        parsedVault.recoveryWrap = wrapSrkWithPassphrase(srk, opts.passphrase);
        await backend.put('vault.json', Buffer.from(JSON.stringify(parsedVault, null, 2), 'utf8'));
      }
    }

    await this.writeDeviceProfile(backend, keys, deviceId, deviceName);

    const cfg: SyncConfigFile = {
      enabled: opts.enabled !== false,
      deviceId,
      deviceName,
      backend: backendCfg,
      srkBase64: srk.toString('base64'),
      epoch,
      vaultId: keys.vaultId,
      autoIntervalMs: Math.max(5_000, Number(opts.autoIntervalMs) || DEFAULT_AUTO_INTERVAL_MS),
      direction: existing?.direction,
      liveSync: existing?.liveSync,
      categories: existing?.categories,
      lastSyncAt: existing?.lastSyncAt || null,
      lastError: null,
    };
    this.writeConfig(cfg);
    if (cfg.enabled && !this.isInternalPeerVault(cfg)) this.startTimer(cfg.autoIntervalMs);
    else this.stopTimer();

    const st = this.status();
    this.broadcast({ e: 'sync.status', status: st });
    return st;
  }

  private async writeDeviceProfile(
    backend: SyncBackend,
    keys: VaultKeys,
    deviceId: string,
    deviceName: string,
  ): Promise<void> {
    const rel = `devices/${deviceId}.enc`;
    const sealed = sealFile({
      key: keys.kData,
      epoch: keys.epoch,
      domainTag: 'device',
      targetPath: rel,
      plaintext: Buffer.from(
        JSON.stringify({
          deviceId,
          deviceName,
          platform: process.platform,
          epoch: keys.epoch,
          status: 'active',
          updatedAt: Date.now(),
        }),
        'utf8',
      ),
    });
    await backend.put(rel, sealed);
  }

  exportPairing(opts: { includeCredentials?: boolean } = {}): {
    code: string;
    sas: string;
    vaultId: string;
    deviceName: string;
  } {
    const cfg = this.readConfig();
    if (!cfg || !cfg.srkBase64 || !cfg.backend) {
      throw new Error('Сначала настройте синхронизацию на этом устройстве');
    }
    const srk = Buffer.from(cfg.srkBase64, 'base64');
    const sas = computeSas(cfg.vaultId, srk);
    const backendPayload: any =
      cfg.backend.type === 'webdav'
        ? opts.includeCredentials
          ? cfg.backend
          : { type: 'webdav', url: cfg.backend.url, user: cfg.backend.user || '' }
        : { type: 'folder' };

    const payload = {
      v: 1,
      vaultId: cfg.vaultId,
      epoch: cfg.epoch,
      srk: cfg.srkBase64,
      deviceName: cfg.deviceName,
      backend: backendPayload,
    };
    const b64u = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    return {
      code: `devx-sync1:${b64u}`,
      sas,
      vaultId: cfg.vaultId,
      deviceName: cfg.deviceName,
    };
  }

  async importPairing(opts: {
    code: string;
    folderPath?: string;
    webdavPassword?: string;
    deviceName?: string;
  }) {
    const raw = String(opts.code || '').trim();
    if (!raw.startsWith('devx-sync1:')) {
      throw new Error('Неверный формат кода спаривания (ожидается devx-sync1:...)');
    }
    const parsed = JSON.parse(Buffer.from(raw.slice('devx-sync1:'.length), 'base64url').toString('utf8'));
    if (parsed?.v !== 1 || typeof parsed.srk !== 'string' || !parsed.backend) {
      throw new Error('Некорректные данные кода спаривания');
    }

    let backend: SyncBackendConfig;
    if (parsed.backend.type === 'folder') {
      const folderPath = (opts.folderPath || '').trim();
      if (!folderPath) throw new Error('Укажите путь к локальной папке для синхронизации');
      backend = { type: 'folder', path: folderPath };
    } else if (parsed.backend.type === 'webdav') {
      backend = {
        type: 'webdav',
        url: String(parsed.backend.url || ''),
        user: parsed.backend.user || undefined,
        password: opts.webdavPassword ?? parsed.backend.password ?? undefined,
      };
    } else {
      throw new Error('Неподдерживаемый тип хранилища в коде спаривания');
    }

    const st = await this.configure({
      backend,
      srkBase64: parsed.srk,
      deviceName: opts.deviceName,
      enabled: true,
    });
    const stats = await this.syncNow({ initialJoin: true });
    return { status: st, stats };
  }

  disable(clearConfig = false) {
    this.stopTimer();
    const cfg = this.readConfig();
    if (clearConfig) {
      try { fs.unlinkSync(this.configFile); } catch {}
      try { fs.unlinkSync(this.stateFile); } catch {}
    } else if (cfg) {
      this.writeConfig({ ...cfg, enabled: false });
    }
    const st = this.status();
    this.broadcast({ e: 'sync.status', status: st });
    return st;
  }

  async syncNow(opts: { initialJoin?: boolean } = {}): Promise<SyncStats> {
    if (this.syncPromise) return this.syncPromise;
    this.syncPromise = this.runSyncCycle(opts).finally(() => {
      this.syncing = false;
      this.syncPromise = null;
    });
    return this.syncPromise;
  }

  private collectLocalRecords(): Map<string, { type: RecordType; id: string; fields: Record<string, any> }> {
    const out = new Map<string, { type: RecordType; id: string; fields: Record<string, any> }>();

    for (const proj of this.chatStore.listProjects(true)) {
      const { deletedAt: _d, ...rest } = proj;
      out.set(`Project:${proj.id}`, { type: 'Project', id: proj.id, fields: rest });
      for (const src of this.notebookStore.listSources(proj.id)) {
        const { deletedAt: _sd, ...srcRest } = src;
        out.set(`Source:${src.id}`, { type: 'Source', id: src.id, fields: srcRest });
      }
    }

    for (const summary of this.chatStore.listChats({ archived: true })) {
      const full = this.chatStore.getChatData(summary.id);
      if (!full || full.chat.temporary) continue;
      const { deletedAt: _cd, ...chatRest } = full.chat;
      out.set(`Chat:${full.chat.id}`, { type: 'Chat', id: full.chat.id, fields: chatRest });

      const attMap = new Map(full.attachments.map((a) => [a.id, a]));
      for (const msg of full.messages) {
        if (msg.status === 'inflight') continue;
        const { deletedAt: _md, ...msgRest } = msg;
        const inlineAtts = (msg.attachmentIds || [])
          .map((aid) => attMap.get(aid))
          .filter((a): a is NonNullable<typeof a> => Boolean(a))
          .map((a) => ({
            id: a.id,
            kind: a.kind,
            name: a.name,
            mime: a.mime,
            size: a.size,
            blobHash: a.blobHash,
            ownerKind: a.ownerKind || 'message',
            ownerId: a.ownerId || msg.id,
          }));
        out.set(`Message:${msg.id}`, {
          type: 'Message',
          id: msg.id,
          fields: {
            ...msgRest,
            ...(inlineAtts.length > 0 ? { _attachments: inlineAtts } : {}),
          },
        });
      }
    }

    for (const nb of this.notebookStore.listNotebooks(true)) {
      const { deletedAt: _nd, sourceCount: _sc, cardCount: _cc, dueCount: _dc, ...nbRest } = nb;
      out.set(`Notebook:${nb.id}`, { type: 'Notebook', id: nb.id, fields: nbRest });

      for (const src of this.notebookStore.listSources(nb.id)) {
        const { deletedAt: _sd, ...srcRest } = src;
        out.set(`Source:${src.id}`, { type: 'Source', id: src.id, fields: srcRest });
      }
      for (const card of this.notebookStore.listCards(nb.id)) {
        const { deletedAt: _fd, ...cardRest } = card;
        out.set(`Flashcard:${card.id}`, { type: 'Flashcard', id: card.id, fields: cardRest });
      }
      const cm = this.notebookStore.getConceptMap(nb.id);
      if (cm.updatedAt > 0 || cm.concepts.length > 0 || cm.links.length > 0) {
        const { deletedAt: _cmd, ...cmRest } = cm;
        out.set(`ConceptMap:${nb.id}`, { type: 'ConceptMap', id: nb.id, fields: cmRest });
      }
    }

    for (const lf of this.personalStore.listStandaloneLibrary()) {
      const { deletedAt: _ld, ...lfRest } = lf;
      out.set(`LibraryFile:${lf.id}`, { type: 'LibraryFile', id: lf.id, fields: lfRest });
    }

    const libHidden = this.personalStore.getLibraryHidden();
    if (Object.keys(libHidden.ids).length > 0 || Object.keys(libHidden.blobs).length > 0) {
      out.set('LibraryFile:__hidden__', {
        type: 'LibraryFile',
        id: '__hidden__',
        fields: {
          id: '__hidden__',
          ids: libHidden.ids,
          blobs: libHidden.blobs,
        },
      });
    }

    for (const mem of this.personalStore.listMemory({ includeExpired: true })) {
      const { deletedAt: _mmd, ...memRest } = mem;
      out.set(`MemoryNote:${mem.id}`, { type: 'MemoryNote', id: mem.id, fields: memRest });
    }

    const memSummary = this.personalStore.getMemorySummary();
    if (memSummary.text && memSummary.text.trim()) {
      out.set('MemoryNote:summary', {
        type: 'MemoryNote',
        id: 'summary',
        fields: {
          id: 'summary',
          text: memSummary.text,
          at: memSummary.at,
          stale: memSummary.stale,
          manual: memSummary.manual,
          prev: memSummary.prev,
        },
      });
    }

    for (const skill of this.personalStore.listSkills()) {
      if (skill.builtin && skill.enabled) continue;
      const { deletedAt: _skd, ...skRest } = skill;
      out.set(`Skill:${skill.id}`, { type: 'Skill', id: skill.id, fields: skRest });
    }

    const persona = this.personalStore.getPersona();
    if (persona.updatedAt > 0) {
      out.set(`Persona:${persona.id}`, { type: 'Persona', id: persona.id, fields: persona });
    }

    const globalCfg = this.readGlobalCfg();
    if (Object.keys(globalCfg).length > 0) {
      const apiKeys: Record<string, string> = { ...(globalCfg.apiKeys || {}) };
      if (globalCfg.provider && globalCfg.apiKey && !apiKeys[globalCfg.provider]) {
        apiKeys[globalCfg.provider] = globalCfg.apiKey;
      }
      const baseUrls: Record<string, string> = { ...(globalCfg.baseUrls || {}) };
      if (globalCfg.provider && globalCfg.baseUrl && !baseUrls[globalCfg.provider]) {
        baseUrls[globalCfg.provider] = globalCfg.baseUrl;
      }
      const customMap = customProviders(globalCfg);
      const pids = new Set<string>([
        ...Object.keys(customMap),
        ...Object.keys(apiKeys),
        ...Object.keys(baseUrls),
        ...(typeof globalCfg.provider === 'string' && globalCfg.provider ? [globalCfg.provider] : []),
      ]);
      for (const pid of pids) {
        const listed = ALL_PROVIDERS.find((p) => p.value === pid);
        const custom = customMap[pid];
        const baseUrl = baseUrls[pid] || custom?.baseUrl || listed?.baseUrl || '';
        const key = typeof apiKeys[pid] === 'string' ? apiKeys[pid] : '';
        const format = resolveFormat({
          baseUrl: baseUrl || 'https://api.openai.com/v1',
          model: globalCfg.model || '',
          apiFormat: globalCfg.apiFormat,
        });
        out.set(`Provider:${pid}`, {
          type: 'Provider',
          id: pid,
          fields: {
            id: pid,
            name: custom?.name || listed?.label || pid,
            kind: format,
            baseUrl,
            custom: Boolean(custom),
            secretHash: key ? crypto.createHash('sha256').update(key, 'utf8').digest('hex') : null,
          },
        });
      }

      const ig = globalCfg.imageGen && typeof globalCfg.imageGen === 'object' ? globalCfg.imageGen : null;
      const hasConfiguredSettings = Boolean(
        globalCfg.provider ||
          globalCfg.model ||
          globalCfg.theme ||
          globalCfg.language ||
          ig?.enabled ||
          ig?.provider ||
          ig?.model,
      );
      if (hasConfiguredSettings) {
        out.set('Settings:global', {
          type: 'Settings',
          id: 'global',
          fields: {
            language: typeof globalCfg.language === 'string' ? globalCfg.language : 'en',
            theme: typeof globalCfg.theme === 'string' ? globalCfg.theme : 'black',
            provider: typeof globalCfg.provider === 'string' ? globalCfg.provider : '',
            model: typeof globalCfg.model === 'string' ? globalCfg.model : '',
            maxContextTokens: Number(globalCfg.maxContextTokens) || 0,
            maxIterations: Number(globalCfg.maxIterations) || 50,
            imageGenEnabled: Boolean(ig?.enabled),
            imageGenProvider: typeof ig?.provider === 'string' ? ig.provider : '',
            imageGenModel: typeof ig?.model === 'string' ? ig.model : '',
            imageGenUrl: typeof ig?.url === 'string' ? ig.url : '',
            imageGenLocalBackend: typeof ig?.localBackend === 'string' ? ig.localBackend : 'auto',
          },
        });
      }
    }

    const cardStates = readJsonSafe<Record<string, any>>(path.join(path.dirname(this.configFile), 'card-states.json'), {});
    for (const [cardKey, st] of Object.entries(cardStates)) {
      if (!st || typeof st !== 'object') continue;
      out.set(`CardState:${cardKey}`, {
        type: 'CardState',
        id: cardKey,
        fields: {
          v: st.v && typeof st.v === 'object' ? st.v : {},
          o: st.o && typeof st.o === 'object' ? st.o : {},
          c: Boolean(st.c),
          s: Boolean(st.s),
          t: Number(st.t) || 0,
        },
      });
    }

    return out;
  }

  private readGlobalCfg(): Record<string, any> {
    return readJsonSafe<Record<string, any>>(this.globalConfigPath, {});
  }

  private async patchGlobalCfg(mutator: (cfg: Record<string, any>) => void): Promise<void> {
    const cur = this.readGlobalCfg();
    mutator(cur);
    fs.mkdirSync(path.dirname(this.globalConfigPath), { recursive: true, mode: 0o700 });
    const tmp = `${this.globalConfigPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await writeSecureFile(tmp, JSON.stringify(cur, null, 2));
    renameSyncRetry(tmp, this.globalConfigPath);
  }

  private readApiKeyForProvider(pid: string): string {
    const cfg = this.readGlobalCfg();
    if (cfg.apiKeys && typeof cfg.apiKeys[pid] === 'string') return cfg.apiKeys[pid];
    if (cfg.provider === pid && typeof cfg.apiKey === 'string') return cfg.apiKey;
    return '';
  }

  private extractBlobHashesFromPayload(payload: Record<string, any> | null): string[] {
    if (!payload) return [];
    const hashes: string[] = [];
    if (typeof payload.blobHash === 'string' && /^[0-9a-f]{64}$/.test(payload.blobHash)) {
      hashes.push(payload.blobHash);
    }
    if (Array.isArray(payload._attachments)) {
      for (const att of payload._attachments) {
        if (typeof att?.blobHash === 'string' && /^[0-9a-f]{64}$/.test(att.blobHash)) {
          hashes.push(att.blobHash);
        }
      }
    }
    return hashes;
  }

  private isSpaceTombstoned(state: SyncStateFile, spaceId: string | null | undefined): boolean {
    if (!spaceId) return false;
    return Boolean(
      state.envelopes[`Project:${spaceId}`]?.deleted || state.envelopes[`Notebook:${spaceId}`]?.deleted,
    );
  }

  private async applyEnvelopeToStore(
    env: SyncEnvelope,
    secretPlaintext?: string | null,
    state?: SyncStateFile,
  ): Promise<boolean> {
    const cats = normalizeSyncCategories(this.readConfig()?.categories);
    if (!isRecordAllowed(env.type, env.id, cats, env.payload)) return true;

    if (env.deleted || !env.payload) {
      try {
        switch (env.type) {
          case 'Project':
            this.chatStore.deleteProject(env.id);
            break;
          case 'Chat':
            this.chatStore.deleteChat(env.id);
            break;
          case 'Message':
            if (env.payload?.chatId) {
              this.chatStore.deleteMessageBySync(String(env.payload.chatId), env.id);
            }
            break;
          case 'Notebook':
            this.notebookStore.deleteNotebook(env.id);
            break;
          case 'Source':
            this.notebookStore.deleteSourceByMatch({ id: env.id });
            break;
          case 'Flashcard':
            for (const nb of this.notebookStore.listNotebooks(true)) {
              this.notebookStore.deleteCard(nb.id, env.id);
            }
            break;
          case 'ConceptMap':
            this.notebookStore.saveConceptMap(env.id, [], []);
            break;
          case 'LibraryFile':
            if (env.id === '__hidden__') this.personalStore.clearLibraryHidden();
            else this.personalStore.deleteLibraryFile(env.id);
            break;
          case 'MemoryNote':
            if (env.id === 'summary') {
              this.personalStore.updateMemorySummary({ text: '', prev: '', at: Date.now(), stale: false });
            } else {
              this.personalStore.deleteMemory(env.id);
            }
            break;
          case 'Skill':
            if (!env.id.startsWith('builtin-')) this.personalStore.deleteSkill(env.id);
            break;
          case 'Persona':
            fs.rmSync(this.personalStore.personaFile, { force: true });
            break;
          case 'Provider':
            await this.patchGlobalCfg((cfg) => {
              if (cfg.baseUrls) delete cfg.baseUrls[env.id];
              if (cfg.apiKeys) delete cfg.apiKeys[env.id];
              if (cfg.customProviders) delete cfg.customProviders[env.id];
              if (cfg.provider === env.id) {
                cfg.provider = undefined;
                cfg.apiKey = undefined;
                cfg.baseUrl = undefined;
              }
            });
            break;
          case 'CardState': {
            const cardFile = path.join(path.dirname(this.configFile), 'card-states.json');
            let all: Record<string, any> = {};
            try {
              if (fs.existsSync(cardFile)) {
                all = JSON.parse(fs.readFileSync(cardFile, 'utf8')) || {};
              }
            } catch {}
            if (env.id in all) {
              delete all[env.id];
              writeAtomic(cardFile, JSON.stringify(all, null, 2));
              this.broadcast({ e: 'card.state', key: env.id, state: null });
            }
            break;
          }
          default:
            break;
        }
        return true;
      } catch (err) {
        if (isNotFoundError(err)) return true;
        this.log(
          `delete apply failed for ${env.type}:${env.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return false;
      }
    }

    const { _fh, _attachments, ...clean } = env.payload;
    switch (env.type) {
      case 'Project':
        this.chatStore.importProject(clean as any);
        break;
      case 'Chat': {
        const chatClean =
          state && clean.spaceId && this.isSpaceTombstoned(state, String(clean.spaceId))
            ? { ...clean, spaceKind: null, spaceId: null, spaceName: null }
            : clean;
        this.chatStore.importChat(chatClean as any);
        break;
      }
      case 'Message':
        this.chatStore.importMessage(clean as MessageRecord, Array.isArray(_attachments) ? _attachments : []);
        break;
      case 'Notebook':
        this.notebookStore.importNotebook(clean as any);
        break;
      case 'Source':
        this.notebookStore.importSource(clean as any);
        break;
      case 'Flashcard':
        this.notebookStore.importCard(clean as any);
        break;
      case 'ConceptMap':
        this.notebookStore.importConceptMap(clean as any);
        break;
      case 'LibraryFile':
        if (env.id === '__hidden__') {
          this.personalStore.mergeLibraryHidden(
            clean.ids && typeof clean.ids === 'object' ? clean.ids : {},
            clean.blobs && typeof clean.blobs === 'object' ? clean.blobs : {},
          );
        } else {
          this.personalStore.importLibraryFile(clean as any);
        }
        break;
      case 'MemoryNote':
        if (env.id === 'summary') {
          this.personalStore.updateMemorySummary({
            text: String(clean.text ?? ''),
            at: Number(clean.at) || Date.now(),
            stale: Boolean(clean.stale),
            manual: Boolean(clean.manual),
            prev: String(clean.prev ?? ''),
            seen: typeof clean.seen === 'boolean' ? clean.seen : true,
          });
        } else {
          this.personalStore.importMemoryNote(clean as any);
        }
        break;
      case 'Skill':
        this.personalStore.importSkill(clean as any);
        break;
      case 'Persona':
        this.personalStore.importPersona(clean as any);
        break;
      case 'Provider': {
        await this.patchGlobalCfg((cfg) => {
          cfg.baseUrls = cfg.baseUrls || {};
          cfg.apiKeys = cfg.apiKeys || {};
          const incomingUrl = typeof clean.baseUrl === 'string' ? clean.baseUrl.trim() : '';
          const normUrl = normalizeProviderBaseUrl(incomingUrl);
          const incomingName = typeof clean.name === 'string' ? clean.name.trim() : '';

          let targetId = env.id;
          if (!ALL_PROVIDERS.some((p) => p.value === env.id) && !cfg.customProviders?.[env.id]) {
            if (normUrl) {
              const builtinMatch = ALL_PROVIDERS.find(
                (p) => normalizeProviderBaseUrl(p.baseUrl || '') === normUrl,
              )?.value;
              const customMatch = Object.entries(cfg.customProviders || {}).find(
                ([, v]: [string, any]) => normalizeProviderBaseUrl(v?.baseUrl || '') === normUrl,
              )?.[0];
              const baseUrlMatch = Object.entries(cfg.baseUrls || {}).find(
                ([, u]) => normalizeProviderBaseUrl(String(u || '')) === normUrl,
              )?.[0];
              targetId = builtinMatch || customMatch || baseUrlMatch || env.id;
            } else if (incomingName) {
              const nameMatch = Object.entries(cfg.customProviders || {}).find(
                ([, v]: [string, any]) => String(v?.name || '').trim().toLowerCase() === incomingName.toLowerCase(),
              )?.[0];
              if (nameMatch) targetId = nameMatch;
            }
          }

          if (incomingUrl) {
            cfg.baseUrls[targetId] = incomingUrl;
            if (cfg.provider === targetId) cfg.baseUrl = incomingUrl;
          }
          const isBuiltin = ALL_PROVIDERS.some((p) => p.value === targetId);
          if (!isBuiltin) {
            cfg.customProviders = cfg.customProviders || {};
            const existingCustom = cfg.customProviders[targetId];
            const existingName = typeof existingCustom?.name === 'string' ? existingCustom.name.trim() : '';
            const resolvedName =
              existingName && (!incomingName || UUID_LIKE_RE.test(incomingName))
                ? existingName
                : incomingName && !UUID_LIKE_RE.test(incomingName)
                  ? incomingName
                  : existingName || incomingName || targetId;
            cfg.customProviders[targetId] = {
              name: resolvedName,
              baseUrl: incomingUrl || existingCustom?.baseUrl || '',
            };
          }
          if (typeof secretPlaintext === 'string' && secretPlaintext.length > 0) {
            cfg.apiKeys[targetId] = secretPlaintext;
            if (cfg.provider === targetId || !cfg.apiKey) cfg.apiKey = secretPlaintext;
          }
          if (targetId !== env.id) {
            if (cfg.baseUrls) delete cfg.baseUrls[env.id];
            if (cfg.apiKeys) delete cfg.apiKeys[env.id];
            if (cfg.customProviders) delete cfg.customProviders[env.id];
          }
        });
        break;
      }
      case 'Settings': {
        await this.patchGlobalCfg((cfg) => {
          if (typeof clean.language === 'string') cfg.language = clean.language;
          if (typeof clean.theme === 'string') cfg.theme = clean.theme;
          if (typeof clean.provider === 'string') {
            cfg.provider = clean.provider;
            const custom = listCustomProviders(cfg).find((c) => c.id === clean.provider);
            const listed = ALL_PROVIDERS.find((p) => p.value === clean.provider);
            const nextBase = cfg.baseUrls?.[clean.provider] || custom?.baseUrl || listed?.baseUrl;
            if (nextBase) cfg.baseUrl = nextBase;
            if (cfg.apiKeys?.[clean.provider] !== undefined) cfg.apiKey = cfg.apiKeys[clean.provider];
          }
          if (typeof clean.model === 'string') cfg.model = clean.model;
          if (typeof clean.maxContextTokens === 'number') cfg.maxContextTokens = clean.maxContextTokens;
          if (typeof clean.maxIterations === 'number') cfg.maxIterations = clean.maxIterations;
          if (
            clean.imageGenEnabled !== undefined ||
            typeof clean.imageGenProvider === 'string' ||
            typeof clean.imageGenModel === 'string' ||
            typeof clean.imageGenUrl === 'string'
          ) {
            const curIg = cfg.imageGen && typeof cfg.imageGen === 'object' ? cfg.imageGen : {};
            cfg.imageGen = {
              enabled:
                typeof clean.imageGenEnabled === 'boolean' ? clean.imageGenEnabled : Boolean(curIg.enabled),
              provider:
                typeof clean.imageGenProvider === 'string' ? clean.imageGenProvider : curIg.provider || '',
              model: typeof clean.imageGenModel === 'string' ? clean.imageGenModel : curIg.model || '',
              url: typeof clean.imageGenUrl === 'string' ? clean.imageGenUrl : curIg.url || '',
              localBackend:
                typeof clean.imageGenLocalBackend === 'string'
                  ? clean.imageGenLocalBackend
                  : curIg.localBackend || 'auto',
            };
          }
        });
        break;
      }
      case 'CardState': {
        const cardFile = path.join(path.dirname(this.configFile), 'card-states.json');
        const all = readJsonSafe<Record<string, any>>(cardFile, {});
        if (env.deleted) {
          delete all[env.id];
        } else {
          const entry = {
            v: clean.v && typeof clean.v === 'object' ? clean.v : {},
            o: clean.o && typeof clean.o === 'object' ? clean.o : {},
            c: Boolean(clean.c),
            s: Boolean(clean.s),
            t: Number(clean.t) || Date.now(),
          };
          all[env.id] = entry;
          const entries = Object.entries(all);
          if (entries.length > 100) {
            entries.sort((a, b) => Number(a[1]?.t || 0) - Number(b[1]?.t || 0));
            for (const [oldKey] of entries.slice(0, entries.length - 90)) {
              delete all[oldKey];
            }
          }
        }
        fs.mkdirSync(path.dirname(cardFile), { recursive: true, mode: 0o700 });
        writeAtomic(cardFile, JSON.stringify(all));
        this.broadcast({ e: 'card.state', key: env.id, state: env.deleted ? null : all[env.id] });
        break;
      }
    }
    return true;
  }

  private diffLocalChanges(
    state: SyncStateFile,
    clock: HlcClock,
    deviceId: string,
  ): Set<string> {
    const dirtyKeys = new Set<string>();
    const cats = normalizeSyncCategories(this.readConfig()?.categories);
    const current = this.collectLocalRecords();

    // Check additions & modifications
    for (const [key, item] of current.entries()) {
      if (!isRecordAllowed(item.type, item.id, cats, item.fields)) continue;
      const prev = state.envelopes[key];
      if (!prev || prev.deleted || !prev.payload) {
        const hlc = clock.tick();
        const fh: Record<string, string> = {};
        for (const k of Object.keys(item.fields)) {
          if (item.type === 'Chat' && k === 'selectedChildren') {
            for (const ck of Object.keys(item.fields.selectedChildren || {})) {
              fh[`selectedChildren.${ck}`] = hlc;
            }
          } else {
            fh[k] = hlc;
          }
        }
        state.envelopes[key] = {
          id: item.id,
          type: item.type,
          hlc,
          deviceId,
          deleted: false,
          schemaVersion: 1,
          payload: { ...item.fields, _fh: fh },
        };
        dirtyKeys.add(key);
        continue;
      }

      const prevPayload = prev.payload;
      const nextFh: Record<string, string> = { ...(prevPayload._fh || {}) };
      const nextPayload: Record<string, any> = { ...item.fields };
      let changed = false;
      let latestHlc = prev.hlc;

      for (const k of Object.keys(item.fields)) {
        if (item.type === 'Chat' && k === 'selectedChildren') {
          const prevSel = prevPayload.selectedChildren || {};
          const curSel = item.fields.selectedChildren || {};
          const selKeys = new Set([...Object.keys(prevSel), ...Object.keys(curSel)]);
          for (const sk of selKeys) {
            if (prevSel[sk] !== curSel[sk]) {
              const tick = clock.tick();
              nextFh[`selectedChildren.${sk}`] = tick;
              latestHlc = tick;
              changed = true;
            }
          }
          continue;
        }
        if (!valuesStructurallyEqual(prevPayload[k], item.fields[k])) {
          const tick = clock.tick();
          nextFh[k] = tick;
          latestHlc = tick;
          changed = true;
        }
      }

      // Check deleted keys inside payload
      for (const pk of Object.keys(prevPayload)) {
        if (pk === '_fh') continue;
        if (item.type === 'Provider' && pk === 'listedModels') {
          nextPayload[pk] = prevPayload[pk];
          continue;
        }
        if (!(pk in item.fields)) {
          const tick = clock.tick();
          nextFh[pk] = tick;
          latestHlc = tick;
          changed = true;
        }
      }

      if (changed) {
        nextPayload._fh = nextFh;
        state.envelopes[key] = {
          id: item.id,
          type: item.type,
          hlc: latestHlc,
          deviceId,
          deleted: false,
          schemaVersion: 1,
          payload: nextPayload,
        };
        dirtyKeys.add(key);
      }
    }

    // Check deletions -> tombstones (per-type safeguard against mass wipe when local store is emptied/partial)
    const primaryTypes: RecordType[] = ['Chat', 'Project', 'Notebook'];
    const prevCounts: Record<string, number> = { Chat: 0, Project: 0, Notebook: 0 };
    const curCounts: Record<string, number> = { Chat: 0, Project: 0, Notebook: 0 };

    for (const prev of Object.values(state.envelopes)) {
      if (!prev.deleted && primaryTypes.includes(prev.type) && isRecordAllowed(prev.type, prev.id, cats, prev.payload)) {
        prevCounts[prev.type] += 1;
      }
    }
    for (const item of current.values()) {
      if (primaryTypes.includes(item.type) && isRecordAllowed(item.type, item.id, cats, item.fields)) {
        curCounts[item.type] += 1;
      }
    }

    const safeguardedTypes = new Set<RecordType>();
    for (const type of primaryTypes) {
      const prev = prevCounts[type] || 0;
      const cur = curCounts[type] || 0;
      if (prev >= 5 && (cur === 0 || prev - cur >= Math.max(5, Math.ceil(prev * 0.5)))) {
        safeguardedTypes.add(type);
        this.log(`mass deletion safeguard triggered for ${type} (${prev} -> ${cur}): skipping tombstone emission`);
      }
    }

    for (const [key, prev] of Object.entries(state.envelopes)) {
      if (prev.deleted || current.has(key)) continue;
      if (!isRecordAllowed(prev.type, prev.id, cats, prev.payload)) continue;
      if (safeguardedTypes.has(prev.type)) continue;
      if (prev.type === 'Message' && safeguardedTypes.has('Chat')) continue;
      if (
        (prev.type === 'Flashcard' || prev.type === 'ConceptMap') &&
        safeguardedTypes.has('Notebook')
      ) {
        continue;
      }
      if (prev.type === 'Source') {
        const spaceId = String(prev.payload?.spaceId ?? prev.payload?.notebookId ?? '');
        const belongsToProtectedSpace =
          (safeguardedTypes.has('Notebook') && (!spaceId || !state.envelopes[`Project:${spaceId}`])) ||
          (safeguardedTypes.has('Project') && Boolean(spaceId && state.envelopes[`Project:${spaceId}`]));
        if (belongsToProtectedSpace) continue;
      }
      const hlc = clock.tick();
      state.envelopes[key] = {
        id: prev.id,
        type: prev.type,
        hlc,
        deviceId,
        deleted: true,
        deletedAt: Date.now(),
        schemaVersion: 1,
        payload: null,
      };
      dirtyKeys.add(key);
    }

    // Backfill tombstones for items already in local Trash that never had a tombstone recorded
    for (const trashItem of this.personalStore.listTrash()) {
      const type: RecordType | null =
        trashItem.kind === 'chat'
          ? 'Chat'
          : trashItem.kind === 'project'
            ? 'Project'
            : trashItem.kind === 'notebook'
              ? 'Notebook'
              : null;
      if (!type || safeguardedTypes.has(type)) continue;
      const key = `${type}:${trashItem.id}`;
      if (current.has(key) || state.envelopes[key] || !isRecordAllowed(type, trashItem.id, cats)) continue;
      const deletedAt = Number(trashItem.deletedAt) || Date.now();
      state.envelopes[key] = {
        id: trashItem.id,
        type,
        hlc: formatHlc(deletedAt, 0, deviceId),
        deviceId,
        deleted: true,
        deletedAt,
        schemaVersion: 1,
        payload: null,
      };
      dirtyKeys.add(key);
    }

    return dirtyKeys;
  }

  private async runSyncCycle(opts: { initialJoin?: boolean } = {}): Promise<SyncStats> {
    const cfg = this.readConfig();
    if (!cfg || !cfg.backend || !cfg.srkBase64) {
      throw new Error('Синхронизация не настроена');
    }

    this.syncing = true;
    this.cancelRequested = false;
    this.broadcast({ e: 'sync.status', status: this.status() });

    const startedAt = Date.now();
    const direction = normalizeSyncDirection(cfg.direction);
    const concurrency = cfg.backend.type === 'folder' ? 16 : 6;
    const srk = Buffer.from(cfg.srkBase64, 'base64');
    const keys = deriveVaultKeys(srk, cfg.epoch || 1);
    const backend = createSyncBackend(cfg.backend, cfg.deviceId);
    const state = this.readState();
    const clock = new HlcClock(cfg.deviceId, state.hlc);

    let pulled = 0;
    let pushed = 0;
    let merged = 0;
    let blobsUp = 0;
    let blobsDown = 0;
    let bytesTransferred = 0;
    const touchedTypes = new Set<RecordType>();
    const touchedChatIds = new Set<string>();
    const touchedNotebookIds = new Set<string>();
    const trackTouchedEntity = (env: SyncEnvelope) => {
      touchedTypes.add(env.type);
      if (env.type === 'Chat') {
        touchedChatIds.add(env.id);
      } else if (env.type === 'Message' && env.payload?.chatId) {
        touchedChatIds.add(String(env.payload.chatId));
      } else if (env.type === 'Notebook' || env.type === 'ConceptMap') {
        touchedNotebookIds.add(env.id);
      } else if (env.type === 'Source' || env.type === 'Flashcard') {
        const nbId = env.payload?.spaceId || env.payload?.notebookId;
        if (nbId) touchedNotebookIds.add(String(nbId));
      }
    };

    let lastEmitAt = 0;
    let lastEmitPhase = '';
    const emitProgress = (p: SyncProgress, force = false) => {
      const now = Date.now();
      if (!force && p.phase !== 'done' && p.phase === lastEmitPhase && now - lastEmitAt < 110) {
        return;
      }
      lastEmitAt = now;
      lastEmitPhase = p.phase;
      const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
      const speed = Math.round(bytesTransferred / elapsedSec);
      const totalItems = p.pullTotal + p.pushTotal;
      const doneItems = p.pullDone + p.pushDone;
      const etaSec =
        totalItems > 0 && doneItems >= 3 && doneItems < totalItems
          ? Math.max(1, Math.round((elapsedSec / doneItems) * (totalItems - doneItems)))
          : null;
      const enriched: SyncProgress = {
        ...p,
        bytesTransferred,
        bytesPerSec: speed,
        blobsUp,
        blobsDown,
        startedAt,
        etaSec,
      };
      this.currentProgress = p.phase === 'done' ? null : enriched;
      try {
        this.broadcast({ e: 'sync.progress', progress: enriched });
      } catch {}
    };

    const countPushItems = (keysSet: Set<string>): number => {
      const seenBlobs = new Set(state.uploadedBlobs);
      let n = 0;
      for (const k of keysSet) {
        const env = state.envelopes[k];
        if (!env) continue;
        n += 1;
        for (const h of this.extractBlobHashesFromPayload(env.payload)) {
          if (!seenBlobs.has(h) && this.chatStore.readBlob(h)) {
            seenBlobs.add(h);
            n += 1;
          }
        }
      }
      return n;
    };

    try {
      emitProgress(
        {
          phase: 'counting',
          label: 'Сканирование изменений...',
          pullTotal: 0,
          pullDone: 0,
          pushTotal: 0,
          pushDone: 0,
          merged: 0,
        },
        true,
      );

      const initialJoin = Boolean(
        opts.initialJoin && state.localSeq === 0 && Object.keys(state.envelopes).length === 0,
      );
      // 1. Scan local changes first (unless joining an existing vault or pull-only mode)
      let dirtyKeys =
        initialJoin || direction === 'pull'
          ? new Set<string>()
          : this.diffLocalChanges(state, clock, cfg.deviceId);
      if (!initialJoin && direction !== 'pull' && Array.isArray(state.pendingPushKeys)) {
        for (const pk of state.pendingPushKeys) {
          if (state.envelopes[pk]) dirtyKeys.add(pk);
        }
      }

      // 2. Pull remote peer deltas (unless push-only mode)
      const changedRemoteEntries = new Map<string, { peerId: string; entry: IndexEntry }>();
      const candidateCursors = new Map<string, number>();
      const incompletePeers = new Set<string>();
      if (direction !== 'push') {
        const peerDirs = await backend.list('indices');
        await runWithConcurrency(
          peerDirs.filter((peerId) => peerId !== cfg.deviceId),
          concurrency,
          async (peerId) => {
            if (this.cancelRequested) throw new Error('Синхронизация отменена');
            const headPath = `indices/${peerId}/head.enc`;
            const headBuf = await backend.get(headPath);
            if (!headBuf) return;
            bytesTransferred += headBuf.length;
            const headPlain = openFile({
              key: keys.kData,
              domainTag: 'index-head',
              targetPath: headPath,
              data: headBuf,
            }).plaintext;
            const head = JSON.parse(headPlain.toString('utf8')) as IndexHead;
            const prevCursor = state.cursors[peerId] || 0;
            if (head.lastSeq <= prevCursor) return;

            const seqs: number[] = [];
            for (let seq = prevCursor + 1; seq <= head.lastSeq; seq++) seqs.push(seq);
            const segMap = new Map<number, IndexEntry[]>();
            await runWithConcurrency(seqs, concurrency, async (seq) => {
              if (this.cancelRequested) throw new Error('Синхронизация отменена');
              const segPath = `indices/${peerId}/seg-${padSeq(seq)}.enc`;
              const segBuf = await backend.get(segPath);
              if (!segBuf) return;
              bytesTransferred += segBuf.length;
              const segPlain = openFile({
                key: keys.kData,
                domainTag: 'index-seg',
                targetPath: segPath,
                data: segBuf,
              }).plaintext;
              const seg = JSON.parse(segPlain.toString('utf8')) as IndexSegment;
              segMap.set(seq, seg.entries || []);
            });
            let contiguousSeq = prevCursor;
            for (let seq = prevCursor + 1; seq <= head.lastSeq; seq++) {
              const entries = segMap.get(seq);
              if (!entries) break;
              contiguousSeq = seq;
              for (const entry of entries) {
                changedRemoteEntries.set(`${entry.type}:${entry.id}`, { peerId, entry });
              }
            }
            if (contiguousSeq > prevCursor) {
              candidateCursors.set(peerId, contiguousSeq);
            }
          },
        );
      }

      const pullTotal = changedRemoteEntries.size;
      let pullDone = 0;
      let pushTotal = direction === 'pull' ? 0 : countPushItems(dirtyKeys);
      let pushDone = 0;

      emitProgress(
        {
          phase: 'counting',
          label: pullTotal + pushTotal > 0 ? 'Подготовка передачи...' : 'Проверка завершена',
          pullTotal,
          pullDone,
          pushTotal,
          pushDone,
          merged: 0,
        },
        true,
      );

      // 3. Parallel fetch & decrypt changed records + missing blobs, then apply sequentially
      const downloadedBlobs = new Set<string>();
      const neededBlobs = new Set<string>();
      const fetchedRecords: Array<{ key: string; peerId: string; remoteEnv: SyncEnvelope; pulledSecret: string | null }> = [];
      const remoteList = Array.from(changedRemoteEntries.entries());

      await runWithConcurrency(remoteList, concurrency, async ([key, { peerId, entry }]) => {
        if (this.cancelRequested) throw new Error('Синхронизация отменена');
        const recPath = recordRelPath(entry.type, entry.opaqueId);
        const recBuf = await backend.get(recPath);
        if (!recBuf) {
          incompletePeers.add(peerId);
          pullDone += 1;
          return;
        }
        bytesTransferred += recBuf.length;
        const recPlain = openFile({
          key: keys.kData,
          domainTag: `rec:${entry.type}`,
          targetPath: recPath,
          data: recBuf,
        }).plaintext;
        const remoteEnv = JSON.parse(recPlain.toString('utf8')) as SyncEnvelope;

        for (const hash of this.extractBlobHashesFromPayload(remoteEnv.payload)) {
          if (!this.chatStore.hasBlob(hash)) {
            neededBlobs.add(hash);
          }
        }

        let pulledSecret: string | null = null;
        if (remoteEnv.type === 'Provider' && remoteEnv.payload?.secretHash) {
          const secOp = opaqueId(keys.kBlobId, 'Secret', remoteEnv.id);
          const secPath = `secrets/${secOp}.sec.enc`;
          let secBuf: Buffer | null = null;
          try {
            secBuf = await backend.get(secPath);
          } catch (err) {
            this.log(`secret fetch failed for ${remoteEnv.id}: ${err instanceof Error ? err.message : String(err)}`);
            incompletePeers.add(peerId);
          }
          if (secBuf) {
            bytesTransferred += secBuf.length;
            const secPlain = openFile({
              key: keys.kSecretsWrap,
              domainTag: 'secret',
              targetPath: secPath,
              data: secBuf,
            }).plaintext;
            const secJson = JSON.parse(secPlain.toString('utf8'));
            if (typeof secJson?.apiKey === 'string') pulledSecret = secJson.apiKey;
          } else {
            incompletePeers.add(peerId);
          }
        }

        fetchedRecords.push({ key, peerId, remoteEnv, pulledSecret });
        pullDone += 1;
        emitProgress({
          phase: 'pulling',
          label: 'Загрузка записей...',
          pullTotal,
          pullDone,
          pushTotal,
          pushDone,
          merged,
        });
      });

      // Parallel fetch of missing blobs (supports single-file <=16MB and chunked up to 2GB)
      await runWithConcurrency(Array.from(neededBlobs), concurrency, async (hash) => {
        if (this.cancelRequested) throw new Error('Синхронизация отменена');
        if (downloadedBlobs.has(hash) || this.chatStore.hasBlob(hash)) return;
        const opBlob = opaqueBlobId(keys.kBlobId, hash);
        const bPath = blobRelPath(opBlob);
        const encBlob = await backend.get(bPath);
        if (encBlob) {
          bytesTransferred += encBlob.length;
          const rawBlob = openFile({
            key: keys.kBlob,
            domainTag: `blob:${opBlob}`,
            targetPath: bPath,
            data: encBlob,
          }).plaintext;
          const actualSha = crypto.createHash('sha256').update(rawBlob).digest('hex');
          if (actualSha !== hash) {
            throw new Error(`Blob checksum mismatch for ${hash}`);
          }
          this.chatStore.saveBlob(rawBlob);
          downloadedBlobs.add(hash);
          if (!state.uploadedBlobs.includes(hash)) state.uploadedBlobs.push(hash);
          blobsDown += 1;
          return;
        }

        const mPath = blobManifestRelPath(opBlob);
        const encManifest = await backend.get(mPath);
        if (!encManifest) return;
        bytesTransferred += encManifest.length;
        const manifestPlain = openFile({
          key: keys.kBlob,
          domainTag: `blob-manifest:${opBlob}`,
          targetPath: mPath,
          data: encManifest,
        }).plaintext;
        const manifest = JSON.parse(manifestPlain.toString('utf8')) as {
          v?: number;
          sha256?: string;
          totalSize?: number;
          chunkCount?: number;
        };
        const chunkCount = Math.max(0, Number(manifest.chunkCount || 0));
        const totalSize = Number(manifest.totalSize || 0);
        if (
          manifest.sha256 !== hash ||
          chunkCount <= 0 ||
          totalSize <= 0 ||
          totalSize > MAX_SYNC_BLOB_BYTES
        ) {
          throw new Error(`Invalid chunked blob manifest for ${hash}`);
        }

        fs.mkdirSync(this.chatStore.blobsDir, { recursive: true, mode: 0o700 });
        const tmpFile = path.join(
          this.chatStore.blobsDir,
          `.sync-dl-${hash.slice(0, 12)}-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`,
        );
        const fd = fs.openSync(tmpFile, 'w', 0o600);
        try {
          for (let i = 0; i < chunkCount; i++) {
            if (this.cancelRequested) throw new Error('Синхронизация отменена');
            const pPath = blobPartRelPath(opBlob, i);
            const encPart = await backend.get(pPath);
            if (!encPart) throw new Error(`Missing blob chunk ${i} for ${hash}`);
            bytesTransferred += encPart.length;
            const plainPart = openFile({
              key: keys.kBlob,
              domainTag: `blob:${opBlob}:p${i}`,
              targetPath: pPath,
              data: encPart,
            }).plaintext;
            let written = 0;
            while (written < plainPart.length) {
              written += fs.writeSync(fd, plainPart, written, plainPart.length - written);
            }
          }
          fs.fsyncSync(fd);
        } catch (err) {
          fs.closeSync(fd);
          try { fs.rmSync(tmpFile, { force: true }); } catch {}
          throw err;
        }
        fs.closeSync(fd);
        this.chatStore.saveBlobFromFile(tmpFile, hash);
        downloadedBlobs.add(hash);
        if (!state.uploadedBlobs.includes(hash)) state.uploadedBlobs.push(hash);
        blobsDown += 1;
      });

      if (fetchedRecords.length > 0) {
        emitProgress(
          {
            phase: 'applying',
            label: 'Применение изменений...',
            pullTotal,
            pullDone,
            pushTotal,
            pushDone,
            merged,
          },
          true,
        );
      }

      fetchedRecords.sort((a, b) => {
        const ord = recordApplyOrder(a.remoteEnv.type) - recordApplyOrder(b.remoteEnv.type);
        if (ord !== 0) return ord;
        return (Number(a.remoteEnv.payload?.createdAt) || 0) - (Number(b.remoteEnv.payload?.createdAt) || 0);
      });

      for (const { key, peerId, remoteEnv, pulledSecret } of fetchedRecords) {
        if (this.cancelRequested) throw new Error('Синхронизация отменена');
        clock.recv(remoteEnv.hlc);
        const localEnv = state.envelopes[key];
        if (!localEnv) {
          if (!this.shouldSkipOrphanChild(remoteEnv, state, cfg.deviceId)) {
            const applied = await this.applyEnvelopeToStore(remoteEnv, pulledSecret, state);
            if (!applied) {
              incompletePeers.add(peerId);
              continue;
            }
            trackTouchedEntity(remoteEnv);
          }
          state.envelopes[key] = remoteEnv;
          pulled += 1;
        } else {
          const mergedEnv = mergeEnvelope(localEnv, remoteEnv);
          const differsFromLocal = JSON.stringify(mergedEnv) !== JSON.stringify(localEnv);
          const differsFromRemote = JSON.stringify(mergedEnv) !== JSON.stringify(remoteEnv);

          if (differsFromLocal) {
            if (!this.shouldSkipOrphanChild(mergedEnv, state, cfg.deviceId)) {
              const applied = await this.applyEnvelopeToStore(mergedEnv, pulledSecret, state);
              if (!applied) {
                incompletePeers.add(peerId);
                continue;
              }
              trackTouchedEntity(mergedEnv);
            }
            pulled += 1;
          }
          state.envelopes[key] = mergedEnv;
          if (dirtyKeys.has(key)) {
            if (differsFromRemote) {
              merged += 1;
            } else {
              dirtyKeys.delete(key);
            }
          }
        }
      }

      for (const [peerId, nextSeq] of candidateCursors.entries()) {
        if (!incompletePeers.has(peerId)) {
          state.cursors[peerId] = nextSeq;
        }
      }

      if (initialJoin && direction !== 'pull') {
        dirtyKeys = this.diffLocalChanges(state, clock, cfg.deviceId);
        pushTotal = countPushItems(dirtyKeys);
      }

      // Apply any local deletions that happened concurrently while pulling
      if (this.activeDeletes.size > 0) {
        const liveDeletes = Array.from(this.activeDeletes);
        this.activeDeletes.clear();
        const cats = normalizeSyncCategories(cfg.categories);
        const addedDeletes = this.applyDeletionKeysToState(state, clock, cfg.deviceId, cats, liveDeletes);
        for (const dk of liveDeletes) this.deleteFromLocalStoreByKey(dk);
        for (const ak of addedDeletes) {
          dirtyKeys.add(ak);
          const sep = ak.indexOf(':');
          if (sep > 0) touchedTypes.add(ak.slice(0, sep) as RecordType);
        }
        if (direction === 'pull') {
          state.pendingPushKeys = Array.from(new Set([...(state.pendingPushKeys || []), ...addedDeletes]));
        }
        pushTotal = direction === 'pull' ? 0 : countPushItems(dirtyKeys);
      }

      // 4. Push locally created / modified / merged records & missing blobs in parallel
      if (dirtyKeys.size > 0 && direction !== 'pull') {
        const uploadedSet = new Set(state.uploadedBlobs);
        const segEntries: IndexEntry[] = [];
        pushTotal = countPushItems(dirtyKeys);

        const blobsToUpload: string[] = [];
        const seenMissingBlobs = new Set<string>();
        const pushList: Array<{ key: string; env: SyncEnvelope }> = [];

        for (const key of dirtyKeys) {
          const env = state.envelopes[key];
          if (!env) continue;
          pushList.push({ key, env });
          for (const hash of this.extractBlobHashesFromPayload(env.payload)) {
            if (!uploadedSet.has(hash) && !seenMissingBlobs.has(hash)) {
              seenMissingBlobs.add(hash);
              blobsToUpload.push(hash);
            }
          }
        }

        await runWithConcurrency(blobsToUpload, concurrency, async (hash) => {
          if (this.cancelRequested) throw new Error('Синхронизация отменена');
          const blobFile = this.chatStore.blobPath(hash);
          if (!blobFile) return;
          const totalSize = fs.statSync(blobFile).size;
          if (totalSize > MAX_SYNC_BLOB_BYTES) return;
          const opBlob = opaqueBlobId(keys.kBlobId, hash);
          if (totalSize <= SYNC_BLOB_CHUNK_SIZE) {
            const buf = fs.readFileSync(blobFile);
            const bPath = blobRelPath(opBlob);
            const sealedBlob = sealFile({
              key: keys.kBlob,
              epoch: keys.epoch,
              domainTag: `blob:${opBlob}`,
              targetPath: bPath,
              plaintext: buf,
              compress: false,
              padMultiple: 1,
            });
            await backend.put(bPath, sealedBlob);
            bytesTransferred += sealedBlob.length;
          } else {
            const chunkCount = Math.ceil(totalSize / SYNC_BLOB_CHUNK_SIZE);
            const fd = fs.openSync(blobFile, 'r');
            try {
              const readBuf = Buffer.allocUnsafe(SYNC_BLOB_CHUNK_SIZE);
              for (let i = 0; i < chunkCount; i++) {
                if (this.cancelRequested) throw new Error('Синхронизация отменена');
                const offset = i * SYNC_BLOB_CHUNK_SIZE;
                const want = Math.min(SYNC_BLOB_CHUNK_SIZE, totalSize - offset);
                let got = 0;
                while (got < want) {
                  const n = fs.readSync(fd, readBuf, got, want - got, offset + got);
                  if (n <= 0) break;
                  got += n;
                }
                const pPath = blobPartRelPath(opBlob, i);
                const sealedPart = sealFile({
                  key: keys.kBlob,
                  epoch: keys.epoch,
                  domainTag: `blob:${opBlob}:p${i}`,
                  targetPath: pPath,
                  plaintext: readBuf.subarray(0, got),
                  compress: false,
                  padMultiple: 1,
                });
                await backend.put(pPath, sealedPart);
                bytesTransferred += sealedPart.length;
              }
            } finally {
              fs.closeSync(fd);
            }
            const mPath = blobManifestRelPath(opBlob);
            const sealedManifest = sealFile({
              key: keys.kBlob,
              epoch: keys.epoch,
              domainTag: `blob-manifest:${opBlob}`,
              targetPath: mPath,
              plaintext: Buffer.from(
                JSON.stringify({
                  v: 1,
                  sha256: hash,
                  totalSize,
                  chunkSize: SYNC_BLOB_CHUNK_SIZE,
                  chunkCount,
                }),
                'utf8',
              ),
              compress: false,
              padMultiple: 1,
            });
            await backend.put(mPath, sealedManifest);
            bytesTransferred += sealedManifest.length;
          }
          uploadedSet.add(hash);
          blobsUp += 1;
          pushDone += 1;
          emitProgress({
            phase: 'pushing',
            label: 'Отправка файлов и записей...',
            pullTotal,
            pullDone,
            pushTotal,
            pushDone,
            merged,
          });
        });

        await runWithConcurrency(pushList, concurrency, async ({ env }) => {
          if (this.cancelRequested) throw new Error('Синхронизация отменена');
          if (env.type === 'Provider' && env.payload?.secretHash) {
            const apiKey = this.readApiKeyForProvider(env.id);
            if (apiKey) {
              const secOp = opaqueId(keys.kBlobId, 'Secret', env.id);
              const secPath = `secrets/${secOp}.sec.enc`;
              const sealedSec = sealFile({
                key: keys.kSecretsWrap,
                epoch: keys.epoch,
                domainTag: 'secret',
                targetPath: secPath,
                plaintext: Buffer.from(JSON.stringify({ id: env.id, apiKey }), 'utf8'),
                padMultiple: 512,
              });
              await backend.put(secPath, sealedSec);
              bytesTransferred += sealedSec.length;
            }
          }

          const opId = opaqueId(keys.kBlobId, env.type, env.id);
          const rPath = recordRelPath(env.type, opId);
          const sealedRec = sealFile({
            key: keys.kData,
            epoch: keys.epoch,
            domainTag: `rec:${env.type}`,
            targetPath: rPath,
            plaintext: Buffer.from(JSON.stringify(env), 'utf8'),
            padMultiple: 256,
          });
          await backend.put(rPath, sealedRec);
          bytesTransferred += sealedRec.length;

          segEntries.push({
            type: env.type,
            id: env.id,
            opaqueId: opId,
            hlc: env.hlc,
            deleted: env.deleted,
          });
          pushed += 1;
          pushDone += 1;
          emitProgress({
            phase: 'pushing',
            label: 'Отправка данных...',
            pullTotal,
            pullDone,
            pushTotal,
            pushDone,
            merged,
          });
        });

        state.uploadedBlobs = Array.from(uploadedSet);
        state.localSeq += 1;
        const segPath = `indices/${cfg.deviceId}/seg-${padSeq(state.localSeq)}.enc`;
        const segData: IndexSegment = {
          deviceId: cfg.deviceId,
          seq: state.localSeq,
          entries: segEntries,
        };
        const sealedSeg = sealFile({
          key: keys.kData,
          epoch: keys.epoch,
          domainTag: 'index-seg',
          targetPath: segPath,
          plaintext: Buffer.from(JSON.stringify(segData), 'utf8'),
        });
        await backend.put(segPath, sealedSeg);
        bytesTransferred += sealedSeg.length;

        const headPath = `indices/${cfg.deviceId}/head.enc`;
        const headData: IndexHead = {
          deviceId: cfg.deviceId,
          lastSeq: state.localSeq,
          updatedAt: Date.now(),
          hlc: clock.current(),
        };
        const sealedHead = sealFile({
          key: keys.kData,
          epoch: keys.epoch,
          domainTag: 'index-head',
          targetPath: headPath,
          plaintext: Buffer.from(JSON.stringify(headData), 'utf8'),
        });
        await backend.put(headPath, sealedHead);
        bytesTransferred += sealedHead.length;
      }

      if (direction !== 'pull') {
        state.pendingPushKeys = [];
      }
      const st = clock.exportState();
      state.hlc = { pt: st.pt, lc: st.lc };
      this.writeState(state);

      const now = Date.now();
      this.writeConfig({ ...cfg, lastSyncAt: now, lastError: null });

      const stats: SyncStats = { pulled, pushed, merged, blobsUp, blobsDown, at: now };
      this.lastStats = stats;

      // Broadcast granular UI refreshes for any updated stores
      for (const chatId of touchedChatIds) {
        this.broadcast({ e: 'chat.updated', chatId });
      }
      for (const notebookId of touchedNotebookIds) {
        this.broadcast({ e: 'notebook.updated', notebookId });
      }
      if (touchedTypes.has('Chat') || touchedTypes.has('Message')) {
        this.broadcast({ e: 'chat.list.updated' });
      }
      if (touchedTypes.has('Project')) this.broadcast({ e: 'project.list.updated' });
      if (
        touchedTypes.has('Notebook') ||
        touchedTypes.has('Source') ||
        touchedTypes.has('Flashcard') ||
        touchedTypes.has('ConceptMap')
      ) {
        this.broadcast({ e: 'notebook.list.updated' });
      }
      if (touchedTypes.has('MemoryNote')) this.broadcast({ e: 'memory.updated' });
      if (touchedTypes.has('Skill')) this.broadcast({ e: 'skills.updated' });
      if (touchedTypes.has('Persona')) {
        this.broadcast({ e: 'persona.updated', persona: this.personalStore.getPersona() });
      }
      if (touchedTypes.has('LibraryFile')) this.broadcast({ e: 'library.updated' });
      if (touchedTypes.has('Settings') || touchedTypes.has('Provider')) {
        this.broadcast({ e: 'settings.updated' });
      }

      this.syncing = false;
      this.broadcast({ e: 'sync.status', status: this.status() });
      emitProgress(
        {
          phase: 'done',
          label: 'Готово',
          pullTotal,
          pullDone,
          pushTotal,
          pushDone,
          merged,
        },
        true,
      );
      return stats;
    } catch (err: any) {
      const msg = String(err?.message || 'Sync failed');
      this.log(`sync error: ${msg}`);
      const latestCfg = this.readConfig();
      if (latestCfg) {
        this.writeConfig({ ...latestCfg, lastError: msg });
      }
      this.syncing = false;
      this.currentProgress = null;
      this.broadcast({
        e: 'sync.progress',
        progress: {
          phase: 'done',
          label: 'Ошибка',
          pullTotal: 0,
          pullDone: 0,
          pushTotal: 0,
          pushDone: 0,
          merged: 0,
        },
      });
      this.broadcast({ e: 'sync.status', status: this.status() });
      throw err;
    }
  }
}
