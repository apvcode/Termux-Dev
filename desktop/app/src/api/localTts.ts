export type TtsEngine = 'system' | 'local';

export interface TtsModelStatus {
  ready: boolean;
  downloading: boolean;
  downloadBytes: number;
  diskBytes: number;
  dir: string;
  missing: string[];
}

export interface TtsDownloadProgress {
  file: string;
  done: number;
  total: number;
  phase: 'downloading' | 'unpacking' | 'ready' | string;
}

export interface TtsSynthResult {
  wavBase64: string;
  sampleRate: number;
}

export const LOCAL_TTS_VOICE_COUNT = 10;

const ENGINE_KEY = 'devx.localTts.engine';
const VOICE_KEY = 'devx.localTts.voiceId';
const SPEED_KEY = 'devx.localTts.speed';
const PREF_EVENT = 'devx:local-tts-pref-changed';

export function getTtsEngine(): TtsEngine {
  try {
    const v = globalThis.localStorage?.getItem(ENGINE_KEY);
    if (v === 'local' || v === 'system') return v;
  } catch {}
  return 'system';
}

export function setTtsEngine(engine: TtsEngine): void {
  try {
    globalThis.localStorage?.setItem(ENGINE_KEY, engine);
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent(PREF_EVENT));
  } catch {}
}

export function getLocalTtsVoiceId(): number {
  try {
    const raw = Number(globalThis.localStorage?.getItem(VOICE_KEY));
    if (Number.isInteger(raw) && raw >= 0 && raw < LOCAL_TTS_VOICE_COUNT) return raw;
  } catch {}
  return 0;
}

export function setLocalTtsVoiceId(id: number): void {
  const clamped = Math.max(0, Math.min(LOCAL_TTS_VOICE_COUNT - 1, Math.round(id)));
  try {
    globalThis.localStorage?.setItem(VOICE_KEY, String(clamped));
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent(PREF_EVENT));
  } catch {}
}

export function getTtsSpeed(): number {
  try {
    const raw = Number(globalThis.localStorage?.getItem(SPEED_KEY));
    if (Number.isFinite(raw) && raw >= 0.6 && raw <= 1.8) return raw;
  } catch {}
  return 1.0;
}

export function setTtsSpeed(speed: number): void {
  const clamped = Math.max(0.6, Math.min(1.8, Math.round(speed * 20) / 20));
  try {
    globalThis.localStorage?.setItem(SPEED_KEY, String(clamped));
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent(PREF_EVENT));
  } catch {}
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const internals = (window as any).__TAURI_INTERNALS__;
  if (!internals?.invoke) throw new Error('Tauri runtime unavailable');
  return internals.invoke(cmd, args) as Promise<T>;
}

export function ttsModelStatus(): Promise<TtsModelStatus> {
  return tauriInvoke<TtsModelStatus>('tts_model_status');
}

export function ttsDownloadModel(): Promise<void> {
  return tauriInvoke<void>('tts_download_model');
}

export function ttsCancelDownload(): Promise<void> {
  return tauriInvoke<void>('tts_cancel_download');
}

export function ttsCancelSynthesis(): Promise<void> {
  return tauriInvoke<void>('tts_cancel_synthesis');
}

export function ttsDeleteModel(): Promise<void> {
  return tauriInvoke<void>('tts_delete_model');
}

export function ttsSynthesize(
  text: string,
  opts?: { sid?: number; speed?: number; lang?: string },
): Promise<TtsSynthResult> {
  return tauriInvoke<TtsSynthResult>('tts_synthesize', {
    text,
    sid: opts?.sid ?? getLocalTtsVoiceId(),
    speed: opts?.speed ?? getTtsSpeed(),
    lang: opts?.lang ?? null,
  });
}

let activeAudio: HTMLAudioElement | null = null;
let activeUrl: string | null = null;
let activeStopResolve: (() => void) | null = null;

export function stopTtsPlayback(): void {
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {}
    activeAudio = null;
  }
  if (activeUrl) {
    try {
      URL.revokeObjectURL(activeUrl);
    } catch {}
    activeUrl = null;
  }
  if (activeStopResolve) {
    const r = activeStopResolve;
    activeStopResolve = null;
    r();
  }
  try {
    window.speechSynthesis?.cancel();
  } catch {}
}

export async function playWavBase64(b64: string): Promise<void> {
  stopTtsPlayback();
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  activeUrl = url;
  const audio = new Audio(url);
  activeAudio = audio;
  let localResolve: (() => void) | null = null;
  try {
    await new Promise<void>((resolve, reject) => {
      localResolve = resolve;
      activeStopResolve = resolve;
      audio.onended = () => {
        if (activeStopResolve === resolve) activeStopResolve = null;
        resolve();
      };
      audio.onerror = () => {
        if (activeStopResolve === resolve) activeStopResolve = null;
        reject(new Error('Audio playback failed'));
      };
      void audio.play().catch((err) => {
        if (activeStopResolve === resolve) activeStopResolve = null;
        reject(err);
      });
    });
  } finally {
    if (activeAudio === audio) activeAudio = null;
    if (activeUrl === url) {
      URL.revokeObjectURL(url);
      activeUrl = null;
    }
    if (localResolve && activeStopResolve === localResolve) {
      activeStopResolve = null;
    }
  }
}
