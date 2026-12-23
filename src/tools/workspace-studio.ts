import fs from 'fs';
import path from 'path';
import type { Tool } from '../core/types.js';
import {
  BUILTIN_THEME_IDS,
  BUILTIN_THEME_LABELS,
  sanitizeGradient,
  type ThemeStore,
  type WallpaperLayer,
  type WallpaperLayerKey,
  type WorkspaceThemePatch,
  type WorkspaceWidget,
} from '../serve/theme-store.js';

import type { StandaloneWidgetStore } from '../serve/standalone-widget-store.js';

export interface WorkspaceStudioBridge {
  themeStore: ThemeStore;
  widgetStore?: StandaloneWidgetStore;
  broadcast: (ev: any) => void;
  isEnabled: () => boolean;
  isImageGenEnabled: () => boolean;
  generateWallpaper: (prompt: string, aspectRatio?: string) => Promise<{ buffer: Buffer; mime: string }>;
}

export interface WorkspaceStudioProxy {
  isEnabled: () => boolean;
  execute: (tool: string, args: any) => Promise<string>;
}

let activeBridge: WorkspaceStudioBridge | null = null;
let activeProxy: WorkspaceStudioProxy | null = null;

export function registerWorkspaceStudioBridge(bridge: WorkspaceStudioBridge): void {
  activeBridge = bridge;
  activeProxy = null;
}

export function registerWorkspaceStudioProxy(proxy: WorkspaceStudioProxy): void {
  activeProxy = proxy;
}

export function getWorkspaceStudioBridge(): WorkspaceStudioBridge | null {
  return activeBridge;
}

export function isWorkspaceStudioAvailable(): boolean {
  if (activeBridge) return activeBridge.isEnabled();
  if (activeProxy) return activeProxy.isEnabled();
  return false;
}

function broadcastTheme(
  bridge: WorkspaceStudioBridge,
  historyId?: string,
  label?: string,
  source: 'ai' | 'user' = 'ai',
  includePresets = false,
): void {
  const payload = bridge.themeStore.getState();
  bridge.broadcast({
    e: 'workspace.theme',
    state: payload.state,
    resolvedAssets: payload.resolvedAssets,
    ...(includePresets ? { presets: bridge.themeStore.listCustomThemes() } : {}),
    uiCustomizeEnabled: bridge.isEnabled(),
    imageGenEnabled: bridge.isImageGenEnabled(),
    lastChange: label ? { historyId, label, source, timestamp: Date.now() } : undefined,
  });
}

function requireBridge(): WorkspaceStudioBridge {
  if (!activeBridge) {
    throw new Error('Workspace Studio is not available in this session (Desktop Core server required).');
  }
  if (!activeBridge.isEnabled()) {
    throw new Error('Кастомизация рабочей области отключена в Настройках → Возможности агента.');
  }
  return activeBridge;
}

export const workspaceThemeTool: Tool = {
  name: 'workspace_theme',
  definition: {
    name: 'workspace_theme',
    description:
      'Live-customize DevX Desktop appearance globally across both Chat and Agent modes. Changes merge cleanly with user edits and apply immediately in real time (with instant Undo). Use this when the user wants to change colors, base theme, fonts, font size, chat width, corner radius, message style, composer colors, glass effect (off/blur/liquid), thinking glow, or ambient FX (bubbles/grid/stars/grain).',
    parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['get', 'update', 'save_preset', 'apply_preset', 'list_presets', 'delete_preset', 'rename_preset', 'export_preset', 'import_preset', 'history', 'revert', 'undo', 'reset'],
            description: 'Action to perform.',
          },
          baseTheme: {
            type: 'string',
            description: 'Optional built-in base palette: black, gray, light, midnight, forest, dusk, ember, ocean, paper, sakura, mint, system.',
          },
          mode: {
            type: 'string',
            enum: ['dark', 'light'],
            description: 'Theme polarity.',
          },
          colors: {
            type: 'object',
            description: 'Partial color overrides (hex/rgb/rgba/hsl/transparent). Keys: bg, drawer, card, cardInner, outline, text, textSecondary, textDisabled, accent, onAccent, success, warning, danger, userBubbleBg, userBubbleText, assistantSurface, composerBg, composerBorder, glowChatA, glowChatB, glowAgentA, glowAgentB, glowRim. Pass null to clear an override.',
          },
          typography: {
            type: 'object',
            description: 'Keys: uiFont, chatFont, monoFont, greetingFont, googleFonts (array of up to 4 Google Font names e.g. ["Pixelify Sans", "Outfit"]), fontSizePx (12-22), lineHeight (1.2-2.2).',
          },
          layout: {
            type: 'object',
            description: 'Keys: chatMaxWidthPx (520-1600), bubbleRadiusPx (0-32), composerRadiusPx (0-36), composerMaxWidthPx (460-1280; applies to Chat & Agent, and Home if homeComposerMaxWidthPx is unset), homeComposerMaxWidthPx (460-1280; independent width for the New chat / Home composer; pass null to follow composerMaxWidthPx), composerMinHeightPx (44-150), sidebarWidthPx (200-340), messageStyle ("default" | "glass" | "minimal" | "transparent-ai"), greetingText (supports {name}), greetingSubtext, greetingSizePx (16-64), greetingStyle ("auto" | "pill" | "glass-pill" | "plain" | "pixel-box" | "hidden"), greetingBg, greetingColor, greetingBorder, greetingRadiusPx (0-999), homeBackdropFade ("none" | "soft" | "strong").',
          },
          effects: {
            type: 'object',
            description: 'Keys: glassMode ("off" | "blur" | "liquid"), thinkingGlow (bool), idleCosmos (bool), ambientFx ("none" | "snow" | "pixel-snow" | "pixels" | "bubbles" | "grid" | "stars" | "rain" | "sakura" | "fireflies" | "grain"), ambientOpacity (0-1), ambientColor (hex/rgba).',
          },
          composerDecor: {
            type: ['object', 'null'],
            description: 'Built-in decorative layer directly on the prompt composer itself (never inflates composer height). Pass null to clear the entire composerDecor block. Keys: preset ("none" | "snow-cap" | "frost-glass" | "snow-and-frost" | "pixel-frame" | "neon-edge" | "sakura-petals"), opacity (0-1), tint (color), fx ("none" | "snowfall" | "pixel-snowfall" | "sparkles" | "petals" | "embers" — transparent falling/ambient particles right above the composer top edge), fxOpacity (0-1).',
          },
          customCss: {
            type: ['string', 'null'],
            description: 'Optional safe global <style> CSS (not shadow-scoped; max 16 KiB, no @import / external url() / expression() / javascript: / behavior: / -moz-binding; in-document url(#id) fragments and CSS comments are allowed) targeting DevX classes (.devx-pill-composer, .devx-home-greeting-pill, .devx-greeting, .devx-msg-user-bg, .devx-msg-assistant, .devx-sidebar, .devx-top-pill). Pass "" or null to clear.',
          },
          historyLabel: {
            type: 'string',
            description: 'Short human-readable summary of the change (shown on the live Undo toast).',
          },
          presetName: {
            type: 'string',
            description: 'For save_preset: display name of the custom theme.',
          },
          presetDescription: {
            type: 'string',
            description: 'For save_preset: optional short description.',
          },
          presetId: {
            type: 'string',
            description: 'For apply_preset / delete_preset / rename_preset / export_preset / save_preset overwrite: theme ID or display name.',
          },
          historyId: {
            type: 'string',
            description: 'For revert: history snapshot ID returned by action "history" or previous update.',
          },
          selective: {
            type: 'boolean',
            description: 'For revert: if true, reverts only the fields changed by that snapshot while preserving later unrelated edits.',
          },
          themePackage: {
            type: 'object',
            description: 'For import_preset: a devx-theme-v1 JSON package (returned by export_preset).',
          },
        },
        required: ['action'],
      },
  },
  validateArgs(args: any) {
    if (!args || typeof args !== 'object' || !args.action) {
      throw new Error('workspace_theme requires "action"');
    }
  },
  async execute(args: any) {
    if (!activeBridge && activeProxy) {
      if (!activeProxy.isEnabled()) {
        throw new Error('Кастомизация рабочей области отключена в Настройках → Возможности агента.');
      }
      return activeProxy.execute('workspace_theme', args);
    }
    const bridge = requireBridge();
    const store = bridge.themeStore;
    const action = String(args.action);

    if (action === 'get') {
      const { state } = store.getState();
      return JSON.stringify({
        ok: true,
        activePresetId: state.activePresetId,
        activeCustomId: state.activeCustomId,
        config: state.config,
        presets: store.listCustomThemes().map((p) => ({ id: p.id, name: p.name, mode: p.mode })),
        imageGenAvailable: bridge.isImageGenEnabled(),
        historyCount: state.history.length,
      });
    }

    if (action === 'list_presets') {
      const builtinThemes = BUILTIN_THEME_IDS.map((id) => ({
        id,
        name: BUILTIN_THEME_LABELS[id],
        builtin: true,
        deletable: false,
      }));
      const presets = store.listCustomThemes().map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        mode: p.mode,
        builtin: false,
        deletable: true,
      }));
      return JSON.stringify({ ok: true, builtinThemes, customThemes: presets, presets });
    }

    if (action === 'update') {
      const patch: WorkspaceThemePatch = {};
      if (typeof args.baseTheme === 'string') patch.baseTheme = args.baseTheme;
      if (args.mode === 'dark' || args.mode === 'light') patch.mode = args.mode;
      if (args.colors && typeof args.colors === 'object') patch.colors = args.colors;
      if (args.typography && typeof args.typography === 'object') patch.typography = args.typography;
      if (args.layout && typeof args.layout === 'object') patch.layout = args.layout;
      if (args.effects && typeof args.effects === 'object') patch.effects = args.effects;
      if (args.composerDecor === null || (args.composerDecor && typeof args.composerDecor === 'object')) {
        patch.composerDecor = args.composerDecor;
      }
      if (args.customCss === null || typeof args.customCss === 'string') {
        patch.customCss = args.customCss;
      }

      const label = typeof args.historyLabel === 'string' && args.historyLabel.trim()
        ? args.historyLabel.trim()
        : 'ИИ обновил тему';

      const prevConfigJson = JSON.stringify(store.getState().state.config);
      const { payload, historyId, warnings } = store.patchConfig(patch, label);
      const changed = JSON.stringify(payload.state.config) !== prevConfigJson;
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({
        ok: true,
        applied: changed,
        ...(warnings?.length && !changed ? { note: 'No fields changed because the patch was rejected or identical to current config.' } : {}),
        historyId,
        label,
        imageGenAvailable: bridge.isImageGenEnabled(),
        config: payload.state.config,
        ...(warnings?.length ? { warnings } : {}),
      });
    }

    if (action === 'save_preset') {
      const name = String(args.presetName || '').trim();
      if (!name) throw new Error('save_preset requires presetName');
      const saved = store.saveCurrentAsTheme(name, args.presetDescription, args.presetId);
      broadcastTheme(bridge, undefined, `Сохранена тема «${saved.name}»`, 'ai', true);
      return JSON.stringify({ ok: true, preset: { id: saved.id, name: saved.name, mode: saved.mode } });
    }

    if (action === 'apply_preset') {
      const raw = String(args.presetId || args.presetName || '').trim();
      if (!raw) throw new Error('apply_preset requires presetId');
      const resolved = store.resolvePresetId(raw);
      if (!resolved) {
        return JSON.stringify({ ok: false, error: `Тема «${raw}» не найдена. Вызови list_presets, чтобы увидеть доступные темы.` });
      }
      if (resolved.kind === 'builtin') {
        const { historyId } = store.reset(resolved.id);
        broadcastTheme(bridge, historyId, `Тема «${resolved.name}»`, 'ai', false);
        return JSON.stringify({ ok: true, appliedBuiltinId: resolved.id, label: resolved.name, historyId });
      }
      const { historyId, meta } = store.applyCustomTheme(resolved.id);
      broadcastTheme(bridge, historyId, `Тема «${meta.name}»`, 'ai', true);
      return JSON.stringify({ ok: true, appliedPresetId: resolved.id, name: meta.name, historyId });
    }

    if (action === 'delete_preset') {
      const raw = String(args.presetId || args.presetName || '').trim();
      if (!raw) throw new Error('delete_preset requires presetId');
      const resolved = store.resolvePresetId(raw);
      if (!resolved) {
        return JSON.stringify({ ok: false, error: `Тема «${raw}» не найдена.` });
      }
      if (resolved.kind === 'builtin') {
        return JSON.stringify({
          ok: false,
          error: 'Встроенные темы из быстрого выбора нельзя удалить. Можно удалять только кастомные темы.',
        });
      }
      const deleted = store.deleteCustomTheme(resolved.id);
      broadcastTheme(bridge, undefined, undefined, 'ai', true);
      return JSON.stringify({ ok: deleted, deletedId: resolved.id, name: resolved.name });
    }

    if (action === 'history') {
      const { state } = store.getState();
      const history = state.history
        .slice()
        .reverse()
        .map((h) => ({ id: h.id, label: h.label, timestamp: h.timestamp }));
      return JSON.stringify({ ok: true, history, count: history.length });
    }

    if (action === 'revert') {
      const historyId = String(args.historyId || '').trim();
      if (!historyId) throw new Error('revert requires historyId');
      const selective = args.selective === true;
      store.revertTo(historyId, { selective });
      broadcastTheme(bridge, undefined, selective ? 'Выборочный откат темы' : 'Возврат состояния темы', 'ai');
      return JSON.stringify({ ok: true, revertedTo: historyId, selective });
    }

    if (action === 'rename_preset') {
      const raw = String(args.presetId || '').trim();
      const newName = String(args.presetName || '').trim();
      if (!raw || !newName) throw new Error('rename_preset requires presetId and presetName');
      const resolved = store.resolvePresetId(raw);
      if (!resolved) {
        return JSON.stringify({ ok: false, error: `Тема «${raw}» не найдена.` });
      }
      if (resolved.kind === 'builtin') {
        return JSON.stringify({ ok: false, error: 'Встроенные темы нельзя переименовать.' });
      }
      const renamed = store.renameCustomTheme(resolved.id, newName, args.presetDescription);
      broadcastTheme(bridge, undefined, `Переименована тема «${renamed.name}»`, 'ai', true);
      return JSON.stringify({ ok: true, preset: { id: renamed.id, name: renamed.name, mode: renamed.mode } });
    }

    if (action === 'export_preset') {
      const raw = String(args.presetId || args.presetName || '').trim();
      if (!raw) throw new Error('export_preset requires presetId');
      const resolved = store.resolvePresetId(raw);
      if (!resolved || resolved.kind !== 'custom') {
        return JSON.stringify({ ok: false, error: `Кастомная тема «${raw}» не найдена.` });
      }
      const pkg = store.exportThemePackage(resolved.id);
      return JSON.stringify({ ok: true, package: pkg });
    }

    if (action === 'import_preset') {
      if (!args.themePackage || typeof args.themePackage !== 'object') {
        throw new Error('import_preset requires themePackage');
      }
      const imported = store.importThemePackage(args.themePackage);
      broadcastTheme(bridge, undefined, `Импортирована тема «${imported.name}»`, 'ai', true);
      return JSON.stringify({ ok: true, preset: { id: imported.id, name: imported.name, mode: imported.mode } });
    }

    if (action === 'undo') {
      store.undo();
      broadcastTheme(bridge, undefined, 'Откат темы', 'ai');
      return JSON.stringify({ ok: true, undone: true });
    }

    if (action === 'reset') {
      const { historyId } = store.reset(typeof args.baseTheme === 'string' ? args.baseTheme : undefined);
      broadcastTheme(bridge, historyId, 'Тема сброшена', 'ai');
      return JSON.stringify({ ok: true, reset: true, historyId });
    }

    throw new Error(`Unknown workspace_theme action: ${action}`);
  },
};

export const workspaceWallpaperTool: Tool = {
  name: 'workspace_wallpaper',
  definition: {
    name: 'workspace_wallpaper',
    description:
      'Set or update live wallpaper layers in DevX Desktop ("home" for empty new-chat screen, "chat" for full conversation/agent background, "chatColumn" for full-width decorative art framing left/right side gutters, "composerCap" for an overlay along the top rim of the input composer, "composerSurface" for texture inside the composer background/corners). Supports crafted SVGs (no JS), AI image generation (when enabled in settings), CSS gradients, or local image files. Applies live across the whole app immediately.',
    parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['set_svg', 'generate', 'set_gradient', 'set_file', 'update_layer', 'clear'],
          },
          layer: {
            type: 'string',
            enum: ['home', 'chat', 'chatColumn', 'composerCap', 'composerSurface'],
            description: 'Target wallpaper layer.',
          },
          svg: {
            type: 'string',
            description: 'For set_svg: complete valid <svg xmlns="http://www.w3.org/2000/svg" ...> markup. May include inline <style> with @keyframes animations. No <script>, no <!DOCTYPE>, no external URLs.',
          },
          prompt: {
            type: 'string',
            description: 'For generate: detailed wallpaper prompt for AI image generation.',
          },
          aspectRatio: {
            type: 'string',
            description: 'For generate: aspect ratio, e.g. "16:9" (default) or "21:9".',
          },
          gradient: {
            type: 'string',
            description: 'For set_gradient: CSS background value (linear-gradient / radial-gradient / conic-gradient).',
          },
          filePath: {
            type: 'string',
            description: 'For set_file: absolute path to a local .png, .jpg, .jpeg, .webp, or .svg image.',
          },
          opacity: { type: 'number', description: '0 to 1.' },
          blur: { type: 'number', description: 'Blur radius in px (0 to 48).' },
          dim: { type: 'number', description: 'Dark/contrast veil overlay (0 to 0.92).' },
          fit: { type: 'string', enum: ['cover', 'contain', 'tile'] },
          rendering: { type: 'string', enum: ['auto', 'pixelated'] },
          heightPx: { type: 'number', description: 'For composerCap only: overlay height in px (12 to 240, default 36).' },
          offsetYPx: { type: 'number', description: 'For composerCap only: vertical offset in px relative to composer top edge (-160 to 80, default -20).' },
          historyLabel: { type: 'string', description: 'Short summary for the Undo toast.' },
        },
        required: ['action', 'layer'],
      },
  },
  validateArgs(args: any) {
    if (!args || !args.action || !args.layer) {
      throw new Error('workspace_wallpaper requires "action" and "layer"');
    }
    if (!['home', 'chat', 'chatColumn', 'composerCap', 'composerSurface'].includes(args.layer)) {
      throw new Error('layer must be "home", "chat", "chatColumn", "composerCap", or "composerSurface"');
    }
  },
  async execute(args: any) {
    if (!activeBridge && activeProxy) {
      if (!activeProxy.isEnabled()) {
        throw new Error('Кастомизация рабочей области отключена в Настройках → Возможности агента.');
      }
      return activeProxy.execute('workspace_wallpaper', args);
    }
    const bridge = requireBridge();
    const store = bridge.themeStore;
    const action = String(args.action);
    const layer = args.layer as WallpaperLayerKey;

    const layerOpts: Partial<WallpaperLayer> = {};
    if (typeof args.opacity === 'number') layerOpts.opacity = args.opacity;
    if (typeof args.blur === 'number') layerOpts.blur = args.blur;
    if (typeof args.dim === 'number') layerOpts.dim = args.dim;
    if (args.fit === 'cover' || args.fit === 'contain' || args.fit === 'tile') layerOpts.fit = args.fit;
    if (args.rendering === 'auto' || args.rendering === 'pixelated') layerOpts.rendering = args.rendering;
    if (typeof args.heightPx === 'number') layerOpts.heightPx = args.heightPx;
    if (typeof args.offsetYPx === 'number') layerOpts.offsetYPx = args.offsetYPx;

    // When replacing a wallpaper source, clear stale visual props unless explicitly passed
    const resetStaleLayerProps: Record<string, null> = {};
    for (const k of ['blur', 'dim', 'rendering', 'heightPx', 'offsetYPx'] as const) {
      if (!(k in layerOpts)) resetStaleLayerProps[k] = null;
    }

    if (action === 'clear') {
      const label = args.historyLabel || `Убраны обои (${layer})`;
      const { historyId } = store.patchConfig({ wallpapers: { [layer]: null } }, label);
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({ ok: true, cleared: layer, historyId });
    }

    if (action === 'update_layer') {
      const label = args.historyLabel || `Настроены обои (${layer})`;
      const { historyId } = store.patchConfig({ wallpapers: { [layer]: layerOpts } }, label);
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({ ok: true, updated: layer, historyId });
    }

    if (action === 'set_gradient') {
      const grad = sanitizeGradient(args.gradient);
      if (!grad) {
        throw new Error('Invalid CSS gradient (no ";", "{}", "<>", "url()", or "expression()")');
      }
      const label = args.historyLabel || `Градиент на слой ${layer}`;
      const { historyId } = store.patchConfig(
        {
          wallpapers: {
            [layer]: {
              ...resetStaleLayerProps,
              ...layerOpts,
              gradient: grad,
              asset: '' as any,
              opacity: layerOpts.opacity ?? 1,
            },
          },
        },
        label,
      );
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({ ok: true, layer, kind: 'gradient', historyId });
    }

    if (action === 'set_svg') {
      const svg = String(args.svg || '');
      if (!svg.trim()) throw new Error('set_svg requires svg markup');
      const asset = store.saveSvgAsset(svg, `ai-${layer}`);
      const label = args.historyLabel || `SVG-обои (${layer})`;
      const { payload, historyId, warnings } = store.patchConfig(
        {
          wallpapers: {
            [layer]: {
              ...resetStaleLayerProps,
              fit: 'cover',
              opacity: 1,
              ...layerOpts,
              asset,
              gradient: '' as any,
            },
          },
        },
        label,
      );
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({
        ok: true,
        layer,
        kind: 'svg',
        asset,
        layerConfig: payload.state.config.wallpapers?.[layer],
        historyId,
        ...(warnings?.length ? { warnings } : {}),
      });
    }

    if (action === 'set_file') {
      const filePath = String(args.filePath || '').trim();
      if (!filePath || !fs.existsSync(filePath)) {
        throw new Error(`Image file not found: ${filePath}`);
      }
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) throw new Error('filePath must point to a regular file');
      const ext = path.extname(filePath).toLowerCase();
      if (!['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext)) {
        throw new Error(`Unsupported wallpaper extension: ${ext}`);
      }
      const maxBytes = ext === '.svg' ? 512 * 1024 : 6 * 1024 * 1024;
      if (stat.size === 0 || stat.size > maxBytes) {
        throw new Error(`Wallpaper file size must be between 1 and ${Math.round(maxBytes / 1024)} KiB`);
      }
      const buf = fs.readFileSync(filePath);
      const asset = ext === '.svg'
        ? store.saveSvgAsset(buf.toString('utf8'), path.basename(filePath, ext))
        : store.saveAssetBuffer(buf, ext, undefined, path.basename(filePath));
      const label = args.historyLabel || `Обои из файла (${layer})`;
      const { historyId } = store.patchConfig(
        {
          wallpapers: {
            [layer]: {
              ...resetStaleLayerProps,
              fit: 'cover',
              opacity: 1,
              ...layerOpts,
              asset,
              gradient: '' as any,
            },
          },
        },
        label,
      );
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({ ok: true, layer, kind: 'file', asset, historyId });
    }

    if (action === 'generate') {
      if (!bridge.isImageGenEnabled()) {
        return JSON.stringify({
          ok: false,
          reason: 'image_gen_disabled',
          message:
            'Генерация изображений сейчас не включена в Настройках → Возможности и MCP. Вместо неё можно сразу создать красивый анимированный SVG через workspace_wallpaper (action: "set_svg") или CSS-градиент (action: "set_gradient").',
        });
      }
      const prompt = String(args.prompt || '').trim();
      if (!prompt) throw new Error('generate requires prompt');
      const aspectRatio = typeof args.aspectRatio === 'string' && args.aspectRatio.trim() ? args.aspectRatio.trim() : '16:9';
      const gen = await bridge.generateWallpaper(prompt, aspectRatio);
      const asset = store.saveAssetBuffer(gen.buffer, gen.mime, undefined, `gen-${layer}`);
      const label = args.historyLabel || `Сгенерированы обои (${layer})`;
      const { historyId } = store.patchConfig(
        {
          wallpapers: {
            [layer]: {
              ...resetStaleLayerProps,
              fit: 'cover',
              opacity: layer === 'chat' ? 0.6 : 1,
              dim: layer === 'chat' ? 0.35 : 0,
              ...layerOpts,
              asset,
              gradient: '' as any,
            },
          },
        },
        label,
      );
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({ ok: true, layer, kind: 'generated', asset, historyId });
    }

    throw new Error(`Unknown workspace_wallpaper action: ${action}`);
  },
};

export const workspaceWidgetsTool: Tool = {
  name: 'workspace_widgets',
  definition: {
    name: 'workspace_widgets',
    description:
      'Add, move, customize, or remove live HUD widgets anywhere in DevX Desktop (global across Chat & Agent modes). Supported kinds: "context-meter" (live context usage + warning), "token-counter" (tokens & optional cost), "model-pill" (active model), "session-stats" (messages/files/status), "clock-timer" (clock/session/pomodoro), "custom-banner" (custom badge/greeting). Supported slots: "top-left", "top-center", "top-right", "above-composer", "composer-footer", "bottom-left", "bottom-right", "sidebar-footer".',
    parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'add', 'update', 'remove', 'clear'],
          },
          widget: {
            type: 'object',
            description: 'For add/update: { id?, kind, slot, scope? ("all"|"chat"|"agent"), style? ("pill"|"bar"|"card"|"minimal"), accentColor?, bgOpacity?, label?, text?, icon?, showCost?, showPercent?, warnAtPercent?, mode? ("clock"|"session"|"pomodoro"), enabled? }.',
          },
          id: {
            type: 'string',
            description: 'For remove / update: widget ID.',
          },
          historyLabel: {
            type: 'string',
            description: 'Short summary for the Undo toast.',
          },
        },
        required: ['action'],
      },
  },
  validateArgs(args: any) {
    if (!args || !args.action) throw new Error('workspace_widgets requires "action"');
  },
  async execute(args: any) {
    if (!activeBridge && activeProxy) {
      if (!activeProxy.isEnabled()) {
        throw new Error('Кастомизация рабочей области отключена в Настройках → Возможности агента.');
      }
      return activeProxy.execute('workspace_widgets', args);
    }
    const bridge = requireBridge();
    const store = bridge.themeStore;
    const action = String(args.action);
    const currentWidgets: WorkspaceWidget[] = Array.isArray(store.readRawState().config.widgets)
      ? [...store.readRawState().config.widgets!]
      : [];

    if (action === 'list') {
      return JSON.stringify({ ok: true, widgets: currentWidgets });
    }

    if (action === 'clear') {
      const label = args.historyLabel || 'Очищены виджеты';
      const { historyId } = store.patchConfig({ widgets: [] }, label);
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({ ok: true, cleared: true, historyId });
    }

    const VALID_KINDS = ['context-meter', 'token-counter', 'model-pill', 'session-stats', 'clock-timer', 'custom-banner'];
    const VALID_SLOTS = ['top-left', 'top-center', 'top-right', 'above-composer', 'composer-footer', 'bottom-left', 'bottom-right', 'sidebar-footer'];
    const normalizeWidgetId = (raw: string): string =>
      raw.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

    if (action === 'remove') {
      const id = String(args.id || args.widget?.id || '').trim();
      if (!id) throw new Error('remove requires widget id');
      const normId = normalizeWidgetId(id);
      const target = currentWidgets.find((w) => w.id === id) || currentWidgets.find((w) => normId && w.id === normId);
      if (!target) {
        return JSON.stringify({ ok: false, error: `Widget "${id}" not found` });
      }
      const next = currentWidgets.filter((w) => w.id !== target.id);
      const label = args.historyLabel || `Удалён виджет ${target.id}`;
      const { historyId } = store.patchConfig({ widgets: next }, label);
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({ ok: true, removedId: target.id, remaining: next.length, historyId });
    }

    if (action === 'add') {
      const w = args.widget;
      if (!w || !w.kind || !w.slot) throw new Error('add requires widget.kind and widget.slot');
      if (!VALID_KINDS.includes(w.kind)) {
        throw new Error(`Invalid widget kind "${w.kind}". Allowed: ${VALID_KINDS.join(', ')}`);
      }
      if (!VALID_SLOTS.includes(w.slot)) {
        throw new Error(`Invalid widget slot "${w.slot}". Allowed: ${VALID_SLOTS.join(', ')}`);
      }
      const rawId = String(w.id || `w-${w.kind}-${Date.now().toString(36).slice(-4)}`);
      let cleanId = normalizeWidgetId(rawId);
      if (!cleanId || !/^[a-z0-9]/.test(cleanId)) {
        cleanId = `w-${w.kind}-${Date.now().toString(36).slice(-4)}`.slice(0, 48);
      }
      const nextWidget: WorkspaceWidget = {
        ...w,
        id: cleanId,
        enabled: w.enabled !== false,
      };
      const next = [...currentWidgets.filter((x) => x.id !== cleanId), nextWidget];
      const label = args.historyLabel || `Добавлен виджет ${w.kind}`;
      const { payload, historyId, warnings } = store.patchConfig({ widgets: next }, label);
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({
        ok: true,
        widgets: payload.state.config.widgets,
        historyId,
        ...(warnings?.length ? { warnings } : {}),
      });
    }

    if (action === 'update') {
      const id = String(args.id || args.widget?.id || '').trim();
      if (!id) throw new Error('update requires widget id');
      const normId = normalizeWidgetId(id);
      let idx = currentWidgets.findIndex((w) => w.id === id);
      if (idx === -1 && normId) idx = currentWidgets.findIndex((w) => w.id === normId);
      if (idx === -1) throw new Error(`Widget "${id}" not found`);
      const resolvedId = currentWidgets[idx].id;
      if (args.widget?.kind && !VALID_KINDS.includes(args.widget.kind)) {
        throw new Error(`Invalid widget kind "${args.widget.kind}". Allowed: ${VALID_KINDS.join(', ')}`);
      }
      if (args.widget?.slot && !VALID_SLOTS.includes(args.widget.slot)) {
        throw new Error(`Invalid widget slot "${args.widget.slot}". Allowed: ${VALID_SLOTS.join(', ')}`);
      }
      const next = [...currentWidgets];
      next[idx] = { ...next[idx], ...(args.widget || {}), id: resolvedId };
      const label = args.historyLabel || `Обновлён виджет ${resolvedId}`;
      const { payload, historyId, warnings } = store.patchConfig({ widgets: next }, label);
      broadcastTheme(bridge, historyId, label, 'ai');
      return JSON.stringify({
        ok: true,
        widgets: payload.state.config.widgets,
        historyId,
        ...(warnings?.length ? { warnings } : {}),
      });
    }

    throw new Error(`Unknown workspace_widgets action: ${action}`);
  },
};

export const workspaceCustomWidgetTool: Tool = {
  name: 'workspace_custom_widget',
  definition: {
    name: 'workspace_custom_widget',
    description:
      'Create, update, toggle, list, delete, export, or import STANDALONE custom overlay widgets in DevX Desktop (completely decoupled from themes!). Use this whenever the user wants a decorative or overlay widget — e.g. snow cap sitting on top of the prompt composer, animated SVG sticker, particle FX, custom gradient strip, image overlay, or badge — that MUST stay saved when switching/deleting themes, and that the user can visually drag, resize, hide/show, export, and import as .devx-widget.json.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'create', 'update', 'read_svg', 'patch_svg', 'toggle', 'delete', 'export', 'import'],
          description: 'Action to perform. Use "read_svg" to inspect an existing SVG widget code and "patch_svg" to make targeted edits without rewriting the whole SVG!',
        },
        target: { type: 'string', description: 'Exact substring to replace inside the SVG (for action="patch_svg").' },
        replacement: { type: 'string', description: 'Replacement string (for action="patch_svg").' },
        edits: {
          type: 'array',
          description: 'Batch of { target, replacement } edits (for action="patch_svg").',
          items: {
            type: 'object',
            properties: {
              target: { type: 'string' },
              replacement: { type: 'string' },
            },
            required: ['target', 'replacement'],
          },
        },
        id: { type: 'string', description: 'Widget ID (for update/toggle/delete/export).' },
        name: { type: 'string', description: 'Human-readable widget name (e.g. "Снег на панели ввода").' },
        description: { type: 'string', description: 'Optional short description.' },
        enabled: { type: 'boolean', description: 'Whether the widget is visible (false hides without deleting).' },
        locked: { type: 'boolean', description: 'Pin/lock position and size so the user does not drag it accidentally.' },
        trackCursor: {
          type: 'boolean',
          description: 'Enable live cursor tracking (60fps, ZERO JavaScript!). When true, safe sanitized SVG widgets render inline and receive live CSS variables on their wrapper: --devx-cursor-x (-1..1), --devx-cursor-y (-1..1), --devx-cursor-angle (deg), --devx-cursor-dist (0..1). Use CSS transform: translate(calc(var(--devx-cursor-x, 0) * 5px), calc(var(--devx-cursor-y, 0) * 4px)) on eye pupils/heads/ears so characters like axolotls or cats follow the cursor!',
        },
        kind: {
          type: 'string',
          enum: ['svg', 'image', 'gradient', 'particles', 'badge'],
          description: 'Widget content type.',
        },
        anchor: {
          type: 'string',
          enum: ['composer', 'home-composer', 'workspace', 'viewport', 'header'],
          description: 'Where the widget is anchored ("workspace" moves automatically when the sidebar opens/closes!, "composer" for Chat & Agent prompt bar, "home-composer" for New Chat composer, "viewport" for fixed window coordinates, "header" for top bar).',
        },
        scope: {
          type: 'string',
          enum: ['all', 'chat', 'agent', 'home'],
          description: 'Legacy screen filter (prefer visibility).',
        },
        visibility: {
          type: 'object',
          description: 'Fine-grained per-screen visibility: { home?: bool (new empty chat), chat?: bool (chat with messages), agent?: bool (agent mode), settings?: bool (settings screen) }.',
          properties: {
            home: { type: 'boolean' },
            chat: { type: 'boolean' },
            agent: { type: 'boolean' },
            settings: { type: 'boolean' },
          },
        },
        transform: {
          type: 'object',
          description: 'Position, size, alignment & color filters: { x?: px, y?: px, width?: px (omit or 0 for 100%), height?: px, opacity?: 0..1, zLayer?: "front" | "back", align?: "left" | "center" | "right", rotate?: -180..180, hueRotate?: -180..180, brightness?: 0.2..2.0, saturate?: 0..2.5, blur?: 0..24 }.',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number' },
            height: { type: 'number' },
            opacity: { type: 'number' },
            zLayer: { type: 'string', enum: ['front', 'back'] },
            align: { type: 'string', enum: ['left', 'center', 'right'] },
            rotate: { type: 'number' },
            hueRotate: { type: 'number' },
            brightness: { type: 'number' },
            saturate: { type: 'number' },
            blur: { type: 'number' },
          },
        },
        svg: {
          type: 'string',
          description: 'Safe SVG markup for kind="svg" (supports CSS @keyframes animations; no <script>, DOCTYPE, or foreignObject; <= 512 KiB).',
        },
        filePath: {
          type: 'string',
          description: 'Local image file path for kind="image" (.png, .jpg, .webp, .svg).',
        },
        gradient: {
          type: 'string',
          description: 'CSS gradient string for kind="gradient".',
        },
        fit: { type: 'string', enum: ['cover', 'contain', 'fill'] },
        rendering: { type: 'string', enum: ['auto', 'pixelated'] },
        fx: {
          type: 'string',
          enum: ['snowfall', 'pixel-snowfall', 'sparkles', 'petals', 'embers'],
          description: 'Particle effect preset for kind="particles".',
        },
        tint: { type: 'string', description: 'Optional color tint for particles/svg.' },
        text: { type: 'string', description: 'Badge text for kind="badge".' },
        icon: { type: 'string', description: 'Optional emoji/icon for kind="badge".' },
        accentColor: { type: 'string', description: 'Accent color for kind="badge".' },
        package: { type: 'object', description: 'Widget package object (devx-widget-v1) for action="import".' },
      },
      required: ['action'],
    },
  },
  validateArgs(args: any): void {
    if (!args || !args.action) throw new Error('workspace_custom_widget requires "action"');
  },
  async execute(args: any): Promise<string> {
    if (activeProxy) {
      if (!activeProxy.isEnabled()) {
        throw new Error('Кастомизация рабочей области отключена в Настройках → Возможности агента.');
      }
      return activeProxy.execute('workspace_custom_widget', args);
    }
    const bridge = requireBridge();
    const wStore = bridge.widgetStore;
    if (!wStore) {
      throw new Error('Standalone widget store is not initialized in this session.');
    }

    const emit = (label: string) => {
      const payload = wStore.getPayload();
      bridge.broadcast({
        e: 'workspace.widgets',
        ...payload,
        lastChange: { label, source: 'ai', timestamp: Date.now() },
      });
      return payload;
    };

    const action = String(args.action);
    if (action === 'list') {
      const payload = wStore.getPayload();
      return JSON.stringify({ ok: true, count: payload.widgets.length, widgets: payload.widgets });
    }

    if (action === 'create') {
      const kind = String(args.kind || 'svg') as any;
      let imageBuffer: Buffer | undefined;
      let imageName: string | undefined;
      if (kind === 'image') {
        const fp = String(args.filePath || '').trim();
        if (!fp || !fs.existsSync(fp)) {
          throw new Error('kind="image" requires an existing local filePath.');
        }
        imageBuffer = fs.readFileSync(fp);
        imageName = path.basename(fp);
      }
      const created = wStore.create({
        id: args.id,
        name: String(args.name || 'Виджет'),
        description: args.description,
        enabled: args.enabled !== false,
        locked: args.locked === true,
        trackCursor: args.trackCursor === true,
        kind,
        anchor: args.anchor || 'composer',
        scope: args.scope || 'all',
        visibility: args.visibility,
        transform: args.transform,
        svg: args.svg,
        imageBuffer,
        imageName,
        gradient: args.gradient,
        fit: args.fit,
        rendering: args.rendering,
        fx: args.fx,
        tint: args.tint,
        text: args.text,
        icon: args.icon,
        accentColor: args.accentColor,
      });
      emit(`Создан виджет «${created.name}»`);
      return JSON.stringify({
        ok: true,
        widget: created,
        hint: 'Widget is saved independently of themes. The user can drag, resize, hide, export, or import it anytime via Ctrl+Shift+E or Settings → Оформление → Виджеты.',
      });
    }

    if (action === 'update') {
      const id = String(args.id || '').trim();
      if (!id) throw new Error('update requires widget id');
      const updated = wStore.update(id, {
        name: args.name,
        description: args.description,
        enabled: args.enabled,
        locked: args.locked,
        trackCursor: args.trackCursor,
        anchor: args.anchor,
        scope: args.scope,
        visibility: args.visibility,
        transform: args.transform,
        svg: args.svg,
        gradient: args.gradient,
        fit: args.fit,
        rendering: args.rendering,
        fx: args.fx,
        tint: args.tint,
        text: args.text,
        icon: args.icon,
        accentColor: args.accentColor,
      });
      emit(`Обновлён виджет «${updated.name}»`);
      return JSON.stringify({ ok: true, widget: updated });
    }

    if (action === 'read_svg') {
      const id = String(args.id || '').trim();
      if (!id) throw new Error('read_svg requires widget id');
      const svg = wStore.getSvg(id);
      return JSON.stringify({ ok: true, id, svg });
    }

    if (action === 'patch_svg') {
      const id = String(args.id || '').trim();
      if (!id) throw new Error('patch_svg requires widget id');
      const edits = Array.isArray(args.edits) && args.edits.length > 0
        ? args.edits
        : typeof args.target === 'string' && typeof args.replacement === 'string'
          ? [{ target: args.target, replacement: args.replacement }]
          : [];
      const res = wStore.patchSvg(id, edits);
      emit(`Обновлён SVG виджета «${res.widget.name}»`);
      return JSON.stringify({ ok: true, widget: res.widget, applied: res.applied });
    }

    if (action === 'toggle') {
      const id = String(args.id || '').trim();
      if (!id) throw new Error('toggle requires widget id');
      const updated = wStore.toggle(id, typeof args.enabled === 'boolean' ? args.enabled : undefined);
      emit(updated.enabled ? `Показан виджет «${updated.name}»` : `Скрыт виджет «${updated.name}»`);
      return JSON.stringify({ ok: true, widget: updated });
    }

    if (action === 'delete') {
      const id = String(args.id || '').trim();
      if (!id) throw new Error('delete requires widget id');
      const removed = wStore.remove(id);
      emit(`Удалён виджет «${removed.name}»`);
      return JSON.stringify({ ok: true, removedId: removed.id });
    }

    if (action === 'export') {
      const id = String(args.id || '').trim();
      if (!id) throw new Error('export requires widget id');
      const pkg = wStore.exportPackage(id);
      return JSON.stringify({ ok: true, package: pkg });
    }

    if (action === 'import') {
      const imported = wStore.importPackage(args.package);
      emit(`Импортирован виджет «${imported.name}»`);
      return JSON.stringify({ ok: true, widget: imported });
    }

    throw new Error(`Unknown workspace_custom_widget action: ${action}`);
  },
};

export const WORKSPACE_STUDIO_TOOLS: Tool[] = [
  workspaceThemeTool,
  workspaceWallpaperTool,
  workspaceWidgetsTool,
  workspaceCustomWidgetTool,
];
