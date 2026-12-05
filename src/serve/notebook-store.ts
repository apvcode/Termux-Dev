import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { ChatStore, ModelRef, newId } from './chat-store.js';

export type NotebookKind = 'study' | 'ideas';
export type SrsRating = 'again' | 'hard' | 'good' | 'easy';

export interface NotebookRecord {
  schemaVersion: 1;
  type: 'Notebook';
  id: string;
  kind: NotebookKind;
  name: string;
  sortOrder: number;
  description: string;
  instructions: string;
  goal: string;
  look: { icon: string; color: string };
  useNotes: boolean;
  defaultModel: ModelRef | null;
  cheatsheet: string;
  pinned: boolean;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface NotebookListItem extends NotebookRecord {
  sourceCount: number;
  cardCount: number;
  dueCount: number;
}

export interface SourceRecord {
  schemaVersion: 1;
  type: 'Source';
  id: string;
  spaceKind: NotebookKind;
  spaceId: string;
  kind: 'text' | 'web' | 'file' | 'image' | 'pdf';
  title: string;
  mime: string;
  size: number;
  url: string | null;
  blobHash: string | null;
  enabled: boolean;
  summary: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface FlashcardSrs {
  algorithm: 'sm2';
  dueAt: number;
  intervalDays: number;
  easeFactor: number;
  reps: number;
  lapses: number;
  lastReviewedAt: number | null;
  lastRating: SrsRating | null;
}

export interface FlashcardRecord {
  schemaVersion: 1;
  type: 'Flashcard';
  id: string;
  notebookId: string;
  front: string;
  back: string;
  topic: string;
  srs: FlashcardSrs;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface ConceptNode {
  id: string;
  name: string;
  note: string;
}

export interface ConceptLink {
  fromId: string;
  toId: string;
  label: string;
}

export interface ConceptMapRecord {
  schemaVersion: 1;
  type: 'ConceptMap';
  id: string;
  notebookId: string;
  concepts: ConceptNode[];
  links: ConceptLink[];
  updatedAt: number;
  deletedAt: number | null;
}

export interface NotebookFullData {
  notebook: NotebookRecord;
  sources: SourceRecord[];
  cards: FlashcardRecord[];
  conceptMap: ConceptMapRecord;
  dueCount: number;
}

const DAY_MS = 86_400_000;
const AGAIN_DELAY_MS = 10 * 60 * 1000;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{4,80}$/;

function writeAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readJsonSafe<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function createInitialSrs(now = Date.now()): FlashcardSrs {
  return {
    algorithm: 'sm2',
    dueAt: now,
    intervalDays: 0,
    easeFactor: 2.5,
    reps: 0,
    lapses: 0,
    lastReviewedAt: null,
    lastRating: null,
  };
}

/** Pure SM-2 spaced repetition state transition matching spec. */
export function applySm2Review(
  srs: FlashcardSrs,
  rating: SrsRating,
  now = Date.now(),
): FlashcardSrs {
  const prevInterval = Math.max(0, Number(srs.intervalDays) || 0);
  const ef = Math.min(3.0, Math.max(1.3, Number(srs.easeFactor) || 2.5));
  const prevReps = Math.max(0, Number(srs.reps) || 0);
  const prevLapses = Math.max(0, Number(srs.lapses) || 0);

  if (rating === 'again') {
    return {
      algorithm: 'sm2',
      dueAt: now + AGAIN_DELAY_MS,
      intervalDays: 0,
      easeFactor: Math.max(1.3, +(ef - 0.2).toFixed(2)),
      reps: 0,
      lapses: prevLapses + 1,
      lastReviewedAt: now,
      lastRating: 'again',
    };
  }

  const nextReps = prevReps + 1;
  let intervalDays: number;
  let nextEf = ef;

  if (rating === 'hard') {
    intervalDays =
      nextReps === 1
        ? 1
        : Math.min(365, Math.max(1, Math.round(Math.max(1, prevInterval) * 1.2)));
    nextEf = Math.max(1.3, +(ef - 0.15).toFixed(2));
  } else if (rating === 'good') {
    intervalDays =
      nextReps === 1
        ? 1
        : nextReps === 2
          ? 6
          : Math.min(365, Math.max(1, Math.round(Math.max(1, prevInterval) * ef)));
  } else {
    intervalDays =
      nextReps === 1
        ? 4
        : Math.min(365, Math.max(1, Math.round(Math.max(1, prevInterval) * ef * 1.3)));
    nextEf = Math.min(3.0, +(ef + 0.15).toFixed(2));
  }

  return {
    algorithm: 'sm2',
    dueAt: now + intervalDays * DAY_MS,
    intervalDays,
    easeFactor: nextEf,
    reps: nextReps,
    lapses: prevLapses,
    lastReviewedAt: now,
    lastRating: rating,
  };
}

function classifySourceKind(mime: string, title: string, requested?: SourceRecord['kind']): SourceRecord['kind'] {
  if (requested === 'web') return 'web';
  if (requested === 'text') return 'text';
  const m = mime.toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf' || title.toLowerCase().endsWith('.pdf')) return 'pdf';
  return requested ?? 'file';
}

export class NotebookStore {
  readonly notebooksFile: string;
  readonly notebooksDir: string;

  constructor(
    readonly devxDir: string,
    private chatStore: ChatStore,
  ) {
    this.notebooksFile = path.join(devxDir, 'notebooks.json');
    this.notebooksDir = path.join(devxDir, 'notebooks');
  }

  private ensureSafeId(id: string, label = 'notebookId'): string {
    if (typeof id !== 'string' || !SAFE_ID_RE.test(id)) {
      throw new Error(`Invalid ${label}`);
    }
    return id;
  }

  private sourcesFile(notebookId: string): string {
    return path.join(this.notebooksDir, `${this.ensureSafeId(notebookId)}.sources.json`);
  }

  private cardsFile(notebookId: string): string {
    return path.join(this.notebooksDir, `${this.ensureSafeId(notebookId)}.cards.json`);
  }

  private mapFile(notebookId: string): string {
    return path.join(this.notebooksDir, `${this.ensureSafeId(notebookId)}.map.json`);
  }

  private readNotebooksRaw(): NotebookRecord[] {
    const raw = readJsonSafe<NotebookRecord[]>(this.notebooksFile, []);
    return Array.isArray(raw) ? raw : [];
  }

  private writeNotebooksRaw(list: NotebookRecord[]): void {
    writeAtomic(this.notebooksFile, JSON.stringify(list, null, 2));
  }

  listNotebooks(includeArchived = false): NotebookListItem[] {
    const now = Date.now();
    return this.readNotebooksRaw()
      .filter((n) => !n.deletedAt && (includeArchived || !n.archived))
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return b.updatedAt - a.updatedAt;
      })
      .map((nb) => {
        const sources = this.listSources(nb.id);
        const cards = this.listCards(nb.id);
        const dueCount = cards.filter((c) => c.srs.dueAt <= now).length;
        return {
          ...nb,
          sourceCount: sources.length,
          cardCount: cards.length,
          dueCount,
        };
      });
  }

  getNotebook(id: string): NotebookRecord | null {
    this.ensureSafeId(id);
    return this.readNotebooksRaw().find((n) => n.id === id && !n.deletedAt) ?? null;
  }

  getNotebookData(id: string): NotebookFullData | null {
    const notebook = this.getNotebook(id);
    if (!notebook) return null;
    const sources = this.listSources(id);
    const cards = this.listCards(id);
    const conceptMap = this.getConceptMap(id);
    const now = Date.now();
    return {
      notebook,
      sources,
      cards,
      conceptMap,
      dueCount: cards.filter((c) => c.srs.dueAt <= now).length,
    };
  }

  createNotebook(input: {
    name: string;
    kind?: NotebookKind;
    description?: string;
    instructions?: string;
    goal?: string;
    look?: { icon?: string; color?: string };
    defaultModel?: ModelRef | null;
    cheatsheet?: string;
  }): NotebookRecord {
    const name = String(input.name ?? '').trim();
    if (!name) throw new Error('Notebook name is required');
    const now = Date.now();
    const list = this.readNotebooksRaw();
    const kind: NotebookKind = input.kind === 'ideas' ? 'ideas' : 'study';
    const record: NotebookRecord = {
      schemaVersion: 1,
      type: 'Notebook',
      id: newId(),
      kind,
      name: name.slice(0, 120),
      sortOrder: list.length,
      description: String(input.description ?? '').trim(),
      instructions: String(input.instructions ?? ''),
      goal: String(input.goal ?? '').trim(),
      look: {
        icon: String(input.look?.icon || (kind === 'ideas' ? 'bulb' : 'book')),
        color: String(input.look?.color || (kind === 'ideas' ? '#f59e0b' : '#8b5cf6')),
      },
      useNotes: true,
      defaultModel: input.defaultModel ?? null,
      cheatsheet: String(input.cheatsheet ?? ''),
      pinned: false,
      archived: false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    list.push(record);
    this.writeNotebooksRaw(list);
    return record;
  }

  updateNotebook(
    id: string,
    patch: Partial<
      Pick<
        NotebookRecord,
        | 'kind'
        | 'name'
        | 'description'
        | 'instructions'
        | 'goal'
        | 'look'
        | 'defaultModel'
        | 'cheatsheet'
        | 'pinned'
        | 'archived'
        | 'sortOrder'
      >
    >,
  ): NotebookRecord | null {
    this.ensureSafeId(id);
    const list = this.readNotebooksRaw();
    const idx = list.findIndex((n) => n.id === id && !n.deletedAt);
    if (idx < 0) return null;
    const prev = list[idx];
    const nextName = patch.name !== undefined ? String(patch.name).trim().slice(0, 120) : prev.name;
    if (!nextName) throw new Error('Notebook name cannot be empty');
    const next: NotebookRecord = {
      ...prev,
      kind: patch.kind === 'ideas' || patch.kind === 'study' ? patch.kind : prev.kind,
      name: nextName,
      description: patch.description !== undefined ? String(patch.description).trim() : prev.description,
      instructions: patch.instructions !== undefined ? String(patch.instructions) : prev.instructions,
      goal: patch.goal !== undefined ? String(patch.goal).trim() : prev.goal,
      look: patch.look
        ? {
            icon: String(patch.look.icon || prev.look.icon),
            color: String(patch.look.color || prev.look.color),
          }
        : prev.look,
      defaultModel: patch.defaultModel !== undefined ? patch.defaultModel : prev.defaultModel,
      cheatsheet: patch.cheatsheet !== undefined ? String(patch.cheatsheet) : prev.cheatsheet,
      pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : prev.pinned,
      archived: patch.archived !== undefined ? Boolean(patch.archived) : prev.archived,
      sortOrder: typeof patch.sortOrder === 'number' ? patch.sortOrder : prev.sortOrder,
      updatedAt: Date.now(),
    };
    list[idx] = next;
    this.writeNotebooksRaw(list);
    return next;
  }

  deleteNotebook(id: string): boolean {
    this.ensureSafeId(id);
    const list = this.readNotebooksRaw();
    const idx = list.findIndex((n) => n.id === id && !n.deletedAt);
    if (idx < 0) return false;
    list.splice(idx, 1);
    this.writeNotebooksRaw(list);

    for (const file of [this.sourcesFile(id), this.cardsFile(id), this.mapFile(id)]) {
      try {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } catch {}
    }
    return true;
  }

  listSources(notebookId: string): SourceRecord[] {
    const raw = readJsonSafe<SourceRecord[]>(this.sourcesFile(notebookId), []);
    return (Array.isArray(raw) ? raw : []).filter((s) => !s.deletedAt);
  }

  private writeSources(notebookId: string, sources: SourceRecord[]): void {
    writeAtomic(this.sourcesFile(notebookId), JSON.stringify(sources, null, 2));
  }

  addSource(
    notebookId: string,
    input: {
      kind?: SourceRecord['kind'];
      title: string;
      text?: string;
      dataBase64?: string;
      mime?: string;
      url?: string | null;
      summary?: string;
    },
  ): SourceRecord {
    const nb = this.getNotebook(notebookId);
    if (!nb) throw new Error('Notebook not found');
    const title = String(input.title ?? '').trim().slice(0, 180) || 'Источник';
    const mime = String(input.mime || 'text/plain').slice(0, 120);
    const kind = classifySourceKind(mime, title, input.kind);

    let buf: Buffer;
    if (typeof input.dataBase64 === 'string' && input.dataBase64.length > 0) {
      const clean = input.dataBase64.replace(/^data:[^;]+;base64,/, '');
      buf = Buffer.from(clean, 'base64');
    } else {
      buf = Buffer.from(String(input.text ?? ''), 'utf8');
    }

    const { hash, size } = this.chatStore.saveBlob(buf);
    const now = Date.now();
    const rec: SourceRecord = {
      schemaVersion: 1,
      type: 'Source',
      id: newId(),
      spaceKind: nb.kind,
      spaceId: nb.id,
      kind,
      title,
      mime,
      size,
      url: input.url ?? null,
      blobHash: hash,
      enabled: true,
      summary: String(input.summary ?? ''),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const list = this.listSources(notebookId);
    list.push(rec);
    this.writeSources(notebookId, list);
    this.touchNotebook(notebookId);
    return rec;
  }

  toggleSource(notebookId: string, sourceId: string, enabled?: boolean): SourceRecord {
    this.ensureSafeId(sourceId, 'sourceId');
    const list = this.listSources(notebookId);
    const idx = list.findIndex((s) => s.id === sourceId);
    if (idx < 0) throw new Error('Source not found');
    const next: SourceRecord = {
      ...list[idx],
      enabled: enabled !== undefined ? Boolean(enabled) : !list[idx].enabled,
      updatedAt: Date.now(),
    };
    list[idx] = next;
    this.writeSources(notebookId, list);
    return next;
  }

  deleteSource(notebookId: string, sourceId: string): boolean {
    this.ensureSafeId(sourceId, 'sourceId');
    const list = this.listSources(notebookId);
    const next = list.filter((s) => s.id !== sourceId);
    if (next.length === list.length) return false;
    this.writeSources(notebookId, next);
    this.touchNotebook(notebookId);
    return true;
  }

  readSourceText(notebookId: string, sourceId: string): { source: SourceRecord; text: string } {
    this.ensureSafeId(sourceId, 'sourceId');
    const source = this.listSources(notebookId).find((s) => s.id === sourceId);
    if (!source) throw new Error('Source not found');
    if (!source.blobHash) return { source, text: source.summary || '' };
    const buf = this.chatStore.readBlob(source.blobHash);
    if (!buf) return { source, text: '' };
    if (source.kind === 'image' || source.kind === 'pdf') {
      return { source, text: `[${source.kind}: ${source.title}, ${source.size} bytes]` };
    }
    return { source, text: buf.toString('utf8') };
  }

  collectEnabledSourcesContext(notebookId: string, maxChars = 32_000): string {
    const sources = this.listSources(notebookId).filter((s) => s.enabled);
    if (sources.length === 0) return '';
    const chunks: string[] = [];
    let used = 0;

    for (const src of sources) {
      const { text } = this.readSourceText(notebookId, src.id);
      const header = `### Source: ${src.title}${src.url ? ` (${src.url})` : ''}\n`;
      const body = text.trim();
      const entry = `${header}${body}\n`;
      if (used + entry.length <= maxChars) {
        chunks.push(entry);
        used += entry.length;
      } else {
        const remaining = maxChars - used - header.length - 20;
        if (remaining > 80) {
          chunks.push(`${header}${body.slice(0, remaining)}\n...[truncated]\n`);
        }
        break;
      }
    }
    return chunks.join('\n');
  }

  listCards(notebookId: string): FlashcardRecord[] {
    const raw = readJsonSafe<FlashcardRecord[]>(this.cardsFile(notebookId), []);
    return (Array.isArray(raw) ? raw : []).filter((c) => !c.deletedAt);
  }

  private writeCards(notebookId: string, cards: FlashcardRecord[]): void {
    writeAtomic(this.cardsFile(notebookId), JSON.stringify(cards, null, 2));
  }

  createCard(
    notebookId: string,
    input: { front: string; back: string; topic?: string },
  ): FlashcardRecord {
    const [created] = this.createCardsBatch(notebookId, [input]);
    return created;
  }

  createCardsBatch(
    notebookId: string,
    inputs: Array<{ front: string; back: string; topic?: string }>,
  ): FlashcardRecord[] {
    const nb = this.getNotebook(notebookId);
    if (!nb) throw new Error('Notebook not found');
    const list = this.listCards(notebookId);
    const created: FlashcardRecord[] = [];
    const now = Date.now();

    for (const item of inputs) {
      const front = String(item.front ?? '').trim().slice(0, 400);
      const back = String(item.back ?? '').trim().slice(0, 1200);
      if (!front || !back) continue;
      const card: FlashcardRecord = {
        schemaVersion: 1,
        type: 'Flashcard',
        id: newId(),
        notebookId,
        front,
        back,
        topic: String(item.topic ?? '').trim().slice(0, 40),
        srs: createInitialSrs(now),
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      list.push(card);
      created.push(card);
    }

    if (created.length === 0) throw new Error('Flashcard front and back are required');
    this.writeCards(notebookId, list);
    this.touchNotebook(notebookId);
    return created;
  }

  updateCard(
    notebookId: string,
    cardId: string,
    patch: Partial<{ front: string; back: string; topic: string }>,
  ): FlashcardRecord {
    this.ensureSafeId(cardId, 'cardId');
    const list = this.listCards(notebookId);
    const idx = list.findIndex((c) => c.id === cardId);
    if (idx < 0) throw new Error('Flashcard not found');
    const prev = list[idx];
    const nextFront = patch.front !== undefined ? String(patch.front).trim().slice(0, 400) : prev.front;
    const nextBack = patch.back !== undefined ? String(patch.back).trim().slice(0, 1200) : prev.back;
    if (!nextFront || !nextBack) throw new Error('Flashcard front and back cannot be empty');
    const updated: FlashcardRecord = {
      ...prev,
      front: nextFront,
      back: nextBack,
      topic: patch.topic !== undefined ? String(patch.topic).trim().slice(0, 40) : prev.topic,
      updatedAt: Date.now(),
    };
    list[idx] = updated;
    this.writeCards(notebookId, list);
    return updated;
  }

  deleteCard(notebookId: string, cardId: string): boolean {
    this.ensureSafeId(cardId, 'cardId');
    const list = this.listCards(notebookId);
    const next = list.filter((c) => c.id !== cardId);
    if (next.length === list.length) return false;
    this.writeCards(notebookId, next);
    this.touchNotebook(notebookId);
    return true;
  }

  reviewCard(notebookId: string, cardId: string, rating: SrsRating, now = Date.now()): FlashcardRecord {
    this.ensureSafeId(cardId, 'cardId');
    if (!['again', 'hard', 'good', 'easy'].includes(rating)) {
      throw new Error('Invalid SRS rating');
    }
    const list = this.listCards(notebookId);
    const idx = list.findIndex((c) => c.id === cardId);
    if (idx < 0) throw new Error('Flashcard not found');
    const updated: FlashcardRecord = {
      ...list[idx],
      srs: applySm2Review(list[idx].srs, rating, now),
      updatedAt: now,
    };
    list[idx] = updated;
    this.writeCards(notebookId, list);
    return updated;
  }

  getConceptMap(notebookId: string): ConceptMapRecord {
    this.ensureSafeId(notebookId);
    const existing = readJsonSafe<ConceptMapRecord | null>(this.mapFile(notebookId), null);
    if (existing && !existing.deletedAt && Array.isArray(existing.concepts) && Array.isArray(existing.links)) {
      return existing;
    }
    return {
      schemaVersion: 1,
      type: 'ConceptMap',
      id: newId(),
      notebookId,
      concepts: [],
      links: [],
      updatedAt: 0,
      deletedAt: null,
    };
  }

  saveConceptMap(
    notebookId: string,
    concepts: ConceptNode[],
    links: ConceptLink[],
  ): ConceptMapRecord {
    const nb = this.getNotebook(notebookId);
    if (!nb) throw new Error('Notebook not found');
    const existing = this.getConceptMap(notebookId);

    const cleanConcepts: ConceptNode[] = [];
    const validIds = new Set<string>();
    for (const c of (concepts || []).slice(0, 60)) {
      const id = String(c?.id || '').trim() || newId();
      const name = String(c?.name || '').trim().slice(0, 50);
      if (!name || validIds.has(id)) continue;
      validIds.add(id);
      cleanConcepts.push({
        id,
        name,
        note: String(c?.note || '').trim().slice(0, 300),
      });
    }

    const cleanLinks: ConceptLink[] = [];
    for (const l of (links || []).slice(0, 150)) {
      const fromId = String(l?.fromId || '').trim();
      const toId = String(l?.toId || '').trim();
      if (!validIds.has(fromId) || !validIds.has(toId) || fromId === toId) continue;
      cleanLinks.push({
        fromId,
        toId,
        label: String(l?.label || '').trim().slice(0, 30),
      });
    }

    const next: ConceptMapRecord = {
      schemaVersion: 1,
      type: 'ConceptMap',
      id: existing.id,
      notebookId,
      concepts: cleanConcepts,
      links: cleanLinks,
      updatedAt: Date.now(),
      deletedAt: null,
    };
    writeAtomic(this.mapFile(notebookId), JSON.stringify(next, null, 2));
    this.touchNotebook(notebookId);
    return next;
  }

  private touchNotebook(notebookId: string): void {
    const list = this.readNotebooksRaw();
    const idx = list.findIndex((n) => n.id === notebookId);
    if (idx >= 0) {
      list[idx] = { ...list[idx], updatedAt: Date.now() };
      this.writeNotebooksRaw(list);
    }
  }

  importNotebook(nb: NotebookRecord): void {
    this.ensureSafeId(nb.id, 'notebookId');
    const list = this.readNotebooksRaw();
    const idx = list.findIndex((n) => n.id === nb.id);
    if (idx >= 0) list[idx] = { ...nb, deletedAt: null };
    else list.push({ ...nb, deletedAt: null });
    this.writeNotebooksRaw(list);
  }

  importSource(src: SourceRecord): void {
    this.ensureSafeId(src.spaceId, 'notebookId');
    this.ensureSafeId(src.id, 'sourceId');
    const list = this.listSources(src.spaceId);
    const idx = list.findIndex((s) => s.id === src.id);
    if (idx >= 0) list[idx] = { ...src, deletedAt: null };
    else list.push({ ...src, deletedAt: null });
    this.writeSources(src.spaceId, list);
  }

  importCard(card: FlashcardRecord): void {
    this.ensureSafeId(card.notebookId, 'notebookId');
    this.ensureSafeId(card.id, 'cardId');
    const list = this.listCards(card.notebookId);
    const idx = list.findIndex((c) => c.id === card.id);
    if (idx >= 0) list[idx] = { ...card, deletedAt: null };
    else list.push({ ...card, deletedAt: null });
    this.writeCards(card.notebookId, list);
  }

  importConceptMap(cm: ConceptMapRecord): void {
    this.ensureSafeId(cm.notebookId, 'notebookId');
    writeAtomic(this.mapFile(cm.notebookId), JSON.stringify({ ...cm, deletedAt: null }, null, 2));
  }
}
