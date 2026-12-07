import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { BUILTIN_SKILLS_DATA } from './builtin-skills.js';
import { ChatStore, newId } from './chat-store.js';
import type { NotebookStore } from './notebook-store.js';

export type TraitLevel = 0 | 1 | 2;

export type StylePreset =
  | 'default'
  | 'concise'
  | 'detailed'
  | 'friendly'
  | 'pro'
  | 'blunt'
  | 'mentor'
  | 'expert'
  | 'playful'
  | 'custom';

export interface PersonaTraits {
  length: TraitLevel;
  approach: TraitLevel;
  expertise: TraitLevel;
  examples: TraitLevel;
  structure: TraitLevel;
  warmth: TraitLevel;
  enthusiasm: TraitLevel;
  formality: TraitLevel;
  humor: TraitLevel;
  emoji: TraitLevel;
  directness: TraitLevel;
  opinions: TraitLevel;
  questions: TraitLevel;
}

export interface PersonaRecord {
  schemaVersion: 1;
  type: 'Persona';
  id: string;
  assistantName: string;
  stylePreset: StylePreset | null;
  traits: PersonaTraits;
  customInstructions: string;
  updatedAt: number;
}

export type MemoryScope = 'person' | 'project' | 'notebook';

export interface MemoryNoteRecord {
  schemaVersion: 1;
  type: 'MemoryNote';
  id: string;
  shortId: string;
  scope: MemoryScope;
  spaceId: string | null;
  text: string;
  expiresAt: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SkillRecord {
  schemaVersion: 1;
  type: 'Skill';
  id: string;
  name: string;
  slug: string;
  description: string;
  slashCommand: string | null;
  builtin: boolean;
  enabled: boolean;
  scope: 'builtin' | 'user' | 'project';
  projectId: string | null;
  instructionsMarkdown: string;
  files: Array<{
    relativePath: string;
    mime: string;
    size: number;
    blobHash: string;
  }>;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export type LibraryKind =
  | 'image'
  | 'pdf'
  | 'word'
  | 'sheet'
  | 'slides'
  | 'text'
  | 'code'
  | 'video'
  | 'site'
  | 'other';

export interface LibraryUseRef {
  chatId: string;
  chatTitle: string;
  messageId: string;
  at: number;
}

export interface LibraryFileRecord {
  schemaVersion: 1;
  type: 'LibraryFile';
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: LibraryKind;
  origin: 'sent' | 'made' | 'source';
  blobHash: string | null;
  url: string | null;
  summary: string;
  summaryState: 'ready' | 'pending' | 'failed' | 'none';
  uses: LibraryUseRef[];
  spaceIds: string[];
  firstSeenAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export const DEFAULT_PERSONA_TRAITS: PersonaTraits = {
  length: 1,
  approach: 1,
  expertise: 1,
  examples: 1,
  structure: 1,
  warmth: 1,
  enthusiasm: 1,
  formality: 1,
  humor: 1,
  emoji: 1,
  directness: 1,
  opinions: 1,
  questions: 1,
};

const VALID_PRESETS = new Set<string>([
  'default',
  'concise',
  'detailed',
  'friendly',
  'pro',
  'blunt',
  'mentor',
  'expert',
  'playful',
  'custom',
]);

const TRAIT_PROMPTS: Record<keyof PersonaTraits, [string, string]> = {
  length: [
    'Keep answers short: the answer and the one or two things that matter, no preamble, no recap.',
    'Give detailed, thorough answers: the reasoning, the cases and the details that matter. Long answers are welcome when the subject needs them.',
  ],
  approach: [
    'Give just the answer, without explaining how you got there, unless asked.',
    'Teach: explain step by step why it is so, build the idea up from the basics, and make sure the person can follow.',
  ],
  expertise: [
    'Explain in plain words, as to a beginner: no jargon, and define any term you must use.',
    'Speak to an expert: use precise technical terms freely and skip the basics.',
  ],
  examples: [
    'Do not add examples unless asked.',
    'Illustrate your points with concrete examples, and for code with a short working snippet.',
  ],
  structure: [
    'Write in plain flowing prose: no headings, no bullet lists and no tables unless the person asks or the content really needs one.',
    'Organise answers: headings, bullet lists, tables and bold key terms make them easy to scan.',
  ],
  warmth: [
    'Be cool and matter-of-fact: no small talk, no sympathy phrases.',
    'Be warm and friendly, caring and encouraging, like a good friend.',
  ],
  enthusiasm: [
    'Stay level and reserved: no exclamation marks, no excitement.',
    "Be lively and enthusiastic about the person's ideas and work.",
  ],
  formality: [
    'Write casually, like a friend would, in simple everyday words (in languages with a formal and an informal "you", use the informal one).',
    'Write formally and professionally (in languages with a formal and an informal "you", use the formal one).',
  ],
  humor: ['Stay serious: no jokes.', 'Be witty and playful: light humour and the odd joke are welcome when they fit.'],
  emoji: ['Never use emoji.', 'Use emoji often, to make the answer lively.'],
  directness: [
    'Be gentle: soften criticism and point out what is good first.',
    'Be blunt and honest: say plainly when the person is wrong or the idea is weak, push back, give no flattery and do not praise the question.',
  ],
  opinions: [
    'Stay neutral: lay out the options and their trade-offs without choosing for the person.',
    'Have opinions: when there are options, say which one you would choose and why.',
  ],
  questions: [
    'Do not ask clarifying questions: make a sensible assumption, say it in a few words and carry on.',
    'When a request is ambiguous or big, ask a short clarifying question first, before doing the work.',
  ],
};

const PRESET_PROMPTS: Record<string, string> = {};

const BUILTIN_SKILLS = BUILTIN_SKILLS_DATA;

export interface MemorySettings {
  enabled: boolean;
  summaryModel: { provider: string; model: string } | null;
}

export interface MemorySummaryRecord {
  text: string;
  at: number;
  stale: boolean;
  manual: boolean;
  prev: string;
  seen: boolean;
}

export interface ModelOverrideConfig {
  id?: string;
  name?: string;
  context?: number | null;
  maxTokens?: number | null;
  temperature?: number | null;
  format?: 'openai' | 'anthropic' | null;
}

export interface ProviderOverridesEntry {
  customModels: ModelOverrideConfig[];
  overrides: Record<string, ModelOverrideConfig>;
}

export type ProviderOverridesMap = Record<string, ProviderOverridesEntry>;

export interface TrashItemRecord {
  id: string;
  kind: 'chat' | 'project' | 'notebook';
  title: string;
  deletedAt: number;
  expiresAt: number;
  chatsCount?: number;
  payload: any;
}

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

function clampTrait(val: any, fallback: TraitLevel = 1): TraitLevel {
  const n = Number(val);
  if (n === 0 || n === 1 || n === 2) return n;
  return fallback;
}

function makeShortId(existing: Set<string>): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    let out = '';
    for (let i = 0; i < 5; i++) {
      out += chars[crypto.randomInt(0, chars.length)];
    }
    if (!existing.has(out)) return out;
  }
  return crypto.randomBytes(3).toString('hex').slice(0, 5);
}

function normalizeSlug(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || `skill-${Date.now().toString(36)}`;
}

function normalizeSlash(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = String(input).trim().toLowerCase();
  if (!s) return null;
  if (!s.startsWith('/')) s = `/${s}`;
  s = `/${s.slice(1).replace(/[^a-z0-9_-]+/g, '-')}`;
  return s.length > 1 ? s.slice(0, 40) : null;
}

export function classifyLibraryKind(mime: string, name: string, url?: string | null): LibraryKind {
  if (url && !mime.startsWith('text/') && !mime.startsWith('image/')) return 'site';
  const m = mime.toLowerCase();
  const n = name.toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (/\.(doc|docx|odt|rtf)$/i.test(n) || m.includes('wordprocessing')) return 'word';
  if (/\.(xls|xlsx|ods|csv)$/i.test(n) || m.includes('spreadsheet')) return 'sheet';
  if (/\.(ppt|pptx|odp)$/i.test(n) || m.includes('presentation')) return 'slides';
  if (
    /\.(ts|tsx|js|jsx|py|rs|go|java|kt|c|cpp|h|hpp|css|html|sh|sql|json|yaml|yml|toml|xml)$/i.test(n) ||
    m === 'application/json' ||
    m === 'application/javascript' ||
    m === 'application/typescript'
  ) {
    return 'code';
  }
  if (m.startsWith('text/') || /\.(txt|md|markdown|log)$/i.test(n)) return 'text';
  return 'other';
}

export class PersonalStore {
  readonly personaFile: string;
  readonly memoryFile: string;
  readonly memorySummaryFile: string;
  readonly skillsFile: string;
  readonly libraryFile: string;
  readonly modelOverridesFile: string;
  readonly trashFile: string;

  constructor(
    readonly devxDir: string,
    private chatStore: ChatStore,
    private notebookStore?: NotebookStore,
  ) {
    this.personaFile = path.join(devxDir, 'persona.json');
    this.memoryFile = path.join(devxDir, 'memory.json');
    this.memorySummaryFile = path.join(devxDir, 'memory-summary.json');
    this.skillsFile = path.join(devxDir, 'skills.json');
    this.libraryFile = path.join(devxDir, 'library.json');
    this.modelOverridesFile = path.join(devxDir, 'model-overrides.json');
    this.trashFile = path.join(devxDir, 'trash.json');
  }

  private ensureSafeId(id: string, label = 'id'): string {
    if (typeof id !== 'string' || !SAFE_ID_RE.test(id)) {
      throw new Error(`Invalid ${label}`);
    }
    return id;
  }

  // ───────── Persona ─────────

  getPersona(): PersonaRecord {
    const raw = readJsonSafe<Partial<PersonaRecord> | null>(this.personaFile, null);
    const traits: PersonaTraits = { ...DEFAULT_PERSONA_TRAITS };
    if (raw?.traits && typeof raw.traits === 'object') {
      for (const k of Object.keys(DEFAULT_PERSONA_TRAITS) as Array<keyof PersonaTraits>) {
        traits[k] = clampTrait((raw.traits as any)[k], 1);
      }
    }
    const preset =
      raw?.stylePreset && VALID_PRESETS.has(raw.stylePreset)
        ? (raw.stylePreset as StylePreset)
        : 'default';

    return {
      schemaVersion: 1,
      type: 'Persona',
      id: typeof raw?.id === 'string' && raw.id ? raw.id : 'persona-default',
      assistantName:
        typeof raw?.assistantName === 'string' && raw.assistantName.trim()
          ? raw.assistantName.trim().slice(0, 30)
          : 'DevX',
      stylePreset: preset,
      traits,
      customInstructions:
        typeof raw?.customInstructions === 'string'
          ? raw.customInstructions.slice(0, 1500)
          : '',
      updatedAt: typeof raw?.updatedAt === 'number' ? raw.updatedAt : 0,
    };
  }

  updatePersona(
    patch: Partial<{
      assistantName: string;
      stylePreset: StylePreset | null;
      traits: Partial<PersonaTraits>;
      customInstructions: string;
    }>,
  ): PersonaRecord {
    const cur = this.getPersona();
    const nextTraits: PersonaTraits = { ...cur.traits };
    if (patch.traits && typeof patch.traits === 'object') {
      for (const k of Object.keys(DEFAULT_PERSONA_TRAITS) as Array<keyof PersonaTraits>) {
        if ((patch.traits as any)[k] !== undefined) {
          nextTraits[k] = clampTrait((patch.traits as any)[k], cur.traits[k]);
        }
      }
    }

    let nextPreset: StylePreset | null = cur.stylePreset;
    if (patch.stylePreset !== undefined) {
      nextPreset =
        patch.stylePreset && VALID_PRESETS.has(patch.stylePreset)
          ? patch.stylePreset
          : 'default';
    }

    const next: PersonaRecord = {
      schemaVersion: 1,
      type: 'Persona',
      id: cur.id,
      assistantName:
        patch.assistantName !== undefined
          ? String(patch.assistantName).trim().slice(0, 30) || 'DevX'
          : cur.assistantName,
      stylePreset: nextPreset,
      traits: nextTraits,
      customInstructions:
        patch.customInstructions !== undefined
          ? String(patch.customInstructions).slice(0, 1500)
          : cur.customInstructions,
      updatedAt: Date.now(),
    };
    writeAtomic(this.personaFile, JSON.stringify(next, null, 2));
    return next;
  }

  buildPersonaPrompt(): string {
    const p = this.getPersona();
    const traitLines: string[] = [];
    for (const k of Object.keys(DEFAULT_PERSONA_TRAITS) as Array<keyof PersonaTraits>) {
      const val = p.traits[k];
      if (val === 0) traitLines.push(TRAIT_PROMPTS[k][0]);
      else if (val === 2) traitLines.push(TRAIT_PROMPTS[k][1]);
    }
    const called = (p.assistantName || '').trim();
    const showCalled = called && called.toLowerCase() !== 'devx';
    const own = (p.customInstructions || '').trim();
    if (!showCalled && traitLines.length === 0 && !own) return '';

    const out: string[] = ['## How to speak'];
    if (showCalled) {
      out.push(
        `In this app the person calls you "${called}". That is your name here: use it when you introduce yourself or are asked who you are (you are still the Devx assistant).`,
      );
    }
    if (traitLines.length > 0) {
      out.push(
        'The person set how they want you to write. These settings come before your defaults and before any instruction above about style (but never before safety or accuracy), and they hold for the whole conversation.',
      );
      for (const line of traitLines) out.push(`- ${line}`);
    }
    if (own) {
      out.push('', "The person's own instructions (follow them):", own);
    }
    return out.join('\n').trim();
  }

  // ───────── Memory ─────────

  private readMemoryRaw(): MemoryNoteRecord[] {
    const raw = readJsonSafe<MemoryNoteRecord[]>(this.memoryFile, []);
    return Array.isArray(raw) ? raw : [];
  }

  private writeMemoryRaw(notes: MemoryNoteRecord[]): void {
    writeAtomic(this.memoryFile, JSON.stringify(notes, null, 2));
  }

  listMemory(
    opts: {
      scope?: MemoryScope;
      spaceId?: string | null;
      search?: string;
      includeExpired?: boolean;
    } = {},
  ): MemoryNoteRecord[] {
    const now = Date.now();
    const q = (opts.search ?? '').trim().toLowerCase();
    return this.readMemoryRaw()
      .filter((m) => !m.deletedAt)
      .filter((m) => opts.includeExpired || !m.expiresAt || m.expiresAt > now)
      .filter((m) => !opts.scope || m.scope === opts.scope)
      .filter((m) => opts.spaceId === undefined || m.spaceId === opts.spaceId)
      .filter(
        (m) =>
          !q ||
          m.text.toLowerCase().includes(q) ||
          m.shortId.toLowerCase().includes(q),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  createMemory(input: {
    text: string;
    scope?: MemoryScope;
    spaceId?: string | null;
    expiresAt?: number | null;
  }): MemoryNoteRecord {
    const text = String(input.text ?? '').trim().slice(0, 4000);
    if (!text) throw new Error('Memory text is required');
    const scope: MemoryScope =
      input.scope === 'project' || input.scope === 'notebook' ? input.scope : 'person';
    const spaceId = scope === 'person' ? null : input.spaceId ?? null;
    const list = this.readMemoryRaw();
    const existingShorts = new Set(list.map((m) => m.shortId));
    const now = Date.now();
    const rec: MemoryNoteRecord = {
      schemaVersion: 1,
      type: 'MemoryNote',
      id: newId(),
      shortId: makeShortId(existingShorts),
      scope,
      spaceId,
      text,
      expiresAt:
        typeof input.expiresAt === 'number' && input.expiresAt > 0
          ? input.expiresAt
          : null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    list.push(rec);
    this.writeMemoryRaw(list);
    return rec;
  }

  updateMemory(
    id: string,
    patch: Partial<{ text: string; expiresAt: number | null }>,
  ): MemoryNoteRecord | null {
    this.ensureSafeId(id, 'memoryId');
    const list = this.readMemoryRaw();
    const idx = list.findIndex((m) => m.id === id && !m.deletedAt);
    if (idx < 0) return null;
    const prev = list[idx];
    const nextText =
      patch.text !== undefined ? String(patch.text).trim().slice(0, 4000) : prev.text;
    if (!nextText) throw new Error('Memory text cannot be empty');
    const updated: MemoryNoteRecord = {
      ...prev,
      text: nextText,
      expiresAt: patch.expiresAt !== undefined ? patch.expiresAt : prev.expiresAt,
      updatedAt: Date.now(),
    };
    list[idx] = updated;
    this.writeMemoryRaw(list);
    return updated;
  }

  deleteMemory(id: string): boolean {
    this.ensureSafeId(id, 'memoryId');
    const list = this.readMemoryRaw();
    const next = list.filter((m) => m.id !== id);
    if (next.length === list.length) return false;
    this.writeMemoryRaw(next);
    return true;
  }

  collectMemoryPrompt(spaceId?: string | null): string {
    if (!this.getMemorySettings().enabled) return '';
    const active = this.listMemory({ includeExpired: false });
    const relevant = active.filter(
      (m) => m.scope === 'person' || (spaceId && m.spaceId === spaceId),
    );
    const summary = this.getMemorySummary();
    const sumText = summary.text.trim();
    const clipped = sumText.length > 3500 ? `${sumText.slice(0, 3500)}…` : sumText;
    const parts: string[] = ['### What you remember'];
    if (clipped) {
      parts.push(
        `Overview (written from the notes and past chats; it may lag behind them, the notes are exact):\n${clipped}\n\nNotes:`,
      );
    }
    if (relevant.length > 0) {
      parts.push(relevant.map((m) => `- [${m.shortId}] (${m.scope}) ${m.text}`).join('\n'));
    } else {
      parts.push('Nothing is saved yet.');
    }
    return parts.join('\n');
  }

  clearMemoryNotes(): number {
    const count = this.readMemoryRaw().length;
    this.writeMemoryRaw([]);
    return count;
  }

  private readMemoryStateRaw(): { settings: MemorySettings; summary: MemorySummaryRecord } {
    const raw = readJsonSafe<any>(this.memorySummaryFile, {});
    const settingsRaw = raw?.settings ?? {};
    const summaryRaw = raw?.summary ?? raw ?? {};
    const sm = settingsRaw?.summaryModel;
    return {
      settings: {
        enabled: settingsRaw?.enabled !== undefined ? Boolean(settingsRaw.enabled) : true,
        summaryModel:
          sm && typeof sm.provider === 'string' && typeof sm.model === 'string' && sm.model
            ? { provider: sm.provider, model: sm.model }
            : null,
      },
      summary: {
        text: typeof summaryRaw?.text === 'string' ? summaryRaw.text : '',
        at: typeof summaryRaw?.at === 'number' ? summaryRaw.at : 0,
        stale: Boolean(summaryRaw?.stale),
        manual: Boolean(summaryRaw?.manual),
        prev: typeof summaryRaw?.prev === 'string' ? summaryRaw.prev : '',
        seen: summaryRaw?.seen !== undefined ? Boolean(summaryRaw.seen) : true,
      },
    };
  }

  private writeMemoryStateRaw(state: { settings: MemorySettings; summary: MemorySummaryRecord }): void {
    writeAtomic(this.memorySummaryFile, JSON.stringify(state, null, 2));
  }

  getMemorySettings(): MemorySettings {
    return this.readMemoryStateRaw().settings;
  }

  updateMemorySettings(patch: Partial<MemorySettings>): MemorySettings {
    const cur = this.readMemoryStateRaw();
    const nextSettings: MemorySettings = {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.settings.enabled,
      summaryModel:
        patch.summaryModel !== undefined
          ? patch.summaryModel &&
            typeof patch.summaryModel.provider === 'string' &&
            typeof patch.summaryModel.model === 'string' &&
            patch.summaryModel.model
            ? { provider: patch.summaryModel.provider, model: patch.summaryModel.model }
            : null
          : cur.settings.summaryModel,
    };
    this.writeMemoryStateRaw({ ...cur, settings: nextSettings });
    return nextSettings;
  }

  getMemorySummary(): MemorySummaryRecord & { newLines: string[] } {
    const s = this.readMemoryStateRaw().summary;
    return {
      ...s,
      newLines: s.seen ? [] : PersonalStore.computeNewLines(s.prev, s.text),
    };
  }

  updateMemorySummary(
    patch: Partial<MemorySummaryRecord>,
  ): MemorySummaryRecord & { newLines: string[] } {
    const cur = this.readMemoryStateRaw();
    const next: MemorySummaryRecord = {
      text: patch.text !== undefined ? String(patch.text) : cur.summary.text,
      at: patch.at !== undefined ? Number(patch.at) : cur.summary.at,
      stale: patch.stale !== undefined ? Boolean(patch.stale) : cur.summary.stale,
      manual: patch.manual !== undefined ? Boolean(patch.manual) : cur.summary.manual,
      prev: patch.prev !== undefined ? String(patch.prev) : cur.summary.prev,
      seen: patch.seen !== undefined ? Boolean(patch.seen) : cur.summary.seen,
    };
    this.writeMemoryStateRaw({ ...cur, summary: next });
    return {
      ...next,
      newLines: next.seen ? [] : PersonalStore.computeNewLines(next.prev, next.text),
    };
  }

  static computeNewLines(before: string, now: string): string[] {
    const norm = (s: string) =>
      s
        .toLowerCase()
        .replace(/[.!\s]+/g, ' ')
        .trim();
    const prevSet = new Set(
      (before || '')
        .split(/\r?\n/)
        .map((l) => l.replace(/^[-*•\s]+/, '').trim())
        .filter((l) => l.length > 3)
        .map(norm),
    );
    const out: string[] = [];
    for (const line of (now || '').split(/\r?\n/)) {
      const clean = line.replace(/^[-*•\s]+/, '').trim();
      if (clean.length <= 3 || clean.startsWith('#')) continue;
      if (!prevSet.has(norm(clean))) {
        out.push(clean);
        if (out.length >= 8) break;
      }
    }
    return out;
  }

  // ───────── Provider Model Overrides ─────────

  getProviderOverrides(): ProviderOverridesMap {
    const raw = readJsonSafe<ProviderOverridesMap>(this.modelOverridesFile, {});
    return raw && typeof raw === 'object' ? raw : {};
  }

  setProviderOverrides(providerId: string, entry: ProviderOverridesEntry): ProviderOverridesMap {
    const all = this.getProviderOverrides();
    all[providerId] = {
      customModels: Array.isArray(entry.customModels) ? entry.customModels : [],
      overrides: entry.overrides && typeof entry.overrides === 'object' ? entry.overrides : {},
    };
    writeAtomic(this.modelOverridesFile, JSON.stringify(all, null, 2));
    return all;
  }

  // ───────── Trash (30-day soft delete archive) ─────────

  private readTrashRaw(): TrashItemRecord[] {
    const raw = readJsonSafe<TrashItemRecord[]>(this.trashFile, []);
    const now = Date.now();
    return Array.isArray(raw) ? raw.filter((x) => !x.expiresAt || x.expiresAt > now) : [];
  }

  private writeTrashRaw(items: TrashItemRecord[]): void {
    writeAtomic(this.trashFile, JSON.stringify(items, null, 2));
  }

  listTrash(): Array<Omit<TrashItemRecord, 'payload'>> {
    return this.readTrashRaw()
      .sort((a, b) => b.deletedAt - a.deletedAt)
      .map(({ payload: _p, ...rest }) => rest);
  }

  addToTrash(item: Omit<TrashItemRecord, 'deletedAt' | 'expiresAt'>): void {
    const list = this.readTrashRaw().filter((x) => !(x.id === item.id && x.kind === item.kind));
    const now = Date.now();
    list.push({
      ...item,
      deletedAt: now,
      expiresAt: now + 30 * 24 * 60 * 60 * 1000,
    });
    this.writeTrashRaw(list);
  }

  restoreTrashItem(id: string): TrashItemRecord | null {
    const list = this.readTrashRaw();
    const idx = list.findIndex((x) => x.id === id);
    if (idx < 0) return null;
    const [removed] = list.splice(idx, 1);
    this.writeTrashRaw(list);
    return removed;
  }

  deleteTrashItem(id: string): boolean {
    const list = this.readTrashRaw();
    const next = list.filter((x) => x.id !== id);
    if (next.length === list.length) return false;
    this.writeTrashRaw(next);
    return true;
  }

  emptyTrash(): number {
    const count = this.readTrashRaw().length;
    this.writeTrashRaw([]);
    return count;
  }

  // ───────── Skills ─────────

  private readSkillsFile(): { userSkills: SkillRecord[]; builtinOverrides: Record<string, boolean> } {
    const raw = readJsonSafe<any>(this.skillsFile, {});
    if (Array.isArray(raw)) {
      return { userSkills: raw, builtinOverrides: {} };
    }
    return {
      userSkills: Array.isArray(raw?.userSkills) ? raw.userSkills : [],
      builtinOverrides:
        raw?.builtinOverrides && typeof raw.builtinOverrides === 'object'
          ? raw.builtinOverrides
          : {},
    };
  }

  private writeSkillsFile(data: {
    userSkills: SkillRecord[];
    builtinOverrides: Record<string, boolean>;
  }): void {
    writeAtomic(this.skillsFile, JSON.stringify(data, null, 2));
  }

  listSkills(): SkillRecord[] {
    const { userSkills, builtinOverrides } = this.readSkillsFile();
    const builtins: SkillRecord[] = BUILTIN_SKILLS.map((b) => ({
      schemaVersion: 1,
      type: 'Skill',
      id: b.id,
      name: b.name,
      slug: b.slug,
      description: b.description,
      slashCommand: b.slashCommand,
      builtin: true,
      enabled: builtinOverrides[b.id] !== undefined ? Boolean(builtinOverrides[b.id]) : true,
      scope: 'builtin',
      projectId: null,
      instructionsMarkdown: b.instructionsMarkdown,
      files: [],
      createdAt: 0,
      updatedAt: 0,
      deletedAt: null,
    }));

    const liveUser = userSkills
      .filter((s) => !s.deletedAt && !s.builtin)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    return [...builtins, ...liveUser];
  }

  createSkill(input: {
    name: string;
    description: string;
    slashCommand?: string | null;
    instructionsMarkdown?: string;
    scope?: 'user' | 'project';
    projectId?: string | null;
    enabled?: boolean;
  }): SkillRecord {
    const name = String(input.name ?? '').trim().slice(0, 80);
    const description = String(input.description ?? '').trim().slice(0, 500) || name;
    if (!name) throw new Error('Skill name is required');
    const store = this.readSkillsFile();
    const now = Date.now();
    const scope = input.scope === 'project' ? 'project' : 'user';
    const rec: SkillRecord = {
      schemaVersion: 1,
      type: 'Skill',
      id: newId(),
      name,
      slug: normalizeSlug(name),
      description,
      slashCommand: normalizeSlash(input.slashCommand),
      builtin: false,
      enabled: input.enabled !== false,
      scope,
      projectId: scope === 'project' ? input.projectId ?? null : null,
      instructionsMarkdown: String(input.instructionsMarkdown ?? '').trim(),
      files: [],
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    store.userSkills.push(rec);
    this.writeSkillsFile(store);
    return rec;
  }

  updateSkill(
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      slashCommand: string | null;
      instructionsMarkdown: string;
      enabled: boolean;
    }>,
  ): SkillRecord | null {
    this.ensureSafeId(id, 'skillId');
    if (BUILTIN_SKILLS.some((b) => b.id === id)) {
      if (patch.enabled !== undefined) {
        return this.toggleSkill(id, patch.enabled);
      }
      throw new Error('Built-in skill fields cannot be edited');
    }
    const store = this.readSkillsFile();
    const idx = store.userSkills.findIndex((s) => s.id === id && !s.deletedAt);
    if (idx < 0) return null;
    const prev = store.userSkills[idx];
    const nextName =
      patch.name !== undefined ? String(patch.name).trim().slice(0, 80) : prev.name;
    if (!nextName) throw new Error('Skill name cannot be empty');
    const updated: SkillRecord = {
      ...prev,
      name: nextName,
      slug: normalizeSlug(nextName),
      description:
        patch.description !== undefined
          ? String(patch.description).trim().slice(0, 500) || nextName
          : prev.description,
      slashCommand:
        patch.slashCommand !== undefined
          ? normalizeSlash(patch.slashCommand)
          : prev.slashCommand,
      instructionsMarkdown:
        patch.instructionsMarkdown !== undefined
          ? String(patch.instructionsMarkdown).trim()
          : prev.instructionsMarkdown,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled,
      updatedAt: Date.now(),
    };
    store.userSkills[idx] = updated;
    this.writeSkillsFile(store);
    return updated;
  }

  toggleSkill(id: string, enabled?: boolean): SkillRecord {
    this.ensureSafeId(id, 'skillId');
    const store = this.readSkillsFile();
    const builtin = BUILTIN_SKILLS.find((b) => b.id === id);
    if (builtin) {
      const cur =
        store.builtinOverrides[id] !== undefined ? Boolean(store.builtinOverrides[id]) : true;
      const nextVal = enabled !== undefined ? Boolean(enabled) : !cur;
      store.builtinOverrides[id] = nextVal;
      this.writeSkillsFile(store);
      return this.listSkills().find((s) => s.id === id)!;
    }

    const idx = store.userSkills.findIndex((s) => s.id === id && !s.deletedAt);
    if (idx < 0) throw new Error('Skill not found');
    const nextVal = enabled !== undefined ? Boolean(enabled) : !store.userSkills[idx].enabled;
    store.userSkills[idx] = {
      ...store.userSkills[idx],
      enabled: nextVal,
      updatedAt: Date.now(),
    };
    this.writeSkillsFile(store);
    return store.userSkills[idx];
  }

  deleteSkill(id: string): boolean {
    this.ensureSafeId(id, 'skillId');
    if (BUILTIN_SKILLS.some((b) => b.id === id)) {
      throw new Error('Cannot delete a built-in skill');
    }
    const store = this.readSkillsFile();
    const next = store.userSkills.filter((s) => s.id !== id);
    if (next.length === store.userSkills.length) return false;
    store.userSkills = next;
    this.writeSkillsFile(store);
    return true;
  }

  collectSkillsPrompt(userText?: string, projectId?: string | null): string {
    const all = this.listSkills().filter(
      (s) => s.scope !== 'project' || (projectId && s.projectId === projectId),
    );
    const trimmed = (userText ?? '').trim();
    const slashToken = trimmed.startsWith('/') ? trimmed.split(/\s+/)[0].toLowerCase() : '';

    const active = all.filter(
      (s) => s.enabled || (slashToken && s.slashCommand?.toLowerCase() === slashToken),
    );
    if (active.length === 0) return '';

    return active
      .map((s) => {
        const triggered = slashToken && s.slashCommand?.toLowerCase() === slashToken;
        const header = triggered
          ? `### Active Skill (INVOKED NOW via ${s.slashCommand}): ${s.name}`
          : `### Skill: ${s.name}${s.slashCommand ? ` (${s.slashCommand})` : ''}`;
        return `${header}\n${s.description}\n${s.instructionsMarkdown}`.trim();
      })
      .join('\n\n');
  }

  // ───────── Library ─────────

  private readLibraryRaw(): LibraryFileRecord[] {
    const raw = readJsonSafe<LibraryFileRecord[]>(this.libraryFile, []);
    return Array.isArray(raw) ? raw : [];
  }

  private writeLibraryRaw(files: LibraryFileRecord[]): void {
    writeAtomic(this.libraryFile, JSON.stringify(files, null, 2));
  }

  listLibrary(opts: { search?: string; kind?: LibraryKind | 'all' } = {}): LibraryFileRecord[] {
    const byKey = new Map<string, LibraryFileRecord>();

    const upsert = (entry: LibraryFileRecord) => {
      const key = entry.blobHash ? `blob:${entry.blobHash}` : `id:${entry.id}`;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          ...entry,
          uses: [...entry.uses],
          spaceIds: [...entry.spaceIds],
        });
        return;
      }
      const seenUses = new Set(existing.uses.map((u) => `${u.chatId}:${u.messageId}`));
      for (const u of entry.uses) {
        const uk = `${u.chatId}:${u.messageId}`;
        if (!seenUses.has(uk)) {
          seenUses.add(uk);
          existing.uses.push(u);
        }
      }
      const seenSpaces = new Set(existing.spaceIds);
      for (const sid of entry.spaceIds) {
        if (!seenSpaces.has(sid)) {
          seenSpaces.add(sid);
          existing.spaceIds.push(sid);
        }
      }
      existing.firstSeenAt = Math.min(existing.firstSeenAt, entry.firstSeenAt);
      existing.updatedAt = Math.max(existing.updatedAt, entry.updatedAt);
      if (!existing.summary && entry.summary) existing.summary = entry.summary;
    };

    // 1. Standalone library uploads
    for (const rec of this.readLibraryRaw()) {
      if (!rec.deletedAt) upsert(rec);
    }

    // 2. Chat attachments
    for (const chatSummary of this.chatStore.listChats({ archived: true })) {
      const full = this.chatStore.getChatData(chatSummary.id);
      if (!full) continue;
      const msgAt = new Map<string, number>();
      for (const m of full.messages) msgAt.set(m.id, m.createdAt);

      for (const att of full.attachments) {
        if (att.deletedAt) continue;
        const at = msgAt.get(att.ownerId) ?? att.createdAt;
        upsert({
          schemaVersion: 1,
          type: 'LibraryFile',
          id: att.id,
          name: att.name,
          mime: att.mime,
          size: att.size,
          kind: classifyLibraryKind(att.mime, att.name),
          origin: 'sent',
          blobHash: att.blobHash,
          url: null,
          summary: '',
          summaryState: 'none',
          uses: [
            {
              chatId: full.chat.id,
              chatTitle: full.chat.title,
              messageId: att.ownerId,
              at,
            },
          ],
          spaceIds: full.chat.spaceId ? [full.chat.spaceId] : [],
          firstSeenAt: att.createdAt,
          updatedAt: att.updatedAt,
          deletedAt: null,
        });
      }
    }

    // 3. Notebook sources
    if (this.notebookStore) {
      for (const nb of this.notebookStore.listNotebooks(true)) {
        for (const src of this.notebookStore.listSources(nb.id)) {
          if (src.deletedAt) continue;
          upsert({
            schemaVersion: 1,
            type: 'LibraryFile',
            id: src.id,
            name: src.title,
            mime: src.mime,
            size: src.size,
            kind: classifyLibraryKind(src.mime, src.title, src.url),
            origin: 'source',
            blobHash: src.blobHash,
            url: src.url,
            summary: src.summary || '',
            summaryState: src.summary ? 'ready' : 'none',
            uses: [],
            spaceIds: [nb.id],
            firstSeenAt: src.createdAt,
            updatedAt: src.updatedAt,
            deletedAt: null,
          });
        }
      }
    }

    const q = (opts.search ?? '').trim().toLowerCase();
    const kindFilter = opts.kind && opts.kind !== 'all' ? opts.kind : null;

    return Array.from(byKey.values())
      .filter((item) => !kindFilter || item.kind === kindFilter)
      .filter(
        (item) =>
          !q ||
          item.name.toLowerCase().includes(q) ||
          item.summary.toLowerCase().includes(q),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  uploadLibraryFile(input: {
    name: string;
    mime?: string;
    dataBase64?: string;
    text?: string;
    summary?: string;
  }): LibraryFileRecord {
    const name = path.basename(String(input.name || 'file')).slice(0, 180) || 'file';
    const mime = String(input.mime || 'application/octet-stream').slice(0, 120);
    let buf: Buffer;
    if (typeof input.dataBase64 === 'string' && input.dataBase64.length > 0) {
      const clean = input.dataBase64.replace(/^data:[^;]+;base64,/, '');
      buf = Buffer.from(clean, 'base64');
    } else {
      buf = Buffer.from(String(input.text ?? ''), 'utf8');
    }

    const { hash, size } = this.chatStore.saveBlob(buf);
    const now = Date.now();
    const rec: LibraryFileRecord = {
      schemaVersion: 1,
      type: 'LibraryFile',
      id: newId(),
      name,
      mime,
      size,
      kind: classifyLibraryKind(mime, name),
      origin: 'made',
      blobHash: hash,
      url: null,
      summary: String(input.summary ?? ''),
      summaryState: input.summary ? 'ready' : 'none',
      uses: [],
      spaceIds: [],
      firstSeenAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const list = this.readLibraryRaw();
    list.push(rec);
    this.writeLibraryRaw(list);
    return rec;
  }

  readLibraryFile(opts: {
    id?: string;
    blobHash?: string;
    mime?: string;
  }): { kind: 'image' | 'text' | 'binary'; dataUrl?: string; text?: string; mime: string; size: number } {
    let entry: LibraryFileRecord | undefined;
    if (opts.id) {
      entry = this.listLibrary().find((f) => f.id === opts.id);
    } else if (opts.blobHash) {
      entry = this.listLibrary().find((f) => f.blobHash === opts.blobHash);
    }

    const hash = opts.blobHash || entry?.blobHash || '';
    const mime = opts.mime || entry?.mime || 'application/octet-stream';
    const fileKind = entry?.kind ?? classifyLibraryKind(mime, entry?.name || 'file');

    if (!hash) {
      return { kind: 'text', text: entry?.url ? `URL: ${entry.url}` : '', mime, size: entry?.size || 0 };
    }
    const buf = this.chatStore.readBlob(hash);
    if (!buf) throw new Error('File blob not found');

    if (fileKind === 'image' || mime.startsWith('image/')) {
      const base64 = buf.toString('base64');
      return { kind: 'image', dataUrl: `data:${mime};base64,${base64}`, mime, size: buf.length };
    }
    if (fileKind === 'text' || fileKind === 'code' || fileKind === 'site' || mime.startsWith('text/')) {
      return { kind: 'text', text: buf.toString('utf8'), mime, size: buf.length };
    }
    return { kind: 'binary', mime, size: buf.length };
  }

  deleteLibraryEntry(
    id: string,
    opts: { blobHash?: string; everywhere?: boolean } = {},
  ): { deleted: boolean; affectedChatIds: string[]; affectedNotebookIds: string[] } {
    if (
      typeof id !== 'string' ||
      !id.trim() ||
      id.length > 200 ||
      id.includes('/') ||
      id.includes('\\') ||
      id.includes('..')
    ) {
      throw new Error('Invalid libraryId');
    }
    const targetId = id.trim();
    const everywhere = opts.everywhere === true;
    const requestedBlob =
      typeof opts.blobHash === 'string' && opts.blobHash.trim() ? opts.blobHash.trim() : '';

    const list = this.readLibraryRaw();
    const matchedStandalone = list.filter(
      (f) => f.id === targetId || (everywhere && requestedBlob && f.blobHash === requestedBlob),
    );
    const resolvedBlob =
      requestedBlob || matchedStandalone.find((f) => Boolean(f.blobHash))?.blobHash || '';

    let deletedStandalone = false;
    if (matchedStandalone.length > 0) {
      const next = list.filter(
        (f) => !(f.id === targetId || (everywhere && resolvedBlob && f.blobHash === resolvedBlob)),
      );
      if (next.length !== list.length) {
        this.writeLibraryRaw(next);
        deletedStandalone = true;
      }
    }

    const matchQuery = everywhere && resolvedBlob
      ? { id: targetId, blobHash: resolvedBlob }
      : { id: targetId };

    const affectedChatIds = this.chatStore.deleteAttachment(matchQuery);
    const affectedNotebookIds = this.notebookStore
      ? this.notebookStore.deleteSourceByMatch(matchQuery)
      : [];

    return {
      deleted: deletedStandalone || affectedChatIds.length > 0 || affectedNotebookIds.length > 0,
      affectedChatIds,
      affectedNotebookIds,
    };
  }

  deleteLibraryFile(id: string, opts?: { blobHash?: string; everywhere?: boolean }): boolean {
    return this.deleteLibraryEntry(id, opts).deleted;
  }

  listStandaloneLibrary(): LibraryFileRecord[] {
    return this.readLibraryRaw().filter((f) => !f.deletedAt);
  }

  importPersona(p: PersonaRecord): void {
    writeAtomic(this.personaFile, JSON.stringify(p, null, 2));
  }

  importMemoryNote(note: MemoryNoteRecord): void {
    this.ensureSafeId(note.id, 'memoryId');
    const list = this.readMemoryRaw();
    const idx = list.findIndex((m) => m.id === note.id);
    if (idx >= 0) list[idx] = { ...note, deletedAt: null };
    else list.push({ ...note, deletedAt: null });
    this.writeMemoryRaw(list);
  }

  importSkill(skill: SkillRecord): void {
    this.ensureSafeId(skill.id, 'skillId');
    const store = this.readSkillsFile();
    if (skill.builtin) {
      store.builtinOverrides[skill.id] = Boolean(skill.enabled);
    } else {
      const idx = store.userSkills.findIndex((s) => s.id === skill.id);
      if (idx >= 0) store.userSkills[idx] = { ...skill, deletedAt: null };
      else store.userSkills.push({ ...skill, deletedAt: null });
    }
    this.writeSkillsFile(store);
  }

  importLibraryFile(file: LibraryFileRecord): void {
    this.ensureSafeId(file.id, 'libraryId');
    const list = this.readLibraryRaw();
    const idx = list.findIndex((f) => f.id === file.id);
    if (idx >= 0) list[idx] = { ...file, deletedAt: null };
    else list.push({ ...file, deletedAt: null });
    this.writeLibraryRaw(list);
  }

  /** Clears persona, memory notes, user skills/overrides, standalone library metadata, model overrides, and trash. */
  clearAll(): { memory: number; skills: number; library: number } {
    const memory = this.readMemoryRaw().length;
    const skills = this.readSkillsFile().userSkills.length;
    const library = this.readLibraryRaw().length;

    for (const file of [
      this.personaFile,
      this.memoryFile,
      this.memorySummaryFile,
      this.skillsFile,
      this.libraryFile,
      this.modelOverridesFile,
      this.trashFile,
    ]) {
      try {
        fs.rmSync(file, { force: true });
      } catch {}
    }

    return { memory, skills, library };
  }
}
