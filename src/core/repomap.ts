import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { listProjectFiles } from './file-list.js';

/**
 * The codebase map that goes into the system prompt: the project's files with their exported
 * symbols, compressed into a few thousand characters.
 *
 * Two things matter here. First, WHICH files get in: the map used to take the first 50 files the
 * file system returned, which on a project with generated skills meant 50 python scripts under
 * assets/ and not one line of the actual program. Paths are now scored by how much they are "the
 * code", and a git-based file list keeps build output and dependencies out. Second, how much of it
 * gets in: the budget is counted in characters, so the map cannot grow with the project.
 */

/** The main code of a project: what someone asking a question about it will need. */
const IMPORTANT_DIRS = new Map<string, number>([
  ['src', 12], ['lib', 10], ['app', 10], ['apps', 8], ['packages', 8], ['core', 8],
  ['server', 6], ['client', 6], ['backend', 6], ['frontend', 6], ['api', 5], ['cmd', 5],
  ['internal', 5], ['pkg', 4], ['components', 4], ['scripts', -2],
]);

/** Folders that are mostly generated, vendored or not the project's own code. */
const DEEMPHASIS_DIRS = new Map<string, number>([
  ['assets', -12], ['vendor', -20], ['third_party', -20], ['third-party', -20], ['external', -12],
  ['fixtures', -8], ['mocks', -8], ['examples', -6], ['example', -6], ['docs', -6], ['doc', -6],
  ['test', -6], ['tests', -6], ['__tests__', -6], ['spec', -6], ['e2e', -8],
  ['migrations', -6], ['generated', -12], ['gen', -8], ['dist', -20], ['build', -20],
  ['public', -4], ['static', -6], ['skills', -8], ['templates', -4], ['locales', -2],
]);

/** A file whose name says what it is: the entry points and the manifests. */
const IMPORTANT_FILES = new Map<string, number>([
  ['index.ts', 10], ['index.js', 10], ['main.ts', 10], ['main.js', 10], ['main.py', 8], ['__init__.py', 4],
  ['app.ts', 8], ['app.js', 8], ['server.ts', 8], ['server.js', 8], ['cli.ts', 8], ['cli.js', 8],
  ['package.json', 6], ['tsconfig.json', 4], ['pyproject.toml', 4], ['Cargo.toml', 4], ['go.mod', 4],
  ['types.ts', 10], ['constants.ts', 4], ['config.ts', 4], ['utils.ts', 3], ['helpers.ts', 3],
]);

const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rs', '.go', '.c', '.cpp', '.cc', '.h', '.hpp',
  '.java', '.kt', '.kts', '.rb', '.php', '.cs', '.swift', '.scala', '.lua', '.vue', '.svelte', '.dart',
]);

/**
 * Extensions that are only worth a little: headers are mostly includes and templates, so a folder
 * full of them (an SDK, a vendored dependency) should not outrank the project's own sources.
 */
const HEADER_EXTENSIONS = new Set(['.h', '.hpp']);

/** Characters of the map, header included: about 1100 tokens. */
export const REPO_MAP_CHAR_BUDGET = 4000;
export const REPO_MAP_MAX_FILES = 60;

const MAX_READ_BYTES = 256 * 1024;
const MAX_READ_LINES = 300;
const MAX_SYMBOLS_PER_FILE = 8;
const CACHE_TTL_MS = 60_000;

/**
 * How much a path is "the code of this project". Higher is more important; sort descending.
 * Deep paths lose a little, files that are not code at all lose a lot.
 */
export function scorePath(relPath: string): number {
  const rel = relPath.replace(/\\/g, '/');
  const segments = rel.split('/');
  const base = segments[segments.length - 1];
  const ext = path.extname(base).toLowerCase();

  let score = 0;
  if (HEADER_EXTENSIONS.has(ext)) score += 10;
  else if (CODE_EXTENSIONS.has(ext)) score += 20;
  else score -= 40;

  for (const segment of segments.slice(0, -1)) {
    const dir = segment.toLowerCase();
    score += IMPORTANT_DIRS.get(dir) ?? 0;
    score += DEEMPHASIS_DIRS.get(dir) ?? 0;
    // A directory of assets/skills/foo/bar is generated material, however deep it goes.
    if (/^\d/.test(dir)) score -= 2;
  }

  score += IMPORTANT_FILES.get(base) ?? 0;
  // Deep nesting is usually a detail, a test folder or generated material.
  score -= Math.max(0, segments.length - 3) * 2;
  if (segments.length === 1) score += 4;

  return score;
}

/** All the files, best first. Sorted before any reading, so the result is the same on every run. */
export function rankFiles(files: string[]): string[] {
  return [...files]
    .filter((f) => CODE_EXTENSIONS.has(path.extname(f).toLowerCase()))
    .map((f) => ({ f, score: scorePath(f), depth: f.split('/').length, len: f.length }))
    .sort((a, b) => b.score - a.score || a.depth - b.depth || a.len - b.len || (a.f < b.f ? -1 : a.f > b.f ? 1 : 0))
    .map((x) => x.f);
}

/** Code in a project folder: what the map is for. A file in assets/, tests/ or generated is not. */
export const CORE_SCORE = 10;

/**
 * The files that make it into the map: the best ones first, and a folder of generated material can
 * never take the map over (one `assets/skills` with 300 scripts used to fill every line, leaving
 * no room for the program). Such files are capped per folder and never outnumber the real code.
 */
export function pickFiles(ranked: string[], limit: number = REPO_MAP_MAX_FILES): string[] {
  const picked: string[] = [];
  const perFolder = new Map<string, number>();
  const folderLimit = Math.max(3, Math.floor(limit / 5));
  const folderOf = (f: string) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.');
  let core = 0;
  let other = 0;

  for (const file of ranked) {
    if (picked.length >= limit) break;
    if (scorePath(file) >= CORE_SCORE) {
      // Real code: the budget of the map and its overall limit decide, not the folder it is in.
      picked.push(file);
      core++;
      continue;
    }
    const folder = folderOf(file);
    const used = perFolder.get(folder) ?? 0;
    if (used >= folderLimit) continue;
    if (other >= Math.max(3, core)) continue;
    perFolder.set(folder, used + 1);
    picked.push(file);
    other++;
  }
  return picked;
}

interface FileSummary {
  relPath: string;
  symbols: string[];
}

export class RepoMapGenerator {
  /**
   * Generates a compact tree of the project's files and their key symbols, within the character
   * budget. An empty string means "no map": no code found, or the folder could not be read.
   */
  static async generate(rootDir: string = process.cwd(), charBudget: number = REPO_MAP_CHAR_BUDGET): Promise<string> {
    try {
      const files = pickFiles(rankFiles(await this.cachedFileList(rootDir)));
      if (files.length === 0) return '';

      const header = 'Project Structure & Key Symbols (Repo Map):';
      const lines: string[] = [];
      let used = header.length;
      let count = 0;

      for (const relPath of files) {
        if (count >= REPO_MAP_MAX_FILES) break;
        const symbols = await this.extractSymbols(path.join(rootDir, relPath), path.extname(relPath).toLowerCase());
        let line = this.formatLine({ relPath, symbols });
        const room = charBudget - used - 1;
        if (line.length > room) {
          // The list is sorted by importance, so a line that does not fit ends the map; the very
          // first one is cut instead, so that a map is never just the header.
          if (count > 0) break;
          if (room < relPath.length + 4) break;
          line = line.slice(0, room);
        }
        lines.push(line);
        used += 1 + line.length;
        count++;
      }

      if (lines.length === 0) return '';
      return [header, ...lines].join('\n');
    } catch {
      return '';
    }
  }

  private static formatLine(file: FileSummary): string {
    const shown = file.symbols.slice(0, 5);
    const symbolStr = shown.length > 0 ? ` (${shown.join(', ')}${file.symbols.length > 5 ? ', ...' : ''})` : '';
    return `• ${file.relPath}${symbolStr}`;
  }

  // ───────────────────────── the file list, cached ─────────────────────────

  private static listCache = new Map<string, { at: number; fingerprint: string; files: string[] }>();

  /** The project's files, re-read only when the HEAD commit, the ignore files or the clock say so. */
  private static async cachedFileList(rootDir: string): Promise<string[]> {
    const key = path.resolve(rootDir);
    const fingerprint = await this.fingerprint(key);
    const hit = this.listCache.get(key);
    if (hit && hit.fingerprint === fingerprint && Date.now() - hit.at < CACHE_TTL_MS) return hit.files;
    const files = await listProjectFiles(key);
    this.listCache.set(key, { at: Date.now(), fingerprint, files });
    return files;
  }

  private static async fingerprint(rootDir: string): Promise<string> {
    const head = (p: string): string => {
      try {
        return String(fsSync.statSync(p).mtimeMs);
      } catch {
        return '-';
      }
    };
    let commit = '';
    try {
      const gitHead = path.join(rootDir, '.git', 'HEAD');
      const text = await fs.readFile(gitHead, 'utf8');
      const ref = text.trim();
      if (ref.startsWith('ref:')) {
        const refPath = path.join(rootDir, '.git', ref.slice(4).trim());
        commit = (await fs.readFile(refPath, 'utf8')).trim();
      } else {
        commit = ref;
      }
    } catch {
      commit = 'no-git';
    }
    return [commit, head(path.join(rootDir, '.gitignore')), head(path.join(rootDir, '.devxignore')), path.join(rootDir, '.git', 'index')].join('|');
  }

  /** Forgets the cached lists (a test, or a long-lived process that wants a fresh look). */
  static clearCache(): void {
    this.listCache.clear();
  }

  // ───────────────────────── symbols ─────────────────────────

  /**
   * Exported symbols of one file, read as a stream and stopped after the lines that matter instead
   * of loading a whole file into a string.
   */
  private static async extractSymbols(filePath: string, ext: string): Promise<string[]> {
    if (!['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.cts', '.py', '.rs', '.go', '.java', '.kt', '.rb', '.php', '.cs', '.swift', '.dart', '.c', '.cpp', '.cc', '.h', '.hpp'].includes(ext)) return [];
    const symbols: string[] = [];
    let handle: fsSync.promises.FileHandle | null = null;
    try {
      const stat = await fs.stat(filePath);
      if (stat.size > MAX_READ_BYTES || stat.size === 0) return [];
      handle = await fs.open(filePath, 'r');
      const buffer = Buffer.alloc(Math.min(stat.size, MAX_READ_BYTES));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const lines = buffer.toString('utf8', 0, bytesRead).split('\n').slice(0, MAX_READ_LINES);

      for (const line of lines) {
        const trimmed = line.trim();
        const symbol = this.symbolOfLine(trimmed, ext);
        if (symbol) {
          symbols.push(symbol);
          if (symbols.length >= MAX_SYMBOLS_PER_FILE) break;
        }
      }
    } catch {
      return [];
    } finally {
      await handle?.close().catch(() => undefined);
    }
    return symbols;
  }

  private static symbolOfLine(trimmed: string, ext: string): string | null {
    if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.cts'].includes(ext)) {
      const fnMatch = trimmed.match(/^export\s+(?:default\s+)?(?:async\s+)?function\s+([a-zA-Z0-9_$]+)/);
      if (fnMatch) return `fn ${fnMatch[1]}`;
      const classMatch = trimmed.match(/^export\s+(?:default\s+)?(?:abstract\s+)?class\s+([a-zA-Z0-9_$]+)/);
      if (classMatch) return `class ${classMatch[1]}`;
      const ifaceMatch = trimmed.match(/^export\s+interface\s+([a-zA-Z0-9_$]+)/);
      if (ifaceMatch) return `interface ${ifaceMatch[1]}`;
      const typeMatch = trimmed.match(/^export\s+type\s+([a-zA-Z0-9_$]+)/);
      if (typeMatch) return `type ${typeMatch[1]}`;
      const constMatch = trimmed.match(/^export\s+const\s+([a-zA-Z0-9_$]+)/);
      if (constMatch && !constMatch[1].startsWith('_')) return constMatch[1];
      return null;
    }
    if (ext === '.py') {
      const pyClass = trimmed.match(/^class\s+([a-zA-Z0-9_]+)/);
      if (pyClass) return `class ${pyClass[1]}`;
      const pyFn = trimmed.match(/^(?:async\s+)?def\s+([a-zA-Z0-9_]+)/);
      if (pyFn && !pyFn[1].startsWith('__')) return `def ${pyFn[1]}`;
      return null;
    }
    if (ext === '.rs') {
      const rsFn = trimmed.match(/^pub\s+(?:async\s+)?fn\s+([a-zA-Z0-9_]+)/);
      if (rsFn) return `fn ${rsFn[1]}`;
      const rsStruct = trimmed.match(/^pub\s+struct\s+([a-zA-Z0-9_]+)/);
      if (rsStruct) return `struct ${rsStruct[1]}`;
      return null;
    }
    if (ext === '.go') {
      const goFn = trimmed.match(/^func\s+(?:\([^)]*\)\s+)?([a-zA-Z0-9_]+)/);
      if (goFn) return `func ${goFn[1]}`;
      const goType = trimmed.match(/^type\s+([a-zA-Z0-9_]+)\s+(?:struct|interface)/);
      if (goType) return `type ${goType[1]}`;
      return null;
    }
    if (ext === '.java' || ext === '.kt' || ext === '.cs') {
      const cls = trimmed.match(/^(?:public\s+|internal\s+|open\s+|abstract\s+|sealed\s+|data\s+)*class\s+([a-zA-Z0-9_]+)/);
      if (cls) return `class ${cls[1]}`;
      const iface = trimmed.match(/^(?:public\s+|internal\s+)?interface\s+([a-zA-Z0-9_]+)/);
      if (iface) return `interface ${iface[1]}`;
      const obj = trimmed.match(/^(?:public\s+|internal\s+)?object\s+([a-zA-Z0-9_]+)/);
      if (obj) return `object ${obj[1]}`;
      const fn = trimmed.match(/^(?:public|internal)\s+(?:static\s+)?(?:fun|void|def)\s+([a-zA-Z0-9_]+)/);
      if (fn) return `fn ${fn[1]}`;
      return null;
    }
    if (ext === '.rb') {
      const cls = trimmed.match(/^(?:class|module)\s+([A-Z][a-zA-Z0-9_:]*)/);
      if (cls) return `class ${cls[1]}`;
      const fn = trimmed.match(/^def\s+([a-zA-Z0-9_]+[?!=]?)/);
      if (fn) return `def ${fn[1]}`;
      return null;
    }
    if (ext === '.php') {
      const cls = trimmed.match(/^(?:abstract\s+|final\s+)?class\s+([a-zA-Z0-9_]+)/);
      if (cls) return `class ${cls[1]}`;
      const fn = trimmed.match(/^(?:public\s+|private\s+|protected\s+|static\s+)*function\s+([a-zA-Z0-9_]+)/);
      if (fn) return `fn ${fn[1]}`;
      return null;
    }
    if (ext === '.swift' || ext === '.dart') {
      const cls = trimmed.match(/^(?:final\s+|abstract\s+|open\s+)?class\s+([a-zA-Z0-9_]+)/);
      if (cls) return `class ${cls[1]}`;
      const fn = trimmed.match(/^(?:func|void)\s+([a-zA-Z0-9_]+)/);
      if (fn) return `fn ${fn[1]}`;
      return null;
    }
    if (['.c', '.cpp', '.cc', '.h', '.hpp'].includes(ext)) {
      // `Verify() = 0`, `void operator()`, `#define IDL_H_` and a template line are not symbols.
      if (trimmed.startsWith('#') || trimmed.includes('=') || trimmed.includes('operator')) return null;
      const fn = trimmed.match(/^(?:static\s+|inline\s+|explicit\s+)?([a-zA-Z_][a-zA-Z0-9_:<>,\s*&]*?)\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\([^;]*$/);
      const name = fn?.[2];
      if (!name) return null;
      // `fn IsScalar` for a `bool IsScalar()` is useful; `fn void` from a macro is not.
      if (['if', 'while', 'for', 'switch', 'return', 'sizeof', 'void', 'int', 'bool', 'char'].includes(name)) return null;
      return `fn ${name}`;
    }
    return null;
  }
}
