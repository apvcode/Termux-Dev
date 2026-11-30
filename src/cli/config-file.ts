import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { writeSecureFile } from '../core/secure-file.js';

/**
 * Writing ~/.devxrc.json in a way that survives the things that go wrong on a real desktop.
 *
 * The file was already written aside and renamed, so a crash never left half of it. What it did
 * not survive, and what looked like "devx forgets my settings when I close the window":
 *
 *  - a rename that fails with EPERM or EBUSY on Windows, where a virus scanner, a synced folder
 *    (OneDrive, Dropbox) or the process being killed holds the file for a moment: retried;
 *  - a window closed while the write was running: the previous version is kept as `.bak`, so the
 *    next start has something to fall back on;
 *  - a write that "succeeded" but did not (a redirected path, a disk that failed quietly):
 *    the file is read again and compared.
 */

export const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY', 'EAGAIN']);

export interface WriteResult {
  /** Attempts it took (0 when the file was written on the first try). */
  retries: number;
  /** True when the previous content was kept as `<file>.bak`. */
  backup: boolean;
}

export interface WriteOptions {
  /** How many times a locked file is tried again (default 6, about 1.5 s in total). */
  attempts?: number;
  /** Time before the first retry, doubled after each failure (default 40 ms). */
  delayMs?: number;
  /** Keep the version that is on disk now as `<file>.bak` (default true). */
  backup?: boolean;
  /** Read the file back and compare (default true). */
  verify?: boolean;
  /** Waits between attempts (tests pass their own to keep the run fast). */
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.());

/** The error of a failed write, with the path in the message (a bare "EPERM" says nothing). */
export function describeWriteError(error: any, file: string): string {
  const code = error?.code ? `${error.code}: ` : '';
  return `${code}${error?.message || String(error)} (${file})`;
}

/** Backup file that goes with a config path: `~/.devxrc.json` -> `~/.devxrc.json.bak`. */
export function backupPathFor(file: string): string {
  return `${file}.bak`;
}

/**
 * Writes `text` to `file` atomically, with the retries and the checks above. Throws with a
 * readable message when it really could not be written.
 */
export async function writeConfigAtomic(file: string, text: string, options: WriteOptions = {}): Promise<WriteResult> {
  const attempts = Math.max(1, options.attempts ?? 6);
  const sleep = options.sleep ?? wait;
  const keepBackup = options.backup !== false;
  const verify = options.verify !== false;
  const tmp = `${file}.${process.pid}.tmp`;

  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 }).catch(() => null);

  let backup = false;
  if (keepBackup) {
    try {
      await fs.copyFile(file, backupPathFor(file));
      backup = true;
    } catch {
      // No file yet (the first save) or no permission for a copy: not a reason to fail the save.
    }
  }

  let delay = Math.max(1, options.delayMs ?? 40);
  let lastError: any = null;
  let retries = 0;

  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      await writeSecureFile(tmp, text);
      await fs.rename(tmp, file);
      lastError = null;
      break;
    } catch (err: any) {
      lastError = err;
      await fs.rm(tmp, { force: true }).catch(() => null);
      if (!RETRY_CODES.has(err?.code) || attempt === attempts - 1) break;
      retries++;
      await sleep(delay);
      delay *= 2;
    }
  }

  if (lastError) throw new Error(describeWriteError(lastError, file));

  if (verify) {
    let written: string | null = null;
    try {
      written = await fs.readFile(file, 'utf8');
    } catch (err: any) {
      throw new Error(describeWriteError(err, file));
    }
    if (written !== text) {
      throw new Error(`the file was written but reads back differently (${file})`);
    }
  }

  return { retries, backup };
}

/**
 * The same write, without promises: used when the process is going down (SIGHUP, a closed
 * terminal, an exit hook) and nothing may be awaited any more. The retries are a few short
 * synchronous waits, which is worth it for the file that keeps the user's settings.
 */
export function writeConfigAtomicSync(file: string, text: string, options: { attempts?: number; backup?: boolean } = {}): void {
  const attempts = Math.max(1, options.attempts ?? 4);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fsSync.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  } catch {}
  if (options.backup !== false) {
    try { fsSync.copyFileSync(file, backupPathFor(file)); } catch {}
  }
  let lastError: any = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      fsSync.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
      fsSync.renameSync(tmp, file);
      return;
    } catch (err: any) {
      lastError = err;
      try { fsSync.rmSync(tmp, { force: true }); } catch {}
      if (!RETRY_CODES.has(err?.code) || attempt === attempts - 1) break;
      // A synchronous pause: no timers may run while the process is being torn down.
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (attempt + 1)); } catch {}
    }
  }
  throw new Error(describeWriteError(lastError, file));
}
