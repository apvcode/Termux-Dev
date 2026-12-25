import { execFile } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { Tool, ToolExecutionContext } from '../core/types.js';

const IGNORED_DIRS = [
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'coverage',
  '.turbo',
  '.cache',
  'vendor',
];
const IGNORED_DIR_SET = new Set(IGNORED_DIRS);

const BINARY_EXTS = [
  '.png', '.jpg', '.jpeg', '.gif', '.ico', '.pdf', '.zip', '.tar', '.gz',
  '.exe', '.dll', '.so', '.wasm', '.bin', '.db', '.sqlite',
];
const BINARY_EXT_SET = new Set(BINARY_EXTS);

const MAX_FILE_SIZE = 512 * 1024; // 512 KB
const DEFAULT_MAX_RESULTS = 50;
const HARD_MAX_RESULTS = 200;

function clampMaxResults(value: unknown): number {
  if (typeof value === 'string' && value.trim() === '') return DEFAULT_MAX_RESULTS;
  const n = typeof value === 'string' ? Number(value) : (value as number);
  if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULT_MAX_RESULTS;
  return Math.max(1, Math.min(HARD_MAX_RESULTS, Math.floor(n)));
}

function sanitizeGlob(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const g = String(raw).trim();
  if (!g) return undefined;
  if (g.includes('\0') || g.includes('\n') || g.includes('\r')) {
    throw new Error('glob contains invalid control characters');
  }
  if (g.startsWith('-')) {
    throw new Error('glob must not start with "-"');
  }
  return g;
}

function globToRegExp(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, '/');
  let re = '^';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      re += '\\' + ch;
    } else {
      re += ch;
    }
  }
  re += '$';
  return new RegExp(re, 'i');
}

function matchesGlob(relPath: string, fileName: string, globPattern?: string, globRe?: RegExp): boolean {
  if (!globPattern || !globRe) return true;
  const posixRel = relPath.replace(/\\/g, '/');
  return globPattern.includes('/') ? globRe.test(posixRel) : globRe.test(fileName) || globRe.test(posixRel);
}

async function searchWithRipgrep(opts: {
  query: string;
  targetDir: string;
  baseCwd: string;
  regex: boolean;
  glob?: string;
  maxResults: number;
  signal?: AbortSignal;
}): Promise<string[] | null> {
  const args: string[] = [
    '--line-number',
    '--no-heading',
    '--color=never',
    '-i',
    '--max-filesize',
    '512K',
    '--max-count',
    String(opts.maxResults),
  ];
  if (!opts.regex) args.push('-F');
  for (const dir of IGNORED_DIRS) {
    args.push('-g', `!${dir}/**`);
  }
  for (const ext of BINARY_EXTS) {
    args.push('-g', `!*${ext}`);
  }
  if (opts.glob) {
    args.push(`--glob=${opts.glob}`);
  }
  args.push('--', opts.query, opts.targetDir);

  return new Promise<string[] | null>((resolve) => {
    execFile(
      'rg',
      args,
      {
        cwd: opts.baseCwd,
        maxBuffer: 4 * 1024 * 1024,
        timeout: 15_000,
        windowsHide: true,
        signal: opts.signal,
      },
      (err, stdout) => {
        if (opts.signal?.aborted) return resolve([]);
        if (err) {
          const code = (err as any)?.code;
          // rg exits with code 1 when zero matches are found.
          if (code === 1) return resolve([]);
          // ENOENT (rg missing), timeout, or invalid pattern -> fall back to Node walker.
          return resolve(null);
        }
        const out: string[] = [];
        const lines = String(stdout || '').split(/\r?\n/);
        for (const rawLine of lines) {
          if (!rawLine || out.length >= opts.maxResults) break;
          // Format: <file>:<line>:<content> (Windows drive letter safe).
          const m = rawLine.match(/^((?:[a-zA-Z]:)?[^:]+):(\d+):(.*)$/);
          if (!m) continue;
          const rel = path.relative(opts.baseCwd, m[1]) || m[1];
          out.push(`${rel}:${m[2]}: ${m[3].trim()}`);
        }
        resolve(out);
      }
    );
  });
}

async function searchFiles(
  dir: string,
  matcher: (line: string) => boolean,
  results: string[],
  maxResults = DEFAULT_MAX_RESULTS,
  visitedDirs: Set<string> = new Set(),
  depth = 0,
  baseCwd = process.cwd(),
  globPattern?: string,
  globRe?: RegExp,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted || results.length >= maxResults || depth > 15) return;

  let realDir: string;
  try {
    realDir = await fs.realpath(dir);
    if (visitedDirs.has(realDir)) return;
    visitedDirs.add(realDir);
  } catch {
    return;
  }

  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (signal?.aborted || results.length >= maxResults) break;

    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(baseCwd, fullPath) || fullPath;

    if (entry.isDirectory()) {
      if (!IGNORED_DIR_SET.has(entry.name) && !entry.name.startsWith('.')) {
        await searchFiles(fullPath, matcher, results, maxResults, visitedDirs, depth + 1, baseCwd, globPattern, globRe, signal);
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (BINARY_EXT_SET.has(ext)) continue;
      if (!matchesGlob(relPath, entry.name, globPattern, globRe)) continue;

      try {
        const stat = await fs.stat(fullPath);
        if (stat.size > MAX_FILE_SIZE) continue;

        const content = await fs.readFile(fullPath, 'utf8');
        // Skip binary files (e.g. compiled executables without extension) containing null bytes.
        if (content.includes('\0')) continue;

        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (results.length >= maxResults) break;
          if (matcher(lines[i])) {
            results.push(`${relPath}:${i + 1}: ${lines[i].trim()}`);
          }
        }
      } catch {}
    }
  }
}

export const searchTool: Tool = {
  name: 'search',
  definition: {
    name: 'search',
    description:
      'Search for text or regex patterns in project files (uses ripgrep when available). Supports optional glob filter and regex mode.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text or regex pattern to search for' },
        dir: { type: 'string', description: 'Directory to search in (default: .)' },
        regex: { type: 'boolean', description: 'Treat query as a case-insensitive regular expression (default: false)' },
        glob: { type: 'string', description: 'Optional file glob filter, e.g. "*.ts" or "**/*.kt"' },
        maxResults: { type: 'number', description: `Maximum matching lines to return (default: ${DEFAULT_MAX_RESULTS}, max: ${HARD_MAX_RESULTS})` },
      },
      required: ['query'],
    },
  },
  validateArgs(args: any) {
    if (!args.query || typeof args.query !== 'string') throw new Error('query is required');
    if (args.regex === true) {
      try {
        new RegExp(args.query, 'i');
      } catch (err: any) {
        throw new Error(`Invalid regex pattern: ${err.message}`);
      }
    }
    if (args.glob !== undefined) {
      sanitizeGlob(args.glob);
    }
  },
  async execute(args: any, _config?: any, context?: ToolExecutionContext) {
    const baseCwd = context?.cwd || process.cwd();
    const targetDir = path.resolve(baseCwd, args.dir || args.path || '.');
    const regex = args.regex === true;
    const glob = sanitizeGlob(args.glob);
    const maxResults = clampMaxResults(args.maxResults);

    try {
      const rgResults = await searchWithRipgrep({
        query: args.query,
        targetDir,
        baseCwd,
        regex,
        glob,
        maxResults,
        signal: context?.signal,
      });

      if (rgResults !== null) {
        if (rgResults.length === 0) {
          return `No matches found for "${args.query}" in ${targetDir}.`;
        }
        return rgResults.join('\n');
      }

      if (context?.signal?.aborted) {
        return `No matches found for "${args.query}" in ${targetDir}.`;
      }

      const lower = args.query.toLowerCase();
      const re = regex ? new RegExp(args.query, 'i') : null;
      const matcher = re ? (line: string) => re.test(line) : (line: string) => line.toLowerCase().includes(lower);
      const globRe = glob ? globToRegExp(glob) : undefined;
      const results: string[] = [];

      await searchFiles(targetDir, matcher, results, maxResults, new Set(), 0, baseCwd, glob, globRe, context?.signal);

      if (results.length === 0) {
        return `No matches found for "${args.query}" in ${targetDir}.`;
      }

      return results.join('\n');
    } catch (err: any) {
      return `Failed to search: ${err.message}`;
    }
  },
};
