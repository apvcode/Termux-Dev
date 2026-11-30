/**
 * Diagnostics for the terminal problems that only show on one machine.
 *
 * `DEVX_TRACE=1` appends a JSON line per event to ~/.devx/logs/trace.log: the platform and
 * terminal program, the size of every frame, what the terminal answered to the cursor-position
 * query and what happened to every config write. Without that there is no way to tell why a
 * frame jumped or why a setting was lost after the window was closed.
 *
 * Nothing is written unless the variable is set, and the file holds no text of the conversation.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const truthy = (value: unknown): boolean => ['1', 'on', 'true', 'yes'].includes(String(value ?? '').trim().toLowerCase());

export function traceEnabled(): boolean {
  return truthy(process.env.DEVX_TRACE);
}

export function traceFile(): string {
  return process.env.DEVX_TRACE_FILE || path.join(os.homedir(), '.devx', 'logs', 'trace.log');
}

/** What the terminal says about itself: the first thing to look at when the frame breaks. */
export function terminalTraceInfo(): Record<string, unknown> {
  return {
    platform: process.platform,
    arch: process.arch,
    term: process.env.TERM,
    termProgram: process.env.TERM_PROGRAM,
    wtSession: !!process.env.WT_SESSION,
    windowsBuild: process.env.WT_SESSION ? process.env.SESSIONNAME : undefined,
    columns: process.stdout.columns,
    rows: process.stdout.rows,
    isTTY: !!process.stdout.isTTY,
  };
}

const lastAt = new Map<string, number>();

/**
 * Writes one event. Appended synchronously: the line must survive the crash it is meant to explain.
 * A frame is drawn many times a second, so an event may be given a `throttleMs`: it is then written
 * at most that often (the number of skipped frames goes with the next line).
 */
export function trace(event: string, data: Record<string, unknown> = {}, throttleMs = 0): void {
  if (!traceEnabled()) return;
  const now = Date.now();
  if (throttleMs > 0) {
    const last = lastAt.get(event) ?? 0;
    if (now - last < throttleMs) return;
    lastAt.set(event, now);
  }
  try {
    const file = traceFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ at: new Date(now).toISOString(), pid: process.pid, event, ...data }) + '\n');
  } catch {
    // Diagnostics never take the program down.
  }
}

/** Writes the first line of a run (call once at start-up). */
export function traceStartup(extra: Record<string, unknown> = {}): void {
  trace('start', { ...terminalTraceInfo(), ...extra });
}
