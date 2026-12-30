import { invoke } from '@tauri-apps/api/core';
import { trStatic } from '../i18n';

export type SoundTheme = 'crystal' | 'marimba' | 'aurora';
export type NotifyMode = 'chat' | 'agent' | 'update';

export interface ActiveNotifyContext {
  mode: 'chat' | 'agent' | 'other';
  chatId?: string | null;
  sessionId?: string | null;
}

export interface InAppNotification {
  id: string;
  mode: NotifyMode;
  title: string;
  body: string;
  targetId?: string;
  model?: string | null;
  provider?: string | null;
  orchestrator?: boolean;
  createdAt: number;
}

const KEY_NOTIFY = 'devx.notify';
const KEY_ONLY_UNFOCUSED = 'devx.notifyOnlyUnfocused';
const KEY_SOUND = 'devx.notifySound';
const KEY_SOUND_THEME = 'devx.notifySoundTheme';

let activeCtx: ActiveNotifyContext = { mode: 'chat', chatId: null, sessionId: null };
let inAppSeq = 0;
let inAppItems: InAppNotification[] = [];
const inAppListeners = new Set<(items: InAppNotification[]) => void>();

function emitInApp(): void {
  const snapshot = inAppItems.slice();
  inAppListeners.forEach((fn) => fn(snapshot));
}

export function setActiveNotifyContext(ctx: ActiveNotifyContext): void {
  activeCtx = ctx;
}

export function subscribeInAppNotifications(listener: (items: InAppNotification[]) => void): () => void {
  inAppListeners.add(listener);
  listener(inAppItems.slice());
  return () => {
    inAppListeners.delete(listener);
  };
}

export function dismissInAppNotification(id: string): void {
  const next = inAppItems.filter((it) => it.id !== id);
  if (next.length !== inAppItems.length) {
    inAppItems = next;
    emitInApp();
  }
}

export function pushInAppNotification(item: Omit<InAppNotification, 'id' | 'createdAt'>): string {
  const id = `devx_toast_${++inAppSeq}_${Date.now()}`;
  const full: InAppNotification = { ...item, id, createdAt: Date.now() };
  inAppItems = [full, ...inAppItems].slice(0, 4);
  emitInApp();
  return id;
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const val = localStorage.getItem(key);
    if (val === null) return fallback;
    return val !== '0';
  } catch {
    return fallback;
  }
}

function writeBool(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // ignore storage quota errors
  }
}

export const isNotifyEnabled = (): boolean => readBool(KEY_NOTIFY, true);
export const setNotifyEnabled = (v: boolean): void => writeBool(KEY_NOTIFY, v);

export const isNotifyOnlyUnfocused = (): boolean => readBool(KEY_ONLY_UNFOCUSED, true);
export const setNotifyOnlyUnfocused = (v: boolean): void => writeBool(KEY_ONLY_UNFOCUSED, v);

export const isNotifySoundEnabled = (): boolean => readBool(KEY_SOUND, true);
export const setNotifySoundEnabled = (v: boolean): void => writeBool(KEY_SOUND, v);

export function getNotifySoundTheme(): SoundTheme {
  try {
    const val = localStorage.getItem(KEY_SOUND_THEME);
    if (val === 'marimba' || val === 'aurora' || val === 'crystal') return val;
  } catch {
    // ignore
  }
  return 'crystal';
}

export function setNotifySoundTheme(theme: SoundTheme): void {
  try {
    localStorage.setItem(KEY_SOUND_THEME, theme);
  } catch {
    // ignore
  }
}

// ───────────── Audio Synthesizer (Web Audio API) ─────────────

let sharedCtx: AudioContext | null = null;
let audioUnlockInstalled = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function initNotificationAudioUnlock(): void {
  if (audioUnlockInstalled || typeof window === 'undefined') return;
  audioUnlockInstalled = true;
  const unlock = () => {
    getAudioContext();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

interface ToneSpec {
  freq: number;
  start: number;
  duration: number;
  gain: number;
  type?: OscillatorType;
  overtone?: number;
  overtoneGain?: number;
  detune?: number;
  attack?: number;
}

function scheduleTones(ctx: AudioContext, tones: ToneSpec[], cutoffHz = 4200, masterVolume = 0.22): void {
  const master = ctx.createGain();
  master.gain.setValueAtTime(masterVolume, ctx.currentTime);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoffHz, ctx.currentTime);
  filter.Q.setValueAtTime(0.65, ctx.currentTime);

  filter.connect(master);
  master.connect(ctx.destination);

  const base = ctx.currentTime + 0.015;
  for (const t of tones) {
    const start = base + t.start;
    const attack = t.attack ?? 0.014;
    const end = start + t.duration;

    const osc = ctx.createOscillator();
    osc.type = t.type ?? 'sine';
    osc.frequency.setValueAtTime(t.freq, start);
    if (t.detune) osc.detune.setValueAtTime(t.detune, start);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(t.gain, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(env);
    env.connect(filter);
    osc.start(start);
    osc.stop(end + 0.04);

    if (t.overtone && t.overtoneGain) {
      const hi = ctx.createOscillator();
      hi.type = 'sine';
      hi.frequency.setValueAtTime(t.freq * t.overtone, start);

      const hiEnv = ctx.createGain();
      hiEnv.gain.setValueAtTime(0.0001, start);
      hiEnv.gain.linearRampToValueAtTime(t.overtoneGain, start + attack * 0.8);
      hiEnv.gain.exponentialRampToValueAtTime(0.0001, start + t.duration * 0.72);

      hi.connect(hiEnv);
      hiEnv.connect(filter);
      hi.start(start);
      hi.stop(end + 0.02);
    }
  }
}

export function playNotificationSound(mode: NotifyMode, themeOverride?: SoundTheme): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const theme = themeOverride ?? getNotifySoundTheme();

  if (theme === 'crystal') {
    if (mode === 'chat') {
      scheduleTones(
        ctx,
        [
          { freq: 659.25, start: 0.0, duration: 0.62, gain: 0.42, overtone: 2, overtoneGain: 0.09 },
          { freq: 987.77, start: 0.11, duration: 0.78, gain: 0.36, overtone: 2, overtoneGain: 0.07 },
        ],
        4800,
        0.2,
      );
    } else {
      scheduleTones(
        ctx,
        [
          { freq: 523.25, start: 0.0, duration: 0.68, gain: 0.34, overtone: 2, overtoneGain: 0.08 },
          { freq: 783.99, start: 0.1, duration: 0.72, gain: 0.34, overtone: 2, overtoneGain: 0.07 },
          { freq: 1174.66, start: 0.21, duration: 0.96, gain: 0.3, overtone: 2, overtoneGain: 0.05 },
        ],
        5200,
        0.2,
      );
    }
    return;
  }

  if (theme === 'marimba') {
    if (mode === 'chat') {
      scheduleTones(
        ctx,
        [
          { freq: 392.0, start: 0.0, duration: 0.34, gain: 0.56, type: 'triangle', attack: 0.008, overtone: 4, overtoneGain: 0.05 },
          { freq: 587.33, start: 0.105, duration: 0.44, gain: 0.48, type: 'triangle', attack: 0.008, overtone: 4, overtoneGain: 0.04 },
        ],
        2800,
        0.22,
      );
    } else {
      scheduleTones(
        ctx,
        [
          { freq: 349.23, start: 0.0, duration: 0.34, gain: 0.44, type: 'triangle', attack: 0.008 },
          { freq: 440.0, start: 0.085, duration: 0.36, gain: 0.42, type: 'triangle', attack: 0.008 },
          { freq: 523.25, start: 0.17, duration: 0.42, gain: 0.42, type: 'triangle', attack: 0.008 },
          { freq: 783.99, start: 0.26, duration: 0.58, gain: 0.38, type: 'triangle', attack: 0.01, overtone: 2, overtoneGain: 0.05 },
        ],
        3100,
        0.21,
      );
    }
    return;
  }

  if (mode === 'chat') {
    scheduleTones(
      ctx,
      [
        { freq: 587.33, start: 0.0, duration: 0.9, gain: 0.24, attack: 0.06, detune: -4 },
        { freq: 739.99, start: 0.04, duration: 0.92, gain: 0.22, attack: 0.07, detune: 3 },
        { freq: 880.0, start: 0.09, duration: 1.05, gain: 0.2, attack: 0.08, detune: -2 },
      ],
      3400,
      0.22,
    );
  } else {
    scheduleTones(
      ctx,
      [
        { freq: 523.25, start: 0.0, duration: 1.0, gain: 0.22, attack: 0.06, detune: -4 },
        { freq: 783.99, start: 0.06, duration: 1.05, gain: 0.2, attack: 0.07, detune: 3 },
        { freq: 987.77, start: 0.12, duration: 1.15, gain: 0.18, attack: 0.08, detune: -2 },
        { freq: 1318.51, start: 0.2, duration: 1.25, gain: 0.16, attack: 0.09, detune: 4 },
      ],
      3800,
      0.21,
    );
  }
}

// ───────────── Snippet & OS Notification ─────────────

export function extractNotificationSnippet(markdown: string, maxWords = 10, maxChars = 96): string {
  const cleaned = String(markdown || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>|-|\*|\d+\.)\s+/gm, '')
    .replace(/[*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ').slice(0, maxWords);
  let out = words.join(' ');
  const hadMoreWords = cleaned.split(' ').length > maxWords;
  if (out.length > maxChars) {
    out = out.slice(0, maxChars - 1).trimEnd() + '…';
  } else if (hadMoreWords) {
    out += '…';
  }
  return out;
}

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function sendOsNotification(title: string, body: string): void {
  if (isTauriEnv()) {
    void invoke('send_desktop_notification', { title, body }).catch(() => {});
    return;
  }
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body });
    } catch {
      // ignore
    }
  }
}

export function notifyCompletion(opts: {
  mode: NotifyMode;
  title?: string;
  text?: string;
  targetId?: string;
  model?: string | null;
  provider?: string | null;
  orchestrator?: boolean;
  forcePopup?: boolean;
}): void {
  const focused = typeof document !== 'undefined' && document.hasFocus() && !document.hidden;
  const title = (opts.title || '').trim() || (opts.mode === 'agent' ? 'DevX Agent' : 'DevX');
  const snippet = extractNotificationSnippet(opts.text || '');
  const body = snippet || (opts.mode === 'agent' ? trStatic('Задача выполнена') : trStatic('Ответ готов'));

  // Preview/test button in Settings explicitly passes forcePopup.
  if (opts.forcePopup) {
    if (isNotifySoundEnabled()) playNotificationSound(opts.mode);
    if (isNotifyEnabled()) sendOsNotification(title, body);
    return;
  }

  // While the user is inside the app, never fire OS notification or background sound.
  // If work finished in another section/chat/session, show a sleek in-app toast instead.
  if (focused) {
    const isSameView =
      opts.mode === 'agent'
        ? activeCtx.mode === 'agent' && (!opts.targetId || !activeCtx.sessionId || activeCtx.sessionId === opts.targetId)
        : activeCtx.mode === 'chat' && (!opts.targetId || !activeCtx.chatId || activeCtx.chatId === opts.targetId);

    if (!isSameView) {
      pushInAppNotification({
        mode: opts.mode,
        title,
        body,
        targetId: opts.targetId,
        model: opts.model ?? null,
        provider: opts.provider ?? null,
        orchestrator: opts.orchestrator,
      });
    }
    return;
  }

  // App is unfocused, minimized, or running in the background (tray).
  if (isNotifySoundEnabled()) {
    playNotificationSound(opts.mode);
  }
  if (!isNotifyEnabled()) return;
  sendOsNotification(title, body);
}
