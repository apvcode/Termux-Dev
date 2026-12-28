import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { StringDecoder } from 'string_decoder';
import { Tool } from '../core/types.js';

export const DEFAULT_TIMEOUT_SECONDS = 120;
export const MAX_TIMEOUT_SECONDS = 1800;

// Output is kept as "head + tail": build/test tools print their summary and
// their errors at the very end, so the tail must never be the part we drop.
const HEAD_CHARS = 6000;
const TAIL_CHARS = 14000;

class OutputBuffer {
  private head = '';
  private tail = '';
  private dropped = 0;

  push(text: string) {
    if (this.head.length < HEAD_CHARS) {
      const room = HEAD_CHARS - this.head.length;
      this.head += text.slice(0, room);
      text = text.slice(room);
    }
    if (!text) return;
    this.tail += text;
    // Trim lazily (at 2x) so a chatty command does not cause a slice per chunk.
    if (this.tail.length > TAIL_CHARS * 2) {
      const cut = this.tail.length - TAIL_CHARS;
      this.dropped += cut;
      this.tail = this.tail.slice(cut);
    }
  }

  toString(): string {
    let tail = this.tail;
    let dropped = this.dropped;
    if (tail.length > TAIL_CHARS) {
      dropped += tail.length - TAIL_CHARS;
      tail = tail.slice(tail.length - TAIL_CHARS);
    }
    if (dropped === 0) return this.head + tail;
    return `${this.head}\n[... ${dropped} characters omitted ...]\n${tail}`;
  }
}

export interface ShellResult {
  output: string;
  code: number | null;
  /** Non-empty when the command was stopped by us (cancel / timeout). */
  stopReason: string;
}

export interface ShellOptions {
  signal?: AbortSignal;
  timeoutSeconds?: number;
  cwd?: string;
}

export interface ShellInvocation {
  file: string;
  args: string[];
  /** Unix: `sh -c` does the parsing (and the quoting is the user's). */
  shell?: boolean;
  windowsHide?: boolean;
}

/**
 * A program found in PATH. On Windows the list holds `name.EXE` / `name.CMD` entries, so the
 * extensions are tried as well.
 */
export function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env, platform = process.platform): string | null {
  const dirs = (env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':').filter(Boolean);
  const hasExt = platform === 'win32' && path.win32.extname(name) !== '';
  const exts =
    platform === 'win32'
      ? hasExt
        ? ['']
        : (env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : [''];
  for (const rawDir of dirs) {
    const dir = rawDir.trim().replace(/^"+|"+$/g, '');
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
      } catch {}
    }
  }
  return null;
}

/**
 * PowerShell 7 (`pwsh`) when it is installed, the one that comes with Windows otherwise.
 * Both take the same arguments here; `pwsh` is preferred only because it is newer.
 */
export function windowsPowerShell(env: NodeJS.ProcessEnv = process.env): string {
  return findOnPath('pwsh', env, 'win32') || 'powershell.exe';
}

/**
 * PowerShell, not cmd: the tool and the system prompt talk about bash commands (`cat`, `2>/dev/null`,
 * heredocs), and `cmd.exe` understands none of them and hangs on some. A command that the model wrote
 * for bash still has to be translated by the model, which is why the tool description says plainly
 * which shell it is.
 *
 * `-NonInteractive` makes a command that expects input fail instead of waiting for ever (stdin is
 * closed anyway); the UTF-8 setting keeps Russian and Chinese output from arriving as mojibake.
 */
const PS_FLAGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];
const PS_UTF8 = '[Console]::OutputEncoding=[Text.Encoding]::UTF8;$OutputEncoding=[Console]::OutputEncoding;';
/**
 * PowerShell ends a `-Command` run with 1 whenever the last command failed, whatever that command returned: a script
 * that exited with 7 is reported as 1, and the model is told the wrong thing. The last exit code of a native command
 * is passed on as it is; when no native command ran (`$LASTEXITCODE` is empty), PowerShell's own code stays.
 */
const PS_EXIT = '\n; if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }';

/** How a command written by the model is started on this platform. */
export function shellInvocation(
  command: string,
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env
): ShellInvocation {
  if (platform === 'win32') {
    return { file: windowsPowerShell(env), args: [...PS_FLAGS, PS_UTF8 + command + PS_EXIT], windowsHide: true };
  }
  return { file: command, args: [], shell: true };
}

/** The shell the model's commands really run in (shown by /doctor and in the tool description). */
export function shellName(platform: string = process.platform): string {
  if (platform === 'win32') return 'PowerShell';
  return process.env.SHELL ? path.basename(process.env.SHELL) : 'bash';
}

export function normalizeTimeout(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : (value as number);
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return DEFAULT_TIMEOUT_SECONDS;
  return Math.min(Math.max(n, 1), MAX_TIMEOUT_SECONDS);
}

/**
 * Runs a shell command, killing the whole process tree on cancel / timeout.
 * stdin is closed so commands that wait for input fail fast instead of hanging.
 */
export function runShell(command: string, options: ShellOptions = {}): Promise<ShellResult> {
  const { signal } = options;
  const timeoutSeconds = normalizeTimeout(options.timeoutSeconds);

  return new Promise<ShellResult>((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const inv = shellInvocation(command);
    const proc = spawn(inv.file, inv.args, {
      shell: inv.shell,
      cwd: options.cwd,
      detached: !isWin,
      windowsHide: inv.windowsHide ?? true,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(isWin ? { env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } } : {}),
    });
    const output = new OutputBuffer();
    const stdoutDecoder = new StringDecoder('utf8');
    const stderrDecoder = new StringDecoder('utf8');
    let stopReason = '';
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let killRepeat: ReturnType<typeof setInterval> | undefined;
    let settled = false;

    const killProcessTree = (force: boolean) => {
      if (!proc.pid) return;
      if (isWin) {
        // Killing the shell alone leaves its child commands running on Windows.
        const killer = spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
        killer.on('error', () => proc.kill());
        return;
      }
      try {
        process.kill(-proc.pid, force ? 'SIGKILL' : 'SIGTERM');
      } catch (err: any) {
        if (err.code !== 'ESRCH') proc.kill(force ? 'SIGKILL' : 'SIGTERM');
      }
    };

    const stop = (reason: string) => {
      if (stopReason) return;
      stopReason = reason;
      killProcessTree(false);
      // Commands can ignore SIGTERM. Do not leave them running after cancellation.
      killTimer = setTimeout(() => killProcessTree(true), 1000);
      // On Windows a command such as `npm test` starts its child a moment later, after the first
      // kill has looked at the tree: kill again until the process is gone.
      if (isWin) killRepeat = setInterval(() => killProcessTree(true), 700);
    };

    const onAbort = () => stop('[Operation cancelled by user]');
    const timeout = setTimeout(
      () =>
        stop(
          `[Process killed due to timeout after ${timeoutSeconds}s. ` +
            `Pass a larger "timeout_seconds" (max ${MAX_TIMEOUT_SECONDS}) for long-running commands.]`
        ),
      timeoutSeconds * 1000
    );
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();

    proc.stdout!.on('data', (data: Buffer) => {
      if (!stopReason) output.push(stdoutDecoder.write(data));
    });
    proc.stderr!.on('data', (data: Buffer) => {
      if (!stopReason) output.push(stderrDecoder.write(data));
    });

    const cleanup = () => {
      clearTimeout(timeout);
      clearTimeout(killTimer);
      clearInterval(killRepeat);
      signal?.removeEventListener('abort', onAbort);
    };

    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      if (stopReason) killProcessTree(true);
      output.push(stdoutDecoder.end() + stderrDecoder.end());
      cleanup();
      resolve({ output: output.toString(), code, stopReason });
    };
    proc.on('close', finish);
    // After a cancel or a timeout the shell is gone, but a child that got away can keep the pipes
    // open for good: do not wait for them for more than a moment.
    proc.on('exit', (code) => {
      if (!stopReason) return;
      setTimeout(() => {
        proc.stdout?.destroy();
        proc.stderr?.destroy();
        finish(code);
      }, 300);
    });
    proc.on('error', (err) => {
      cleanup();
      reject(new Error(`Failed to start process: ${err.message}`));
    });
  });
}

export const bashTool: Tool = {
  name: 'bash',
  definition: {
    name: 'bash',
    // A tool description is not part of the system prompt, so this line may say what the prompt has no room for.
    description:
      `Execute a ${shellName()} command. stdin is closed (no interactive input). ` +
      (process.platform === 'win32'
        ? `This is PowerShell, not bash: use ';' instead of '&&'/'||', no 2>/dev/null or heredocs, and use 'curl.exe' (not 'curl', which is an alias for Invoke-WebRequest). `
        : '') +
      `Commands are stopped after ${DEFAULT_TIMEOUT_SECONDS}s by default; ` +
      `for long builds/installs pass "timeout_seconds" (max ${MAX_TIMEOUT_SECONDS}). ` +
      `Very long output is shortened in the middle, the end is always kept.`,
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        timeout_seconds: {
          type: 'number',
          description: `Optional time limit in seconds (default ${DEFAULT_TIMEOUT_SECONDS}, max ${MAX_TIMEOUT_SECONDS})`,
        },
      },
      required: ['command']
    }
  },
  validateArgs(args: any) {
    if (!args.command || typeof args.command !== 'string') throw new Error('command is required');
  },
  async execute(args, _config, context) {
    const signal = context?.signal;
    if (signal?.aborted) return '[Operation cancelled by user]';

    const { output, code, stopReason } = await runShell(args.command, {
      signal,
      timeoutSeconds: args.timeout_seconds,
      cwd: context?.cwd,
    });
    return `${output}\n${stopReason || `[Exit code: ${code}]`}`;
  }
};
