import { create } from 'zustand';
import { trStatic } from '../i18n';
import type { SessionListItem } from '../api/coreClient';
import { notifyCompletion } from '../utils/notify';

export interface OrchestraState {
  enabled: boolean;
  workerProvider: string | null;
  workerModel: string | null;
  workerEffort: string | null;
  workerEffortCaps?: { supported: boolean; levels: string[]; alwaysOn: boolean } | null;
  maxConcurrent: number;
  isolation: 'shared' | 'worktree';
  autoApproveWorkers: boolean;
}

export interface SubagentCounts {
  total: number;
  running: number;
  queued: number;
  completed: number;
  failed: number;
}

export interface SubagentStepPreview {
  kind: 'tool_start' | 'tool_end' | 'thought' | 'assistant' | 'error';
  text: string;
  toolName?: string;
  ts: number;
}

export interface SubagentItem {
  id: string;
  role: string;
  mode: 'read_only' | 'full';
  modelSource: 'worker' | 'inherit';
  provider?: string;
  model: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'stopped';
  isolation: 'shared' | 'worktree';
  currentAction: string;
  liveSnippet: string;
  promptPreview?: string;
  liveReasoning?: string;
  recentSteps?: SubagentStepPreview[];
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  toolsCount: number;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  filesTouched: string[];
  summary?: string;
  error?: string;
}

export interface SubagentLogEntry {
  at: number;
  kind: 'user' | 'thought' | 'assistant' | 'tool_start' | 'tool_end' | 'system' | 'error';
  text: string;
  toolName?: string;
  args?: string;
  result?: string;
}

export interface BtwToolCall {
  id: string;
  name: string;
  label: string;
  result?: string;
  done: boolean;
}

export interface BtwMessage {
  id: string;
  turnId: string;
  role: 'user' | 'assistant';
  text: string;
  reasoning?: string;
  reasoningSec?: number;
  tools?: BtwToolCall[];
  error?: string;
  stopped?: boolean;
  streaming?: boolean;
}

export interface BtwState {
  open: boolean;
  running: boolean;
  messages: BtwMessage[];
  startedAt: number | null;
}

const EMPTY_BTW_STATE: BtwState = {
  open: false,
  running: false,
  messages: [],
  startedAt: null,
};

export interface SubagentDetail extends SubagentItem {
  prompt: string;
  worktreePath?: string;
  logs: SubagentLogEntry[];
}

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
  orchestra?: OrchestraState;
  subagentCounts?: SubagentCounts;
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
const SUBAGENT_NOTE_MARK = '[devx · subagents]';
const ACTIVE_PLAN_NOTE_MARK = '[devx · active plan]';

export interface CompactOriginal {
  id?: string;
  role: string;
  content: string;
}

export interface CompactingState {
  text: string;
  startedAt: number;
  count: number;
  tokens: number;
}

export interface CouncilMemberMeta {
  id: string;
  label: string;
  role: string;
  provider: string;
  model: string;
}

export interface CouncilMemberRun {
  memberId: string;
  status: 'pending' | 'thinking' | 'responding' | 'done' | 'error';
  role: string;
  provider: string;
  model: string;
  reasoning: string;
  content: string;
  startedAt?: number;
  endedAt?: number;
  tokensIn?: number;
  tokensOut?: number;
  cost?: number;
  error?: string;
}

export interface CouncilFeedData {
  id: string;
  topic: string;
  goal: string;
  draft: string;
  totalRounds: number;
  chairman: 'first' | 'lead';
  status: 'running' | 'completed' | 'error' | 'aborted';
  currentPhase: 'round' | 'synthesis' | 'done';
  currentRound: number;
  announcement: string;
  members: CouncilMemberMeta[];
  rounds: Record<number, Record<string, CouncilMemberRun>>;
  synthesis?: CouncilMemberRun;
  finalAnswer?: string;
  totalTokens?: number;
  totalCost?: number;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  error?: string;
}

export type FeedItem =
  | { k: 'user'; text: string; files?: string[]; images?: number; imageUrls?: string[]; at?: number; optimistic?: boolean; archived?: boolean }
  | { k: 'thought'; text: string; sec?: string; archived?: boolean }
  | { k: 'assistant'; text: string; durationSec?: number; archived?: boolean }
  | { k: 'tool'; id: string; name: string; args: string; desc?: string; result: string | null; durationSec?: number; images?: Array<{ path: string; dataUrl: string }>; archived?: boolean }
  | { k: 'council'; id: string; data: CouncilFeedData; archived?: boolean }
  | { k: 'plan'; id: string; summary: string; files: string[]; steps: string[]; choice?: 'go' | 'compact' | 'edit'; archived?: boolean }
  | { k: 'compact'; text: string; before?: number; after?: number; count?: number; seconds?: number; originals?: CompactOriginal[]; fresh?: boolean }
  | { k: 'media'; id: string; name: string; mime: string; size: number; by?: string; archived?: boolean }
  | { k: 'note'; text: string; kind?: 'bg' | 'subagent' | 'call'; archived?: boolean }
  | { k: 'system'; text: string; archived?: boolean }
  | { k: 'error'; text: string; fatal?: boolean; count?: number; archived?: boolean };

const MAX_ITEMS_WITH_DATA_URLS = 16;

function pruneOldFeedImages(items: FeedItem[], maxKeep = MAX_ITEMS_WITH_DATA_URLS): FeedItem[] {
  let kept = 0;
  let changed = false;
  const next = items.slice();
  for (let i = next.length - 1; i >= 0; i -= 1) {
    const it = next[i];
    if (it.k === 'tool' && Array.isArray(it.images) && it.images.length > 0) {
      if (kept < maxKeep) {
        kept += 1;
      } else {
        next[i] = { ...it, images: undefined };
        changed = true;
      }
    } else if (it.k === 'user' && Array.isArray(it.imageUrls) && it.imageUrls.length > 0) {
      if (kept < maxKeep) {
        kept += 1;
      } else {
        next[i] = { ...it, imageUrls: undefined };
        changed = true;
      }
    }
  }
  return changed ? next : items;
}

function normalizeFeedItem(item: FeedItem): FeedItem {
  if ((item.k === 'user' || item.k === 'note') && typeof item.text === 'string') {
    if (item.text.startsWith(BG_NOTE_MARK)) {
      return { k: 'note', kind: 'bg', text: item.text.slice(BG_NOTE_MARK.length).trim() };
    }
    if (item.text.startsWith(SUBAGENT_NOTE_MARK)) {
      return { k: 'note', kind: 'subagent', text: item.text.slice(SUBAGENT_NOTE_MARK.length).trim() };
    }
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
  multi?: boolean;
}

export interface AskEvent {
  id: string;
  questions: AskQuestion[];
}

export interface PlanEvent {
  id: string;
  title?: string;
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
  subscription?: boolean;
  installed?: boolean;
  protocol?: string;
  loginHint?: string;
  installHint?: string;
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
  subagents: SubagentItem[];
  inspectedSubagentId: string | null;
  subagentDetails: Record<string, SubagentDetail>;
  btw: BtwState;
  queuedMessages: QueuedMessageItem[];
  commands: SlashCommand[];
  providers: ProviderInfo[];
  models: ModelInfo[];
  modelsByProvider: Record<string, ModelInfo[]>;
  seq: number;
  turnStartedAt: number | null;
  workStartedAt: number | null;
  compacting: CompactingState | null;
  loadingSession: boolean;
  errorBanner: string | null;

  setSessions: (sessions: SessionListItem[]) => void;
  setLoadingSession: (loading: boolean) => void;
  setErrorBanner: (msg: string | null) => void;
  dismissErrorItem: (idx: number) => void;
  setCommands: (commands: SlashCommand[]) => void;
  setBgTasks: (bgTasks: BackgroundTaskItem[]) => void;
  setSubagents: (subagents: SubagentItem[]) => void;
  setInspectedSubagentId: (id: string | null) => void;
  setSubagentDetail: (detail: SubagentDetail) => void;
  setBtwOpen: (open: boolean) => void;
  resetBtwLocal: () => void;
  setQueuedMessages: (queuedMessages: QueuedMessageItem[]) => void;
  setProviders: (providers: ProviderInfo[]) => void;
  setModels: (models: ModelInfo[]) => void;
  setModelsByProvider: (map: Record<string, ModelInfo[]>) => void;
  setProviderModels: (providerId: string, models: ModelInfo[]) => void;
  setSessionOrchestra: (patch: Partial<OrchestraState>) => void;
  appendSystemNotice: (text: string) => void;
  enqueueOptimisticUser: (text: string, files?: string[], images?: number, imageUrls?: string[]) => void;
  rollbackOptimisticUser: () => void;
  loadSnapshot: (sessionId: string, snap: any, seq: number) => void;
  applyEvent: (sessionId: string, n: number, ev: any) => void;
  markCompactSeen: () => void;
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
  subagents: [],
  inspectedSubagentId: null,
  subagentDetails: {},
  btw: EMPTY_BTW_STATE,
  queuedMessages: [],
  commands: [],
  providers: [],
  models: [],
  modelsByProvider: readModelsCache(),
  seq: 0,
  turnStartedAt: null,
  workStartedAt: null,
  compacting: null,
  loadingSession: false,
  errorBanner: null,

  setSessions: (sessions) => set({ sessions }),
  setLoadingSession: (loadingSession) => set({ loadingSession }),
  setErrorBanner: (errorBanner) => set({ errorBanner }),
  dismissErrorItem: (idx) =>
    set((state) => {
      if (idx < 0 || idx >= state.items.length || state.items[idx]?.k !== 'error') return state;
      const items = state.items.filter((_, i) => i !== idx);
      return { items };
    }),
  setCommands: (commands) => set({ commands }),
  setBgTasks: (bgTasks) => set({ bgTasks }),
  setSubagents: (subagents) => set({ subagents }),
  setInspectedSubagentId: (inspectedSubagentId) => set({ inspectedSubagentId }),
  setSubagentDetail: (detail) =>
    set((state) => ({
      subagentDetails: { ...state.subagentDetails, [detail.id]: detail },
    })),
  setBtwOpen: (open) =>
    set((state) => ({
      btw: { ...state.btw, open },
    })),
  resetBtwLocal: () =>
    set((state) => ({
      btw: { ...EMPTY_BTW_STATE, open: state.btw.open },
    })),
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
  setSessionOrchestra: (patch) =>
    set((state) => {
      if (!state.sessionState) return state;
      const cur: OrchestraState = state.sessionState.orchestra ?? {
        enabled: false,
        workerProvider: null,
        workerModel: null,
        workerEffort: null,
        maxConcurrent: 6,
        isolation: 'shared',
        autoApproveWorkers: false,
      };
      return {
        sessionState: {
          ...state.sessionState,
          orchestra: { ...cur, ...patch },
        },
      };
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

  markCompactSeen: () =>
    set((state) => ({
      items: state.items.map((it) => (it.k === 'compact' && it.fresh ? { ...it, fresh: false } : it)),
    })),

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
      subagents: [],
      inspectedSubagentId: null,
      subagentDetails: {},
      btw: EMPTY_BTW_STATE,
  queuedMessages: [],
      commands: [],
      seq: 0,
      turnStartedAt: null,
      workStartedAt: null,
      compacting: null,
      loadingSession: false,
      errorBanner: null,
    }),

  loadSnapshot: (sessionId, snap, seq) => {
    const rawItems: FeedItem[] = Array.isArray(snap?.items) ? snap.items.map((it: FeedItem) => normalizeFeedItem(it)) : [];
    const baseItems: FeedItem[] = [];
    for (const it of rawItems) {
      if (it.k === 'error') {
        const last = baseItems[baseItems.length - 1];
        if (last && last.k === 'error' && last.text === it.text && Boolean(last.archived) === Boolean(it.archived)) {
          baseItems[baseItems.length - 1] = { ...last, count: (last.count ?? 1) + (it.count ?? 1) };
          continue;
        }
      }
      baseItems.push(it);
    }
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
      items: pruneOldFeedImages(baseItems),
      moreCount: Math.max(0, Number(snap?.more ?? 0)),
      liveText: typeof live?.text === 'string' ? live.text : '',
      liveReasoning: typeof live?.reasoning === 'string' ? live.reasoning : '',
      liveTools,
      pendingPerm: live?.perm ?? null,
      pendingAsk: live?.ask ?? null,
      pendingPlan: live?.plan ?? null,
      bgTasks: Array.isArray(snap?.tasks) ? snap.tasks : [],
      subagents: Array.isArray(snap?.subagents) ? snap.subagents : [],
      inspectedSubagentId: null,
      subagentDetails: {},
      btw: EMPTY_BTW_STATE,
      queuedMessages: Array.isArray(snap?.queue) ? snap.queue : [],
      seq: Number(seq ?? snap?.seq ?? 0),
      turnStartedAt: snap?.state?.running ? Number(live?.startedAt) || Date.now() : null,
      workStartedAt:
        snap?.state?.running &&
        (Boolean(live?.reasoning) || Boolean(live?.text) || liveTools.length > 0)
          ? Number(live?.startedAt) || Date.now()
          : null,
      compacting: snap?.liveCompact
        ? {
            text: String(snap.liveCompact.text ?? ''),
            startedAt: Number(snap.liveCompact.startedAt) || Date.now(),
            count: Number(snap.liveCompact.count) || 0,
            tokens: Number(snap.liveCompact.tokens) || 0,
          }
        : null,
      loadingSession: false,
      errorBanner: null,
    });
  },

  applyEvent: (sessionId, n, ev) => {
    const state = get();
    const matchesResetPrev =
      ev?.e === 'reset' &&
      typeof ev?.prevId === 'string' &&
      ev.prevId.length > 0 &&
      state.activeSessionId === ev.prevId;
    if (!state.activeSessionId || (state.activeSessionId !== sessionId && !matchesResetPrev)) return;
    if (n > 0 && n <= state.seq && ev?.e !== 'reset') return;

    const kind = String(ev?.e ?? '');
    let nextSeq = n > state.seq ? n : state.seq;

    // Zero-clone fast path for high-frequency streaming deltas so `items` and `liveTools`
    // preserve referential identity and past turns/memos never re-run per token.
    if (kind === 'text') {
      const d = String(ev.d ?? '');
      if (!d && nextSeq === state.seq) return;
      set({
        liveText: state.liveText + d,
        seq: nextSeq,
        ...(state.workStartedAt === null ? { workStartedAt: Date.now() } : {}),
      });
      return;
    }
    if (kind === 'reasoning') {
      const d = String(ev.d ?? '');
      if (!d && nextSeq === state.seq) return;
      set({
        liveReasoning: state.liveReasoning + d,
        seq: nextSeq,
        ...(state.workStartedAt === null ? { workStartedAt: Date.now() } : {}),
      });
      return;
    }
    if (kind === 'compact_delta') {
      if (!state.compacting) return;
      set({
        compacting: { ...state.compacting, text: state.compacting.text + String(ev.delta ?? '') },
        seq: nextSeq,
      });
      return;
    }

    const items = [...state.items];
    let liveText = state.liveText;
    let liveReasoning = state.liveReasoning;
    let liveTools = [...state.liveTools];
    let sessionState = state.sessionState;
    let pendingPerm = state.pendingPerm;
    let pendingAsk = state.pendingAsk;
    let pendingPlan = state.pendingPlan;
    let bgTasks = state.bgTasks;
    let subagents = state.subagents;
    let inspectedSubagentId = state.inspectedSubagentId;
    let subagentDetails = state.subagentDetails;
    let btw = state.btw;
    let queuedMessages = state.queuedMessages;
    let activeSessionId = state.activeSessionId;
    let errorBanner = state.errorBanner;
    let turnStartedAt = state.turnStartedAt;
    let workStartedAt = state.workStartedAt;
    let compacting = state.compacting;
    let moreCount = state.moreCount;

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
        for (let i = items.length - 1; i >= 0; i -= 1) {
          const cur = items[i];
          if (cur?.k === 'error' && !cur.archived) {
            items.splice(i, 1);
          }
        }
        turnStartedAt = state.turnStartedAt ?? Date.now();
        workStartedAt = null;
        if (sessionState) sessionState = { ...sessionState, running: true };
        break;
      case 'user': {
        const rawText = String(ev.text ?? '');
        if (rawText.startsWith(ACTIVE_PLAN_NOTE_MARK)) break;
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
        if (Array.isArray(ev.imageUrls) && ev.imageUrls.length > 0) {
          const pruned = pruneOldFeedImages(items);
          if (pruned !== items) {
            items.length = 0;
            items.push(...pruned);
          }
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
        if (rawText.startsWith(ACTIVE_PLAN_NOTE_MARK)) break;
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
        const images = Array.isArray(ev.images) && ev.images.length > 0 ? ev.images : undefined;
        liveTools = liveTools.filter((t) => t.id !== id);
        const idx = items.findIndex((it) => it.k === 'tool' && it.id === id);
        if (idx >= 0) {
          const prev = items[idx] as Extract<FeedItem, { k: 'tool' }>;
          items[idx] = { ...prev, result: String(ev.result ?? ''), ...(images ? { images } : {}) };
        } else {
          items.push({
            k: 'tool',
            id,
            name: String(ev.name ?? 'tool'),
            args: typeof ev.args === 'string' ? ev.args : '',
            ...(typeof ev.desc === 'string' ? { desc: ev.desc } : {}),
            result: String(ev.result ?? ''),
            ...(images ? { images } : {}),
          });
        }
        if (images) {
          const pruned = pruneOldFeedImages(items);
          if (pruned !== items) {
            items.length = 0;
            items.push(...pruned);
          }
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
      case 'compact_start':
        compacting = {
          text: '',
          startedAt: Number(ev.startedAt) || Date.now(),
          count: Number(ev.count) || 0,
          tokens: Number(ev.tokens) || 0,
        };
        break;
      case 'compact_delta':
        if (compacting) {
          compacting = { ...compacting, text: compacting.text + String(ev.delta ?? '') };
        }
        break;
      case 'compact_cancelled':
        compacting = null;
        break;
      case 'compact':
        flushTextAndReasoning();
        compacting = null;
        for (let idx = 0; idx < items.length; idx++) {
          const cur = items[idx];
          if (cur.k !== 'compact' && !cur.archived) {
            items[idx] = { ...cur, archived: true };
          }
        }
        items.push({
          k: 'compact',
          text: String(ev.summary ?? ev.text ?? trStatic('Контекст сжат')),
          before: typeof ev.before === 'number' ? ev.before : undefined,
          after: typeof ev.after === 'number' ? ev.after : undefined,
          count: typeof ev.count === 'number' ? ev.count : undefined,
          seconds: typeof ev.seconds === 'number' ? ev.seconds : undefined,
          originals: Array.isArray(ev.originals) ? ev.originals : undefined,
          fresh: true,
        });
        break;
      case 'undone':
        items.push({ k: 'system', text: trStatic('Выполнен откат последнего шага (/undo).') });
        break;
      case 'reload':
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
        workStartedAt = null;
        compacting = null;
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
        subagents = [];
        inspectedSubagentId = null;
        subagentDetails = {};
        btw = EMPTY_BTW_STATE;
        queuedMessages = [];
        compacting = null;
        moreCount = 0;
        nextSeq = 0;
        turnStartedAt = null;
        workStartedAt = null;
        if (ev.id) activeSessionId = String(ev.id);
        break;
      case 'tasks':
        bgTasks = Array.isArray(ev.tasks) ? ev.tasks : [];
        break;
      case 'subagent_spawned':
      case 'subagent_update':
      case 'subagent_done': {
        const item = ev.subagent as SubagentItem | undefined;
        if (item && item.id) {
          const idx = subagents.findIndex((s) => s.id === item.id);
          if (idx >= 0) {
            subagents = [...subagents];
            subagents[idx] = item;
          } else {
            subagents = [...subagents, item];
          }
          if (subagentDetails[item.id]) {
            subagentDetails = {
              ...subagentDetails,
              [item.id]: { ...subagentDetails[item.id], ...item },
            };
          }
        }
        break;
      }
      case 'subagent_cleared':
        subagents = [];
        inspectedSubagentId = null;
        subagentDetails = {};
        break;
      case 'council_start': {
        const cid = String(ev.id ?? `council-${Date.now()}`);
        const data: CouncilFeedData = {
          id: cid,
          topic: String(ev.topic ?? ''),
          goal: String(ev.goal ?? ''),
          draft: String(ev.draft ?? ''),
          totalRounds: Number(ev.totalRounds) || 2,
          chairman: ev.chairman === 'lead' ? 'lead' : 'first',
          status: 'running',
          currentPhase: 'round',
          currentRound: 1,
          announcement: trStatic('Собираем участников Консилиума…'),
          members: Array.isArray(ev.members) ? ev.members : [],
          rounds: {},
          startedAt: typeof ev.startedAt === 'number' ? ev.startedAt : Date.now(),
        };
        const existingIdx = items.findIndex((it) => it.k === 'council' && it.id === cid);
        if (existingIdx >= 0) {
          items[existingIdx] = { k: 'council', id: cid, data };
        } else {
          items.push({ k: 'council', id: cid, data });
        }
        break;
      }
      case 'council_phase': {
        const cid = String(ev.id ?? '');
        const idx = items.findIndex((it) => it.k === 'council' && it.id === cid);
        if (idx >= 0) {
          const cur = (items[idx] as Extract<FeedItem, { k: 'council' }>).data;
          items[idx] = {
            k: 'council',
            id: cid,
            data: {
              ...cur,
              currentPhase: ev.phase === 'synthesis' ? 'synthesis' : 'round',
              currentRound: Number(ev.round) || cur.currentRound,
              announcement: String(ev.announcement ?? cur.announcement),
            },
          };
        }
        break;
      }
      case 'council_member_update': {
        const cid = String(ev.id ?? '');
        const idx = items.findIndex((it) => it.k === 'council' && it.id === cid);
        if (idx >= 0) {
          const cur = (items[idx] as Extract<FeedItem, { k: 'council' }>).data;
          const memberId = String(ev.memberId ?? '');
          const round = Number(ev.round) || cur.currentRound || 1;
          const run: CouncilMemberRun = {
            memberId,
            status: (ev.status as CouncilMemberRun['status']) || 'thinking',
            role: String(ev.role ?? ''),
            provider: String(ev.provider ?? ''),
            model: String(ev.model ?? ''),
            reasoning: String(ev.reasoning ?? ''),
            content: String(ev.content ?? ''),
            startedAt: typeof ev.startedAt === 'number' ? ev.startedAt : undefined,
            endedAt: typeof ev.endedAt === 'number' ? ev.endedAt : undefined,
            tokensIn: typeof ev.tokensIn === 'number' ? ev.tokensIn : undefined,
            tokensOut: typeof ev.tokensOut === 'number' ? ev.tokensOut : undefined,
            cost: typeof ev.cost === 'number' ? ev.cost : undefined,
            error: typeof ev.error === 'string' ? ev.error : undefined,
          };
          if (memberId === '__synthesis__') {
            items[idx] = {
              k: 'council',
              id: cid,
              data: { ...cur, synthesis: run },
            };
          } else {
            const roundMap = { ...(cur.rounds[round] ?? {}), [memberId]: run };
            items[idx] = {
              k: 'council',
              id: cid,
              data: { ...cur, rounds: { ...cur.rounds, [round]: roundMap } },
            };
          }
        }
        break;
      }
      case 'council_done': {
        const cid = String(ev.id ?? '');
        const idx = items.findIndex((it) => it.k === 'council' && it.id === cid);
        if (idx >= 0) {
          const cur = (items[idx] as Extract<FeedItem, { k: 'council' }>).data;
          const status =
            ev.status === 'error' ? 'error' : ev.status === 'aborted' ? 'aborted' : 'completed';
          const announcement =
            status === 'completed'
              ? trStatic('Консилиум завершил обсуждение')
              : status === 'aborted'
                ? trStatic('Обсуждение прервано')
                : (ev.error ? `${trStatic('Ошибка')}: ${String(ev.error)}` : trStatic('Ошибка обсуждения'));
          items[idx] = {
            k: 'council',
            id: cid,
            data: {
              ...cur,
              status,
              currentPhase: 'done',
              announcement,
              finalAnswer: typeof ev.finalAnswer === 'string' ? ev.finalAnswer : cur.finalAnswer,
              totalTokens: typeof ev.totalTokens === 'number' ? ev.totalTokens : cur.totalTokens,
              totalCost: typeof ev.totalCost === 'number' ? ev.totalCost : cur.totalCost,
              durationMs: typeof ev.durationMs === 'number' ? ev.durationMs : undefined,
              endedAt: typeof ev.endedAt === 'number' ? ev.endedAt : Date.now(),
              error: typeof ev.error === 'string' ? ev.error : undefined,
            },
          };
        }
        break;
      }
      case 'btw_start': {
        const turnId = String(ev.id ?? `btw-${Date.now()}`);
        const question = String(ev.question ?? '');
        btw = {
          open: true,
          running: true,
          startedAt: Date.now(),
          messages: [
            ...btw.messages,
            { id: `${turnId}:u`, turnId, role: 'user', text: question },
            { id: `${turnId}:a`, turnId, role: 'assistant', text: '', reasoning: '', tools: [], streaming: true },
          ],
        };
        break;
      }
      case 'btw_reasoning': {
        const turnId = String(ev.id ?? '');
        const delta = String(ev.d ?? '');
        if (delta) {
          const msgs = [...btw.messages];
          const idx = turnId
            ? msgs.findIndex((m) => m.turnId === turnId && m.role === 'assistant')
            : msgs.length - 1;
          if (idx >= 0 && msgs[idx].role === 'assistant') {
            msgs[idx] = { ...msgs[idx], reasoning: (msgs[idx].reasoning ?? '') + delta };
            btw = { ...btw, messages: msgs };
          }
        }
        break;
      }
      case 'btw_text': {
        const turnId = String(ev.id ?? '');
        const delta = String(ev.d ?? '');
        if (delta) {
          const msgs = [...btw.messages];
          const idx = turnId
            ? msgs.findIndex((m) => m.turnId === turnId && m.role === 'assistant')
            : msgs.length - 1;
          if (idx >= 0 && msgs[idx].role === 'assistant') {
            msgs[idx] = { ...msgs[idx], text: msgs[idx].text + delta };
            btw = { ...btw, messages: msgs };
          }
        }
        break;
      }
      case 'btw_tool_start': {
        const turnId = String(ev.turnId ?? '');
        const toolId = String(ev.id ?? '');
        const name = String(ev.name ?? 'tool');
        const label = String(ev.label ?? name);
        const msgs = [...btw.messages];
        const idx = turnId
          ? msgs.findIndex((m) => m.turnId === turnId && m.role === 'assistant')
          : msgs.length - 1;
        if (idx >= 0 && msgs[idx].role === 'assistant') {
          const prevTools = msgs[idx].tools ?? [];
          msgs[idx] = {
            ...msgs[idx],
            tools: [...prevTools, { id: toolId, name, label, done: false }],
          };
          btw = { ...btw, messages: msgs };
        }
        break;
      }
      case 'btw_tool_end': {
        const turnId = String(ev.turnId ?? '');
        const toolId = String(ev.id ?? '');
        const result = String(ev.result ?? '');
        const msgs = [...btw.messages];
        const idx = turnId
          ? msgs.findIndex((m) => m.turnId === turnId && m.role === 'assistant')
          : msgs.length - 1;
        if (idx >= 0 && msgs[idx].role === 'assistant') {
          const prevTools = msgs[idx].tools ?? [];
          msgs[idx] = {
            ...msgs[idx],
            tools: prevTools.map((t) => (t.id === toolId ? { ...t, done: true, result } : t)),
          };
          btw = { ...btw, messages: msgs };
        }
        break;
      }
      case 'btw_end': {
        const turnId = String(ev.id ?? '');
        const err = typeof ev.error === 'string' && ev.error ? ev.error : undefined;
        const stopped = Boolean(ev.stopped);
        const msgs = [...btw.messages];
        const idx = turnId
          ? msgs.findIndex((m) => m.turnId === turnId && m.role === 'assistant')
          : msgs.length - 1;
        if (idx >= 0 && msgs[idx].role === 'assistant') {
          const sec = btw.startedAt ? Math.max(1, Math.round((Date.now() - btw.startedAt) / 1000)) : undefined;
          msgs[idx] = {
            ...msgs[idx],
            streaming: false,
            error: err,
            stopped,
            ...(msgs[idx].reasoning?.trim() ? { reasoningSec: sec } : {}),
          };
        }
        btw = { ...btw, running: false, startedAt: null, messages: msgs };
        break;
      }
      case 'btw_reset':
        btw = { ...EMPTY_BTW_STATE, open: btw.open };
        break;
      case 'note': {
        const rawText = String(ev.text ?? '');
        if (rawText.startsWith(ACTIVE_PLAN_NOTE_MARK)) break;
        const isBg = ev.kind === 'bg' || rawText.startsWith(BG_NOTE_MARK);
        const isSub = ev.kind === 'subagent' || rawText.startsWith(SUBAGENT_NOTE_MARK);
        const isCall = ev.kind === 'call';
        const text = rawText.startsWith(BG_NOTE_MARK)
          ? rawText.slice(BG_NOTE_MARK.length).trim()
          : rawText.startsWith(SUBAGENT_NOTE_MARK)
            ? rawText.slice(SUBAGENT_NOTE_MARK.length).trim()
            : rawText;
        items.push({
          k: 'note',
          ...(isCall ? { kind: 'call' as const } : isSub ? { kind: 'subagent' as const } : isBg ? { kind: 'bg' as const } : {}),
          text,
        });
        break;
      }
      case 'system':
        items.push({ k: 'system', text: String(ev.text ?? '') });
        break;
      case 'error': {
        const errText = String(ev.text ?? trStatic('Ошибка'));
        const last = items[items.length - 1];
        if (last && last.k === 'error' && last.text === errText && !last.archived) {
          items[items.length - 1] = {
            ...last,
            fatal: Boolean(last.fatal || ev.fatal),
            count: (last.count ?? 1) + 1,
          };
        } else {
          items.push({ k: 'error', text: errText, fatal: !!ev.fatal });
        }
        break;
      }
      case 'turn_end': {
        const wasRunning = Boolean(state.sessionState?.running || state.turnStartedAt !== null);
        const evMs = typeof ev.ms === 'number' && Number.isFinite(ev.ms) && ev.ms > 0 ? ev.ms : null;
        const refStart = workStartedAt ?? turnStartedAt;
        const fallbackMs = refStart !== null ? Math.max(0, Date.now() - refStart) : null;
        const totalMs = evMs ?? fallbackMs;
        const turnSec = totalMs !== null ? Math.max(1, Math.round(totalMs / 1000)) : undefined;
        const elapsedSec = turnSec !== undefined ? String(turnSec) : undefined;
        flushTextAndReasoning();
        if (turnSec !== undefined) {
          let lastAssistantIdx = -1;
          let lastToolIdx = -1;
          let lastThoughtIdx = -1;
          for (let i = items.length - 1; i >= 0; i--) {
            const cur = items[i];
            if (cur.k === 'user') break;
            if (lastAssistantIdx < 0 && cur.k === 'assistant') lastAssistantIdx = i;
            if (lastToolIdx < 0 && cur.k === 'tool') lastToolIdx = i;
            if (lastThoughtIdx < 0 && cur.k === 'thought') lastThoughtIdx = i;
          }
          if (lastAssistantIdx >= 0) {
            const cur = items[lastAssistantIdx] as Extract<FeedItem, { k: 'assistant' }>;
            items[lastAssistantIdx] = { ...cur, durationSec: turnSec };
          } else if (lastToolIdx >= 0) {
            const cur = items[lastToolIdx] as Extract<FeedItem, { k: 'tool' }>;
            items[lastToolIdx] = { ...cur, durationSec: turnSec };
          } else if (lastThoughtIdx >= 0) {
            const cur = items[lastThoughtIdx] as Extract<FeedItem, { k: 'thought' }>;
            items[lastThoughtIdx] = { ...cur, sec: elapsedSec };
          }
        }
        liveTools = [];
        if (ev.aborted || (ev.failed && ev.failed !== 'null')) {
          pendingPlan = null;
        }
        turnStartedAt = null;
        workStartedAt = null;
        if (sessionState) sessionState = { ...sessionState, running: false };
        if (wasRunning) {
          let lastReply = '';
          for (let i = items.length - 1; i >= 0; i--) {
            const it = items[i];
            if (it.k === 'assistant' && it.text.trim()) {
              lastReply = it.text;
              break;
            }
          }
          const cwdName = sessionState?.cwd
            ? sessionState.cwd.split(/[\\/]/).filter(Boolean).pop()
            : undefined;
          const sessionTitle =
            state.sessions.find((s) => s.id === sessionId)?.title ||
            (cwdName ? `DevX Agent · ${cwdName}` : 'DevX Agent');
          const mainModel = sessionState?.model ?? null;
          const mainProvider = sessionState?.provider ?? null;
          const isOrchestrator = Boolean(sessionState?.orchestra?.enabled);
          queueMicrotask(() => {
            notifyCompletion({
              mode: 'agent',
              title: sessionTitle,
              text: lastReply,
              targetId: sessionId,
              model: mainModel,
              provider: mainProvider,
              orchestrator: isOrchestrator,
            });
          });
        }
        break;
      }
      case 'gone':
        if (sessionState) sessionState = { ...sessionState, running: false };
        pendingPlan = null;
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
      subagents,
      inspectedSubagentId,
      subagentDetails,
      btw,
      queuedMessages,
      seq: nextSeq,
      turnStartedAt,
      workStartedAt,
      compacting,
      moreCount,
      errorBanner,
    });
  },
}));
