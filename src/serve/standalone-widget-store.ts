import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { renameSyncRetry } from '../core/atomic-file.js';
import { sanitizeColor, sanitizeGradient, validateSvgContent } from './theme-store.js';

export type StandaloneWidgetKind = 'svg' | 'image' | 'gradient' | 'particles' | 'badge';
export type StandaloneWidgetAnchor = 'composer' | 'home-composer' | 'workspace' | 'viewport' | 'header';
export type StandaloneWidgetScope = 'all' | 'chat' | 'agent' | 'home';
export type StandaloneWidgetAlign = 'left' | 'center' | 'right';
export type StandaloneWidgetFx = 'snowfall' | 'pixel-snowfall' | 'sparkles' | 'petals' | 'embers';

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
  Record<keyof StandaloneWidgetVisibility, StandaloneWidgetContextOverride>
>;

export interface StandaloneWidgetTransform {
  /** Horizontal offset in px from anchor alignment edge/center. */
  x: number;
  /** Vertical offset in px from anchor top edge (negative sits above composer rim). */
  y: number;
  /** Explicit width in px. When omitted or <= 0, fills anchor width (100%). */
  width?: number;
  /** Height in px. */
  height: number;
  /** Opacity 0..1. */
  opacity: number;
  /** Render in front of or behind anchor content. */
  zLayer: 'front' | 'back';
  /** Horizontal anchor alignment (keeps widget centered when sidebar opens/closes). */
  align?: StandaloneWidgetAlign;
  /** Optional rotation in degrees (-180..180). */
  rotate?: number;
  /** Optional CSS hue-rotate filter in degrees (-180..180) to tint widgets to the theme. */
  hueRotate?: number;
  /** Optional CSS brightness multiplier (0.2..2.0). */
  brightness?: number;
  /** Optional CSS saturate multiplier (0..2.5). */
  saturate?: number;
  /** Optional CSS blur in px (0..24). */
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

export interface StandaloneWidgetPackage {
  format: 'devx-widget-v1';
  widget: Omit<StandaloneWidget, 'asset' | 'createdAt' | 'updatedAt'>;
  asset?: { mime: string; ext: string; base64: string };
}

export interface StandaloneWidgetPayload {
  widgets: StandaloneWidget[];
  resolvedAssets: Record<string, string>;
  /** Sanitized inline SVG text for interactive (`trackCursor`) SVG widgets so CSS vars reach SVG internals. */
  resolvedSvgs?: Record<string, string>;
}

const MAX_WIDGETS = 48;
const MAX_RASTER_BYTES = 6 * 1024 * 1024;
const MAX_SVG_BYTES = 512 * 1024;

const ALLOWED_KINDS = new Set<StandaloneWidgetKind>(['svg', 'image', 'gradient', 'particles', 'badge']);
const ALLOWED_ANCHORS = new Set<StandaloneWidgetAnchor>(['composer', 'home-composer', 'workspace', 'viewport', 'header']);
const ALLOWED_SCOPES = new Set<StandaloneWidgetScope>(['all', 'chat', 'agent', 'home']);
const ALLOWED_ALIGNS = new Set<StandaloneWidgetAlign>(['left', 'center', 'right']);
const ALLOWED_FX = new Set<StandaloneWidgetFx>(['snowfall', 'pixel-snowfall', 'sparkles', 'petals', 'embers']);

export function defaultVisibilityForScope(scope: StandaloneWidgetScope = 'all'): StandaloneWidgetVisibility {
  if (scope === 'home') return { home: true, chat: false, agent: false, settings: false };
  if (scope === 'chat') return { home: false, chat: true, agent: false, settings: false };
  if (scope === 'agent') return { home: false, chat: false, agent: true, settings: false };
  return { home: true, chat: true, agent: true, settings: false };
}

const ALLOWED_CONTEXTS: Array<keyof StandaloneWidgetVisibility> = ['home', 'chat', 'agent', 'settings'];

export function sanitizeContextOverrides(
  raw: StandaloneWidgetContextOverrides | null | undefined,
  base: StandaloneWidgetContextOverrides | undefined,
  baseAnchor: StandaloneWidgetAnchor,
): StandaloneWidgetContextOverrides | undefined {
  if (raw === null) return undefined;
  const out: StandaloneWidgetContextOverrides = base ? { ...base } : {};
  if (!raw || typeof raw !== 'object') {
    return Object.keys(out).length > 0 ? out : undefined;
  }
  for (const ctx of ALLOWED_CONTEXTS) {
    if (!Object.prototype.hasOwnProperty.call(raw, ctx)) continue;
    const entry = raw[ctx];
    if (entry === null || entry === undefined) {
      delete out[ctx];
      continue;
    }
    if (typeof entry !== 'object') continue;
    const prev = out[ctx];
    const nextAnchor =
      entry.anchor && ALLOWED_ANCHORS.has(entry.anchor)
        ? entry.anchor
        : prev?.anchor;
    const nextTransform: Partial<StandaloneWidgetTransform> | undefined = (() => {
      const mergedRaw: Partial<StandaloneWidgetTransform> = {
        ...(prev?.transform ?? {}),
        ...(entry.transform ?? {}),
      };
      if (Object.keys(mergedRaw).length === 0) return undefined;
      const out: Partial<StandaloneWidgetTransform> = {};
      if (typeof mergedRaw.x === 'number' && Number.isFinite(mergedRaw.x)) out.x = Math.round(clamp(mergedRaw.x, -2400, 2400));
      if (typeof mergedRaw.y === 'number' && Number.isFinite(mergedRaw.y)) out.y = Math.round(clamp(mergedRaw.y, -1600, 1600));
      if (mergedRaw.width === null || mergedRaw.width === 0) out.width = undefined;
      else if (typeof mergedRaw.width === 'number' && Number.isFinite(mergedRaw.width)) {
        out.width = mergedRaw.width < 0 ? undefined : Math.round(clamp(mergedRaw.width, 16, 2600));
      }
      if (typeof mergedRaw.height === 'number' && Number.isFinite(mergedRaw.height)) out.height = Math.round(clamp(mergedRaw.height, 8, 1600));
      if (typeof mergedRaw.opacity === 'number' && Number.isFinite(mergedRaw.opacity)) out.opacity = Math.round(clamp(mergedRaw.opacity, 0, 1) * 100) / 100;
      if (mergedRaw.zLayer === 'front' || mergedRaw.zLayer === 'back') out.zLayer = mergedRaw.zLayer;
      if (mergedRaw.align && ALLOWED_ALIGNS.has(mergedRaw.align)) out.align = mergedRaw.align;
      if (typeof mergedRaw.rotate === 'number' && Number.isFinite(mergedRaw.rotate)) out.rotate = Math.round(clamp(mergedRaw.rotate, -180, 180));
      if (typeof mergedRaw.hueRotate === 'number' && Number.isFinite(mergedRaw.hueRotate)) out.hueRotate = Math.round(clamp(mergedRaw.hueRotate, -180, 180));
      if (typeof mergedRaw.brightness === 'number' && Number.isFinite(mergedRaw.brightness)) out.brightness = Math.round(clamp(mergedRaw.brightness, 0.2, 2.0) * 100) / 100;
      if (typeof mergedRaw.saturate === 'number' && Number.isFinite(mergedRaw.saturate)) out.saturate = Math.round(clamp(mergedRaw.saturate, 0, 2.5) * 100) / 100;
      if (typeof mergedRaw.blur === 'number' && Number.isFinite(mergedRaw.blur)) out.blur = Math.round(clamp(mergedRaw.blur, 0, 24) * 10) / 10;
      return Object.keys(out).length > 0 ? out : undefined;
    })();
    void baseAnchor;
    out[ctx] = {
      ...(nextAnchor ? { anchor: nextAnchor } : {}),
      ...(nextTransform ? { transform: nextTransform } : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeVisibility(
  raw: Partial<StandaloneWidgetVisibility> | undefined,
  base?: StandaloneWidgetVisibility,
  fallbackScope: StandaloneWidgetScope = 'all',
): StandaloneWidgetVisibility {
  const def = base ?? defaultVisibilityForScope(fallbackScope);
  if (!raw || typeof raw !== 'object') return { ...def };
  return {
    home: typeof raw.home === 'boolean' ? raw.home : def.home,
    chat: typeof raw.chat === 'boolean' ? raw.chat : def.chat,
    agent: typeof raw.agent === 'boolean' ? raw.agent : def.agent,
    settings: typeof raw.settings === 'boolean' ? raw.settings : def.settings,
  };
}

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
};

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function sanitizeId(raw: string | undefined, fallbackPrefix = 'wdg'): string {
  const cleaned = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (cleaned && /^[a-z0-9]/.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  renameSyncRetry(tmp, filePath);
}

function readJsonSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function sanitizeTransform(
  raw: Partial<StandaloneWidgetTransform> | undefined,
  base?: StandaloneWidgetTransform,
  anchor: StandaloneWidgetAnchor = 'composer',
): StandaloneWidgetTransform {
  const defaults: StandaloneWidgetTransform = base ?? {
    x: 0,
    y: anchor === 'composer' || anchor === 'home-composer' ? -12 : 24,
    width: anchor === 'viewport' || anchor === 'workspace' ? 240 : undefined,
    height: anchor === 'composer' || anchor === 'home-composer' ? 32 : 120,
    opacity: 0.96,
    zLayer: 'front',
    align: anchor === 'workspace' ? 'center' : 'left',
    rotate: 0,
  };
  if (!raw || typeof raw !== 'object') return { ...defaults };

  const out: StandaloneWidgetTransform = { ...defaults };
  if (typeof raw.x === 'number' && Number.isFinite(raw.x)) {
    out.x = Math.round(clamp(raw.x, -2400, 2400));
  }
  if (typeof raw.y === 'number' && Number.isFinite(raw.y)) {
    out.y = Math.round(clamp(raw.y, -1600, 1600));
  }
  if (raw.width === null || raw.width === 0) {
    delete out.width;
  } else if (typeof raw.width === 'number' && Number.isFinite(raw.width)) {
    out.width = raw.width < 0 ? undefined : Math.round(clamp(raw.width, 16, 2600));
    if (out.width === undefined) delete out.width;
  }
  if (typeof raw.height === 'number' && Number.isFinite(raw.height)) {
    out.height = Math.round(clamp(raw.height, 8, 1600));
  }
  if (typeof raw.opacity === 'number' && Number.isFinite(raw.opacity)) {
    out.opacity = Math.round(clamp(raw.opacity, 0, 1) * 100) / 100;
  }
  if (raw.zLayer === 'front' || raw.zLayer === 'back') {
    out.zLayer = raw.zLayer;
  }
  if (raw.align && ALLOWED_ALIGNS.has(raw.align)) {
    out.align = raw.align;
  }
  if (typeof raw.rotate === 'number' && Number.isFinite(raw.rotate)) {
    out.rotate = Math.round(clamp(raw.rotate, -180, 180));
  }
  if (typeof raw.hueRotate === 'number' && Number.isFinite(raw.hueRotate)) {
    out.hueRotate = Math.round(clamp(raw.hueRotate, -180, 180));
  }
  if (typeof raw.brightness === 'number' && Number.isFinite(raw.brightness)) {
    out.brightness = Math.round(clamp(raw.brightness, 0.2, 2.0) * 100) / 100;
  }
  if (typeof raw.saturate === 'number' && Number.isFinite(raw.saturate)) {
    out.saturate = Math.round(clamp(raw.saturate, 0, 2.5) * 100) / 100;
  }
  if (typeof raw.blur === 'number' && Number.isFinite(raw.blur)) {
    out.blur = Math.round(clamp(raw.blur, 0, 24) * 10) / 10;
  }
  return out;
}

export interface CreateStandaloneWidgetInput {
  id?: string;
  name: string;
  description?: string;
  enabled?: boolean;
  locked?: boolean;
  trackCursor?: boolean;
  kind: StandaloneWidgetKind;
  anchor?: StandaloneWidgetAnchor;
  scope?: StandaloneWidgetScope;
  visibility?: Partial<StandaloneWidgetVisibility>;
  contextOverrides?: StandaloneWidgetContextOverrides | null;
  transform?: Partial<StandaloneWidgetTransform>;
  svg?: string;
  imageBuffer?: Buffer;
  imageMime?: string;
  imageName?: string;
  gradient?: string;
  fit?: 'cover' | 'contain' | 'fill';
  rendering?: 'auto' | 'pixelated';
  fx?: StandaloneWidgetFx;
  tint?: string;
  text?: string;
  icon?: string;
  accentColor?: string;
}

export interface UpdateStandaloneWidgetInput {
  name?: string;
  description?: string;
  enabled?: boolean;
  locked?: boolean;
  trackCursor?: boolean;
  anchor?: StandaloneWidgetAnchor;
  scope?: StandaloneWidgetScope;
  visibility?: Partial<StandaloneWidgetVisibility>;
  contextOverrides?: StandaloneWidgetContextOverrides | null;
  transform?: Partial<StandaloneWidgetTransform>;
  svg?: string;
  gradient?: string | null;
  fit?: 'cover' | 'contain' | 'fill';
  rendering?: 'auto' | 'pixelated';
  fx?: StandaloneWidgetFx;
  tint?: string | null;
  text?: string;
  icon?: string;
  accentColor?: string | null;
}

/**
 * Persistent store for standalone custom widgets, completely decoupled from themes.
 * Widgets survive theme switches, resets, and theme deletion.
 */
export class StandaloneWidgetStore {
  readonly rootDir: string;
  readonly assetsDir: string;
  private readonly filePath: string;
  private widgets: StandaloneWidget[] | null = null;

  constructor(devxDir: string) {
    this.rootDir = path.join(devxDir, 'workspace-widgets');
    this.assetsDir = path.join(this.rootDir, 'assets');
    this.filePath = path.join(this.rootDir, 'widgets.json');
  }

  private ensureLoaded(): StandaloneWidget[] {
    if (this.widgets) return this.widgets;
    const raw = readJsonSafe<{ widgets?: StandaloneWidget[] } | StandaloneWidget[]>(this.filePath);
    if (Array.isArray(raw)) {
      this.widgets = raw;
    } else if (raw && Array.isArray(raw.widgets)) {
      this.widgets = raw.widgets;
    } else {
      this.widgets = [];
    }
    return this.widgets;
  }

  private save(list: StandaloneWidget[]): void {
    this.widgets = list;
    writeJsonAtomic(this.filePath, { version: 1, widgets: list });
  }

  private writeAsset(buf: Buffer, ext: string, nameHint: string): string {
    const cleanExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
    if (!EXT_TO_MIME[cleanExt]) {
      throw new Error(`Unsupported widget asset extension: ${cleanExt}`);
    }
    const maxBytes = cleanExt === '.svg' ? MAX_SVG_BYTES : MAX_RASTER_BYTES;
    if (buf.length > maxBytes) {
      throw new Error(`Widget asset too large (${Math.round(buf.length / 1024)} KiB > ${Math.round(maxBytes / 1024)} KiB)`);
    }
    let dataToWrite = buf;
    if (cleanExt === '.svg') {
      const check = validateSvgContent(buf.toString('utf8'));
      if (!check.ok) throw new Error(check.error);
      dataToWrite = Buffer.from(check.svg, 'utf8');
    }
    const base = path
      .basename(nameHint || 'widget', path.extname(nameHint || ''))
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28) || 'widget';
    const fileName = `${base}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}${cleanExt}`;
    fs.mkdirSync(this.assetsDir, { recursive: true });
    fs.writeFileSync(path.join(this.assetsDir, fileName), dataToWrite);
    return fileName;
  }

  private resolveAssetPath(fileName: string): string | null {
    const safe = path.basename(fileName);
    if (!safe || safe !== fileName || safe.includes('..')) return null;
    const full = path.join(this.assetsDir, safe);
    if (!fs.existsSync(full)) return null;
    return full;
  }

  private cleanupUnusedAsset(fileName: string | undefined, list: StandaloneWidget[]): void {
    if (!fileName) return;
    if (list.some((w) => w.asset === fileName)) return;
    const full = this.resolveAssetPath(fileName);
    if (full) {
      try { fs.unlinkSync(full); } catch {}
    }
  }

  getPayload(): StandaloneWidgetPayload {
    const widgets = this.ensureLoaded();
    const resolvedAssets: Record<string, string> = {};
    const resolvedSvgs: Record<string, string> = {};
    for (const w of widgets) {
      if (!w.asset) continue;
      const full = this.resolveAssetPath(w.asset);
      if (!full) continue;
      const ext = path.extname(full).toLowerCase();
      const mime = EXT_TO_MIME[ext];
      if (!mime) continue;
      try {
        const buf = fs.readFileSync(full);
        if (!resolvedAssets[w.asset]) {
          resolvedAssets[w.asset] = `data:${mime};base64,${buf.toString('base64')}`;
        }
        if (w.kind === 'svg' && w.trackCursor && !resolvedSvgs[w.asset]) {
          const check = validateSvgContent(buf.toString('utf8'));
          if (check.ok) {
            resolvedSvgs[w.asset] = check.svg;
          }
        }
      } catch {}
    }
    return {
      widgets: widgets.map((w) => ({ ...w, transform: { ...w.transform } })),
      resolvedAssets,
      ...(Object.keys(resolvedSvgs).length > 0 ? { resolvedSvgs } : {}),
    };
  }

  getById(id: string): StandaloneWidget | null {
    const widgets = this.ensureLoaded();
    return widgets.find((w) => w.id === id) ?? null;
  }

  create(input: CreateStandaloneWidgetInput): StandaloneWidget {
    const list = [...this.ensureLoaded()];
    if (list.length >= MAX_WIDGETS) {
      throw new Error(`Maximum number of standalone widgets reached (${MAX_WIDGETS}).`);
    }
    if (!ALLOWED_KINDS.has(input.kind)) {
      throw new Error(`Invalid widget kind "${input.kind}". Allowed: ${Array.from(ALLOWED_KINDS).join(', ')}`);
    }
    const anchor: StandaloneWidgetAnchor =
      input.anchor && ALLOWED_ANCHORS.has(input.anchor) ? input.anchor : 'composer';
    const scope: StandaloneWidgetScope =
      input.scope && ALLOWED_SCOPES.has(input.scope) ? input.scope : 'all';
    const name = String(input.name || '').trim().slice(0, 80) || 'Виджет';

    let id = sanitizeId(input.id || name, 'wdg');
    if (list.some((w) => w.id === id)) {
      id = `${id.slice(0, 38)}-${crypto.randomBytes(2).toString('hex')}`;
    }

    let asset: string | undefined;
    if (input.kind === 'svg') {
      if (!input.svg || typeof input.svg !== 'string') {
        throw new Error('SVG widget requires "svg" content.');
      }
      asset = this.writeAsset(Buffer.from(input.svg, 'utf8'), '.svg', id);
    } else if (input.kind === 'image') {
      if (!input.imageBuffer || input.imageBuffer.length === 0) {
        throw new Error('Image widget requires image data.');
      }
      const ext =
        (input.imageMime && MIME_TO_EXT[input.imageMime.toLowerCase()]) ||
        path.extname(input.imageName || '').toLowerCase() ||
        '.png';
      asset = this.writeAsset(input.imageBuffer, ext, input.imageName || id);
    }

    const now = Date.now();
    const widget: StandaloneWidget = {
      id,
      name,
      ...(input.description ? { description: String(input.description).trim().slice(0, 240) } : {}),
      enabled: input.enabled !== false,
      ...(input.locked ? { locked: true } : {}),
      ...(input.trackCursor ? { trackCursor: true } : {}),
      kind: input.kind,
      anchor,
      scope,
      visibility: sanitizeVisibility(input.visibility, undefined, scope),
      transform: sanitizeTransform(input.transform, undefined, anchor),
      ...(asset ? { asset } : {}),
      ...(input.kind === 'gradient' && input.gradient ? { gradient: sanitizeGradient(input.gradient) } : {}),
      ...(input.fit === 'cover' || input.fit === 'contain' || input.fit === 'fill' ? { fit: input.fit } : {}),
      ...(input.rendering === 'auto' || input.rendering === 'pixelated' ? { rendering: input.rendering } : {}),
      ...(input.kind === 'particles' && input.fx && ALLOWED_FX.has(input.fx) ? { fx: input.fx } : {}),
      ...(input.tint ? { tint: sanitizeColor(input.tint) } : {}),
      ...(input.text !== undefined ? { text: String(input.text).slice(0, 200) } : {}),
      ...(input.icon !== undefined ? { icon: String(input.icon).slice(0, 16) } : {}),
      ...(input.accentColor ? { accentColor: sanitizeColor(input.accentColor) } : {}),
      createdAt: now,
      updatedAt: now,
    };

    if (input.kind === 'gradient' && !widget.gradient) {
      throw new Error('Gradient widget requires a valid CSS gradient.');
    }
    if (input.kind === 'particles' && !widget.fx) {
      widget.fx = 'snowfall';
    }

    list.push(widget);
    this.save(list);
    return widget;
  }

  update(id: string, patch: UpdateStandaloneWidgetInput): StandaloneWidget {
    const list = [...this.ensureLoaded()];
    const idx = list.findIndex((w) => w.id === id);
    if (idx === -1) throw new Error(`Widget "${id}" not found.`);
    const prev = list[idx];
    const nextAnchor =
      patch.anchor && ALLOWED_ANCHORS.has(patch.anchor) ? patch.anchor : prev.anchor;
    const next: StandaloneWidget = {
      ...prev,
      anchor: nextAnchor,
      transform: sanitizeTransform(patch.transform, prev.transform, nextAnchor),
      updatedAt: Date.now(),
    };

    if (typeof patch.name === 'string' && patch.name.trim()) {
      next.name = patch.name.trim().slice(0, 80);
    }
    if (typeof patch.description === 'string') {
      next.description = patch.description.trim().slice(0, 240) || undefined;
    }
    if (typeof patch.enabled === 'boolean') {
      next.enabled = patch.enabled;
    }
    if (typeof patch.locked === 'boolean') {
      next.locked = patch.locked;
    }
    if (typeof patch.trackCursor === 'boolean') {
      next.trackCursor = patch.trackCursor;
    }
    if (patch.scope && ALLOWED_SCOPES.has(patch.scope)) {
      next.scope = patch.scope;
    }
    if (patch.visibility && typeof patch.visibility === 'object') {
      next.visibility = sanitizeVisibility(patch.visibility, prev.visibility, next.scope ?? prev.scope ?? 'all');
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'contextOverrides')) {
      const sanitized = sanitizeContextOverrides(patch.contextOverrides, prev.contextOverrides, next.anchor);
      if (sanitized) next.contextOverrides = sanitized;
      else delete next.contextOverrides;
    }
    if (typeof patch.svg === 'string' && prev.kind === 'svg') {
      const oldAsset = prev.asset;
      next.asset = this.writeAsset(Buffer.from(patch.svg, 'utf8'), '.svg', prev.id);
      list[idx] = next;
      this.cleanupUnusedAsset(oldAsset, list);
    }
    if (patch.gradient === null) {
      delete next.gradient;
    } else if (typeof patch.gradient === 'string') {
      const g = sanitizeGradient(patch.gradient);
      if (g) next.gradient = g;
    }
    if (patch.fit === 'cover' || patch.fit === 'contain' || patch.fit === 'fill') {
      next.fit = patch.fit;
    }
    if (patch.rendering === 'auto' || patch.rendering === 'pixelated') {
      next.rendering = patch.rendering;
    }
    if (patch.fx && ALLOWED_FX.has(patch.fx)) {
      next.fx = patch.fx;
    }
    if (patch.tint === null) {
      delete next.tint;
    } else if (typeof patch.tint === 'string') {
      const c = sanitizeColor(patch.tint);
      if (c) next.tint = c;
    }
    if (typeof patch.text === 'string') {
      next.text = patch.text.slice(0, 200);
    }
    if (typeof patch.icon === 'string') {
      next.icon = patch.icon.slice(0, 16);
    }
    if (patch.accentColor === null) {
      delete next.accentColor;
    } else if (typeof patch.accentColor === 'string') {
      const c = sanitizeColor(patch.accentColor);
      if (c) next.accentColor = c;
    }

    list[idx] = next;
    this.save(list);
    return next;
  }

  toggle(id: string, enabled?: boolean): StandaloneWidget {
    const cur = this.getById(id);
    if (!cur) throw new Error(`Widget "${id}" not found.`);
    return this.update(id, { enabled: typeof enabled === 'boolean' ? enabled : !cur.enabled });
  }

  getSvg(id: string): string {
    const cur = this.getById(id);
    if (!cur) throw new Error(`Widget "${id}" not found.`);
    if (cur.kind !== 'svg' || !cur.asset) {
      throw new Error(`Widget "${id}" is not an SVG widget.`);
    }
    const full = this.resolveAssetPath(cur.asset);
    if (!full) throw new Error(`SVG asset for widget "${id}" not found.`);
    return fs.readFileSync(full, 'utf8');
  }

  patchSvg(
    id: string,
    edits: Array<{ target: string; replacement: string }>,
  ): { widget: StandaloneWidget; svg: string; applied: number } {
    if (!Array.isArray(edits) || edits.length === 0) {
      throw new Error('patch_svg requires at least one { target, replacement } edit.');
    }
    let svg = this.getSvg(id);
    let applied = 0;
    for (const edit of edits) {
      const target = typeof edit?.target === 'string' ? edit.target : '';
      const replacement = typeof edit?.replacement === 'string' ? edit.replacement : '';
      if (!target) throw new Error('patch_svg edit requires a non-empty "target" string.');
      if (!svg.includes(target)) {
        throw new Error(`patch_svg target not found in widget "${id}": ${target.slice(0, 80)}`);
      }
      svg = svg.split(target).join(replacement);
      applied += 1;
    }
    const check = validateSvgContent(svg);
    if (!check.ok) throw new Error(check.error);
    const widget = this.update(id, { svg: check.svg });
    return { widget, svg: check.svg, applied };
  }

  duplicate(id: string): StandaloneWidget {
    const cur = this.getById(id);
    if (!cur) throw new Error(`Widget "${id}" not found.`);
    const pkg = this.exportPackage(id);
    pkg.widget = {
      ...pkg.widget,
      id: `${cur.id.slice(0, 36)}-copy`,
      name: `${cur.name} (копия)`.slice(0, 80),
      locked: false,
      transform: {
        ...pkg.widget.transform,
        x: (pkg.widget.transform.x ?? 0) + 20,
        y: (pkg.widget.transform.y ?? 0) + 20,
      },
    };
    return this.importPackage(pkg);
  }

  remove(id: string): StandaloneWidget {
    const list = [...this.ensureLoaded()];
    const idx = list.findIndex((w) => w.id === id);
    if (idx === -1) throw new Error(`Widget "${id}" not found.`);
    const [removed] = list.splice(idx, 1);
    this.save(list);
    this.cleanupUnusedAsset(removed.asset, list);
    return removed;
  }

  exportPackage(id: string): StandaloneWidgetPackage {
    const w = this.getById(id);
    if (!w) throw new Error(`Widget "${id}" not found.`);
    const { asset: assetName, createdAt: _c, updatedAt: _u, ...rest } = w;
    const pkg: StandaloneWidgetPackage = {
      format: 'devx-widget-v1',
      widget: rest,
    };
    if (assetName) {
      const full = this.resolveAssetPath(assetName);
      if (full) {
        const ext = path.extname(full).toLowerCase();
        const mime = EXT_TO_MIME[ext];
        if (mime) {
          const buf = fs.readFileSync(full);
          pkg.asset = { mime, ext, base64: buf.toString('base64') };
        }
      }
    }
    return pkg;
  }

  importPackage(rawPkg: unknown): StandaloneWidget {
    if (!rawPkg || typeof rawPkg !== 'object') {
      throw new Error('Неверный формат файла виджета (.devx-widget.json)');
    }
    const pkg = rawPkg as StandaloneWidgetPackage;
    if (pkg.format !== 'devx-widget-v1' || !pkg.widget || typeof pkg.widget !== 'object') {
      throw new Error('Неверный формат файла виджета (ожидался devx-widget-v1)');
    }
    const w = pkg.widget;
    const input: CreateStandaloneWidgetInput = {
      id: w.id,
      name: w.name || 'Импортированный виджет',
      description: w.description,
      enabled: w.enabled !== false,
      locked: w.locked === true,
      trackCursor: w.trackCursor === true,
      kind: w.kind,
      anchor: w.anchor,
      scope: w.scope,
      visibility: w.visibility,
      ...(w.contextOverrides ? { contextOverrides: sanitizeContextOverrides(w.contextOverrides, undefined, w.anchor) } : {}),
      transform: w.transform,
      gradient: w.gradient,
      fit: w.fit,
      rendering: w.rendering,
      fx: w.fx,
      tint: w.tint,
      text: w.text,
      icon: w.icon,
      accentColor: w.accentColor,
    };
    if (pkg.asset?.base64) {
      const buf = Buffer.from(pkg.asset.base64, 'base64');
      if (w.kind === 'svg' || pkg.asset.mime === 'image/svg+xml' || pkg.asset.ext === '.svg') {
        input.svg = buf.toString('utf8');
      } else {
        input.imageBuffer = buf;
        input.imageMime = pkg.asset.mime;
        input.imageName = `${w.id || 'widget'}${pkg.asset.ext || '.png'}`;
      }
    }
    return this.create(input);
  }
}
