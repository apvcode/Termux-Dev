import { execFileSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const binDir = path.join(desktopDir, 'src-tauri', 'binaries');
const NODE_VERSION = process.env.DEVX_PORTABLE_NODE_VERSION || 'v22.14.0';

function currentTriple() {
  const p = process.platform;
  const a = process.arch;
  if (p === 'linux' && a === 'x64') return 'x86_64-unknown-linux-gnu';
  if (p === 'linux' && a === 'arm64') return 'aarch64-unknown-linux-gnu';
  if (p === 'win32' && a === 'x64') return 'x86_64-pc-windows-msvc';
  if (p === 'win32' && a === 'arm64') return 'aarch64-pc-windows-msvc';
  if (p === 'darwin' && a === 'arm64') return 'aarch64-apple-darwin';
  if (p === 'darwin' && a === 'x64') return 'x86_64-apple-darwin';
  throw new Error(`Unsupported host platform/arch: ${p}/${a}`);
}

function archiveSpec(triple) {
  switch (triple) {
    case 'x86_64-unknown-linux-gnu':
      return { file: `node-${NODE_VERSION}-linux-x64.tar.xz`, kind: 'tar.xz', inner: `node-${NODE_VERSION}-linux-x64/bin/node`, ext: '' };
    case 'aarch64-unknown-linux-gnu':
      return { file: `node-${NODE_VERSION}-linux-arm64.tar.xz`, kind: 'tar.xz', inner: `node-${NODE_VERSION}-linux-arm64/bin/node`, ext: '' };
    case 'x86_64-pc-windows-msvc':
    case 'x86_64-pc-windows-gnu':
      return { file: `node-${NODE_VERSION}-win-x64.zip`, kind: 'zip', inner: `node-${NODE_VERSION}-win-x64/node.exe`, ext: '.exe' };
    case 'aarch64-pc-windows-msvc':
      return { file: `node-${NODE_VERSION}-win-arm64.zip`, kind: 'zip', inner: `node-${NODE_VERSION}-win-arm64/node.exe`, ext: '.exe' };
    case 'aarch64-apple-darwin':
      return { file: `node-${NODE_VERSION}-darwin-arm64.tar.gz`, kind: 'tar.gz', inner: `node-${NODE_VERSION}-darwin-arm64/bin/node`, ext: '' };
    case 'x86_64-apple-darwin':
      return { file: `node-${NODE_VERSION}-darwin-x64.tar.gz`, kind: 'tar.gz', inner: `node-${NODE_VERSION}-darwin-x64/bin/node`, ext: '' };
    default:
      throw new Error(`Unsupported target triple: ${triple}`);
  }
}

const args = process.argv.slice(2);
const useSystem = args.includes('--use-system-node');
const targetIdx = args.indexOf('--target');
const triple = targetIdx >= 0 && args[targetIdx + 1] ? args[targetIdx + 1] : currentTriple();
const isWin = triple.includes('windows');
const outFile = path.join(binDir, `node-${triple}${isWin ? '.exe' : ''}`);

fs.mkdirSync(binDir, { recursive: true });

if (useSystem) {
  const hostTriple = currentTriple();
  if (triple !== hostTriple) {
    console.error(`Refusing --use-system-node: requested target ${triple} does not match host ${hostTriple}.`);
    process.exit(1);
  }
  fs.copyFileSync(process.execPath, outFile);
  if (!isWin) fs.chmodSync(outFile, 0o755);
  console.log(`Copied system Node binary (${process.version}) -> ${outFile}`);
  process.exit(0);
}

const spec = archiveSpec(triple);
const baseUrl = `https://nodejs.org/dist/${NODE_VERSION}`;
const sumsRes = await fetch(`${baseUrl}/SHASUMS256.txt`);
if (!sumsRes.ok) throw new Error(`Failed to fetch SHASUMS256.txt: HTTP ${sumsRes.status}`);
const sumsText = await sumsRes.text();
const line = sumsText.split('\n').find((l) => l.trim().endsWith(`  ${spec.file}`));
if (!line) throw new Error(`Checksum for ${spec.file} not found in SHASUMS256.txt`);
const expectedSha = line.trim().split(/\s+/)[0];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-node-fetch-'));
try {
  const archivePath = path.join(tmpDir, spec.file);
  console.log(`Downloading ${baseUrl}/${spec.file}...`);
  const res = await fetch(`${baseUrl}/${spec.file}`);
  if (!res.ok) throw new Error(`Failed to download ${spec.file}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
  if (actualSha !== expectedSha) {
    throw new Error(`SHA-256 mismatch for ${spec.file}: expected ${expectedSha}, got ${actualSha}`);
  }
  fs.writeFileSync(archivePath, buf);

  if (spec.kind === 'tar.xz' || spec.kind === 'tar.gz') {
    const flags = spec.kind === 'tar.xz' ? '-xJf' : '-xzf';
    execFileSync('tar', [flags, archivePath, '-C', tmpDir, spec.inner]);
  } else {
    if (process.platform === 'win32') {
      const psQuote = (s) => `'${s.replace(/'/g, "''")}'`;
      execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Path ${psQuote(archivePath)} -DestinationPath ${psQuote(tmpDir)} -Force`]);
    } else {
      execFileSync('unzip', ['-q', archivePath, spec.inner, '-d', tmpDir]);
    }
  }
  const extracted = path.join(tmpDir, spec.inner);
  fs.copyFileSync(extracted, outFile);
  if (!isWin) fs.chmodSync(outFile, 0o755);
  console.log(`Installed portable Node ${NODE_VERSION} (${triple}) -> ${outFile}`);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
