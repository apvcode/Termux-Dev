import crypto from 'crypto';
import zlib from 'zlib';

export interface VaultKeys {
  epoch: number;
  vaultId: string;
  kVaultAuth: Buffer;
  kData: Buffer;
  kBlobId: Buffer;
  kBlob: Buffer;
  kSecretsWrap: Buffer;
  kNotify: Buffer;
}

export interface PassphraseWrap {
  v: 1;
  rounds: number;
  saltB64: string;
  ivB64: string;
  ctB64: string;
  tagB64: string;
}

const MAGIC = Buffer.from('DXS1', 'ascii');
const FORMAT_VERSION = 0x01;
const FLAG_GZIP = 0x01;

export function generateSrk(): Buffer {
  return crypto.randomBytes(32);
}

export function deriveVaultKeys(srk: Buffer, epoch = 1): VaultKeys {
  if (srk.length !== 32) throw new Error('SRK must be 32 bytes');
  const salt = Buffer.from(`devx-sync-epoch-${epoch}`, 'utf8');
  const derive = (info: string) =>
    Buffer.from(crypto.hkdfSync('sha256', srk, salt, Buffer.from(info, 'utf8'), 32));

  const kVaultAuth = derive('devx-sync-v1/vault-auth');
  const vaultId = crypto.createHash('sha256').update(kVaultAuth).digest('hex').slice(0, 32);

  return {
    epoch,
    vaultId,
    kVaultAuth,
    kData: derive('devx-sync-v1/data'),
    kBlobId: derive('devx-sync-v1/blob-id'),
    kBlob: derive('devx-sync-v1/blob'),
    kSecretsWrap: derive('devx-sync-v1/secrets'),
    kNotify: derive('devx-sync-v1/notify'),
  };
}

export function opaqueId(kBlobId: Buffer, type: string, id: string): string {
  return crypto
    .createHmac('sha256', kBlobId)
    .update(`${type}:${id}`, 'utf8')
    .digest('hex')
    .slice(0, 32);
}

export function opaqueBlobId(kBlobId: Buffer, plainSha256: string): string {
  return crypto
    .createHmac('sha256', kBlobId)
    .update(plainSha256, 'utf8')
    .digest('hex')
    .slice(0, 32);
}

export function computeSas(vaultId: string, srk: Buffer): string {
  const hash = crypto
    .createHash('sha256')
    .update(Buffer.from(vaultId, 'utf8'))
    .update(srk)
    .digest();
  const num = hash.readUInt32BE(0) % 1_000_000;
  const s = num.toString().padStart(6, '0');
  return `${s.slice(0, 3)} ${s.slice(3)}`;
}

function deriveFileKey(
  domainKey: Buffer,
  fileSalt: Buffer,
  domainTag: string,
  epoch: number,
): Buffer {
  const epochBe = Buffer.alloc(4);
  epochBe.writeUInt32BE(epoch >>> 0, 0);
  const info = Buffer.concat([
    Buffer.from('devx-sync-v1', 'utf8'),
    Buffer.from(domainTag, 'utf8'),
    epochBe,
  ]);
  return Buffer.from(crypto.hkdfSync('sha256', domainKey, fileSalt, info, 32));
}

function buildAad(
  epoch: number,
  domainTag: string,
  targetPath: string,
  fileSalt: Buffer,
): Buffer {
  const epochBe = Buffer.alloc(4);
  epochBe.writeUInt32BE(epoch >>> 0, 0);
  return Buffer.concat([
    MAGIC,
    Buffer.from([FORMAT_VERSION]),
    epochBe,
    Buffer.from(domainTag, 'utf8'),
    Buffer.from(targetPath, 'utf8'),
    fileSalt,
  ]);
}

export function sealFile(opts: {
  key: Buffer;
  epoch: number;
  domainTag: string;
  targetPath: string;
  plaintext: Buffer;
  compress?: boolean;
  padMultiple?: number;
}): Buffer {
  const compress = opts.compress !== false;
  const padMultiple = Math.max(1, opts.padMultiple ?? 256);

  const body = compress ? zlib.gzipSync(opts.plaintext) : opts.plaintext;
  const flags = compress ? FLAG_GZIP : 0;

  const rawLen = 1 + 4 + body.length;
  const paddedLen =
    padMultiple > 1 ? Math.ceil(rawLen / padMultiple) * padMultiple : rawLen;
  const frame = Buffer.alloc(paddedLen);
  frame[0] = flags;
  frame.writeUInt32BE(body.length, 1);
  body.copy(frame, 5);

  const fileSalt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const fileKey = deriveFileKey(opts.key, fileSalt, opts.domainTag, opts.epoch);
  const aad = buildAad(opts.epoch, opts.domainTag, opts.targetPath, fileSalt);

  const cipher = crypto.createCipheriv('aes-256-gcm', fileKey, iv);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(frame), cipher.final()]);
  const tag = cipher.getAuthTag();

  const header = Buffer.alloc(9);
  MAGIC.copy(header, 0);
  header[4] = FORMAT_VERSION;
  header.writeUInt32BE(opts.epoch >>> 0, 5);

  return Buffer.concat([header, fileSalt, iv, ct, tag]);
}

export function openFile(opts: {
  key: Buffer;
  domainTag: string;
  targetPath: string;
  data: Buffer;
  expectedEpoch?: number;
}): { epoch: number; plaintext: Buffer } {
  const buf = opts.data;
  // Minimum size: header(9) + fileSalt(16) + iv(12) + innerHeader(5) + tag(16) = 58 bytes
  if (buf.length < 58) throw new Error('Encrypted file too short');
  if (!buf.subarray(0, 4).equals(MAGIC)) throw new Error('Invalid sync file magic');
  if (buf[4] !== FORMAT_VERSION) throw new Error(`Unsupported sync file version: ${buf[4]}`);

  const epoch = buf.readUInt32BE(5);
  if (opts.expectedEpoch !== undefined && epoch !== opts.expectedEpoch) {
    throw new Error(`Epoch mismatch: expected ${opts.expectedEpoch}, got ${epoch}`);
  }

  const fileSalt = buf.subarray(9, 25);
  const iv = buf.subarray(25, 37);
  const tag = buf.subarray(buf.length - 16);
  const ct = buf.subarray(37, buf.length - 16);

  const fileKey = deriveFileKey(opts.key, fileSalt, opts.domainTag, epoch);
  const aad = buildAad(epoch, opts.domainTag, opts.targetPath, fileSalt);

  const decipher = crypto.createDecipheriv('aes-256-gcm', fileKey, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  const frame = Buffer.concat([decipher.update(ct), decipher.final()]);

  if (frame.length < 5) throw new Error('Corrupt inner sync frame');
  const flags = frame[0];
  const bodyLen = frame.readUInt32BE(1);
  if (5 + bodyLen > frame.length) throw new Error('Invalid inner frame length');
  const body = frame.subarray(5, 5 + bodyLen);
  const plaintext = (flags & FLAG_GZIP) !== 0 ? zlib.gunzipSync(body) : Buffer.from(body);
  return { epoch, plaintext };
}

export function wrapSrkWithPassphrase(
  srk: Buffer,
  passphrase: string,
  rounds = 600_000,
): PassphraseWrap {
  if (srk.length !== 32) throw new Error('SRK must be 32 bytes');
  if (!passphrase) throw new Error('Passphrase is required');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(passphrase, salt, rounds, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('devx-sync-v1-recovery', 'utf8'));
  const ct = Buffer.concat([cipher.update(srk), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    rounds,
    saltB64: salt.toString('base64'),
    ivB64: iv.toString('base64'),
    ctB64: ct.toString('base64'),
    tagB64: tag.toString('base64'),
  };
}

export function unwrapSrkWithPassphrase(wrap: PassphraseWrap, passphrase: string): Buffer {
  if (!wrap || wrap.v !== 1) throw new Error('Unsupported recovery wrap format');
  const salt = Buffer.from(wrap.saltB64, 'base64');
  const iv = Buffer.from(wrap.ivB64, 'base64');
  const ct = Buffer.from(wrap.ctB64, 'base64');
  const tag = Buffer.from(wrap.tagB64, 'base64');
  const key = crypto.pbkdf2Sync(passphrase, salt, wrap.rounds, 32, 'sha256');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from('devx-sync-v1-recovery', 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}
