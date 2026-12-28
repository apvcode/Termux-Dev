import { create } from 'zustand';

export type AgentGroupMode = 'projects' | 'recent';

export interface AgentProjectsPrefs {
  aliases: Record<string, string>;
  pinned: string[];
  hidden: string[];
  collapsed: Record<string, boolean>;
  groupMode: AgentGroupMode;
  showHidden: boolean;
}

const STORAGE_KEY = 'devx.agentProjects.v1';

const DEFAULT_PREFS: AgentProjectsPrefs = {
  aliases: {},
  pinned: [],
  hidden: [],
  collapsed: {},
  groupMode: 'projects',
  showHidden: false,
};

function loadPrefs(): AgentProjectsPrefs {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_PREFS };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw);
    return {
      aliases: parsed && typeof parsed.aliases === 'object' && parsed.aliases ? parsed.aliases : {},
      pinned: Array.isArray(parsed?.pinned) ? parsed.pinned.filter((x: unknown) => typeof x === 'string') : [],
      hidden: Array.isArray(parsed?.hidden) ? parsed.hidden.filter((x: unknown) => typeof x === 'string') : [],
      collapsed: parsed && typeof parsed.collapsed === 'object' && parsed.collapsed ? parsed.collapsed : {},
      groupMode: parsed?.groupMode === 'recent' ? 'recent' : 'projects',
      showHidden: Boolean(parsed?.showHidden),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(state: AgentProjectsPrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const payload: AgentProjectsPrefs = {
      aliases: state.aliases,
      pinned: state.pinned,
      hidden: state.hidden,
      collapsed: state.collapsed,
      groupMode: state.groupMode,
      showHidden: state.showHidden,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export interface AgentProjectsStore extends AgentProjectsPrefs {
  setAlias: (key: string, alias: string) => void;
  togglePin: (key: string) => void;
  toggleHidden: (key: string) => void;
  toggleCollapsed: (key: string) => void;
  setCollapsed: (key: string, value: boolean) => void;
  setGroupMode: (mode: AgentGroupMode) => void;
  setShowHidden: (show: boolean) => void;
}

export const useAgentProjectsStore = create<AgentProjectsStore>((set) => ({
  ...loadPrefs(),

  setAlias: (key, alias) =>
    set((s) => {
      const nextAliases = { ...s.aliases };
      const trimmed = alias.trim();
      if (trimmed) nextAliases[key] = trimmed;
      else delete nextAliases[key];
      const next = { ...s, aliases: nextAliases };
      savePrefs(next);
      return { aliases: nextAliases };
    }),

  togglePin: (key) =>
    set((s) => {
      const exists = s.pinned.includes(key);
      const nextPinned = exists ? s.pinned.filter((x) => x !== key) : [...s.pinned, key];
      const next = { ...s, pinned: nextPinned };
      savePrefs(next);
      return { pinned: nextPinned };
    }),

  toggleHidden: (key) =>
    set((s) => {
      const exists = s.hidden.includes(key);
      const nextHidden = exists ? s.hidden.filter((x) => x !== key) : [...s.hidden, key];
      const next = { ...s, hidden: nextHidden };
      savePrefs(next);
      return { hidden: nextHidden };
    }),

  toggleCollapsed: (key) =>
    set((s) => {
      const nextCollapsed = { ...s.collapsed, [key]: !s.collapsed[key] };
      const next = { ...s, collapsed: nextCollapsed };
      savePrefs(next);
      return { collapsed: nextCollapsed };
    }),

  setCollapsed: (key, value) =>
    set((s) => {
      if (Boolean(s.collapsed[key]) === value) return s;
      const nextCollapsed = { ...s.collapsed, [key]: value };
      const next = { ...s, collapsed: nextCollapsed };
      savePrefs(next);
      return { collapsed: nextCollapsed };
    }),

  setGroupMode: (mode) =>
    set((s) => {
      const next = { ...s, groupMode: mode };
      savePrefs(next);
      return { groupMode: mode };
    }),

  setShowHidden: (show) =>
    set((s) => {
      const next = { ...s, showHidden: show };
      savePrefs(next);
      return { showHidden: show };
    }),
}));
