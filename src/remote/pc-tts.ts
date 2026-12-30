import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const REQUIRED_MODEL_FILES = [
  'duration_predictor.int8.onnx',
  'text_encoder.int8.onnx',
  'vector_estimator.int8.onnx',
  'vocoder.int8.onnx',
  'tts.json',
  'unicode_indexer.bin',
  'voice.bin',
];

const SYNTH_TIMEOUT_MS = 45_000;
const FFMPEG_TIMEOUT_MS = 15_000;

export interface PcTtsOptions {
  /** Voice speaker ID (0..9 for Supertonic 3). */
  sid?: number;
  /** Speech speed multiplier (0.6..1.8). */
  speed?: number;
  /** Force language ('ru' or 'en'); auto-detected if omitted. */
  lang?: string;
  /** Prefer Ogg/Opus compression via ffmpeg when available (default: true). */
  compress?: boolean;
  /** Optional AbortSignal to cancel synthesis. */
  signal?: AbortSignal;
}

export interface PcTtsResult {
  bytes: Buffer;
  mime: 'audio/ogg' | 'audio/wav';
  codec: 'opus' | 'wav';
  sampleRate: number;
}

function desktopModelsRoots(): string[] {
  const roots: string[] = [];
  if (process.env.DEVX_TTS_MODELS_ROOT) {
    roots.push(path.resolve(process.env.DEVX_TTS_MODELS_ROOT));
  }
  const home = os.homedir();
  if (process.platform === 'linux') {
    const xdg = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
    roots.push(path.join(xdg, 'dev.apvcode.devx.desktop', 'models'));
  } else if (process.platform === 'darwin') {
    roots.push(path.join(home, 'Library', 'Application Support', 'dev.apvcode.devx.desktop', 'models'));
  } else if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    roots.push(path.join(appData, 'dev.apvcode.devx.desktop', 'models'));
  }
  return roots;
}

import { getEnvKeyCaseInsensitive, resolveBinaryOnPath } from '../core/win-proc.js';

function findInPath(name: string): string | null {
  return resolveBinaryOnPath(name);
}

export function resolveModelDir(): string | null {
  const candidates: string[] = [];
  if (process.env.DEVX_TTS_MODEL_DIR) {
    candidates.push(path.resolve(process.env.DEVX_TTS_MODEL_DIR));
  }
  for (const root of desktopModelsRoots()) {
    candidates.push(path.join(root, 'supertonic3'));
  }
  for (const dir of candidates) {
    const ok = REQUIRED_MODEL_FILES.every((file) => {
      try {
        const st = fs.statSync(path.join(dir, file));
        return st.isFile() && st.size > 0;
      } catch {
        return false;
      }
    });
    if (ok) return dir;
  }
  return null;
}

export function resolveTtsBinary(): { bin: string; libDir: string | null } | null {
  if (process.env.DEVX_TTS_BIN) {
    const custom = path.resolve(process.env.DEVX_TTS_BIN);
    try {
      if (fs.statSync(custom).isFile()) {
        return { bin: custom, libDir: null };
      }
    } catch {}
  }
  const exeName = process.platform === 'win32' ? 'sherpa-onnx-offline-tts.exe' : 'sherpa-onnx-offline-tts';
  for (const root of desktopModelsRoots()) {
    const runtimeDir = path.join(root, 'supertonic3-runtime');
    const bin = path.join(runtimeDir, 'bin', exeName);
    try {
      if (fs.statSync(bin).isFile()) {
        const libDir = path.join(runtimeDir, 'lib');
        const hasLib = (() => {
          try { return fs.statSync(libDir).isDirectory(); } catch { return false; }
        })();
        return { bin, libDir: hasLib ? libDir : null };
      }
    } catch {}
  }
  const inPath = findInPath('sherpa-onnx-offline-tts');
  if (inPath) return { bin: inPath, libDir: null };
  return null;
}

/** Returns true if both the Supertonic 3 model files and sherpa-onnx-offline-tts binary are installed. */
export function isPcTtsReady(): boolean {
  return Boolean(resolveModelDir() && resolveTtsBinary());
}

/** Detects whether text is primarily Cyrillic ('ru') or Latin ('en'). */
export function detectTtsLang(text: string): 'ru' | 'en' {
  return /[\u0400-\u04FF]/.test(text) ? 'ru' : 'en';
}

/** Strips markdown, fenced code blocks, inline code and URLs so spoken TTS sounds natural. */
export function cleanSpeechText(raw: string, maxChars = 1200): string {
  let text = String(raw ?? '');
  // Replace fenced code blocks with a brief pause
  text = text.replace(/```[\s\S]*?```/g, ' ');
  // Unwrap markdown links [label](url) -> label
  text = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  // Remove bare URLs
  text = text.replace(/https?:\/\/\S+/gi, ' ');
  // Unwrap inline code backticks
  text = text.replace(/`([^`]*)`/g, '$1');
  // Strip heading / list / blockquote markers
  text = text.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '');
  // Strip emphasis markers
  text = text.replace(/[*_~]{1,3}([^*_~\n]+)[*_~]{1,3}/g, '$1');
  // Strip leftover control/markdown characters
  text = text.replace(/[\x00-\x1f\x7f]/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars);
    const wordBound = cut.lastIndexOf(' ');
    text = (wordBound > maxChars * 0.6 ? cut.slice(0, wordBound) : cut).trim();
  }
  return text;
}

function buildLdLibraryPath(libDir: string): string {
  const existing = process.env.LD_LIBRARY_PATH || '';
  return existing ? `${libDir}:${existing}` : libDir;
}

function safeUnlink(file: string): void {
  try { fs.unlinkSync(file); } catch {}
}

/**
 * Synthesizes speech locally on the PC using sherpa-onnx-offline-tts + Supertonic 3.
 * Compresses WAV to Ogg/Opus 24 kbps mono via ffmpeg when available (fallback to raw WAV).
 */
export async function synthesizePcSpeech(text: string, opts: PcTtsOptions = {}): Promise<PcTtsResult> {
  const cleaned = cleanSpeechText(text);
  if (!cleaned) {
    throw new Error('Speech text is empty after cleanup.');
  }
  const modelDir = resolveModelDir();
  if (!modelDir) {
    throw new Error('PC TTS model (supertonic3) is not installed.');
  }
  const binInfo = resolveTtsBinary();
  if (!binInfo) {
    throw new Error('PC TTS runtime (sherpa-onnx-offline-tts) is not installed.');
  }

  const sid = Number.isInteger(opts.sid) ? Math.max(0, Math.min(9, opts.sid!)) : 0;
  const speedRaw = typeof opts.speed === 'number' && Number.isFinite(opts.speed) ? opts.speed : 1.0;
  const speed = Math.max(0.6, Math.min(1.8, speedRaw));
  const lang = opts.lang === 'ru' || opts.lang === 'en' ? opts.lang : detectTtsLang(cleaned);

  const stamp = `${process.pid}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
  const tmpWav = path.join(os.tmpdir(), `devx_call_tts_${stamp}.wav`);
  const tmpOgg = path.join(os.tmpdir(), `devx_call_tts_${stamp}.ogg`);

  try {
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (binInfo.libDir) {
      if (process.platform === 'win32') {
        const pathKey = getEnvKeyCaseInsensitive(env, 'PATH');
        const cur = env[pathKey] || '';
        env[pathKey] = cur ? `${binInfo.libDir};${cur}` : binInfo.libDir;
      } else {
        env.LD_LIBRARY_PATH = buildLdLibraryPath(binInfo.libDir);
      }
    }
    const args = [
      `--supertonic-duration-predictor=${path.join(modelDir, 'duration_predictor.int8.onnx')}`,
      `--supertonic-text-encoder=${path.join(modelDir, 'text_encoder.int8.onnx')}`,
      `--supertonic-vector-estimator=${path.join(modelDir, 'vector_estimator.int8.onnx')}`,
      `--supertonic-vocoder=${path.join(modelDir, 'vocoder.int8.onnx')}`,
      `--supertonic-tts-json=${path.join(modelDir, 'tts.json')}`,
      `--supertonic-unicode-indexer=${path.join(modelDir, 'unicode_indexer.bin')}`,
      `--supertonic-voice-style=${path.join(modelDir, 'voice.bin')}`,
      `--sid=${sid}`,
      `--speed=${speed.toFixed(2)}`,
      `--lang=${lang}`,
      '--num-threads=4',
      `--output-filename=${tmpWav}`,
      cleaned,
    ];

    if (process.platform === 'win32') {
      try {
        const manifestPath = `${binInfo.bin}.manifest`;
        if (!fs.existsSync(manifestPath)) {
          fs.writeFileSync(
            manifestPath,
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <application>
    <windowsSettings>
      <activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>
    </windowsSettings>
  </application>
</assembly>
`,
            'utf8',
          );
        }
      } catch {}
    }

    await execFileAsync(binInfo.bin, args, {
      env,
      timeout: SYNTH_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
      signal: opts.signal,
      windowsHide: true,
    });

    if (opts.compress !== false) {
      const ffmpeg = findInPath('ffmpeg');
      if (ffmpeg) {
        try {
          await execFileAsync(
            ffmpeg,
            ['-y', '-i', tmpWav, '-c:a', 'libopus', '-b:a', '24k', '-ac', '1', '-vbr', 'on', tmpOgg],
            { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024, signal: opts.signal, windowsHide: true },
          );
          const oggBytes = fs.readFileSync(tmpOgg);
          if (oggBytes.length > 0) {
            return { bytes: oggBytes, mime: 'audio/ogg', codec: 'opus', sampleRate: 48_000 };
          }
        } catch {
          // Fallback to raw WAV if ffmpeg fails
        }
      }
    }

    const wavBytes = fs.readFileSync(tmpWav);
    if (wavBytes.length === 0) {
      throw new Error('TTS produced an empty WAV file.');
    }
    return { bytes: wavBytes, mime: 'audio/wav', codec: 'wav', sampleRate: 44_100 };
  } finally {
    safeUnlink(tmpWav);
    safeUnlink(tmpOgg);
  }
}
