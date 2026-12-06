import { create } from 'zustand';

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
  defaultModel: ModelRef | null;
  pinned: boolean;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ChatListItem {
  id: string;
  title: string;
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

export interface ChatRecord {
  id: string;
  title: string;
  titleFinal: boolean;
  spaceKind: 'project' | null;
  spaceId: string | null;
  spaceName: string | null;
  model: ModelRef | null;
  selectedChildren: Record<string, string>;
  pinned: boolean;
  archived: boolean;
  locked: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ChatStep {
  id: string;
  name: string;
  label: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
}

export interface ChatSource {
  title: string;
  url: string;
  snippet?: string;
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

export interface StreamingState {
  chatId: string;
  messageId: string;
  content: string;
  reasoning: string;
  steps: ChatStep[];
  pendingQuestion: PendingChatQuestion | null;
}

export interface ChatFullPayload {
  chat: ChatRecord;
  messages: MessageRecord[];
  attachments: AttachmentRecord[];
  activePath: MessageRecord[];
  siblingsMap: Record<string, string[]>;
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
  loadingChat: boolean;
  errorBanner: string | null;

  setChats: (chats: ChatListItem[]) => void;
  setProjects: (projects: ProjectRecord[]) => void;
  setActiveProjectId: (projectId: string | null) => void;
  setWebSearchEnabled: (enabled: boolean) => void;
  setLoadingChat: (loading: boolean) => void;
  setErrorBanner: (msg: string | null) => void;
  loadChatPayload: (payload: ChatFullPayload) => void;
  clearActiveChat: () => void;
  clearPendingQuestion: () => void;
  applyChatEvent: (ev: any) => void;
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
  loadingChat: false,
  errorBanner: null,

  setChats: (chats) => set({ chats }),
  setProjects: (projects) => set({ projects }),
  setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
  setWebSearchEnabled: (webSearchEnabled) => {
    try {
      localStorage.setItem('devx.webSearch', webSearchEnabled ? '1' : '0');
    } catch {}
    set({ webSearchEnabled });
  },
  setLoadingChat: (loadingChat) => set({ loadingChat }),
  setErrorBanner: (errorBanner) => set({ errorBanner }),

  loadChatPayload: (payload) =>
    set((state) => {
      const attMap: Record<string, AttachmentRecord> = {};
      for (const att of payload.attachments || []) {
        attMap[att.id] = att;
      }
      const sameStream =
        state.streaming && state.streaming.chatId === payload.chat.id ? state.streaming : null;
      return {
        activeChatId: payload.chat.id,
        activeChat: payload.chat,
        messages: payload.messages || [],
        activePath: payload.activePath || [],
        siblingsMap: payload.siblingsMap || {},
        attachmentsById: attMap,
        loadingChat: false,
        errorBanner: null,
        streaming: sameStream,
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

  applyChatEvent: (ev) =>
    set((state) => {
      if (!ev || ev.e !== 'chat.stream') return state;
      const chatId = String(ev.chatId || '');
      const messageId = String(ev.messageId || '');
      if (!chatId || (state.activeChatId && state.activeChatId !== chatId)) {
        return state;
      }

      const current: StreamingState =
        state.streaming && state.streaming.chatId === chatId && state.streaming.messageId === messageId
          ? state.streaming
          : {
              chatId,
              messageId,
              content: '',
              reasoning: '',
              steps: [],
              pendingQuestion: null,
            };

      switch (ev.kind) {
        case 'reasoning':
          return {
            streaming: {
              ...current,
              reasoning: current.reasoning + String(ev.delta || ''),
            },
          };
        case 'delta':
          return {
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
            streaming: {
              ...current,
              steps: nextSteps,
            },
          };
        }
        case 'question':
          return {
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
          const nextPath = finalMsg
            ? state.activePath.map((m) => (m.id === finalMsg.id ? finalMsg : m))
            : state.activePath;
          const nextMsgs = finalMsg
            ? state.messages.map((m) => (m.id === finalMsg.id ? finalMsg : m))
            : state.messages;
          return {
            streaming: null,
            activePath: nextPath,
            messages: nextMsgs,
            errorBanner: ev.kind === 'error' && ev.error ? String(ev.error) : state.errorBanner,
          };
        }
        default:
          return state;
      }
    }),
}));
