import { useEffect, useState } from 'react';

export const UI_SCALE_OPTIONS = [0.85, 0.9, 0.95, 1, 1.1, 1.2] as const;
export const DEFAULT_UI_SCALE = 1;
export const DEFAULT_AGENT_TEXT_SIZE_PX = 13.5;
export const MIN_TEXT_SIZE_PX = 12;
export const MAX_TEXT_SIZE_PX = 19;

const STORAGE_KEY = 'devx.displayPrefs.v1';

export interface DisplayPrefs {
  uiScale: number;
  textSizePx: number;
}

const DEFAULT_PREFS: DisplayPrefs = {
  uiScale: DEFAULT_UI_SCALE,
  textSizePx: DEFAULT_AGENT_TEXT_SIZE_PX,
};

const listeners = new Set<(prefs: DisplayPrefs) => void>();

function clampPrefs(raw: Partial<DisplayPrefs> | null | undefined): DisplayPrefs {
  const scaleRaw = Number(raw?.uiScale);
  const uiScale = Number.isFinite(scaleRaw)
    ? Math.min(1.25, Math.max(0.8, Math.round(scaleRaw * 100) / 100))
    : DEFAULT_UI_SCALE;

  const textRaw = Number(raw?.textSizePx);
  const textSizePx = Number.isFinite(textRaw)
    ? Math.min(MAX_TEXT_SIZE_PX, Math.max(MIN_TEXT_SIZE_PX, Math.round(textRaw * 2) / 2))
    : DEFAULT_AGENT_TEXT_SIZE_PX;

  return { uiScale, textSizePx };
}

export function loadDisplayPrefs(): DisplayPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    return clampPrefs(JSON.parse(raw));
  } catch {
    return DEFAULT_PREFS;
  }
}

export function applyDisplayPrefs(prefs: DisplayPrefs): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.zoom = prefs.uiScale === 1 ? '' : String(prefs.uiScale);
  root.style.setProperty('--devx-agent-font-size', `${prefs.textSizePx}px`);
  root.style.setProperty('--devx-agent-line-height', `${Math.round(prefs.textSizePx * 1.58 * 2) / 2}px`);
  root.style.setProperty('--devx-chat-user-font-size', `${prefs.textSizePx}px`);
}

let currentPrefs: DisplayPrefs = DEFAULT_PREFS;
let initialized = false;

export function initDisplayPrefs(): DisplayPrefs {
  if (!initialized) {
    initialized = true;
    currentPrefs = loadDisplayPrefs();
  }
  applyDisplayPrefs(currentPrefs);
  return currentPrefs;
}

export function updateDisplayPrefs(patch: Partial<DisplayPrefs>): DisplayPrefs {
  currentPrefs = clampPrefs({ ...currentPrefs, ...patch });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentPrefs));
  } catch {}
  applyDisplayPrefs(currentPrefs);
  for (const fn of listeners) fn(currentPrefs);
  return currentPrefs;
}

export function resetDisplayPrefs(): DisplayPrefs {
  currentPrefs = { ...DEFAULT_PREFS };
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
  applyDisplayPrefs(currentPrefs);
  for (const fn of listeners) fn(currentPrefs);
  return currentPrefs;
}

export function useDisplayPrefs(): DisplayPrefs {
  const [prefs, setPrefs] = useState<DisplayPrefs>(() => initDisplayPrefs());
  useEffect(() => {
    listeners.add(setPrefs);
    return () => {
      listeners.delete(setPrefs);
    };
  }, []);
  return prefs;
}
