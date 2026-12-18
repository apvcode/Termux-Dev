import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import os from 'os';
import { Message, OrchestraConfig } from './types.js';
import { ensureSecureDir } from './secure-file.js';
import { backupPathFor, writeFileAtomic } from './atomic-file.js';
import {
  JournalMeta,
  JournalUsage,
  appendJournalMessage,
  appendJournalMeta,
  deleteJournal,
  journalHeaderGen,
  journalPathFor,
  mergeJournal,
  readJournal,
  resetJournal,
  syncJournal,
} from './session-journal.js';
import { MediaIndex, externalizeImages, imagesDirFor, internalizeImages, pruneImages } from './session-media.js';

export type SessionExecMode = 'agent' | 'yolo' | 'extra';
export type SessionUsage = JournalUsage;

export interface CompactedSegment {
  at: number;
  summary: string;
  before: number;
  after: number;
  count: number;
  seconds: number;
  messages: Message[];
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  model: string;
  planMode: boolean;
  execMode?: SessionExecMode;
  orchestra?: OrchestraConfig;
  messages: Message[];
  /** The folder devx was started in (chats saved before this was recorded have none). */
  cwd?: string;
  totalCost: number;
  /** Part of totalCost is a catalogue estimate. */
  costEstimated?: boolean;
  /** Accumulated request/token counters for this session. */
  usage?: SessionUsage;
  /** The title was made by the model (not just the start of the first message). */
  titleGenerated?: boolean;
  /** Whether the session is pinned to the top of the list. */
  pinned?: boolean;
  /** Pre-compaction message segments archived for Desktop display and AI history search. */
  compactedArchive?: CompactedSegment[];
  /**
   * The generation of the journal (`<id>.jsonl`) that continues this snapshot. A journal of
   * another generation is ignored: a crash between writing the snapshot and cutting the journal
   * cannot count the same messages twice.
   */
  journalGen?: number;
}

// Read when it is needed (not when the file is loaded), so that tests can point it at a temporary folder.
const sessionsRoot = (): string => process.env.DEVX_SESSIONS_DIR || path.join(os.homedir(), '.devx', 'sessions');

/** Where the chats are saved. */
export function sessionsDir(): string {
  return sessionsRoot();
}

export class SessionManager {
  /** The id of the chat that is open now (it is in the context already, so a search of earlier chats leaves it out). */
  static activeId = '';
  /** In-memory archive of pre-compaction segments for the active session, for zero-latency search. */
  static activeArchive: CompactedSegment[] = [];

  static getActiveArchive(): CompactedSegment[] {
    return SessionManager.activeArchive;
  }

  private currentSession: ChatSession;
  /** The files of the pictures already seen (see session-media.ts). */
  private media: MediaIndex = new Map();
  /** How many messages are in the snapshot and in the journal: capture() appends only what is after them. */
  private captured = 0;
  /** The generation the appends carry (see session-journal.ts). */
  private gen = 0;
  /** The last fields written to the journal, so an unchanged cost does not write a line on every event. */
  private lastMeta = '';
  /**
   * The writes go one after another: a snapshot and the journal that follows it must not interleave,
   * or the journal would land in the generation the snapshot just cut.
   */
  private chain: Promise<void> = Promise.resolve();

  constructor(model: string, planMode: boolean) {
    this.currentSession = this.createEmptySession(model, planMode);
    SessionManager.activeId = this.currentSession.id;
    SessionManager.activeArchive = this.currentSession.compactedArchive ?? [];
  }

  private createEmptySession(model: string, planMode: boolean): ChatSession {
    const now = Date.now();
    const id = `sess_${now}_${ Math.random().toString(36).substring(2, 7) }`;
    return {
      id,
      title: 'New Session',
      createdAt: now,
      updatedAt: now,
      model,
      planMode,
      messages: [],
      cwd: process.cwd(),
      totalCost: 0
    };
  }

  /** Names the chat (after the model made a title) and keeps it from being renamed by the first message again. */
  public setTitle(title: string): void {
    this.currentSession.title = title;
    this.currentSession.titleGenerated = true;
  }

  public setPinned(pinned: boolean): void {
    if (pinned) this.currentSession.pinned = true;
    else delete this.currentSession.pinned;
  }

  public setExecMode(mode: SessionExecMode): void {
    this.currentSession.execMode = mode;
  }

  public setOrchestra(orchestra: OrchestraConfig | undefined): void {
    if (orchestra) this.currentSession.orchestra = { ...orchestra };
    else delete this.currentSession.orchestra;
  }

  public setUsage(usage: SessionUsage | undefined): void {
    if (usage) this.currentSession.usage = { ...usage };
    else delete this.currentSession.usage;
  }

  public get hasGeneratedTitle(): boolean {
    return this.currentSession.titleGenerated === true;
  }

  public getSession(): ChatSession {
    return this.currentSession;
  }

  public getCompactedArchive(): CompactedSegment[] {
    return this.currentSession.compactedArchive ?? [];
  }

  public appendCompactedSegment(seg: CompactedSegment): void {
    if (!this.currentSession.compactedArchive) {
      this.currentSession.compactedArchive = [];
    }
    this.currentSession.compactedArchive.push(seg);
    SessionManager.activeArchive = this.currentSession.compactedArchive;
  }

  public startNewSession(model: string, planMode: boolean): ChatSession {
    this.currentSession = this.createEmptySession(model, planMode);
    SessionManager.activeId = this.currentSession.id;
    SessionManager.activeArchive = [];
    this.media = new Map();
    this.captured = 0;
    this.gen = 0;
    this.lastMeta = '';
    return this.currentSession;
  }

  // ───────────────────────────── the journal ─────────────────────────────

  private get journalFile(): string {
    return journalPathFor(sessionsRoot(), this.currentSession.id);
  }

  private journalMeta(): JournalMeta {
    const s = this.currentSession;
    return {
      title: s.title,
      model: s.model,
      planMode: s.planMode,
      execMode: s.execMode,
      totalCost: s.totalCost,
      costEstimated: s.costEstimated,
      ...(s.usage ? { usage: { ...s.usage } } : {}),
      updatedAt: s.updatedAt,
      createdAt: s.createdAt,
      cwd: s.cwd,
    };
  }

  /** Copies what the caller knows into the session (the same fields a save writes). */
  private touch(totalCost: number, model?: string, planMode?: boolean, costEstimated?: boolean, execMode?: SessionExecMode): void {
    this.currentSession.totalCost = totalCost;
    if (costEstimated !== undefined) this.currentSession.costEstimated = costEstimated;
    this.currentSession.updatedAt = Date.now();
    if (model) this.currentSession.model = model;
    if (planMode !== undefined) this.currentSession.planMode = planMode;
    if (execMode !== undefined) this.currentSession.execMode = execMode;
  }

  private titleFromFirstMessage(messages: Message[]): void {
    if (this.currentSession.title !== 'New Session') return;
    const firstUserMsg = messages.find(m => m.role === 'user');
    if (firstUserMsg && firstUserMsg.content) {
      let title = firstUserMsg.content.trim().split('\n')[0];
      if (title.length > 50) {
        title = title.substring(0, 47) + '...';
      }
      this.currentSession.title = title || 'Session';
    }
  }

  /**
   * Saves what happened since the last snapshot, without writing the chat again: the new messages
   * go to the journal, one line each. A power cut now costs the message that was being written,
   * not the turn. Called while the agent works (after a tool result, after the model answers).
   *
   * When the history got shorter (the context was compacted, a message was rewound) the journal
   * cannot describe it with appends: a full snapshot is written instead, and a new generation
   * starts.
   */
  public capture(messages: Message[], totalCost: number, model?: string, planMode?: boolean, costEstimated?: boolean, execMode?: SessionExecMode): Promise<void> {
    // The chat this belongs to. A capture still waiting in the queue when the user starts or resumes
    // another one must not put its messages into the new chat's journal.
    const id = this.currentSession.id;
    const run = this.chain.then(async () => {
      if (this.currentSession.id !== id) return;
      this.touch(totalCost, model, planMode, costEstimated, execMode);
      this.titleFromFirstMessage(messages);

      // Nothing snapshotted yet, or the messages are not a continuation of what is on disk.
      if (this.gen === 0 || messages.length < this.captured) {
        await this.writeSnapshot(messages);
        return;
      }
      if (messages.length === this.captured) {
        // Only the fields around the messages moved (the cost of the last request). A line that
        // failed halfway would take the next message with it, so the whole chat is written next.
        try {
          await this.writeMeta();
        } catch {
          this.gen = 0;
          this.captured = 0;
          this.lastMeta = '';
        }
        return;
      }

      // A journal whose header is another generation (or gone: deleted by hand, restored from a
      // backup) would take the lines we are about to append and drop them on reading, because they
      // carry a generation it does not know. The whole chat goes to disk instead. Two kilobytes are
      // read for this, against the whole chat being written when it is wrong.
      if ((await journalHeaderGen(this.journalFile)) !== this.gen) {
        await this.writeSnapshot(messages);
        return;
      }

      try {
        await ensureSecureDir(sessionsRoot()).catch(() => undefined);
        // Pictures go to their files as they would in the snapshot: the journal keeps their names,
        // not a copy of the bytes.
        const tail = await externalizeImages(messages.slice(this.captured), imagesDirFor(sessionsRoot(), this.currentSession.id), this.media);
        for (const message of tail.messages) {
          await appendJournalMessage(this.journalFile, this.gen, message);
          // After each line: a write that failed halfway must not be retried from before it, or
          // the chat comes back with the messages the journal already has twice.
          this.captured++;
        }
        await this.writeMeta();
        // The message that just arrived is worth the few milliseconds of a sync: a power cut after
        // this returns does not take it away.
        if (tail.messages.length > 0) await syncJournal(this.journalFile);
      } catch (err) {
        // A line that stopped halfway has no newline: the line appended after it would be read as
        // part of it and both would be lost. The whole chat goes to disk on the next capture,
        // which cuts the journal and starts a generation that says what the snapshot has.
        this.gen = 0;
        this.captured = 0;
        this.lastMeta = '';
        throw err;
      }
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** What makes a line about the fields around the messages worth writing. */
  private metaKey(): string {
    const m = this.journalMeta();
    return JSON.stringify([m.title, m.model, m.planMode, m.execMode, m.totalCost, m.costEstimated, m.usage]);
  }

  /**
   * Writes the fields around the messages (cost, title, model) when they changed. `updatedAt`
   * alone is not a change: it moves with every event, and a line per event would be a file that
   * grows while nothing happens.
   */
  private async writeMeta(): Promise<void> {
    if (this.gen === 0) return;
    const key = this.metaKey();
    if (key === this.lastMeta) return;
    await appendJournalMeta(this.journalFile, this.gen, this.journalMeta());
    // After the line is in the file: a write that failed must be tried again by the next capture.
    this.lastMeta = key;
  }

  /** Makes sure the journal is on the disk (called at the end of a turn and when the window closes). */
  public async flush(): Promise<void> {
    await this.chain.catch(() => undefined);
    if (this.gen > 0) await syncJournal(this.journalFile);
  }

  // ───────────────────────────── the snapshot ─────────────────────────────

  public save(messages: Message[], totalCost: number, model?: string, planMode?: boolean, costEstimated?: boolean, execMode?: SessionExecMode): Promise<void> {
    const id = this.currentSession.id;
    const run = this.chain.then(() => {
      // The chat this was called for is not the open one any more: its own save went first.
      if (this.currentSession.id !== id) return undefined;
      return this.writeSnapshot(messages, totalCost, model, planMode, costEstimated, execMode);
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  /**
   * Writes the whole chat and cuts the journal. The snapshot names the generation that follows it,
   * so a crash between the two writes leaves a journal the loader ignores (see session-journal.ts).
   */
  private async writeSnapshot(messages: Message[], totalCost?: number, model?: string, planMode?: boolean, costEstimated?: boolean, execMode?: SessionExecMode): Promise<void> {
    // Transcripts contain file contents and pasted images: keep them private to the user.
    await ensureSecureDir(path.dirname(sessionsRoot()));
    await ensureSecureDir(sessionsRoot());

    this.touch(totalCost ?? this.currentSession.totalCost, model, planMode, costEstimated, execMode);

    this.currentSession.messages = messages;
    this.titleFromFirstMessage(messages);

    // Pictures go into their own files; the chat file keeps only their names.
    const imagesDir = imagesDirFor(sessionsRoot(), this.currentSession.id);
    const stored = await externalizeImages(messages, imagesDir, this.media);

    const nextGen = (this.gen || this.currentSession.journalGen || 0) + 1;
    const previous = this.currentSession.journalGen;
    this.currentSession.journalGen = nextGen;

    const filePath = path.join(sessionsRoot(), `${this.currentSession.id}.json`);
    try {
      // Durable: a snapshot that only reached the cache of the system is not a snapshot after a
      // power cut. (The settings file does not need it: its `.bak` is the way back.)
      await writeFileAtomic(filePath, JSON.stringify({ ...this.currentSession, messages: stored.messages }, null, 2), { durable: true });
    } catch (err) {
      // The snapshot did not go to disk: the journal of the old generation still describes the chat.
      this.currentSession.journalGen = previous;
      throw err;
    }

    this.gen = nextGen;
    this.captured = stored.messages.length;
    try {
      await resetJournal(this.journalFile, nextGen, stored.messages.length, this.journalMeta());
      this.lastMeta = this.metaKey();
    } catch {
      // The journal could not be cut (a full disk, a locked file): the snapshot on disk is complete,
      // and the next capture writes the whole chat again instead of appending lines into a journal
      // whose header still belongs to the generation before.
      this.gen = 0;
      this.captured = 0;
      this.lastMeta = '';
    }

    await pruneImages(imagesDir, stored.used);
  }

  // ───────────────────────────── reading ─────────────────────────────

  /**
   * The snapshot of a chat, or the copy before it when the snapshot itself is unreadable (a disk that
   * failed during the write): the chat is worth more than the turn that was in it.
   */
  private static async readSnapshot(filePath: string): Promise<ChatSession | null> {
    for (const candidate of [filePath, backupPathFor(filePath)]) {
      if (!fsSync.existsSync(candidate)) continue;
      try {
        const parsed = JSON.parse(await fs.readFile(candidate, 'utf8')) as ChatSession;
        if (parsed && typeof parsed === 'object') return parsed;
      } catch {}
    }
    return null;
  }

  public static async listSessions(): Promise<ChatSession[]> {
    if (!fsSync.existsSync(sessionsRoot())) {
      return [];
    }

    try {
      const files = await fs.readdir(sessionsRoot());
      const jsonFiles = files.filter(f => f.endsWith('.json'));
      const sessions: ChatSession[] = [];
      const seen = new Set<string>();

      for (const file of jsonFiles) {
        try {
          const sess = await SessionManager.readSnapshot(path.join(sessionsRoot(), file));
          if (!sess?.id || !Array.isArray(sess.messages)) continue;
          // The messages of the turn that is running are in the journal, not in the snapshot.
          const journal = await readJournal(journalPathFor(sessionsRoot(), sess.id));
          sess.messages = mergeJournal(sess, journal);
          if (journalContinues(sess, journal)) applyJournalMeta(sess, journal.meta);
          seen.add(sess.id);
          sessions.push(sess);
        } catch {}
      }

      // A chat whose snapshot is gone or torn but whose journal is still there: it can be opened
      // (loadSession rebuilds it from the journal), so it has to be offered here as well.
      for (const file of files.filter(f => f.endsWith('.jsonl'))) {
        const id = file.slice(0, -'.jsonl'.length);
        if (seen.has(id) || !/^[A-Za-z0-9_-]+$/.test(id)) continue;
        try {
          const recovered = sessionFromJournal(id, await readJournal(path.join(sessionsRoot(), file)));
          if (recovered) sessions.push(recovered);
        } catch {}
      }

      sessions.sort((a, b) => b.updatedAt - a.updatedAt);
      return sessions;
    } catch {
      return [];
    }
  }

  /** The id names one file in the sessions folder: anything that could leave it is not an id. */
  private static sessionFile(sessionId: string): string | null {
    return /^[A-Za-z0-9_-]+$/.test(sessionId) ? path.join(sessionsRoot(), `${sessionId}.json`) : null;
  }

  public static async loadSession(sessionId: string): Promise<ChatSession | null> {
    const filePath = SessionManager.sessionFile(sessionId);
    if (!filePath) return null;
    const journalFile = journalPathFor(sessionsRoot(), sessionId);
    const journal = await readJournal(journalFile);

    let session = await SessionManager.readSnapshot(filePath);
    if (session) {
      session.messages = mergeJournal(session, journal);
      if (journalContinues(session, journal)) applyJournalMeta(session, journal.meta);
    } else {
      // No snapshot, or one that cannot be read: the journal still says what the chat was.
      session = sessionFromJournal(sessionId, journal);
      if (!session) return null;
    }

    // The pictures were on disk all along (the journal names them like the snapshot does).
    session.messages = await internalizeImages(session.messages ?? [], imagesDirFor(sessionsRoot(), sessionId));
    return session;
  }

  public static async getSessionCwd(sessionId: string): Promise<string | undefined> {
    const filePath = SessionManager.sessionFile(sessionId);
    if (!filePath) return undefined;
    const snap = await SessionManager.readSnapshot(filePath);
    return snap?.cwd;
  }

  public static async updateMeta(sessionId: string, patch: { title?: string; pinned?: boolean }): Promise<boolean> {
    const filePath = SessionManager.sessionFile(sessionId);
    if (!filePath) return false;
    const snap = await SessionManager.readSnapshot(filePath);
    if (!snap) return false;
    if (typeof patch.title === 'string' && patch.title.trim()) {
      snap.title = patch.title.trim();
      snap.titleGenerated = true;
      snap.updatedAt = Math.max(snap.updatedAt ?? 0, Date.now());
    }
    if (typeof patch.pinned === 'boolean') {
      if (patch.pinned) snap.pinned = true;
      else delete snap.pinned;
    }
    await writeFileAtomic(filePath, JSON.stringify(snap, null, 2), { durable: true });
    return true;
  }

  public static async deleteSession(sessionId: string): Promise<boolean> {
    const filePath = SessionManager.sessionFile(sessionId);
    if (!filePath) return false;
    try {
      // A chat whose snapshot is gone lives on in its journal (listSessions offers it), so the
      // journal counts as the chat: deleting it is a deletion that worked.
      const journalFile = journalPathFor(sessionsRoot(), sessionId);
      const hadJournal = fsSync.existsSync(journalFile);
      // The chat itself first. A snapshot that cannot be removed (another program holds it) must
      // not leave a chat that lost its pictures and the turn that was running in it.
      let deleted = false;
      if (fsSync.existsSync(filePath)) {
        await fs.unlink(filePath);
        deleted = true;
      }
      await fs.rm(backupPathFor(filePath), { force: true }).catch(() => {});
      await deleteJournal(journalFile);
      await fs.rm(imagesDirFor(sessionsRoot(), sessionId), { recursive: true, force: true }).catch(() => {});
      return deleted || hadJournal;
    } catch {
      return false;
    }
  }

  public static async deleteAllSessions(): Promise<number> {
    if (!fsSync.existsSync(sessionsRoot())) return 0;
    try {
      const files = await fs.readdir(sessionsRoot());
      const jsonFiles = files.filter(f => f.endsWith('.json'));
      let count = 0;
      for (const file of jsonFiles) {
        try {
          await fs.unlink(path.join(sessionsRoot(), file));
          count++;
        } catch {}
      }
      // The journals of the chats, and those whose chat file is already gone.
      for (const name of files.filter(f => f.endsWith('.jsonl'))) {
        await fs.rm(path.join(sessionsRoot(), name), { force: true }).catch(() => {});
      }
      // The copy the atomic writer keeps of each chat.
      for (const name of files.filter(f => f.endsWith('.json.bak'))) {
        await fs.rm(path.join(sessionsRoot(), name), { force: true }).catch(() => {});
      }
      // The pictures of the chats, and those of chats whose file is already gone.
      for (const name of files.filter(f => f.endsWith('.images'))) {
        await fs.rm(path.join(sessionsRoot(), name), { recursive: true, force: true }).catch(() => {});
      }
      return count;
    } catch {
      return 0;
    }
  }

  public setLoadedSession(session: ChatSession) {
    this.currentSession = session;
    SessionManager.activeId = session.id;
    SessionManager.activeArchive = session.compactedArchive ?? [];
    this.captured = session.messages.length;
    this.gen = session.journalGen ?? 0;
    this.lastMeta = '';
  }
}

/**
 * True when the journal belongs to this snapshot: the snapshot names its generation. A journal of
 * another generation is the one from before the snapshot (a crash between the snapshot and the cut
 * of the journal left it): it holds messages the snapshot already has and fields that are older,
 * so it must not be laid over it.
 */
function journalContinues(session: { journalGen?: number }, journal: { gen: number }): boolean {
  return journal.gen !== 0 && session.journalGen === journal.gen;
}

/**
 * The fields a journal knows are newer than the snapshot it continues (they were written after
 * it was cut): the title the model made, the cost of the turn that was interrupted.
 */
function applyJournalMeta(session: ChatSession, meta: JournalMeta): void {
  if (meta.title && (meta.updatedAt ?? 0) >= (session.updatedAt ?? 0)) session.title = meta.title;
  if (meta.model) session.model = meta.model;
  if (meta.planMode !== undefined) session.planMode = meta.planMode;
  if (meta.execMode !== undefined) session.execMode = meta.execMode;
  if (meta.totalCost !== undefined) session.totalCost = meta.totalCost;
  if (meta.costEstimated !== undefined) session.costEstimated = meta.costEstimated;
  if (meta.usage) session.usage = { ...meta.usage };
  if (meta.updatedAt) session.updatedAt = Math.max(session.updatedAt ?? 0, meta.updatedAt);
  if (!session.createdAt && meta.createdAt) session.createdAt = meta.createdAt;
  if (!session.cwd && meta.cwd) session.cwd = meta.cwd;
}

/** A chat whose snapshot is gone, rebuilt from the journal alone (the part since the last snapshot). */
function sessionFromJournal(sessionId: string, journal: { exists: boolean; gen: number; meta: JournalMeta; messages: Message[] }): ChatSession | null {
  if (!journal.exists || journal.gen === 0 || journal.messages.length === 0) return null;
  const now = Date.now();
  const meta = journal.meta;
  return {
    id: sessionId,
    title: meta.title || 'Recovered session',
    createdAt: meta.createdAt || now,
    updatedAt: meta.updatedAt || now,
    model: meta.model || '',
    planMode: meta.planMode === true,
    ...(meta.execMode ? { execMode: meta.execMode } : {}),
    messages: journal.messages,
    cwd: meta.cwd,
    totalCost: meta.totalCost || 0,
    costEstimated: meta.costEstimated,
    ...(meta.usage ? { usage: { ...meta.usage } } : {}),
    journalGen: journal.gen,
  };
}
