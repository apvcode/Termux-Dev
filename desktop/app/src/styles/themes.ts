export type ThemeId =
  | 'system'
  | 'black'
  | 'gray'
  | 'light'
  | 'midnight'
  | 'forest'
  | 'dusk'
  | 'ember'
  | 'ocean'
  | 'paper'
  | 'sakura'
  | 'mint';

export interface Palette {
  id: Exclude<ThemeId, 'system'>;
  label: string;
  bg: string;
  drawer: string;
  card: string;
  cardInner: string;
  outline: string;
  text: string;
  textSecondary: string;
  textDisabled: string;
  accent: string;
  onAccent: string;
  success: string;
  warning: string;
  danger: string;
  light: boolean;
}

export const PALETTES: Record<Exclude<ThemeId, 'system'>, Palette> = {
  black: {
    id: 'black',
    label: 'OLED Black',
    bg: '#000000',
    drawer: '#1A1A1A',
    card: '#2A2A2A',
    cardInner: '#111111',
    outline: '#3A3A3A',
    text: '#F2F2F2',
    textSecondary: '#9A9A9A',
    textDisabled: '#5C5C5C',
    accent: '#FFFFFF',
    onAccent: '#000000',
    success: '#3FB950',
    warning: '#E3A008',
    danger: '#F0524F',
    light: false,
  },
  gray: {
    id: 'gray',
    label: 'Тёмно-серая',
    bg: '#161616',
    drawer: '#212121',
    card: '#2E2E2E',
    cardInner: '#1C1C1C',
    outline: '#444444',
    text: '#F0F0F0',
    textSecondary: '#A0A0A0',
    textDisabled: '#666666',
    accent: '#FFFFFF',
    onAccent: '#000000',
    success: '#3FB950',
    warning: '#E3A008',
    danger: '#F0524F',
    light: false,
  },
  light: {
    id: 'light',
    label: 'Светлая',
    bg: '#FFFFFF',
    drawer: '#F1F1F1',
    card: '#EBEBEB',
    cardInner: '#F5F5F5',
    outline: '#D6D6D6',
    text: '#141414',
    textSecondary: '#6B6B6B',
    textDisabled: '#A6A6A6',
    accent: '#000000',
    onAccent: '#FFFFFF',
    success: '#1F8A37',
    warning: '#B77900',
    danger: '#D13B38',
    light: true,
  },
  midnight: {
    id: 'midnight',
    label: 'Полночь',
    bg: '#0B1020',
    drawer: '#121A30',
    card: '#1B2644',
    cardInner: '#0F1630',
    outline: '#2B3A63',
    text: '#E8EEFF',
    textSecondary: '#93A2C7',
    textDisabled: '#55638A',
    accent: '#8AB4FF',
    onAccent: '#0B1020',
    success: '#3FB950',
    warning: '#E3A008',
    danger: '#F0524F',
    light: false,
  },
  forest: {
    id: 'forest',
    label: 'Лес',
    bg: '#0A1410',
    drawer: '#111F19',
    card: '#1A2E24',
    cardInner: '#0E1A14',
    outline: '#2A4538',
    text: '#E6F4EC',
    textSecondary: '#8FB09F',
    textDisabled: '#4F6E5E',
    accent: '#7AD9A0',
    onAccent: '#08140E',
    success: '#3FB950',
    warning: '#E3A008',
    danger: '#F0524F',
    light: false,
  },
  dusk: {
    id: 'dusk',
    label: 'Сумерки',
    bg: '#120C1C',
    drawer: '#1B1329',
    card: '#2A1E40',
    cardInner: '#170F24',
    outline: '#41305F',
    text: '#F0E8FF',
    textSecondary: '#A899C7',
    textDisabled: '#65577F',
    accent: '#C4A1FF',
    onAccent: '#140A22',
    success: '#3FB950',
    warning: '#E3A008',
    danger: '#F0524F',
    light: false,
  },
  ember: {
    id: 'ember',
    label: 'Угли',
    bg: '#140E0A',
    drawer: '#1E1511',
    card: '#2E2019',
    cardInner: '#19110D',
    outline: '#4A3428',
    text: '#F7EBE0',
    textSecondary: '#BBA08C',
    textDisabled: '#6F5A4B',
    accent: '#FFB86B',
    onAccent: '#1A0E05',
    success: '#3FB950',
    warning: '#E3A008',
    danger: '#F0524F',
    light: false,
  },
  ocean: {
    id: 'ocean',
    label: 'Океан',
    bg: '#061417',
    drawer: '#0D2125',
    card: '#15333A',
    cardInner: '#0A1C20',
    outline: '#22505A',
    text: '#E3F6F8',
    textSecondary: '#88B4BA',
    textDisabled: '#4A7279',
    accent: '#5CE1E6',
    onAccent: '#04181A',
    success: '#3FB950',
    warning: '#E3A008',
    danger: '#F0524F',
    light: false,
  },
  paper: {
    id: 'paper',
    label: 'Бумага',
    bg: '#FAF6EE',
    drawer: '#F1EBDD',
    card: '#E9E1CF',
    cardInner: '#F5EFE2',
    outline: '#D9CFB8',
    text: '#2A2418',
    textSecondary: '#7A6F58',
    textDisabled: '#B3A98F',
    accent: '#5A3A12',
    onAccent: '#FFF8EA',
    success: '#1F8A37',
    warning: '#B77900',
    danger: '#D13B38',
    light: true,
  },
  sakura: {
    id: 'sakura',
    label: 'Сакура',
    bg: '#FFF7F9',
    drawer: '#FCEAF0',
    card: '#F7DCE6',
    cardInner: '#FDF0F4',
    outline: '#EBC4D3',
    text: '#2B1620',
    textSecondary: '#85596B',
    textDisabled: '#C4A0B0',
    accent: '#C2185B',
    onAccent: '#FFFFFF',
    success: '#1F8A37',
    warning: '#B77900',
    danger: '#D13B38',
    light: true,
  },
  mint: {
    id: 'mint',
    label: 'Мята',
    bg: '#F4FBF7',
    drawer: '#E6F4EC',
    card: '#D6EBDF',
    cardInner: '#EEF8F2',
    outline: '#BBD9C8',
    text: '#10241A',
    textSecondary: '#4F7562',
    textDisabled: '#9BBBA9',
    accent: '#1B7A4B',
    onAccent: '#FFFFFF',
    success: '#1F8A37',
    warning: '#B77900',
    danger: '#D13B38',
    light: true,
  },
};

export const THEME_LIST: Array<{ id: ThemeId; label: string }> = [
  { id: 'system', label: 'Системная' },
  ...Object.values(PALETTES).map((p) => ({ id: p.id, label: p.label })),
];

const STORAGE_KEY = 'devx.theme';

export function getSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) as ThemeId | null;
    if (raw === 'system' || (raw && raw in PALETTES)) return raw;
  } catch {}
  return 'black';
}

export function resolvePalette(mode: ThemeId): Palette {
  if (mode === 'system') {
    const dark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    return dark ? PALETTES.black : PALETTES.light;
  }
  return PALETTES[mode] ?? PALETTES.black;
}

const THEME_GLOW_TOKENS: Record<
  Exclude<ThemeId, 'system'>,
  { chatA: string; chatB: string; agentA: string; agentB: string; rim: string }
> = {
  black: {
    chatA: 'rgba(120, 128, 255, 0.24)',
    chatB: 'rgba(56, 189, 248, 0.12)',
    agentA: 'rgba(20, 184, 166, 0.24)',
    agentB: 'rgba(56, 189, 248, 0.12)',
    rim: 'rgba(165, 180, 252, 0.26)',
  },
  gray: {
    chatA: 'rgba(99, 102, 241, 0.16)',
    chatB: 'rgba(56, 189, 248, 0.08)',
    agentA: 'rgba(20, 184, 166, 0.18)',
    agentB: 'rgba(56, 189, 248, 0.08)',
    rim: 'rgba(148, 163, 184, 0.16)',
  },
  light: {
    chatA: 'rgba(99, 102, 241, 0.13)',
    chatB: 'rgba(56, 189, 248, 0.08)',
    agentA: 'rgba(13, 148, 136, 0.14)',
    agentB: 'rgba(56, 189, 248, 0.08)',
    rim: 'rgba(99, 102, 241, 0.22)',
  },
  midnight: {
    chatA: 'rgba(138, 180, 255, 0.24)',
    chatB: 'rgba(99, 102, 241, 0.14)',
    agentA: 'rgba(56, 189, 248, 0.24)',
    agentB: 'rgba(45, 212, 191, 0.12)',
    rim: 'rgba(138, 180, 255, 0.34)',
  },
  forest: {
    chatA: 'rgba(122, 217, 160, 0.22)',
    chatB: 'rgba(45, 212, 191, 0.12)',
    agentA: 'rgba(52, 211, 153, 0.24)',
    agentB: 'rgba(34, 211, 238, 0.10)',
    rim: 'rgba(122, 217, 160, 0.32)',
  },
  dusk: {
    chatA: 'rgba(196, 161, 255, 0.24)',
    chatB: 'rgba(244, 114, 182, 0.12)',
    agentA: 'rgba(167, 139, 250, 0.22)',
    agentB: 'rgba(45, 212, 191, 0.12)',
    rim: 'rgba(196, 161, 255, 0.34)',
  },
  ember: {
    chatA: 'rgba(255, 184, 107, 0.22)',
    chatB: 'rgba(248, 113, 113, 0.12)',
    agentA: 'rgba(251, 146, 60, 0.22)',
    agentB: 'rgba(45, 212, 191, 0.10)',
    rim: 'rgba(255, 184, 107, 0.34)',
  },
  ocean: {
    chatA: 'rgba(92, 225, 230, 0.22)',
    chatB: 'rgba(56, 189, 248, 0.12)',
    agentA: 'rgba(45, 212, 191, 0.24)',
    agentB: 'rgba(92, 225, 230, 0.12)',
    rim: 'rgba(92, 225, 230, 0.34)',
  },
  paper: {
    chatA: 'rgba(180, 130, 70, 0.16)',
    chatB: 'rgba(217, 119, 6, 0.08)',
    agentA: 'rgba(13, 148, 136, 0.14)',
    agentB: 'rgba(180, 130, 70, 0.08)',
    rim: 'rgba(90, 58, 18, 0.24)',
  },
  sakura: {
    chatA: 'rgba(236, 72, 153, 0.15)',
    chatB: 'rgba(168, 85, 247, 0.09)',
    agentA: 'rgba(194, 24, 91, 0.14)',
    agentB: 'rgba(45, 212, 191, 0.09)',
    rim: 'rgba(194, 24, 91, 0.26)',
  },
  mint: {
    chatA: 'rgba(27, 122, 75, 0.16)',
    chatB: 'rgba(20, 184, 166, 0.09)',
    agentA: 'rgba(13, 148, 136, 0.18)',
    agentB: 'rgba(27, 122, 75, 0.09)',
    rim: 'rgba(27, 122, 75, 0.26)',
  },
};

export function applyTheme(mode: ThemeId): Palette {
  const palette = resolvePalette(mode);
  const glow = THEME_GLOW_TOKENS[palette.id] ?? THEME_GLOW_TOKENS.black;
  const root = document.documentElement;
  root.style.setProperty('--devx-bg', palette.bg);
  root.style.setProperty('--devx-drawer', palette.drawer);
  root.style.setProperty('--devx-card', palette.card);
  root.style.setProperty('--devx-card-inner', palette.cardInner);
  root.style.setProperty('--devx-outline', palette.outline);
  root.style.setProperty('--devx-text', palette.text);
  root.style.setProperty('--devx-text-secondary', palette.textSecondary);
  root.style.setProperty('--devx-text-disabled', palette.textDisabled);
  root.style.setProperty('--devx-accent', palette.accent);
  root.style.setProperty('--devx-on-accent', palette.onAccent);
  root.style.setProperty('--devx-success', palette.success);
  root.style.setProperty('--devx-warning', palette.warning);
  root.style.setProperty('--devx-danger', palette.danger);
  root.style.setProperty('--devx-glow-chat-a', glow.chatA);
  root.style.setProperty('--devx-glow-chat-b', glow.chatB);
  root.style.setProperty('--devx-glow-agent-a', glow.agentA);
  root.style.setProperty('--devx-glow-agent-b', glow.agentB);
  root.style.setProperty('--devx-glow-rim', glow.rim);
  root.style.colorScheme = palette.light ? 'light' : 'dark';
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {}
  return palette;
}

export interface WallpaperLayerConfig {
  asset?: string;
  gradient?: string;
  opacity?: number;
  blur?: number;
  dim?: number;
  fit?: 'cover' | 'contain' | 'tile';
  rendering?: 'auto' | 'pixelated';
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

export interface WorkspaceWidgetConfig {
  id: string;
  kind: 'context-meter' | 'token-counter' | 'model-pill' | 'session-stats' | 'clock-timer' | 'custom-banner';
  slot:
    | 'top-left'
    | 'top-center'
    | 'top-right'
    | 'above-composer'
    | 'composer-footer'
    | 'bottom-left'
    | 'bottom-right'
    | 'sidebar-footer';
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
  mode?: 'dark' | 'light';
  colors?: WorkspaceColorOverrides;
  wallpapers?: {
    home?: WallpaperLayerConfig | null;
    chat?: WallpaperLayerConfig | null;
    chatColumn?: WallpaperLayerConfig | null;
  };
  typography?: {
    uiFont?: string;
    chatFont?: string;
    monoFont?: string;
    fontSizePx?: number;
    lineHeight?: number;
  };
  layout?: {
    chatMaxWidthPx?: number;
    bubbleRadiusPx?: number;
    composerRadiusPx?: number;
    composerMaxWidthPx?: number;
    composerMinHeightPx?: number;
    sidebarWidthPx?: number;
    messageStyle?: 'default' | 'glass' | 'minimal' | 'transparent-ai';
    greetingText?: string;
    greetingSizePx?: number;
    greetingStyle?: 'auto' | 'pill' | 'plain' | 'hidden';
  };
  effects?: {
    glassMode?: 'off' | 'blur' | 'liquid';
    thinkingGlow?: boolean;
    idleCosmos?: boolean;
    ambientFx?: 'none' | 'bubbles' | 'grid' | 'stars' | 'grain';
    ambientOpacity?: number;
  };
  widgets?: WorkspaceWidgetConfig[];
}

const OPTIONAL_CSS_VARS: Array<string> = [
  '--devx-user-bubble-bg',
  '--devx-user-bubble-text',
  '--devx-assistant-surface',
  '--devx-composer-bg',
  '--devx-composer-border',
  '--devx-font-ui',
  '--devx-font-chat',
  '--devx-font-mono',
  '--devx-chat-font-size',
  '--devx-chat-line-height',
  '--devx-chat-max-width',
  '--devx-bubble-radius',
  '--devx-composer-radius',
  '--devx-composer-max-width',
  '--devx-composer-min-height',
  '--devx-sidebar-width',
  '--devx-greeting-size',
];

function setOrRemove(root: HTMLElement, prop: string, val?: string | number): void {
  if (val === undefined || val === null || val === '') {
    root.style.removeProperty(prop);
  } else {
    root.style.setProperty(prop, String(val));
  }
}

let themeMorphTimer: number | null = null;
let themeInitialized = false;

function triggerThemeMorph(root: HTMLElement): void {
  if (!themeInitialized) {
    themeInitialized = true;
    return;
  }
  root.classList.add('devx-theme-morphing');
  if (themeMorphTimer !== null) window.clearTimeout(themeMorphTimer);
  themeMorphTimer = window.setTimeout(() => {
    root.classList.remove('devx-theme-morphing');
    themeMorphTimer = null;
  }, 520);
}

function toggleAttr(root: HTMLElement, attr: string, on: boolean): void {
  if (on) root.setAttribute(attr, '1');
  else root.removeAttribute(attr);
}

const WS_FLAG_ATTRS = [
  'data-ws-font-ui',
  'data-ws-font-chat',
  'data-ws-font-mono',
  'data-ws-chat-width',
  'data-ws-font-size',
  'data-ws-line-height',
  'data-ws-bubble-radius',
  'data-ws-user-bubble-bg',
  'data-ws-user-bubble-text',
  'data-ws-assistant-surface',
  'data-ws-composer-radius',
  'data-ws-composer-bg',
  'data-ws-composer-border',
  'data-ws-greeting-size',
  'data-ws-composer-width',
  'data-ws-composer-height',
  'data-ws-sidebar-width',
];

export function applyWorkspaceTheme(
  config: WorkspaceThemeConfig | null | undefined,
  fallbackBaseTheme?: ThemeId,
): void {
  const root = document.documentElement;
  triggerThemeMorph(root);
  const baseId = (
    config?.baseTheme && (config.baseTheme === 'system' || config.baseTheme in PALETTES)
      ? config.baseTheme
      : fallbackBaseTheme ?? getSavedTheme()
  ) as ThemeId;

  const palette = applyTheme(baseId);

  if (!config) {
    for (const v of OPTIONAL_CSS_VARS) root.style.removeProperty(v);
    for (const a of WS_FLAG_ATTRS) root.removeAttribute(a);
    root.removeAttribute('data-message-style');
    root.removeAttribute('data-greeting-style');
    root.removeAttribute('data-has-chat-wallpaper');
    return;
  }

  const c = config.colors ?? {};
  // Prevent invisible text if user/AI accidentally picks identical fg/bg
  const effBg = (c.bg || palette.bg).toLowerCase();
  const effText = (c.text || palette.text).toLowerCase();

  const setIfDefined = (prop: string, val?: string) => {
    if (val !== undefined && val !== null && val !== '') {
      root.style.setProperty(prop, val);
    }
  };

  setIfDefined('--devx-bg', c.bg);
  setIfDefined('--devx-drawer', c.drawer);
  setIfDefined('--devx-card', c.card);
  setIfDefined('--devx-card-inner', c.cardInner);
  setIfDefined('--devx-outline', c.outline);
  setIfDefined('--devx-text', effText === effBg ? palette.text : c.text);
  setIfDefined('--devx-text-secondary', c.textSecondary);
  setIfDefined('--devx-text-disabled', c.textDisabled);
  setIfDefined('--devx-accent', c.accent);
  setIfDefined('--devx-on-accent', c.onAccent);
  setIfDefined('--devx-success', c.success);
  setIfDefined('--devx-warning', c.warning);
  setIfDefined('--devx-danger', c.danger);
  setIfDefined('--devx-glow-chat-a', c.glowChatA);
  setIfDefined('--devx-glow-chat-b', c.glowChatB);
  setIfDefined('--devx-glow-agent-a', c.glowAgentA);
  setIfDefined('--devx-glow-agent-b', c.glowAgentB);
  setIfDefined('--devx-glow-rim', c.glowRim);

  setOrRemove(root, '--devx-user-bubble-bg', c.userBubbleBg);
  setOrRemove(root, '--devx-user-bubble-text', c.userBubbleText);
  setOrRemove(root, '--devx-assistant-surface', c.assistantSurface);
  setOrRemove(root, '--devx-composer-bg', c.composerBg);
  setOrRemove(root, '--devx-composer-border', c.composerBorder);

  toggleAttr(root, 'data-ws-user-bubble-bg', Boolean(c.userBubbleBg));
  toggleAttr(root, 'data-ws-user-bubble-text', Boolean(c.userBubbleText));
  toggleAttr(root, 'data-ws-assistant-surface', Boolean(c.assistantSurface));
  toggleAttr(root, 'data-ws-composer-bg', Boolean(c.composerBg));
  toggleAttr(root, 'data-ws-composer-border', Boolean(c.composerBorder));

  if (config.mode === 'light' || config.mode === 'dark') {
    root.style.colorScheme = config.mode;
  }

  const t = config.typography ?? {};
  setOrRemove(root, '--devx-font-ui', t.uiFont);
  setOrRemove(root, '--devx-font-chat', t.chatFont);
  setOrRemove(root, '--devx-font-mono', t.monoFont);
  setOrRemove(root, '--devx-chat-font-size', typeof t.fontSizePx === 'number' ? `${t.fontSizePx}px` : undefined);
  setOrRemove(root, '--devx-chat-line-height', typeof t.lineHeight === 'number' ? String(t.lineHeight) : undefined);

  toggleAttr(root, 'data-ws-font-ui', Boolean(t.uiFont));
  toggleAttr(root, 'data-ws-font-chat', Boolean(t.chatFont));
  toggleAttr(root, 'data-ws-font-mono', Boolean(t.monoFont));
  toggleAttr(root, 'data-ws-font-size', typeof t.fontSizePx === 'number');
  toggleAttr(root, 'data-ws-line-height', typeof t.lineHeight === 'number');

  const l = config.layout ?? {};
  setOrRemove(root, '--devx-chat-max-width', typeof l.chatMaxWidthPx === 'number' ? `${l.chatMaxWidthPx}px` : undefined);
  setOrRemove(root, '--devx-bubble-radius', typeof l.bubbleRadiusPx === 'number' ? `${l.bubbleRadiusPx}px` : undefined);
  setOrRemove(root, '--devx-composer-radius', typeof l.composerRadiusPx === 'number' ? `${l.composerRadiusPx}px` : undefined);
  setOrRemove(root, '--devx-composer-max-width', typeof l.composerMaxWidthPx === 'number' ? `${l.composerMaxWidthPx}px` : undefined);
  setOrRemove(root, '--devx-composer-min-height', typeof l.composerMinHeightPx === 'number' ? `${l.composerMinHeightPx}px` : undefined);
  setOrRemove(root, '--devx-sidebar-width', typeof l.sidebarWidthPx === 'number' ? `${l.sidebarWidthPx}px` : undefined);
  setOrRemove(root, '--devx-greeting-size', typeof l.greetingSizePx === 'number' ? `${l.greetingSizePx}px` : undefined);

  toggleAttr(root, 'data-ws-chat-width', typeof l.chatMaxWidthPx === 'number');
  toggleAttr(root, 'data-ws-bubble-radius', typeof l.bubbleRadiusPx === 'number');
  toggleAttr(root, 'data-ws-composer-radius', typeof l.composerRadiusPx === 'number');
  toggleAttr(root, 'data-ws-composer-width', typeof l.composerMaxWidthPx === 'number');
  toggleAttr(root, 'data-ws-composer-height', typeof l.composerMinHeightPx === 'number');
  toggleAttr(root, 'data-ws-sidebar-width', typeof l.sidebarWidthPx === 'number');
  toggleAttr(root, 'data-ws-greeting-size', typeof l.greetingSizePx === 'number');

  if (l.greetingStyle && l.greetingStyle !== 'auto') {
    root.setAttribute('data-greeting-style', l.greetingStyle);
  } else {
    root.removeAttribute('data-greeting-style');
  }

  if (l.messageStyle && l.messageStyle !== 'default') {
    root.setAttribute('data-message-style', l.messageStyle);
  } else {
    root.removeAttribute('data-message-style');
  }

  const hasChatWp = Boolean(config.wallpapers?.chat?.asset || config.wallpapers?.chat?.gradient);
  if (hasChatWp) {
    root.setAttribute('data-has-chat-wallpaper', '1');
  } else {
    root.removeAttribute('data-has-chat-wallpaper');
  }

  const fx = config.effects;
  if (fx) {
    let prefsDirty = false;
    try {
      if (fx.glassMode === 'off' || fx.glassMode === 'blur' || fx.glassMode === 'liquid') {
        const blurVal = fx.glassMode === 'off' ? '0' : fx.glassMode === 'liquid' ? 'liquid' : '1';
        if (localStorage.getItem('devx.blur') !== blurVal) {
          localStorage.setItem('devx.blur', blurVal);
          localStorage.setItem('devx.glassMode', fx.glassMode);
          prefsDirty = true;
        }
      }
      if (typeof fx.thinkingGlow === 'boolean') {
        const next = fx.thinkingGlow ? '1' : '0';
        if (localStorage.getItem('devx.glow') !== next) {
          localStorage.setItem('devx.glow', next);
          prefsDirty = true;
        }
      }
      if (typeof fx.idleCosmos === 'boolean') {
        const next = fx.idleCosmos ? '1' : '0';
        if (localStorage.getItem('devx.idleCosmos') !== next) {
          localStorage.setItem('devx.idleCosmos', next);
          prefsDirty = true;
        }
      }
    } catch {}
    if (prefsDirty) {
      window.dispatchEvent(new Event('devx:prefs-changed'));
    }
  }
}
