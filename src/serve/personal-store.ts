import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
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
  length: ['Keep answers brief and compact.', 'Provide thorough, detailed explanations.'],
  approach: ['Focus straight on the practical solution.', 'Include conceptual background and reasoning first.'],
  expertise: ['Explain simply for a beginner audience.', 'Write at an advanced specialist level without over-simplifying.'],
  examples: ['Skip unnecessary examples unless asked.', 'Illustrate explanations with concrete examples.'],
  structure: ['Use flowing prose paragraphs rather than heavy lists.', 'Organize responses with clear headings and bullet lists.'],
  warmth: ['Maintain a cool, matter-of-fact tone.', 'Use a warm, supportive, empathetic tone.'],
  enthusiasm: ['Keep energy calm and understated.', 'Show lively enthusiasm and encouragement.'],
  formality: ['Speak casually and conversationally.', 'Use polished, formal language.'],
  humor: ['Stay completely serious with zero jokes.', 'Include light, tasteful humor when fitting.'],
  emoji: ['Do not use emojis.', 'Use expressive emojis appropriately.'],
  directness: ['Be gentle and diplomatic when pointing out issues.', 'Be blunt, direct, and unvarnished in critiques.'],
  opinions: ['Present multiple viewpoints neutrally.', 'Take clear, well-reasoned stances when asked for advice.'],
  questions: ['Answer directly without asking follow-up questions.', 'Proactively ask clarifying follow-up questions when helpful.'],
};

const PRESET_PROMPTS: Record<string, string> = {
  concise: 'Style preset: Concise — get straight to the point without fluff.',
  detailed: 'Style preset: Detailed — give comprehensive, step-by-step answers.',
  friendly: 'Style preset: Friendly — be approachable, warm, and encouraging.',
  pro: 'Style preset: Professional — structured, crisp, business-ready communication.',
  blunt: 'Style preset: Direct — candid, zero sugarcoating.',
  mentor: 'Style preset: Mentor — teach concepts clearly and guide understanding.',
  expert: 'Style preset: Expert — peer-level technical depth and precision.',
  playful: 'Style preset: Playful — witty and lighthearted while remaining accurate.',
};

const BUILTIN_SKILLS: Array<{
  id: string;
  name: string;
  slug: string;
  description: string;
  slashCommand: string;
  instructionsMarkdown: string;
}> = [
  {
    id: 'builtin-summarize',
    name: 'Краткая выжимка',
    slug: 'summarize',
    description: 'Сжимает длинный текст в главные тезисы и выводы.',
    slashCommand: '/summarize',
    instructionsMarkdown:
      'Summarize the provided content into crisp key takeaways, main facts, and action items (if any).',
  },
  {
    id: 'builtin-translator',
    name: 'Точный переводчик',
    slug: 'translator',
    description: 'Переводит текст с сохранением терминологии и естественного стиля.',
    slashCommand: '/translate',
    instructionsMarkdown:
      'Translate the provided text accurately while preserving tone, formatting, technical terms, and idioms naturally.',
  },
  {
    id: 'builtin-code-review',
    name: 'Ревью кода',
    slug: 'code-review',
    description: 'Находит баги, узкие места и предлагает конкретные улучшения.',
    slashCommand: '/review',
    instructionsMarkdown:
      'Perform a thorough code review focusing on correctness, edge cases, security, performance, and clarity.',
  },
];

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
  readonly skillsFile: string;
  readonly libraryFile: string;

  constructor(
    readonly devxDir: string,
    private chatStore: ChatStore,
    private notebookStore?: NotebookStore,
  ) {
    this.personaFile = path.join(devxDir, 'persona.json');
    this.memoryFile = path.join(devxDir, 'memory.json');
    this.skillsFile = path.join(devxDir, 'skills.json');
    this.libraryFile = path.join(devxDir, 'library.json');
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
    const lines: string[] = [];
    if (p.assistantName && p.assistantName !== 'DevX') {
      lines.push(`Your name is ${p.assistantName}.`);
    }
    if (p.stylePreset && PRESET_PROMPTS[p.stylePreset]) {
      lines.push(PRESET_PROMPTS[p.stylePreset]);
    }
    for (const k of Object.keys(DEFAULT_PERSONA_TRAITS) as Array<keyof PersonaTraits>) {
      const val = p.traits[k];
      if (val === 0) lines.push(TRAIT_PROMPTS[k][0]);
      else if (val === 2) lines.push(TRAIT_PROMPTS[k][1]);
    }
    if (p.customInstructions.trim()) {
      lines.push(`User custom persona instructions:\n${p.customInstructions.trim()}`);
    }
    return lines.join('\n');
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
    const active = this.listMemory({ includeExpired: false });
    const relevant = active.filter(
      (m) => m.scope === 'person' || (spaceId && m.spaceId === spaceId),
    );
    if (relevant.length === 0) return '';
    return relevant.map((m) => `- [${m.shortId}] (${m.scope}) ${m.text}`).join('\n');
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

  deleteLibraryFile(id: string): boolean {
    this.ensureSafeId(id, 'libraryId');
    const list = this.readLibraryRaw();
    const next = list.filter((f) => f.id !== id);
    if (next.length === list.length) return false;
    this.writeLibraryRaw(next);
    return true;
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
}
