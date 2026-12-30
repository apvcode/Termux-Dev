import { spawn, spawnSync, execFile, execFileSync, type ChildProcess, type SpawnOptions } from 'child_process';
import fsSync from 'fs';
import os from 'os';
import path from 'path';

export function isWin32(platform: string = process.platform): boolean {
  return platform === 'win32';
}

/**
 * Returns common Windows user bin directories that may be missing from a GUI-launched PATH.
 */
export function getWindowsExtraBinDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const dirs: string[] = [];
  const appData = env.APPDATA || env.AppData || env.appdata;
  const userProfile = env.USERPROFILE || env.UserProfile || env.userprofile || os.homedir();
  if (appData) dirs.push(path.win32.join(appData, 'npm'));
  if (userProfile) {
    dirs.push(path.win32.join(userProfile, '.local', 'bin'));
    dirs.push(path.win32.join(userProfile, '.cargo', 'bin'));
  }
  return dirs.filter(Boolean);
}

/**
 * Case-insensitive env lookup helper (especially useful for Windows `Path` / `ComSpec`).
 */
export function getEnvValueCaseInsensitive(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (name in env && env[name] !== undefined) return env[name];
  const upper = name.toUpperCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toUpperCase() === upper && v !== undefined) return v;
  }
  return undefined;
}

/**
 * Returns the existing key casing in `env` matching `name` case-insensitively, or `name` if absent.
 */
export function getEnvKeyCaseInsensitive(env: Record<string, string | undefined>, name: string): string {
  if (name in env) return name;
  const upper = name.toUpperCase();
  for (const k of Object.keys(env)) {
    if (k.toUpperCase() === upper) return k;
  }
  return name;
}

function isWindowsAppsStub(filePath: string): boolean {
  return /\\microsoft\\windowsapps\\python3?(?:\.exe)?$/i.test(filePath.replace(/\//g, '\\'));
}

function isExecutableFile(filePath: string, platform: string): boolean {
  try {
    const st = fsSync.statSync(filePath);
    if (!st.isFile()) return false;
    if (platform === 'win32') return true;
    fsSync.accessSync(filePath, fsSync.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Pure-Node PATH lookup without spawning `where.exe` / `which`.
 * On Windows, checks `''` ONLY if `bin` already has an extension, otherwise searches PATHEXT,
 * strips quotes from PATH entries, checks extra user bin dirs, and skips Microsoft Store Python stubs.
 */
export function resolveBinaryOnPath(
  bin: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
): string | null {
  const trimmed = bin.trim();
  if (!trimmed) return null;
  const win = platform === 'win32';
  const pathMod = win ? path.win32 : path;
  const delimiter = win ? ';' : ':';

  const hasSep = /[\\/]/.test(trimmed);
  const rawPathext = win ? (getEnvValueCaseInsensitive(env, 'PATHEXT') || '.EXE;.CMD;.BAT;.COM') : '';
  const winExts = win
    ? rawPathext
        .split(';')
        .map((e) => e.trim())
        .filter(Boolean)
        .map((e) => (e.startsWith('.') ? e : `.${e}`))
    : [];
  const hasExt = win && pathMod.extname(trimmed) !== '';
  const exts = win ? (hasExt ? [''] : winExts) : [''];
  const isPythonProbe = win && /^python3?(?:\.exe)?$/i.test(pathMod.basename(trimmed));

  if (hasSep) {
    for (const ext of exts) {
      const candidate = ext ? `${trimmed}${ext}` : trimmed;
      if (isExecutableFile(candidate, platform)) {
        if (isPythonProbe && isWindowsAppsStub(candidate)) continue;
        return candidate;
      }
    }
    return null;
  }

  const rawPath = getEnvValueCaseInsensitive(env, 'PATH') || '';
  const seen = new Set<string>();
  const dirs: string[] = [];
  for (const part of rawPath.split(delimiter)) {
    const cleaned = part.trim().replace(/^"(.*)"$/, '$1').trim();
    if (!cleaned) continue;
    const key = win ? cleaned.toLowerCase() : cleaned;
    if (seen.has(key)) continue;
    seen.add(key);
    dirs.push(cleaned);
  }
  if (win) {
    for (const extra of getWindowsExtraBinDirs(env)) {
      const key = extra.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      dirs.push(extra);
    }
  }

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = pathMod.join(dir, ext ? `${trimmed}${ext}` : trimmed);
      if (isExecutableFile(candidate, platform)) {
        if (isPythonProbe && isWindowsAppsStub(candidate)) continue;
        return candidate;
      }
    }
  }
  return null;
}

export function isWinCmdShim(filePath: string): boolean {
  return /\.(?:cmd|bat)$/i.test(filePath.trim());
}

/**
 * Escapes/quotes a single argument for `cmd.exe /d /s /c`.
 * Safely handles spaces, `&`, `|`, `^`, `<`, `>`, `(`, `)`, `%`, `"`, and trailing backslashes.
 */
export function quoteCmdArg(arg: string): string {
  if (arg === '') return '""';
  // Inside double quotes, cmd.exe still expands %VAR% unless escaped with ^% or avoided,
  // and trailing backslashes must be doubled before closing quote for C argv parsers.
  const needsQuote = /[\s"&|<>^()%!]/.test(arg);
  if (!needsQuote) return arg;
  let out = '';
  let backslashes = 0;
  for (let i = 0; i < arg.length; i++) {
    const ch = arg[i];
    if (ch === '\\') {
      backslashes++;
      out += ch;
    } else if (ch === '"') {
      out += '\\'.repeat(backslashes + 1) + '"';
      backslashes = 0;
    } else if (ch === '%') {
      // Double preceding backslashes so \"^%\" does not escape the quote in CommandLineToArgvW.
      out += '\\'.repeat(backslashes) + '"^%"';
      backslashes = 0;
    } else {
      backslashes = 0;
      out += ch;
    }
  }
  out += '\\'.repeat(backslashes);
  return `"${out}"`;
}

/**
 * Builds the quoted command line string passed after `cmd.exe /d /s /c`.
 * Wrapping the entire command line in outer quotes ensures `cmd /s /c` strips only the outer pair.
 */
export function buildWinCmdLine(program: string, args: string[]): string {
  const parts = [quoteCmdArg(program), ...args.map(quoteCmdArg)];
  return `"${parts.join(' ')}"`;
}

/**
 * Terminates a child process and its descendants.
 * On Windows, uses `taskkill /pid <pid> /T /F` with `windowsHide: true`.
 */
export function killProcessTree(
  pid: number | undefined,
  proc?: Pick<ChildProcess, 'kill'> | null,
  sync = false,
): void {
  if (process.platform === 'win32' && pid && pid > 0) {
    if (sync) {
      try {
        spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
          timeout: 3000,
        });
      } catch {
        try { proc?.kill(); } catch {}
      }
      return;
    }
    try {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {
        try { proc?.kill(); } catch {}
      });
    } catch {
      try { proc?.kill(); } catch {}
    }
    return;
  }
  try {
    proc?.kill(sync ? 'SIGKILL' : 'SIGTERM');
  } catch {}
}

/**
 * Spawns a child process safely across Windows and POSIX.
 * Always sets `windowsHide: true`. On Windows, resolves `.cmd`/`.bat` shims and runs them
 * via `ComSpec /d /s /c` with `windowsVerbatimArguments: true` (CVE-2024-27980 safe).
 */
export function spawnWinSafe(
  program: string,
  args: string[] = [],
  options: SpawnOptions = {},
): ChildProcess {
  const baseOpts: SpawnOptions = {
    ...options,
    windowsHide: true,
    shell: false,
  };
  if (process.platform !== 'win32') {
    return spawn(program, args, baseOpts);
  }
  const env = (options.env ?? process.env) as NodeJS.ProcessEnv;
  const resolved = resolveBinaryOnPath(program, env) ?? program;
  if (isWinCmdShim(resolved)) {
    const comspec = getEnvValueCaseInsensitive(env, 'COMSPEC') || 'cmd.exe';
    return spawn(comspec, ['/d', '/s', '/c', buildWinCmdLine(resolved, args)], {
      ...baseOpts,
      windowsVerbatimArguments: true,
    });
  }
  return spawn(resolved, args, baseOpts);
}

/**
 * Async execFile wrapper safe for Windows `.cmd`/`.bat` shims with `windowsHide: true`
 * and process-tree kill on timeout.
 */
export function execFileWinSafe(
  program: string,
  args: string[] = [],
  options: { timeout?: number; encoding?: BufferEncoding; env?: NodeJS.ProcessEnv; cwd?: string; maxBuffer?: number } = {},
): Promise<{ stdout: string; stderr: string }> {
  const env = options.env ?? process.env;
  const timeoutMs = options.timeout ?? 0;
  const maxBuffer = options.maxBuffer ?? 10 * 1024 * 1024;
  const encoding = options.encoding ?? 'utf8';

  if (process.platform === 'win32') {
    const resolved = resolveBinaryOnPath(program, env) ?? program;
    if (isWinCmdShim(resolved)) {
      return new Promise((resolve, reject) => {
        const child = spawnWinSafe(resolved, args, {
          env,
          cwd: options.cwd,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        let settled = false;
        let timer: NodeJS.Timeout | undefined;
        const finish = (err: Error | null) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          if (err) reject(err);
          else resolve({ stdout, stderr });
        };
        if (timeoutMs > 0) {
          timer = setTimeout(() => {
            killProcessTree(child.pid, child, false);
            finish(new Error(`Command timed out after ${Math.round(timeoutMs / 1000)}s: ${program}`));
          }, timeoutMs);
          timer.unref?.();
        }
        child.stdout?.on('data', (chunk: Buffer) => {
          if (stdout.length < maxBuffer) stdout += chunk.toString(encoding);
        });
        child.stderr?.on('data', (chunk: Buffer) => {
          if (stderr.length < maxBuffer) stderr += chunk.toString(encoding);
        });
        child.once('error', (err) => finish(err));
        child.once('close', (code) => {
          if (code === 0) finish(null);
          else {
            const err: any = new Error(`Command failed (${code ?? 'null'}): ${program} ${args.join(' ')}\n${stderr.trim()}`.trim());
            err.code = code;
            err.stdout = stdout;
            err.stderr = stderr;
            finish(err);
          }
        });
      });
    }
  }

  return new Promise((resolve, reject) => {
    const target = process.platform === 'win32' ? (resolveBinaryOnPath(program, env) ?? program) : program;
    execFile(
      target,
      args,
      {
        timeout: timeoutMs > 0 ? timeoutMs : undefined,
        encoding,
        env,
        cwd: options.cwd,
        maxBuffer,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) reject(err);
        else resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      },
    );
  });
}

/**
 * Sync execFile wrapper safe for Windows `.cmd`/`.bat` shims with `windowsHide: true`.
 */
export function execFileSyncWinSafe(
  program: string,
  args: string[] = [],
  options: { timeout?: number; encoding?: BufferEncoding; env?: NodeJS.ProcessEnv; cwd?: string } = {},
): string {
  const env = options.env ?? process.env;
  const encoding = options.encoding ?? 'utf8';
  if (process.platform === 'win32') {
    const resolved = resolveBinaryOnPath(program, env) ?? program;
    if (isWinCmdShim(resolved)) {
      const comspec = getEnvValueCaseInsensitive(env, 'COMSPEC') || 'cmd.exe';
      const res = spawnSync(comspec, ['/d', '/s', '/c', buildWinCmdLine(resolved, args)], {
        env,
        cwd: options.cwd,
        timeout: options.timeout,
        encoding,
        windowsHide: true,
        windowsVerbatimArguments: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (res.error) throw res.error;
      if (res.signal || (res.status !== null && res.status !== 0)) {
        const err = new Error(`Command failed: ${program} (status=${res.status ?? 'null'}, signal=${res.signal ?? 'null'})`) as any;
        err.status = res.status;
        err.signal = res.signal;
        err.stdout = res.stdout;
        err.stderr = res.stderr;
        throw err;
      }
      return res.stdout ?? '';
    }
    return execFileSync(resolved, args, {
      env,
      cwd: options.cwd,
      timeout: options.timeout,
      encoding,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  }
  return execFileSync(program, args, {
    env,
    cwd: options.cwd,
    timeout: options.timeout,
    encoding,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/**
 * Normalizes a filesystem path for comparison across platforms.
 * On Windows, converts `/` -> `\`, preserves drive roots (`C:\`), trims trailing separators
 * on non-root paths, and lowercases for case-insensitive matching.
 */
export function normalizePathForCompare(p: string, platform: string = process.platform): string {
  const trimmed = p.trim();
  if (!trimmed) return '';
  if (platform === 'win32' || /^[A-Za-z]:[\\/]/.test(trimmed)) {
    let norm = trimmed.replace(/\//g, '\\');
    // Drive root like C: or C:\ -> C:\
    if (/^[A-Za-z]:\\*$/.test(norm)) {
      return `${norm[0].toLowerCase()}:\\`;
    }
    norm = norm.replace(/\\+$/, '');
    return norm.toLowerCase();
  }
  if (trimmed === '/') return '/';
  return trimmed.replace(/\/+$/, '');
}

/**
 * Checks whether `target` is inside (or equal to) `root`, properly handling Windows
 * drive roots (`C:\`) and case-insensitivity.
 */
export function isPathInsideRoot(root: string, target: string, platform: string = process.platform): boolean {
  const pathMod = platform === 'win32' ? path.win32 : path;
  const resolvedRoot = pathMod.resolve(root);
  const resolvedTarget = pathMod.resolve(target);
  const rel = pathMod.relative(resolvedRoot, resolvedTarget);
  if (rel === '') return true;
  if (rel === '..' || rel.startsWith(`..${pathMod.sep}`) || pathMod.isAbsolute(rel)) return false;
  return true;
}

/**
 * Expands leading `~`, `~/`, or `~\` using `os.homedir()` (works on Windows where HOME is unset).
 */
export function expandTilde(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return trimmed;
  if (trimmed === '~') return os.homedir();
  if (/^~[\\/]/.test(trimmed)) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

/**
 * Splits CLI arguments using Windows-safe `CommandLineToArgvW` quote rules:
 * inside `"..."`, only `\"` (and `\\` immediately before `"`) are treated as escapes,
 * preserving literal Windows backslashes like `"C:\Program Files\nodejs\npx.cmd"`.
 */
export function splitCliArgs(input: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let inToken = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote === '"') {
      if (ch === '\\') {
        let bs = 1;
        while (i + bs < input.length && input[i + bs] === '\\') bs++;
        if (i + bs < input.length && input[i + bs] === '"') {
          cur += '\\'.repeat(Math.floor(bs / 2));
          if (bs % 2 === 1) {
            cur += '"';
            i += bs;
          } else {
            i += bs - 1;
          }
        } else {
          cur += '\\'.repeat(bs);
          i += bs - 1;
        }
      } else if (ch === '"') {
        quote = null;
      } else {
        cur += ch;
      }
      inToken = true;
    } else if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
      inToken = true;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
    } else if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(cur);
        cur = '';
        inToken = false;
      }
    } else {
      cur += ch;
      inToken = true;
    }
  }
  if (inToken) tokens.push(cur);
  return tokens;
}

/**
 * Formats an args array into a round-trip-safe CLI string, quoting entries with whitespace or quotes.
 */
export function formatCliArgs(args: string[]): string {
  return args
    .map((a) => {
      if (a === '') return '""';
      if (!/[\s"]/.test(a)) return a;
      let out = '';
      let bs = 0;
      for (const ch of a) {
        if (ch === '\\') {
          bs++;
          out += ch;
        } else if (ch === '"') {
          out += '\\'.repeat(bs + 1) + '"';
          bs = 0;
        } else {
          bs = 0;
          out += ch;
        }
      }
      out += '\\'.repeat(bs);
      return `"${out}"`;
    })
    .join(' ');
}
