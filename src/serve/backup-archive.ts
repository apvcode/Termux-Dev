import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { renameSyncRetry } from '../core/atomic-file.js';

export const BACKUP_APP = 'devx-android' as const;
export const MANIFEST_ENTRY = 'manifest.json';
export const SECRETS_ENTRY = 'secrets.enc';
export const DESKTOP_BACKUP_ENTRY = 'files/desktop_backup.json';

export const KDF_ROUNDS = 600_000;
export const LEGACY_KDF_ROUNDS = 120_000;
export const MIN_PASSWORD_LENGTH = 4;

export const SALT_LEN = 16;
export const IV_LEN = 12;
export const TAG_LEN = 16;
export const MIN_SECRETS_LEN = SALT_LEN + IV_LEN + TAG_LEN;

export interface ZipLimits {
  maxEntries?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
}

export const DEFAULT_ZIP_LIMITS: Required<ZipLimits> = {
  maxEntries: 5000,
  maxEntryBytes: 256 * 1024 * 1024, // 256 MB
  maxTotalBytes: 1024 * 1024 * 1024, // 1 GB
};

export interface BackupManifest {
  app: typeof BACKUP_APP;
  version: string;
  at: number;
  secrets: boolean;
  kdf: {
    name: 'pbkdf2-sha256';
    rounds: number;
  };
}

export interface SecretsVault {
  secrets: Record<string, string>;
  files: Record<string, string>;
}

export interface ZipInputEntry {
  name: string;
  data: Buffer;
  compress?: boolean;
}

export interface ZipEntryData {
  name: string;
  data: Buffer;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  crc32: number;
}

export interface BackupProgressEvent {
  mode: 'export' | 'inspect' | 'restore';
  phase: 'pack' | 'secrets' | 'inspect' | 'unpack' | 'apply' | 'done';
  doneFiles: number;
  totalFiles: number;
  doneBytes: number;
  totalBytes: number;
}

/** Standard IEEE 802.3 CRC-32 lookup table (fallback for Node < 22.2 without zlib.crc32). */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buf: Buffer): number {
  const native = (zlib as unknown as { crc32?: (b: Buffer) => number }).crc32;
  if (typeof native === 'function') {
    return native(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function defaultBackupFilename(atMs: number = Date.now()): string {
  const d = new Date(atMs);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `devx-backup-${yyyy}-${mm}-${dd}.zip`;
}

export function validateZipEntryPath(rawName: string): string {
  if (typeof rawName !== 'string' || rawName.length === 0) {
    throw new Error('Некорректный путь в архиве: пустое имя файла.');
  }
  if (rawName.includes('\0')) {
    throw new Error('Некорректный путь в архиве: содержит нулевой байт.');
  }
  if (rawName.startsWith('/') || rawName.startsWith('\\') || /^[A-Za-z]:/.test(rawName)) {
    throw new Error(`Небезопасный путь в архиве: ${rawName}`);
  }
  if (rawName.includes('\\')) {
    throw new Error(`Небезопасный путь в архиве: ${rawName}`);
  }
  const segments = rawName.split('/');
  for (const seg of segments) {
    if (seg === '..') {
      throw new Error(`Небезопасный путь в архиве: ${rawName}`);
    }
  }
  return rawName;
}

function dosDateTime(ms: number): { dosTime: number; dosDate: number } {
  const d = new Date(ms);
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  return { dosTime, dosDate };
}

export function buildManifest(version: string, at: number, hasSecrets: boolean, rounds: number = KDF_ROUNDS): BackupManifest {
  return {
    app: BACKUP_APP,
    version: String(version || '0.0.0'),
    at,
    secrets: Boolean(hasSecrets),
    kdf: {
      name: 'pbkdf2-sha256',
      rounds,
    },
  };
}

export function parseManifest(bytes: Buffer): BackupManifest {
  let obj: unknown;
  try {
    obj = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error('Это не резервная копия DevX или файл повреждён.');
  }
  if (!obj || typeof obj !== 'object') {
    throw new Error('Это не резервная копия DevX или файл повреждён.');
  }
  const m = obj as Record<string, unknown>;
  if (m.app !== BACKUP_APP) {
    throw new Error('Это не резервная копия DevX.');
  }
  const kdfObj = m.kdf && typeof m.kdf === 'object' ? (m.kdf as Record<string, unknown>) : null;
  const rawRounds = kdfObj?.rounds;
  const rounds =
    typeof rawRounds === 'number' && Number.isFinite(rawRounds) && rawRounds > 0
      ? Math.floor(rawRounds)
      : LEGACY_KDF_ROUNDS;

  return {
    app: BACKUP_APP,
    version: typeof m.version === 'string' ? m.version : '',
    at: typeof m.at === 'number' && Number.isFinite(m.at) ? m.at : 0,
    secrets: Boolean(m.secrets),
    kdf: {
      name: 'pbkdf2-sha256',
      rounds,
    },
  };
}

/**
 * Encrypts the vault using the exact byte layout of Android's Backup.kt:
 * salt(16) || iv(12) || ciphertext || gcmTag(16)
 * Key derivation: PBKDF2-HMAC-SHA256, 256-bit, 600,000 rounds (default).
 * Cipher: AES-256-GCM, 12-byte IV, no AAD, 16-byte tag.
 */
export function sealSecrets(vault: SecretsVault, password: string, rounds: number = KDF_ROUNDS): Buffer {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символа.`);
  }
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, rounds, 32, 'sha256');
  const payload = JSON.stringify({
    secrets: vault.secrets ?? {},
    files: vault.files ?? {},
  });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(payload, 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([salt, iv, ciphertext, tag]);
}

/**
 * Decrypts a `secrets.enc` block created by Desktop or Android Backup.kt.
 * Throws an error matching `WRONG_PASSWORD` on authentication failure.
 */
export function openSecrets(block: Buffer, password: string, rounds: number = LEGACY_KDF_ROUNDS): SecretsVault {
  if (!Buffer.isBuffer(block) || block.length < MIN_SECRETS_LEN) {
    throw new Error('Это не резервная копия DevX.');
  }
  const salt = block.subarray(0, SALT_LEN);
  const iv = block.subarray(SALT_LEN, SALT_LEN + IV_LEN);
  const tag = block.subarray(block.length - TAG_LEN);
  const ciphertext = block.subarray(SALT_LEN + IV_LEN, block.length - TAG_LEN);
  const effectiveRounds =
    typeof rounds === 'number' && Number.isFinite(rounds) && rounds > 0 ? Math.floor(rounds) : LEGACY_KDF_ROUNDS;

  let plaintext: Buffer;
  try {
    const key = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, effectiveRounds, 32, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('WRONG_PASSWORD: Неверный пароль.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(plaintext.toString('utf8'));
  } catch {
    throw new Error('WRONG_PASSWORD: Не удалось расшифровать содержимое.');
  }

  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  const secrets: Record<string, string> = {};
  if (obj.secrets && typeof obj.secrets === 'object' && !Array.isArray(obj.secrets)) {
    for (const [k, v] of Object.entries(obj.secrets as Record<string, unknown>)) {
      if (typeof v === 'string') secrets[k] = v;
    }
  }
  const files: Record<string, string> = {};
  if (obj.files && typeof obj.files === 'object' && !Array.isArray(obj.files)) {
    for (const [k, v] of Object.entries(obj.files as Record<string, unknown>)) {
      if (typeof v === 'string') files[k] = v;
    }
  }
  return { secrets, files };
}

/**
 * Builds a standard ZIP archive using Node's built-in zlib (no external dependencies).
 * Sets UTF-8 flag (0x0800) so filenames match Java's ZipOutputStream across platforms.
 */
export function buildZip(entries: ZipInputEntry[], modTimeMs: number = Date.now()): Buffer {
  const { dosTime, dosDate } = dosDateTime(modTimeMs);
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const safeName = validateZipEntryPath(entry.name);
    const nameBuf = Buffer.from(safeName, 'utf8');
    const raw = entry.data;
    const sum = crc32(raw);

    let method = 0; // STORE
    let body = raw;
    if (entry.compress !== false && raw.length > 0) {
      const deflated = zlib.deflateRawSync(raw);
      if (deflated.length < raw.length) {
        method = 8; // DEFLATE
        body = deflated;
      }
    }

    // Local File Header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // signature
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(sum, 14);
    lfh.writeUInt32LE(body.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    localParts.push(lfh, nameBuf, body);

    // Central Directory File Header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); // signature
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(sum, 16);
    cdh.writeUInt32LE(body.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk number start
    cdh.writeUInt16LE(0, 36); // internal attrs
    cdh.writeUInt32LE(0, 38); // external attrs
    cdh.writeUInt32LE(offset, 42); // relative offset of local header

    cdParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + body.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const p of cdParts) cdSize += p.length;

  // End of Central Directory Record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with CD
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, ...cdParts, eocd]);
}

function findEocd(buf: Buffer): number {
  const minPos = Math.max(0, buf.length - 65535 - 22);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      return i;
    }
  }
  throw new Error('Повреждённый ZIP-архив: не найден конец центрального каталога.');
}

/**
 * Reads all non-directory entries from a ZIP buffer using the Central Directory
 * (compatible with Java's ZipOutputStream data-descriptor entries).
 * Enforces path-traversal checks and zip-bomb limits.
 */
export function readZipEntries(zipBuffer: Buffer, limits: ZipLimits = {}): ZipEntryData[] {
  const maxEntries = limits.maxEntries ?? DEFAULT_ZIP_LIMITS.maxEntries;
  const maxEntryBytes = limits.maxEntryBytes ?? DEFAULT_ZIP_LIMITS.maxEntryBytes;
  const maxTotalBytes = limits.maxTotalBytes ?? DEFAULT_ZIP_LIMITS.maxTotalBytes;

  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new Error('Это не ZIP-архив или файл повреждён.');
  }

  const eocdPos = findEocd(zipBuffer);
  const totalEntries = zipBuffer.readUInt16LE(eocdPos + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdPos + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdPos + 16);

  if (totalEntries > maxEntries) {
    throw new Error(`Слишком много файлов в архиве (${totalEntries} > ${maxEntries}).`);
  }
  if (cdOffset + cdSize > zipBuffer.length) {
    throw new Error('Повреждённый ZIP-архив: некорректное смещение каталога.');
  }

  const results: ZipEntryData[] = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > zipBuffer.length) {
      throw new Error('Повреждённый ZIP-архив: неожиданный конец каталога.');
    }
    const sig = zipBuffer.readUInt32LE(cursor);
    if (sig !== 0x02014b50) {
      throw new Error('Повреждённый ZIP-архив: неверная сигнатура записи каталога.');
    }

    const method = zipBuffer.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > zipBuffer.length) {
      throw new Error('Повреждённый ZIP-архив: усечённое имя файла.');
    }
    const rawName = zipBuffer.subarray(nameStart, nameEnd).toString('utf8');
    cursor = nameEnd + extraLen + commentLen;

    const safeName = validateZipEntryPath(rawName);
    if (safeName.endsWith('/')) {
      continue;
    }

    if (uncompressedSize > maxEntryBytes) {
      throw new Error(`Файл в архиве превышает допустимый размер (${safeName}).`);
    }

    if (localHeaderOffset + 30 > zipBuffer.length) {
      throw new Error('Повреждённый ZIP-архив: некорректное смещение файла.');
    }
    if (zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Повреждённый ZIP-архив: неверная сигнатура локального заголовка.');
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBuffer.length) {
      throw new Error(`Повреждённый ZIP-архив: усечённые данные (${safeName}).`);
    }

    const compressedData = zipBuffer.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      if (compressedData.length > maxEntryBytes) {
        throw new Error(`Файл в архиве превышает допустимый размер (${safeName}).`);
      }
      data = Buffer.from(compressedData);
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(compressedData, { maxOutputLength: maxEntryBytes });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('maxOutputLength') || msg.includes('ERR_BUFFER_TOO_LARGE')) {
          throw new Error(`Файл в архиве превышает допустимый размер (${safeName}).`);
        }
        throw new Error(`Ошибка распаковки файла в архиве (${safeName}).`);
      }
    } else {
      throw new Error(`Неподдерживаемый метод сжатия ZIP (${method}) для файла ${safeName}.`);
    }

    totalUncompressed += data.length;
    if (totalUncompressed > maxTotalBytes) {
      throw new Error('Архив превышает максимальный допустимый распакованный размер.');
    }

    if (crc32(data) !== expectedCrc) {
      throw new Error(`Нарушена контрольная сумма файла в архиве (${safeName}).`);
    }

    results.push({
      name: safeName,
      data,
      method,
      compressedSize,
      uncompressedSize: data.length,
      crc32: expectedCrc,
    });
  }

  return results;
}

/** Atomically writes bytes to `targetPath` via a sibling temporary file + rename. */
export function writeFileAtomic(targetPath: string, data: Buffer): void {
  const resolved = path.resolve(targetPath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(resolved)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, data);
    renameSyncRetry(tmpPath, resolved);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}
