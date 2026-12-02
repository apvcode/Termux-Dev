import { LiveBlock } from './liveblock.js';
import { splitKeys } from './keys.js';
import { PermissionInput, PermissionOutput } from './permission.js';
import { THEME_IDS, getTheme, renderSwatch, renderThemePreview } from './theme.js';
import { palette } from './ui.js';
import { displayWidth, padEndWidth, stripAnsi, truncateWidth, wrapText, wrapWords } from './width.js';
import { runFinder, runTextInput, type FinderItem, type TextInputOptions } from './finder.js';
import { LANGUAGE_IDS, languageName, t } from '../core/i18n.js';
import {
  EMPTY_WEB_SEARCH,
  WEB_PROVIDERS,
  WebProviderId,
  WebProviderInfo,
  WebSearchSettings,
  providerInfo,
  webSearchReady,
  withWebProvider,
  withWebSearchKey,
  withWebSearchUrl,
} from '../core/web-search.js';

export { wrapWords };

/**
 * The settings screen: one panel that is redrawn in place (nothing piles up in the
 * scrollback), moves with the arrow keys without wrapping around at the ends, and applies
 * every change immediately, so a theme can be judged on the panel itself.
 *
 * Rendering is a pure function of the state; `runSettings` only adds the keyboard.
 */

export const ITERATION_STEPS = [10, 20, 30, 50, 100, 200, 500, 9999];
/** Limits for the cost of a session, in USD; 0 is no limit. */
export const COST_LIMIT_STEPS = [0, 0.5, 1, 2, 5, 10, 20, 50];

export interface SettingsState {
  themeId: string;
  pureBlack: boolean;
  autoApprove: boolean;
  /** Extra: with YOLO on, nothing is asked at all (dangerous commands and credential files too). */
  extra?: boolean;
  maxIterations: number;
  memory: boolean;
  updates: boolean;
  /** The most a session may cost, USD; 0 for no limit. */
  costLimit: number;
  /** Interface language id (see core/i18n.ts). */
  language: string;
  /** devx Remote starts together with the computer (so the phone can connect without a terminal). */
  remoteAutostart: boolean;
  /** The codebase map (files and their symbols) goes into the system prompt. */
  codebaseMap: boolean;
  /** The service web_search asks (see core/web-search.ts). */
  webSearch?: WebSearchSettings;
}

export type SettingKey = 'theme' | 'pureBlack' | 'autoApprove' | 'extra' | 'maxIterations' | 'memory' | 'updates' | 'codebaseMap' | 'webSearch' | 'costLimit' | 'language' | 'remoteAutostart' | 'about';

type SectionKey = 'appearance' | 'agent' | 'general' | 'about';

interface RowDef {
  key: SettingKey;
  sectionKey: SectionKey;
  /** The texts follow the interface language, so they are read when drawn, not when loaded. */
  readonly section: string;
  readonly label: string;
  readonly short: string;
  kind: 'choice' | 'toggle' | 'info';
}

function row(key: SettingKey, sectionKey: SectionKey, kind: RowDef['kind']): RowDef {
  return {
    key,
    sectionKey,
    kind,
    get section() { return t(`settings.section.${sectionKey}` as const); },
    get label() { return t(`settings.row.${key}` as const); },
    get short() { return t(`settings.short.${key}` as const); },
  };
}

export const ROWS: RowDef[] = [
  row('theme', 'appearance', 'choice'),
  row('pureBlack', 'appearance', 'toggle'),
  row('autoApprove', 'agent', 'toggle'),
  row('extra', 'agent', 'toggle'),
  row('maxIterations', 'agent', 'choice'),
  row('memory', 'agent', 'toggle'),
  row('updates', 'agent', 'toggle'),
  row('codebaseMap', 'agent', 'toggle'),
  row('webSearch', 'agent', 'choice'),
  row('costLimit', 'agent', 'choice'),
  row('remoteAutostart', 'general', 'toggle'),
  row('language', 'general', 'choice'),
  row('about', 'about', 'info'),
];

/** The rows on screen: Extra is there only while YOLO is on. */
export function visibleRows(state: SettingsState): RowDef[] {
  return ROWS.filter((r) => r.key !== 'extra' || state.autoApprove);
}

const hintFor = (key: SettingKey): string => t(`settings.hint.${key}` as const);

// ───────────────────────── state changes (pure) ─────────────────────────

export type Direction = 1 | -1;

function cycle<T>(items: T[], current: T, direction: Direction): T {
  const index = items.indexOf(current);
  if (index === -1) return items[direction === 1 ? 0 : items.length - 1];
  return items[(index + direction + items.length) % items.length];
}

/** Closest step of the iteration list, for values set by hand in the config file. */
function nearestStep(value: number): number {
  return ITERATION_STEPS.reduce((best, step) => (Math.abs(step - value) < Math.abs(best - value) ? step : best), ITERATION_STEPS[0]);
}

/**
 * Applies one key press to a setting. Left/right move through the values of a choice;
 * toggles flip whichever way you press. The input state is never modified.
 */
export function changeSetting(state: SettingsState, key: SettingKey, direction: Direction): SettingsState {
  switch (key) {
    case 'theme':
      return { ...state, themeId: cycle(THEME_IDS, getTheme(state.themeId).id, direction) };
    case 'maxIterations': {
      const current = ITERATION_STEPS.includes(state.maxIterations) ? state.maxIterations : nearestStep(state.maxIterations);
      return { ...state, maxIterations: cycle(ITERATION_STEPS, current, direction) };
    }
    case 'pureBlack':
      return { ...state, pureBlack: !state.pureBlack };
    case 'autoApprove':
      // Extra goes with YOLO: without it there is nothing to take the questions away from.
      return { ...state, autoApprove: !state.autoApprove, extra: state.autoApprove ? false : !!state.extra };
    case 'extra':
      return state.autoApprove ? { ...state, extra: !state.extra } : state;
    case 'memory':
      return { ...state, memory: !state.memory };
    case 'updates':
      return { ...state, updates: !state.updates };
    case 'codebaseMap':
      return { ...state, codebaseMap: !state.codebaseMap };
    case 'webSearch':
      // The arrows never change the service: a web search is chosen by pressing Enter and picking from the list.
      return state;
    case 'costLimit': {
      const current = COST_LIMIT_STEPS.reduce((best, step) => (Math.abs(step - state.costLimit) < Math.abs(best - state.costLimit) ? step : best), COST_LIMIT_STEPS[0]);
      return { ...state, costLimit: cycle(COST_LIMIT_STEPS, current, direction) };
    }
    case 'remoteAutostart':
      return { ...state, remoteAutostart: !state.remoteAutostart };
    case 'language':
      return { ...state, language: cycle(LANGUAGE_IDS, LANGUAGE_IDS.includes(state.language) ? state.language : LANGUAGE_IDS[0], direction) };
    default:
      return state;
  }
}

/** Moves the focus one row. It stops at the first and the last row instead of wrapping. */
export function moveFocus(focus: number, delta: number, count: number = ROWS.length): number {
  return Math.max(0, Math.min(count - 1, focus + delta));
}

// ───────────────────────── rendering ─────────────────────────

const LABEL_WIDTH = 21;
const SHORT_LABEL_WIDTH = 11;

/** A column wide enough for the longest label of the current language (never narrower than the English one). */
const labelColumn = (pick: (r: RowDef) => string, least: number, most: number): number =>
  Math.min(most, Math.max(least, ...ROWS.map((r) => displayWidth(pick(r)))));


function formatIterations(n: number): string {
  return n >= 9999 ? t('settings.value.unlimited') : t('settings.value.steps', { n });
}

function onOff(on: boolean, onColor = palette.ok, glyph = '●'): string {
  return on ? onColor(`${glyph} ${t('settings.value.on')}`) : palette.faint(`○ ${t('settings.value.off')}`);
}

/** The current value of a row, styled; `room` is the number of cells available. */
function valueText(key: SettingKey, state: SettingsState, version: string, room: number, withSwatch: boolean): string {
  switch (key) {
    case 'theme': {
      const theme = getTheme(state.themeId);
      const swatch = withSwatch ? renderSwatch(theme) + '  ' : theme.tokens.accent(theme.symbol) + ' ';
      const used = withSwatch ? 9 : 2;
      return swatch + palette.text(truncateWidth(theme.name, Math.max(4, room - used)));
    }
    case 'pureBlack':
      return onOff(state.pureBlack);
    case 'autoApprove':
      return onOff(state.autoApprove, palette.yolo, '▲');
    case 'extra':
      return onOff(!!state.extra, palette.err, '▲');
    case 'maxIterations':
      return palette.text(formatIterations(state.maxIterations));
    case 'memory':
      return onOff(state.memory);
    case 'updates':
      return onOff(state.updates);
    case 'codebaseMap':
      return onOff(state.codebaseMap);
    case 'webSearch': {
      const settings = state.webSearch ?? { provider: 'auto' as WebProviderId, keys: {}, urls: {} };
      const info = WEB_PROVIDERS.find((p) => p.id === settings.provider) ?? WEB_PROVIDERS[0];
      const name = t(`settings.webSearch.provider.${info.id}` as const);
      // A service that is chosen but has no key yet is marked, so the row never looks ready when it is not.
      const mark = info.id === 'auto' || webSearchReady(settings) ? '' : palette.warn(' !');
      return palette.text(truncateWidth(name, Math.max(4, room - 3))) + mark;
    }
    case 'costLimit':
      return state.costLimit > 0 ? palette.text(`$${state.costLimit}`) : palette.faint(`○ ${t('settings.value.off')}`);
    case 'remoteAutostart':
      return onOff(state.remoteAutostart);
    case 'language':
      return palette.text(truncateWidth(languageName(state.language), Math.max(4, room)));
    case 'about':
      return palette.muted(`v${version}`);
  }
}

/**
 * The line under the web search row: which service is in use and whether it has what it needs.
 * It says one thing in one sentence, because the hint above it is already cut on a phone.
 */
function webSearchNote(state: SettingsState): string {
  const settings = state.webSearch ?? EMPTY_WEB_SEARCH;
  const info = WEB_PROVIDERS.find((p) => p.id === settings.provider) ?? WEB_PROVIDERS[0];
  if (info.id === 'auto') return t('settings.webSearch.note.auto');
  const vars = { provider: t(`settings.webSearch.provider.${info.id}` as const) };
  if (webSearchReady(settings)) return t('settings.webSearch.note.on', vars);
  // A service of the user's own needs an address even when it has no key at all.
  return t(info.needsUrl && !settings.urls[info.id] ? 'settings.webSearch.note.missingUrl' : 'settings.webSearch.note.missing', vars);
}

/** Help text under the list: what the focused setting does, plus a live preview for themes. */
function detailLines(state: SettingsState, key: SettingKey, width: number, maxLines: number, version: string): string[] {
  if (maxLines <= 0) return [];

  if (key === 'theme') {
    const theme = getTheme(state.themeId);
    // The sample lines are styled; on a very narrow screen they are cut (and lose their colour).
    const preview = renderThemePreview(theme).split('\n').map((line) => (displayWidth(line) <= width ? line : truncateWidth(stripAnsi(line), width)));
    return [palette.muted(truncateWidth(`${theme.name}: ${theme.desc}`, width)), ...preview].slice(0, maxLines);
  }

  const base = key === 'about' ? `devx v${version}. ${hintFor('about')}` : hintFor(key);
  // The web search row says its state on a line of its own: the hint under it is cut on a phone.
  const hint = base;
  // A warning is never the line that gets cut off: it keeps its row, the explanation gives way.
  const warning = key === 'autoApprove' && state.autoApprove ? t('settings.warnYolo')
    : key === 'extra' && state.extra ? t('settings.warnExtra') : '';
  const hintRows = Math.max(1, maxLines - (warning ? 1 : 0));

  let wrapped = wrapText(hint, width);
  if (wrapped.length > hintRows) {
    wrapped = wrapped.slice(0, hintRows);
    wrapped[hintRows - 1] = truncateWidth(wrapped[hintRows - 1], width - 1).replace(/…$/, '') + '…';
  }
  const out = wrapped.map((line) => palette.muted(line));
  if (warning && out.length < maxLines) out.push((key === 'extra' ? palette.err : palette.yolo)(truncateWidth(warning, width)));
  // The state of the web search is never the line that gets cut off.
  if (key === 'webSearch') return [truncateWidth(webSearchNote(state), width), ...out].slice(0, maxLines).map((line, i) => (i === 0 ? palette.text(line) : line));
  return out;
}

/**
 * The key hints, shortened step by step until they fit `width` cells. On the web search row Enter opens
 * a list rather than turning a value over, so the hint says that instead.
 */
function keyHints(width: number, onWebSearch = false): string {
  const move: [string, string] = ['↑↓', t('settings.keys.move')];
  const change: [string, string] = ['←→', t('settings.keys.change')];
  const esc: [string, string] = ['esc', t('settings.keys.close')];
  const enter: [string, string] = ['enter', onWebSearch ? t('settings.keys.pick') : t('settings.keys.toggle')];
  // On the web search row there is no left and right at all: the arrows there only look wrong.
  const variants: Array<Array<[string, string]>> = [
    onWebSearch
      ? [move, enter, esc]
      : [move, change, enter, esc],
    [move, change, esc],
    [['↑↓', ''], ['←→', ''], ['esc', '']],
    [['esc', '']],
  ];
  for (const items of variants) {
    const text = items.map(([k, label]) => palette.text(k) + (label ? ' ' + palette.faint(label) : '')).join(palette.faint(items[0][1] ? ' · ' : ' '));
    if (displayWidth(text) <= width) return text;
  }
  return '';
}

type Density = 'roomy' | 'tight';

function renderCard(state: SettingsState, focus: number, cols: number, density: Density, version: string): string[] {
  const W = Math.min(cols - 1, 76);
  const iw = W - 4;
  const rule = palette.rule;
  const maxDetail = density === 'roomy' ? 5 : 4;
  const lines: string[] = [];

  const box = (content: string, shaded = false) =>
    rule('│') + (shaded ? palette.shade(' ' + padEndWidth(content, iw) + ' ') : ' ' + padEndWidth(content, iw) + ' ') + rule('│');

  const title = ' ' + palette.bold(palette.accent(t('settings.title'))) + ' ';
  const tag = ' ' + palette.faint(`devx v${version}`) + ' ';
  const fill = Math.max(0, W - 4 - displayWidth(title) - displayWidth(tag));
  lines.push(rule('╭─') + title + rule('─'.repeat(fill)) + tag + rule('─╮'));
  if (density === 'roomy') lines.push(box(''));

  const labelWidth = labelColumn((r) => r.label, LABEL_WIDTH, Math.floor(iw / 2));
  const shown = visibleRows(state);
  let section = '';
  shown.forEach((row, index) => {
    if (row.sectionKey !== section) {
      if (section !== '' && density === 'roomy') lines.push(box(''));
      section = row.sectionKey;
      lines.push(box('  ' + palette.faint(row.section.toUpperCase())));
    }
    const focused = index === focus;
    const mark = focused ? palette.accent('❯') : ' ';
    const label = focused ? palette.bold(palette.text(row.label)) : palette.muted(row.label);
    // The web search row has no arrows: its value changes only through the list Enter opens.
    const control = row.key === 'webSearch' ? (focused ? palette.accent('↵') : palette.faint('↵'))
      : row.kind === 'choice' ? (focused ? palette.accent('‹ ›') : palette.faint('‹ ›')) : '';
    const prefix = ` ${mark} ${padEndWidth(label, labelWidth)}`;
    const room = iw - displayWidth(prefix) - 4;
    const left = prefix + valueText(row.key, state, version, room, true);
    const gap = Math.max(1, iw - displayWidth(left) - displayWidth(control) - 1);
    lines.push(box(left + ' '.repeat(gap) + control, focused));
  });

  if (density === 'roomy') lines.push(box(''));
  lines.push(rule('├' + '─'.repeat(W - 2) + '┤'));
  // The detail area always has the same height, so the panel does not jump while you move.
  const detail = detailLines(state, shown[Math.min(focus, shown.length - 1)].key, iw - 2, maxDetail, version);
  for (let i = 0; i < maxDetail; i++) lines.push(box(detail[i] ? '  ' + detail[i] : ''));
  lines.push(rule('╰' + '─'.repeat(W - 2) + '╯'));
  lines.push(' ' + keyHints(cols - 2, shown[Math.min(focus, shown.length - 1)].key === 'webSearch'));
  return lines;
}

function renderCompact(state: SettingsState, focus: number, cols: number, rows: number, version: string): string[] {
  const width = Math.max(20, cols - 1);
  const lines: string[] = [];
  const shortWidth = labelColumn((r) => r.short, SHORT_LABEL_WIDTH, Math.floor(width / 2));
  lines.push(' ' + palette.bold(palette.accent(t('settings.title'))) + palette.faint(` · v${version}`));

  const shown = visibleRows(state);
  // A list longer than the screen is shown through a window that follows the focus (the title and the key hints always stay).
  const room = Math.max(1, rows - 3);
  const size = Math.min(shown.length, room);
  const start = Math.max(0, Math.min(shown.length - size, focus - Math.floor((size - 1) / 2)));
  shown.forEach((row, index) => {
    if (index < start || index >= start + size) return;
    const focused = index === focus;
    const mark = focused ? palette.accent('❯') : ' ';
    const label = focused ? palette.bold(palette.text(row.short)) : palette.muted(row.short);
    const prefix = ` ${mark} ${padEndWidth(label, shortWidth)}`;
    const roomLeft = Math.max(4, width - displayWidth(prefix) - 1);
    const content = prefix + valueText(row.key, state, version, roomLeft, false);
    lines.push(focused ? palette.shade(padEndWidth(content, width)) : content);
  });

  // The title, the rows and the key hints come first; the help text takes what is left of the screen.
  const detailCount = Math.max(0, Math.min(rows >= 16 ? 2 : 1, rows - 1 - (size + 2)));
  const detail = detailLines(state, shown[Math.min(focus, shown.length - 1)].key, width - 2, detailCount, version);
  for (let i = 0; i < detailCount; i++) lines.push(detail[i] ? ' ' + detail[i] : '');
  lines.push(' ' + keyHints(width - 1, shown[Math.min(focus, shown.length - 1)].key === 'webSearch'));
  return lines;
}

/**
 * The whole panel as terminal rows. Wide terminals get a framed card (roomy or tight
 * depending on the height), narrow ones a plain list.
 */
export function renderSettings(state: SettingsState, focus: number, cols: number, rows: number, version: string): string[] {
  // The card needs a line for each row of the list: it is lower when Extra is there.
  const count = visibleRows(state).length;
  if (cols < 60 || rows < count + 13) return renderCompact(state, focus, cols, rows, version);
  return renderCard(state, focus, cols, rows >= count + 19 ? 'roomy' : 'tight', version);
}

// ───────────────────────── keyboard ─────────────────────────

export interface SettingsOptions {
  version: string;
  /** Called after every change, before the redraw: apply the change to the running app here. */
  onChange?: (key: SettingKey, state: SettingsState) => void;
  /**
   * Enter on the web search row opens the list of services. This replaces the list (a test, another
   * screen); without it the panel shows `webSearchList`.
   */
  choose?: (settings: WebSearchSettings) => Promise<WebProviderId | undefined>;
  /**
   * The field for the key (or the address of the user's own service) of a service that has none yet.
   * Resolves with the settings after the card was used, or undefined when the user cancelled.
   */
  ask?: (provider: WebProviderId, settings: WebSearchSettings) => Promise<WebSearchSettings | undefined>;
  io?: { input: PermissionInput; output: PermissionOutput & { rows?: number } };
}

/**
 * The list Enter opens on the web search row: every service, the one in use marked. The services the
 * arrows used to pass through are here, so nothing is picked by accident on the way to another row.
 */
export function webSearchItems(settings: WebSearchSettings): Array<FinderItem<WebProviderId>> {
  const detail = (info: WebProviderInfo): string => {
    if (info.id === 'auto') return t('settings.webSearch.list.free');
    if (!webSearchReady({ ...settings, provider: info.id })) return t(info.needsUrl ? 'settings.webSearch.list.missingUrl' : 'settings.webSearch.list.missing');
    return t(info.id === 'custom' ? 'settings.webSearch.list.url' : 'settings.webSearch.list.ready');
  };
  return WEB_PROVIDERS.map((info) => ({
    value: info.id,
    label: t(`settings.webSearch.provider.${info.id}` as const),
    detail: detail(info),
    keywords: info.id,
  }));
}

export function webSearchList(settings: WebSearchSettings, io?: SettingsOptions['io']): Promise<WebProviderId | undefined> {
  const items = webSearchItems(settings);
  return runFinder<WebProviderId>(
    {
      title: t('settings.webSearch.list.title'),
      current: settings.provider,
      items,
      notes: [t('settings.webSearch.list.note')],
      labelWidth: 26,
    },
    io as any
  );
}

/**
 * The card Enter opens on the web search row: the key of the chosen service, or the address of the
 * user's own one. The key is typed as dots and never shown back, not even as its first characters.
 */
export function webSearchCard(provider: WebProviderId, settings: WebSearchSettings, io?: SettingsOptions['io']): Promise<WebSearchSettings | undefined> {
  const info = WEB_PROVIDERS.find((p) => p.id === provider);
  if (!info || !(info.needsKey || info.needsUrl)) return Promise.resolve(undefined);
  const read = async (options: TextInputOptions): Promise<string | undefined> => {
    try { return await runTextInput(options, io as any); } catch { return undefined; }
  };
  return (async () => {
    // The service that is being set up is the one chosen now: it may not be the one in the row yet.
    let next = withWebProvider(settings, provider);
    if (info.needsUrl) {
      const url = await read({
        title: t('settings.webSearch.url.title'),
        label: t('settings.webSearch.url.label'),
        initial: settings.urls[info.id] ?? '',
        placeholder: 'https://example.com/search',
        secret: false,
        notes: [t('settings.webSearch.url.note')],
      });
      if (url === undefined) return undefined;
      next = withWebSearchUrl(next, url);
    }
    if (info.needsKey) {
      const key = await read({
        title: t('settings.webSearch.key.title', { provider: t(`settings.webSearch.provider.${info.id}` as const) }),
        label: t('settings.webSearch.key.label', { provider: t(`settings.webSearch.provider.${info.id}` as const) }),
        initial: '',
        placeholder: t('settings.webSearch.key.placeholder'),
        secret: true,
        notes: [next.keys[info.id] ? t('settings.webSearch.key.saved') : t('settings.webSearch.key.none'), t('settings.webSearch.key.note')],
      });
      if (key === undefined) return undefined;
      // Enter on an empty field keeps the key that is saved (there is no way to show it again).
      if (key.trim()) next = withWebSearchKey(next, info.id, key);
    }
    return next;
  })();
}

/**
 * Shows the panel and resolves with the final state when it is closed (Esc, q or Ctrl+C).
 * The panel is erased on close.
 */
export function runSettings(initial: SettingsState, options: SettingsOptions): Promise<SettingsState> {
  return new Promise((resolve) => {
    const { input, output } = options.io ?? { input: process.stdin, output: process.stdout };
    const block = new LiveBlock(output);
    let state = { ...initial };
    let focus = 0;

    const draw = () => block.draw(renderSettings(state, focus, output.columns || 80, output.rows || 30, options.version));

    const wasRaw = !!input.isRaw;
    input.setRawMode?.(true);
    input.resume();
    // A nested card (the key) erases itself and leaves the rest of the screen alone: while it is open a
    // resize must not make this panel draw over it.
    let busy = false;
    const stopWatching = block.watchResize(() => { if (!busy) draw(); });

    const rowsNow = () => visibleRows(state);
    const focusedKey = () => rowsNow()[Math.min(focus, rowsNow().length - 1)].key;

    /**
     * A screen of its own — the list of services, the field for a key — with the panel stepped aside.
     * The panel is drawn again from a clean line once the screen is gone, whatever it did to the rows.
     */
    const aside = <T>(run: () => Promise<T>): Promise<T | undefined> => {
      busy = true;
      input.off('data', onData);
      // The panel goes away while the screen is on: a card drawn under a panel that is taller than the
      // room left would make the terminal scroll, and the block could no longer step back to its rows.
      block.erase();
      const resume = () => {
        if (closed) return;
        busy = false;
        input.on('data', onData);
        draw();
      };
      return run().then((value) => { resume(); return value; }, () => { resume(); return undefined; });
    };

    /**
     * The key card (or the address, or both) for a service, awaited: it is part of the screen the panel
     * steps aside for. Enter on the field without typing keeps the key that is saved.
     */
    const fillCard = async (provider: WebProviderId) => {
      if (!options.ask) return;
      // The service being filled in is the one to keep, if the card is cancelled half way.
      const next = await options.ask(provider, state.webSearch ?? EMPTY_WEB_SEARCH);
      if (next) {
        state = { ...state, webSearch: next };
        options.onChange?.('webSearch', state);
      }
    };

    /**
     * Enter on the web search row: the list of services, then the field of the one picked when it has no
     * key yet. The arrows change nothing, so a service is never picked by passing over it.
     */
    const chooseService = () => {
      const open = options.choose ?? ((current: WebSearchSettings, io?: SettingsOptions['io']) => webSearchList(current, io));
      void aside(async () => {
        const current = state.webSearch ?? EMPTY_WEB_SEARCH;
        const picked = await open(current, options.io);
        if (picked === undefined) return;
        if (picked === current.provider) {
          // The service in use: Enter on it fills its key again, to replace the one that is saved.
          if (picked !== 'auto') await fillCard(picked);
          return;
        }
        const next = withWebProvider(current, picked);
        state = { ...state, webSearch: next };
        options.onChange?.('webSearch', state);
        // A service without a key would answer nothing: its field opens as soon as it is picked.
        if (picked !== 'auto' && !webSearchReady(next)) await fillCard(picked);
      });
    };

    const change = (direction: Direction) => {
      const key = focusedKey();
      const next = changeSetting(state, key, direction);
      if (next === state) return;
      state = next;
      // The Extra row goes away with YOLO: the focus must not be left behind the end of the list.
      focus = Math.min(focus, rowsNow().length - 1);
      options.onChange?.(key, state);
      draw();
    };

    const close = () => {
      input.off('data', onData);
      stopWatching();
      block.erase();
      if (!wasRaw) input.setRawMode?.(false);
      resolve(state);
    };

    let closed = false;
    const handleKey = (key: string) => {
      const move = (delta: number) => {
        const next = moveFocus(focus, delta, rowsNow().length);
        if (next !== focus) {
          focus = next;
          draw();
        }
      };

      if (key === '\x1b[A' || key === '\x1bOA' || key === 'k') return move(-1);
      if (key === '\x1b[B' || key === '\x1bOB' || key === 'j') return move(1);
      // Home / End are sent differently by different terminals.
      if (key === '\x1b[H' || key === '\x1b[1~' || key === '\x1b[7~' || key === '\x1bOH' || key === 'g') return move(-rowsNow().length);
      if (key === '\x1b[F' || key === '\x1b[4~' || key === '\x1b[8~' || key === '\x1bOF' || key === 'G') return move(rowsNow().length);
      if (key === '\x1b' || key === 'q' || key === '\x03') {
        closed = true;
        return close();
      }
      const rowKey = focusedKey();
      // Enter on the web search row is the only way to the services: the list, then the key of the one picked.
      if ((key === '\r' || key === '\n') && rowKey === 'webSearch') return chooseService();
      // Enter on every other row of the list behaves like the right arrow.
      if ((key === '\r' || key === '\n') && rowKey !== 'about') return change(1);
      // The arrows (and the space) do nothing on the web search row: the service changes only from the list.
      if (rowKey === 'webSearch') return;
      if (key === '\x1b[C' || key === '\x1bOC' || key === 'l' || key === ' ' || key === '\r' || key === '\n') return change(1);
      if (key === '\x1b[D' || key === '\x1bOD' || key === 'h') return change(-1);
    };

    // Several key presses can arrive in one chunk; handle them one by one.
    const onData = (chunk: Buffer | string) => {
      for (const key of splitKeys(chunk.toString())) {
        if (closed || busy) return;
        handleKey(key);
      }
    };

    input.on('data', onData);
    draw();
  });
}
