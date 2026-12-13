export type LocalAsrLang = 'auto' | 'ru' | 'uk' | 'en';
export type VoiceWaveStyle = 'ascii' | 'dots';

export const LOCAL_ASR_LANGUAGES: ReadonlyArray<{ id: LocalAsrLang; label: string }> = [
  { id: 'auto', label: 'Авто (ru / uk / en)' },
  { id: 'ru', label: 'Русский' },
  { id: 'uk', label: 'Українська' },
  { id: 'en', label: 'English' },
];

export interface AsrModelStatus {
  ready: boolean;
  downloading: boolean;
  downloadBytes: number;
  diskBytes: number;
  dir: string;
  missing: string[];
}

export interface AsrDownloadProgress {
  file: string;
  done: number;
  total: number;
  phase: 'downloading' | 'unpacking' | 'ready' | string;
}

export interface AsrUpdateEvent {
  sessionId: string;
  state: 'loading' | 'listening' | 'finishing' | string;
  confirmed: string;
  pending: string;
  text: string;
  language: string;
  level: number;
}

export interface AsrDoneEvent {
  sessionId: string;
  text: string;
  language: string;
}

export interface AsrCancelledEvent {
  sessionId: string;
}

export interface AsrErrorEvent {
  sessionId: string;
  message: string;
}

export interface AsrInputDevice {
  id: string;
  label: string;
  isDefault: boolean;
  muted: boolean;
}

const LANG_KEY = 'devx.localAsr.lang';
const ENABLED_KEY = 'devx.localAsr.enabled';
const WAVE_STYLE_KEY = 'devx.localAsr.waveStyle';
const DEVICE_KEY = 'devx.localAsr.device';
const PREF_EVENT = 'devx:local-asr-pref-changed';

export function getLocalAsrLang(): LocalAsrLang {
  try {
    const v = globalThis.localStorage?.getItem(LANG_KEY);
    if (v === 'auto' || v === 'ru' || v === 'uk' || v === 'en') return v;
  } catch {}
  return 'auto';
}

export function setLocalAsrLang(lang: LocalAsrLang): void {
  try {
    globalThis.localStorage?.setItem(LANG_KEY, lang);
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent(PREF_EVENT));
  } catch {}
}

export function getLocalAsrEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(ENABLED_KEY) !== '0';
  } catch {}
  return true;
}

export function setLocalAsrEnabled(enabled: boolean): void {
  try {
    globalThis.localStorage?.setItem(ENABLED_KEY, enabled ? '1' : '0');
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent(PREF_EVENT));
  } catch {}
}

export function getVoiceWaveStyle(): VoiceWaveStyle {
  try {
    const v = globalThis.localStorage?.getItem(WAVE_STYLE_KEY);
    if (v === 'ascii' || v === 'dots') return v;
  } catch {}
  return 'ascii';
}

export function setVoiceWaveStyle(style: VoiceWaveStyle): void {
  try {
    globalThis.localStorage?.setItem(WAVE_STYLE_KEY, style);
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent(PREF_EVENT));
  } catch {}
}

export function getLocalAsrDevice(): string {
  try {
    return globalThis.localStorage?.getItem(DEVICE_KEY) || 'auto';
  } catch {}
  return 'auto';
}

export function setLocalAsrDevice(deviceId: string): void {
  try {
    globalThis.localStorage?.setItem(DEVICE_KEY, deviceId || 'auto');
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent(PREF_EVENT));
  } catch {}
}

export function createAsrSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {}
  return `asr-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export async function tauriListen<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<T>(event, (ev) => handler(ev.payload));
}

export async function asrModelStatus(): Promise<AsrModelStatus> {
  if (!isTauriRuntime()) {
    return {
      ready: false,
      downloading: false,
      downloadBytes: 35_337_796,
      diskBytes: 40_461_808,
      dir: '',
      missing: ['en-ru-uk.tzf', 'silero_vad.onnx'],
    };
  }
  return tauriInvoke<AsrModelStatus>('asr_model_status');
}

export async function asrDownloadModel(): Promise<AsrModelStatus> {
  return tauriInvoke<AsrModelStatus>('asr_download_model');
}

export async function asrCancelDownload(): Promise<void> {
  if (!isTauriRuntime()) return;
  await tauriInvoke<void>('asr_cancel_download');
}

export async function asrDeleteModel(): Promise<AsrModelStatus> {
  return tauriInvoke<AsrModelStatus>('asr_delete_model');
}

export async function asrListInputDevices(): Promise<AsrInputDevice[]> {
  if (!isTauriRuntime()) return [];
  try {
    return await tauriInvoke<AsrInputDevice[]>('asr_list_input_devices');
  } catch {
    return [];
  }
}

export async function asrStartListening(
  langPref: LocalAsrLang,
  fallbackUiLang: string | undefined,
  sessionId: string,
): Promise<void> {
  const langs = langPref === 'auto' ? ['ru', 'uk', 'en'] : [langPref];
  const startLang =
    langPref === 'auto'
      ? fallbackUiLang && ['ru', 'uk', 'en'].includes(fallbackUiLang)
        ? fallbackUiLang
        : 'ru'
      : langPref;
  const deviceId = getLocalAsrDevice();
  await tauriInvoke<void>('asr_start_listening', {
    langs,
    startLang,
    sessionId,
    deviceId: deviceId === 'auto' ? null : deviceId,
  });
}

export async function asrStopListening(sessionId?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await tauriInvoke<void>('asr_stop_listening', {
    sessionId: sessionId ?? null,
  });
}

export async function asrCancelListening(sessionId?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await tauriInvoke<void>('asr_cancel_listening', {
    sessionId: sessionId ?? null,
  });
}

export function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}
