import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { renameSyncRetry } from '../core/atomic-file.js';

export interface ModelRef {
  provider: string;
  model: string;
}

export interface CompactionEntry {
  upToMessageId: string;
  summary: string;
  before: number;
  after: number;
  count: number;
  seconds: number;
  createdAt: number;
}

export interface ChatRecord {
  schemaVersion: 1;
  type: 'Chat';
  id: string;
  kind: 'chat';
  title: string;
  titleFinal: boolean;
  naming?: boolean;
  spaceKind: 'project' | 'ideas' | 'study' | null;
  spaceId: string | null;
  spaceName: string | null;
  model: ModelRef | null;
  reasoningEffort?: string | null;
  selectedChildren: Record<string, string>;
  pinned: boolean;
  archived: boolean;
  locked: boolean;
  temporary?: boolean;
  summary?: string;
  summaryUpTo?: string | null;
  summaryBefore?: number;
  summaryAfter?: number;
  summaryCount?: number;
  summarySeconds?: number;
  compactions?: CompactionEntry[];
  loadedSkills?: string[];
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface ChatStep {
  id: string;
  name: string;
  kind?:
    | 'search'
    | 'read'
    | 'file'
    | 'memory'
    | 'skill'
    | 'history'
    | 'mcp'
    | 'terminal'
    | 'image_gen'
    | 'doc_excel'
    | 'doc_slides'
    | 'doc_word'
    | 'doc_pdf'
    | 'doc_inspect';
  label: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
  note?: string;
  at?: number;
}

export interface ChatSource {
  title: string;
  url: string;
  host?: string;
  snippet?: string;
  opened?: boolean;
}

export interface ChatUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cost?: number;
}

export interface MessageRecord {
  schemaVersion: 1;
  type: 'Message';
  id: string;
  chatId: string;
  parentId: string | null;
  role: 'system' | 'user' | 'assistant';
  content: string;
  attachmentIds: string[];
  reasoning?: {
    text: string;
    durationSeconds?: number;
    stats?: string;
  } | null;
  steps?: ChatStep[];
  sources?: ChatSource[];
  usage?: ChatUsage | null;
  reaction?: string | null;
  status: 'complete' | 'inflight' | 'stopped' | 'error';
  errorDetail?: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface AttachmentRecord {
  schemaVersion: 1;
  type: 'Attachment';
  id: string;
  kind: 'image' | 'text' | 'pdf' | 'file';
  name: string;
  mime: string;
  size: number;
  blobHash: string;
  ownerKind: 'message';
  ownerId: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface ProjectRecord {
  schemaVersion: 1;
  type: 'Project';
  id: string;
  name: string;
  sortOrder: number;
  description: string;
  instructions: string;
  look: { icon: string; color: string };
  useNotes: boolean;
  defaultModel: ModelRef | null;
  reasoningEffort?: string | null;
  cheatsheet?: string;
  summary?: string;
  summaryAt?: number;
  archived: boolean;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface ChatFilePayload {
  chat: ChatRecord;
  messages: MessageRecord[];
  attachments: AttachmentRecord[];
}

export interface ChatListItem {
  id: string;
  title: string;
  naming?: boolean;
  spaceId: string | null;
  spaceName: string | null;
  model: ModelRef | null;
  pinned: boolean;
  archived: boolean;
  locked: boolean;
  messageCount: number;
  preview: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChatFullData {
  chat: ChatRecord;
  messages: MessageRecord[];
  attachments: AttachmentRecord[];
  activePath: MessageRecord[];
  siblingsMap: Record<string, string[]>;
}

export interface AttachmentInput {
  name: string;
  mime: string;
  dataBase64?: string;
  blobHash?: string;
}

const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024 * 1024;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{4,80}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

let lastIdTime = 0;
let seqCounter = 0;

/** Generate a monotonic time-ordered UUID v7 string. */
export function newId(): string {
  let now = Date.now();
  if (now <= lastIdTime) {
    seqCounter = (seqCounter + 1) & 0x0fff;
    if (seqCounter === 0) now = lastIdTime + 1;
  } else {
    seqCounter = crypto.randomInt(0, 0x0fff);
  }
  lastIdTime = now;

  const bytes = crypto.randomBytes(16);
  // 48-bit timestamp big-endian
  bytes[0] = (now / 0x10000000000) & 0xff;
  bytes[1] = (now / 0x100000000) & 0xff;
  bytes[2] = (now >>> 24) & 0xff;
  bytes[3] = (now >>> 16) & 0xff;
  bytes[4] = (now >>> 8) & 0xff;
  bytes[5] = now & 0xff;
  // Version 7 (0111) + 12-bit monotonic seq
  bytes[6] = 0x70 | ((seqCounter >> 8) & 0x0f);
  bytes[7] = seqCounter & 0xff;
  // RFC 4122 variant (10xx)
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function classifyAttachmentKind(mime: string, name: string): AttachmentRecord['kind'] {
  const m = mime.toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf' || name.toLowerCase().endsWith('.pdf')) return 'pdf';
  if (
    m.startsWith('text/') ||
    m === 'application/json' ||
    m === 'application/xml' ||
    m === 'application/javascript' ||
    m === 'application/typescript' ||
    m === 'image/svg+xml' ||
    /\.(txt|md|markdown|json|ts|tsx|js|jsx|py|rs|go|java|kt|kts|c|cpp|h|hpp|cs|rb|php|swift|gradle|properties|css|scss|less|html|htm|xhtml|xml|svg|yml|yaml|toml|ini|conf|env|sh|bash|zsh|ps1|bat|sql|csv|tsv|log|tex|bib|rst|rtf)$/i.test(name)
  ) {
    return 'text';
  }
  return 'file';
}

function writeAtomic(file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  renameSyncRetry(tmp, file);
}

/** Persistent JSON + content-addressed blob store for Desktop Chat mode. */
export class ChatStore {
  readonly chatsDir: string;
  readonly blobsDir: string;
  readonly projectsFile: string;

  constructor(readonly devxDir: string) {
    this.chatsDir = path.join(devxDir, 'chats');
    this.blobsDir = path.join(devxDir, 'blobs');
    this.projectsFile = path.join(devxDir, 'projects.json');
  }

  private ensureSafeId(id: string, label = 'id'): string {
    if (typeof id !== 'string' || !SAFE_ID_RE.test(id)) {
      throw new Error(`Invalid ${label}`);
    }
    return id;
  }

  private chatFile(chatId: string): string {
    return path.join(this.chatsDir, `${this.ensureSafeId(chatId, 'chatId')}.json`);
  }

  private readProjectsRaw(): ProjectRecord[] {
    try {
      const raw = JSON.parse(fs.readFileSync(this.projectsFile, 'utf8'));
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  private writeProjectsRaw(projects: ProjectRecord[]): void {
    writeAtomic(this.projectsFile, JSON.stringify(projects, null, 2));
  }

  listProjects(includeArchived = false): ProjectRecord[] {
    return this.readProjectsRaw()
      .filter((p) => !p.deletedAt && (includeArchived || !p.archived))
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return b.updatedAt - a.updatedAt;
      });
  }

  getProject(id: string): ProjectRecord | null {
    this.ensureSafeId(id, 'projectId');
    return this.readProjectsRaw().find((p) => p.id === id && !p.deletedAt) ?? null;
  }

  createProject(input: {
    name: string;
    description?: string;
    instructions?: string;
    look?: { icon?: string; color?: string };
    useNotes?: boolean;
    defaultModel?: ModelRef | null;
    reasoningEffort?: string | null;
    cheatsheet?: string;
  }): ProjectRecord {
    const name = String(input.name ?? '').trim();
    if (!name) throw new Error('Project name is required');
    const now = Date.now();
    const list = this.readProjectsRaw();
    const record: ProjectRecord = {
      schemaVersion: 1,
      type: 'Project',
      id: newId(),
      name: name.slice(0, 120),
      sortOrder: list.length,
      description: String(input.description ?? '').trim(),
      instructions: String(input.instructions ?? ''),
      look: {
        icon: String(input.look?.icon || 'folder'),
        color: String(input.look?.color || '#3b82f6'),
      },
      useNotes: input.useNotes ?? true,
      defaultModel: input.defaultModel ?? null,
      reasoningEffort: input.reasoningEffort ?? null,
      cheatsheet: String(input.cheatsheet ?? ''),
      summary: '',
      summaryAt: 0,
      archived: false,
      pinned: false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    list.push(record);
    this.writeProjectsRaw(list);
    return record;
  }

  updateProject(
    id: string,
    patch: Partial<
      Pick<
        ProjectRecord,
        | 'name'
        | 'description'
        | 'instructions'
        | 'look'
        | 'useNotes'
        | 'defaultModel'
        | 'reasoningEffort'
        | 'cheatsheet'
        | 'summary'
        | 'summaryAt'
        | 'archived'
        | 'pinned'
        | 'sortOrder'
      >
    >,
  ): ProjectRecord | null {
    this.ensureSafeId(id, 'projectId');
    const list = this.readProjectsRaw();
    const idx = list.findIndex((p) => p.id === id && !p.deletedAt);
    if (idx < 0) return null;
    const prev = list[idx];
    const nextName = patch.name !== undefined ? String(patch.name).trim().slice(0, 120) : prev.name;
    if (!nextName) throw new Error('Project name cannot be empty');
    const next: ProjectRecord = {
      ...prev,
      name: nextName,
      description: patch.description !== undefined ? String(patch.description).trim() : prev.description,
      instructions: patch.instructions !== undefined ? String(patch.instructions) : prev.instructions,
      look: patch.look ? { icon: String(patch.look.icon || prev.look.icon), color: String(patch.look.color || prev.look.color) } : prev.look,
      useNotes: patch.useNotes !== undefined ? Boolean(patch.useNotes) : prev.useNotes,
      defaultModel: patch.defaultModel !== undefined ? patch.defaultModel : prev.defaultModel,
      reasoningEffort: patch.reasoningEffort !== undefined ? patch.reasoningEffort : prev.reasoningEffort,
      cheatsheet: patch.cheatsheet !== undefined ? String(patch.cheatsheet) : prev.cheatsheet,
      summary: patch.summary !== undefined ? String(patch.summary) : prev.summary,
      summaryAt: patch.summaryAt !== undefined ? Number(patch.summaryAt) : prev.summaryAt,
      archived: patch.archived !== undefined ? Boolean(patch.archived) : prev.archived,
      pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : prev.pinned,
      sortOrder: typeof patch.sortOrder === 'number' ? patch.sortOrder : prev.sortOrder,
      updatedAt: Date.now(),
    };
    list[idx] = next;
    this.writeProjectsRaw(list);

    if (nextName !== prev.name) {
      for (const payload of this.readAllChatFiles()) {
        if (payload.chat.spaceId === id) {
          payload.chat.spaceName = nextName;
          this.writeChatFile(payload);
        }
      }
    }
    return next;
  }

  /** Detaches all chats linked to a deleted project or notebook. */
  detachSpaceChats(spaceId: string): void {
    this.ensureSafeId(spaceId, 'spaceId');
    for (const payload of this.readAllChatFiles()) {
      if (payload.chat.spaceId === spaceId) {
        payload.chat.spaceId = null;
        payload.chat.spaceKind = null;
        payload.chat.spaceName = null;
        this.writeChatFile(payload);
      }
    }
  }

  deleteProject(id: string): boolean {
    this.ensureSafeId(id, 'projectId');
    const list = this.readProjectsRaw();
    const idx = list.findIndex((p) => p.id === id && !p.deletedAt);
    if (idx < 0) return false;
    list.splice(idx, 1);
    this.writeProjectsRaw(list);

    this.detachSpaceChats(id);
    return true;
  }

  private readChatFile(chatId: string): ChatFilePayload | null {
    const file = this.chatFile(chatId);
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!raw?.chat?.id || !Array.isArray(raw?.messages)) return null;
      return {
        chat: raw.chat,
        messages: raw.messages,
        attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
      };
    } catch {
      return null;
    }
  }

  private writeChatFile(payload: ChatFilePayload): void {
    writeAtomic(this.chatFile(payload.chat.id), JSON.stringify(payload, null, 2));
  }

  private readAllChatFiles(): ChatFilePayload[] {
    if (!fs.existsSync(this.chatsDir)) return [];
    const entries = fs.readdirSync(this.chatsDir).filter((f) => f.endsWith('.json'));
    const items: ChatFilePayload[] = [];
    for (const file of entries) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(this.chatsDir, file), 'utf8'));
        if (raw?.chat?.id && !raw.chat.deletedAt && Array.isArray(raw.messages)) {
          items.push({
            chat: raw.chat,
            messages: raw.messages,
            attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
          });
        }
      } catch {}
    }
    return items;
  }

  listChats(opts: { search?: string; projectId?: string | null; archived?: boolean } = {}): ChatListItem[] {
    const q = (opts.search ?? '').trim().toLowerCase();
    const includeArchived = opts.archived === true;
    const all = this.readAllChatFiles();
    const out: ChatListItem[] = [];

    for (const payload of all) {
      const { chat, messages } = payload;
      if (!includeArchived && chat.archived) continue;
      if (opts.projectId !== undefined) {
        if ((chat.spaceId ?? null) !== opts.projectId) continue;
      }
      const activePath = this.resolveActivePath(chat, messages);
      const lastMsg = [...activePath].reverse().find((m) => m.content.trim().length > 0);
      const preview = lastMsg ? lastMsg.content.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
      if (q) {
        const inTitle = chat.title.toLowerCase().includes(q);
        const inMsgs = activePath.some((m) => m.content.toLowerCase().includes(q));
        if (!inTitle && !inMsgs) continue;
      }
      out.push({
        id: chat.id,
        title: chat.title,
        ...(chat.naming ? { naming: true } : {}),
        spaceId: chat.spaceId,
        spaceName: chat.spaceName,
        model: chat.model,
        pinned: chat.pinned,
        archived: chat.archived,
        locked: chat.locked,
        messageCount: activePath.length,
        preview,
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
      });
    }

    return out.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }

  resolveActivePath(chat: ChatRecord, messages: MessageRecord[]): MessageRecord[] {
    const live = messages.filter((m) => !m.deletedAt);
    const byId = new Map<string, MessageRecord>();
    const byParent = new Map<string, MessageRecord[]>();
    for (const m of live) {
      byId.set(m.id, m);
      const pKey = m.parentId ?? 'root';
      const arr = byParent.get(pKey);
      if (arr) arr.push(m);
      else byParent.set(pKey, [m]);
    }
    for (const arr of byParent.values()) {
      arr.sort((a, b) => a.createdAt - b.createdAt);
    }

    const pathOut: MessageRecord[] = [];
    const seen = new Set<string>();
    let currentKey = 'root';
    while (true) {
      const children = byParent.get(currentKey);
      if (!children || children.length === 0) break;
      const selectedId = chat.selectedChildren[currentKey];
      const chosen =
        (selectedId && children.find((c) => c.id === selectedId)) ||
        children[children.length - 1];
      if (!chosen || seen.has(chosen.id)) break;
      seen.add(chosen.id);
      pathOut.push(chosen);
      currentKey = chosen.id;
    }
    return pathOut;
  }

  buildSiblingsMap(messages: MessageRecord[]): Record<string, string[]> {
    const live = messages.filter((m) => !m.deletedAt).sort((a, b) => a.createdAt - b.createdAt);
    const map: Record<string, string[]> = {};
    for (const m of live) {
      const key = m.parentId ?? 'root';
      if (!map[key]) map[key] = [];
      map[key].push(m.id);
    }
    return map;
  }

  getChatData(id: string): ChatFullData | null {
    const payload = this.readChatFile(id);
    if (!payload || payload.chat.deletedAt) return null;
    const liveMessages = payload.messages.filter((m) => !m.deletedAt);
    const liveAttachments = payload.attachments.filter((a) => !a.deletedAt);
    return {
      chat: payload.chat,
      messages: liveMessages,
      attachments: liveAttachments,
      activePath: this.resolveActivePath(payload.chat, liveMessages),
      siblingsMap: this.buildSiblingsMap(liveMessages),
    };
  }

  createChat(input: {
    title?: string;
    projectId?: string | null;
    spaceKind?: 'project' | 'ideas' | 'study' | null;
    spaceId?: string | null;
    spaceName?: string | null;
    model?: ModelRef | null;
    reasoningEffort?: string | null;
    temporary?: boolean;
  } = {}): ChatRecord {
    const now = Date.now();
    const project = input.projectId ? this.getProject(input.projectId) : null;
    const rawTitle = (input.title ?? '').trim();
    const spaceKind = project ? 'project' : input.spaceKind ?? null;
    const spaceId = project ? project.id : input.spaceId ?? null;
    const spaceName = project ? project.name : input.spaceName ?? null;
    const chat: ChatRecord = {
      schemaVersion: 1,
      type: 'Chat',
      id: newId(),
      kind: 'chat',
      title: rawTitle ? rawTitle.slice(0, 200) : 'Новый чат',
      titleFinal: Boolean(rawTitle),
      spaceKind,
      spaceId,
      spaceName,
      model: input.model ?? project?.defaultModel ?? null,
      reasoningEffort: input.reasoningEffort ?? project?.reasoningEffort ?? null,
      selectedChildren: {},
      pinned: false,
      archived: false,
      locked: false,
      ...(input.temporary ? { temporary: true } : {}),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.writeChatFile({ chat, messages: [], attachments: [] });
    return chat;
  }

  updateChat(
    id: string,
    patch: Partial<
      Pick<ChatRecord, 'title' | 'titleFinal' | 'naming' | 'pinned' | 'archived' | 'locked' | 'model' | 'reasoningEffort' | 'spaceId' | 'spaceKind' | 'spaceName' | 'loadedSkills'>
    > & { projectId?: string | null },
  ): ChatRecord | null {
    const payload = this.readChatFile(id);
    if (!payload) return null;
    const chat = { ...payload.chat };
    if (patch.title !== undefined) {
      const next = String(patch.title).trim().slice(0, 200);
      if (next) {
        chat.title = next;
        chat.titleFinal = patch.titleFinal ?? true;
      }
    } else if (patch.titleFinal !== undefined) {
      chat.titleFinal = patch.titleFinal;
    }
    if (patch.naming !== undefined) chat.naming = Boolean(patch.naming);
    if (patch.pinned !== undefined) chat.pinned = Boolean(patch.pinned);
    if (patch.archived !== undefined) chat.archived = Boolean(patch.archived);
    if (patch.locked !== undefined) chat.locked = Boolean(patch.locked);
    if (patch.model !== undefined) chat.model = patch.model;
    if (patch.reasoningEffort !== undefined) chat.reasoningEffort = patch.reasoningEffort;
    if (patch.projectId !== undefined) {
      if (patch.projectId === null) {
        chat.spaceId = null;
        chat.spaceKind = null;
        chat.spaceName = null;
      } else {
        const proj = this.getProject(patch.projectId);
        if (!proj) throw new Error('Project not found');
        chat.spaceId = proj.id;
        chat.spaceKind = 'project';
        chat.spaceName = proj.name;
      }
    } else if (patch.spaceId !== undefined) {
      if (patch.spaceId === null || patch.spaceId === '') {
        chat.spaceId = null;
        chat.spaceKind = null;
        chat.spaceName = null;
      } else if (patch.spaceKind === 'project') {
        const proj = this.getProject(patch.spaceId);
        chat.spaceId = patch.spaceId;
        chat.spaceKind = 'project';
        chat.spaceName = patch.spaceName ?? proj?.name ?? chat.spaceName;
      } else {
        chat.spaceId = patch.spaceId;
        chat.spaceKind = patch.spaceKind ?? 'ideas';
        chat.spaceName = patch.spaceName ?? chat.spaceName;
      }
    }
    if (patch.loadedSkills !== undefined) {
      chat.loadedSkills = patch.loadedSkills.slice(-5);
    }
    this.writeChatFile({ ...payload, chat });
    return chat;
  }

  recordLoadedSkill(chatId: string, skillKey: string, max = 3): string[] {
    const key = String(skillKey || '').trim();
    if (!key) return [];
    const payload = this.readChatFile(chatId);
    if (!payload) return [];
    const prev = Array.isArray(payload.chat.loadedSkills) ? payload.chat.loadedSkills : [];
    const next = [...prev.filter((s) => s.toLowerCase() !== key.toLowerCase()), key].slice(-max);
    this.updateChat(chatId, { loadedSkills: next });
    return next;
  }

  recordCompaction(id: string, entry: CompactionEntry): ChatRecord | null {
    const payload = this.readChatFile(id);
    if (!payload) return null;
    const prev = { ...payload.chat };
    const existingList: CompactionEntry[] = Array.isArray(prev.compactions) ? [...prev.compactions] : [];
    if (existingList.length === 0 && prev.summary && prev.summary.trim() && prev.summaryUpTo) {
      existingList.push({
        upToMessageId: prev.summaryUpTo,
        summary: prev.summary,
        before: Number(prev.summaryBefore) || 0,
        after: Number(prev.summaryAfter) || 0,
        count: Number(prev.summaryCount) || 0,
        seconds: Number(prev.summarySeconds) || 0,
        createdAt: prev.updatedAt || entry.createdAt,
      });
    }
    existingList.push(entry);
    const chat: ChatRecord = {
      ...prev,
      summary: entry.summary,
      summaryUpTo: entry.upToMessageId,
      summaryBefore: entry.before,
      summaryAfter: entry.after,
      summaryCount: entry.count,
      summarySeconds: entry.seconds,
      compactions: existingList,
    };
    this.writeChatFile({ ...payload, chat });
    return chat;
  }

  deleteChat(id: string): boolean {
    const file = this.chatFile(id);
    if (!fs.existsSync(file)) return false;
    fs.unlinkSync(file);
    return true;
  }

  appendMessage(chatId: string, msg: MessageRecord, selectBranch = true): ChatFullData {
    const payload = this.readChatFile(chatId);
    if (!payload) throw new Error('Chat not found');
    payload.messages.push(msg);
    if (selectBranch) {
      payload.chat.selectedChildren = {
        ...payload.chat.selectedChildren,
        [msg.parentId ?? 'root']: msg.id,
      };
    }
    payload.chat.updatedAt = Date.now();
    this.writeChatFile(payload);
    return this.getChatData(chatId)!;
  }

  updateMessage(
    chatId: string,
    messageId: string,
    mutator: (msg: MessageRecord, chat: ChatRecord) => MessageRecord,
  ): MessageRecord {
    const payload = this.readChatFile(chatId);
    if (!payload) throw new Error('Chat not found');
    const idx = payload.messages.findIndex((m) => m.id === messageId && !m.deletedAt);
    if (idx < 0) throw new Error('Message not found');
    const updated = mutator({ ...payload.messages[idx] }, payload.chat);
    updated.updatedAt = Date.now();
    payload.messages[idx] = updated;
    payload.chat.updatedAt = updated.updatedAt;
    this.writeChatFile(payload);
    return updated;
  }

  selectBranch(chatId: string, parentId: string | null, childId: string): ChatFullData {
    const payload = this.readChatFile(chatId);
    if (!payload) throw new Error('Chat not found');
    const target = payload.messages.find(
      (m) => m.id === childId && !m.deletedAt && (m.parentId ?? null) === (parentId ?? null),
    );
    if (!target) throw new Error('Branch message not found for this parent');
    payload.chat.selectedChildren = {
      ...payload.chat.selectedChildren,
      [parentId ?? 'root']: childId,
    };
    this.writeChatFile(payload);
    return this.getChatData(chatId)!;
  }

  saveBlob(buffer: Buffer): { hash: string; size: number } {
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Attachment exceeds ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB limit`);
    }
    const hash = crypto.createHash('sha256').update(buffer).digest('hex');
    fs.mkdirSync(this.blobsDir, { recursive: true, mode: 0o700 });
    const target = path.join(this.blobsDir, hash);
    if (!fs.existsSync(target)) {
      writeAtomic(target, buffer);
    }
    return { hash, size: buffer.length };
  }

  saveBlobFromFile(tempFile: string, expectedHash?: string): { hash: string; size: number } {
    const st = fs.statSync(tempFile);
    if (st.size > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Attachment exceeds ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB limit`);
    }
    const hasher = crypto.createHash('sha256');
    const buf = Buffer.allocUnsafe(Math.min(Math.max(st.size, 1), 4 * 1024 * 1024));
    const fd = fs.openSync(tempFile, 'r');
    try {
      let pos = 0;
      while (pos < st.size) {
        const n = fs.readSync(fd, buf, 0, Math.min(buf.length, st.size - pos), pos);
        if (n <= 0) break;
        hasher.update(buf.subarray(0, n));
        pos += n;
      }
    } finally {
      fs.closeSync(fd);
    }
    const hash = hasher.digest('hex');
    if (expectedHash && hash !== expectedHash) {
      throw new Error(`Blob checksum mismatch for ${expectedHash}`);
    }
    fs.mkdirSync(this.blobsDir, { recursive: true, mode: 0o700 });
    const target = path.join(this.blobsDir, hash);
    if (!fs.existsSync(target)) {
      try {
        renameSyncRetry(tempFile, target);
      } catch {
        fs.copyFileSync(tempFile, target);
        try { fs.rmSync(tempFile, { force: true }); } catch {}
      }
    } else {
      try { fs.rmSync(tempFile, { force: true }); } catch {}
    }
    return { hash, size: st.size };
  }

  blobSize(hash: string): number | null {
    if (typeof hash !== 'string' || !SHA256_RE.test(hash)) return null;
    try {
      return fs.statSync(path.join(this.blobsDir, hash)).size;
    } catch {
      return null;
    }
  }

  hasBlob(hash: string): boolean {
    return this.blobPath(hash) !== null;
  }

  blobPath(hash: string): string | null {
    if (typeof hash !== 'string' || !SHA256_RE.test(hash)) return null;
    const file = path.join(this.blobsDir, hash);
    return fs.existsSync(file) ? file : null;
  }

  readBlob(hash: string): Buffer | null {
    if (typeof hash !== 'string' || !SHA256_RE.test(hash)) return null;
    const file = path.join(this.blobsDir, hash);
    try {
      return fs.readFileSync(file);
    } catch {
      return null;
    }
  }

  saveAttachments(chatId: string, messageId: string, inputs: AttachmentInput[]): AttachmentRecord[] {
    if (!inputs || inputs.length === 0) return [];
    const payload = this.readChatFile(chatId);
    if (!payload) throw new Error('Chat not found');
    const created: AttachmentRecord[] = [];
    const now = Date.now();
    for (const item of inputs) {
      const name = path.basename(String(item.name || 'file')).slice(0, 180) || 'file';
      const mime = String(item.mime || 'application/octet-stream').slice(0, 120);
      let hash: string;
      let size: number;
      if (typeof item.blobHash === 'string' && SHA256_RE.test(item.blobHash)) {
        const existingSize = this.blobSize(item.blobHash);
        if (existingSize === null) throw new Error('Uploaded blob not found');
        hash = item.blobHash;
        size = existingSize;
      } else {
        const rawB64 = String(item.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
        const buf = Buffer.from(rawB64, 'base64');
        ({ hash, size } = this.saveBlob(buf));
      }
      const rec: AttachmentRecord = {
        schemaVersion: 1,
        type: 'Attachment',
        id: newId(),
        kind: classifyAttachmentKind(mime, name),
        name,
        mime,
        size,
        blobHash: hash,
        ownerKind: 'message',
        ownerId: messageId,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      payload.attachments.push(rec);
      created.push(rec);
    }
    this.writeChatFile(payload);
    return created;
  }

  importProject(project: ProjectRecord): void {
    this.ensureSafeId(project.id, 'projectId');
    const list = this.readProjectsRaw();
    const idx = list.findIndex((p) => p.id === project.id);
    const prev = idx >= 0 ? list[idx] : undefined;
    const merged: ProjectRecord = {
      ...(prev ?? ({} as ProjectRecord)),
      ...project,
      schemaVersion: 1,
      type: 'Project',
      id: project.id,
      name: project.name || prev?.name || `Project-${project.id}`,
      deletedAt: null,
    };
    if (idx >= 0) list[idx] = merged;
    else list.push(merged);
    this.writeProjectsRaw(list);
  }

  importChat(chat: ChatRecord, messages?: MessageRecord[], attachments?: AttachmentRecord[]): void {
    this.ensureSafeId(chat.id, 'chatId');
    const normalized: ChatRecord = {
      ...chat,
      title: chat.title || 'Синхронизированный чат',
      titleFinal: chat.titleFinal ?? true,
      spaceKind: chat.spaceKind ?? null,
      spaceId: chat.spaceId || null,
      spaceName: chat.spaceName || null,
      selectedChildren:
        chat.selectedChildren && typeof chat.selectedChildren === 'object' ? chat.selectedChildren : {},
      pinned: Boolean(chat.pinned),
      archived: Boolean(chat.archived),
      locked: Boolean(chat.locked),
      ...(typeof chat.summary === 'string' && chat.summary.trim()
        ? {
            summary: chat.summary,
            summaryUpTo: typeof chat.summaryUpTo === 'string' && chat.summaryUpTo ? chat.summaryUpTo : null,
            summaryBefore: Number(chat.summaryBefore) || 0,
            summaryAfter: Number(chat.summaryAfter) || 0,
            summaryCount: Number(chat.summaryCount) || 0,
            summarySeconds: Number(chat.summarySeconds) || 0,
          }
        : {}),
      ...(Array.isArray(chat.compactions) && chat.compactions.length > 0
        ? { compactions: chat.compactions }
        : {}),
      deletedAt: null,
    };
    const existing = this.readChatFile(chat.id);
    if (existing) {
      this.writeChatFile({
        chat: normalized,
        messages: Array.isArray(messages) ? messages : existing.messages,
        attachments: Array.isArray(attachments) ? attachments : existing.attachments,
      });
    } else {
      this.writeChatFile({
        chat: normalized,
        messages: Array.isArray(messages) ? messages : [],
        attachments: Array.isArray(attachments) ? attachments : [],
      });
    }
  }

  importMessage(msg: MessageRecord, attachments: AttachmentRecord[] = []): void {
    this.ensureSafeId(msg.chatId, 'chatId');
    this.ensureSafeId(msg.id, 'messageId');
    let payload = this.readChatFile(msg.chatId);
    if (!payload) {
      const now = msg.createdAt || Date.now();
      payload = {
        chat: {
          schemaVersion: 1,
          type: 'Chat',
          id: msg.chatId,
          kind: 'chat',
          title: 'Синхронизированный чат',
          titleFinal: false,
          spaceKind: null,
          spaceId: null,
          spaceName: null,
          model: null,
          selectedChildren: {},
          pinned: false,
          archived: false,
          locked: false,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
        messages: [],
        attachments: [],
      };
    }

    const mIdx = payload.messages.findIndex((m) => m.id === msg.id);
    if (mIdx >= 0) payload.messages[mIdx] = { ...msg, deletedAt: null };
    else payload.messages.push({ ...msg, deletedAt: null });

    for (const att of attachments) {
      const attTs =
        typeof msg.createdAt === 'number' && Number.isFinite(msg.createdAt) && msg.createdAt > 0
          ? msg.createdAt
          : Date.now();
      const createdAt =
        typeof att.createdAt === 'number' && Number.isFinite(att.createdAt) && att.createdAt > 0
          ? att.createdAt
          : attTs;
      const updatedAt =
        typeof att.updatedAt === 'number' && Number.isFinite(att.updatedAt) && att.updatedAt > 0
          ? att.updatedAt
          : createdAt;
      const normalizedAtt = { ...att, createdAt, updatedAt, deletedAt: null };
      const aIdx = payload.attachments.findIndex((a) => a.id === att.id);
      if (aIdx >= 0) payload.attachments[aIdx] = normalizedAtt;
      else payload.attachments.push(normalizedAtt);
    }
    this.writeChatFile(payload);
  }

  deleteMessageBySync(chatId: string, messageId: string): boolean {
    const payload = this.readChatFile(chatId);
    if (!payload) return false;
    const next = payload.messages.filter((m) => m.id !== messageId);
    if (next.length === payload.messages.length) return false;
    payload.messages = next;
    this.writeChatFile(payload);
    return true;
  }

  /** Deletes matching attachments from chats (by id or blobHash) and returns affected chat IDs. */
  deleteAttachment(opts: { id?: string; blobHash?: string }): string[] {
    const id = typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : '';
    const blobHash = typeof opts.blobHash === 'string' && opts.blobHash.trim() ? opts.blobHash.trim() : '';
    if (!id && !blobHash) return [];

    const affectedChatIds: string[] = [];
    const now = Date.now();
    for (const payload of this.readAllChatFiles()) {
      const removedIds = new Set<string>();
      const nextAttachments = payload.attachments.filter((att) => {
        const match = (id && att.id === id) || (blobHash && att.blobHash === blobHash);
        if (match) {
          removedIds.add(att.id);
          return false;
        }
        return true;
      });
      if (removedIds.size === 0) continue;

      const nextMessages = payload.messages.map((msg) => {
        if (!Array.isArray(msg.attachmentIds) || !msg.attachmentIds.some((aid) => removedIds.has(aid))) {
          return msg;
        }
        return {
          ...msg,
          attachmentIds: msg.attachmentIds.filter((aid) => !removedIds.has(aid)),
          updatedAt: now,
        };
      });

      this.writeChatFile({
        ...payload,
        chat: { ...payload.chat, updatedAt: now },
        messages: nextMessages,
        attachments: nextAttachments,
      });
      affectedChatIds.push(payload.chat.id);
    }
    return affectedChatIds;
  }

  /** Deletes only chat files while preserving projects, blobs, notebooks, and personal data. */
  clearChatsOnly(): { chats: number } {
    let chats = 0;
    try {
      for (const file of fs.readdirSync(this.chatsDir)) {
        if (file.endsWith('.json')) chats++;
        fs.rmSync(path.join(this.chatsDir, file), { recursive: true, force: true });
      }
    } catch {}
    return { chats };
  }

  /** Deletes all chats, projects, and chat blobs while leaving agent sessions untouched. */
  clearAll(): { chats: number; projects: number; blobs: number } {
    const projects = this.readProjectsRaw().length;
    this.writeProjectsRaw([]);

    let chats = 0;
    try {
      for (const file of fs.readdirSync(this.chatsDir)) {
        if (file.endsWith('.json')) chats++;
        fs.rmSync(path.join(this.chatsDir, file), { recursive: true, force: true });
      }
    } catch {}

    let blobs = 0;
    try {
      for (const file of fs.readdirSync(this.blobsDir)) {
        fs.rmSync(path.join(this.blobsDir, file), { recursive: true, force: true });
        blobs++;
      }
    } catch {}

    return { chats, projects, blobs };
  }
}
