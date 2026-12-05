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

export function applyTheme(mode: ThemeId): Palette {
  const palette = resolvePalette(mode);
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
  root.style.colorScheme = palette.light ? 'light' : 'dark';
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {}
  return palette;
}
