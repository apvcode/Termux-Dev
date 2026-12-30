import { create } from 'zustand';
import { trStatic } from '../i18n';
import type { DesktopCoreClient } from '../api/coreClient';
import { saveTextWithDialog } from '../api/saveFile';

export type StandaloneWidgetKind = 'svg' | 'image' | 'gradient' | 'particles' | 'badge';
export type StandaloneWidgetAnchor = 'composer' | 'home-composer' | 'workspace' | 'viewport' | 'header';
export type StandaloneWidgetScope = 'all' | 'chat' | 'agent' | 'home';
export type StandaloneWidgetAlign = 'left' | 'center' | 'right';
export type StandaloneWidgetFx = 'snowfall' | 'pixel-snowfall' | 'sparkles' | 'petals' | 'embers';
export type WidgetViewContext = 'home' | 'chat' | 'agent' | 'settings';

export interface StandaloneWidgetVisibility {
  home: boolean;
  chat: boolean;
  agent: boolean;
  settings: boolean;
}

export interface StandaloneWidgetContextOverride {
  anchor?: StandaloneWidgetAnchor;
  transform?: Partial<StandaloneWidgetTransform>;
}

export type StandaloneWidgetContextOverrides = Partial<
  Record<WidgetViewContext, StandaloneWidgetContextOverride | null>
>;

export interface StandaloneWidgetTransform {
  x: number;
  y: number;
  width?: number;
  height: number;
  opacity: number;
  zLayer: 'front' | 'back';
  align?: StandaloneWidgetAlign;
  rotate?: number;
  hueRotate?: number;
  brightness?: number;
  saturate?: number;
  blur?: number;
}

export interface StandaloneWidget {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  locked?: boolean;
  trackCursor?: boolean;
  kind: StandaloneWidgetKind;
  anchor: StandaloneWidgetAnchor;
  scope?: StandaloneWidgetScope;
  visibility?: StandaloneWidgetVisibility;
  contextOverrides?: StandaloneWidgetContextOverrides;
  transform: StandaloneWidgetTransform;
  asset?: string;
  gradient?: string;
  fit?: 'cover' | 'contain' | 'fill';
  rendering?: 'auto' | 'pixelated';
  fx?: StandaloneWidgetFx;
  tint?: string;
  text?: string;
  icon?: string;
  accentColor?: string;
  createdAt: number;
  updatedAt: number;
}

interface WidgetsPayload {
  widgets: StandaloneWidget[];
  resolvedAssets?: Record<string, string>;
  resolvedSvgs?: Record<string, string>;
}

export function getWidgetVisibility(w: StandaloneWidget): StandaloneWidgetVisibility {
  if (w.visibility) {
    return {
      home: Boolean(w.visibility.home),
      chat: Boolean(w.visibility.chat),
      agent: Boolean(w.visibility.agent),
      settings: Boolean(w.visibility.settings),
    };
  }
  const sc = w.scope ?? 'all';
  if (sc === 'home') return { home: true, chat: false, agent: false, settings: false };
  if (sc === 'chat') return { home: false, chat: true, agent: false, settings: false };
  if (sc === 'agent') return { home: false, chat: false, agent: true, settings: false };
  return { home: true, chat: true, agent: true, settings: false };
}

export function resolveWidgetLayout(
  w: StandaloneWidget,
  ctx?: WidgetViewContext,
): { anchor: StandaloneWidgetAnchor; transform: StandaloneWidgetTransform; hasOverride: boolean } {
  const ov = ctx ? w.contextOverrides?.[ctx] : undefined;
  if (!ov) {
    return { anchor: w.anchor, transform: w.transform, hasOverride: false };
  }
  return {
    anchor: ov.anchor ?? w.anchor,
    transform: ov.transform ? { ...w.transform, ...ov.transform } : w.transform,
    hasOverride: true,
  };
}

export function isWidgetVisibleInContext(
  w: StandaloneWidget,
  ctx?: WidgetViewContext,
): boolean {
  if (!ctx) return true;
  const v = getWidgetVisibility(w);
  return Boolean(v[ctx]);
}

interface StandaloneWidgetStore {
  client: DesktopCoreClient | null;
  loaded: boolean;
  widgets: StandaloneWidget[];
  resolvedAssets: Record<string, string>;
  resolvedSvgs: Record<string, string>;
  editMode: boolean;
  selectedId: string | null;
  inspectorOpen: boolean;
  activeContext: WidgetViewContext;
  editPerScreen: boolean;
  busy: boolean;
  error: string | null;

  init: (client: DesktopCoreClient) => () => void;
  applyPayload: (payload: WidgetsPayload) => void;
  setEditMode: (on: boolean) => void;
  toggleEditMode: () => void;
  select: (id: string | null) => void;
  setInspectorOpen: (open: boolean) => void;
  setActiveContext: (ctx: WidgetViewContext) => void;
  setEditPerScreen: (on: boolean) => void;
  update: (id: string, patch: Partial<Omit<StandaloneWidget, 'id' | 'createdAt' | 'updatedAt' | 'transform' | 'visibility' | 'contextOverrides'>> & { transform?: Partial<StandaloneWidgetTransform>; visibility?: Partial<StandaloneWidgetVisibility>; contextOverrides?: StandaloneWidgetContextOverrides | null }) => Promise<void>;
  toggle: (id: string, enabled?: boolean) => Promise<void>;
  duplicate: (id: string) => Promise<StandaloneWidget | null>;
  remove: (id: string) => Promise<void>;
  exportWidget: (id: string) => Promise<boolean>;
  importWidget: (file: File) => Promise<StandaloneWidget | null>;
}

export const useStandaloneWidgetStore = create<StandaloneWidgetStore>((set, get) => ({
  client: null,
  loaded: false,
  widgets: [],
  resolvedAssets: {},
  resolvedSvgs: {},
  editMode: false,
  selectedId: null,
  inspectorOpen: false,
  activeContext: 'home',
  editPerScreen: false,
  busy: false,
  error: null,

  init: (client) => {
    set({ client });

    void client
      .call<WidgetsPayload>('widget.list')
      .then((res) => {
        if (res && Array.isArray(res.widgets)) {
          get().applyPayload(res);
        }
      })
      .catch(() => {});

    const unsub = client.addGlobalListener((ev) => {
      if (ev?.e === 'workspace.widgets' && Array.isArray(ev.widgets)) {
        get().applyPayload({
          widgets: ev.widgets as StandaloneWidget[],
          resolvedAssets: ev.resolvedAssets as Record<string, string> | undefined,
          resolvedSvgs: ev.resolvedSvgs as Record<string, string> | undefined,
        });
      }
    });

    return () => {
      unsub();
    };
  },

  applyPayload: (payload) => {
    set((prev) => ({
      loaded: true,
      widgets: payload.widgets,
      resolvedAssets: payload.resolvedAssets ?? prev.resolvedAssets,
      resolvedSvgs: payload.resolvedSvgs ?? prev.resolvedSvgs,
      selectedId:
        prev.selectedId && payload.widgets.some((w) => w.id === prev.selectedId)
          ? prev.selectedId
          : null,
      error: null,
    }));
  },

  setEditMode: (on) => {
    set({ editMode: on, ...(on ? {} : { selectedId: null, inspectorOpen: false }) });
  },

  toggleEditMode: () => {
    const next = !get().editMode;
    set({ editMode: next, ...(next ? {} : { selectedId: null, inspectorOpen: false }) });
  },

  select: (id) => set({ selectedId: id }),

  setInspectorOpen: (open) => set({ inspectorOpen: open }),

  setActiveContext: (ctx) => {
    if (get().activeContext !== ctx) set({ activeContext: ctx });
  },

  setEditPerScreen: (on) => set({ editPerScreen: on }),

  update: async (id, patch) => {
    const client = get().client;
    if (!client) return;
    // Optimistic update so drag/resize never snaps back while RPC resolves
    set((prev) => ({
      widgets: prev.widgets.map((w) => {
        if (w.id !== id) return w;
        let nextOverrides = w.contextOverrides;
        if (patch.contextOverrides === null) {
          nextOverrides = undefined;
        } else if (patch.contextOverrides && typeof patch.contextOverrides === 'object') {
          const merged: StandaloneWidgetContextOverrides = { ...(w.contextOverrides ?? {}) };
          for (const key of Object.keys(patch.contextOverrides) as WidgetViewContext[]) {
            const entry = patch.contextOverrides[key];
            if (entry === null) {
              delete merged[key];
            } else if (entry) {
              const cur = merged[key];
              merged[key] = {
                anchor: entry.anchor ?? cur?.anchor,
                transform: entry.transform ? { ...(cur?.transform ?? {}), ...entry.transform } : cur?.transform,
              };
            }
          }
          nextOverrides = Object.keys(merged).length > 0 ? merged : undefined;
        }
        return {
          ...w,
          ...patch,
          transform: patch.transform ? { ...w.transform, ...patch.transform } : w.transform,
          visibility: patch.visibility
            ? { ...getWidgetVisibility(w), ...patch.visibility }
            : w.visibility,
          contextOverrides: nextOverrides,
        };
      }),
      error: null,
    }));
    try {
      const res = await client.call<WidgetsPayload>('widget.update', { id, patch });
      if (res && Array.isArray(res.widgets)) get().applyPayload(res);
    } catch (err: any) {
      set({ error: err?.message ?? String(err) });
      // Re-sync from server on failure
      void client.call<WidgetsPayload>('widget.list').then((r) => r && get().applyPayload(r)).catch(() => {});
    }
  },

  toggle: async (id, enabled) => {
    const client = get().client;
    if (!client) return;
    set((prev) => ({
      widgets: prev.widgets.map((w) =>
        w.id === id ? { ...w, enabled: typeof enabled === 'boolean' ? enabled : !w.enabled } : w,
      ),
      error: null,
    }));
    try {
      const res = await client.call<WidgetsPayload>('widget.toggle', { id, enabled });
      if (res && Array.isArray(res.widgets)) get().applyPayload(res);
    } catch (err: any) {
      set({ error: err?.message ?? String(err) });
    }
  },

  duplicate: async (id) => {
    const client = get().client;
    if (!client) return null;
    set({ busy: true, error: null });
    try {
      const res = await client.call<WidgetsPayload & { widget?: StandaloneWidget }>('widget.duplicate', { id });
      if (res && Array.isArray(res.widgets)) get().applyPayload(res);
      if (res?.widget?.id) set({ selectedId: res.widget.id });
      return res?.widget ?? null;
    } catch (err: any) {
      set({ error: err?.message ?? String(err) });
      return null;
    } finally {
      set({ busy: false });
    }
  },

  remove: async (id) => {
    const client = get().client;
    if (!client) return;
    set({ busy: true, error: null });
    try {
      const res = await client.call<WidgetsPayload>('widget.delete', { id });
      if (res && Array.isArray(res.widgets)) get().applyPayload(res);
    } catch (err: any) {
      set({ error: err?.message ?? String(err) });
    } finally {
      set({ busy: false });
    }
  },

  exportWidget: async (id) => {
    const client = get().client;
    if (!client) return false;
    set({ error: null });
    try {
      const res = await client.call<{ package: any }>('widget.export', { id });
      if (!res?.package) throw new Error(trStatic('Пустой ответ сервера при экспорте виджета.'));
      const rawName = String(res.package.widget?.id || id).replace(/[^a-zA-Z0-9_-]+/g, '-');
      const json = JSON.stringify(res.package, null, 2);
      const saved = await saveTextWithDialog(
        json,
        `${rawName}.devx-widget.json`,
        'application/json;charset=utf-8',
        'DevX Widget',
        ['json'],
      );
      return Boolean(saved);
    } catch (err: any) {
      set({ error: err?.message ?? String(err) });
      return false;
    }
  },

  importWidget: async (file) => {
    const client = get().client;
    if (!client) return null;
    set({ busy: true, error: null });
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await client.call<WidgetsPayload & { imported?: StandaloneWidget }>('widget.import', {
        package: parsed,
      });
      if (res && Array.isArray(res.widgets)) get().applyPayload(res);
      return res?.imported ?? null;
    } catch (err: any) {
      set({ error: err?.message ?? String(err) });
      return null;
    } finally {
      set({ busy: false });
    }
  },
}));
