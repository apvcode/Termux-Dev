import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import { renameSyncRetry } from '../core/atomic-file.js';
import {
  formatSkillMarkdown,
  getUserSkillsDir,
  installSkillsFromZipBuffer,
  parseSkillFrontmatter,
  slugifySkillName,
} from '../core/agent-skills.js';
import path from 'path';
import { promisify } from 'util';
import { BUILTIN_SKILLS_DATA } from './builtin-skills.js';
import { ChatStore, newId } from './chat-store.js';
import {
  extractOfficePreview,
  extractOfficeText,
  listZipEntries,
  OFFICE_EXTENSIONS,
  type OfficePreviewPayload,
} from './file-text.js';
import type { NotebookStore } from './notebook-store.js';

const execFileAsync = promisify(execFile);

function validTs(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

async function runLimited<T>(tasks: Set<Promise<unknown>>, limit: number, fn: () => Promise<T>): Promise<T> {
  while (tasks.size >= limit) {
    await Promise.race(tasks).catch(() => {});
  }
  const p = fn().finally(() => {
    tasks.delete(p);
  });
  tasks.add(p);
  return p;
}

const MEMORY_PROMPT_CHARS = 12000;
const MEMORY_SPACE_PROMPT_CHARS = 6000;
const MEMORY_SUMMARY_PROMPT_CHARS = 4000;
const SKILL_DESCRIPTION_CHARS = 240;

const MEMORY_RULE_RE =
  /(^|[^a-zA-Z0-9а-яА-ЯёЁ_])(всегда|никогда|не используй|используй|использовать|предпочита\S*|тире|дефис|стиль|формат|тон|отвечай|пиши|обращайся|правил\S*|запрещ\S*|обязательн\S*|вместо|без\s+эмодзи|не\s+ставь|always|never|don't|do not|avoid|prefer\S*|use\s|instead of|em-dash|em dash|hyphen|dash|style|format|tone|respond|reply|rule\S*|must not|must use|no emoji)/i;

export function isMemoryRuleNote(text: string): boolean {
  return MEMORY_RULE_RE.test(text);
}

function stemWord(word: string): string {
  if (word.length <= 4) return word;
  if (word.length <= 6) return word.slice(0, 4);
  return word.slice(0, Math.max(5, Math.floor((word.length * 2) / 3)));
}

function extractSearchStems(hint: string): string[] {
  const words = (hint || '').toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    const stem = stemWord(w);
    if (!seen.has(stem)) {
      seen.add(stem);
      out.push(stem);
    }
  }
  return out;
}

/**
 * Smart token-balanced note picker:
 * - If all notes fit inside `limit`, keep ALL of them (oldest first).
 * - If over budget:
 *   1. Prioritize explicit rule/preference/style notes (up to 45% of budget) so old rules are never evicted.
 *   2. Prioritize notes matching keywords in `hint`.
 *   3. Fill the rest with the newest notes.
 */
function pickMemoryNotesForPrompt(
  notes: MemoryNoteRecord[],
  hint: string,
  limit: number,
): MemoryNoteRecord[] {
  if (notes.length === 0) return [];
  const byAge = [...notes].sort((a, b) => a.createdAt - b.createdAt);
  const totalLen = byAge.reduce((sum, n) => sum + n.text.length + 12, 0);
  if (totalLen <= limit) return byAge;

  const stems = extractSearchStems(hint);
  const idxById = new Map<string, number>();
  byAge.forEach((n, i) => idxById.set(n.id, i));

  const keptIds = new Set<string>();
  let used = 0;

  // Tier 1: rule / preference / style notes (reserved up to 45% of budget).
  const ruleBudget = Math.floor(limit * 0.45);
  let ruleUsed = 0;
  for (const n of byAge) {
    if (!isMemoryRuleNote(n.text)) continue;
    const len = n.text.length + 12;
    if (ruleUsed + len > ruleBudget && keptIds.size > 0) continue;
    if (used + len > limit && keptIds.size > 0) continue;
    keptIds.add(n.id);
    used += len;
    ruleUsed += len;
  }

  // Tier 2 & 3: keyword relevance first, then recency.
  const remaining = byAge.filter((n) => !keptIds.has(n.id));
  const ranked =
    stems.length === 0
      ? [...remaining].reverse()
      : [...remaining]
          .map((n) => {
            const lower = n.text.toLowerCase();
            let hits = 0;
            for (const s of stems) {
              if (lower.includes(s)) hits++;
            }
            return { note: n, score: hits * 1000 + (idxById.get(n.id) ?? 0) };
          })
          .sort((a, b) => b.score - a.score)
          .map((s) => s.note);

  for (const n of ranked) {
    const len = n.text.length + 12;
    if (used + len > limit && keptIds.size > 0) continue;
    keptIds.add(n.id);
    used += len;
  }
  return byAge.filter((n) => keptIds.has(n.id));
}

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
  reactionsEnabled: boolean;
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
  renameSyncRetry(tmp, file);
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
  if (typeof url === 'string' && url.trim().length > 0) return 'site';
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
  readonly libraryHiddenFile: string;
  readonly modelOverridesFile: string;
  readonly trashFile: string;
  readonly thumbsDir: string;
  private thumbInflight = new Map<string, Promise<string | null>>();
  private pdfInfoInflight = new Map<string, Promise<number>>();
  private renderQueue = new Set<Promise<unknown>>();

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
    this.libraryHiddenFile = path.join(devxDir, 'library-hidden.json');
    this.modelOverridesFile = path.join(devxDir, 'model-overrides.json');
    this.trashFile = path.join(devxDir, 'trash.json');
    this.thumbsDir = path.join(devxDir, 'thumbs');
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
      reactionsEnabled: raw?.reactionsEnabled !== false,
      updatedAt: typeof raw?.updatedAt === 'number' ? raw.updatedAt : 0,
    };
  }

  updatePersona(
    patch: Partial<{
      assistantName: string;
      stylePreset: StylePreset | null;
      traits: Partial<PersonaTraits>;
      customInstructions: string;
      reactionsEnabled: boolean;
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
      reactionsEnabled:
        patch.reactionsEnabled !== undefined
          ? Boolean(patch.reactionsEnabled)
          : cur.reactionsEnabled,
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
    this.markSummaryStale();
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
    this.markSummaryStale();
    return updated;
  }

  deleteMemory(id: string): boolean {
    this.ensureSafeId(id, 'memoryId');
    const list = this.readMemoryRaw();
    const next = list.filter((m) => m.id !== id);
    if (next.length === list.length) return false;
    this.writeMemoryRaw(next);
    this.markSummaryStale();
    return true;
  }

  private markSummaryStale(): void {
    const cur = this.readMemoryStateRaw();
    if (!cur.summary.text || cur.summary.stale) return;
    this.writeMemoryStateRaw({
      ...cur,
      summary: { ...cur.summary, stale: true },
    });
  }

  collectMemoryPrompt(spaceId?: string | null, hint = ''): string {
    if (!this.getMemorySettings().enabled) return '';
    const active = this.listMemory({ includeExpired: false });
    const personNotes = active.filter((m) => m.scope === 'person');
    const spaceNotes = spaceId ? active.filter((m) => m.scope !== 'person' && m.spaceId === spaceId) : [];
    const summary = this.getMemorySummary();
    const sumText = summary.text.trim();
    const clipped =
      sumText.length > MEMORY_SUMMARY_PROMPT_CHARS
        ? `${sumText.slice(0, MEMORY_SUMMARY_PROMPT_CHARS)}…`
        : sumText;
    const parts: string[] = ['### What you remember'];
    if (clipped) {
      parts.push(
        `Overview (written from the notes and past chats; it may lag behind them, the notes below are exact):\n${clipped}\n\nNotes:`,
      );
    }
    if (personNotes.length > 0 || spaceNotes.length > 0) {
      // Separate budgets so project/notebook notes never crowd out personal rules.
      const keptPerson = pickMemoryNotesForPrompt(personNotes, hint, MEMORY_PROMPT_CHARS);
      const keptSpace = pickMemoryNotesForPrompt(spaceNotes, hint, MEMORY_SPACE_PROMPT_CHARS);
      const formatNote = (m: MemoryNoteRecord) => {
        const tag = m.scope === 'person' ? '' : `(${m.scope}) `;
        return `- [${m.shortId}] ${tag}${m.text.replace(/\s*\n+\s*/g, ' ').trim()}`;
      };
      const lines = [...keptPerson, ...keptSpace].map(formatNote);
      parts.push(lines.join('\n'));
      const hidden = personNotes.length - keptPerson.length + (spaceNotes.length - keptSpace.length);
      if (hidden > 0) {
        parts.push(
          `(${hidden} other notes are not shown here: call memory_list when checking past preferences, rules, or facts.)`,
        );
      }
    } else {
      parts.push('Nothing is saved yet.');
    }
    return parts.join('\n');
  }

  clearMemoryNotes(): number {
    const count = this.readMemoryRaw().length;
    this.writeMemoryRaw([]);
    this.markSummaryStale();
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

    // Bridge: also surface skills installed on disk in ~/.devx/skills/ (e.g. via CLI or Agent mode).
    const seenKeys = new Set<string>();
    for (const u of liveUser) {
      seenKeys.add(String(u.slug || '').toLowerCase());
      seenKeys.add(String(u.name || '').toLowerCase());
    }
    const diskDir = getUserSkillsDir();
    try {
      const entries = fs.readdirSync(diskDir, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        const skillFile = path.join(diskDir, ent.name, 'SKILL.md');
        if (!fs.existsSync(skillFile)) continue;
        const raw = fs.readFileSync(skillFile, 'utf8');
        const header = parseSkillFrontmatter(raw);
        if (!header) continue;
        const slug = slugifySkillName(header.name);
        if (seenKeys.has(slug.toLowerCase()) || seenKeys.has(header.name.toLowerCase())) continue;
        const stat = fs.statSync(skillFile);
        const body = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/, '').trim();
        seenKeys.add(slug.toLowerCase());
        seenKeys.add(header.name.toLowerCase());
        liveUser.push({
          schemaVersion: 1,
          type: 'Skill',
          id: `disk-${slug}`,
          name: header.name,
          slug,
          description: header.description,
          slashCommand: null,
          builtin: false,
          enabled: true,
          scope: 'user',
          projectId: null,
          instructionsMarkdown: body,
          files: [],
          createdAt: stat.birthtimeMs || stat.mtimeMs || 0,
          updatedAt: stat.mtimeMs || 0,
          deletedAt: null,
        });
      }
    } catch {
      // Ignore missing or unreadable ~/.devx/skills directory.
    }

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
    if (rec.scope === 'user' && rec.instructionsMarkdown) {
      try {
        const dir = path.join(getUserSkillsDir(), rec.slug || slugifySkillName(rec.name));
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, 'SKILL.md'),
          formatSkillMarkdown(rec.name, rec.description, rec.instructionsMarkdown),
          'utf8',
        );
      } catch {
        // Best-effort bridge mirror to ~/.devx/skills/.
      }
    }
    return rec;
  }

  async importSkillsZip(dataBase64: string): Promise<SkillRecord[]> {
    const clean = String(dataBase64 ?? '').replace(/^data:[^;]+;base64,/, '').trim();
    if (!clean) throw new Error('Zip archive data is empty.');
    const buf = Buffer.from(clean, 'base64');
    const installed = await installSkillsFromZipBuffer(buf);
    const installedSlugs = new Set(installed.map((x) => x.slug.toLowerCase()));
    return this.listSkills().filter(
      (s) => !s.builtin && installedSlugs.has(String(s.slug || '').toLowerCase()),
    );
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

  collectSkillsPrompt(
    userText?: string,
    projectId?: string | null,
    opts?: { compact?: boolean; loadedSkills?: string[] },
  ): string {
    const all = this.listSkills().filter(
      (s) => s.scope !== 'project' || (projectId && s.projectId === projectId),
    );
    const trimmed = (userText ?? '').trim();
    const slashToken = trimmed.startsWith('/') ? trimmed.split(/\s+/)[0].toLowerCase() : '';
    const compact = opts?.compact !== false;

    const active = all.filter(
      (s) => s.enabled || (slashToken && s.slashCommand?.toLowerCase() === slashToken),
    );
    if (active.length === 0) return '';

    const fullBlocks: string[] = [];
    const catalogLines: string[] = [];

    for (const s of active) {
      const triggered = Boolean(slashToken && s.slashCommand?.toLowerCase() === slashToken);
      // Only expand full instructions on explicit /slash invocation or non-compact mode.
      // Expanding loaded skills inside the system prompt invalidates provider prefix caching.
      if (triggered || !compact) {
        const header = triggered
          ? `### Active Skill (INVOKED NOW via ${s.slashCommand}): ${s.name}`
          : `### Skill: ${s.name}${s.slashCommand ? ` (${s.slashCommand})` : ''}`;
        const rawInstr = s.instructionsMarkdown || '';
        const instr =
          rawInstr.length > 24_000
            ? `${rawInstr.slice(0, 24_000)}\n\n...[truncated]`
            : rawInstr;
        fullBlocks.push(`${header}\n${s.description}\n${instr}`.trim());
      } else {
        const rawDesc = (s.description || '').replace(/\s+/g, ' ').trim();
        const desc =
          rawDesc.length > SKILL_DESCRIPTION_CHARS
            ? `${rawDesc.slice(0, SKILL_DESCRIPTION_CHARS)}...`
            : rawDesc;
        const slash = s.slashCommand ? ` (${s.slashCommand})` : '';
        catalogLines.push(`- **${s.name}**${slash}${desc ? `: ${desc}` : ''}`);
      }
    }

    const sections: string[] = [];
    if (catalogLines.length > 0) {
      sections.push(`Available skills:\n${catalogLines.join('\n')}`);
    }
    if (fullBlocks.length > 0) {
      sections.push(fullBlocks.join('\n\n'));
    }
    return sections.join('\n\n');
  }

  // ───────── Library ─────────

  private readLibraryRaw(): LibraryFileRecord[] {
    const raw = readJsonSafe<LibraryFileRecord[]>(this.libraryFile, []);
    return Array.isArray(raw) ? raw : [];
  }

  private writeLibraryRaw(files: LibraryFileRecord[]): void {
    writeAtomic(this.libraryFile, JSON.stringify(files, null, 2));
  }

  private readLibraryHidden(): { ids: Record<string, number>; blobs: Record<string, number> } {
    const raw = readJsonSafe<{ ids?: Record<string, number>; blobs?: Record<string, number> } | null>(
      this.libraryHiddenFile,
      null,
    );
    return {
      ids: raw?.ids && typeof raw.ids === 'object' ? raw.ids : {},
      blobs: raw?.blobs && typeof raw.blobs === 'object' ? raw.blobs : {},
    };
  }

  private writeLibraryHidden(hidden: { ids: Record<string, number>; blobs: Record<string, number> }): void {
    writeAtomic(this.libraryHiddenFile, JSON.stringify(hidden, null, 2));
  }

  private isHiddenInLibrary(
    id: string,
    blobHash: string | null | undefined,
    ts: number,
    hidden: { ids: Record<string, number>; blobs: Record<string, number> },
  ): boolean {
    if (typeof hidden.ids[id] === 'number') return true;
    if (blobHash && typeof hidden.blobs[blobHash] === 'number' && ts <= hidden.blobs[blobHash]) {
      return true;
    }
    return false;
  }

  listLibrary(opts: { search?: string; kind?: LibraryKind | 'all' } = {}): LibraryFileRecord[] {
    const byKey = new Map<string, LibraryFileRecord>();
    const nowFallback = Date.now();
    const hidden = this.readLibraryHidden();

    const upsert = (entry: LibraryFileRecord) => {
      const normalizedFirst = validTs(entry.firstSeenAt) ?? validTs(entry.updatedAt) ?? nowFallback;
      const normalizedUpdated = validTs(entry.updatedAt) ?? normalizedFirst;
      const key = entry.blobHash ? `blob:${entry.blobHash}` : `id:${entry.id}`;
      const entryUses = Array.isArray(entry.uses) ? entry.uses : [];
      const entrySpaceIds = Array.isArray(entry.spaceIds) ? entry.spaceIds : [];
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          ...entry,
          summary: typeof entry.summary === 'string' ? entry.summary : '',
          firstSeenAt: normalizedFirst,
          updatedAt: normalizedUpdated,
          uses: [...entryUses],
          spaceIds: [...entrySpaceIds],
        });
        return;
      }
      const seenUses = new Set(existing.uses.map((u) => `${u.chatId}:${u.messageId}`));
      for (const u of entryUses) {
        const uk = `${u.chatId}:${u.messageId}`;
        if (!seenUses.has(uk)) {
          seenUses.add(uk);
          existing.uses.push(u);
        }
      }
      const seenSpaces = new Set(existing.spaceIds);
      for (const sid of entrySpaceIds) {
        if (!seenSpaces.has(sid)) {
          seenSpaces.add(sid);
          existing.spaceIds.push(sid);
        }
      }
      existing.firstSeenAt = Math.min(existing.firstSeenAt, normalizedFirst);
      existing.updatedAt = Math.max(existing.updatedAt, normalizedUpdated);
      if (!existing.summary && entry.summary) existing.summary = entry.summary;
      if (!existing.url && entry.url) {
        existing.url = entry.url;
        existing.kind = classifyLibraryKind(existing.mime, existing.name, existing.url);
      }
    };

    // 1. Standalone library uploads
    for (const rec of this.readLibraryRaw()) {
      if (rec.deletedAt) continue;
      const ts = validTs(rec.updatedAt) ?? validTs(rec.firstSeenAt) ?? 0;
      if (this.isHiddenInLibrary(rec.id, rec.blobHash, ts, hidden)) continue;
      upsert(rec);
    }

    // 2. Chat attachments (exclude locked chats & quote markers to match Android Library)
    for (const chatSummary of this.chatStore.listChats({ archived: true })) {
      if (chatSummary.locked) continue;
      const full = this.chatStore.getChatData(chatSummary.id);
      if (!full || full.chat.locked) continue;
      const msgAt = new Map<string, number>();
      for (const m of full.messages) msgAt.set(m.id, m.createdAt);

      for (const att of full.attachments) {
        if (att.deletedAt) continue;
        if (att.mime === 'text/x-devx-quote') continue;
        const msgTime = validTs(msgAt.get(att.ownerId));
        const createdAt =
          validTs(att.createdAt) ??
          msgTime ??
          validTs(full.chat.createdAt) ??
          validTs(full.chat.updatedAt) ??
          nowFallback;
        const updatedAt = validTs(att.updatedAt) ?? msgTime ?? createdAt;
        if (this.isHiddenInLibrary(att.id, att.blobHash, updatedAt, hidden)) continue;
        const attSummary = typeof (att as any).summary === 'string' ? (att as any).summary : '';
        upsert({
          schemaVersion: 1,
          type: 'LibraryFile',
          id: att.id,
          name: att.name,
          mime: att.mime,
          size: att.size,
          kind: classifyLibraryKind(att.mime, att.name, (att as any).url),
          origin: 'sent',
          blobHash: att.blobHash,
          url: typeof (att as any).url === 'string' && (att as any).url ? (att as any).url : null,
          summary: attSummary,
          summaryState: attSummary ? 'ready' : 'none',
          uses: [
            {
              chatId: full.chat.id,
              chatTitle: full.chat.title,
              messageId: att.ownerId,
              at: msgTime ?? updatedAt,
            },
          ],
          spaceIds: full.chat.spaceId ? [full.chat.spaceId] : [],
          firstSeenAt: createdAt,
          updatedAt,
          deletedAt: null,
        });
      }
    }

    // 3. Notebook sources
    if (this.notebookStore) {
      for (const nb of this.notebookStore.listNotebooks(true)) {
        const nbTime = validTs(nb.updatedAt) ?? validTs(nb.createdAt) ?? nowFallback;
        for (const src of this.notebookStore.listSources(nb.id)) {
          if (src.deletedAt) continue;
          const createdAt = validTs(src.createdAt) ?? nbTime;
          const updatedAt = validTs(src.updatedAt) ?? createdAt;
          if (this.isHiddenInLibrary(src.id, src.blobHash, updatedAt, hidden)) continue;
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
            firstSeenAt: createdAt,
            updatedAt,
            deletedAt: null,
          });
        }
      }
    }

    const q = (opts.search ?? '').trim().toLowerCase();
    const kindFilter = opts.kind && opts.kind !== 'all' ? opts.kind : null;

    return Array.from(byKey.values())
      .map((item) => ({
        ...item,
        uses: [...item.uses].sort((a, b) => (validTs(b.at) ?? 0) - (validTs(a.at) ?? 0)),
      }))
      .filter((item) => !kindFilter || item.kind === kindFilter)
      .filter((item) => {
        if (!q) return true;
        if ((item.name ?? '').toLowerCase().includes(q)) return true;
        if ((item.summary ?? '').toLowerCase().includes(q)) return true;
        if (item.url && item.url.toLowerCase().includes(q)) return true;
        return item.uses.some((u) => (u.chatTitle ?? '').toLowerCase().includes(q));
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  uploadLibraryFile(input: {
    name: string;
    mime?: string;
    dataBase64?: string;
    blobHash?: string;
    text?: string;
    summary?: string;
  }): LibraryFileRecord {
    const name = path.basename(String(input.name || 'file')).slice(0, 180) || 'file';
    const mime = String(input.mime || 'application/octet-stream').slice(0, 120);
    let hash: string;
    let size: number;
    if (typeof input.blobHash === 'string' && /^[0-9a-f]{64}$/.test(input.blobHash)) {
      const existingSize = this.chatStore.blobSize(input.blobHash);
      if (existingSize === null) throw new Error('File blob not found');
      hash = input.blobHash;
      size = existingSize;
    } else {
      let buf: Buffer;
      if (typeof input.dataBase64 === 'string' && input.dataBase64.length > 0) {
        const clean = input.dataBase64.replace(/^data:[^;]+;base64,/, '');
        buf = Buffer.from(clean, 'base64');
      } else {
        buf = Buffer.from(String(input.text ?? ''), 'utf8');
      }
      ({ hash, size } = this.chatStore.saveBlob(buf));
    }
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

  getLibraryFile(id: string): LibraryFileRecord | null {
    const clean = id.trim();
    if (!clean) return null;
    const candidates = new Set<string>([clean]);
    if (clean.startsWith('art-')) {
      candidates.add(clean.slice(4));
    } else {
      candidates.add(`art-${clean}`);
    }
    const raw = this.readLibraryRaw().find((f) => !f.deletedAt && candidates.has(f.id));
    if (raw) return raw;
    return this.listLibrary().find((f) => candidates.has(f.id)) ?? null;
  }

  readLibraryFile(opts: {
    id?: string;
    blobHash?: string;
    mime?: string;
    name?: string;
  }): {
    kind: 'image' | 'video' | 'pdf' | 'text' | 'office' | 'archive' | 'binary';
    dataUrl?: string;
    text?: string;
    office?: OfficePreviewPayload;
    archiveEntries?: Array<{ name: string; size: number }>;
    mime: string;
    size: number;
  } {
    let entry: LibraryFileRecord | undefined;
    if (opts.id) {
      entry = this.listLibrary().find((f) => f.id === opts.id);
    } else if (opts.blobHash) {
      entry = this.listLibrary().find((f) => f.blobHash === opts.blobHash);
    }

    const hash = opts.blobHash || entry?.blobHash || '';
    const mime = opts.mime || entry?.mime || 'application/octet-stream';
    const fileName = opts.name || entry?.name || 'file';
    const fileKind = entry?.kind ?? classifyLibraryKind(mime, fileName, entry?.url);
    const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';

    if (!hash) {
      return { kind: 'text', text: entry?.url ? `URL: ${entry.url}` : '', mime, size: entry?.size || 0 };
    }
    const buf = this.chatStore.readBlob(hash);
    if (!buf) throw new Error('File blob not found');

    if (fileKind === 'image' || mime.startsWith('image/')) {
      const base64 = buf.toString('base64');
      return { kind: 'image', dataUrl: `data:${mime};base64,${base64}`, mime, size: buf.length };
    }
    if (fileKind === 'video' || mime.startsWith('video/')) {
      if (buf.length <= 32 * 1024 * 1024) {
        const base64 = buf.toString('base64');
        return { kind: 'video', dataUrl: `data:${mime};base64,${base64}`, mime, size: buf.length };
      }
      return { kind: 'binary', mime, size: buf.length };
    }
    if (fileKind === 'pdf' || mime === 'application/pdf') {
      return { kind: 'pdf', mime, size: buf.length };
    }
    if (OFFICE_EXTENSIONS.has(ext) || fileKind === 'word' || fileKind === 'slides' || fileKind === 'sheet') {
      const office = extractOfficePreview(buf, ext);
      const plain = extractOfficeText(buf, ext, 250_000) || '';
      if (office) {
        return { kind: 'office', office, text: plain, mime, size: buf.length };
      }
      if (plain) {
        return { kind: 'text', text: plain, mime, size: buf.length };
      }
    }
    if (ext === 'zip' || mime === 'application/zip' || mime === 'application/x-zip-compressed') {
      const archiveEntries = listZipEntries(buf, 500);
      if (archiveEntries) {
        return { kind: 'archive', archiveEntries, mime, size: buf.length };
      }
    }
    if (
      fileKind === 'text' ||
      fileKind === 'code' ||
      fileKind === 'site' ||
      mime.startsWith('text/') ||
      /json|xml|javascript|typescript|yaml|markdown|csv/.test(mime)
    ) {
      return { kind: 'text', text: buf.toString('utf8'), mime, size: buf.length };
    }
    return { kind: 'binary', mime, size: buf.length };
  }

  private resolveBlobAndKind(opts: {
    id?: string;
    blobHash?: string;
    mime?: string;
    kind?: string;
    name?: string;
  }): { hash: string; blobFile: string; mime: string; kind: LibraryKind } | null {
    let entry: LibraryFileRecord | undefined;
    if (opts.id) entry = this.listLibrary().find((f) => f.id === opts.id);
    if (!entry && opts.blobHash) entry = this.listLibrary().find((f) => f.blobHash === opts.blobHash);
    const hash = opts.blobHash || entry?.blobHash || '';
    if (!hash) return null;
    const blobFile = this.chatStore.blobPath(hash);
    if (!blobFile) return null;
    const mime = opts.mime || entry?.mime || 'application/octet-stream';
    const name = opts.name || entry?.name || 'file';
    const kind = (opts.kind as LibraryKind | undefined) || entry?.kind || classifyLibraryKind(mime, name, entry?.url);
    return { hash, blobFile, mime, kind };
  }

  async getLibraryThumb(opts: {
    id?: string;
    blobHash?: string;
    mime?: string;
    kind?: string;
    name?: string;
  }): Promise<string | null> {
    const resolved = this.resolveBlobAndKind(opts);
    if (!resolved) return null;
    const { hash, blobFile, mime, kind } = resolved;

    if (kind === 'image' || mime.startsWith('image/')) {
      try {
        const buf = fs.readFileSync(blobFile);
        return `data:${mime.startsWith('image/') ? mime : 'image/png'};base64,${buf.toString('base64')}`;
      } catch {
        return null;
      }
    }
    if (kind !== 'pdf' && kind !== 'video') return null;

    fs.mkdirSync(this.thumbsDir, { recursive: true, mode: 0o700 });
    const cachedJpg = path.join(this.thumbsDir, `${hash}.jpg`);
    if (fs.existsSync(cachedJpg)) {
      try {
        return `data:image/jpeg;base64,${fs.readFileSync(cachedJpg).toString('base64')}`;
      } catch {}
    }

    const existing = this.thumbInflight.get(hash);
    if (existing) return existing;

    const job = runLimited(this.renderQueue, 3, async () => {
      try {
        if (fs.existsSync(cachedJpg)) {
          return `data:image/jpeg;base64,${fs.readFileSync(cachedJpg).toString('base64')}`;
        }
        const tmpPrefix = path.join(this.thumbsDir, `.tmp-${hash}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`);
        const tmpJpg = `${tmpPrefix}.jpg`;
        try {
          if (kind === 'pdf') {
            await execFileAsync(
              'pdftoppm',
              ['-jpeg', '-jpegopt', 'quality=85', '-f', '1', '-l', '1', '-singlefile', '-scale-to', '480', blobFile, tmpPrefix],
              { timeout: 15_000, windowsHide: true },
            );
          } else {
            try {
              await execFileAsync(
                'ffmpeg',
                ['-y', '-ss', '0.25', '-i', blobFile, '-vframes', '1', '-vf', 'scale=480:-2', '-q:v', '4', tmpJpg],
                { timeout: 15_000, windowsHide: true },
              );
            } catch {
              await execFileAsync(
                'ffmpeg',
                ['-y', '-ss', '0', '-i', blobFile, '-vframes', '1', '-vf', 'scale=480:-2', '-q:v', '4', tmpJpg],
                { timeout: 15_000, windowsHide: true },
              );
            }
          }
          if (fs.existsSync(tmpJpg) && fs.statSync(tmpJpg).size > 0) {
            renameSyncRetry(tmpJpg, cachedJpg);
            return `data:image/jpeg;base64,${fs.readFileSync(cachedJpg).toString('base64')}`;
          }
        } catch {
          try { fs.rmSync(tmpJpg, { force: true }); } catch {}
        }
        return null;
      } finally {
        this.thumbInflight.delete(hash);
      }
    });

    this.thumbInflight.set(hash, job);
    return job;
  }

  private async getPdfPageCount(hash: string, blobFile: string): Promise<number> {
    const inflight = this.pdfInfoInflight.get(hash);
    if (inflight) return inflight;
    const job = (async () => {
      try {
        const { stdout } = await execFileAsync('pdfinfo', [blobFile], { timeout: 10_000, windowsHide: true });
        const match = stdout.match(/^Pages:\s+(\d+)/m);
        return match ? Math.max(1, Number(match[1])) : 1;
      } catch {
        return 1;
      } finally {
        this.pdfInfoInflight.delete(hash);
      }
    })();
    this.pdfInfoInflight.set(hash, job);
    return job;
  }

  async getPdfPreviewPage(opts: {
    id?: string;
    blobHash?: string;
    page?: number;
  }): Promise<{ page: number; totalPages: number; dataUrl: string | null }> {
    const resolved = this.resolveBlobAndKind({ ...opts, kind: 'pdf' });
    if (!resolved) throw new Error('File blob not found');
    const { hash, blobFile } = resolved;

    const totalPages = await this.getPdfPageCount(hash, blobFile);
    const reqPage = Math.max(1, Math.min(totalPages, Math.floor(Number(opts.page) || 1)));

    fs.mkdirSync(this.thumbsDir, { recursive: true, mode: 0o700 });
    const cachedPage = path.join(this.thumbsDir, `${hash}.p${reqPage}.jpg`);
    if (fs.existsSync(cachedPage)) {
      try {
        return {
          page: reqPage,
          totalPages,
          dataUrl: `data:image/jpeg;base64,${fs.readFileSync(cachedPage).toString('base64')}`,
        };
      } catch {}
    }

    const tmpPrefix = path.join(
      this.thumbsDir,
      `.tmp-${hash}-p${reqPage}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`,
    );
    const tmpJpg = `${tmpPrefix}.jpg`;
    try {
      await runLimited(this.renderQueue, 2, () =>
        execFileAsync(
          'pdftoppm',
          ['-jpeg', '-jpegopt', 'quality=88', '-f', String(reqPage), '-l', String(reqPage), '-singlefile', '-scale-to', '1280', blobFile, tmpPrefix],
          { timeout: 20_000, windowsHide: true },
        ),
      );
      if (fs.existsSync(tmpJpg) && fs.statSync(tmpJpg).size > 0) {
        renameSyncRetry(tmpJpg, cachedPage);
        return {
          page: reqPage,
          totalPages,
          dataUrl: `data:image/jpeg;base64,${fs.readFileSync(cachedPage).toString('base64')}`,
        };
      }
    } catch {
      try { fs.rmSync(tmpJpg, { force: true }); } catch {}
    }
    return { page: reqPage, totalPages, dataUrl: null };
  }

  deleteLibraryEntry(
    id: string,
    opts: { blobHash?: string; everywhere?: boolean } = {},
  ): { deleted: boolean; deletedIds: string[]; affectedChatIds: string[]; affectedNotebookIds: string[] } {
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

    // Never mutate or delete chats, messages, message attachments, or notebook sources
    // when removing an item from Library; only hide matching derived entries from Library.
    const hidden = this.readLibraryHidden();
    const now = Date.now();
    let hiddenChanged = false;
    let hiddenDerivedCount = 0;

    for (const chatSummary of this.chatStore.listChats({ archived: true })) {
      if (chatSummary.locked) continue;
      const full = this.chatStore.getChatData(chatSummary.id);
      if (!full || full.chat.locked) continue;
      const msgAt = new Map<string, number>();
      for (const m of full.messages) msgAt.set(m.id, m.createdAt);

      for (const att of full.attachments) {
        if (att.deletedAt || att.mime === 'text/x-devx-quote') continue;
        const msgTime = validTs(msgAt.get(att.ownerId));
        const createdAt =
          validTs(att.createdAt) ?? msgTime ?? validTs(full.chat.createdAt) ?? validTs(full.chat.updatedAt) ?? now;
        const updatedAt = validTs(att.updatedAt) ?? msgTime ?? createdAt;
        if (this.isHiddenInLibrary(att.id, att.blobHash, updatedAt, hidden)) continue;
        const matches =
          att.id === targetId || (everywhere && Boolean(resolvedBlob) && att.blobHash === resolvedBlob);
        if (matches) {
          hidden.ids[att.id] = now;
          hiddenChanged = true;
          hiddenDerivedCount++;
        }
      }
    }

    if (this.notebookStore) {
      for (const nb of this.notebookStore.listNotebooks(true)) {
        const nbTime = validTs(nb.updatedAt) ?? validTs(nb.createdAt) ?? now;
        for (const src of this.notebookStore.listSources(nb.id)) {
          if (src.deletedAt) continue;
          const createdAt = validTs(src.createdAt) ?? nbTime;
          const updatedAt = validTs(src.updatedAt) ?? createdAt;
          if (this.isHiddenInLibrary(src.id, src.blobHash, updatedAt, hidden)) continue;
          const matches =
            src.id === targetId || (everywhere && Boolean(resolvedBlob) && src.blobHash === resolvedBlob);
          if (matches) {
            hidden.ids[src.id] = now;
            hiddenChanged = true;
            hiddenDerivedCount++;
          }
        }
      }
    }

    if (everywhere && resolvedBlob && (deletedStandalone || hiddenDerivedCount > 0)) {
      hidden.blobs[resolvedBlob] = now;
      hiddenChanged = true;
    }

    if (hiddenChanged) {
      this.writeLibraryHidden(hidden);
    }

    return {
      deleted: deletedStandalone || hiddenDerivedCount > 0,
      deletedIds: matchedStandalone.map((f) => f.id),
      affectedChatIds: [],
      affectedNotebookIds: [],
    };
  }

  deleteLibraryFile(id: string, opts?: { blobHash?: string; everywhere?: boolean }): boolean {
    return this.deleteLibraryEntry(id, opts).deleted;
  }

  listStandaloneLibrary(): LibraryFileRecord[] {
    return this.readLibraryRaw().filter((f) => !f.deletedAt);
  }

  importPersona(p: PersonaRecord): void {
    const normalized: PersonaRecord = {
      ...p,
      reactionsEnabled: p?.reactionsEnabled !== false,
    };
    writeAtomic(this.personaFile, JSON.stringify(normalized, null, 2));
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

  getLibraryHidden(): { ids: Record<string, number>; blobs: Record<string, number> } {
    return this.readLibraryHidden();
  }

  clearLibraryHidden(): void {
    this.writeLibraryHidden({ ids: {}, blobs: {} });
  }

  mergeLibraryHidden(
    ids: Record<string, number>,
    blobs: Record<string, number>,
  ): void {
    const cur = this.readLibraryHidden();
    let changed = false;
    for (const [id, ts] of Object.entries(ids)) {
      const n = typeof ts === 'number' && Number.isFinite(ts) ? ts : 0;
      if (n > 0 && (!(id in cur.ids) || n > cur.ids[id])) {
        cur.ids[id] = n;
        changed = true;
      }
    }
    for (const [blob, ts] of Object.entries(blobs)) {
      const n = typeof ts === 'number' && Number.isFinite(ts) ? ts : 0;
      if (n > 0 && (!(blob in cur.blobs) || n > cur.blobs[blob])) {
        cur.blobs[blob] = n;
        changed = true;
      }
    }
    if (changed) {
      this.writeLibraryHidden(cur);
    }
    const raw = this.readLibraryRaw();
    const kept = raw.filter((f) => {
      const ts = validTs(f.updatedAt) ?? validTs(f.firstSeenAt) ?? 0;
      return !this.isHiddenInLibrary(f.id, f.blobHash, ts, cur);
    });
    if (kept.length !== raw.length) {
      this.writeLibraryRaw(kept);
    }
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
      this.libraryHiddenFile,
      this.modelOverridesFile,
      this.trashFile,
    ]) {
      try {
        fs.rmSync(file, { force: true });
      } catch {}
    }
    try {
      fs.rmSync(this.thumbsDir, { recursive: true, force: true });
    } catch {}

    return { memory, skills, library };
  }
}
