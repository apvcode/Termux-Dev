import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BACKUP_APP,
  IV_LEN,
  KDF_ROUNDS,
  LEGACY_KDF_ROUNDS,
  MANIFEST_ENTRY,
  SALT_LEN,
  SECRETS_ENTRY,
  TAG_LEN,
  buildManifest,
  buildZip,
  crc32,
  defaultBackupFilename,
  openSecrets,
  parseManifest,
  readZipEntries,
  sealSecrets,
  validateZipEntryPath,
  writeFileAtomic,
} from '../../src/serve/backup-archive.js';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-backup-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('backup-archive ZIP builder & parser', () => {
  it('round-trips stored and deflated entries including UTF-8 names and empty files', () => {
    const compressible = Buffer.from('hello devx backup! '.repeat(200), 'utf8');
    const tiny = Buffer.from('ok', 'utf8');
    const storedRaw = Buffer.from('do-not-compress-me-'.repeat(20), 'utf8');
    const empty = Buffer.alloc(0);

    const zip = buildZip(
      [
        { name: 'files/text.txt', data: compressible },
        { name: 'files/tiny.txt', data: tiny },
        { name: 'secrets.enc', data: storedRaw, compress: false },
        { name: 'files/empty.bin', data: empty },
        { name: 'files/заметка.md', data: Buffer.from('привет мир', 'utf8') },
      ],
      Date.UTC(2026, 4, 10, 12, 30, 0),
    );

    const entries = readZipEntries(zip);
    expect(entries).toHaveLength(5);

    const byName = new Map(entries.map((e) => [e.name, e]));
    expect(byName.get('files/text.txt')!.method).toBe(8);
    expect(byName.get('files/text.txt')!.data.equals(compressible)).toBe(true);
    expect(byName.get('files/text.txt')!.crc32).toBe(crc32(compressible));

    expect(byName.get('files/tiny.txt')!.method).toBe(0);
    expect(byName.get('files/tiny.txt')!.data.equals(tiny)).toBe(true);

    expect(byName.get('secrets.enc')!.method).toBe(0);
    expect(byName.get('secrets.enc')!.data.equals(storedRaw)).toBe(true);

    expect(byName.get('files/empty.bin')!.data.length).toBe(0);
    expect(byName.get('files/заметка.md')!.data.toString('utf8')).toBe('привет мир');
  });

  it('rejects path-traversal, absolute paths, backslashes, and NUL bytes', () => {
    expect(() => validateZipEntryPath('../evil')).toThrow();
    expect(() => validateZipEntryPath('files/../../evil')).toThrow();
    expect(() => validateZipEntryPath('/abs/path')).toThrow();
    expect(() => validateZipEntryPath('C:/windows/evil')).toThrow();
    expect(() => validateZipEntryPath('files\\evil.txt')).toThrow();
    expect(() => validateZipEntryPath('files/bad\0name')).toThrow();
    expect(() => validateZipEntryPath('')).toThrow();
    expect(validateZipEntryPath('files/desktop_backup.json')).toBe('files/desktop_backup.json');
  });

  it('enforces zip-bomb limits', () => {
    const zip = buildZip([
      { name: 'a.txt', data: Buffer.from('A'.repeat(1024)) },
      { name: 'b.txt', data: Buffer.from('B'.repeat(1024)) },
    ]);

    expect(() => readZipEntries(zip, { maxEntries: 1 })).toThrow(/Слишком много/);
    expect(() => readZipEntries(zip, { maxEntryBytes: 512 })).toThrow(/превышает/);
    expect(() => readZipEntries(zip, { maxTotalBytes: 1500 })).toThrow(/превышает/);
  });

  it('formats default filename as devx-backup-YYYY-MM-DD.zip', () => {
    const name = defaultBackupFilename(new Date(2026, 0, 5, 10, 0, 0).getTime());
    expect(name).toBe('devx-backup-2026-01-05.zip');
  });

  it('writes files atomically without leaving temp files', () => {
    const dir = makeTmpDir();
    const target = path.join(dir, 'nested', 'backup.zip');
    const data = Buffer.from('zip-bytes');
    writeFileAtomic(target, data);
    expect(fs.readFileSync(target).equals(data)).toBe(true);
    expect(fs.readdirSync(path.dirname(target))).toEqual(['backup.zip']);
  });
});

describe('backup-archive secrets.enc compatibility with Android Backup.kt', () => {
  it('uses exact layout salt(16) || iv(12) || ciphertext || gcmTag(16) with 600k rounds', () => {
    const vault = {
      secrets: { 'api_key:openai': 'sk-test-1234', 'api_key:openrouter': 'sk-or-5678' },
      files: { 'apk-signing-cert': Buffer.from('cert-bytes').toString('base64') },
    };
    const password = 'correct-horse-battery';
    const sealed = sealSecrets(vault, password, KDF_ROUNDS);

    const expectedPlain = Buffer.from(JSON.stringify(vault), 'utf8');
    expect(sealed.length).toBe(SALT_LEN + IV_LEN + expectedPlain.length + TAG_LEN);

    // Independently decrypt using raw Node crypto matching Android Backup.kt spec.
    const salt = sealed.subarray(0, SALT_LEN);
    const iv = sealed.subarray(SALT_LEN, SALT_LEN + IV_LEN);
    const tag = sealed.subarray(sealed.length - TAG_LEN);
    const ct = sealed.subarray(SALT_LEN + IV_LEN, sealed.length - TAG_LEN);
    const key = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, 600_000, 32, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const rawPlain = Buffer.concat([decipher.update(ct), decipher.final()]);
    expect(JSON.parse(rawPlain.toString('utf8'))).toEqual(vault);

    // And openSecrets round-trips cleanly.
    const opened = openSecrets(sealed, password, KDF_ROUNDS);
    expect(opened).toEqual(vault);
  });

  it('supports legacy 120k PBKDF2 rounds fallback', () => {
    const vault = { secrets: { 'api_key:anthropic': 'sk-ant-legacy' }, files: {} };
    const password = 'legacy-password';
    const sealed = sealSecrets(vault, password, LEGACY_KDF_ROUNDS);
    const opened = openSecrets(sealed, password); // defaults to LEGACY_KDF_ROUNDS
    expect(opened).toEqual(vault);
  });

  it('throws WRONG_PASSWORD on incorrect password and rejects short blocks', () => {
    const sealed = sealSecrets({ secrets: { k: 'v' }, files: {} }, 'right-pass', LEGACY_KDF_ROUNDS);
    expect(() => openSecrets(sealed, 'wrong-pass', LEGACY_KDF_ROUNDS)).toThrow(/WRONG_PASSWORD/);
    expect(() => openSecrets(Buffer.alloc(20), 'right-pass', LEGACY_KDF_ROUNDS)).toThrow();
    expect(() => sealSecrets({ secrets: {}, files: {} }, 'abc')).toThrow();
  });
});

describe('backup-archive manifest validation', () => {
  it('validates app === devx-android and defaults missing kdf.rounds to 120000', () => {
    const m = buildManifest('3.0.0', 1700000000000, true);
    expect(m).toEqual({
      app: BACKUP_APP,
      version: '3.0.0',
      at: 1700000000000,
      secrets: true,
      kdf: { name: 'pbkdf2-sha256', rounds: 600_000 },
    });

    const parsed = parseManifest(Buffer.from(JSON.stringify(m), 'utf8'));
    expect(parsed.kdf.rounds).toBe(600_000);

    const legacy = parseManifest(
      Buffer.from(JSON.stringify({ app: 'devx-android', version: '2.0.0', at: 123, secrets: true }), 'utf8'),
    );
    expect(legacy.kdf.rounds).toBe(LEGACY_KDF_ROUNDS);

    expect(() => parseManifest(Buffer.from(JSON.stringify({ app: 'other-app' }), 'utf8'))).toThrow();
    expect(() => parseManifest(Buffer.from('not-json', 'utf8'))).toThrow();
  });

  it('round-trips a full backup zip with manifest and secrets entry', () => {
    const manifest = buildManifest('3.0.0', 1700000000000, true);
    const sealed = sealSecrets({ secrets: { 'api_key:demo': 'secret-val' }, files: {} }, 'pass1234', LEGACY_KDF_ROUNDS);
    const zip = buildZip([
      { name: MANIFEST_ENTRY, data: Buffer.from(JSON.stringify(manifest), 'utf8') },
      { name: SECRETS_ENTRY, data: sealed, compress: false },
    ]);
    const map = new Map(readZipEntries(zip).map((e) => [e.name, e.data]));
    expect(parseManifest(map.get(MANIFEST_ENTRY)!).app).toBe('devx-android');
    expect(openSecrets(map.get(SECRETS_ENTRY)!, 'pass1234', LEGACY_KDF_ROUNDS).secrets).toEqual({
      'api_key:demo': 'secret-val',
    });
  });
});
