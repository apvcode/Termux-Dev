import { create } from 'zustand';
import { notifyCompletion } from '../utils/notify';

export interface ModelRef {
  provider: string;
  model: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  description: string;
  instructions: string;
  look: { icon: string; color: string };
  useNotes?: boolean;
  defaultModel: ModelRef | null;
  reasoningEffort?: string | null;
  cheatsheet?: string;
  summary?: string;
  summaryAt?: number;
  pinned: boolean;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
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

export interface CompactionEntry {
  upToMessageId: string;
  summary: string;
  before: number;
  after: number;
  count: number;
  seconds: number;
  createdAt: number;
}

export interface ChatCompactingState {
  chatId: string;
  afterMessageId: string;
  text: string;
  startedAt: number;
  count: number;
  tokens: number;
}

export interface ChatRecord {
  id: string;
  title: string;
  titleFinal: boolean;
  naming?: boolean;
  spaceKind: 'project' | null;
  spaceId: string | null;
  spaceName: string | null;
  model: ModelRef | null;
  reasoningEffort?: string | null;
  selectedChildren: Record<string, string>;
  pinned: boolean;
  archived: boolean;
  locked: boolean;
  summary?: string;
  summaryUpTo?: string | null;
  summaryBefore?: number;
  summaryAfter?: number;
  summaryCount?: number;
  summarySeconds?: number;
  compactions?: CompactionEntry[];
  createdAt: number;
  updatedAt: number;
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

export interface MessageRecord {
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
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    cost?: number;
  } | null;
  reaction?: string | null;
  status: 'complete' | 'inflight' | 'stopped' | 'error';
  errorDetail?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AttachmentRecord {
  id: string;
  kind: 'image' | 'text' | 'pdf' | 'file';
  name: string;
  mime: string;
  size: number;
  blobHash: string;
  ownerKind: 'message';
  ownerId: string;
}

export interface PendingChatQuestion {
  qid: number;
  questions: Array<{
    id?: string;
    question: string;
    options: string[];
    allowCustom?: boolean;
  }>;
}

export interface LiveImageJobState {
  jobId: string;
  chatId: string;
  messageId: string;
  status: 'generating' | 'done' | 'pending_download' | 'error';
  artifactId?: string;
  width?: number;
  height?: number;
  model?: string;
  error?: string;
  updatedAt: number;
}

const revealedImageKeys = new Set<string>();
const FRESH_IMAGE_TTL_MS = 45_000;

export function claimFreshImageReveal(keys: Array<string | undefined | null>): boolean {
  const freshMap = useChatStore.getState().freshImageKeys;
  const now = Date.now();
  let matched = false;
  for (const k of keys) {
    if (!k) continue;
    if (revealedImageKeys.has(k)) return false;
    const at = freshMap[k];
    if (typeof at === 'number' && now - at <= FRESH_IMAGE_TTL_MS) {
      matched = true;
    }
  }
  if (!matched) return false;
  for (const k of keys) {
    if (k) revealedImageKeys.add(k);
  }
  return true;
}

export interface StreamingState {
  chatId: string;
  messageId: string;
  content: string;
  reasoning: string;
  steps: ChatStep[];
  sources: ChatSource[];
  startedAt?: number;
  pendingQuestion: PendingChatQuestion | null;
}

export interface ChatLiveSnapshot {
  messageId: string;
  content: string;
  reasoning: string;
  steps: ChatStep[];
  sources: ChatSource[];
  startedAt?: number;
}

export interface ChatFullPayload {
  chat: ChatRecord;
  messages: MessageRecord[];
  attachments: AttachmentRecord[];
  activePath: MessageRecord[];
  siblingsMap: Record<string, string[]>;
  live?: ChatLiveSnapshot | null;
}

interface ChatStoreState {
  chats: ChatListItem[];
  projects: ProjectRecord[];
  activeChatId: string | null;
  activeChat: ChatRecord | null;
  messages: MessageRecord[];
  activePath: MessageRecord[];
  siblingsMap: Record<string, string[]>;
  attachmentsById: Record<string, AttachmentRecord>;
  activeProjectId: string | null;
  webSearchEnabled: boolean;
  streaming: StreamingState | null;
  compacting: ChatCompactingState | null;
  freshCompacted: Record<string, string>;
  justReactedIds: Record<string, number>;
  loadingChat: boolean;
  errorBanner: string | null;
  imageGenJobs: Record<string, LiveImageJobState>;
  freshImageKeys: Record<string, number>;

  setChats: (chats: ChatListItem[]) => void;
  setProjects: (projects: ProjectRecord[]) => void;
  setActiveProjectId: (projectId: string | null) => void;
  setWebSearchEnabled: (enabled: boolean) => void;
  setLoadingChat: (loading: boolean) => void;
  setErrorBanner: (msg: string | null) => void;
  beginStreaming: (chatId: string, messageId: string) => void;
  enqueueOptimisticTurn: (
    chatId: string,
    text: string,
  ) => { tempUserId: string; tempAssistantId: string };
  reconcileSentTurn: (
    chatId: string,
    tempUserId: string,
    tempAssistantId: string,
    userMessage?: MessageRecord,
    assistantMessage?: MessageRecord,
  ) => void;
  rollbackOptimisticTurn: (chatId: string, tempUserId: string, tempAssistantId: string) => void;
  loadChatPayload: (payload: ChatFullPayload) => void;
  removeChatsByIds: (ids: string[]) => void;
  clearActiveChat: () => void;
  clearPendingQuestion: () => void;
  clearFreshCompacted: (chatId: string) => void;
  applyChatEvent: (ev: any) => void;
  applyImageGenEvent: (ev: any) => void;
}

export const useChatStore = create<ChatStoreState>((set) => ({
  chats: [],
  projects: [],
  activeChatId: null,
  activeChat: null,
  messages: [],
  activePath: [],
  siblingsMap: {},
  attachmentsById: {},
  activeProjectId: null,
  webSearchEnabled: (() => {
    try {
      return localStorage.getItem('devx.webSearch') !== '0';
    } catch {
      return true;
    }
  })(),
  streaming: null,
  compacting: null,
  freshCompacted: {},
  justReactedIds: {},
  loadingChat: false,
  errorBanner: null,
  imageGenJobs: {},
  freshImageKeys: {},

  setChats: (chats) => set({ chats }),
  setProjects: (projects) => set({ projects }),
  removeChatsByIds: (ids) =>
    set((state) => {
      if (ids.length === 0) return state;
      const drop = new Set(ids);
      const nextChats = state.chats.filter((c) => !drop.has(c.id));
      const clearActive = state.activeChatId !== null && drop.has(state.activeChatId);
      if (!clearActive && nextChats.length === state.chats.length) return state;
      return {
        chats: nextChats,
        ...(clearActive
          ? {
              activeChatId: null,
              activeChat: null,
              messages: [],
              activePath: [],
              siblingsMap: {},
              attachmentsById: {},
              loadingChat: false,
              errorBanner: null,
              streaming: null,
            }
          : {}),
      };
    }),
  setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
  setWebSearchEnabled: (webSearchEnabled) => {
    try {
      localStorage.setItem('devx.webSearch', webSearchEnabled ? '1' : '0');
    } catch {}
    set({ webSearchEnabled });
  },
  setLoadingChat: (loadingChat) => set({ loadingChat }),
  setErrorBanner: (errorBanner) => set({ errorBanner }),

  beginStreaming: (chatId, messageId) =>
    set((state) => {
      if (!chatId || !messageId) return state;
      if (state.streaming && state.streaming.chatId === chatId && state.streaming.messageId === messageId) {
        return state;
      }
      return {
        streaming: {
          chatId,
          messageId,
          content: '',
          reasoning: '',
          steps: [],
          sources: [],
          startedAt: Date.now(),
          pendingQuestion: null,
        },
      };
    }),

  enqueueOptimisticTurn: (chatId, text) => {
    const stamp = Date.now();
    const rand = Math.random().toString(36).slice(2, 8);
    const tempUserId = `__opt_user_${stamp}_${rand}`;
    const tempAssistantId = `__opt_asst_${stamp}_${rand}`;
    set((state) => {
      if (state.activeChatId !== chatId) return state;
      const parentId =
        state.activePath.length > 0 ? state.activePath[state.activePath.length - 1].id : null;
      const tempUser: MessageRecord = {
        id: tempUserId,
        chatId,
        parentId,
        role: 'user',
        content: text,
        attachmentIds: [],
        status: 'complete',
        createdAt: stamp,
        updatedAt: stamp,
      };
      const tempAssistant: MessageRecord = {
        id: tempAssistantId,
        chatId,
        parentId: tempUserId,
        role: 'assistant',
        content: '',
        attachmentIds: [],
        reasoning: null,
        steps: [],
        sources: [],
        usage: null,
        status: 'inflight',
        createdAt: stamp,
        updatedAt: stamp,
      };
      return {
        messages: [...state.messages, tempUser, tempAssistant],
        activePath: [...state.activePath, tempUser, tempAssistant],
        errorBanner: null,
        streaming: {
          chatId,
          messageId: tempAssistantId,
          content: '',
          reasoning: '',
          steps: [],
          sources: [],
          startedAt: stamp,
          pendingQuestion: null,
        },
      };
    });
    return { tempUserId, tempAssistantId };
  },

  reconcileSentTurn: (chatId, tempUserId, tempAssistantId, userMessage, assistantMessage) =>
    set((state) => {
      if (state.activeChatId !== chatId) return state;
      const replaceMsg = (m: MessageRecord): MessageRecord => {
        if (userMessage && m.id === tempUserId) return userMessage;
        if (
          assistantMessage &&
          (m.id === tempAssistantId || m.id === assistantMessage.id)
        ) {
          return {
            ...assistantMessage,
            ...(m.status !== 'inflight' && assistantMessage.status === 'inflight' ? { status: m.status, content: m.content || assistantMessage.content, reasoning: m.reasoning ?? assistantMessage.reasoning, steps: m.steps ?? assistantMessage.steps, sources: m.sources ?? assistantMessage.sources } : {}),
          };
        }
        return m;
      };
      const nextMessages = state.messages.map(replaceMsg);
      const nextPath = state.activePath.map(replaceMsg);
      let nextStream = state.streaming;
      if (
        assistantMessage &&
        state.streaming &&
        state.streaming.chatId === chatId &&
        state.streaming.messageId === tempAssistantId
      ) {
        nextStream = {
          ...state.streaming,
          messageId: assistantMessage.id,
        };
      }
      return {
        messages: nextMessages,
        activePath: nextPath,
        streaming: nextStream,
      };
    }),

  rollbackOptimisticTurn: (chatId, tempUserId, tempAssistantId) =>
    set((state) => {
      if (state.activeChatId !== chatId) return state;
      const drop = new Set([tempUserId, tempAssistantId]);
      return {
        messages: state.messages.filter((m) => !drop.has(m.id)),
        activePath: state.activePath.filter((m) => !drop.has(m.id)),
        streaming:
          state.streaming &&
          state.streaming.chatId === chatId &&
          state.streaming.messageId === tempAssistantId
            ? null
            : state.streaming,
      };
    }),

  loadChatPayload: (payload) =>
    set((state) => {
      const attMap: Record<string, AttachmentRecord> = {};
      for (const att of payload.attachments || []) {
        attMap[att.id] = att;
      }
      const path = payload.activePath || [];
      const lastMsg = path[path.length - 1];
      const live = payload.live;
      let nextStream: StreamingState | null = null;
      if (state.streaming && state.streaming.chatId === payload.chat.id) {
        const local = state.streaming;
        if (live && live.messageId === local.messageId) {
          nextStream = {
            ...local,
            content: local.content.length >= live.content.length ? local.content : live.content,
            reasoning: local.reasoning.length >= live.reasoning.length ? local.reasoning : live.reasoning,
            steps: local.steps.length >= live.steps.length ? local.steps : live.steps,
            sources: (local.sources?.length ?? 0) >= live.sources.length ? local.sources : live.sources,
            startedAt: local.startedAt ?? live.startedAt,
          };
        } else {
          nextStream = local;
        }
      } else if (live && lastMsg && lastMsg.id === live.messageId && lastMsg.status === 'inflight') {
        nextStream = {
          chatId: payload.chat.id,
          messageId: live.messageId,
          content: live.content,
          reasoning: live.reasoning,
          steps: live.steps,
          sources: live.sources,
          startedAt: live.startedAt,
          pendingQuestion: null,
        };
      } else if (lastMsg && lastMsg.role === 'assistant' && lastMsg.status === 'inflight') {
        nextStream = {
          chatId: payload.chat.id,
          messageId: lastMsg.id,
          content: lastMsg.content || '',
          reasoning: lastMsg.reasoning?.text || '',
          steps: lastMsg.steps || [],
          sources: lastMsg.sources || [],
          pendingQuestion: null,
        };
      }
      return {
        activeChatId: payload.chat.id,
        activeChat: payload.chat,
        messages: payload.messages || [],
        activePath: path,
        siblingsMap: payload.siblingsMap || {},
        attachmentsById: attMap,
        justReactedIds: state.activeChatId === payload.chat.id ? state.justReactedIds : {},
        loadingChat: false,
        errorBanner: null,
        streaming: nextStream,
      };
    }),

  clearActiveChat: () =>
    set({
      activeChatId: null,
      activeChat: null,
      messages: [],
      activePath: [],
      siblingsMap: {},
      attachmentsById: {},
      loadingChat: false,
      errorBanner: null,
      streaming: null,
    }),

  clearPendingQuestion: () =>
    set((state) =>
      state.streaming ? { streaming: { ...state.streaming, pendingQuestion: null } } : state,
    ),

  clearFreshCompacted: (chatId) =>
    set((state) => {
      if (!state.freshCompacted[chatId]) return state;
      const next = { ...state.freshCompacted };
      delete next[chatId];
      return { freshCompacted: next };
    }),

  applyChatEvent: (ev) =>
    set((state) => {
      if (!ev) return state;
      if (ev.e === 'chat.compact') {
        const chatId = String(ev.chatId || '');
        if (!chatId) return state;
        switch (ev.kind) {
          case 'start':
            return {
              compacting: {
                chatId,
                afterMessageId: String(ev.afterMessageId || ''),
                text: '',
                startedAt: Number(ev.startedAt) || Date.now(),
                count: Number(ev.count) || 0,
                tokens: Number(ev.tokens) || 0,
              },
            };
          case 'delta':
            if (!state.compacting || state.compacting.chatId !== chatId) return state;
            return {
              compacting: {
                ...state.compacting,
                text: state.compacting.text + String(ev.delta ?? ''),
              },
            };
          case 'cancelled':
            if (state.compacting?.chatId === chatId) {
              return { compacting: null };
            }
            return state;
          case 'error':
            return {
              compacting: state.compacting?.chatId === chatId ? null : state.compacting,
              errorBanner: typeof ev.error === 'string' && ev.error ? ev.error : state.errorBanner,
            };
          case 'done': {
            const upTo = String(ev.upToMessageId || '');
            const nextChat = ev.chat && typeof ev.chat === 'object' ? (ev.chat as ChatRecord) : null;
            return {
              compacting: state.compacting?.chatId === chatId ? null : state.compacting,
              freshCompacted: upTo ? { ...state.freshCompacted, [chatId]: upTo } : state.freshCompacted,
              ...(nextChat && state.activeChat?.id === chatId ? { activeChat: nextChat } : {}),
            };
          }
          default:
            return state;
        }
      }
      if (ev.e !== 'chat.stream') return state;
      const chatId = String(ev.chatId || '');
      const messageId = String(ev.messageId || '');
      if (ev.kind === 'done' && chatId) {
        const chatRec = state.activeChat?.id === chatId ? state.activeChat : state.chats.find((c) => c.id === chatId);
        const chatTitle = chatRec?.title || 'DevX';
        const finalMsg = ev.message as MessageRecord | undefined;
        const replyText = finalMsg?.content || (state.streaming?.chatId === chatId ? state.streaming.content : '');
        if (replyText || state.streaming?.chatId === chatId) {
          const modelRef = chatRec?.model || state.activeChat?.model || null;
          queueMicrotask(() => {
            notifyCompletion({
              mode: 'chat',
              title: chatTitle,
              text: replyText,
              targetId: chatId,
              model: modelRef?.model ?? null,
              provider: modelRef?.provider ?? null,
            });
          });
        }
      }
      if (!chatId || (state.activeChatId && state.activeChatId !== chatId)) {
        return state;
      }

      const adoptedOpt =
        state.streaming &&
        state.streaming.chatId === chatId &&
        state.streaming.messageId.startsWith('__opt_asst_') &&
        messageId &&
        state.streaming.messageId !== messageId;
      const optAsstId = adoptedOpt ? state.streaming!.messageId : null;

      const current: StreamingState =
        state.streaming && state.streaming.chatId === chatId && (state.streaming.messageId === messageId || adoptedOpt)
          ? { ...state.streaming, messageId }
          : {
              chatId,
              messageId,
              content: '',
              reasoning: '',
              steps: [],
              sources: [],
              startedAt: typeof ev.startedAt === 'number' ? ev.startedAt : Date.now(),
              pendingQuestion: null,
            };

      const adoptId = (list: MessageRecord[]) =>
        optAsstId ? list.map((m) => (m.id === optAsstId ? { ...m, id: messageId } : m)) : list;

      switch (ev.kind) {
        case 'start':
          return {
            ...(optAsstId ? { messages: adoptId(state.messages), activePath: adoptId(state.activePath) } : {}),
            streaming: {
              ...current,
              startedAt: typeof ev.startedAt === 'number' ? ev.startedAt : current.startedAt ?? Date.now(),
            },
          };
        case 'reasoning':
          return {
            ...(optAsstId ? { messages: adoptId(state.messages), activePath: adoptId(state.activePath) } : {}),
            streaming: {
              ...current,
              reasoning: current.reasoning + String(ev.delta || ''),
            },
          };
        case 'delta':
          return {
            ...(optAsstId ? { messages: adoptId(state.messages), activePath: adoptId(state.activePath) } : {}),
            streaming: {
              ...current,
              content: current.content + String(ev.delta || ''),
            },
          };
        case 'step': {
          const step = ev.step as ChatStep | undefined;
          if (!step) return state;
          const idx = current.steps.findIndex((s) => s.id === step.id);
          const nextSteps =
            idx >= 0
              ? current.steps.map((s, i) => (i === idx ? step : s))
              : [...current.steps, step];
          return {
            ...(optAsstId ? { messages: adoptId(state.messages), activePath: adoptId(state.activePath) } : {}),
            streaming: {
              ...current,
              steps: nextSteps,
            },
          };
        }
        case 'sources': {
          const nextSources = Array.isArray(ev.sources) ? (ev.sources as ChatSource[]) : [];
          return {
            ...(optAsstId ? { messages: adoptId(state.messages), activePath: adoptId(state.activePath) } : {}),
            streaming: {
              ...current,
              sources: nextSources,
            },
          };
        }
        case 'question':
          return {
            ...(optAsstId ? { messages: adoptId(state.messages), activePath: adoptId(state.activePath) } : {}),
            streaming: {
              ...current,
              pendingQuestion: {
                qid: Number(ev.qid),
                questions: Array.isArray(ev.questions) ? ev.questions : [],
              },
            },
          };
        case 'done':
        case 'stopped':
        case 'error': {
          const finalMsg = ev.message as MessageRecord | undefined;
          const matchId = optAsstId ?? finalMsg?.id;
          const nextPath = finalMsg
            ? state.activePath.map((m) => (m.id === finalMsg.id || (matchId && m.id === matchId) ? finalMsg : m))
            : state.activePath;
          const nextMsgs = finalMsg
            ? state.messages.map((m) => (m.id === finalMsg.id || (matchId && m.id === matchId) ? finalMsg : m))
            : state.messages;
          return {
            streaming: null,
            activePath: nextPath,
            messages: nextMsgs,
            errorBanner: ev.kind === 'error' && ev.error ? String(ev.error) : state.errorBanner,
          };
        }
        case 'reaction': {
          const emoji = typeof ev.reaction === 'string' && ev.reaction ? ev.reaction : null;
          if (!messageId || !emoji) return state;
          const applyReaction = (m: MessageRecord): MessageRecord =>
            m.id === messageId ? { ...m, reaction: emoji } : m;
          return {
            activePath: state.activePath.map(applyReaction),
            messages: state.messages.map(applyReaction),
            justReactedIds: {
              ...state.justReactedIds,
              [messageId]: Date.now(),
            },
          };
        }
        default:
          return state;
      }
    }),

  applyImageGenEvent: (ev) =>
    set((state) => {
      if (!ev || ev.e !== 'image.gen') return state;
      const jobId = String(ev.jobId || '').trim();
      const status = String(ev.status || '').trim() as LiveImageJobState['status'];
      if (!status) return state;
      const now = Date.now();
      const nextJobs = jobId
        ? {
            ...state.imageGenJobs,
            [jobId]: {
              jobId,
              chatId: String(ev.chatId || ''),
              messageId: String(ev.messageId || ''),
              status,
              artifactId: typeof ev.artifactId === 'string' ? ev.artifactId : state.imageGenJobs[jobId]?.artifactId,
              width: typeof ev.width === 'number' ? ev.width : state.imageGenJobs[jobId]?.width,
              height: typeof ev.height === 'number' ? ev.height : state.imageGenJobs[jobId]?.height,
              model: typeof ev.model === 'string' ? ev.model : state.imageGenJobs[jobId]?.model,
              error: typeof ev.error === 'string' ? ev.error : undefined,
              updatedAt: now,
            },
          }
        : state.imageGenJobs;

      if (status === 'done') {
        const nextFresh = { ...state.freshImageKeys };
        for (const [k, at] of Object.entries(nextFresh)) {
          if (now - at > FRESH_IMAGE_TTL_MS) delete nextFresh[k];
        }
        if (typeof ev.artifactId === 'string' && ev.artifactId) {
          nextFresh[`artifact:${ev.artifactId}`] = now;
        }
        if (jobId) {
          nextFresh[`job:${jobId}`] = now;
        }
        return { imageGenJobs: nextJobs, freshImageKeys: nextFresh };
      }
      return { imageGenJobs: nextJobs };
    }),
}));
