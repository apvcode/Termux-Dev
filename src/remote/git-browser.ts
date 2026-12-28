import { execFile } from 'child_process';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { promisify } from 'util';
import { isCredentialStore, isSecretFile } from '../permissions/guard.js';

const execFileAsync = promisify(execFile);

const GIT_MAX_BUFFER = 32 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const NETWORK_TIMEOUT_MS = 90_000;
const SCAN_MAX_DEPTH = 4;
const SCAN_MAX_DIRS = 5_000;
const SCAN_MAX_REPOS = 40;
const SCAN_CONCURRENCY = 6;
const MAX_STATUS_FILES = 2_000;
const MAX_PATCH_FILE_BYTES = 200 * 1024;
const MAX_PATCH_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_DIR_ENTRIES = 3_000;
const MAX_TEXT_READ_BYTES = 1.5 * 1024 * 1024;
const MAX_LARGE_PREVIEW_BYTES = 256 * 1024;
const MAX_IMAGE_READ_BYTES = 8 * 1024 * 1024;

const SKIP_SCAN_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'target',
  '.gradle',
  'vendor',
  'venv',
  '.venv',
  '__pycache__',
]);

const IMAGE_MIMES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

const HASH_RE = /^[0-9a-f]{4,40}$/i;

export interface RepoSummary {
  path: string;
  name: string;
  rel: string;
  branch: string;
  ahead: number;
  behind: number;
  changed: number;
  upstream: string | null;
}

export interface RepoStatusFile {
  path: string;
  origPath?: string;
  x: string;
  y: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface RepoStatusResult {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: RepoStatusFile[];
  truncated: boolean;
}

export interface RepoCommitSummary {
  hash: string;
  short: string;
  author: string;
  email: string;
  time: number;
  parents: string[];
  subject: string;
  files: number;
  added: number;
  removed: number;
}

export interface RepoLogResult {
  commits: RepoCommitSummary[];
  hasMore: boolean;
}

export interface CommitFileChange {
  path: string;
  origPath?: string;
  status: string;
  added: number;
  removed: number;
  binary: boolean;
  patch: string;
  truncated?: boolean;
}

export interface CommitShowResult {
  hash: string;
  short: string;
  author: string;
  email: string;
  time: number;
  parents: string[];
  subject: string;
  body: string;
  files: CommitFileChange[];
  truncated: boolean;
}

export interface DirEntry {
  name: string;
  rel: string;
  dir: boolean;
  size: number;
}

export interface ListDirResult {
  rel: string;
  entries: DirEntry[];
  truncated: boolean;
}

export type ReadFileResult =
  | { kind: 'text'; text: string; size: number }
  | { kind: 'image'; mime: string; base64: string; size: number }
  | { kind: 'large'; size: number; text: string }
  | { kind: 'binary'; size: number };

export function isInside(root: string, target: string): boolean {
  const absRoot = path.resolve(root);
  const absTarget = path.resolve(target);
  const rel = path.relative(absRoot, absTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function inside(root: string, rel: string): string {
  const absRoot = path.resolve(root);
  const absTarget = path.resolve(absRoot, rel || '.');
  const check = path.relative(absRoot, absTarget);
  if (check.startsWith('..') || path.isAbsolute(check)) {
    throw new Error(`Path escapes root: ${rel}`);
  }
  return absTarget;
}

function assertRealInside(root: string, target: string): string {
  const realRoot = fsSync.realpathSync(root);
  const realTarget = fsSync.realpathSync(target);
  if (!isInside(realRoot, realTarget)) {
    throw new Error(`Path escapes root: ${target}`);
  }
  return realTarget;
}

async function runGit(
  cwd: string,
  args: string[],
  timeout = DEFAULT_TIMEOUT_MS,
): Promise<{ stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync('git', ['-c', 'core.quotepath=off', ...args], {
      cwd,
      timeout,
      maxBuffer: GIT_MAX_BUFFER,
      windowsHide: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_OPTIONAL_LOCKS: '0',
        LC_ALL: 'C',
      },
    });
    return { stdout: res.stdout, stderr: res.stderr };
  } catch (err: any) {
    const stderr = typeof err?.stderr === 'string' ? err.stderr.trim() : '';
    const message = stderr || err?.message || String(err);
    throw new Error(message);
  }
}

function isNoHeadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /does not have any commits yet|unknown revision|bad default revision|ambiguous argument 'HEAD'|could not resolve '?HEAD'?|failed to resolve '?HEAD'?/i.test(msg);
}

async function hasGitMarker(dir: string): Promise<boolean> {
  try {
    await fs.stat(path.join(dir, '.git'));
    return true;
  } catch {
    return false;
  }
}

function parsePorcelainV2Header(lines: string[]): {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  changed: number;
} {
  let branch = 'HEAD';
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  let changed = 0;
  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith('# branch.head ')) {
      branch = line.slice('# branch.head '.length).trim() || 'HEAD';
    } else if (line.startsWith('# branch.upstream ')) {
      upstream = line.slice('# branch.upstream '.length).trim() || null;
    } else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+)\s+-(\d+)/.exec(line);
      if (m) {
        ahead = Number(m[1]) || 0;
        behind = Number(m[2]) || 0;
      }
    } else if (!line.startsWith('#')) {
      changed++;
    }
  }
  return { branch, upstream, ahead, behind, changed };
}

async function summarizeRepo(repoPath: string, root: string): Promise<RepoSummary | null> {
  try {
    const { stdout } = await runGit(repoPath, ['status', '--porcelain=v2', '--branch']);
    const parsed = parsePorcelainV2Header(stdout.split(/\r?\n/));
    const relRaw = path.relative(path.resolve(root), path.resolve(repoPath));
    const rel = relRaw === '' ? '.' : relRaw.split(path.sep).join('/');
    return {
      path: path.resolve(repoPath),
      name: path.basename(repoPath),
      rel,
      branch: parsed.branch,
      ahead: parsed.ahead,
      behind: parsed.behind,
      changed: parsed.changed,
      upstream: parsed.upstream,
    };
  } catch {
    return null;
  }
}

export async function scanRepos(root: string): Promise<RepoSummary[]> {
  const absRoot = path.resolve(root);
  const foundMap = new Map<string, string>();
  const addFound = (p: string) => {
    const abs = path.resolve(p);
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    if (!foundMap.has(key)) foundMap.set(key, abs);
  };

  try {
    const { stdout } = await runGit(absRoot, ['rev-parse', '--show-toplevel']);
    const top = stdout.trim();
    if (top) addFound(top);
  } catch {
    // root is not inside a git repo
  }

  const queue: Array<{ dir: string; depth: number }> = [{ dir: absRoot, depth: 0 }];
  let visited = 0;

  while (queue.length > 0 && visited < SCAN_MAX_DIRS && foundMap.size < SCAN_MAX_REPOS) {
    const current = queue.shift()!;
    visited++;

    if (current.depth > 0 && (await hasGitMarker(current.dir))) {
      addFound(current.dir);
    }

    if (current.depth >= SCAN_MAX_DEPTH) continue;

    let entries: import('fs').Dirent[];
    try {
      entries = await fs.readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || SKIP_SCAN_DIRS.has(entry.name)) continue;
      queue.push({ dir: path.join(current.dir, entry.name), depth: current.depth + 1 });
    }
  }

  const paths = [...foundMap.values()].slice(0, SCAN_MAX_REPOS);
  const results: RepoSummary[] = [];

  for (let i = 0; i < paths.length; i += SCAN_CONCURRENCY) {
    const chunk = paths.slice(i, i + SCAN_CONCURRENCY);
    const summaries = await Promise.all(chunk.map((p) => summarizeRepo(p, absRoot)));
    for (const s of summaries) {
      if (s) results.push(s);
    }
  }

  results.sort((a, b) => {
    if (a.rel === '.') return -1;
    if (b.rel === '.') return 1;
    return a.rel.localeCompare(b.rel, undefined, { numeric: true });
  });

  return results;
}

export async function repoStatus(repo: string): Promise<RepoStatusResult> {
  const { stdout } = await runGit(repo, [
    'status',
    '--porcelain=v2',
    '--branch',
    '-z',
    '--untracked-files=all',
  ]);

  let branch = 'HEAD';
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  const files: RepoStatusFile[] = [];
  let truncated = false;

  const tokens = stdout.split('\0');
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i++];
    if (!tok) continue;

    if (tok.startsWith('# branch.head ')) {
      branch = tok.slice('# branch.head '.length).trim() || 'HEAD';
    } else if (tok.startsWith('# branch.upstream ')) {
      upstream = tok.slice('# branch.upstream '.length).trim() || null;
    } else if (tok.startsWith('# branch.ab ')) {
      const m = /\+(\d+)\s+-(\d+)/.exec(tok);
      if (m) {
        ahead = Number(m[1]) || 0;
        behind = Number(m[2]) || 0;
      }
    } else if (tok.startsWith('1 ')) {
      // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      const parts = tok.split(' ');
      const xy = parts[1] || '..';
      const filePath = parts.slice(8).join(' ');
      const x = xy[0] || '.';
      const y = xy[1] || '.';
      if (files.length < MAX_STATUS_FILES) {
        files.push({
          path: filePath,
          x,
          y,
          staged: x !== '.',
          unstaged: y !== '.',
          untracked: false,
          conflicted: false,
        });
      } else {
        truncated = true;
      }
    } else if (tok.startsWith('2 ')) {
      // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
      const parts = tok.split(' ');
      const xy = parts[1] || '..';
      const filePath = parts.slice(9).join(' ');
      const origPath = tokens[i++] || undefined;
      const x = xy[0] || '.';
      const y = xy[1] || '.';
      if (files.length < MAX_STATUS_FILES) {
        files.push({
          path: filePath,
          origPath,
          x,
          y,
          staged: x !== '.',
          unstaged: y !== '.',
          untracked: false,
          conflicted: false,
        });
      } else {
        truncated = true;
      }
    } else if (tok.startsWith('u ')) {
      // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
      const parts = tok.split(' ');
      const xy = parts[1] || 'UU';
      const filePath = parts.slice(10).join(' ');
      if (files.length < MAX_STATUS_FILES) {
        files.push({
          path: filePath,
          x: xy[0] || 'U',
          y: xy[1] || 'U',
          staged: false,
          unstaged: true,
          untracked: false,
          conflicted: true,
        });
      } else {
        truncated = true;
      }
    } else if (tok.startsWith('? ')) {
      const filePath = tok.slice(2);
      if (files.length < MAX_STATUS_FILES) {
        files.push({
          path: filePath,
          x: '?',
          y: '?',
          staged: false,
          unstaged: true,
          untracked: true,
          conflicted: false,
        });
      } else {
        truncated = true;
      }
    }
  }

  return { branch, upstream, ahead, behind, files, truncated };
}

export async function repoLog(
  repo: string,
  opts: { skip?: number; limit?: number; file?: string } = {},
): Promise<RepoLogResult> {
  const skip = Math.max(0, Math.floor(Number(opts.skip) || 0));
  const limit = Math.max(1, Math.min(200, Math.floor(Number(opts.limit) || 60)));
  const args = [
    'log',
    '--date-order',
    '--format=%x1e%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%P%x1f%s%x1f',
    '--shortstat',
    '--skip',
    String(skip),
    '-n',
    String(limit + 1),
  ];
  if (opts.file) {
    inside(repo, opts.file);
    args.push('--', opts.file);
  }

  let stdout = '';
  try {
    ({ stdout } = await runGit(repo, args));
  } catch (err) {
    if (isNoHeadError(err)) return { commits: [], hasMore: false };
    throw err;
  }

  const rawEntries = stdout.split('\x1e').filter((s) => s.trim().length > 0);
  const commits: RepoCommitSummary[] = [];

  for (const entry of rawEntries) {
    const fields = entry.split('\x1f');
    if (fields.length < 7) continue;
    const hash = fields[0].trim();
    const short = fields[1].trim();
    const author = fields[2];
    const email = fields[3];
    const time = (Number(fields[4]) || 0) * 1000;
    const parents = fields[5].trim() ? fields[5].trim().split(/\s+/) : [];
    const subject = fields[6];
    const rest = fields.slice(7).join(' ');

    let files = 0;
    let added = 0;
    let removed = 0;
    const fm = /(\d+)\s+files?\s+changed/.exec(rest);
    if (fm) files = Number(fm[1]) || 0;
    const im = /(\d+)\s+insertions?\(\+\)/.exec(rest);
    if (im) added = Number(im[1]) || 0;
    const dm = /(\d+)\s+deletions?\(-\)/.exec(rest);
    if (dm) removed = Number(dm[1]) || 0;

    commits.push({
      hash,
      short,
      author,
      email,
      time,
      parents,
      subject,
      files,
      added,
      removed,
    });
  }

  const hasMore = commits.length > limit;
  if (hasMore) commits.length = limit;

  return { commits, hasMore };
}

function unquotePatchPath(raw: string): string {
  return raw.replace(/^[ab]\//, '');
}

function splitPatchesByFile(rawPatch: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!rawPatch) return map;
  const parts = rawPatch.split(/^diff --git /m);
  for (const part of parts) {
    if (!part.trim()) continue;
    const chunk = `diff --git ${part}`;
    const firstLineEnd = chunk.indexOf('\n');
    const firstLine = firstLineEnd >= 0 ? chunk.slice(0, firstLineEnd) : chunk;

    let filePath = '';
    const m = /^diff --git a\/(.+) b\/(.+)$/.exec(firstLine);
    if (m) {
      filePath = m[2];
    } else {
      const plusMatch = /^\+\+\+ b\/(.+)$/m.exec(chunk);
      if (plusMatch) {
        filePath = plusMatch[1];
      } else {
        const minusMatch = /^--- a\/(.+)$/m.exec(chunk);
        if (minusMatch) filePath = minusMatch[1];
      }
    }
    if (filePath) {
      map.set(unquotePatchPath(filePath), chunk);
    }
  }
  return map;
}

export async function commitShow(repo: string, hash: string): Promise<CommitShowResult> {
  const cleanHash = String(hash || '').trim();
  if (!HASH_RE.test(cleanHash)) {
    throw new Error(`Invalid commit hash: ${cleanHash}`);
  }

  const metaRes = await runGit(repo, [
    'show',
    '-s',
    '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%P%x1f%s%x1f%B',
    cleanHash,
  ]);
  const metaFields = metaRes.stdout.split('\x1f');
  const fullHash = (metaFields[0] || cleanHash).trim();
  const short = (metaFields[1] || cleanHash.slice(0, 7)).trim();
  const author = metaFields[2] || '';
  const email = metaFields[3] || '';
  const time = (Number(metaFields[4]) || 0) * 1000;
  const parents = (metaFields[5] || '').trim() ? metaFields[5].trim().split(/\s+/) : [];
  const subject = metaFields[6] || '';
  const body = (metaFields.slice(7).join('\x1f') || '').trim();

  const [numstatRes, statusRes, patchRes] = await Promise.all([
    runGit(repo, ['show', '--numstat', '--format=', '-M', cleanHash]),
    runGit(repo, ['show', '--name-status', '--format=', '-M', cleanHash]),
    runGit(repo, ['show', '--format=', '--patch', '--no-color', '-M', cleanHash]),
  ]);

  const statusMap = new Map<string, { status: string; origPath?: string }>();
  for (const line of statusRes.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cols = line.split('\t');
    const st = cols[0] || 'M';
    if ((st.startsWith('R') || st.startsWith('C')) && cols.length >= 3) {
      statusMap.set(cols[2], { status: st[0], origPath: cols[1] });
    } else if (cols.length >= 2) {
      statusMap.set(cols[1], { status: st[0] });
    }
  }

  const patchMap = splitPatchesByFile(patchRes.stdout);
  const files: CommitFileChange[] = [];
  let totalBytes = 0;
  let totalTruncated = false;

  for (const line of numstatRes.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cols = line.split('\t');
    if (cols.length < 3) continue;
    const addRaw = cols[0];
    const delRaw = cols[1];
    const filePath = cols.slice(2).join('\t');
    // Git numstat renames can look like "old => new" or "prefix/{old => new}/suffix"
    let lookupPath = filePath;
    if (filePath.includes(' => ')) {
      const brace = /^(.*)\{.* => (.*)\}(.*)$/.exec(filePath);
      if (brace) {
        lookupPath = `${brace[1]}${brace[2]}${brace[3]}`.replace(/\/+/g, '/');
      } else {
        const parts = filePath.split(' => ');
        lookupPath = parts[parts.length - 1];
      }
    }

    const binary = addRaw === '-' && delRaw === '-';
    const added = binary ? 0 : Number(addRaw) || 0;
    const removed = binary ? 0 : Number(delRaw) || 0;
    const stInfo = statusMap.get(lookupPath) || statusMap.get(filePath) || { status: 'M' };

    let patch = binary ? '' : patchMap.get(lookupPath) || patchMap.get(filePath) || '';
    let fileTruncated = false;

    if (!binary && patch) {
      const byteLen = Buffer.byteLength(patch, 'utf8');
      if (totalBytes >= MAX_PATCH_TOTAL_BYTES) {
        patch = '';
        fileTruncated = true;
        totalTruncated = true;
      } else if (byteLen > MAX_PATCH_FILE_BYTES) {
        patch = Buffer.from(patch, 'utf8').subarray(0, MAX_PATCH_FILE_BYTES).toString('utf8');
        fileTruncated = true;
        totalTruncated = true;
      } else if (totalBytes + byteLen > MAX_PATCH_TOTAL_BYTES) {
        const remain = MAX_PATCH_TOTAL_BYTES - totalBytes;
        patch = Buffer.from(patch, 'utf8').subarray(0, remain).toString('utf8');
        fileTruncated = true;
        totalTruncated = true;
      }
      totalBytes += Buffer.byteLength(patch, 'utf8');
    }

    files.push({
      path: lookupPath,
      origPath: stInfo.origPath,
      status: stInfo.status,
      added,
      removed,
      binary,
      patch,
      ...(fileTruncated ? { truncated: true } : {}),
    });
  }

  return {
    hash: fullHash,
    short,
    author,
    email,
    time,
    parents,
    subject,
    body,
    files,
    truncated: totalTruncated,
  };
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sample = buf.subarray(0, 8192);
  return sample.includes(0);
}

export async function workingDiff(
  repo: string,
  file: string,
  staged: boolean,
  opts?: { trusted?: boolean },
): Promise<string> {
  const absFile = inside(repo, file);
  let realFile: string | null = null;
  if (fsSync.existsSync(absFile)) {
    realFile = assertRealInside(repo, absFile);
    if (!opts?.trusted && (isCredentialStore(realFile) || isSecretFile(realFile))) {
      throw new Error('A secret file cannot be read remotely.');
    }
  } else if (!opts?.trusted && (isCredentialStore(absFile) || isSecretFile(absFile))) {
    throw new Error('A secret file cannot be read remotely.');
  }
  const args = ['diff'];
  if (staged) args.push('--cached');
  args.push('--no-color', '-M', '--', file);
  const { stdout } = await runGit(repo, args);
  if (stdout.length > 0) {
    if (Buffer.byteLength(stdout, 'utf8') > MAX_PATCH_FILE_BYTES) {
      return (
        Buffer.from(stdout, 'utf8').subarray(0, MAX_PATCH_FILE_BYTES).toString('utf8') +
        '\n... (truncated)'
      );
    }
    return stdout;
  }

  // If no diff and not staged, check if the file is untracked and render a synthetic all-added patch
  if (!staged) {
    try {
      const { stdout: statusOut } = await runGit(repo, ['status', '--porcelain=v1', '--', file]);
      if (statusOut.trim().startsWith('??')) {
        const targetFile = realFile ?? assertRealInside(repo, absFile);
        const stat = await fs.stat(targetFile);
        if (!stat.isFile()) return '';
        const fd = await fs.open(targetFile, 'r');
        try {
          const readLen = Math.min(stat.size, MAX_PATCH_FILE_BYTES);
          const buf = Buffer.alloc(readLen);
          const { bytesRead } = await fd.read(buf, 0, readLen, 0);
          const slice = buf.subarray(0, bytesRead);
          if (isBinaryBuffer(slice)) {
            return `diff --git a/${file} b/${file}\nnew file mode 100644\nBinary file (${stat.size} bytes)\n`;
          }
          const text = slice.toString('utf8');
          const lines = text.split('\n');
          if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
          const body = lines.map((l) => `+${l}`).join('\n');
          const truncNote = stat.size > MAX_PATCH_FILE_BYTES ? '\n... (truncated)' : '';
          return `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${body}${truncNote}\n`;
        } finally {
          await fd.close();
        }
      }
    } catch {
      // fall through to empty diff
    }
  }

  return '';
}

export async function stage(repo: string, paths: string[]): Promise<void> {
  const clean = paths.filter((p) => typeof p === 'string' && p.length > 0);
  if (clean.length === 0) return;
  for (const p of clean) inside(repo, p);
  await runGit(repo, ['add', '--', ...clean]);
}

export async function unstage(repo: string, paths: string[]): Promise<void> {
  const clean = paths.filter((p) => typeof p === 'string' && p.length > 0);
  if (clean.length === 0) return;
  for (const p of clean) inside(repo, p);
  try {
    await runGit(repo, ['restore', '--staged', '--', ...clean]);
  } catch (err) {
    if (isNoHeadError(err) || /could not resolve HEAD|failed to resolve 'HEAD'/i.test(String(err))) {
      await runGit(repo, ['rm', '--cached', '-r', '--', ...clean]);
      return;
    }
    throw err;
  }
}

export async function stageAll(repo: string): Promise<void> {
  await runGit(repo, ['add', '-A']);
}

export async function unstageAll(repo: string): Promise<void> {
  try {
    await runGit(repo, ['reset', '-q']);
  } catch (err) {
    if (isNoHeadError(err)) {
      await runGit(repo, ['rm', '--cached', '-r', '-q', '.']);
      return;
    }
    throw err;
  }
}

export async function commit(repo: string, message: string): Promise<{ hash: string }> {
  const msg = String(message ?? '').trim();
  if (!msg) throw new Error('Commit message cannot be empty.');
  await runGit(repo, ['commit', '-m', msg]);
  const { stdout } = await runGit(repo, ['rev-parse', '--short', 'HEAD']);
  return { hash: stdout.trim() };
}

export async function push(repo: string): Promise<{ output: string }> {
  let hasUpstream = false;
  try {
    await runGit(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    hasUpstream = true;
  } catch {
    hasUpstream = false;
  }
  const args = hasUpstream ? ['push'] : ['push', '-u', 'origin', 'HEAD'];
  const { stdout, stderr } = await runGit(repo, args, NETWORK_TIMEOUT_MS);
  return { output: [stdout.trim(), stderr.trim()].filter(Boolean).join('\n') };
}

export async function pull(repo: string): Promise<{ output: string }> {
  const { stdout, stderr } = await runGit(repo, ['pull', '--ff-only'], NETWORK_TIMEOUT_MS);
  return { output: [stdout.trim(), stderr.trim()].filter(Boolean).join('\n') };
}

export async function fetch(repo: string): Promise<{ output: string }> {
  const { stdout, stderr } = await runGit(repo, ['fetch', '--prune'], NETWORK_TIMEOUT_MS);
  return { output: [stdout.trim(), stderr.trim()].filter(Boolean).join('\n') };
}

export async function init(dir: string): Promise<{ path: string }> {
  const absDir = path.resolve(dir);
  await runGit(absDir, ['init']);
  return { path: absDir };
}

export async function listDir(root: string, rel = '', opts?: { trusted?: boolean }): Promise<ListDirResult> {
  const absRoot = path.resolve(root);
  const absDir = inside(absRoot, rel);
  const realDir = assertRealInside(absRoot, absDir);
  if (!opts?.trusted && isCredentialStore(realDir)) {
    throw new Error('Access to credential store is not allowed.');
  }
  const normRel = path.relative(absRoot, absDir).split(path.sep).join('/');

  const dirents = await fs.readdir(realDir, { withFileTypes: true });
  const visible = dirents.filter((d) => d.name !== '.git');

  const entries: DirEntry[] = [];
  let truncated = false;

  for (const d of visible) {
    if (entries.length >= MAX_DIR_ENTRIES) {
      truncated = true;
      break;
    }
    const entryPath = path.join(realDir, d.name);
    if (!opts?.trusted) {
      const realEntry = (() => { try { return fsSync.realpathSync(entryPath); } catch { return entryPath; } })();
      if (isCredentialStore(realEntry) || isSecretFile(realEntry)) continue;
    }
    const entryRel = normRel ? `${normRel}/${d.name}` : d.name;
    let isDir = d.isDirectory();
    let size = 0;
    try {
      const st = await fs.stat(entryPath);
      isDir = st.isDirectory();
      size = isDir ? 0 : st.size;
    } catch {
      // broken symlink or permission issue: keep dirent type
    }
    entries.push({
      name: d.name,
      rel: entryRel,
      dir: isDir,
      size,
    });
  }

  entries.sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });

  return { rel: normRel, entries, truncated };
}

export async function readFile(root: string, rel: string, opts?: { trusted?: boolean }): Promise<ReadFileResult> {
  const absFile = inside(root, rel);
  const realFile = assertRealInside(root, absFile);
  if (!opts?.trusted && (isCredentialStore(realFile) || isSecretFile(realFile))) {
    throw new Error('A secret file cannot be read remotely.');
  }
  const stat = await fs.stat(realFile);
  if (!stat.isFile()) {
    throw new Error(`Not a file: ${rel}`);
  }

  const ext = path.extname(realFile).toLowerCase();
  const mime = IMAGE_MIMES[ext];
  if (mime && stat.size <= MAX_IMAGE_READ_BYTES) {
    // Allow svg only if not huge; serve as base64 image too
    const buf = await fs.readFile(realFile);
    return {
      kind: 'image',
      mime,
      base64: buf.toString('base64'),
      size: stat.size,
    };
  }

  if (stat.size <= MAX_TEXT_READ_BYTES) {
    const buf = await fs.readFile(realFile);
    if (isBinaryBuffer(buf)) {
      return { kind: 'binary', size: stat.size };
    }
    return { kind: 'text', text: buf.toString('utf8'), size: stat.size };
  }

  // Larger file: read preview slice to check if text or binary
  const fd = await fs.open(realFile, 'r');
  try {
    const previewLen = Math.min(stat.size, MAX_LARGE_PREVIEW_BYTES);
    const buf = Buffer.alloc(previewLen);
    const { bytesRead } = await fd.read(buf, 0, previewLen, 0);
    const slice = buf.subarray(0, bytesRead);
    if (isBinaryBuffer(slice)) {
      return { kind: 'binary', size: stat.size };
    }
    return { kind: 'large', size: stat.size, text: slice.toString('utf8') };
  } finally {
    await fd.close();
  }
}
