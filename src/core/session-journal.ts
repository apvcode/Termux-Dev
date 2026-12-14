import fs from 'fs/promises';
import type { FileHandle } from 'fs/promises';
import path from 'path';
import type { Message } from './types.js';
import { appendSecureFile, ensureSecureDir } from './secure-file.js';

/**
 * The journal of a chat: what happened since the last snapshot, appended one line at a time.
 *
 * A snapshot (`<id>.json`) is written once per turn and holds the whole conversation; between two
 * snapshots the journal (`<id>.jsonl`) takes the new messages as they arrive, so a power cut in
 * the middle of a turn costs at most the message that was being written, not the turn. Nothing
 * here reads the chat or keeps a copy of it in memory: a line is built from the message that is
 * new and appended.
 *
 * The lines are plain JSON, one per line:
 *
 *   {"g":3,"k":"h","b":12,"s":{...}}   a new generation starts: the snapshot had 12 messages
 *   {"g":3,"k":"m","v":{...}}          one message
 *   {"g":3,"k":"s","s":{...}}          the fields around the messages (cost, model, title)
 *
 * `g` is the generation. A snapshot says which generation continues it, so a journal from before
 * that snapshot is never merged on top of it: a crash between the snapshot and the truncation
 * cannot duplicate messages. A half-written last line (the power went out while appending) is
 * dropped: it is not a line yet.
 */

export const journalPathFor = (sessionsDir: string, sessionId: string): string =>
  path.join(sessionsDir, `${sessionId}.jsonl`);

/** What a chat is besides its messages. Kept in the journal so a chat can be rebuilt from it alone. */
export interface JournalUsage {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  lastPromptTokens?: number;
}

export interface JournalMeta {
  title?: string;
  model?: string;
  planMode?: boolean;
  execMode?: 'agent' | 'yolo' | 'extra';
  totalCost?: number;
  costEstimated?: boolean;
  usage?: JournalUsage;
  updatedAt?: number;
  createdAt?: number;
  cwd?: string;
}

export interface JournalRead {
  /** False when there is no journal file (the usual case: a turn ended and the snapshot has it all). */
  exists: boolean;
  /** The generation of the lines that follow (0 when the journal is empty). */
  gen: number;
  /** How many messages the snapshot had when this generation started. */
  base: number;
  meta: JournalMeta;
  messages: Message[];
}

const emptyJournal = (exists = false): JournalRead => ({ exists, gen: 0, base: 0, meta: {}, messages: [] });

/** Reads the journal. Never throws: a chat that cannot be read is a chat with nothing in the journal. */
export async function readJournal(file: string): Promise<JournalRead> {
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch {
    return emptyJournal();
  }

  let current = emptyJournal(true);
  const parts = raw.split('\n');
  // The last piece is a line only when the file ends with a newline; otherwise it is half a line.
  if (parts.length > 0 && parts[parts.length - 1] !== '') parts.pop();

  for (const line of parts) {
    if (!line) continue;
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // one broken line does not throw away the rest of the chat
    }
    const gen = typeof entry?.g === 'number' ? entry.g : -1;
    if (gen < 0) continue;

    if (entry.k === 'h') {
      // A newer generation: whatever came before belonged to the snapshot before it.
      if (gen >= current.gen) {
        current = {
          exists: true,
          gen,
          base: typeof entry.b === 'number' ? entry.b : 0,
          meta: { ...(entry.s || {}) },
          messages: [],
        };
      }
      continue;
    }
    if (gen !== current.gen) continue;

    if (entry.k === 'm' && entry.v && typeof entry.v === 'object') {
      current.messages.push(entry.v as Message);
    } else if (entry.k === 's' && entry.s && typeof entry.s === 'object') {
      current.meta = { ...current.meta, ...entry.s };
    }
  }

  return current;
}

/** The fields of a chat that a snapshot of it carries, without the messages. */
function metaLineFields(meta: JournalMeta): string {
  const fields: JournalMeta = {};
  for (const key of ['title', 'model', 'planMode', 'execMode', 'totalCost', 'costEstimated', 'updatedAt', 'createdAt', 'cwd'] as const) {
    const value = (meta as any)[key];
    if (value !== undefined) (fields as any)[key] = value;
  }
  return JSON.stringify(fields);
}

/**
 * Starts a new generation: the file is cut and the header of the snapshot that just went to disk
 * is written. The truncation is the same call as the first append, so a crash leaves either the
 * old journal (which the new snapshot ignores) or the new header.
 */
export async function resetJournal(file: string, gen: number, base: number, meta: JournalMeta): Promise<void> {
  await ensureSecureDir(path.dirname(file)).catch(() => undefined);
  const line = `{"g":${gen},"k":"h","b":${base},"s":${metaLineFields(meta)}}\n`;
  await fs.writeFile(file, line, { encoding: 'utf8', mode: 0o600 });
  try {
    await fs.chmod(file, 0o600);
  } catch {}
  // Once per turn: the header has to be there before the first message of the generation is.
  await syncJournal(file);
}

/** Adds one message to the journal. No fsync: see `syncJournal` for when it has to be on the disk. */
export async function appendJournalMessage(file: string, gen: number, message: Message): Promise<void> {
  await appendSecureFile(file, `{"g":${gen},"k":"m","v":${JSON.stringify(message)}}\n`);
}

/** The fields around the messages changed (the cost grew, the title was made): one short line. */
export async function appendJournalMeta(file: string, gen: number, meta: JournalMeta): Promise<void> {
  await appendSecureFile(file, `{"g":${gen},"k":"s","s":${metaLineFields(meta)}}\n`);
}

/**
 * Makes sure what was appended is on the disk, not only in the cache of the system: a power cut
 * takes the cache with it. Called after a tool result and at the end of a turn, not per delta.
 */
export async function syncJournal(file: string): Promise<void> {
  let handle: FileHandle | null = null;
  try {
    // 'r+': write access is what fsync needs on Windows, and a journal that is not there is not
    // worth creating just to sync it.
    handle = await fs.open(file, 'r+');
    await handle.sync();
  } catch {
    // No journal (nothing was appended yet) or a file system that cannot sync it: nothing to do.
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * The generation of the first line of a journal, or null when it has none. Read on its own so that a
 * chat can ask "does the journal on the disk belong to this snapshot?" without reading it all.
 */
export async function journalHeaderGen(file: string): Promise<number | null> {
  let handle: FileHandle | null = null;
  try {
    handle = await fs.open(file, 'r');
    const buffer = Buffer.alloc(2048);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const first = buffer.subarray(0, bytesRead).toString('utf8').split('\n')[0];
    const entry = JSON.parse(first);
    return entry?.k === 'h' && typeof entry.g === 'number' ? entry.g : null;
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Forgets the journal of a chat that is being deleted. */
export async function deleteJournal(file: string): Promise<void> {
  await fs.rm(file, { force: true }).catch(() => undefined);
}

/**
 * The messages of a chat: the snapshot plus the journal that continues it. The journal counts only
 * when the snapshot names its generation; messages the snapshot already has (a generation that
 * started before it was written) are skipped.
 */
export function mergeJournal(
  snapshot: { journalGen?: number; messages: Message[] },
  journal: JournalRead,
): Message[] {
  const base = snapshot.messages;
  if (!journal.exists || journal.gen === 0 || journal.messages.length === 0) return base;
  if (snapshot.journalGen !== journal.gen) return base;
  const fresh = journal.base > 0 ? journal.messages.slice(Math.max(0, base.length - journal.base)) : journal.messages;
  return [...base, ...fresh];
}
