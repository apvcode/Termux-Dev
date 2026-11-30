/**
 * A crash inside the program (not a network error or a failed tool).
 *
 * The stack goes to ~/.devx/logs/runtime.log: printed into the middle of a live frame it tells
 * nobody anything, and the frame that is on screen covers it. One short line is printed where the
 * conversation goes, the terminal is put back into a state where typing still works, and the
 * turn that was running is cancelled. The prompt lives on: a single bad answer or a stream that
 * broke must not close the chat.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

/** Where the stack of a crash is written (override for tests). */
export function runtimeLogFile(): string {
  return process.env.DEVX_RUNTIME_LOG || path.join(os.homedir(), '.devx', 'logs', 'runtime.log');
}

function appendLog(details: string): void {
  try {
    const file = runtimeLogFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `\n[${new Date().toISOString()}] ${details}\n`);
  } catch {
    // A crash while writing the crash log must not make things worse.
  }
}

/**
 * Puts the terminal back into a usable state without taking the keyboard away from a prompt that
 * is still open: plain attributes, visible cursor, autowrap on.
 */
function restoreTerminal(): void {
  try {
    if (process.stdout.isTTY) process.stdout.write('\x1b[0m\x1b[?25h\x1b[?7h');
  } catch {}
}

export function reportRuntimeError(error: unknown, abort: (() => void) | null = null): void {
  const details = error instanceof Error ? error.stack || error.message : String(error);
  appendLog(details);
  restoreTerminal();
  const first = details.split('\n')[0];
  // console.error goes through whatever owns the screen (the typing frame erases itself around it).
  console.error('\n[devx runtime error]:', first);
  console.error(`[devx] the full stack is in ${runtimeLogFile()}`);
  process.exitCode = 1;
  abort?.();
}
