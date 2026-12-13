import { create } from 'zustand';
import { trStatic } from '../i18n';
import type { SessionListItem } from '../api/coreClient';

export interface SessionState {
  id: string;
  title: string;
  cwd: string;
  running: boolean;
  plan: boolean;
  yolo: boolean;
  extra: boolean;
  model: string;
  provider?: string;
  effort: {
    supported: boolean;
    levels: string[];
    level: string | null;
    alwaysOn: boolean;
  };
  cost: number;
  costEstimated: boolean;
  ctx: { used: number; limit: number };
  trusted: boolean;
  mcpPending: number;
  queued: number;
  terminal?: boolean;
}

export interface BackgroundTaskItem {
  id: string;
  label: string;
  command: string;
  status: 'running' | 'exited' | 'failed' | 'stopped';
  startedAt?: number;
  endedAt?: number;
  code?: number | null;
}

export interface QueuedMessageItem {
  id: string;
  text: string;
  files: string[];
  images: Array<{ name: string; mime: string; dataUrl: string }>;
}

const BG_NOTE_MARK = '[devx · background tasks]';

export type FeedItem =
  | { k: 'user'; text: string; files?: string[]; images?: number; imageUrls?: string[]; at?: number; optimistic?: boolean }
  | { k: 'thought'; text: string; sec?: string }
  | { k: 'assistant'; text: string }
  | { k: 'tool'; id: string; name: string; args: string; desc?: string; result: string | null }
  | { k: 'plan'; id: string; summary: string; files: string[]; steps: string[]; choice?: 'go' | 'compact' | 'edit' }
  | { k: 'compact'; text: string }
  | { k: 'media'; id: string; name: string; mime: string; size: number; by?: string }
  | { k: 'note'; text: string; kind?: 'bg' }
  | { k: 'system'; text: string }
  | { k: 'error'; text: string; fatal?: boolean };

function normalizeFeedItem(item: FeedItem): FeedItem {
  if ((item.k === 'user' || item.k === 'note') && typeof item.text === 'string' && item.text.startsWith(BG_NOTE_MARK)) {
    return { k: 'note', kind: 'bg', text: item.text.slice(BG_NOTE_MARK.length).trim() };
  }
  return item;
}

export interface PermEvent {
  id: string;
  title: string;
  lines: string[];
  notes: string[];
  danger: boolean;
  offer: { session?: boolean; always?: boolean };
  timeoutMs: number;
  deadline: number | null;
}

export interface AskQuestion {
  id?: string;
  question: string;
  options: string[];
  allowCustom?: boolean;
}

export interface AskEvent {
  id: string;
  questions: AskQuestion[];
}

export interface PlanEvent {
  id: string;
  summary: string;
  files: string[];
  steps: string[];
}

export interface SlashCommand {
  cmd: string;
  desc: string;
  custom?: boolean;
}

export interface ProviderInfo {
  id: string;
  name: string;
  baseUrl: string;
  hasKey: boolean;
  custom: boolean;
  current: boolean;
}

export interface ModelInfo {
  id: string;
  name: string;
  context: number | null;
  viaAnthropic?: boolean;
  effort?: {
    supported: boolean;
    levels: string[];
    alwaysOn: boolean;
  };
}

const MODELS_CACHE_KEY = 'devx.modelsCache.v1';

function readModelsCache(): Record<string, ModelInfo[]> {
  try {
    const raw = localStorage.getItem(MODELS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, ModelInfo[]>;
    }
  } catch {}
  return {};
}

function writeModelsCache(map: Record<string, ModelInfo[]>): void {
  try {
    localStorage.setItem(MODELS_CACHE_KEY, JSON.stringify(map));
  } catch {}
}

interface AgentStoreState {
  sessions: SessionListItem[];
  activeSessionId: string | null;
  sessionState: SessionState | null;
  items: FeedItem[];
  moreCount: number;
  liveText: string;
  liveReasoning: string;
  liveTools: Array<{ id: string; name: string; args: string; desc?: string }>;
  pendingPerm: PermEvent | null;
  pendingAsk: AskEvent | null;
  pendingPlan: PlanEvent | null;
  bgTasks: BackgroundTaskItem[];
  queuedMessages: QueuedMessageItem[];
  commands: SlashCommand[];
  providers: ProviderInfo[];
  models: ModelInfo[];
  modelsByProvider: Record<string, ModelInfo[]>;
  seq: number;
  turnStartedAt: number | null;
  workStartedAt: number | null;
  loadingSession: boolean;
  errorBanner: string | null;

  setSessions: (sessions: SessionListItem[]) => void;
  setLoadingSession: (loading: boolean) => void;
  setErrorBanner: (msg: string | null) => void;
  setCommands: (commands: SlashCommand[]) => void;
  setBgTasks: (bgTasks: BackgroundTaskItem[]) => void;
  setQueuedMessages: (queuedMessages: QueuedMessageItem[]) => void;
  setProviders: (providers: ProviderInfo[]) => void;
  setModels: (models: ModelInfo[]) => void;
  setModelsByProvider: (map: Record<string, ModelInfo[]>) => void;
  setProviderModels: (providerId: string, models: ModelInfo[]) => void;
  appendSystemNotice: (text: string) => void;
  enqueueOptimisticUser: (text: string, files?: string[], images?: number, imageUrls?: string[]) => void;
  rollbackOptimisticUser: () => void;
  loadSnapshot: (sessionId: string, snap: any, seq: number) => void;
  applyEvent: (sessionId: string, n: number, ev: any) => void;
  clearSession: () => void;
}

export const useAgentStore = create<AgentStoreState>((set, get) => ({
  sessions: [],
  activeSessionId: null,
  sessionState: null,
  items: [],
  moreCount: 0,
  liveText: '',
  liveReasoning: '',
  liveTools: [],
  pendingPerm: null,
  pendingAsk: null,
  pendingPlan: null,
  bgTasks: [],
  queuedMessages: [],
  commands: [],
  providers: [],
  models: [],
  modelsByProvider: readModelsCache(),
  seq: 0,
  turnStartedAt: null,
  workStartedAt: null,
  loadingSession: false,
  errorBanner: null,

  setSessions: (sessions) => set({ sessions }),
  setLoadingSession: (loadingSession) => set({ loadingSession }),
  setErrorBanner: (errorBanner) => set({ errorBanner }),
  setCommands: (commands) => set({ commands }),
  setBgTasks: (bgTasks) => set({ bgTasks }),
  setQueuedMessages: (queuedMessages) => set({ queuedMessages }),
  setProviders: (providers) => set({ providers }),
  setModels: (models) => set({ models }),
  setModelsByProvider: (map) => {
    writeModelsCache(map);
    set({ modelsByProvider: map });
  },
  setProviderModels: (providerId, models) =>
    set((state) => {
      const next = { ...state.modelsByProvider, [providerId]: models };
      writeModelsCache(next);
      return { modelsByProvider: next, models };
    }),
  appendSystemNotice: (text) =>
    set((state) => ({
      items: [...state.items, { k: 'note', text }],
    })),

  enqueueOptimisticUser: (text, files = [], images = 0, imageUrls = []) =>
    set((state) => ({
      items: [
        ...state.items,
        { k: 'user', text, files, images, ...(imageUrls.length > 0 ? { imageUrls } : {}), at: Date.now(), optimistic: true },
      ],
      liveText: '',
      liveReasoning: '',
      turnStartedAt: Date.now(),
      workStartedAt: null,
      errorBanner: null,
      sessionState: state.sessionState ? { ...state.sessionState, running: true } : null,
    })),

  rollbackOptimisticUser: () =>
    set((state) => {
      const last = state.items[state.items.length - 1];
      const nextItems =
        last && last.k === 'user' && last.optimistic
          ? state.items.slice(0, -1)
          : state.items;
      return {
        items: nextItems,
        turnStartedAt: null,
        workStartedAt: null,
        sessionState: state.sessionState ? { ...state.sessionState, running: false } : null,
      };
    }),

  clearSession: () =>
    set({
      activeSessionId: null,
      sessionState: null,
      items: [],
      moreCount: 0,
      liveText: '',
      liveReasoning: '',
      liveTools: [],
      pendingPerm: null,
      pendingAsk: null,
      pendingPlan: null,
      bgTasks: [],
  queuedMessages: [],
      commands: [],
      seq: 0,
      turnStartedAt: null,
      workStartedAt: null,
      loadingSession: false,
      errorBanner: null,
    }),

  loadSnapshot: (sessionId, snap, seq) => {
    const baseItems: FeedItem[] = Array.isArray(snap?.items) ? snap.items.map((it: FeedItem) => normalizeFeedItem(it)) : [];
    const live = snap?.live ?? null;
    const liveTools: Array<{ id: string; name: string; args: string; desc?: string }> = Array.isArray(live?.tools)
      ? live.tools
      : [];
    for (const t of liveTools) {
      if (!baseItems.some((it) => it.k === 'tool' && it.id === t.id)) {
        baseItems.push({ k: 'tool', id: t.id, name: t.name, args: t.args ?? '', desc: t.desc, result: null });
      }
    }
    set({
      activeSessionId: sessionId,
      sessionState: snap?.state ?? null,
      items: baseItems,
      moreCount: Math.max(0, Number(snap?.more ?? 0)),
      liveText: typeof live?.text === 'string' ? live.text : '',
      liveReasoning: typeof live?.reasoning === 'string' ? live.reasoning : '',
      liveTools,
      pendingPerm: live?.perm ?? null,
      pendingAsk: live?.ask ?? null,
      pendingPlan: live?.plan ?? null,
      bgTasks: Array.isArray(snap?.tasks) ? snap.tasks : [],
      queuedMessages: Array.isArray(snap?.queue) ? snap.queue : [],
      seq: Number(seq ?? snap?.seq ?? 0),
      turnStartedAt: snap?.state?.running ? Number(live?.startedAt) || Date.now() : null,
      workStartedAt:
        snap?.state?.running &&
        (Boolean(live?.reasoning) || Boolean(live?.text) || liveTools.length > 0)
          ? Number(live?.startedAt) || Date.now()
          : null,
      loadingSession: false,
      errorBanner: null,
    });
  },

  applyEvent: (sessionId, n, ev) => {
    const state = get();
    if (!state.activeSessionId || state.activeSessionId !== sessionId) return;
    if (n > 0 && n <= state.seq && ev?.e !== 'reset') return;

    const kind = String(ev?.e ?? '');
    const items = [...state.items];
    let liveText = state.liveText;
    let liveReasoning = state.liveReasoning;
    let liveTools = [...state.liveTools];
    let sessionState = state.sessionState;
    let pendingPerm = state.pendingPerm;
    let pendingAsk = state.pendingAsk;
    let pendingPlan = state.pendingPlan;
    let bgTasks = state.bgTasks;
    let queuedMessages = state.queuedMessages;
    let activeSessionId = state.activeSessionId;
    let errorBanner = state.errorBanner;
    let nextSeq = n > state.seq ? n : state.seq;
    let turnStartedAt = state.turnStartedAt;
    let workStartedAt = state.workStartedAt;

    const flushTextAndReasoning = (sec?: string) => {
      if (liveReasoning.trim()) {
        items.push({ k: 'thought', text: liveReasoning, ...(sec ? { sec } : {}) });
        liveReasoning = '';
      }
      if (liveText.trim()) {
        items.push({ k: 'assistant', text: liveText });
        liveText = '';
      }
    };

    switch (kind) {
      case 'turn_start':
        liveText = '';
        liveReasoning = '';
        liveTools = [];
        errorBanner = null;
        turnStartedAt = state.turnStartedAt ?? Date.now();
        workStartedAt = null;
        if (sessionState) sessionState = { ...sessionState, running: true };
        break;
      case 'user': {
        const rawText = String(ev.text ?? '');
        if (rawText.startsWith(BG_NOTE_MARK)) {
          items.push({ k: 'note', kind: 'bg', text: rawText.slice(BG_NOTE_MARK.length).trim() });
          break;
        }
        const nextUser: FeedItem = {
          k: 'user',
          text: rawText,
          files: Array.isArray(ev.files) ? ev.files : [],
          images: Number(ev.images ?? 0),
          ...(Array.isArray(ev.imageUrls) && ev.imageUrls.length > 0 ? { imageUrls: ev.imageUrls } : {}),
          at: ev.at,
        };
        const last = items[items.length - 1];
        if (last && last.k === 'user' && last.optimistic) {
          items[items.length - 1] = nextUser;
        } else {
          items.push(nextUser);
        }
        break;
      }
      case 'queued':
        // Shown in the dedicated Queued Messages card above the composer instead of the feed.
        break;
      case 'queue':
        queuedMessages = Array.isArray(ev.items) ? ev.items : [];
        break;
      case 'queued_taken': {
        const rawText = String(ev.text ?? '');
        if (rawText.startsWith(BG_NOTE_MARK)) {
          items.push({ k: 'note', kind: 'bg', text: rawText.slice(BG_NOTE_MARK.length).trim() });
        } else {
          items.push({ k: 'user', text: rawText });
        }
        break;
      }
      case 'reasoning':
        if (workStartedAt === null) workStartedAt = Date.now();
        liveReasoning += String(ev.d ?? '');
        break;
      case 'text':
        if (workStartedAt === null) workStartedAt = Date.now();
        liveText += String(ev.d ?? '');
        break;
      case 'tool_start': {
        if (workStartedAt === null) workStartedAt = Date.now();
        flushTextAndReasoning();
        const toolEntry = {
          id: String(ev.id ?? ''),
          name: String(ev.name ?? 'tool'),
          args: String(ev.args ?? ''),
          desc: typeof ev.desc === 'string' ? ev.desc : undefined,
        };
        liveTools.push(toolEntry);
        items.push({ k: 'tool', ...toolEntry, result: null });
        break;
      }
      case 'tool_end': {
        const id = String(ev.id ?? '');
        liveTools = liveTools.filter((t) => t.id !== id);
        const idx = items.findIndex((it) => it.k === 'tool' && it.id === id);
        if (idx >= 0) {
          const prev = items[idx] as Extract<FeedItem, { k: 'tool' }>;
          items[idx] = { ...prev, result: String(ev.result ?? '') };
        } else {
          items.push({
            k: 'tool',
            id,
            name: String(ev.name ?? 'tool'),
            args: '',
            result: String(ev.result ?? ''),
          });
        }
        break;
      }
      case 'media':
        items.push({
          k: 'media',
          id: String(ev.id ?? ''),
          name: String(ev.name ?? 'file'),
          mime: String(ev.mime ?? 'application/octet-stream'),
          size: Number(ev.size ?? 0),
          by: ev.by,
        });
        break;
      case 'state':
        sessionState = ev as SessionState;
        if (ev.id && ev.id !== activeSessionId) activeSessionId = String(ev.id);
        break;
      case 'title':
        if (sessionState) sessionState = { ...sessionState, title: String(ev.title ?? sessionState.title) };
        break;
      case 'perm':
        pendingPerm = ev as PermEvent;
        break;
      case 'perm_done':
        if (!pendingPerm || pendingPerm.id === ev.id) pendingPerm = null;
        break;
      case 'ask':
        pendingAsk = ev as AskEvent;
        break;
      case 'ask_done':
        if (!pendingAsk || pendingAsk.id === ev.id) pendingAsk = null;
        break;
      case 'plan':
        pendingPlan = ev as PlanEvent;
        break;
      case 'plan_done': {
        if (pendingPlan && (!ev.id || pendingPlan.id === ev.id)) {
          const choice =
            ev.choice === 'go' || ev.choice === 'compact' || ev.choice === 'edit'
              ? ev.choice
              : undefined;
          items.push({
            k: 'plan',
            id: pendingPlan.id,
            summary: pendingPlan.summary,
            files: pendingPlan.files ?? [],
            steps: pendingPlan.steps ?? [],
            choice,
          });
          pendingPlan = null;
        }
        break;
      }
      case 'compact':
        flushTextAndReasoning();
        items.push({ k: 'compact', text: String(ev.summary ?? ev.text ?? trStatic('Контекст сжат')) });
        break;
      case 'undone':
        items.push({ k: 'system', text: trStatic('Выполнен откат последнего шага (/undo).') });
        break;
      case 'replace':
        items.length = 0;
        if (Array.isArray(ev.items)) items.push(...ev.items.map((it: FeedItem) => normalizeFeedItem(it)));
        liveText = '';
        liveReasoning = '';
        liveTools = [];
        pendingPerm = null;
        pendingAsk = null;
        pendingPlan = null;
        turnStartedAt = null;
        break;
      case 'reset':
        items.length = 0;
        liveText = '';
        liveReasoning = '';
        liveTools = [];
        pendingPerm = null;
        pendingAsk = null;
        pendingPlan = null;
        bgTasks = [];
        queuedMessages = [];
        nextSeq = 0;
        turnStartedAt = null;
        workStartedAt = null;
        if (ev.id) activeSessionId = String(ev.id);
        break;
      case 'tasks':
        bgTasks = Array.isArray(ev.tasks) ? ev.tasks : [];
        break;
      case 'note': {
        const rawText = String(ev.text ?? '');
        const isBg = ev.kind === 'bg' || rawText.startsWith(BG_NOTE_MARK);
        const text = rawText.startsWith(BG_NOTE_MARK)
          ? rawText.slice(BG_NOTE_MARK.length).trim()
          : rawText;
        items.push({ k: 'note', ...(isBg ? { kind: 'bg' as const } : {}), text });
        break;
      }
      case 'system':
        items.push({ k: 'system', text: String(ev.text ?? '') });
        break;
      case 'error':
        items.push({ k: 'error', text: String(ev.text ?? trStatic('Ошибка')), fatal: !!ev.fatal });
        break;
      case 'turn_end': {
        const refStart = workStartedAt ?? turnStartedAt;
        const elapsedSec =
          refStart !== null
            ? String(Math.max(1, Math.round((Date.now() - refStart) / 1000)))
            : undefined;
        flushTextAndReasoning(elapsedSec);
        liveTools = [];
        turnStartedAt = null;
        workStartedAt = null;
        if (sessionState) sessionState = { ...sessionState, running: false };
        break;
      }
      case 'gone':
        if (sessionState) sessionState = { ...sessionState, running: false };
        turnStartedAt = null;
        workStartedAt = null;
        errorBanner = trStatic('Сессия была закрыта на сервере.');
        break;
      default:
        break;
    }

    set({
      activeSessionId,
      sessionState,
      items,
      liveText,
      liveReasoning,
      liveTools,
      pendingPerm,
      pendingAsk,
      pendingPlan,
      bgTasks,
      queuedMessages,
      seq: nextSeq,
      turnStartedAt,
      workStartedAt,
      errorBanner,
    });
  },
}));
