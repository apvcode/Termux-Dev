import { create } from 'zustand';
import type { DesktopCoreClient } from '../api/coreClient';
import {
  applyWorkspaceTheme,
  getSavedTheme,
  type ThemeId,
  type WorkspaceThemeConfig,
} from '../styles/themes';

export interface ThemeHistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  config: WorkspaceThemeConfig;
}

export interface WorkspaceThemeState {
  version: 1;
  activePresetId: string | null;
  activeCustomId: string | null;
  config: WorkspaceThemeConfig;
  history: ThemeHistoryEntry[];
  updatedAt: number;
}

export interface CustomThemeMeta {
  id: string;
  name: string;
  description?: string;
  mode: 'dark' | 'light';
  createdAt: number;
  updatedAt: number;
  config: WorkspaceThemeConfig;
  previewAssets?: Record<string, string>;
}

export interface LastThemeChange {
  historyId?: string;
  label: string;
  source: 'ai' | 'user';
  timestamp: number;
}

interface ServerThemePayload {
  state: WorkspaceThemeState;
  resolvedAssets?: Record<string, string>;
  presets?: CustomThemeMeta[];
  uiCustomizeEnabled?: boolean;
  imageGenEnabled?: boolean;
  lastChange?: LastThemeChange;
}

interface WorkspaceThemeStore {
  client: DesktopCoreClient | null;
  loaded: boolean;
  state: WorkspaceThemeState | null;
  config: WorkspaceThemeConfig;
  resolvedAssets: Record<string, string>;
  presets: CustomThemeMeta[];
  uiCustomizeEnabled: boolean;
  imageGenEnabled: boolean;
  lastAiChange: LastThemeChange | null;
  busy: boolean;
  error: string | null;

  init: (client: DesktopCoreClient) => () => void;
  applyPayload: (payload: ServerThemePayload) => void;
  dismissToast: () => void;
  pauseToastTimer: () => void;
  patch: (patch: Partial<WorkspaceThemeConfig>, label?: string) => Promise<void>;
  undo: () => Promise<void>;
  revertTo: (historyId: string, selective?: boolean) => Promise<void>;
  reset: (baseTheme?: ThemeId) => Promise<void>;
  savePreset: (name: string, description?: string, id?: string) => Promise<CustomThemeMeta | null>;
  applyPreset: (id: string) => Promise<void>;
  deletePreset: (id: string) => Promise<void>;
  exportPreset: (id: string) => Promise<void>;
  importPreset: (file: File) => Promise<void>;
  uploadWallpaper: (layer: 'home' | 'chat' | 'chatColumn', file: File) => Promise<void>;
  generateWallpaper: (layer: 'home' | 'chat' | 'chatColumn', prompt: string) => Promise<void>;
}

const LOCAL_CACHE_KEY = 'devx.workspaceTheme.cache';

function readCachedConfig(): WorkspaceThemeConfig {
  try {
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCachedConfig(config: WorkspaceThemeConfig): void {
  try {
    const lite: WorkspaceThemeConfig = {
      ...config,
      wallpapers: undefined, // avoid exceeding localStorage quota with large images
    };
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(lite));
  } catch {}
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

let toastTimer: number | null = null;

export const useWorkspaceThemeStore = create<WorkspaceThemeStore>((set, get) => ({
  client: null,
  loaded: false,
  state: null,
  config: readCachedConfig(),
  resolvedAssets: {},
  presets: [],
  uiCustomizeEnabled: true,
  imageGenEnabled: false,
  lastAiChange: null,
  busy: false,
  error: null,

  init: (client) => {
    set({ client });

    // Apply cached theme tokens immediately while Core loads
    const cached = get().config;
    if (Object.keys(cached).length > 0) {
      applyWorkspaceTheme(cached, getSavedTheme());
    }

    const fetchState = () => {
      void client
        .call<ServerThemePayload>('theme.state')
        .then((res) => {
          if (res?.state) get().applyPayload(res);
        })
        .catch(() => {});
    };

    fetchState();

    const unsub = client.addGlobalListener((ev) => {
      if (ev?.e === 'workspace.theme' && ev?.state) {
        get().applyPayload(ev as ServerThemePayload);
      }
    });

    return () => {
      unsub();
    };
  },

  applyPayload: (payload) => {
    const config = payload.state?.config ?? {};
    const resolvedAssets = payload.resolvedAssets
      ? { ...payload.resolvedAssets }
      : get().resolvedAssets;
    applyWorkspaceTheme(config, getSavedTheme());
    writeCachedConfig(config);

    let nextAiChange = get().lastAiChange;
    if (payload.lastChange?.source === 'ai') {
      nextAiChange = payload.lastChange;
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        set({ lastAiChange: null });
        toastTimer = null;
      }, 12_000);
    }

    set({
      loaded: true,
      state: payload.state,
      config,
      resolvedAssets,
      presets: Array.isArray(payload.presets) ? payload.presets : get().presets,
      uiCustomizeEnabled:
        typeof payload.uiCustomizeEnabled === 'boolean'
          ? payload.uiCustomizeEnabled
          : get().uiCustomizeEnabled,
      imageGenEnabled:
        typeof payload.imageGenEnabled === 'boolean'
          ? payload.imageGenEnabled
          : get().imageGenEnabled,
      lastAiChange: nextAiChange,
      error: null,
    });
  },

  pauseToastTimer: () => {
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
  },

  dismissToast: () => {
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    set({ lastAiChange: null });
  },

  patch: async (patch, label) => {
    const client = get().client;
    // Optimistic local merge so sliders feel 60fps instant
    const optimistic: WorkspaceThemeConfig = {
      ...get().config,
      ...patch,
      colors: patch.colors ? { ...(get().config.colors ?? {}), ...patch.colors } : get().config.colors,
      typography: patch.typography
        ? { ...(get().config.typography ?? {}), ...patch.typography }
        : get().config.typography,
      layout: patch.layout ? { ...(get().config.layout ?? {}), ...patch.layout } : get().config.layout,
      effects: patch.effects ? { ...(get().config.effects ?? {}), ...patch.effects } : get().config.effects,
      wallpapers: patch.wallpapers
        ? { ...(get().config.wallpapers ?? {}), ...patch.wallpapers }
        : get().config.wallpapers,
    };
    set({ config: optimistic });
    applyWorkspaceTheme(optimistic, getSavedTheme());
    writeCachedConfig(optimistic);

    if (!client) return;
    try {
      const res = await client.call<ServerThemePayload>('theme.patch', { patch, label });
      if (res?.state) get().applyPayload(res);
    } catch (e: any) {
      set({ error: e?.message || String(e) });
    }
  },

  undo: async () => {
    const client = get().client;
    if (!client) return;
    get().dismissToast();
    try {
      const res = await client.call<ServerThemePayload>('theme.undo');
      if (res?.state) get().applyPayload(res);
    } catch (e: any) {
      set({ error: e?.message || String(e) });
    }
  },

  revertTo: async (historyId, selective) => {
    const client = get().client;
    if (!client) return;
    get().dismissToast();
    try {
      const res = await client.call<ServerThemePayload>('theme.revert', {
        historyId,
        ...(selective ? { selective: true } : {}),
      });
      if (res?.state) get().applyPayload(res);
    } catch (e: any) {
      set({ error: e?.message || String(e) });
    }
  },

  reset: async (baseTheme) => {
    const client = get().client;
    get().dismissToast();
    const targetBase = baseTheme ?? getSavedTheme();
    applyWorkspaceTheme(null, targetBase);
    set({
      config: baseTheme ? { baseTheme } : {},
      resolvedAssets: {},
      lastAiChange: null,
      error: null,
    });
    writeCachedConfig(baseTheme ? { baseTheme } : {});
    if (!client) return;
    try {
      const res = await client.call<ServerThemePayload>('theme.reset', { baseTheme });
      if (res?.state) get().applyPayload(res);
    } catch (e: any) {
      set({ error: e?.message || String(e) });
    }
  },

  savePreset: async (name, description, id) => {
    const client = get().client;
    if (!client) return null;
    set({ busy: true, error: null });
    try {
      const res = await client.call<ServerThemePayload & { saved: CustomThemeMeta }>('theme.preset.save', {
        name,
        description,
        id,
      });
      if (res?.state) get().applyPayload(res);
      return res?.saved ?? null;
    } catch (e: any) {
      set({ error: e?.message || String(e) });
      return null;
    } finally {
      set({ busy: false });
    }
  },

  applyPreset: async (id) => {
    const client = get().client;
    if (!client) return;
    set({ busy: true, error: null });
    try {
      const res = await client.call<ServerThemePayload>('theme.preset.apply', { id });
      if (res?.state) get().applyPayload(res);
    } catch (e: any) {
      set({ error: e?.message || String(e) });
    } finally {
      set({ busy: false });
    }
  },

  deletePreset: async (id) => {
    const client = get().client;
    if (!client) return;
    try {
      const res = await client.call<ServerThemePayload>('theme.preset.delete', { id });
      if (res?.state) get().applyPayload(res);
    } catch (e: any) {
      set({ error: e?.message || String(e) });
    }
  },

  exportPreset: async (id) => {
    const client = get().client;
    if (!client) return;
    try {
      const res = await client.call<{ package: any }>('theme.preset.export', { id });
      const json = JSON.stringify(res.package, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${id}.devx-theme.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      set({ error: e?.message || String(e) });
    }
  },

  importPreset: async (file) => {
    const client = get().client;
    if (!client) return;
    set({ busy: true, error: null });
    try {
      const parsed = JSON.parse(await file.text());
      const res = await client.call<ServerThemePayload>('theme.preset.import', { package: parsed });
      if (res?.state) get().applyPayload(res);
    } catch (e: any) {
      set({ error: e?.message || String(e) });
    } finally {
      set({ busy: false });
    }
  },

  uploadWallpaper: async (layer, file) => {
    const client = get().client;
    if (!client) return;
    set({ busy: true, error: null });
    try {
      const base64 = await fileToBase64(file);
      const res = await client.call<ServerThemePayload>('theme.asset.upload', {
        layer,
        name: file.name,
        mime: file.type,
        base64,
      });
      if (res?.state) get().applyPayload(res);
    } catch (e: any) {
      set({ error: e?.message || String(e) });
    } finally {
      set({ busy: false });
    }
  },

  generateWallpaper: async (layer, prompt) => {
    const client = get().client;
    if (!client) return;
    set({ busy: true, error: null });
    try {
      const res = await client.call<ServerThemePayload>(
        'theme.wallpaper.generate',
        { layer, prompt, aspectRatio: '16:9' },
        180_000,
      );
      if (res?.state) get().applyPayload(res);
    } catch (e: any) {
      set({ error: e?.message || String(e) });
      throw e;
    } finally {
      set({ busy: false });
    }
  },
}));
