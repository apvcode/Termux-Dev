import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { renameSyncRetry } from '../core/atomic-file.js';

export type WorkspaceThemeMode = 'dark' | 'light';

export const BUILTIN_THEME_IDS = [
  'system',
  'black',
  'gray',
  'light',
  'midnight',
  'forest',
  'dusk',
  'ember',
  'ocean',
  'paper',
  'sakura',
  'mint',
] as const;

export type BuiltinThemeId = (typeof BUILTIN_THEME_IDS)[number];

export const BUILTIN_THEME_LABELS: Record<BuiltinThemeId, string> = {
  system: 'Системная',
  black: 'OLED Black',
  gray: 'Тёмно-серая',
  light: 'Светлая',
  midnight: 'Полночь',
  forest: 'Лес',
  dusk: 'Сумерки',
  ember: 'Угли',
  ocean: 'Океан',
  paper: 'Бумага',
  sakura: 'Сакура',
  mint: 'Мята',
};

export function isBuiltinThemeId(id: string): id is BuiltinThemeId {
  return (BUILTIN_THEME_IDS as readonly string[]).includes(id);
}

export type WidgetSlot =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'above-composer'
  | 'composer-footer'
  | 'bottom-left'
  | 'bottom-right'
  | 'sidebar-footer';

export type WidgetKind =
  | 'context-meter'
  | 'token-counter'
  | 'model-pill'
  | 'session-stats'
  | 'clock-timer'
  | 'custom-banner';

export type WallpaperLayerKey =
  | 'home'
  | 'chat'
  | 'chatColumn'
  | 'composerCap'
  | 'composerSurface';

export const WALLPAPER_LAYER_KEYS: readonly WallpaperLayerKey[] = [
  'home',
  'chat',
  'chatColumn',
  'composerCap',
  'composerSurface',
] as const;

export type ComposerDecorPreset =
  | 'none'
  | 'snow-cap'
  | 'frost-glass'
  | 'snow-and-frost'
  | 'pixel-frame'
  | 'neon-edge'
  | 'sakura-petals';

export type AmbientFxKind =
  | 'none'
  | 'snow'
  | 'pixel-snow'
  | 'pixels'
  | 'bubbles'
  | 'grid'
  | 'stars'
  | 'rain'
  | 'sakura'
  | 'fireflies'
  | 'grain';

export type GreetingStyleKind =
  | 'auto'
  | 'pill'
  | 'glass-pill'
  | 'plain'
  | 'pixel-box'
  | 'hidden';

export type ComposerDecorFx =
  | 'none'
  | 'snowfall'
  | 'pixel-snowfall'
  | 'sparkles'
  | 'petals'
  | 'embers';

export interface WorkspaceComposerDecor {
  preset?: ComposerDecorPreset;
  opacity?: number;
  tint?: string;
  fx?: ComposerDecorFx;
  fxOpacity?: number;
}

export interface WallpaperLayer {
  asset?: string;
  gradient?: string;
  opacity?: number;
  blur?: number;
  dim?: number;
  fit?: 'cover' | 'contain' | 'tile';
  rendering?: 'auto' | 'pixelated';
  heightPx?: number;
  offsetYPx?: number;
}

export interface WorkspaceColorOverrides {
  bg?: string;
  drawer?: string;
  card?: string;
  cardInner?: string;
  outline?: string;
  text?: string;
  textSecondary?: string;
  textDisabled?: string;
  accent?: string;
  onAccent?: string;
  success?: string;
  warning?: string;
  danger?: string;
  userBubbleBg?: string;
  userBubbleText?: string;
  assistantSurface?: string;
  composerBg?: string;
  composerBorder?: string;
  glowChatA?: string;
  glowChatB?: string;
  glowAgentA?: string;
  glowAgentB?: string;
  glowRim?: string;
}

export interface WorkspaceTypography {
  uiFont?: string;
  chatFont?: string;
  monoFont?: string;
  greetingFont?: string;
  googleFonts?: string[];
  fontSizePx?: number;
  lineHeight?: number;
}

export interface WorkspaceLayout {
  chatMaxWidthPx?: number;
  bubbleRadiusPx?: number;
  composerRadiusPx?: number;
  composerMaxWidthPx?: number;
  homeComposerMaxWidthPx?: number;
  composerMinHeightPx?: number;
  sidebarWidthPx?: number;
  messageStyle?: 'default' | 'glass' | 'minimal' | 'transparent-ai';
  greetingText?: string;
  greetingSubtext?: string;
  greetingSizePx?: number;
  greetingStyle?: GreetingStyleKind;
  greetingBg?: string;
  greetingColor?: string;
  greetingBorder?: string;
  greetingRadiusPx?: number;
  homeBackdropFade?: 'none' | 'soft' | 'strong';
}

export interface WorkspaceEffects {
  glassMode?: 'off' | 'blur' | 'liquid';
  thinkingGlow?: boolean;
  idleCosmos?: boolean;
  ambientFx?: AmbientFxKind;
  ambientOpacity?: number;
  ambientColor?: string;
}

export interface WorkspaceWidget {
  id: string;
  kind: WidgetKind;
  slot: WidgetSlot;
  scope?: 'all' | 'chat' | 'agent';
  style?: 'pill' | 'bar' | 'card' | 'minimal';
  accentColor?: string;
  bgOpacity?: number;
  label?: string;
  text?: string;
  icon?: string;
  showCost?: boolean;
  showPercent?: boolean;
  warnAtPercent?: number;
  mode?: 'clock' | 'session' | 'pomodoro';
  enabled?: boolean;
}

export interface WorkspaceThemeConfig {
  baseTheme?: string;
  mode?: WorkspaceThemeMode;
  colors?: WorkspaceColorOverrides;
  wallpapers?: {
    home?: WallpaperLayer | null;
    chat?: WallpaperLayer | null;
    chatColumn?: WallpaperLayer | null;
    composerCap?: WallpaperLayer | null;
    composerSurface?: WallpaperLayer | null;
  };
  composerDecor?: WorkspaceComposerDecor;
  customCss?: string;
  typography?: WorkspaceTypography;
  layout?: WorkspaceLayout;
  effects?: WorkspaceEffects;
  widgets?: WorkspaceWidget[];
}

export type WorkspaceThemePatch = Partial<Omit<WorkspaceThemeConfig, 'composerDecor' | 'customCss'>> & {
  composerDecor?: WorkspaceComposerDecor | null;
  customCss?: string | null;
};

export interface ThemeHistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  config: WorkspaceThemeConfig;
  activePresetId?: string | null;
  activeCustomId?: string | null;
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
  mode: WorkspaceThemeMode;
  createdAt: number;
  updatedAt: number;
  config: WorkspaceThemeConfig;
  previewAssets?: Record<string, string>;
}

export interface ThemePackage {
  format: 'devx-theme-v1';
  id: string;
  name: string;
  description?: string;
  mode: WorkspaceThemeMode;
  config: WorkspaceThemeConfig;
  assets: Record<string, { mime: string; base64: string }>;
}

export interface WorkspaceThemeBackup {
  version: 1;
  state: WorkspaceThemeState;
  activeAssets: Record<string, { mime: string; base64: string }>;
  presets: ThemePackage[];
}

export interface ResolvedThemeStatePayload {
  state: WorkspaceThemeState;
  resolvedAssets: Record<string, string>;
}

const MAX_HISTORY = 15;
const MAX_RASTER_BYTES = 6 * 1024 * 1024; // 6 MiB
const MAX_SVG_BYTES = 512 * 1024; // 512 KiB

const ALLOWED_EXT_MIME: Record<string, string> = {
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

const VALID_SLOTS = new Set<WidgetSlot>([
  'top-left',
  'top-center',
  'top-right',
  'above-composer',
  'composer-footer',
  'bottom-left',
  'bottom-right',
  'sidebar-footer',
]);

const VALID_KINDS = new Set<WidgetKind>([
  'context-meter',
  'token-counter',
  'model-pill',
  'session-stats',
  'clock-timer',
  'custom-banner',
]);

const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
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

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function sanitizeId(raw: string, fallbackPrefix = 'theme'): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (cleaned && SAFE_ID_RE.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

export function validateSvgContent(svgText: string): { ok: true; svg: string } | { ok: false; error: string } {
  if (typeof svgText !== 'string') return { ok: false, error: 'SVG must be a string' };
  const trimmed = svgText.trim();
  const byteLen = Buffer.byteLength(trimmed, 'utf8');
  if (byteLen === 0) return { ok: false, error: 'SVG is empty' };
  if (byteLen > MAX_SVG_BYTES) return { ok: false, error: `SVG exceeds ${MAX_SVG_BYTES} bytes limit` };

  if (!/<svg[\s>]/i.test(trimmed)) {
    return { ok: false, error: 'Missing <svg> root element' };
  }
  if (/<!doctype/i.test(trimmed) || /<!entity/i.test(trimmed)) {
    return { ok: false, error: 'DTD / ENTITY declarations are forbidden in SVG wallpapers' };
  }
  if (/<script[\s>]/i.test(trimmed)) {
    return { ok: false, error: '<script> tags are forbidden in SVG wallpapers' };
  }
  if (/<foreignObject[\s>]/i.test(trimmed)) {
    return { ok: false, error: '<foreignObject> is forbidden in SVG wallpapers' };
  }
  if (/\son[a-z]+\s*=/i.test(trimmed)) {
    return { ok: false, error: 'Inline event handlers (on*=) are forbidden in SVG wallpapers' };
  }
  if (/javascript\s*:/i.test(trimmed)) {
    return { ok: false, error: 'javascript: URLs are forbidden in SVG wallpapers' };
  }

  let out = trimmed;
  if (!/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(out)) {
    out = out.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return { ok: true, svg: out };
}

export function sanitizeColor(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (!s) return undefined;
  if (s.length > 160) return undefined;
  if (/[;{}<>]|url\s*\(/i.test(s)) return undefined;
  // Allow hex, rgb/rgba, hsl/hsla, oklch/oklab, color-mix, css vars, and basic keywords
  if (
    /^#[0-9a-fA-F]{3,8}$/.test(s) ||
    /^(rgba?|hsla?|oklch|oklab|color-mix)\([^;{}<>]+\)$/i.test(s) ||
    /^var\(--[a-z0-9-]+\)$/i.test(s) ||
    /^(transparent|white|black)$/i.test(s)
  ) {
    return s;
  }
  return undefined;
}

const VALID_COLOR_KEYS = new Set([
  'bg', 'drawer', 'card', 'cardInner', 'outline',
  'text', 'textSecondary', 'textDisabled',
  'accent', 'onAccent', 'success', 'warning', 'danger',
  'userBubbleBg', 'userBubbleText', 'assistantSurface',
  'composerBg', 'composerBorder',
  'glowChatA', 'glowChatB', 'glowAgentA', 'glowAgentB', 'glowRim',
]);

export function sanitizeGradient(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (!s || s.length > 800) return undefined;
  if (/[;{}<>]|url\s*\(|expression\s*\(/i.test(s)) return undefined;
  return s;
}

const VALID_COMPOSER_DECOR_PRESETS = new Set<ComposerDecorPreset>([
  'none',
  'snow-cap',
  'frost-glass',
  'snow-and-frost',
  'pixel-frame',
  'neon-edge',
  'sakura-petals',
]);

const VALID_COMPOSER_DECOR_FX = new Set<ComposerDecorFx>([
  'none',
  'snowfall',
  'pixel-snowfall',
  'sparkles',
  'petals',
  'embers',
]);

const VALID_AMBIENT_FX = new Set<AmbientFxKind>([
  'none',
  'snow',
  'pixel-snow',
  'pixels',
  'bubbles',
  'grid',
  'stars',
  'rain',
  'sakura',
  'fireflies',
  'grain',
]);

const VALID_GREETING_STYLES = new Set<GreetingStyleKind>([
  'auto',
  'pill',
  'glass-pill',
  'plain',
  'pixel-box',
  'hidden',
]);

const GOOGLE_FONT_RE = /^[a-zA-Z0-9][a-zA-Z0-9\s\-]{0,47}$/;
const MAX_CUSTOM_CSS_BYTES = 16 * 1024; // 16 KiB

export function sanitizeGoogleFonts(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const clean = entry.trim().replace(/\s+/g, ' ');
    if (GOOGLE_FONT_RE.test(clean) && !out.includes(clean)) {
      out.push(clean);
      if (out.length >= 4) break;
    }
  }
  return out.length > 0 ? out : undefined;
}

export function sanitizeCustomCss(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  if (Buffer.byteLength(s, 'utf8') > MAX_CUSTOM_CSS_BYTES) return undefined;
  if (/<\/style|<script/i.test(s)) return undefined;
  const stripped = s.replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutFragmentUrls = stripped.replace(/url\s*\(\s*(['"]?)#[a-zA-Z0-9_-]+\1\s*\)/gi, '');
  if (/@import\b|url\s*\(|expression\s*\(|javascript\s*:|behavior\s*:|-moz-binding/i.test(withoutFragmentUrls)) {
    return undefined;
  }
  return s;
}

function sanitizeFont(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (!s || s.length > 160) return undefined;
  if (/[;{}<>]|url\s*\(/i.test(s)) return undefined;
  return s;
}

function sanitizeLayer(raw: unknown): WallpaperLayer | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, any>;
  const out: WallpaperLayer = {};
  if (typeof obj.asset === 'string' && obj.asset.trim()) out.asset = obj.asset.trim();
  const grad = sanitizeGradient(obj.gradient);
  if (grad) out.gradient = grad;
  if (typeof obj.opacity === 'number') out.opacity = clamp(obj.opacity, 0, 1);
  if (typeof obj.blur === 'number') out.blur = clamp(obj.blur, 0, 48);
  if (typeof obj.dim === 'number') out.dim = clamp(obj.dim, 0, 0.92);
  if (obj.fit === 'cover' || obj.fit === 'contain' || obj.fit === 'tile') out.fit = obj.fit;
  if (obj.rendering === 'auto' || obj.rendering === 'pixelated') out.rendering = obj.rendering;
  if (typeof obj.heightPx === 'number') out.heightPx = clamp(obj.heightPx, 12, 240);
  if (typeof obj.offsetYPx === 'number') out.offsetYPx = clamp(obj.offsetYPx, -160, 80);
  return out;
}

function sanitizeWidget(raw: unknown): WorkspaceWidget | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, any>;
  const kind = o.kind as WidgetKind;
  const slot = o.slot as WidgetSlot;
  if (!VALID_KINDS.has(kind) || !VALID_SLOTS.has(slot)) return null;
  const id = typeof o.id === 'string' && o.id.trim()
    ? sanitizeId(o.id.trim(), 'w')
    : `w-${kind}-${crypto.randomBytes(3).toString('hex')}`;
  const widget: WorkspaceWidget = { id, kind, slot };
  if (o.scope === 'all' || o.scope === 'chat' || o.scope === 'agent') widget.scope = o.scope;
  if (o.style === 'pill' || o.style === 'bar' || o.style === 'card' || o.style === 'minimal') widget.style = o.style;
  const acc = sanitizeColor(o.accentColor);
  if (acc) widget.accentColor = acc;
  if (typeof o.bgOpacity === 'number') widget.bgOpacity = clamp(o.bgOpacity, 0, 1);
  if (typeof o.label === 'string') widget.label = o.label.slice(0, 80);
  if (typeof o.text === 'string') widget.text = o.text.slice(0, 200);
  if (typeof o.icon === 'string') widget.icon = o.icon.slice(0, 16);
  if (typeof o.showCost === 'boolean') widget.showCost = o.showCost;
  if (typeof o.showPercent === 'boolean') widget.showPercent = o.showPercent;
  if (typeof o.warnAtPercent === 'number') widget.warnAtPercent = clamp(o.warnAtPercent, 10, 99);
  if (o.mode === 'clock' || o.mode === 'session' || o.mode === 'pomodoro') widget.mode = o.mode;
  if (typeof o.enabled === 'boolean') widget.enabled = o.enabled;
  return widget;
}

export function mergeThemeConfig(
  base: WorkspaceThemeConfig,
  patch: WorkspaceThemePatch,
  warningsOut?: string[],
): WorkspaceThemeConfig {
  const next: WorkspaceThemeConfig = { ...base };
  const warn = (msg: string) => {
    if (warningsOut) warningsOut.push(msg);
  };

  if (typeof patch.baseTheme === 'string' && patch.baseTheme.trim()) {
    const candidate = patch.baseTheme.trim().toLowerCase();
    if (isBuiltinThemeId(candidate)) {
      next.baseTheme = candidate;
    } else {
      warn(`Unknown baseTheme "${patch.baseTheme.trim()}". Valid built-in IDs: ${BUILTIN_THEME_IDS.join(', ')}`);
    }
  }
  if (patch.mode === 'dark' || patch.mode === 'light') {
    next.mode = patch.mode;
  } else if (patch.mode !== undefined && (patch.mode as any) !== null && (patch.mode as any) !== '') {
    warn(`Rejected invalid mode "${String(patch.mode).slice(0, 40)}". Valid: dark, light`);
  }

  if (patch.colors && typeof patch.colors === 'object') {
    const merged: WorkspaceColorOverrides = { ...(base.colors ?? {}) };
    for (const [k, v] of Object.entries(patch.colors)) {
      if (!VALID_COLOR_KEYS.has(k)) {
        warn(`Unknown color key "${k}". Valid keys: ${Array.from(VALID_COLOR_KEYS).join(', ')}`);
        continue;
      }
      if (v === null || v === '') {
        delete (merged as any)[k];
      } else {
        const clean = sanitizeColor(v);
        if (clean) (merged as any)[k] = clean;
        else warn(`Rejected invalid color for "${k}": ${String(v).slice(0, 60)}`);
      }
    }
    next.colors = Object.keys(merged).length > 0 ? merged : undefined;
  }

  if (patch.wallpapers && typeof patch.wallpapers === 'object') {
    const merged: NonNullable<WorkspaceThemeConfig['wallpapers']> = { ...(base.wallpapers ?? {}) };
    for (const layerKey of WALLPAPER_LAYER_KEYS) {
      if (Object.prototype.hasOwnProperty.call(patch.wallpapers, layerKey)) {
        const rawLayer = patch.wallpapers[layerKey];
        if (rawLayer === null) {
          merged[layerKey] = null;
        } else if (rawLayer && typeof rawLayer === 'object') {
          const prevLayer = merged[layerKey] && typeof merged[layerKey] === 'object' ? merged[layerKey]! : {};
          const rawObj = rawLayer as Record<string, any>;
          if (typeof rawObj.gradient === 'string' && rawObj.gradient.trim() && !sanitizeGradient(rawObj.gradient)) {
            warn(`Rejected invalid gradient for wallpaper layer "${layerKey}"`);
          }
          const cleanPatch = sanitizeLayer(rawLayer);
          if (cleanPatch && typeof cleanPatch === 'object') {
            const combined: WallpaperLayer = { ...prevLayer, ...cleanPatch };
            // Clear individual wallpaper layer properties when explicitly passed null (or empty string for asset/gradient)
            if (rawObj.asset === null || rawObj.asset === '') delete combined.asset;
            if (rawObj.gradient === null || rawObj.gradient === '') delete combined.gradient;
            for (const prop of ['opacity', 'blur', 'dim', 'fit', 'rendering', 'heightPx', 'offsetYPx'] as const) {
              if (rawObj[prop] === null) delete (combined as any)[prop];
            }
            merged[layerKey] = combined;
          }
        }
      }
    }
    next.wallpapers = merged;
  }

  if (patch.composerDecor === null) {
    delete next.composerDecor;
  } else if (patch.composerDecor && typeof patch.composerDecor === 'object') {
    const d: WorkspaceComposerDecor = { ...(base.composerDecor ?? {}) };
    const pd = patch.composerDecor;
    if (typeof pd.preset === 'string' && VALID_COMPOSER_DECOR_PRESETS.has(pd.preset as ComposerDecorPreset)) {
      d.preset = pd.preset as ComposerDecorPreset;
    } else if ((pd as any).preset === null) {
      delete d.preset;
    } else if (pd.preset !== undefined && (pd as any).preset !== '') {
      warn(`Rejected invalid enum value for "composerDecor.preset": ${String(pd.preset).slice(0, 60)}`);
    }
    if (typeof pd.opacity === 'number') d.opacity = clamp(pd.opacity, 0, 1);
    else if ((pd as any).opacity === null) delete d.opacity;
    if (typeof pd.fx === 'string' && VALID_COMPOSER_DECOR_FX.has(pd.fx as ComposerDecorFx)) {
      d.fx = pd.fx as ComposerDecorFx;
    } else if ((pd as any).fx === null) {
      delete d.fx;
    } else if (pd.fx !== undefined && (pd as any).fx !== '') {
      warn(`Rejected invalid enum value for "composerDecor.fx": ${String(pd.fx).slice(0, 60)}`);
    }
    if (typeof pd.fxOpacity === 'number') d.fxOpacity = clamp(pd.fxOpacity, 0, 1);
    else if ((pd as any).fxOpacity === null) delete d.fxOpacity;
    if ((pd as any).tint === null || (pd as any).tint === '') delete d.tint;
    else if (pd.tint !== undefined) {
      const tint = sanitizeColor(pd.tint);
      if (tint) d.tint = tint;
      else warn(`Rejected invalid color for "composerDecor.tint": ${String(pd.tint).slice(0, 60)}`);
    }
    next.composerDecor = Object.keys(d).length > 0 ? d : undefined;
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'customCss')) {
    if (patch.customCss === null || patch.customCss === '') {
      delete next.customCss;
    } else {
      const css = sanitizeCustomCss(patch.customCss);
      if (css) next.customCss = css;
      else warn('Rejected customCss (exceeds 16 KiB or contains forbidden token like @import, external url(), expression(), javascript:, behavior:, -moz-binding, </style, or <script)');
    }
  }

  if (patch.typography && typeof patch.typography === 'object') {
    const t: WorkspaceTypography = { ...(base.typography ?? {}) };
    const pt = patch.typography;
    if (pt.uiFont === null || pt.uiFont === '') delete t.uiFont;
    else if (pt.uiFont !== undefined) {
      const f = sanitizeFont(pt.uiFont);
      if (f) t.uiFont = f;
      else warn(`Rejected invalid font for "typography.uiFont": ${String(pt.uiFont).slice(0, 60)}`);
    }
    if (pt.chatFont === null || pt.chatFont === '') delete t.chatFont;
    else if (pt.chatFont !== undefined) {
      const f = sanitizeFont(pt.chatFont);
      if (f) t.chatFont = f;
      else warn(`Rejected invalid font for "typography.chatFont": ${String(pt.chatFont).slice(0, 60)}`);
    }
    if (pt.monoFont === null || pt.monoFont === '') delete t.monoFont;
    else if (pt.monoFont !== undefined) {
      const f = sanitizeFont(pt.monoFont);
      if (f) t.monoFont = f;
      else warn(`Rejected invalid font for "typography.monoFont": ${String(pt.monoFont).slice(0, 60)}`);
    }
    if ((pt as any).greetingFont === null || (pt as any).greetingFont === '') delete t.greetingFont;
    else if (pt.greetingFont !== undefined) {
      const f = sanitizeFont(pt.greetingFont);
      if (f) t.greetingFont = f;
      else warn(`Rejected invalid font for "typography.greetingFont": ${String(pt.greetingFont).slice(0, 60)}`);
    }
    if ((pt as any).googleFonts === null) {
      delete t.googleFonts;
    } else if (Array.isArray(pt.googleFonts)) {
      const gf = sanitizeGoogleFonts(pt.googleFonts);
      if (pt.googleFonts.length > 0 && (!gf || gf.length < pt.googleFonts.length)) {
        warn('Some typography.googleFonts entries were rejected (allowed: alphanumeric, spaces, hyphens; max 4)');
      }
      if (gf) t.googleFonts = gf;
      else delete t.googleFonts;
    }
    if (typeof pt.fontSizePx === 'number') t.fontSizePx = clamp(pt.fontSizePx, 12, 22);
    else if ((pt as any).fontSizePx === null) delete t.fontSizePx;
    if (typeof pt.lineHeight === 'number') t.lineHeight = clamp(pt.lineHeight, 1.2, 2.2);
    else if ((pt as any).lineHeight === null) delete t.lineHeight;
    next.typography = Object.keys(t).length > 0 ? t : undefined;
  }

  if (patch.layout && typeof patch.layout === 'object') {
    const l: WorkspaceLayout = { ...(base.layout ?? {}) };
    const pl = patch.layout;
    if (typeof pl.chatMaxWidthPx === 'number') l.chatMaxWidthPx = clamp(pl.chatMaxWidthPx, 520, 1600);
    else if ((pl as any).chatMaxWidthPx === null) delete l.chatMaxWidthPx;
    if (typeof pl.bubbleRadiusPx === 'number') l.bubbleRadiusPx = clamp(pl.bubbleRadiusPx, 0, 32);
    else if ((pl as any).bubbleRadiusPx === null) delete l.bubbleRadiusPx;
    if (typeof pl.composerRadiusPx === 'number') l.composerRadiusPx = clamp(pl.composerRadiusPx, 0, 36);
    else if ((pl as any).composerRadiusPx === null) delete l.composerRadiusPx;
    if (typeof pl.composerMaxWidthPx === 'number') l.composerMaxWidthPx = clamp(pl.composerMaxWidthPx, 460, 1280);
    else if ((pl as any).composerMaxWidthPx === null) delete l.composerMaxWidthPx;
    if (typeof pl.homeComposerMaxWidthPx === 'number') l.homeComposerMaxWidthPx = clamp(pl.homeComposerMaxWidthPx, 460, 1280);
    else if ((pl as any).homeComposerMaxWidthPx === null) delete l.homeComposerMaxWidthPx;
    if (typeof pl.composerMinHeightPx === 'number') l.composerMinHeightPx = clamp(pl.composerMinHeightPx, 44, 150);
    else if ((pl as any).composerMinHeightPx === null) delete l.composerMinHeightPx;
    if (typeof pl.sidebarWidthPx === 'number') l.sidebarWidthPx = clamp(pl.sidebarWidthPx, 200, 340);
    else if ((pl as any).sidebarWidthPx === null) delete l.sidebarWidthPx;
    if (pl.messageStyle === 'default' || pl.messageStyle === 'glass' || pl.messageStyle === 'minimal' || pl.messageStyle === 'transparent-ai') {
      l.messageStyle = pl.messageStyle;
    } else if ((pl as any).messageStyle === null) {
      delete l.messageStyle;
    } else if (pl.messageStyle !== undefined && (pl as any).messageStyle !== '') {
      warn(`Rejected invalid enum value for "layout.messageStyle": ${String(pl.messageStyle).slice(0, 60)}`);
    }
    if (typeof pl.greetingText === 'string') l.greetingText = pl.greetingText.slice(0, 120);
    else if ((pl as any).greetingText === null) delete l.greetingText;
    if (typeof pl.greetingSubtext === 'string') l.greetingSubtext = pl.greetingSubtext.slice(0, 160);
    else if ((pl as any).greetingSubtext === null) delete l.greetingSubtext;
    if (typeof pl.greetingSizePx === 'number') l.greetingSizePx = clamp(pl.greetingSizePx, 16, 64);
    else if ((pl as any).greetingSizePx === null) delete l.greetingSizePx;
    if (typeof pl.greetingStyle === 'string' && VALID_GREETING_STYLES.has(pl.greetingStyle as GreetingStyleKind)) {
      l.greetingStyle = pl.greetingStyle as GreetingStyleKind;
    } else if ((pl as any).greetingStyle === null) {
      delete l.greetingStyle;
    } else if (pl.greetingStyle !== undefined && (pl as any).greetingStyle !== '') {
      warn(`Rejected invalid enum value for "layout.greetingStyle": ${String(pl.greetingStyle).slice(0, 60)}`);
    }
    if ((pl as any).greetingBg === null || (pl as any).greetingBg === '') delete l.greetingBg;
    else if (pl.greetingBg !== undefined) {
      const c = sanitizeColor(pl.greetingBg);
      if (c) l.greetingBg = c;
      else warn(`Rejected invalid color for "layout.greetingBg": ${String(pl.greetingBg).slice(0, 60)}`);
    }
    if ((pl as any).greetingColor === null || (pl as any).greetingColor === '') delete l.greetingColor;
    else if (pl.greetingColor !== undefined) {
      const c = sanitizeColor(pl.greetingColor);
      if (c) l.greetingColor = c;
      else warn(`Rejected invalid color for "layout.greetingColor": ${String(pl.greetingColor).slice(0, 60)}`);
    }
    if ((pl as any).greetingBorder === null || (pl as any).greetingBorder === '') delete l.greetingBorder;
    else if (pl.greetingBorder !== undefined) {
      const c = sanitizeColor(pl.greetingBorder);
      if (c) l.greetingBorder = c;
      else warn(`Rejected invalid color for "layout.greetingBorder": ${String(pl.greetingBorder).slice(0, 60)}`);
    }
    if (typeof pl.greetingRadiusPx === 'number') l.greetingRadiusPx = clamp(pl.greetingRadiusPx, 0, 999);
    else if ((pl as any).greetingRadiusPx === null) delete l.greetingRadiusPx;
    if (pl.homeBackdropFade === 'none' || pl.homeBackdropFade === 'soft' || pl.homeBackdropFade === 'strong') {
      l.homeBackdropFade = pl.homeBackdropFade;
    } else if ((pl as any).homeBackdropFade === null) {
      delete l.homeBackdropFade;
    } else if (pl.homeBackdropFade !== undefined && (pl as any).homeBackdropFade !== '') {
      warn(`Rejected invalid enum value for "layout.homeBackdropFade": ${String(pl.homeBackdropFade).slice(0, 60)}`);
    }
    next.layout = Object.keys(l).length > 0 ? l : undefined;
  }

  if (patch.effects && typeof patch.effects === 'object') {
    const e: WorkspaceEffects = { ...(base.effects ?? {}) };
    const pe = patch.effects;
    if (pe.glassMode === 'off' || pe.glassMode === 'blur' || pe.glassMode === 'liquid') e.glassMode = pe.glassMode;
    else if ((pe as any).glassMode === null) delete e.glassMode;
    else if (pe.glassMode !== undefined && (pe as any).glassMode !== '') {
      warn(`Rejected invalid enum value for "effects.glassMode": ${String(pe.glassMode).slice(0, 60)} (valid: off, blur, liquid)`);
    }
    if (typeof pe.thinkingGlow === 'boolean') e.thinkingGlow = pe.thinkingGlow;
    else if ((pe as any).thinkingGlow === null) delete e.thinkingGlow;
    if (typeof pe.idleCosmos === 'boolean') e.idleCosmos = pe.idleCosmos;
    else if ((pe as any).idleCosmos === null) delete e.idleCosmos;
    if (typeof pe.ambientFx === 'string' && VALID_AMBIENT_FX.has(pe.ambientFx as AmbientFxKind)) {
      e.ambientFx = pe.ambientFx as AmbientFxKind;
    } else if ((pe as any).ambientFx === null) {
      delete e.ambientFx;
    } else if (pe.ambientFx !== undefined && (pe as any).ambientFx !== '') {
      warn(`Rejected invalid enum value for "effects.ambientFx": ${String(pe.ambientFx).slice(0, 60)}`);
    }
    if (typeof pe.ambientOpacity === 'number') e.ambientOpacity = clamp(pe.ambientOpacity, 0, 1);
    else if ((pe as any).ambientOpacity === null) delete e.ambientOpacity;
    if ((pe as any).ambientColor === null || (pe as any).ambientColor === '') delete e.ambientColor;
    else if (pe.ambientColor !== undefined) {
      const ac = sanitizeColor(pe.ambientColor);
      if (ac) e.ambientColor = ac;
      else warn(`Rejected invalid color for "effects.ambientColor": ${String(pe.ambientColor).slice(0, 60)}`);
    }
    next.effects = Object.keys(e).length > 0 ? e : undefined;
  }

  if (Array.isArray(patch.widgets)) {
    const validWidgets: WorkspaceWidget[] = [];
    for (const rawW of patch.widgets) {
      const sanitized = sanitizeWidget(rawW);
      if (sanitized) validWidgets.push(sanitized);
      else warn(`Rejected invalid widget entry: ${String((rawW as any)?.kind ?? (rawW as any)?.id ?? 'unknown').slice(0, 40)}`);
    }
    next.widgets = validWidgets;
  }

  return next;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export function extFromMime(mime?: string, filename?: string): string {
  if (mime) {
    const clean = mime.toLowerCase().split(';')[0].trim();
    if (MIME_TO_EXT[clean]) return MIME_TO_EXT[clean];
  }
  if (filename) {
    const ext = path.extname(filename).toLowerCase();
    if (ALLOWED_EXT_MIME[ext]) return ext;
  }
  return '';
}

export class ThemeStore {
  readonly rootDir: string;
  readonly statePath: string;
  readonly customDir: string;
  readonly activeAssetsDir: string;

  constructor(devxDir: string) {
    this.rootDir = path.join(devxDir, 'themes');
    this.statePath = path.join(this.rootDir, 'state.json');
    this.customDir = path.join(this.rootDir, 'custom');
    this.activeAssetsDir = path.join(this.rootDir, 'active-assets');
    fs.mkdirSync(this.customDir, { recursive: true });
    fs.mkdirSync(this.activeAssetsDir, { recursive: true });
  }

  private emptyState(): WorkspaceThemeState {
    return {
      version: 1,
      activePresetId: null,
      activeCustomId: null,
      config: {},
      history: [],
      updatedAt: Date.now(),
    };
  }

  readRawState(): WorkspaceThemeState {
    const loaded = readJsonSafe<WorkspaceThemeState>(this.statePath);
    if (!loaded || typeof loaded !== 'object' || !loaded.config || typeof loaded.config !== 'object') {
      return this.emptyState();
    }
    return {
      version: 1,
      activePresetId: typeof loaded.activePresetId === 'string' ? loaded.activePresetId : null,
      activeCustomId: typeof loaded.activeCustomId === 'string' ? loaded.activeCustomId : null,
      config: loaded.config,
      history: Array.isArray(loaded.history) ? loaded.history.slice(-MAX_HISTORY) : [],
      updatedAt: typeof loaded.updatedAt === 'number' ? loaded.updatedAt : Date.now(),
    };
  }

  private lastUpdatedAt = 0;

  private saveRawState(state: WorkspaceThemeState): void {
    const prev = Math.max(this.lastUpdatedAt, typeof state.updatedAt === 'number' ? state.updatedAt : 0);
    const nextTs = Math.max(Date.now(), prev + 1);
    this.lastUpdatedAt = nextTs;
    state.updatedAt = nextTs;
    if (state.history.length > MAX_HISTORY) {
      state.history = state.history.slice(-MAX_HISTORY);
    }
    writeJsonAtomic(this.statePath, state);
    this.pruneOrphanActiveAssets(state);
  }

  pruneOrphanActiveAssets(state: WorkspaceThemeState): void {
    const keep = new Set<string>();
    const collect = (cfg?: WorkspaceThemeConfig) => {
      const wp = cfg?.wallpapers;
      if (!wp) return;
      for (const k of WALLPAPER_LAYER_KEYS) {
        const asset = wp[k]?.asset;
        if (asset && asset.startsWith('active/')) {
          keep.add(asset.slice('active/'.length));
        }
      }
    };
    collect(state.config);
    for (const h of state.history) collect(h.config);
    try {
      for (const f of fs.readdirSync(this.activeAssetsDir)) {
        if (!keep.has(f)) {
          try { fs.unlinkSync(path.join(this.activeAssetsDir, f)); } catch {}
        }
      }
    } catch {}
  }

  resolveAssetPath(assetToken: string): string | null {
    if (!assetToken || typeof assetToken !== 'string') return null;
    const normalized = assetToken.replace(/\\/g, '/').replace(/^\/+/, '');
    if (normalized.includes('..')) return null;

    let abs = '';
    if (normalized.startsWith('active/')) {
      const file = normalized.slice('active/'.length);
      if (!SAFE_FILENAME_RE.test(file)) return null;
      const activeBase = path.resolve(this.activeAssetsDir);
      abs = path.resolve(activeBase, file);
      if (process.platform === 'win32'
        ? !abs.toLowerCase().startsWith(activeBase.toLowerCase() + path.sep)
        : !abs.startsWith(activeBase + path.sep)) return null;
    } else if (normalized.startsWith('custom/')) {
      const parts = normalized.slice('custom/'.length).split('/');
      if (parts.length !== 2) return null;
      const [id, file] = parts;
      if (!SAFE_ID_RE.test(id) || !SAFE_FILENAME_RE.test(file)) return null;
      const base = path.resolve(this.customDir, id, 'assets');
      abs = path.resolve(base, file);
      if (process.platform === 'win32'
        ? !abs.toLowerCase().startsWith(base.toLowerCase() + path.sep)
        : !abs.startsWith(base + path.sep)) return null;
    } else {
      return null;
    }
    return abs;
  }

  readAssetDataUrl(assetToken: string): string | null {
    const abs = this.resolveAssetPath(assetToken);
    if (!abs || !fs.existsSync(abs)) return null;
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile()) return null;
      const ext = path.extname(abs).toLowerCase();
      const mime = ALLOWED_EXT_MIME[ext];
      if (!mime) return null;
      const maxBytes = ext === '.svg' ? MAX_SVG_BYTES : MAX_RASTER_BYTES;
      if (stat.size > maxBytes) return null;
      const buf = fs.readFileSync(abs);
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  private resolveAssetsMapForConfig(config: WorkspaceThemeConfig): Record<string, string> {
    const map: Record<string, string> = {};
    const wp = config.wallpapers;
    if (!wp) return map;
    for (const key of WALLPAPER_LAYER_KEYS) {
      const layer = wp[key];
      if (layer && typeof layer === 'object' && layer.asset) {
        const dataUrl = this.readAssetDataUrl(layer.asset);
        if (dataUrl) map[layer.asset] = dataUrl;
      }
    }
    return map;
  }

  getState(): ResolvedThemeStatePayload {
    const state = this.readRawState();
    return {
      state,
      resolvedAssets: this.resolveAssetsMapForConfig(state.config),
    };
  }

  patchConfig(
    patch: WorkspaceThemePatch,
    historyLabel = 'Изменение оформления',
  ): { payload: ResolvedThemeStatePayload; historyId: string; warnings?: string[] } {
    const state = this.readRawState();
    const historyId = `hist-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    state.history.push({
      id: historyId,
      label: historyLabel.slice(0, 120),
      timestamp: Date.now(),
      config: clone(state.config),
      activePresetId: state.activePresetId,
      activeCustomId: state.activeCustomId,
    });
    const warnings: string[] = [];
    state.config = mergeThemeConfig(state.config, patch, warnings);
    if (typeof patch.baseTheme === 'string' && patch.baseTheme.trim()) {
      const nextBase = patch.baseTheme.trim();
      state.activePresetId = nextBase;
      if (isBuiltinThemeId(nextBase)) {
        state.activeCustomId = null;
      }
    }
    this.saveRawState(state);
    return {
      payload: {
        state,
        resolvedAssets: this.resolveAssetsMapForConfig(state.config),
      },
      historyId,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  undo(): ResolvedThemeStatePayload {
    const state = this.readRawState();
    const prev = state.history.pop();
    if (!prev) {
      return {
        state,
        resolvedAssets: this.resolveAssetsMapForConfig(state.config),
      };
    }
    state.config = prev.config;
    if (prev.activePresetId !== undefined) state.activePresetId = prev.activePresetId;
    if (prev.activeCustomId !== undefined) state.activeCustomId = prev.activeCustomId;
    this.saveRawState(state);
    return {
      state,
      resolvedAssets: this.resolveAssetsMapForConfig(state.config),
    };
  }

  private isPlainObject(v: unknown): v is Record<string, any> {
    return Boolean(v && typeof v === 'object' && !Array.isArray(v));
  }

  private deepEqual(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return false;
      return a.every((v, i) => this.deepEqual(v, b[i]));
    }
    if (this.isPlainObject(a) && this.isPlainObject(b)) {
      const ka = Object.keys(a);
      const kb = Object.keys(b);
      if (ka.length !== kb.length) return false;
      return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && this.deepEqual(a[k], b[k]));
    }
    return false;
  }

  private selectiveRevertObject(
    before: Record<string, any>,
    after: Record<string, any>,
    current: Record<string, any>,
  ): Record<string, any> {
    const out: Record<string, any> = clone(current);
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const k of keys) {
      const bVal = before[k];
      const aVal = after[k];
      if (this.deepEqual(bVal, aVal)) continue;
      const cVal = out[k];
      if (this.isPlainObject(bVal) && this.isPlainObject(aVal) && this.isPlainObject(cVal)) {
        const nextSub = this.selectiveRevertObject(bVal, aVal, cVal);
        if (Object.keys(nextSub).length === 0) delete out[k];
        else out[k] = nextSub;
      } else if (this.deepEqual(cVal, aVal)) {
        if (bVal === undefined) delete out[k];
        else out[k] = clone(bVal);
      }
    }
    return out;
  }

  revertTo(historyId: string, opts?: { selective?: boolean }): ResolvedThemeStatePayload {
    const state = this.readRawState();
    const idx = state.history.findIndex((h) => h.id === historyId);
    if (idx === -1) {
      return {
        state,
        resolvedAssets: this.resolveAssetsMapForConfig(state.config),
      };
    }
    const target = state.history[idx];
    if (opts?.selective && idx < state.history.length - 1) {
      const afterEntry = state.history[idx + 1];
      state.config = this.selectiveRevertObject(
        target.config,
        afterEntry.config,
        state.config,
      ) as WorkspaceThemeConfig;
      if (
        target.activePresetId !== undefined &&
        afterEntry.activePresetId !== undefined &&
        state.activePresetId === afterEntry.activePresetId
      ) {
        state.activePresetId = target.activePresetId;
      }
      if (
        target.activeCustomId !== undefined &&
        afterEntry.activeCustomId !== undefined &&
        state.activeCustomId === afterEntry.activeCustomId
      ) {
        state.activeCustomId = target.activeCustomId;
      }
      state.history.splice(idx, 1);
    } else {
      state.config = clone(target.config);
      if (target.activePresetId !== undefined) state.activePresetId = target.activePresetId;
      if (target.activeCustomId !== undefined) state.activeCustomId = target.activeCustomId;
      state.history = state.history.slice(0, idx);
    }
    this.saveRawState(state);
    return {
      state,
      resolvedAssets: this.resolveAssetsMapForConfig(state.config),
    };
  }

  reset(baseTheme?: string): ResolvedThemeStatePayload & { historyId?: string } {
    const state = this.readRawState();
    const historyId = `hist-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const cleanBase = typeof baseTheme === 'string' && baseTheme.trim() ? baseTheme.trim() : null;
    let pushedHistoryId: string | undefined;
    if (Object.keys(state.config).length > 0) {
      state.history.push({
        id: historyId,
        label: 'Перед сбросом',
        timestamp: Date.now(),
        config: clone(state.config),
        activePresetId: state.activePresetId,
        activeCustomId: state.activeCustomId,
      });
      pushedHistoryId = historyId;
    }
    state.activeCustomId = null;
    state.activePresetId = cleanBase;
    state.config = cleanBase ? { baseTheme: cleanBase } : {};
    this.saveRawState(state);
    return {
      state,
      resolvedAssets: {},
      ...(pushedHistoryId ? { historyId: pushedHistoryId } : {}),
    };
  }

  saveAssetBuffer(buf: Buffer, extOrMime: string, scopeCustomId?: string, nameHint = 'wall'): string {
    const ext = extFromMime(extOrMime, nameHint) || (ALLOWED_EXT_MIME[extOrMime.toLowerCase()] ? extOrMime.toLowerCase() : '');
    if (!ext || !ALLOWED_EXT_MIME[ext]) {
      throw new Error(`Unsupported wallpaper format: ${extOrMime}`);
    }
    const maxBytes = ext === '.svg' ? MAX_SVG_BYTES : MAX_RASTER_BYTES;
    if (buf.length === 0) throw new Error('Wallpaper file is empty');
    if (buf.length > maxBytes) {
      throw new Error(`Wallpaper exceeds size limit (${Math.round(maxBytes / 1024)} KiB)`);
    }
    let dataToWrite = buf;
    if (ext === '.svg') {
      const check = validateSvgContent(buf.toString('utf8'));
      if (!check.ok) throw new Error(check.error);
      dataToWrite = Buffer.from(check.svg, 'utf8');
    }
    const baseHint = path
      .basename(nameHint, path.extname(nameHint))
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'wall';
    const fileName = `${baseHint}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}${ext}`;

    if (scopeCustomId) {
      const id = sanitizeId(scopeCustomId, 'theme');
      const dir = path.join(this.customDir, id, 'assets');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, fileName), dataToWrite);
      return `custom/${id}/${fileName}`;
    }

    fs.mkdirSync(this.activeAssetsDir, { recursive: true });
    fs.writeFileSync(path.join(this.activeAssetsDir, fileName), dataToWrite);
    return `active/${fileName}`;
  }

  saveSvgAsset(svgText: string, nameHint = 'bg', scopeCustomId?: string): string {
    const check = validateSvgContent(svgText);
    if (!check.ok) throw new Error(check.error);
    return this.saveAssetBuffer(Buffer.from(check.svg, 'utf8'), '.svg', scopeCustomId, nameHint);
  }

  resolvePresetId(query: string): { kind: 'builtin' | 'custom'; id: string; name: string } | null {
    const q = (query || '').trim();
    if (!q) return null;
    const ql = q.toLowerCase();
    if (isBuiltinThemeId(ql)) {
      return { kind: 'builtin', id: ql, name: BUILTIN_THEME_LABELS[ql] };
    }
    for (const bid of BUILTIN_THEME_IDS) {
      if (BUILTIN_THEME_LABELS[bid].toLowerCase() === ql) {
        return { kind: 'builtin', id: bid, name: BUILTIN_THEME_LABELS[bid] };
      }
    }
    const customs = this.listCustomThemes({ includePreviewAssets: false });
    const byId = customs.find((c) => c.id === q || c.id.toLowerCase() === ql);
    if (byId) return { kind: 'custom', id: byId.id, name: byId.name };
    const byName = customs.find((c) => c.name.toLowerCase() === ql);
    if (byName) return { kind: 'custom', id: byName.id, name: byName.name };
    return null;
  }

  listCustomThemes(opts?: { includePreviewAssets?: boolean }): CustomThemeMeta[] {
    const includePreview = opts?.includePreviewAssets !== false;
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(this.customDir);
    } catch {
      return [];
    }
    const items: CustomThemeMeta[] = [];
    for (const dirName of entries) {
      if (!SAFE_ID_RE.test(dirName)) continue;
      const meta = readJsonSafe<CustomThemeMeta>(path.join(this.customDir, dirName, 'theme.json'));
      if (!meta || typeof meta !== 'object' || !meta.config) continue;
      items.push({
        ...meta,
        id: dirName,
        ...(includePreview ? { previewAssets: this.resolveAssetsMapForConfig(meta.config) } : {}),
      });
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  private disambiguateCustomId(raw: string, allowExistingOverwrite: boolean): string {
    let id = sanitizeId(raw, 'theme');
    if (isBuiltinThemeId(id)) {
      id = `custom-${id}`.slice(0, 60);
    }
    if (!allowExistingOverwrite && fs.existsSync(path.join(this.customDir, id))) {
      id = `${id.slice(0, 48)}-${crypto.randomBytes(2).toString('hex')}`;
    }
    return id;
  }

  saveCurrentAsTheme(name: string, description?: string, existingId?: string): CustomThemeMeta {
    const trimmedName = (name || '').trim().slice(0, 80);
    if (!trimmedName) throw new Error('Theme name is required');
    const id = existingId && SAFE_ID_RE.test(existingId) && !isBuiltinThemeId(existingId)
      ? existingId
      : this.disambiguateCustomId(trimmedName, false);
    const state = this.readRawState();
    const themeDir = path.join(this.customDir, id);
    const assetsDir = path.join(themeDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    const clonedConfig = clone(state.config);
    const keptFiles = new Set<string>();
    // Copy active wallpaper assets into custom theme folder so theme is self-contained
    if (clonedConfig.wallpapers) {
      for (const layerKey of WALLPAPER_LAYER_KEYS) {
        const layer = clonedConfig.wallpapers[layerKey];
        if (!layer || !layer.asset) continue;
        const src = this.resolveAssetPath(layer.asset);
        if (!src || !fs.existsSync(src)) continue;
        const fileName = path.basename(src);
        const dest = path.join(assetsDir, fileName);
        if (path.resolve(src) !== path.resolve(dest)) {
          fs.copyFileSync(src, dest);
        }
        keptFiles.add(fileName);
        layer.asset = `custom/${id}/${fileName}`;
      }
    }
    // Prune orphaned assets when overwriting an existing custom theme, preserving files referenced by history
    const customPrefix = `custom/${id}/`;
    for (const h of state.history) {
      const wp = h.config?.wallpapers;
      if (!wp) continue;
      for (const layerKey of WALLPAPER_LAYER_KEYS) {
        const asset = wp[layerKey]?.asset;
        if (asset && asset.startsWith(customPrefix)) {
          keptFiles.add(asset.slice(customPrefix.length));
        }
      }
    }
    try {
      for (const f of fs.readdirSync(assetsDir)) {
        if (!keptFiles.has(f)) {
          try { fs.unlinkSync(path.join(assetsDir, f)); } catch {}
        }
      }
    } catch {}

    const prev = readJsonSafe<CustomThemeMeta>(path.join(themeDir, 'theme.json'));
    const now = Date.now();
    const meta: CustomThemeMeta = {
      id,
      name: trimmedName,
      description: description ? description.trim().slice(0, 240) : prev?.description,
      mode: clonedConfig.mode === 'light' ? 'light' : 'dark',
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      config: clonedConfig,
    };
    writeJsonAtomic(path.join(themeDir, 'theme.json'), meta);

    state.activeCustomId = id;
    state.activePresetId = id;
    this.saveRawState(state);

    return {
      ...meta,
      previewAssets: this.resolveAssetsMapForConfig(clonedConfig),
    };
  }

  applyCustomTheme(id: string): { payload: ResolvedThemeStatePayload; historyId: string; meta: CustomThemeMeta } {
    if (!SAFE_ID_RE.test(id)) throw new Error('Invalid theme id');
    const meta = readJsonSafe<CustomThemeMeta>(path.join(this.customDir, id, 'theme.json'));
    if (!meta || !meta.config) throw new Error(`Theme "${id}" not found`);
    const state = this.readRawState();
    const historyId = `hist-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    state.history.push({
      id: historyId,
      label: `До темы «${meta.name}»`,
      timestamp: Date.now(),
      config: clone(state.config),
      activePresetId: state.activePresetId,
      activeCustomId: state.activeCustomId,
    });
    state.config = clone(meta.config);
    state.activeCustomId = id;
    state.activePresetId = id;
    this.saveRawState(state);
    return {
      payload: {
        state,
        resolvedAssets: this.resolveAssetsMapForConfig(state.config),
      },
      historyId,
      meta,
    };
  }

  renameCustomTheme(id: string, newName: string, description?: string): CustomThemeMeta {
    if (isBuiltinThemeId(id)) {
      throw new Error('Встроенные темы нельзя переименовать.');
    }
    if (!SAFE_ID_RE.test(id)) throw new Error('Invalid theme id');
    const trimmedName = (newName || '').trim().slice(0, 80);
    if (!trimmedName) throw new Error('Theme name is required');
    const metaPath = path.join(this.customDir, id, 'theme.json');
    const prev = readJsonSafe<CustomThemeMeta>(metaPath);
    if (!prev || typeof prev !== 'object' || !prev.config) {
      throw new Error(`Theme "${id}" not found`);
    }
    const updated: CustomThemeMeta = {
      ...prev,
      id,
      name: trimmedName,
      ...(typeof description === 'string' ? { description: description.trim().slice(0, 240) || undefined } : {}),
      updatedAt: Date.now(),
    };
    writeJsonAtomic(metaPath, updated);
    return {
      ...updated,
      previewAssets: this.resolveAssetsMapForConfig(updated.config),
    };
  }

  deleteCustomTheme(id: string): boolean {
    if (isBuiltinThemeId(id)) {
      throw new Error('Встроенные темы из быстрого выбора нельзя удалить. Можно удалять только кастомные темы.');
    }
    if (!SAFE_ID_RE.test(id)) return false;
    const themeDir = path.join(this.customDir, id);
    if (!fs.existsSync(themeDir)) return false;

    const state = this.readRawState();
    let stateChanged = false;
    // Preserve wallpaper files referenced by active config OR history in active-assets before removing custom theme folder
    const prefix = `custom/${id}/`;
    const migrated = new Map<string, string | null>();
    const migrateConfigAssets = (cfg?: WorkspaceThemeConfig) => {
      const wp = cfg?.wallpapers;
      if (!wp) return;
      for (const layerKey of WALLPAPER_LAYER_KEYS) {
        const layer = wp[layerKey];
        if (!layer?.asset || !layer.asset.startsWith(prefix)) continue;
        const oldToken = layer.asset;
        if (!migrated.has(oldToken)) {
          const src = this.resolveAssetPath(oldToken);
          if (src && fs.existsSync(src)) {
            const buf = fs.readFileSync(src);
            const ext = path.extname(src).toLowerCase();
            migrated.set(oldToken, this.saveAssetBuffer(buf, ext, undefined, path.basename(src, ext)));
          } else {
            migrated.set(oldToken, null);
          }
        }
        const nextToken = migrated.get(oldToken);
        if (nextToken) layer.asset = nextToken;
        else delete layer.asset;
        stateChanged = true;
      }
    };
    migrateConfigAssets(state.config);
    for (const h of state.history) migrateConfigAssets(h.config);
    if (state.activeCustomId === id) {
      state.activeCustomId = null;
      stateChanged = true;
    }
    if (state.activePresetId === id) {
      state.activePresetId = state.config.baseTheme ?? null;
      stateChanged = true;
    }
    if (stateChanged) this.saveRawState(state);

    fs.rmSync(themeDir, { recursive: true, force: true });
    return true;
  }

  exportThemePackage(id: string): ThemePackage {
    if (!SAFE_ID_RE.test(id)) throw new Error('Invalid theme id');
    const meta = readJsonSafe<CustomThemeMeta>(path.join(this.customDir, id, 'theme.json'));
    if (!meta || !meta.config) throw new Error(`Theme "${id}" not found`);
    const assets: Record<string, { mime: string; base64: string }> = {};
    if (meta.config.wallpapers) {
      for (const layerKey of WALLPAPER_LAYER_KEYS) {
        const layer = meta.config.wallpapers[layerKey];
        if (!layer?.asset) continue;
        const abs = this.resolveAssetPath(layer.asset);
        if (!abs || !fs.existsSync(abs)) continue;
        const ext = path.extname(abs).toLowerCase();
        const mime = ALLOWED_EXT_MIME[ext];
        if (!mime) continue;
        assets[path.basename(abs)] = {
          mime,
          base64: fs.readFileSync(abs).toString('base64'),
        };
      }
    }
    return {
      format: 'devx-theme-v1',
      id: meta.id,
      name: meta.name,
      description: meta.description,
      mode: meta.mode,
      config: clone(meta.config),
      assets,
    };
  }

  importThemePackage(pkg: any, tokenRemapOut?: Record<string, string>): CustomThemeMeta {
    if (!pkg || typeof pkg !== 'object' || pkg.format !== 'devx-theme-v1' || !pkg.config) {
      throw new Error('Неверный формат файла темы (.devx-theme.json)');
    }
    const oldId = String(pkg.id || pkg.name || 'imported');
    const id = this.disambiguateCustomId(oldId, true);
    const themeDir = path.join(this.customDir, id);
    const assetsDir = path.join(themeDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    const savedByOriginalName: Record<string, string> = {};
    if (pkg.assets && typeof pkg.assets === 'object') {
      for (const [origName, entry] of Object.entries<any>(pkg.assets)) {
        if (!entry || typeof entry.base64 !== 'string' || typeof entry.mime !== 'string') continue;
        const ext = extFromMime(entry.mime, origName);
        if (!ext || !ALLOWED_EXT_MIME[ext]) continue;
        const buf = Buffer.from(entry.base64, 'base64');
        if (ext === '.svg') {
          const check = validateSvgContent(buf.toString('utf8'));
          if (!check.ok) continue;
          const token = this.saveAssetBuffer(Buffer.from(check.svg, 'utf8'), '.svg', id, origName);
          savedByOriginalName[origName] = token;
        } else if (buf.length > 0 && buf.length <= MAX_RASTER_BYTES) {
          const token = this.saveAssetBuffer(buf, ext, id, origName);
          savedByOriginalName[origName] = token;
        }
        if (tokenRemapOut && savedByOriginalName[origName]) {
          tokenRemapOut[`custom/${oldId}/${origName}`] = savedByOriginalName[origName];
        }
      }
    }

    const config = mergeThemeConfig({}, pkg.config);
    const keptFiles = new Set<string>();
    if (config.wallpapers) {
      for (const layerKey of WALLPAPER_LAYER_KEYS) {
        const layer = config.wallpapers[layerKey];
        if (!layer?.asset) continue;
        const baseName = path.basename(layer.asset);
        if (savedByOriginalName[baseName]) {
          if (tokenRemapOut) tokenRemapOut[layer.asset] = savedByOriginalName[baseName];
          layer.asset = savedByOriginalName[baseName];
          keptFiles.add(path.basename(layer.asset));
        } else {
          delete layer.asset;
        }
      }
    }
    // Preserve custom/${id}/... files referenced by active config or undo history
    const state = this.readRawState();
    const customPrefix = `custom/${id}/`;
    const collectRefs = (cfg?: WorkspaceThemeConfig) => {
      const wp = cfg?.wallpapers;
      if (!wp) return;
      for (const layerKey of WALLPAPER_LAYER_KEYS) {
        const asset = wp[layerKey]?.asset;
        if (asset && asset.startsWith(customPrefix)) {
          keptFiles.add(asset.slice(customPrefix.length));
        }
      }
    };
    collectRefs(state.config);
    for (const h of state.history) collectRefs(h.config);
    try {
      for (const f of fs.readdirSync(assetsDir)) {
        if (!keptFiles.has(f)) {
          try { fs.unlinkSync(path.join(assetsDir, f)); } catch {}
        }
      }
    } catch {}

    const now = Date.now();
    const meta: CustomThemeMeta = {
      id,
      name: String(pkg.name || id).trim().slice(0, 80),
      description: typeof pkg.description === 'string' ? pkg.description.slice(0, 240) : undefined,
      mode: pkg.mode === 'light' || config.mode === 'light' ? 'light' : 'dark',
      createdAt: now,
      updatedAt: now,
      config,
    };
    writeJsonAtomic(path.join(themeDir, 'theme.json'), meta);
    return {
      ...meta,
      previewAssets: this.resolveAssetsMapForConfig(config),
    };
  }

  exportAllForBackup(): WorkspaceThemeBackup {
    const state = this.readRawState();
    this.pruneOrphanActiveAssets(state);
    const activeAssets: Record<string, { mime: string; base64: string }> = {};
    try {
      for (const f of fs.readdirSync(this.activeAssetsDir)) {
        const abs = path.join(this.activeAssetsDir, f);
        if (!fs.statSync(abs).isFile()) continue;
        const ext = path.extname(f).toLowerCase();
        const mime = ALLOWED_EXT_MIME[ext];
        if (!mime) continue;
        activeAssets[f] = {
          mime,
          base64: fs.readFileSync(abs).toString('base64'),
        };
      }
    } catch {}
    const presets = this.listCustomThemes({ includePreviewAssets: false }).map((m) => this.exportThemePackage(m.id));
    return { version: 1, state, activeAssets, presets };
  }

  importAllFromBackup(bundle: any): void {
    if (!bundle || typeof bundle !== 'object' || bundle.version !== 1) return;
    const hasState = Boolean(bundle.state && typeof bundle.state === 'object' && bundle.state.config);
    if (hasState && bundle.activeAssets && typeof bundle.activeAssets === 'object') {
      fs.mkdirSync(this.activeAssetsDir, { recursive: true });
      for (const [f, entry] of Object.entries<any>(bundle.activeAssets)) {
        if (!SAFE_FILENAME_RE.test(f) || !entry?.base64 || !entry?.mime) continue;
        const ext = path.extname(f).toLowerCase();
        if (!ALLOWED_EXT_MIME[ext]) continue;
        const buf = Buffer.from(entry.base64, 'base64');
        if (ext === '.svg') {
          const check = validateSvgContent(buf.toString('utf8'));
          if (!check.ok) continue;
          fs.writeFileSync(path.join(this.activeAssetsDir, f), check.svg, 'utf8');
        } else if (buf.length > 0 && buf.length <= MAX_RASTER_BYTES) {
          fs.writeFileSync(path.join(this.activeAssetsDir, f), buf);
        }
      }
    }
    const tokenRemap: Record<string, string> = {};
    if (Array.isArray(bundle.presets)) {
      for (const pkg of bundle.presets) {
        try {
          this.importThemePackage(pkg, tokenRemap);
        } catch {}
      }
    }
    const remapConfig = (rawCfg: any): WorkspaceThemeConfig => {
      const cfg = mergeThemeConfig({}, rawCfg || {});
      if (cfg.wallpapers) {
        for (const k of WALLPAPER_LAYER_KEYS) {
          const layer = cfg.wallpapers[k];
          if (layer?.asset && tokenRemap[layer.asset]) {
            layer.asset = tokenRemap[layer.asset];
          }
        }
      }
      return cfg;
    };
    if (hasState) {
      const history: ThemeHistoryEntry[] = Array.isArray(bundle.state.history)
        ? bundle.state.history.slice(-MAX_HISTORY).map((h: any) => ({
            id: typeof h?.id === 'string' ? h.id : `hist-${crypto.randomBytes(3).toString('hex')}`,
            label: typeof h?.label === 'string' ? h.label.slice(0, 120) : '',
            timestamp: typeof h?.timestamp === 'number' ? h.timestamp : Date.now(),
            config: remapConfig(h?.config),
            activePresetId: typeof h?.activePresetId === 'string' ? h.activePresetId : null,
            activeCustomId: typeof h?.activeCustomId === 'string' ? h.activeCustomId : null,
          }))
        : [];
      this.saveRawState({
        version: 1,
        activePresetId: typeof bundle.state.activePresetId === 'string' ? bundle.state.activePresetId : null,
        activeCustomId: typeof bundle.state.activeCustomId === 'string' ? bundle.state.activeCustomId : null,
        config: remapConfig(bundle.state.config),
        history,
        updatedAt: Date.now(),
      });
    }
  }
}
