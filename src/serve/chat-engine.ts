import fs from 'fs';
import { buildChatTools, executeChatTool } from './chat-tools.js';
import { ALL_PROVIDERS } from '../cli/providers.js';
import { customProviders } from '../core/custom-providers.js';
import { configureWebSearch } from '../core/web-search.js';
import { getModelContextInfo } from '../core/models.js';
import type { LLMProvider, Message, ToolDefinition, TokenUsage } from '../core/types.js';
import { createProvider } from '../providers/index.js';
import { CONFIG_PATH, forProvider } from '../remote/config.js';
import { askQuestionsTool } from '../tools/questions.js';
import { fetchUrlTool, webSearchTool } from '../tools/web.js';
import {
  AttachmentInput,
  AttachmentRecord,
  ChatFullData,
  ChatSource,
  ChatStep,
  ChatStore,
  MessageRecord,
  newId,
} from './chat-store.js';
import type { NotebookStore, NotebookRecord } from './notebook-store.js';
import type { PersonalStore } from './personal-store.js';
import {
  BLOCKS_GUIDE,
  buildMentionsPrompt,
  CARDS_GUIDE,
  CORE_PROMPT,
  GUIDE_INDEX,
  MentionedSpaceContext,
  MEMORY_RULES,
  NOTEBOOK_CITE_RULE,
  NOTEBOOK_STUDY_RULES,
  PICTURES_GUIDE,
  SPACES_PROMPT,
  STUDY_GUIDE,
} from './system-prompt.js';

export function loadServeRuntimeConfig(overrideProvider?: string, overrideModel?: string, reasoningEffort?: string | null): any {
  let raw: any = {};
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_PATH(), 'utf8'));
  } catch {
    raw = {};
  }
  const config: any = { ...raw };
  config.apiKeys = { ...(config.apiKeys || {}) };
  config.baseUrls = { ...(config.baseUrls || {}) };
  if (config.provider && config.apiKey) {
    config.apiKeys[config.provider] = config.apiKey;
  }
  if (config.provider && config.baseUrl) {
    config.baseUrls[config.provider] = config.baseUrl;
  }

  const pid = overrideProvider || config.provider || '';
  const model = overrideModel || config.model || '';
  const next = pid && model ? forProvider(config, pid, model) : { ...config };
  if (pid) {
    next.provider = pid;
    if (!next.baseUrl) {
      const custom = customProviders(config)[pid];
      const listed = ALL_PROVIDERS.find((p) => p.value === pid);
      next.baseUrl = config.baseUrls?.[pid] || custom?.baseUrl || listed?.baseUrl || next.baseUrl;
    }
    if (config.apiKeys?.[pid] !== undefined) {
      next.apiKey = config.apiKeys[pid];
    }
  }
  if (model) {
    next.model = model;
    const own = config.contextLimits?.[model];
    const info = getModelContextInfo(model);
    next.maxContextTokens = typeof own === 'number' && own >= 1024 ? own : info.limit;
  }
  if (reasoningEffort !== undefined) {
    next.effortOverride = reasoningEffort === null ? '' : reasoningEffort;
  }
  return next;
}

export interface ChatEngineOptions {
  store: ChatStore;
  notebookStore?: NotebookStore;
  personalStore?: PersonalStore;
  broadcast: (event: any) => void;
  providerFactory?: (config: any, opts?: { light?: boolean }) => LLMProvider;
  log?: (line: string) => void;
}

export interface SendMessageParams {
  chatId: string;
  text: string;
  parentId?: string | null;
  attachments?: AttachmentInput[];
  webSearch?: boolean;
  tools?: boolean;
  terminal?: boolean;
  model?: string;
  provider?: string;
  reasoningEffort?: string | null;
  userName?: string;
}

export interface EditMessageParams {
  chatId: string;
  messageId: string;
  text: string;
  attachments?: AttachmentInput[];
  webSearch?: boolean;
  tools?: boolean;
  terminal?: boolean;
  model?: string;
  provider?: string;
  reasoningEffort?: string | null;
  userName?: string;
}

export interface RegenerateParams {
  chatId: string;
  messageId: string;
  webSearch?: boolean;
  tools?: boolean;
  terminal?: boolean;
  model?: string;
  provider?: string;
  reasoningEffort?: string | null;
  modifier?: string;
  userName?: string;
}

const MAX_TOOL_TURNS = 8;
const MAX_TEXT_ATTACHMENT_CHARS = 32_000;

interface PendingQuestion {
  qid: number;
  resolve: (answers: Array<{ id?: string; question: string; answer: string }>) => void;
}

function deriveAutoTitle(text: string): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!firstLine) return 'Новый чат';
  return firstLine.length > 60 ? `${firstLine.slice(0, 59)}…` : firstLine;
}

function extractUrlHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return rawUrl;
  }
}

function parseWebSearchSources(raw: string): ChatSource[] {
  const sources: ChatSource[] = [];
  const blocks = raw.split(/\n{2,}/);
  for (const block of blocks) {
    const titleMatch = block.match(/^\[\d+\]\s+(.+)$/m);
    const urlMatch = block.match(/^URL:\s*(https?:\/\/\S+)$/m);
    const snippetMatch = block.match(/^Snippet:\s*(.+)$/ms);
    if (urlMatch) {
      const url = urlMatch[1].trim();
      sources.push({
        title: titleMatch ? titleMatch[1].trim() : url,
        url,
        host: extractUrlHost(url),
        snippet: snippetMatch ? snippetMatch[1].trim() : undefined,
        opened: false,
      });
    }
  }
  return sources;
}

function classifyStepKind(name: string): NonNullable<ChatStep['kind']> {
  if (name === 'web_search') return 'search';
  if (name === 'fetch_url' || name === 'source_add_sites') return 'read';
  if (name.startsWith('memory_')) return 'memory';
  if (name === 'search_chats' || name === 'read_chat') return 'history';
  if (name === 'skill_read') return 'skill';
  if (name === 'run_terminal') return 'terminal';
  if (name.startsWith('mcp_')) return 'mcp';
  return 'file';
}

function stepDetail(name: string, args: any): string | undefined {
  if (name === 'web_search') return args?.query ? String(args.query).trim().slice(0, 80) : undefined;
  if (name === 'fetch_url') return args?.url ? extractUrlHost(String(args.url).trim()) : undefined;
  if (name === 'search_chats' || name === 'library_search' || name === 'sources_search' || name === 'memory_list') {
    return args?.query ? String(args.query).trim().slice(0, 60) : undefined;
  }
  if (name === 'library_read') return (args?.name || args?.id) ? String(args.name || args.id).trim().slice(0, 60) : undefined;
  if (name === 'skill_read') return args?.name ? String(args.name).trim().slice(0, 60) : undefined;
  if (name === 'memory_save' || name === 'memory_update') return args?.text ? String(args.text).trim().slice(0, 60) : undefined;
  if (name === 'run_terminal') {
    const cmd = String(args?.command || '').trim();
    if (!cmd) return 'Shell';
    return /\bpython3?\b/i.test(cmd) ? 'Python' : cmd.slice(0, 60);
  }
  return undefined;
}

function toolLabel(name: string, args: any): string {
  if (name === 'web_search') {
    return args?.query ? `Поиск в интернете · ${String(args.query).slice(0, 60)}` : 'Поиск в интернете';
  }
  if (name === 'fetch_url') {
    return args?.url ? `Читаю сайт · ${extractUrlHost(String(args.url))}` : 'Читаю сайт';
  }
  if (name === 'ask_questions') return 'Уточняющие вопросы';
  if (name.startsWith('memory_')) return 'Память';
  if (name === 'search_chats' || name === 'read_chat') return 'Ищу в чатах';
  if (name === 'skill_read') return 'Читаю навык';
  if (name === 'library_search' || name === 'library_read' || name.startsWith('source')) return 'Смотрю файл';
  if (name === 'run_terminal') {
    const cmd = String(args?.command || '').trim();
    return /\bpython3?\b/i.test(cmd) ? 'Смотрю файл · Python' : 'Терминал и Python';
  }
  return name;
}

export class ChatEngine {
  private store: ChatStore;
  private notebookStore?: NotebookStore;
  private personalStore?: PersonalStore;
  private broadcast: (event: any) => void;
  private providerFactory: (config: any, opts?: { light?: boolean }) => LLMProvider;
  private log: (line: string) => void;
  private activeRuns = new Map<string, AbortController>();
  private liveStates = new Map<
    string,
    {
      messageId: string;
      content: string;
      reasoning: string;
      steps: ChatStep[];
      sources: ChatSource[];
      startedAt: number;
    }
  >();
  private pendingQuestions = new Map<string, PendingQuestion>();
  private nextQid = 1;

  getLiveSnapshot(chatId: string) {
    const s = this.liveStates.get(chatId);
    if (!s) return null;
    return {
      messageId: s.messageId,
      content: s.content,
      reasoning: s.reasoning,
      steps: [...s.steps],
      sources: [...s.sources],
      startedAt: s.startedAt,
    };
  }

  constructor(opts: ChatEngineOptions) {
    this.store = opts.store;
    this.notebookStore = opts.notebookStore;
    this.personalStore = opts.personalStore;
    this.broadcast = opts.broadcast;
    this.providerFactory = opts.providerFactory ?? ((cfg, pOpts) => createProvider(cfg, pOpts));
    this.log = opts.log ?? (() => {});
  }

  private loadRuntimeConfig(overrideProvider?: string, overrideModel?: string, reasoningEffort?: string | null): any {
    return loadServeRuntimeConfig(overrideProvider, overrideModel, reasoningEffort);
  }

  private buildSystemPrompt(opts: {
    userName?: string;
    modelName?: string;
    guidesAsTool: boolean;
    allowSpaces: boolean;
    project?: { name: string; description: string; instructions: string; cheatsheet?: string } | null;
    notebook?: NotebookRecord | null;
    notebookSources?: string;
    mentionsPrompt?: string;
    personaPrompt?: string;
    memoryPrompt?: string;
    skillsPrompt?: string;
  }): string {
    const sections: string[] = [
      opts.guidesAsTool
        ? `${CORE_PROMPT}\n\n${GUIDE_INDEX}`
        : `${CORE_PROMPT}\n\n${CARDS_GUIDE}\n\n${PICTURES_GUIDE}\n\n${STUDY_GUIDE}\n\n${BLOCKS_GUIDE}`,
    ];

    const uName = (opts.userName ?? '').trim();
    if (uName) {
      sections.push(
        `## The person\nThe user's name is ${uName}. Use it rarely and naturally, never in every message.`,
      );
    }

    const mName = (opts.modelName ?? '').trim();
    if (mName) {
      sections.push(
        `## The model\nThe model that is answering you now is "${mName}", chosen by the person in the app. You are the Devx assistant running on that model. If asked which model you are, say so plainly; do not claim to be a different model and do not say you cannot know.`,
      );
    }

    if (opts.allowSpaces) {
      sections.push(SPACES_PROMPT);
    }

    if (opts.personaPrompt && opts.personaPrompt.trim()) {
      sections.push(opts.personaPrompt.trim());
    }

    if (opts.skillsPrompt && opts.skillsPrompt.trim()) {
      const skillInstruction = opts.guidesAsTool
        ? 'You have skills: written guides for particular kinds of work. When the request matches a skill\'s description, first read its full instructions with `skill_read` before following it (read only the skill you need, once per conversation). Use the closest thing to what a guide asks that you can, and say so when something cannot be done.'
        : 'You have skills: written guides for particular kinds of work. When the request matches a skill\'s description, follow it. Use the closest thing to what a guide asks that you can, and say so when something cannot be done.';
      sections.push(`## Skills\n${skillInstruction}\n\n${opts.skillsPrompt.trim()}`);
    }

    if (opts.project) {
      const pLines: string[] = [
        `## Project: ${opts.project.name.trim()}`,
        `This conversation belongs to the person's project "${opts.project.name.trim()}". Keep the project in mind and help with it.`,
      ];
      if (opts.project.description?.trim()) {
        pLines.push('', `What the project is: ${opts.project.description.trim()}`);
      }
      if (opts.project.instructions?.trim()) {
        pLines.push(
          '',
          'Instructions from the person for this project (follow them):',
          opts.project.instructions.trim(),
        );
      }
      if (opts.project.cheatsheet?.trim()) {
        pLines.push(
          '',
          '### Living cheatsheet (preview)',
          opts.project.cheatsheet.trim().slice(0, 1200),
        );
      }
      if (opts.notebookSources && opts.notebookSources.trim()) {
        pLines.push(
          '',
          '### Active Project Sources',
          'Use these sources when answering project questions:',
          opts.notebookSources.trim(),
        );
      }
      pLines.push(
        '',
        'You can change this project (name, icon, colour, description, instructions) with project_update: when the person asks, or suggest it once when it clearly fits. Fill in an empty description or instructions only with their agreement.',
      );
      sections.push(pLines.join('\n'));
    }

    if (opts.notebook) {
      const nb = opts.notebook;
      const isStudy = nb.kind === 'study';
      const kindLabel = isStudy ? 'study notebook' : 'notebook';
      const nbLines: string[] = [
        `## Project: ${nb.name.trim()}`,
        `This conversation belongs to the person's ${kindLabel} "${nb.name.trim()}".`,
      ];
      if (nb.description?.trim()) {
        nbLines.push('', `What the ${kindLabel} is: ${nb.description.trim()}`);
      }
      if (nb.instructions?.trim()) {
        nbLines.push(
          '',
          `Instructions from the person for this ${kindLabel} (follow them):`,
          nb.instructions.trim(),
        );
      }
      if (isStudy && nb.goal?.trim()) {
        nbLines.push('', `The goal of the person: ${nb.goal.trim()}`);
      }
      if (opts.notebookSources && opts.notebookSources.trim()) {
        nbLines.push(
          '',
          '### Enabled sources',
          'The person added these. What they say is the first thing to rely on. Use sources_search to find relevant excerpts across all sources quickly.',
          NOTEBOOK_CITE_RULE,
          '',
          opts.notebookSources.trim(),
        );
      } else {
        nbLines.push(
          '',
          `This ${kindLabel} has no enabled sources yet. When it would help, suggest that the person adds files, notes or sites on its page.`,
        );
      }
      nbLines.push(
        '',
        'You can also manage sources when the person asks: sources_search searches across all active sources at once, source_add_text keeps a text/note as a source. Keep the living cheatsheet updated with cheatsheet_update when key formulas, rules or reference notes are established or requested.',
      );
      if (nb.cheatsheet?.trim()) {
        const preview = nb.cheatsheet.trim().slice(0, 600);
        nbLines.push(
          '',
          '### Living cheatsheet (preview)',
          nb.cheatsheet.length > 600 ? `${preview}\n...` : preview,
        );
      }
      nbLines.push(
        '',
        '### The concept map',
        'This notebook has a concept map that the person sees as a picture: the key ideas and how they connect. Keep it with study_graph (concepts with a one-line note, links with a short label like "is a kind of" or "needs").',
      );
      if (isStudy) {
        nbLines.push('', NOTEBOOK_STUDY_RULES);
        if (nb.lessons && nb.lessons.length > 0) {
          const done = nb.lessons.filter((l) => l.status === 'done').length;
          nbLines.push('', `### The plan now (${done} of ${nb.lessons.length} done)`);
          nb.lessons.forEach((l, idx) => {
            nbLines.push(`${idx + 1}. ${l.title} [${l.status}]${l.note ? ` - ${l.note}` : ''}`);
          });
          const next = nb.lessons.find((l) => l.status !== 'done');
          if (next) nbLines.push(`Next: ${next.title}.`);
        } else {
          nbLines.push('', 'There is no plan yet.');
        }
      }
      sections.push(nbLines.join('\n'));
    }

    if (opts.mentionsPrompt && opts.mentionsPrompt.trim()) {
      sections.push(opts.mentionsPrompt.trim());
    }

    if (opts.memoryPrompt && opts.memoryPrompt.trim()) {
      sections.push(`${MEMORY_RULES}\n\n${opts.memoryPrompt.trim()}`);
    }

    return sections.join('\n\n');
  }

  private buildPathToNode(messages: MessageRecord[], leafId: string): MessageRecord[] {
    const byId = new Map<string, MessageRecord>();
    for (const m of messages) {
      if (!m.deletedAt) byId.set(m.id, m);
    }
    const chain: MessageRecord[] = [];
    const seen = new Set<string>();
    let cur: MessageRecord | undefined = byId.get(leafId);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.push(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return chain.reverse();
  }

  private buildLlmMessages(
    data: ChatFullData,
    userLeafId: string,
    systemPrompt: string,
  ): Message[] {
    const chain = this.buildPathToNode(data.messages, userLeafId);
    const attById = new Map<string, AttachmentRecord>();
    for (const a of data.attachments) attById.set(a.id, a);

    const out: Message[] = [{ role: 'system', content: systemPrompt }];
    for (const msg of chain) {
      if (msg.role === 'system') continue;
      let content = msg.content;
      const images: Array<{ path: string; dataUrl: string }> = [];

      for (const attId of msg.attachmentIds || []) {
        const att = attById.get(attId);
        if (!att) continue;
        const buf = this.store.readBlob(att.blobHash);
        if (!buf) continue;
        if (att.kind === 'image') {
          images.push({
            path: att.name,
            dataUrl: `data:${att.mime || 'image/png'};base64,${buf.toString('base64')}`,
          });
        } else if (att.mime === 'text/x-devx-quote') {
          const quoteBody = buf
            .toString('utf8')
            .split('\n')
            .map((line) => `> ${line}`)
            .join('\n');
          content = `[Quoted from the conversation:]\n${quoteBody}${content ? `\n\n${content}` : ''}`;
        } else if (att.kind === 'text') {
          let text = buf.toString('utf8');
          if (text.length > MAX_TEXT_ATTACHMENT_CHARS) {
            text = `${text.slice(0, MAX_TEXT_ATTACHMENT_CHARS)}\n...[truncated]`;
          }
          content = `${content}\n\n--- File: ${att.name} ---\n${text}`;
        } else {
          content = `${content}\n\n[Attached file: ${att.name} (${att.mime}, ${att.size} bytes)]`;
        }
      }

      const llmMsg: Message = {
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        content,
      };
      if (images.length > 0) llmMsg.images = images;
      out.push(llmMsg);
    }
    return out;
  }

  stop(chatId: string): boolean {
    const pending = this.pendingQuestions.get(chatId);
    if (pending) {
      this.pendingQuestions.delete(chatId);
      pending.resolve([]);
    }
    const ctrl = this.activeRuns.get(chatId);
    if (!ctrl) return false;
    ctrl.abort();
    return true;
  }

  stopAll(): void {
    for (const chatId of [...this.activeRuns.keys()]) {
      this.stop(chatId);
    }
    for (const [chatId, pending] of [...this.pendingQuestions.entries()]) {
      this.pendingQuestions.delete(chatId);
      pending.resolve([]);
    }
  }

  answerQuestion(
    chatId: string,
    qid: number,
    answers: Array<{ id?: string; question: string; answer: string }>,
  ): boolean {
    const pending = this.pendingQuestions.get(chatId);
    if (!pending || pending.qid !== qid) return false;
    this.pendingQuestions.delete(chatId);
    pending.resolve(Array.isArray(answers) ? answers : []);
    return true;
  }

  async sendMessage(params: SendMessageParams): Promise<{ userMessage: MessageRecord; assistantMessage: MessageRecord }> {
    const chatId = String(params.chatId || '');
    const data = this.store.getChatData(chatId);
    if (!data) throw new Error('Chat not found');

    this.stop(chatId);

    const now = Date.now();
    const resolvedParent =
      params.parentId !== undefined
        ? params.parentId
        : data.activePath.length > 0
          ? data.activePath[data.activePath.length - 1].id
          : null;

    const userId = newId();
    let attachmentIds: string[] = [];
    if (params.attachments && params.attachments.length > 0) {
      const saved = this.store.saveAttachments(chatId, userId, params.attachments);
      attachmentIds = saved.map((a) => a.id);
    }

    const text = String(params.text ?? '').trim();
    if (!text && attachmentIds.length === 0) {
      throw new Error('Message text or attachment is required');
    }

    const userMessage: MessageRecord = {
      schemaVersion: 1,
      type: 'Message',
      id: userId,
      chatId,
      parentId: resolvedParent,
      role: 'user',
      content: text,
      attachmentIds,
      status: 'complete',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.store.appendMessage(chatId, userMessage, true);

    const askedForTitle = text || (params.attachments || []).map((a) => a.name).filter(Boolean).join(', ');
    if (!data.chat.titleFinal && askedForTitle) {
      const titleBefore = data.chat.title;
      this.store.updateChat(chatId, { titleFinal: true, naming: true });
      this.broadcast({ e: 'chat.list.updated' });
      void this.generateTitleInBackground(chatId, titleBefore, askedForTitle, {
        provider: params.provider ?? data.chat.model?.provider,
        model: params.model ?? data.chat.model?.model,
      });
    }

    const assistantMessage = this.createInflightAssistant(chatId, userId);
    void this.runAssistantTurn({
      chatId,
      userMessageId: userId,
      assistantMessageId: assistantMessage.id,
      webSearch: params.webSearch === true,
      tools: params.tools,
      terminal: params.terminal,
      provider: params.provider,
      model: params.model,
      reasoningEffort: params.reasoningEffort,
      userName: params.userName,
    });

    return { userMessage, assistantMessage };
  }

  async editMessage(params: EditMessageParams): Promise<{ userMessage: MessageRecord; assistantMessage: MessageRecord }> {
    const chatId = String(params.chatId || '');
    const data = this.store.getChatData(chatId);
    if (!data) throw new Error('Chat not found');

    const orig = data.messages.find((m) => m.id === params.messageId && !m.deletedAt);
    if (!orig || orig.role !== 'user') throw new Error('User message not found');

    this.stop(chatId);

    const now = Date.now();
    const userId = newId();
    let attachmentIds = orig.attachmentIds || [];
    if (params.attachments && params.attachments.length > 0) {
      const saved = this.store.saveAttachments(chatId, userId, params.attachments);
      attachmentIds = saved.map((a) => a.id);
    }

    const text = String(params.text ?? '').trim();
    const userMessage: MessageRecord = {
      schemaVersion: 1,
      type: 'Message',
      id: userId,
      chatId,
      parentId: orig.parentId,
      role: 'user',
      content: text,
      attachmentIds,
      status: 'complete',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.store.appendMessage(chatId, userMessage, true);

    const assistantMessage = this.createInflightAssistant(chatId, userId);
    void this.runAssistantTurn({
      chatId,
      userMessageId: userId,
      assistantMessageId: assistantMessage.id,
      webSearch: params.webSearch === true,
      tools: params.tools,
      terminal: params.terminal,
      provider: params.provider,
      model: params.model,
      reasoningEffort: params.reasoningEffort,
      userName: params.userName,
    });

    return { userMessage, assistantMessage };
  }

  async regenerate(params: RegenerateParams): Promise<{ assistantMessage: MessageRecord }> {
    const chatId = String(params.chatId || '');
    const data = this.store.getChatData(chatId);
    if (!data) throw new Error('Chat not found');

    const orig = data.messages.find((m) => m.id === params.messageId && !m.deletedAt);
    if (!orig || orig.role !== 'assistant' || !orig.parentId) {
      throw new Error('Assistant message with user parent not found');
    }

    this.stop(chatId);

    const assistantMessage = this.createInflightAssistant(chatId, orig.parentId);
    void this.runAssistantTurn({
      chatId,
      userMessageId: orig.parentId,
      assistantMessageId: assistantMessage.id,
      webSearch: params.webSearch === true,
      tools: params.tools,
      terminal: params.terminal,
      provider: params.provider,
      model: params.model,
      reasoningEffort: params.reasoningEffort,
      modifier: params.modifier,
      userName: params.userName,
    });

    return { assistantMessage };
  }

  private createInflightAssistant(chatId: string, parentId: string): MessageRecord {
    const now = Date.now();
    const msg: MessageRecord = {
      schemaVersion: 1,
      type: 'Message',
      id: newId(),
      chatId,
      parentId,
      role: 'assistant',
      content: '',
      attachmentIds: [],
      reasoning: null,
      steps: [],
      sources: [],
      usage: null,
      status: 'inflight',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.store.appendMessage(chatId, msg, true);
    this.broadcast({ e: 'chat.updated', chatId, inflight: true });
    return msg;
  }

  private async generateTitleInBackground(
    chatId: string,
    titleBefore: string,
    question: string,
    modelRef: { provider?: string; model?: string },
  ): Promise<void> {
    const prompt =
      'Write a very short title (at most 5 words) for a conversation that begins with the message below, in the same language as the message. Say what it is about, not what is asked of the assistant. Answer with the title only: no quotes, no full stop.\n\n' +
      `Message: ${question.slice(0, 700)}`;

    let generated = '';
    try {
      const cfg = this.loadRuntimeConfig(modelRef.provider, modelRef.model);
      const provider = this.providerFactory(cfg, { light: true });
      const res = await provider.chat({
        messages: [{ role: 'user', content: prompt }],
      });
      const firstLine = String(res?.content ?? '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0);
      if (firstLine) {
        generated = firstLine
          .replace(/^["«».*#\s]+|["«».*#\s]+$/g, '')
          .trim()
          .slice(0, 60);
      }
    } catch {
      generated = '';
    } finally {
      const latest = this.store.getChatData(chatId);
      if (latest) {
        const finalTitle =
          latest.chat.title === titleBefore
            ? generated || deriveAutoTitle(question)
            : latest.chat.title;
        this.store.updateChat(chatId, {
          ...(latest.chat.title === titleBefore ? { title: finalTitle } : {}),
          naming: false,
        });
        this.broadcast({ e: 'chat.list.updated' });
        this.broadcast({ e: 'chat.updated', chatId });
      }
    }
  }

  private collectMentionedSpacesPrompt(
    data: ChatFullData,
    userMessageId: string,
  ): string {
    const chain = this.buildPathToNode(data.messages, userMessageId);
    const haystack = chain
      .filter((m) => m.role === 'user')
      .map((m) => m.content)
      .join('\n')
      .toLowerCase();
    if (!haystack.includes('@')) return '';

    const candidates: Array<{
      id: string;
      name: string;
      notebook: boolean;
      nb?: NotebookRecord;
      proj?: ReturnType<ChatStore['getProject']>;
    }> = [];

    for (const p of this.store.listProjects()) {
      if (p.id !== data.chat.spaceId && p.name.trim()) {
        candidates.push({ id: p.id, name: p.name.trim(), notebook: false, proj: p });
      }
    }
    if (this.notebookStore) {
      for (const nb of this.notebookStore.listNotebooks()) {
        if (nb.id !== data.chat.spaceId && nb.name.trim()) {
          candidates.push({ id: nb.id, name: nb.name.trim(), notebook: true, nb });
        }
      }
    }
    candidates.sort((a, b) => b.name.length - a.name.length);

    const mentionedIds = new Set<string>();
    const list: MentionedSpaceContext[] = [];
    for (const c of candidates) {
      if (mentionedIds.has(c.id)) continue;
      if (!haystack.includes(`@${c.name.toLowerCase()}`)) continue;
      mentionedIds.add(c.id);

      const memNotes = this.personalStore
        ? this.personalStore
            .listMemory({ spaceId: c.id, includeExpired: false })
            .map((m) => `- [${m.shortId}] ${m.text}`)
            .join('\n')
        : '';

      const spaceChats = this.store
        .listChats({ projectId: c.id })
        .slice(0, 8)
        .map((ch) => ({ title: ch.title, preview: ch.preview }));

      if (c.notebook && c.nb && this.notebookStore) {
        const nb = c.nb;
        const sources = this.notebookStore.listSources(nb.id).filter((s) => s.enabled);
        const cards = this.notebookStore.listCards(nb.id);
        const dueCount = cards.filter((card) => card.srs.dueAt <= Date.now()).length;
        const sourcesText = this.notebookStore.collectEnabledSourcesContext(nb.id, 10_000);
        list.push({
          name: nb.name,
          notebook: true,
          study: nb.kind === 'study',
          description: nb.description || '',
          instructions: nb.instructions || '',
          goal: nb.goal || '',
          sources: sources.map((s) => ({ title: s.title, kind: s.kind })),
          sourcesText,
          chats: spaceChats,
          lessons: nb.lessons,
          cardCount: cards.length,
          dueCount,
          cheatsheet: nb.cheatsheet,
          notes: memNotes,
        });
      } else if (c.proj) {
        list.push({
          name: c.proj.name,
          notebook: false,
          study: false,
          description: c.proj.description || '',
          instructions: c.proj.instructions || '',
          goal: '',
          sources: [],
          chats: spaceChats,
          notes: memNotes,
        });
      }
    }

    return buildMentionsPrompt(list);
  }

  private async runAssistantTurn(opts: {
    chatId: string;
    userMessageId: string;
    assistantMessageId: string;
    webSearch: boolean;
    tools?: boolean;
    terminal?: boolean;
    provider?: string;
    model?: string;
    reasoningEffort?: string | null;
    modifier?: string;
    userName?: string;
  }): Promise<void> {
    const { chatId, userMessageId, assistantMessageId } = opts;
    const ctrl = new AbortController();
    this.activeRuns.set(chatId, ctrl);

    const data = this.store.getChatData(chatId);
    if (!data) {
      this.activeRuns.delete(chatId);
      return;
    }

    const isNotebook =
      (data.chat.spaceKind === 'study' || data.chat.spaceKind === 'ideas') &&
      Boolean(data.chat.spaceId) &&
      Boolean(this.notebookStore);
    const project =
      !isNotebook && data.chat.spaceId ? this.store.getProject(data.chat.spaceId) : null;
    const notebook =
      isNotebook && data.chat.spaceId ? this.notebookStore!.getNotebook(data.chat.spaceId) : null;
    const notebookSources =
      this.notebookStore && (notebook || project)
        ? this.notebookStore.collectEnabledSourcesContext((notebook ?? project)!.id)
        : '';

    const enableRichTools =
      opts.tools === true ||
      Boolean(notebook) ||
      (process.env.DEVX_DESKTOP === '1' && opts.tools !== false);

    const userText = data.messages.find((m) => m.id === userMessageId)?.content ?? '';
    const personaPrompt = this.personalStore ? this.personalStore.buildPersonaPrompt() : '';
    const memoryPrompt = this.personalStore
      ? this.personalStore.collectMemoryPrompt(data.chat.spaceId, userText)
      : '';
    const skillsPrompt = this.personalStore
      ? this.personalStore.collectSkillsPrompt(userText, project?.id ?? null, { compact: true })
      : '';
    const mentionsPrompt = this.collectMentionedSpacesPrompt(data, userMessageId);

    const selectedProvider =
      opts.provider ?? data.chat.model?.provider ?? project?.defaultModel?.provider ?? notebook?.defaultModel?.provider;
    const selectedModel =
      opts.model ?? data.chat.model?.model ?? project?.defaultModel?.model ?? notebook?.defaultModel?.model;
    const selectedEffort =
      opts.reasoningEffort !== undefined
        ? opts.reasoningEffort
        : (data.chat.reasoningEffort ?? project?.reasoningEffort ?? notebook?.reasoningEffort);

    const systemPrompt = this.buildSystemPrompt({
      userName: opts.userName,
      modelName: selectedModel,
      guidesAsTool: enableRichTools,
      allowSpaces: !project && !notebook && !data.chat.temporary,
      project,
      notebook,
      notebookSources,
      mentionsPrompt,
      personaPrompt,
      memoryPrompt,
      skillsPrompt,
    }) + (opts.modifier ? `\n\n## Regenerate Instruction\n${opts.modifier}` : '');
    const llmMessages = this.buildLlmMessages(data, userMessageId, systemPrompt);
    const toolCtx = {
      chatId,
      spaceId: data.chat.spaceId ?? null,
      spaceKind: data.chat.spaceKind ?? null,
      terminalEnabled: opts.terminal !== false,
      chatStore: this.store,
      notebookStore: this.notebookStore,
      personalStore: this.personalStore,
      broadcast: this.broadcast,
    };
    const tools: ToolDefinition[] = [
      askQuestionsTool.definition,
      ...(enableRichTools ? buildChatTools(toolCtx) : []),
    ];
    if (opts.webSearch) {
      tools.push(webSearchTool.definition, fetchUrlTool.definition);
    }

    let content = '';
    let reasoning = '';
    const steps: ChatStep[] = [];
    const sources: ChatSource[] = [];
    const sourceIdxByUrl = new Map<string, number>();
    const totalUsage: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0, cost: 0 };
    const startedAt = Date.now();

    const syncLive = () => {
      this.liveStates.set(chatId, {
        messageId: assistantMessageId,
        content,
        reasoning,
        steps,
        sources,
        startedAt,
      });
    };
    syncLive();
    this.broadcast({ e: 'chat.stream', chatId, messageId: assistantMessageId, kind: 'start', startedAt });

    const emitSources = () => {
      this.broadcast({
        e: 'chat.stream',
        chatId,
        messageId: assistantMessageId,
        kind: 'sources',
        sources: [...sources],
      });
    };

    const addSource = (src: ChatSource) => {
      if (!src.url) return;
      const existingIdx = sourceIdxByUrl.get(src.url);
      if (existingIdx !== undefined) {
        const prev = sources[existingIdx];
        const nextOpened = Boolean(prev.opened || src.opened);
        const betterTitle =
          src.title && src.title !== src.url
            ? src.title
            : prev.title && prev.title !== prev.url
              ? prev.title
              : src.host || prev.host || src.url;
        if (nextOpened !== Boolean(prev.opened) || betterTitle !== prev.title) {
          sources[existingIdx] = {
            ...prev,
            title: betterTitle,
            host: prev.host || src.host || extractUrlHost(src.url),
            snippet: prev.snippet || src.snippet,
            opened: nextOpened,
          };
          syncLive();
          emitSources();
        }
        return;
      }
      sourceIdxByUrl.set(src.url, sources.length);
      sources.push({
        ...src,
        host: src.host || extractUrlHost(src.url),
        opened: Boolean(src.opened),
      });
      syncLive();
      emitSources();
    };

    try {
      const cfg = this.loadRuntimeConfig(selectedProvider, selectedModel, selectedEffort);
      configureWebSearch(cfg);
      const provider = this.providerFactory(cfg);

      for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
        if (ctrl.signal.aborted) break;

        if (turn > 0 && content && !content.endsWith('\n\n')) {
          const sep = content.endsWith('\n') ? '\n' : '\n\n';
          content += sep;
          syncLive();
          this.broadcast({
            e: 'chat.stream',
            chatId,
            messageId: assistantMessageId,
            kind: 'delta',
            delta: sep,
          });
        }
        if (turn > 0 && reasoning && !reasoning.endsWith('\n\n')) {
          const rSep = reasoning.endsWith('\n') ? '\n' : '\n\n';
          reasoning += rSep;
          syncLive();
          this.broadcast({
            e: 'chat.stream',
            chatId,
            messageId: assistantMessageId,
            kind: 'reasoning',
            delta: rSep,
          });
        }

        let turnText = '';
        let turnResponse: {
          content: string | null;
          reasoning?: string;
          toolCalls?: any[];
          usage?: TokenUsage;
          thinkingBlocks?: any[];
        } | null = null;

        if (typeof provider.chatStream === 'function') {
          const gen = provider.chatStream({
            messages: llmMessages,
            tools,
            signal: ctrl.signal,
          });
          while (true) {
            const next = await gen.next();
            if (next.done) {
              turnResponse = next.value;
              break;
            }
            const chunk = next.value;
            if (chunk.type === 'reasoning_delta' && chunk.delta) {
              reasoning += chunk.delta;
              syncLive();
              this.broadcast({
                e: 'chat.stream',
                chatId,
                messageId: assistantMessageId,
                kind: 'reasoning',
                delta: chunk.delta,
              });
            } else if (chunk.type === 'content_delta' && chunk.delta) {
              turnText += chunk.delta;
              content += chunk.delta;
              syncLive();
              this.broadcast({
                e: 'chat.stream',
                chatId,
                messageId: assistantMessageId,
                kind: 'delta',
                delta: chunk.delta,
              });
            }
          }
          if (!turnText && turnResponse?.content) {
            turnText = turnResponse.content;
            content += turnResponse.content;
            syncLive();
            this.broadcast({
              e: 'chat.stream',
              chatId,
              messageId: assistantMessageId,
              kind: 'delta',
              delta: turnResponse.content,
            });
          }
          if (turnResponse?.reasoning && !reasoning) {
            reasoning += turnResponse.reasoning;
            syncLive();
            this.broadcast({
              e: 'chat.stream',
              chatId,
              messageId: assistantMessageId,
              kind: 'reasoning',
              delta: turnResponse.reasoning,
            });
          }
        } else {
          turnResponse = await provider.chat({
            messages: llmMessages,
            tools,
            signal: ctrl.signal,
          });
          if (turnResponse.content) {
            turnText = turnResponse.content;
            content += turnResponse.content;
            syncLive();
            this.broadcast({
              e: 'chat.stream',
              chatId,
              messageId: assistantMessageId,
              kind: 'delta',
              delta: turnResponse.content,
            });
          }
        }

        if (turnResponse?.usage) {
          totalUsage.promptTokens += turnResponse.usage.promptTokens || 0;
          totalUsage.completionTokens += turnResponse.usage.completionTokens || 0;
          totalUsage.totalTokens += turnResponse.usage.totalTokens || 0;
          totalUsage.cost = (totalUsage.cost || 0) + (turnResponse.usage.cost || 0);
        }

        const toolCalls = turnResponse?.toolCalls;
        if (!toolCalls || toolCalls.length === 0 || ctrl.signal.aborted) {
          break;
        }

        llmMessages.push({
          role: 'assistant',
          content: turnResponse?.content ?? turnText,
          tool_calls: toolCalls,
          ...(turnResponse?.thinkingBlocks ? { thinking_blocks: turnResponse.thinkingBlocks } : {}),
        });

        for (const call of toolCalls) {
          if (ctrl.signal.aborted) break;
          const args = call.arguments && typeof call.arguments === 'object' ? call.arguments : {};

          if (call.name === 'ask_questions') {
            const qid = this.nextQid++;
            const questions = Array.isArray(args.questions) ? args.questions : [];
            const step: ChatStep = {
              id: call.id || `step-${qid}`,
              name: call.name,
              kind: classifyStepKind(call.name),
              label: toolLabel(call.name, args),
              status: 'running',
              detail: stepDetail(call.name, args),
              at: reasoning.length,
            };
            steps.push(step);
            syncLive();
            this.broadcast({ e: 'chat.stream', chatId, messageId: assistantMessageId, kind: 'step', step });
            this.broadcast({
              e: 'chat.stream',
              chatId,
              messageId: assistantMessageId,
              kind: 'question',
              qid,
              questions,
            });

            const answers = await new Promise<Array<{ id?: string; question: string; answer: string }>>((resolve) => {
              this.pendingQuestions.set(chatId, { qid, resolve });
            });

            step.status = 'done';
            syncLive();
            this.broadcast({ e: 'chat.stream', chatId, messageId: assistantMessageId, kind: 'step', step });
            const toolOutput =
              answers.length > 0
                ? answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`).join('\n\n')
                : 'User did not answer the questions.';
            llmMessages.push({
              role: 'tool',
              tool_call_id: call.id,
              name: call.name,
              content: toolOutput,
            });
            continue;
          }

          if (opts.webSearch && (call.name === 'web_search' || call.name === 'fetch_url')) {
            const step: ChatStep = {
              id: call.id || `step-${steps.length + 1}`,
              name: call.name,
              kind: classifyStepKind(call.name),
              label: toolLabel(call.name, args),
              status: 'running',
              detail: stepDetail(call.name, args),
              at: reasoning.length,
            };
            steps.push(step);
            syncLive();
            this.broadcast({ e: 'chat.stream', chatId, messageId: assistantMessageId, kind: 'step', step });

            let resultText = '';
            try {
              if (call.name === 'web_search') {
                webSearchTool.validateArgs(args);
                resultText = await webSearchTool.execute(args);
                const parsed = parseWebSearchSources(resultText);
                for (const src of parsed) addSource(src);
                if (parsed.length > 0) {
                  const hosts = [...new Set(parsed.map((s) => s.host || extractUrlHost(s.url)))].slice(0, 4);
                  step.note = `${parsed.length} · ${hosts.join(', ')}`;
                }
              } else {
                fetchUrlTool.validateArgs(args);
                resultText = await fetchUrlTool.execute(args);
                if (typeof args.url === 'string' && /^https?:\/\//i.test(args.url)) {
                  const url = args.url.trim();
                  const host = extractUrlHost(url);
                  const existing = sources.find((s) => s.url === url);
                  addSource({
                    title: existing?.title && existing.title !== url ? existing.title : host,
                    url,
                    host,
                    opened: true,
                  });
                  if (existing?.title && existing.title !== url) {
                    step.note = existing.title.slice(0, 90);
                  }
                }
              }
              step.status = 'done';
            } catch (toolErr: any) {
              step.status = 'error';
              step.detail = toolErr?.message || 'Tool failed';
              resultText = `Error: ${step.detail}`;
            }

            syncLive();
            this.broadcast({ e: 'chat.stream', chatId, messageId: assistantMessageId, kind: 'step', step });
            llmMessages.push({
              role: 'tool',
              tool_call_id: call.id,
              name: call.name,
              content: resultText,
            });
            continue;
          }

          if (tools.some((t) => t.name === call.name)) {
            const step: ChatStep = {
              id: call.id || `step-${steps.length + 1}`,
              name: call.name,
              kind: classifyStepKind(call.name),
              label: toolLabel(call.name, args),
              status: 'running',
              detail: stepDetail(call.name, args),
              at: reasoning.length,
            };
            steps.push(step);
            syncLive();
            this.broadcast({ e: 'chat.stream', chatId, messageId: assistantMessageId, kind: 'step', step });

            let resultText = '';
            try {
              const out = await executeChatTool(call.name, args, toolCtx);
              resultText = out ?? `Tool "${call.name}" is unavailable in this context.`;
              if (call.name === 'library_search' || call.name === 'search_chats') {
                const lines = resultText
                  .split('\n')
                  .map((l) => l.trim())
                  .filter((l) => l.startsWith('- '));
                if (lines.length > 0) {
                  step.note = lines
                    .slice(0, 3)
                    .map((l) => l.slice(2).replace(/\s*\(id=[^)]+\).*$/, ''))
                    .join(', ');
                }
              }
              step.status = 'done';
            } catch (toolErr: any) {
              step.status = 'error';
              step.detail = toolErr?.message || 'Tool failed';
              resultText = `Error: ${step.detail}`;
            }

            syncLive();
            this.broadcast({ e: 'chat.stream', chatId, messageId: assistantMessageId, kind: 'step', step });
            llmMessages.push({
              role: 'tool',
              tool_call_id: call.id,
              name: call.name,
              content: resultText,
            });
            continue;
          }

          llmMessages.push({
            role: 'tool',
            tool_call_id: call.id,
            name: call.name,
            content: `Tool "${call.name}" is disabled in chat mode.`,
          });
        }
      }

      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
      const status: MessageRecord['status'] = ctrl.signal.aborted ? 'stopped' : 'complete';
      const updated = this.store.updateMessage(chatId, assistantMessageId, (m) => ({
        ...m,
        content,
        reasoning: reasoning ? { text: reasoning, durationSeconds: Number(elapsedSec) } : null,
        steps: steps.length > 0 ? steps : undefined,
        sources: sources.length > 0 ? sources : undefined,
        usage: {
          promptTokens: totalUsage.promptTokens,
          completionTokens: totalUsage.completionTokens,
          totalTokens: totalUsage.totalTokens,
          cost: totalUsage.cost,
        },
        status,
      }));

      this.broadcast({
        e: 'chat.stream',
        chatId,
        messageId: assistantMessageId,
        kind: status === 'stopped' ? 'stopped' : 'done',
        message: updated,
      });
      this.broadcast({ e: 'chat.updated', chatId });
    } catch (err: any) {
      const aborted = ctrl.signal.aborted || err?.name === 'AbortError';
      const errMsg = aborted ? undefined : String(err?.message || 'Chat generation failed');
      if (!aborted) this.log(`chat-engine error (${chatId}): ${errMsg}`);

      const updated = this.store.updateMessage(chatId, assistantMessageId, (m) => ({
        ...m,
        content,
        reasoning: reasoning ? { text: reasoning } : null,
        steps: steps.length > 0 ? steps : undefined,
        sources: sources.length > 0 ? sources : undefined,
        status: aborted ? 'stopped' : 'error',
        errorDetail: errMsg ?? null,
      }));

      this.broadcast({
        e: 'chat.stream',
        chatId,
        messageId: assistantMessageId,
        kind: aborted ? 'stopped' : 'error',
        message: updated,
        error: errMsg,
      });
      this.broadcast({ e: 'chat.updated', chatId });
    } finally {
      this.pendingQuestions.delete(chatId);
      if (this.liveStates.get(chatId)?.messageId === assistantMessageId) {
        this.liveStates.delete(chatId);
      }
      if (this.activeRuns.get(chatId) === ctrl) {
        this.activeRuns.delete(chatId);
      }
    }
  }
}
