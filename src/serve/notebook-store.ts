import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { renameSyncRetry } from '../core/atomic-file.js';
import { ChatStore, ModelRef, newId } from './chat-store.js';

export type NotebookKind = 'study' | 'ideas';
export type SrsRating = 'again' | 'hard' | 'good' | 'easy';

export interface StudyLesson {
  id: string;
  title: string;
  status: 'todo' | 'doing' | 'done';
  note?: string;
  doneDay?: number;
}

export interface StudyExamRecord {
  title: string;
  correct: number;
  total: number;
  at: number;
}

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
  reasoningEffort?: string | null;
  cheatsheet: string;
  summary?: string;
  summaryAt?: number;
  deadline?: string | null;
  lessons?: StudyLesson[];
  studyLog?: Record<string, number>;
  lastExam?: StudyExamRecord | null;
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
  spaceKind: NotebookKind | 'project';
  spaceId: string;
  kind: 'text' | 'web' | 'file' | 'image' | 'pdf' | 'video';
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
  blobHash?: string | null;
  imageMime?: string | null;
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
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

function normalizeOptionalBlobHash(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string' && SHA256_HEX_RE.test(value)) return value;
  throw new Error('Invalid flashcard blobHash');
}

function normalizeOptionalImageMime(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = String(value).trim().slice(0, 120);
  return trimmed || null;
}

function writeAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  renameSyncRetry(tmp, file);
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
  if (m.startsWith('video/')) return 'video';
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
      reasoningEffort: null,
      cheatsheet: String(input.cheatsheet ?? ''),
      deadline: null,
      lessons: [],
      studyLog: {},
      lastExam: null,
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
        | 'useNotes'
        | 'defaultModel'
        | 'reasoningEffort'
        | 'cheatsheet'
        | 'summary'
        | 'summaryAt'
        | 'deadline'
        | 'lessons'
        | 'studyLog'
        | 'lastExam'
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
      useNotes: patch.useNotes !== undefined ? Boolean(patch.useNotes) : prev.useNotes,
      defaultModel: patch.defaultModel !== undefined ? patch.defaultModel : prev.defaultModel,
      reasoningEffort: patch.reasoningEffort !== undefined ? patch.reasoningEffort : prev.reasoningEffort,
      cheatsheet: patch.cheatsheet !== undefined ? String(patch.cheatsheet) : prev.cheatsheet,
      summary: patch.summary !== undefined ? String(patch.summary) : prev.summary,
      summaryAt: patch.summaryAt !== undefined ? Number(patch.summaryAt) : prev.summaryAt,
      deadline: patch.deadline !== undefined ? (patch.deadline ? String(patch.deadline) : null) : prev.deadline,
      lessons: Array.isArray(patch.lessons) ? patch.lessons : prev.lessons,
      studyLog: patch.studyLog && typeof patch.studyLog === 'object' ? patch.studyLog : prev.studyLog,
      lastExam: patch.lastExam !== undefined ? patch.lastExam : prev.lastExam,
      pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : prev.pinned,
      archived: patch.archived !== undefined ? Boolean(patch.archived) : prev.archived,
      sortOrder: typeof patch.sortOrder === 'number' ? patch.sortOrder : prev.sortOrder,
      updatedAt: Date.now(),
    };
    list[idx] = next;
    this.writeNotebooksRaw(list);
    return next;
  }

  logStudyMinutes(id: string, minutes: number, dateKey?: string): NotebookRecord | null {
    const nb = this.getNotebook(id);
    if (!nb) return null;
    const add = Math.max(1, Math.round(minutes));
    const day = dateKey || new Date().toISOString().slice(0, 10);
    const curLog = { ...(nb.studyLog ?? {}) };
    curLog[day] = (curLog[day] ?? 0) + add;
    return this.updateNotebook(id, { studyLog: curLog });
  }

  duplicateNotebook(id: string): NotebookRecord {
    const full = this.getNotebookData(id);
    if (!full) throw new Error('Notebook not found');
    const copy = this.createNotebook({
      kind: full.notebook.kind,
      name: `${full.notebook.name} (копия)`.slice(0, 120),
      description: full.notebook.description,
      instructions: full.notebook.instructions,
      goal: full.notebook.goal,
      look: full.notebook.look,
      defaultModel: full.notebook.defaultModel,
      cheatsheet: full.notebook.cheatsheet,
    });
    if (full.notebook.lessons?.length || full.notebook.deadline) {
      this.updateNotebook(copy.id, {
        lessons: full.notebook.lessons?.map((l) => ({ ...l, id: newId() })),
        deadline: full.notebook.deadline,
        useNotes: full.notebook.useNotes,
        reasoningEffort: full.notebook.reasoningEffort,
      });
    }
    for (const src of full.sources) {
      const { text } = this.readSourceText(full.notebook.id, src.id);
      this.addSource(copy.id, {
        kind: src.kind,
        title: src.title,
        text,
        mime: src.mime,
        url: src.url ?? undefined,
        summary: src.summary,
      });
    }
    if (full.cards.length > 0) {
      this.createCardsBatch(
        copy.id,
        full.cards.map((c) => ({ front: c.front, back: c.back, topic: c.topic })),
      );
    }
    if (full.conceptMap.concepts.length > 0) {
      this.saveConceptMap(copy.id, full.conceptMap.concepts, full.conceptMap.links);
    }
    return this.getNotebook(copy.id)!;
  }

  exportNotebookMarkdown(id: string): { filename: string; content: string } {
    const full = this.getNotebookData(id);
    if (!full) throw new Error('Notebook not found');
    const nb = full.notebook;
    const lines: string[] = [`# ${nb.name}`, ''];
    if (nb.goal) lines.push(`**Цель:** ${nb.goal}`, '');
    if (nb.description) lines.push(nb.description, '');
    if (nb.cheatsheet.trim()) lines.push('## Шпаргалка', '', nb.cheatsheet.trim(), '');
    if (nb.lessons?.length) {
      lines.push('## Уроки', '');
      for (const l of nb.lessons) {
        lines.push(`- [${l.status === 'done' ? 'x' : ' '}] ${l.title}${l.note ? ` — ${l.note}` : ''}`);
      }
      lines.push('');
    }
    if (full.sources.length) {
      lines.push('## Источники', '');
      for (const s of full.sources) {
        const { text } = this.readSourceText(id, s.id);
        lines.push(`### ${s.title}${s.url ? ` (${s.url})` : ''}`, '', text.trim(), '');
      }
    }
    if (full.cards.length) {
      lines.push('## Карточки', '');
      for (const c of full.cards) {
        lines.push(`- **${c.front}**${c.topic ? ` *(${c.topic})*` : ''} — ${c.back}`);
      }
      lines.push('');
    }
    const safe = nb.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'notebook';
    return { filename: `${safe}.md`, content: lines.join('\n') };
  }

  exportNotebookPackage(id: string): { filename: string; content: string } {
    const full = this.getNotebookData(id);
    if (!full) throw new Error('Notebook not found');
    const sources = full.sources.map((s) => ({
      ...s,
      text: this.readSourceText(id, s.id).text,
    }));
    const pkg = {
      format: 'devxbook',
      version: 1,
      exportedAt: Date.now(),
      notebook: full.notebook,
      sources,
      cards: full.cards,
      conceptMap: full.conceptMap,
    };
    const safe = full.notebook.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'notebook';
    return { filename: `${safe}.devxbook`, content: JSON.stringify(pkg, null, 2) };
  }

  importNotebookPackage(pkg: any): NotebookRecord {
    if (!pkg || pkg.format !== 'devxbook' || !pkg.notebook?.name) {
      throw new Error('Неверный формат .devxbook');
    }
    const nb = this.createNotebook({
      kind: pkg.notebook.kind,
      name: pkg.notebook.name,
      description: pkg.notebook.description,
      instructions: pkg.notebook.instructions,
      goal: pkg.notebook.goal,
      look: pkg.notebook.look,
      cheatsheet: pkg.notebook.cheatsheet,
    });
    this.updateNotebook(nb.id, {
      lessons: Array.isArray(pkg.notebook.lessons) ? pkg.notebook.lessons : [],
      deadline: pkg.notebook.deadline ?? null,
      useNotes: pkg.notebook.useNotes ?? true,
    });
    if (Array.isArray(pkg.sources)) {
      for (const s of pkg.sources) {
        if (!s?.title) continue;
        this.addSource(nb.id, {
          kind: s.kind,
          title: s.title,
          text: typeof s.text === 'string' ? s.text : '',
          mime: s.mime,
          url: s.url ?? undefined,
          summary: s.summary,
        });
      }
    }
    if (Array.isArray(pkg.cards) && pkg.cards.length > 0) {
      this.createCardsBatch(
        nb.id,
        pkg.cards.map((c: any) => ({ front: c.front, back: c.back, topic: c.topic })),
      );
    }
    if (pkg.conceptMap?.concepts) {
      this.saveConceptMap(nb.id, pkg.conceptMap.concepts, pkg.conceptMap.links ?? []);
    }
    return this.getNotebook(nb.id)!;
  }

  exportCardsTsv(id: string): { filename: string; content: string } {
    const full = this.getNotebookData(id);
    if (!full) throw new Error('Notebook not found');
    const rows = full.cards.map((c) => {
      const f = c.front.replace(/[\t\r\n]+/g, ' ');
      const b = c.back.replace(/[\t\r\n]+/g, ' ');
      const t = (c.topic || '').replace(/[\t\r\n]+/g, ' ');
      return t ? `${f}\t${b}\t${t}` : `${f}\t${b}`;
    });
    const safe = full.notebook.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'cards';
    return { filename: `${safe}-cards.txt`, content: rows.join('\n') };
  }

  exportCardsCsv(id: string): { filename: string; content: string } {
    const full = this.getNotebookData(id);
    if (!full) throw new Error('Notebook not found');
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const rows = ['front,back,topic', ...full.cards.map((c) => `${esc(c.front)},${esc(c.back)},${esc(c.topic || '')}`)];
    const safe = full.notebook.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'cards';
    return { filename: `${safe}-cards.csv`, content: rows.join('\n') };
  }

  importCardsText(id: string, raw: string): FlashcardRecord[] {
    const lines = String(raw || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    const parsed: Array<{ front: string; back: string; topic?: string }> = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i === 0 && /^front\s*[,;\t]/i.test(line)) continue;
      let parts: string[];
      if (line.includes('\t')) {
        parts = line.split('\t');
      } else if (line.includes(';')) {
        parts = line.split(';');
      } else {
        parts = line.split(',');
      }
      const front = (parts[0] ?? '').replace(/^"|"$/g, '').trim();
      const back = (parts[1] ?? '').replace(/^"|"$/g, '').trim();
      const topic = (parts[2] ?? '').replace(/^"|"$/g, '').trim();
      if (front && back) parsed.push({ front, back, topic });
    }
    if (parsed.length === 0) throw new Error('Не найдено ни одной карточки (нужно 2 колонки: вопрос и ответ)');
    return this.createCardsBatch(id, parsed);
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
    this.chatStore.detachSpaceChats(id);
    return true;
  }

  listSources(notebookId: string): SourceRecord[] {
    const raw = readJsonSafe<SourceRecord[]>(this.sourcesFile(notebookId), []);
    return (Array.isArray(raw) ? raw : []).filter((s) => !s.deletedAt);
  }

  private writeSources(notebookId: string, sources: SourceRecord[]): void {
    writeAtomic(this.sourcesFile(notebookId), JSON.stringify(sources, null, 2));
  }

  /** Returns minimal space descriptor for either a notebook or a project. */
  getSpaceMeta(spaceId: string): { id: string; name: string; kind: NotebookKind | 'project'; isNotebook: boolean; description: string; instructions: string; cheatsheet: string; defaultModel: ModelRef | null } | null {
    const nb = this.getNotebook(spaceId);
    if (nb) {
      return {
        id: nb.id,
        name: nb.name,
        kind: nb.kind,
        isNotebook: true,
        description: nb.description,
        instructions: nb.instructions,
        cheatsheet: nb.cheatsheet,
        defaultModel: nb.defaultModel,
      };
    }
    const proj = this.chatStore.getProject(spaceId);
    if (proj) {
      return {
        id: proj.id,
        name: proj.name,
        kind: 'project',
        isNotebook: false,
        description: proj.description,
        instructions: proj.instructions,
        cheatsheet: proj.cheatsheet ?? '',
        defaultModel: proj.defaultModel,
      };
    }
    return null;
  }

  addSource(
    notebookId: string,
    input: {
      kind?: SourceRecord['kind'];
      title: string;
      text?: string;
      dataBase64?: string;
      blobHash?: string;
      mime?: string;
      url?: string | null;
      summary?: string;
    },
  ): SourceRecord {
    const space = this.getSpaceMeta(notebookId);
    if (!space) throw new Error('Notebook or project not found');
    const title = String(input.title ?? '').trim().slice(0, 180) || 'Источник';
    const mime = String(input.mime || 'text/plain').slice(0, 120);
    const kind = classifySourceKind(mime, title, input.kind);

    let hash: string;
    let size: number;
    if (typeof input.blobHash === 'string' && /^[a-f0-9]{64}$/i.test(input.blobHash)) {
      const existingSize = this.chatStore.blobSize(input.blobHash);
      if (existingSize === null) throw new Error('Uploaded blob not found');
      hash = input.blobHash;
      size = existingSize;
    } else if (typeof input.dataBase64 === 'string' && input.dataBase64.length > 0) {
      const clean = input.dataBase64.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(clean, 'base64');
      ({ hash, size } = this.chatStore.saveBlob(buf));
    } else {
      const buf = Buffer.from(String(input.text ?? ''), 'utf8');
      ({ hash, size } = this.chatStore.saveBlob(buf));
    }

    const now = Date.now();
    const rec: SourceRecord = {
      schemaVersion: 1,
      type: 'Source',
      id: newId(),
      spaceKind: space.kind,
      spaceId: space.id,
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
    this.touchSpace(notebookId);
    return rec;
  }

  updateSourceContent(
    spaceId: string,
    sourceId: string,
    patch: { text?: string; summary?: string; title?: string },
  ): SourceRecord {
    this.ensureSafeId(spaceId, 'spaceId');
    this.ensureSafeId(sourceId, 'sourceId');
    const list = this.listSources(spaceId);
    const idx = list.findIndex((s) => s.id === sourceId);
    if (idx < 0) throw new Error('Source not found');
    const prev = list[idx];
    let blobHash = prev.blobHash;
    let size = prev.size;
    if (patch.text !== undefined) {
      const saved = this.chatStore.saveBlob(Buffer.from(patch.text, 'utf8'));
      blobHash = saved.hash;
      size = saved.size;
    }
    const next: SourceRecord = {
      ...prev,
      title: patch.title !== undefined ? String(patch.title).trim().slice(0, 180) || prev.title : prev.title,
      summary: patch.summary !== undefined ? String(patch.summary) : prev.summary,
      blobHash,
      size,
      updatedAt: Date.now(),
    };
    list[idx] = next;
    this.writeSources(spaceId, list);
    this.touchSpace(spaceId);
    return next;
  }

  updateSourceSummary(spaceId: string, sourceId: string, summary: string): SourceRecord {
    return this.updateSourceContent(spaceId, sourceId, { summary });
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
    this.touchSpace(notebookId);
    return next;
  }

  deleteSource(notebookId: string, sourceId: string): boolean {
    this.ensureSafeId(sourceId, 'sourceId');
    const list = this.listSources(notebookId);
    const next = list.filter((s) => s.id !== sourceId);
    if (next.length === list.length) return false;
    this.writeSources(notebookId, next);
    this.touchSpace(notebookId);
    return true;
  }

  readSourceText(notebookId: string, sourceId: string): { source: SourceRecord; text: string } {
    this.ensureSafeId(sourceId, 'sourceId');
    const source = this.listSources(notebookId).find((s) => s.id === sourceId);
    if (!source) throw new Error('Source not found');
    if (!source.blobHash) return { source, text: source.summary || '' };
    const buf = this.chatStore.readBlob(source.blobHash);
    if (!buf) return { source, text: '' };
    if (source.kind === 'image' || source.kind === 'pdf' || source.kind === 'video') {
      return { source, text: `[${source.kind}: ${source.title}, ${source.size} bytes]` };
    }
    return { source, text: buf.toString('utf8') };
  }

  private touchSpace(spaceId: string): void {
    const nb = this.getNotebook(spaceId);
    if (nb) {
      this.touchNotebook(spaceId);
      return;
    }
    const proj = this.chatStore.getProject(spaceId);
    if (proj) {
      this.chatStore.updateProject(spaceId, {});
    }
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
    input: {
      front: string;
      back: string;
      topic?: string;
      blobHash?: string | null;
      imageMime?: string | null;
    },
  ): FlashcardRecord {
    const [created] = this.createCardsBatch(notebookId, [input]);
    return created;
  }

  createCardsBatch(
    notebookId: string,
    inputs: Array<{
      front: string;
      back: string;
      topic?: string;
      blobHash?: string | null;
      imageMime?: string | null;
    }>,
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
      const blobHash = normalizeOptionalBlobHash(item.blobHash);
      const imageMime = normalizeOptionalImageMime(item.imageMime);
      const card: FlashcardRecord = {
        schemaVersion: 1,
        type: 'Flashcard',
        id: newId(),
        notebookId,
        front,
        back,
        topic: String(item.topic ?? '').trim().slice(0, 40),
        ...(blobHash !== undefined ? { blobHash } : {}),
        ...(imageMime !== undefined ? { imageMime } : {}),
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
    patch: Partial<{
      front: string;
      back: string;
      topic: string;
      blobHash: string | null;
      imageMime: string | null;
    }>,
  ): FlashcardRecord {
    this.ensureSafeId(cardId, 'cardId');
    const list = this.listCards(notebookId);
    const idx = list.findIndex((c) => c.id === cardId);
    if (idx < 0) throw new Error('Flashcard not found');
    const prev = list[idx];
    const nextFront = patch.front !== undefined ? String(patch.front).trim().slice(0, 400) : prev.front;
    const nextBack = patch.back !== undefined ? String(patch.back).trim().slice(0, 1200) : prev.back;
    if (!nextFront || !nextBack) throw new Error('Flashcard front and back cannot be empty');
    const nextBlobHash = normalizeOptionalBlobHash(patch.blobHash);
    const nextImageMime = normalizeOptionalImageMime(patch.imageMime);
    const updated: FlashcardRecord = {
      ...prev,
      front: nextFront,
      back: nextBack,
      topic: patch.topic !== undefined ? String(patch.topic).trim().slice(0, 40) : prev.topic,
      ...(nextBlobHash !== undefined ? { blobHash: nextBlobHash } : {}),
      ...(nextImageMime !== undefined
        ? { imageMime: nextImageMime }
        : nextBlobHash === null
          ? { imageMime: null }
          : {}),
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
    const prev = idx >= 0 ? list[idx] : undefined;
    const merged: NotebookRecord = {
      ...(prev ?? ({} as NotebookRecord)),
      ...nb,
      schemaVersion: 1,
      type: 'Notebook',
      id: nb.id,
      name: nb.name || prev?.name || `Notebook-${nb.id}`,
      deletedAt: null,
    };
    if (idx >= 0) list[idx] = merged;
    else list.push(merged);
    this.writeNotebooksRaw(list);
  }

  blobPath(hash: string): string | null {
    return this.chatStore.blobPath(hash);
  }

  importSource(src: SourceRecord): void {
    this.ensureSafeId(src.spaceId, 'notebookId');
    this.ensureSafeId(src.id, 'sourceId');
    const nb = this.getNotebook(src.spaceId);
    const proj = nb ? null : this.chatStore.getProject(src.spaceId);
    const fallbackTs =
      (typeof nb?.updatedAt === 'number' && Number.isFinite(nb.updatedAt) && nb.updatedAt > 0
        ? nb.updatedAt
        : typeof proj?.updatedAt === 'number' && Number.isFinite(proj.updatedAt) && proj.updatedAt > 0
          ? proj.updatedAt
          : 0) || Date.now();
    const createdAt =
      typeof src.createdAt === 'number' && Number.isFinite(src.createdAt) && src.createdAt > 0
        ? src.createdAt
        : fallbackTs;
    const updatedAt =
      typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) && src.updatedAt > 0
        ? src.updatedAt
        : createdAt;
    const normalized: SourceRecord = { ...src, createdAt, updatedAt, deletedAt: null };
    const list = this.listSources(src.spaceId);
    const idx = list.findIndex((s) => s.id === src.id);
    if (idx >= 0) list[idx] = normalized;
    else list.push(normalized);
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

  /** Deletes matching sources across notebooks (by id or blobHash) and returns affected notebook IDs. */
  deleteSourceByMatch(opts: { id?: string; blobHash?: string }): string[] {
    const id = typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : '';
    const blobHash = typeof opts.blobHash === 'string' && opts.blobHash.trim() ? opts.blobHash.trim() : '';
    if (!id && !blobHash) return [];

    const affectedNotebookIds: string[] = [];
    for (const nb of this.readNotebooksRaw()) {
      if (nb.deletedAt) continue;
      const list = this.listSources(nb.id);
      const next = list.filter(
        (s) => !((id && s.id === id) || (blobHash && s.blobHash === blobHash)),
      );
      if (next.length === list.length) continue;
      this.writeSources(nb.id, next);
      this.touchNotebook(nb.id);
      affectedNotebookIds.push(nb.id);
    }
    return affectedNotebookIds;
  }

  /** Deletes all notebooks, sources, flashcards, and concept maps. */
  clearAll(): { notebooks: number } {
    const notebooks = this.readNotebooksRaw().length;
    this.writeNotebooksRaw([]);
    try {
      for (const file of fs.readdirSync(this.notebooksDir)) {
        fs.rmSync(path.join(this.notebooksDir, file), { recursive: true, force: true });
      }
    } catch {}
    return { notebooks };
  }
}
