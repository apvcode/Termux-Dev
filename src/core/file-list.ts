import { execFile } from 'child_process';
import fs from 'fs/promises';
import path from 'path';

/**
 * The list of files of a project, for the codebase map.
 *
 * git does the heavy lifting: `git ls-files --cached --others --exclude-standard` returns the
 * tracked files plus the untracked ones that are not ignored, so .gitignore works without devx
 * understanding its syntax. `.devxignore` in the project root is applied on top. A folder that is
 * not a git repository (or a git that is missing or hangs) falls back to walking the tree with an
 * extended ignore list, so the map never simply disappears.
 */

/** Folders never worth looking into without git to tell us. */
export const DEFAULT_IGNORED_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', 'dist', 'build', 'out', 'coverage',
  '.next', '.nuxt', '.cache', '.gemini', '.antigravity', '.vscode', '.idea',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.nox',
  'venv', '.venv', 'target', 'vendor', 'Pods', 'obj', '.gradle',
  '.terraform', '.serverless', '.yarn', '.pnpm-store', '.parcel-cache',
  'bower_components', 'jspm_packages', '.dart_tool', '.cxx', '.stack-work',
]);

/** Stops a runaway walk (a linked folder, a huge dependency tree that is not ignored). */
const MAX_WALKED_FILES = 20000;
/**
 * Files one folder may contribute, shared out between the top-level folders and halved at each
 * level below: without this a single huge tree walked first (an SDK, an unpacked APK) used up the
 * whole limit and the projects sitting next to it were never seen. A git repository is listed by
 * git and is not affected by any of this.
 */
const MIN_FILES_PER_FOLDER = 500;
const MAX_FILES_PER_TOP_FOLDER = 4000;
const GIT_TIMEOUT_MS = 3000;

/**
 * Folders that belong to a toolchain rather than to the project: SDKs, toolchain roots, emulator
 * images. They are skipped when walking, the same way `node_modules` is. Only directory NAMES are
 * matched, so a project's own `src/` is untouched.
 */
const TOOLCHAIN_DIRS = new Set(['sdk', 'ndk', 'ndk-bundle', 'android-sdk', 'sdkmanager', 'emulator']);

export type IgnoreRule =
  | { kind: 'dir'; value: string }
  | { kind: 'ext'; value: string }
  | { kind: 'name'; value: string };

/**
 * `.devxignore`, one rule per line: `folder/` (or `a/b`), `*.ext` and a bare name or path.
 * Empty lines and `#` comments are skipped; `!` and `**` are not supported (keep it simple).
 */
export function parseDevxIgnore(text: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const raw of text.split('\n')) {
    let line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    if (line.startsWith('./')) line = line.slice(2);
    if (line.endsWith('/')) {
      const value = line.replace(/\/+$/, '');
      if (value) rules.push({ kind: 'dir', value });
    } else if (line.startsWith('*.')) {
      rules.push({ kind: 'ext', value: line.slice(1).toLowerCase() });
    } else if (line.includes('/')) {
      rules.push({ kind: 'dir', value: line.replace(/\/+$/, '') });
    } else {
      rules.push({ kind: 'name', value: line });
    }
  }
  return rules;
}

/** Does a project-relative path (`src/app.ts`) fall under one of the rules? */
export function isIgnored(relPath: string, rules: IgnoreRule[], isDir = false): boolean {
  if (rules.length === 0) return false;
  const rel = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const segments = rel.split('/');
  const base = segments[segments.length - 1];
  for (const rule of rules) {
    if (rule.kind === 'ext') {
      if (!isDir && base.toLowerCase().endsWith(rule.value)) return true;
    } else if (rule.kind === 'dir') {
      const value = rule.value;
      if (rel === value || rel.startsWith(value + '/') || segments.includes(value)) return true;
    } else if (segments.includes(rule.value)) {
      return true;
    }
  }
  return false;
}

async function readDevxIgnore(rootDir: string): Promise<IgnoreRule[]> {
  try {
    return parseDevxIgnore(await fs.readFile(path.join(rootDir, '.devxignore'), 'utf8'));
  } catch {
    return [];
  }
}

/** The files git knows about here: tracked ones and untracked ones that are not ignored. */
function gitListFiles(rootDir: string): Promise<string[] | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      { cwd: rootDir, timeout: GIT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error) return resolve(null);
        const files = stdout.split('\0').filter((f) => f.length > 0);
        resolve(files);
      },
    );
  });
}

/** The part of the limit a folder at this depth may use; deeper means smaller. */
function folderBudget(depth: number): number {
  return Math.max(MIN_FILES_PER_FOLDER, Math.floor(MAX_FILES_PER_TOP_FOLDER / 2 ** depth));
}

async function walkFiles(rootDir: string, rules: IgnoreRule[]): Promise<string[]> {
  const out: string[] = [];
  // The limit is shared out between sibling folders instead of being spent in walk order, so a
  // folder that happens to come first cannot take everything.
  const walk = async (dir: string, prefix: string, depth: number, limit: number): Promise<void> => {
    if (out.length >= MAX_WALKED_FILES) return;
    let entries: import('fs').Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const subdirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'));
    const share = subdirs.length > 0 ? Math.max(1, Math.floor(limit / subdirs.length)) : limit;
    let used = 0;
    for (const entry of entries) {
      if (out.length >= MAX_WALKED_FILES || used >= limit) return;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) continue;
        if (DEFAULT_IGNORED_DIRS.has(entry.name)) continue;
        if (TOOLCHAIN_DIRS.has(entry.name.toLowerCase())) continue;
        if (isIgnored(rel, rules, true)) continue;
        const before = out.length;
        await walk(path.join(dir, entry.name), rel, depth + 1, Math.min(share, folderBudget(depth + 1)));
        used += out.length - before;
      } else if (entry.isFile()) {
        if (isIgnored(rel, rules)) continue;
        out.push(rel);
        used++;
      }
    }
  };
  await walk(rootDir, '', 0, MAX_FILES_PER_TOP_FOLDER);
  return out;
}

/**
 * All files of the project, as paths relative to `rootDir` with `/` separators, sorted so that the
 * answer does not depend on the order the file system happens to return.
 */
export async function listProjectFiles(rootDir: string): Promise<string[]> {
  const rules = await readDevxIgnore(rootDir);
  const files = (await gitListFiles(rootDir)) ?? (await walkFiles(rootDir, rules));
  const seen = new Set<string>();
  for (const file of files) {
    const rel = file.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!rel || rel.endsWith('/')) continue;
    if (isIgnored(rel, rules)) continue;
    seen.add(rel);
  }
  return [...seen].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
