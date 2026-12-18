export type RepoExplorerTab = 'changes' | 'history' | 'files';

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

export function statusBadgeInfo(
  file: Pick<RepoStatusFile, 'x' | 'y' | 'untracked' | 'conflicted'>,
  section: 'staged' | 'unstaged',
): { letter: string; tone: 'mod' | 'add' | 'del' | 'ren' | 'conflict' } {
  if (file.conflicted) return { letter: 'C', tone: 'conflict' };
  if (file.untracked) return { letter: 'U', tone: 'add' };
  const code = section === 'staged' ? file.x : file.y;
  const c = (code || 'M').toUpperCase();
  if (c === 'A') return { letter: 'A', tone: 'add' };
  if (c === 'D') return { letter: 'D', tone: 'del' };
  if (c === 'R') return { letter: 'R', tone: 'ren' };
  if (c === 'C') return { letter: 'C', tone: 'ren' };
  return { letter: c === '.' || c === ' ' ? 'M' : c, tone: 'mod' };
}

export function commitStatusTone(status: string): 'mod' | 'add' | 'del' | 'ren' {
  const c = (status || 'M').toUpperCase();
  if (c === 'A') return 'add';
  if (c === 'D') return 'del';
  if (c === 'R' || c === 'C') return 'ren';
  return 'mod';
}

export function splitFilePath(relPath: string): { name: string; dir: string } {
  const clean = relPath.replace(/\\/g, '/');
  const idx = clean.lastIndexOf('/');
  if (idx < 0) return { name: clean, dir: '' };
  return { name: clean.slice(idx + 1), dir: clean.slice(0, idx) };
}

export function formatRelativeTime(timestampMs: number, lang: string, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  const isRu = lang.toLowerCase().startsWith('ru') || lang.toLowerCase().startsWith('uk');

  try {
    if (diffSec < 60) {
      return isRu ? '\u0442\u043e\u043b\u044c\u043a\u043e \u0447\u0442\u043e' : 'just now';
    }
    const rtf = new Intl.RelativeTimeFormat(lang || 'en', { numeric: 'always', style: 'short' });
    const min = Math.floor(diffSec / 60);
    if (min < 60) return rtf.format(-min, 'minute');
    const hrs = Math.floor(min / 60);
    if (hrs < 24) return rtf.format(-hrs, 'hour');
    const days = Math.floor(hrs / 24);
    if (days < 30) return rtf.format(-days, 'day');
    const months = Math.floor(days / 30);
    if (months < 12) return rtf.format(-months, 'month');
    const years = Math.floor(days / 365);
    return rtf.format(-years, 'year');
  } catch {
    if (diffSec < 60) return 'just now';
    const min = Math.floor(diffSec / 60);
    if (min < 60) return `${min}m ago`;
    const hrs = Math.floor(min / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  }
}

export function formatAbsoluteTime(timestampMs: number, lang: string): string {
  try {
    return new Date(timestampMs).toLocaleString(lang || undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(timestampMs).toISOString();
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.floor(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const EXT_LANG_MAP: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  rs: 'rust',
  kt: 'kotlin',
  kts: 'kotlin',
  java: 'java',
  go: 'go',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  fish: 'bash',
  json: 'json',
  jsonc: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  xml: 'xml',
  html: 'xml',
  htm: 'xml',
  svg: 'xml',
  css: 'css',
  scss: 'scss',
  less: 'less',
  md: 'markdown',
  markdown: 'markdown',
  sql: 'sql',
  gradle: 'groovy',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  dart: 'dart',
  dockerfile: 'dockerfile',
  makefile: 'makefile',
};

export function languageForFilename(filename: string): string | null {
  const base = filename.split(/[\\/]/).pop()?.toLowerCase() || '';
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';
  const dot = base.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = base.slice(dot + 1);
  return EXT_LANG_MAP[ext] ?? ext;
}

export function buildStatusMap(files: RepoStatusFile[]): Map<string, RepoStatusFile> {
  const map = new Map<string, RepoStatusFile>();
  for (const f of files) {
    map.set(f.path, f);
  }
  return map;
}
