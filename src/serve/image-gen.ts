import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { renameSyncRetry } from '../core/atomic-file.js';
import { ALL_PROVIDERS } from '../cli/providers.js';
import { customProviders } from '../core/custom-providers.js';
import { CONFIG_PATH } from '../remote/config.js';
import type { ChatStore } from './chat-store.js';
import type { LibraryFileRecord, PersonalStore } from './personal-store.js';

export type ImageGenLocalBackend = 'auto' | 'openai' | 'sdwebui' | 'comfyui';

export interface ImageGenSettings {
  enabled: boolean;
  provider: string;
  model: string;
  url: string;
  localBackend: ImageGenLocalBackend;
  hasKey?: boolean;
}

export interface ImageModelCandidate {
  id: string;
  name: string;
  isImageModel: boolean;
  supportsEdit: boolean;
  modality?: string;
}

export interface ImageGenJob {
  id: string;
  chatId: string;
  messageId: string;
  provider: string;
  model: string;
  prompt: string;
  aspectRatio: string;
  status: 'generating' | 'pending_download' | 'done' | 'error';
  resultUrl?: string;
  pollUrl?: string;
  pollKind?: 'comfyui' | 'generic';
  artifactId?: string;
  blobHash?: string;
  mime?: string;
  width?: number;
  height?: number;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ResolvedSourceImage {
  name: string;
  mime: string;
  buffer: Buffer;
}

const IMAGE_MODEL_RE =
  /(dall-e|gpt-image|chatgpt-image|imagen|nano-banana|gemini.*image|flux|stable-diffusion|sdxl|sd-?3|sd-?1\.5|ideogram|recraft|midjourney|kandinsky|seedream|seededit|qwen-image|wanx|wan-?2|grok.*image|auraflow|aura-flow|hidream|cogview|kolors|hunyuan-image|omnigen|kontext|juggernaut|pony|illustrious|dreamshaper|realvis|riverflow|image-gen|txt2img|img2img|sora_image|gpt-4o-image)/i;

const EDIT_CAPABLE_RE =
  /(gpt-image|nano-banana|gemini.*image|kontext|seededit|flux.*edit|flux\.?2|qwen-image|omnigen|gpt-4o-image|sdxl|stable-diffusion|juggernaut|dreamshaper|realvis|dall-e-2)/i;

const CHAT_IMAGE_MODEL_RE =
  /(gemini.*image|nano-banana|gpt-4o-image|sora_image|-image-preview)/i;

export function readRawGlobalConfig(): any {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH(), 'utf8'));
  } catch {
    return {};
  }
}

export function normalizeImageGenSettings(raw: any): ImageGenSettings {
  const ig = raw && typeof raw === 'object' ? raw : {};
  const backend =
    ig.localBackend === 'openai' || ig.localBackend === 'sdwebui' || ig.localBackend === 'comfyui'
      ? ig.localBackend
      : 'auto';
  return {
    enabled: Boolean(ig.enabled),
    provider: typeof ig.provider === 'string' ? ig.provider.trim() : '',
    model: typeof ig.model === 'string' ? ig.model.trim() : '',
    url: typeof ig.url === 'string' ? ig.url.trim().replace(/\/+$/, '') : '',
    localBackend: backend,
  };
}

export function readImageGenSettingsFromCfg(cfg?: any): ImageGenSettings {
  const root = cfg ?? readRawGlobalConfig();
  const base = normalizeImageGenSettings(root?.imageGen);
  const localKey = typeof root?.apiKeys?.['local-image'] === 'string' ? root.apiKeys['local-image'] : '';
  return {
    ...base,
    hasKey: Boolean(localKey && localKey !== 'no-key'),
  };
}

export function isImageGenConfigured(s: ImageGenSettings): boolean {
  return Boolean(s.enabled && s.provider && s.model && (s.provider !== 'local-image' || s.url));
}

export function resolveProviderConnection(
  providerId: string,
  opts?: { customUrl?: string; apiKey?: string; cfg?: any },
): { baseUrl: string; apiKey: string; isLocal: boolean } {
  const c = opts?.cfg ?? readRawGlobalConfig();
  const pid = (providerId || '').trim();
  const custom = customProviders(c)[pid];
  const listed = ALL_PROVIDERS.find((p) => p.value === pid);

  let baseUrl = '';
  if (pid === 'local-image') {
    baseUrl = (opts?.customUrl || c?.imageGen?.url || 'http://127.0.0.1:7860').trim().replace(/\/+$/, '');
  } else {
    baseUrl = (
      opts?.customUrl ||
      c?.baseUrls?.[pid] ||
      custom?.baseUrl ||
      listed?.baseUrl ||
      (pid === c?.provider ? c?.baseUrl : '') ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
  }

  let apiKey = (
    opts?.apiKey ??
    c?.apiKeys?.[pid] ??
    (pid === c?.provider ? c?.apiKey : '') ??
    ''
  ).trim();
  if (apiKey === 'no-key' || apiKey === 'ollama') apiKey = '';

  const isLocal =
    pid === 'local-image' ||
    pid === 'ollama' ||
    pid === 'lmstudio' ||
    /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(baseUrl);

  return { baseUrl, apiKey, isLocal };
}

export function isLikelyImageModel(id: string, rawItem?: any): { isImage: boolean; modality?: string } {
  const outputMods: string[] = Array.isArray(rawItem?.architecture?.output_modalities)
    ? rawItem.architecture.output_modalities.map(String)
    : Array.isArray(rawItem?.output_modalities)
      ? rawItem.output_modalities.map(String)
      : [];
  if (outputMods.some((m) => m.toLowerCase().includes('image'))) {
    return { isImage: true, modality: outputMods.join(',') };
  }
  const modStr = String(rawItem?.architecture?.modality || rawItem?.modality || '').toLowerCase();
  if (modStr.includes('->image') || modStr === 'image' || modStr.includes('+image->')) {
    return { isImage: true, modality: modStr };
  }
  if (rawItem?.capabilities?.image_generation === true || rawItem?.type === 'image') {
    return { isImage: true, modality: 'image' };
  }
  const methods: string[] = Array.isArray(rawItem?.supportedGenerationMethods)
    ? rawItem.supportedGenerationMethods.map(String)
    : [];
  if (methods.some((m) => /predict/i.test(m)) && IMAGE_MODEL_RE.test(id)) {
    return { isImage: true, modality: 'image' };
  }
  if (IMAGE_MODEL_RE.test(id)) {
    return { isImage: true, modality: 'image' };
  }
  return { isImage: false, modality: modStr || undefined };
}

function sortModels(models: ImageModelCandidate[]): ImageModelCandidate[] {
  const dedup = new Map<string, ImageModelCandidate>();
  for (const m of models) {
    if (!m.id) continue;
    const prev = dedup.get(m.id);
    if (!prev || (m.isImageModel && !prev.isImageModel)) {
      dedup.set(m.id, m);
    }
  }
  return Array.from(dedup.values()).sort((a, b) => {
    if (a.isImageModel !== b.isImageModel) return a.isImageModel ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

function rootOrigin(url: string): string {
  try {
    const u = new URL(url);
    return u.origin;
  } catch {
    return url.replace(/\/+$/, '');
  }
}

function isGeminiHost(baseUrl: string): boolean {
  return /generativelanguage\.googleapis\.com/i.test(baseUrl);
}

function isOpenRouterHost(baseUrl: string): boolean {
  return /openrouter\.ai/i.test(baseUrl);
}

export async function listImageGenerationModels(opts: {
  provider: string;
  url?: string;
  apiKey?: string;
  localBackend?: ImageGenLocalBackend;
}): Promise<{ models: ImageModelCandidate[]; detectedBackend: ImageGenLocalBackend | 'gemini' | 'openrouter' }> {
  const { baseUrl, apiKey } = resolveProviderConnection(opts.provider, {
    customUrl: opts.url,
    apiKey: opts.apiKey,
  });
  if (!baseUrl) throw new Error('Не указан адрес провайдера или локального сервера.');

  const origin = rootOrigin(baseUrl);
  const candidates: ImageModelCandidate[] = [];
  let detectedBackend: ImageGenLocalBackend | 'gemini' | 'openrouter' = 'openai';

  const authHeaders: Record<string, string> = {};
  if (apiKey) authHeaders.Authorization = `Bearer ${apiKey}`;

  // 1. Google Gemini Native listing (gets Imagen + Gemini Image models cleanly)
  if (isGeminiHost(baseUrl)) {
    detectedBackend = 'gemini';
    try {
      const gemHeaders: Record<string, string> = apiKey ? { 'x-goog-api-key': apiKey } : {};
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
        headers: gemHeaders,
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const json: any = await res.json();
        const arr = Array.isArray(json?.models) ? json.models : [];
        for (const m of arr) {
          const rawName = String(m?.name || '');
          const id = rawName.replace(/^models\//, '');
          if (!id) continue;
          const info = isLikelyImageModel(id, m);
          if (info.isImage || /gemini/i.test(id)) {
            candidates.push({
              id,
              name: String(m?.displayName || id),
              isImageModel: info.isImage,
              supportsEdit: !/imagen/i.test(id),
              modality: info.modality,
            });
          }
        }
      }
    } catch {}
  }

  // 2. Local SD WebUI (A1111 / Forge) / ComfyUI probes when requested or local URL
  const wantLocalProbe =
    opts.provider === 'local-image' ||
    opts.localBackend === 'sdwebui' ||
    opts.localBackend === 'comfyui' ||
    /:7860\b|:8188\b/i.test(baseUrl);

  if (wantLocalProbe && (opts.localBackend === 'auto' || opts.localBackend === 'sdwebui')) {
    try {
      const res = await fetch(`${origin}/sdapi/v1/sd-models`, {
        headers: authHeaders,
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const arr: any = await res.json();
        if (Array.isArray(arr)) {
          detectedBackend = 'sdwebui';
          for (const m of arr) {
            const title = String(m?.title || m?.model_name || '').trim();
            if (title) {
              candidates.push({
                id: title,
                name: String(m?.model_name || title),
                isImageModel: true,
                supportsEdit: true,
                modality: 'sdwebui',
              });
            }
          }
          if (candidates.length > 0) {
            return { models: sortModels(candidates), detectedBackend };
          }
        }
      }
    } catch {}
  }

  if (wantLocalProbe && (opts.localBackend === 'auto' || opts.localBackend === 'comfyui')) {
    try {
      const res = await fetch(`${origin}/object_info/CheckpointLoaderSimple`, {
        headers: authHeaders,
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const json: any = await res.json();
        const ckpts: unknown[] =
          json?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] ?? [];
        if (Array.isArray(ckpts) && ckpts.length > 0) {
          detectedBackend = 'comfyui';
          for (const ck of ckpts) {
            const id = String(ck || '').trim();
            if (id) {
              candidates.push({
                id,
                name: id,
                isImageModel: true,
                supportsEdit: true,
                modality: 'comfyui',
              });
            }
          }
          return { models: sortModels(candidates), detectedBackend };
        }
      }
    } catch {}
  }

  // 3. Standard OpenAI / OpenRouter `/models`
  try {
    const modelsEndpoint = baseUrl.endsWith('/models') ? baseUrl : `${baseUrl}/models`;
    const res = await fetch(modelsEndpoint, {
      headers: authHeaders,
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      if (candidates.length > 0) {
        return { models: sortModels(candidates), detectedBackend };
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error('Провайдер отклонил ключ API (401/403).');
      }
      throw new Error(`Сервер вернул HTTP ${res.status}.`);
    }
    const data: any = await res.json().catch(() => ({}));
    const list: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
    if (isOpenRouterHost(baseUrl)) detectedBackend = 'openrouter';
    for (const item of list) {
      const id = String(item?.id || item?.name || '').trim();
      if (!id) continue;
      const info = isLikelyImageModel(id, item);
      candidates.push({
        id,
        name: String(item?.name || item?.display_name || id),
        isImageModel: info.isImage,
        supportsEdit: info.isImage && EDIT_CAPABLE_RE.test(id),
        modality: info.modality,
      });
    }
  } catch (err: any) {
    if (candidates.length === 0) {
      throw new Error(err?.message || 'Не удалось загрузить список моделей');
    }
  }

  return { models: sortModels(candidates), detectedBackend };
}

export function detectImageDimensions(buf: Buffer, mime: string): { width: number; height: number } | null {
  try {
    // PNG
    if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // GIF
    if (buf.length >= 10 && buf.toString('ascii', 0, 3) === 'GIF') {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    // WebP
    if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8X' && buf.length >= 30) {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width: w, height: h };
      }
      if (chunk === 'VP8 ' && buf.length >= 30) {
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      }
      if (chunk === 'VP8L' && buf.length >= 25) {
        const b = buf.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
    }
    // JPEG
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let off = 2;
      while (off + 8 < buf.length) {
        if (buf[off] !== 0xff) {
          off++;
          continue;
        }
        const marker = buf[off + 1];
        if (marker === 0xd9 || marker === 0xda) break;
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          off += 2;
          continue;
        }
        const len = buf.readUInt16BE(off + 2);
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          if (off + 9 <= buf.length) {
            return { width: buf.readUInt16BE(off + 7), height: buf.readUInt16BE(off + 5) };
          }
          break;
        }
        if (len < 2) break;
        off += 2 + len;
      }
    }
  } catch {}
  void mime;
  return null;
}

function extForMime(mime: string): string {
  const m = (mime || '').toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  return 'png';
}

function sizeForAspectRatio(aspectRatio: string, model: string): { size?: string; width: number; height: number } {
  const ar = (aspectRatio || '').trim();
  const isDalle2 = /dall-e-2/i.test(model);
  if (isDalle2) return { size: '1024x1024', width: 1024, height: 1024 };

  const isDalle3 = /dall-e-3/i.test(model);
  switch (ar) {
    case '16:9':
      return isDalle3
        ? { size: '1792x1024', width: 1792, height: 1024 }
        : { size: '1536x1024', width: 1536, height: 1024 };
    case '9:16':
      return isDalle3
        ? { size: '1024x1792', width: 1024, height: 1792 }
        : { size: '1024x1536', width: 1024, height: 1536 };
    case '3:2':
      return { size: '1536x1024', width: 1536, height: 1024 };
    case '2:3':
      return { size: '1024x1536', width: 1024, height: 1536 };
    case '4:3':
      return { size: '1344x1024', width: 1344, height: 1024 };
    case '3:4':
      return { size: '1024x1344', width: 1024, height: 1344 };
    case '1:1':
      return { size: '1024x1024', width: 1024, height: 1024 };
    default:
      return { size: undefined, width: 1024, height: 1024 };
  }
}

export class ImageJobStore {
  private file: string;

  constructor(devxDir: string) {
    this.file = path.join(devxDir, 'image-jobs.json');
  }

  private readAll(): ImageGenJob[] {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  private writeAll(jobs: ImageGenJob[]): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const trimmed = jobs.slice(-120);
    const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), { mode: 0o600 });
    renameSyncRetry(tmp, this.file);
  }

  upsert(job: ImageGenJob): void {
    const all = this.readAll();
    const idx = all.findIndex((j) => j.id === job.id);
    if (idx >= 0) all[idx] = job;
    else all.push(job);
    this.writeAll(all);
  }

  get(jobId: string): ImageGenJob | null {
    return this.readAll().find((j) => j.id === jobId) ?? null;
  }

  listPending(): ImageGenJob[] {
    return this.readAll().filter((j) => j.status === 'pending_download' || (j.status === 'generating' && j.pollUrl));
  }
}

function decodeDataUrlImage(dataUrl: string): { buffer: Buffer; mime: string } | null {
  const m = dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is);
  if (!m) return null;
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (buf.length === 0) return null;
  return { mime: m[1].toLowerCase(), buffer: buf };
}

function extractImageFromChatResponse(json: any): { b64?: string; mime?: string; url?: string } | null {
  const msg = json?.choices?.[0]?.message;
  if (msg) {
    // OpenRouter format: message.images = [{ image_url: { url: "data:..." } }]
    if (Array.isArray(msg.images)) {
      for (const im of msg.images) {
        const url = String(im?.image_url?.url || im?.url || '').trim();
        if (url.startsWith('data:image/')) {
          const dec = decodeDataUrlImage(url);
          if (dec) return { b64: dec.buffer.toString('base64'), mime: dec.mime };
        }
        if (/^https?:\/\//i.test(url)) return { url };
        if (typeof im?.b64_json === 'string' && im.b64_json) return { b64: im.b64_json, mime: 'image/png' };
      }
    }
    if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part?.type === 'image_url' && part?.image_url?.url) {
          const u = String(part.image_url.url).trim();
          if (u.startsWith('data:image/')) {
            const dec = decodeDataUrlImage(u);
            if (dec) return { b64: dec.buffer.toString('base64'), mime: dec.mime };
          }
          if (/^https?:\/\//i.test(u)) return { url: u };
        }
        if (part?.type === 'image' && part?.source?.data) {
          return { b64: String(part.source.data), mime: String(part.source.media_type || 'image/png') };
        }
      }
    }
    if (typeof msg.content === 'string') {
      const dataMatch = msg.content.match(/data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)/i);
      if (dataMatch) {
        return { b64: dataMatch[2].replace(/\s+/g, ''), mime: dataMatch[1].toLowerCase() };
      }
      const mdUrlMatch = msg.content.match(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i);
      if (mdUrlMatch) {
        return { url: mdUrlMatch[1] };
      }
      const rawUrlMatch = msg.content.match(/https?:\/\/\S+\.(?:png|jpe?g|webp)(?:\?\S*)?/i);
      if (rawUrlMatch) {
        return { url: rawUrlMatch[0] };
      }
    }
  }
  return null;
}

export async function downloadUrlWithRetry(
  url: string,
  signal?: AbortSignal,
  headers?: Record<string, string>,
): Promise<{ buffer: Buffer; mime: string }> {
  const delays = [0, 1500, 3000, 6000, 10000];
  let lastErr: any;
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    if (delays[attempt] > 0) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, delays[attempt]);
        signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        }, { once: true });
      });
    }
    try {
      const res = await fetch(url, {
        headers,
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(60_000)])
          : AbortSignal.timeout(60_000),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} при скачивании результата`);
      }
      const ab = await res.arrayBuffer();
      const buffer = Buffer.from(ab);
      if (buffer.length === 0) throw new Error('Пустой ответ при скачивании изображения');
      const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const mime = ct.startsWith('image/') ? ct : 'image/png';
      return { buffer, mime };
    } catch (err: any) {
      if (err?.name === 'AbortError' && signal?.aborted) throw err;
      lastErr = err;
    }
  }
  throw lastErr || new Error('Не удалось скачать сгенерированное изображение');
}

function cleanImageRef(rawRef: string): string {
  return String(rawRef || '')
    .trim()
    .replace(/^[\s"'`\[(\{<]+|[\s"'`\])}>]+$/g, '')
    .trim();
}

function stripExt(name: string): string {
  const base = path.basename(name);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

function collectMessageImageAttachments(
  data: NonNullable<ReturnType<ChatStore['getChatData']>>,
  msg: NonNullable<ReturnType<ChatStore['getChatData']>>['messages'][number],
  chatStore: ChatStore,
): ResolvedSourceImage[] {
  const attById = new Map(data.attachments.map((a) => [a.id, a]));
  const candidates = new Set<string>(msg.attachmentIds || []);
  for (const a of data.attachments) {
    if (a.ownerKind === 'message' && a.ownerId === msg.id) {
      candidates.add(a.id);
    }
  }
  const out: ResolvedSourceImage[] = [];
  const seenHashes = new Set<string>();
  for (const attId of candidates) {
    const att = attById.get(attId);
    if (!att || att.kind !== 'image') continue;
    if (att.blobHash && seenHashes.has(att.blobHash)) continue;
    const b = chatStore.readBlob(att.blobHash);
    if (!b || b.length === 0) continue;
    if (att.blobHash) seenHashes.add(att.blobHash);
    out.push({ name: att.name, mime: att.mime || 'image/png', buffer: b });
  }
  return out;
}

export function resolveTurnAttachedImages(opts: {
  chatId: string;
  userMessageId?: string;
  chatStore: ChatStore;
}): ResolvedSourceImage[] {
  const data = opts.chatStore.getChatData(opts.chatId);
  if (!data) return [];
  const targetMsg = opts.userMessageId
    ? data.messages.find((m) => m.id === opts.userMessageId)
    : [...data.messages].reverse().find((m) => m.role === 'user');
  if (!targetMsg) return [];
  return collectMessageImageAttachments(data, targetMsg, opts.chatStore);
}

export function resolveLatestChatAttachedImages(opts: {
  chatId: string;
  chatStore: ChatStore;
}): ResolvedSourceImage[] {
  const data = opts.chatStore.getChatData(opts.chatId);
  if (!data) return [];
  for (let i = data.messages.length - 1; i >= 0; i--) {
    const msg = data.messages[i];
    if (msg.role !== 'user') continue;
    const out = collectMessageImageAttachments(data, msg, opts.chatStore);
    if (out.length > 0) return out;
  }
  return [];
}

export function resolveSourceImagesForChat(opts: {
  refs: string[];
  chatId: string;
  chatStore: ChatStore;
  personalStore?: PersonalStore;
}): ResolvedSourceImage[] {
  const data = opts.chatStore.getChatData(opts.chatId);
  if (!data) return [];

  // Map message creation order so attachment searches prefer most recent matches
  const atts = [...data.attachments].reverse();
  const out: ResolvedSourceImage[] = [];
  const seenHashes = new Set<string>();

  for (const rawRef of opts.refs) {
    const clean = cleanImageRef(rawRef);
    if (!clean) continue;

    let resolvedBuf: Buffer | null = null;
    let resolvedName = clean;
    let resolvedMime = 'image/png';
    let resolvedHash = '';

    // 1. Check artifact:<id> or direct library ID
    const artId = cleanImageRef(clean.replace(/^artifact:/i, '').replace(/^attachment:/i, ''));
    const lower = artId.toLowerCase();
    const baseLower = path.basename(artId).toLowerCase();
    const stemLower = stripExt(artId).toLowerCase();

    if (opts.personalStore && (clean.startsWith('artifact:') || !clean.includes('.'))) {
      const lib = opts.personalStore.getLibraryFile(artId);
      if (lib && lib.blobHash && (lib.kind === 'image' || lib.mime.startsWith('image/'))) {
        const b = opts.chatStore.readBlob(lib.blobHash);
        if (b) {
          resolvedBuf = b;
          resolvedName = lib.name;
          resolvedMime = lib.mime || 'image/png';
          resolvedHash = lib.blobHash;
        }
      }
    }

    // 2. Check chat attachments by id, exact name, basename, stem, or partial case-insensitive filename
    if (!resolvedBuf) {
      const imgAtts = atts.filter((a) => a.kind === 'image');
      const att =
        imgAtts.find((a) => a.id === artId || a.name.toLowerCase() === lower) ??
        imgAtts.find((a) => path.basename(a.name).toLowerCase() === baseLower) ??
        imgAtts.find((a) => stemLower.length > 0 && stripExt(a.name).toLowerCase() === stemLower) ??
        imgAtts.find((a) => a.name.toLowerCase().includes(lower));
      if (att) {
        const b = opts.chatStore.readBlob(att.blobHash);
        if (b) {
          resolvedBuf = b;
          resolvedName = att.name;
          resolvedMime = att.mime || 'image/png';
          resolvedHash = att.blobHash;
        }
      }
    }

    // 3. Fallback search across PersonalStore library by filename
    if (!resolvedBuf && opts.personalStore) {
      const lib = opts.personalStore
        .listLibrary({ kind: 'image' })
        .find(
          (f) =>
            f.id === artId ||
            f.name.toLowerCase() === lower ||
            path.basename(f.name).toLowerCase() === baseLower ||
            (stemLower.length > 0 && stripExt(f.name).toLowerCase() === stemLower) ||
            f.name.toLowerCase().includes(lower),
        );
      if (lib && lib.blobHash) {
        const b = opts.chatStore.readBlob(lib.blobHash);
        if (b) {
          resolvedBuf = b;
          resolvedName = lib.name;
          resolvedMime = lib.mime || 'image/png';
          resolvedHash = lib.blobHash;
        }
      }
    }

    if (resolvedBuf && (!resolvedHash || !seenHashes.has(resolvedHash))) {
      if (resolvedHash) seenHashes.add(resolvedHash);
      out.push({ name: resolvedName, mime: resolvedMime, buffer: resolvedBuf });
    }
  }

  return out;
}

function buildComfyPrompt(
  model: string,
  prompt: string,
  width: number,
  height: number,
  uploadedImageName?: string,
): Record<string, any> {
  const seed = crypto.randomInt(1, 2_147_483_647);
  if (uploadedImageName) {
    return {
      '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: model } },
      '2': { class_type: 'LoadImage', inputs: { image: uploadedImageName } },
      '3': { class_type: 'VAEEncode', inputs: { pixels: ['2', 0], vae: ['1', 2] } },
      '4': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['1', 1] } },
      '5': { class_type: 'CLIPTextEncode', inputs: { text: 'blurry, low quality, distorted, watermark', clip: ['1', 1] } },
      '6': {
        class_type: 'KSampler',
        inputs: {
          seed,
          steps: 24,
          cfg: 7,
          sampler_name: 'euler',
          scheduler: 'normal',
          denoise: 0.65,
          model: ['1', 0],
          positive: ['4', 0],
          negative: ['5', 0],
          latent_image: ['3', 0],
        },
      },
      '7': { class_type: 'VAEDecode', inputs: { samples: ['6', 0], vae: ['1', 2] } },
      '8': { class_type: 'SaveImage', inputs: { filename_prefix: 'devx', images: ['7', 0] } },
    };
  }
  return {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: model } },
    '2': { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } },
    '3': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['1', 1] } },
    '4': { class_type: 'CLIPTextEncode', inputs: { text: 'blurry, low quality, distorted, watermark', clip: ['1', 1] } },
    '5': {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps: 24,
        cfg: 7,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: 1,
        model: ['1', 0],
        positive: ['3', 0],
        negative: ['4', 0],
        latent_image: ['2', 0],
      },
    },
    '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    '7': { class_type: 'SaveImage', inputs: { filename_prefix: 'devx', images: ['6', 0] } },
  };
}

async function pollComfyHistory(
  origin: string,
  promptId: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ buffer: Buffer; mime: string }> {
  const started = Date.now();
  while (Date.now() - started < 240_000) {
    if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    await new Promise((r) => setTimeout(r, 1200));
    const hRes = await fetch(`${origin}/history/${encodeURIComponent(promptId)}`, {
      headers,
      signal,
    });
    if (!hRes.ok) continue;
    const hJson: any = await hRes.json().catch(() => null);
    const rec = hJson?.[promptId];
    if (!rec) continue;
    const outputs = rec?.outputs || {};
    for (const nodeOut of Object.values<any>(outputs)) {
      const imgs = nodeOut?.images;
      if (Array.isArray(imgs) && imgs.length > 0) {
        const im = imgs[0];
        const params = new URLSearchParams({
          filename: String(im.filename),
          subfolder: String(im.subfolder || ''),
          type: String(im.type || 'output'),
        });
        return downloadUrlWithRetry(`${origin}/view?${params.toString()}`, signal, headers);
      }
    }
  }
  throw new Error('ComfyUI: время ожидания генерации истекло');
}

export async function generateImageToLibrary(opts: {
  prompt: string;
  aspectRatio?: string;
  sourceImages?: ResolvedSourceImage[];
  chatId: string;
  messageId: string;
  jobStore: ImageJobStore;
  chatStore: ChatStore;
  personalStore?: PersonalStore;
  broadcast: (ev: any) => void;
  signal?: AbortSignal;
  settings?: ImageGenSettings;
  jobId?: string;
}): Promise<{
  job: ImageGenJob;
  libraryFile?: LibraryFileRecord;
  artifactId?: string;
  pendingDownload?: boolean;
}> {
  const cfg = readRawGlobalConfig();
  const settings = opts.settings ?? readImageGenSettingsFromCfg(cfg);
  if (!isImageGenConfigured(settings)) {
    throw new Error('Генерация изображений не настроена в разделе Настройки → Возможности и MCP.');
  }

  const { baseUrl, apiKey } = resolveProviderConnection(settings.provider, {
    customUrl: settings.url,
    cfg,
  });
  if (!baseUrl) throw new Error('Не найден URL провайдера для генерации изображений.');

  const origin = rootOrigin(baseUrl);
  const sources = opts.sourceImages ?? [];
  const aspectRatio = (opts.aspectRatio || 'auto').trim() || 'auto';
  const jobId = opts.jobId || `imgjob-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const now = Date.now();

  const job: ImageGenJob = {
    id: jobId,
    chatId: opts.chatId,
    messageId: opts.messageId,
    provider: settings.provider,
    model: settings.model,
    prompt: opts.prompt,
    aspectRatio,
    status: 'generating',
    createdAt: now,
    updatedAt: now,
  };
  opts.jobStore.upsert(job);
  opts.broadcast({
    e: 'image.gen',
    jobId,
    chatId: opts.chatId,
    messageId: opts.messageId,
    status: 'generating',
    model: settings.model,
    aspectRatio,
  });

  const authHeaders: Record<string, string> = {};
  if (apiKey) authHeaders.Authorization = `Bearer ${apiKey}`;

  const finalizeBuffer = (buffer: Buffer, mime: string) => {
    const dims = detectImageDimensions(buffer, mime) ?? { width: 1024, height: 1024 };
    const ext = extForMime(mime);
    const slug =
      opts.prompt
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32) || 'image';
    const fileName = `${slug}-${Date.now().toString(36)}.${ext}`;

    let libFile: LibraryFileRecord | undefined;
    let artifactId: string;
    let blobHash: string;
    if (opts.personalStore) {
      libFile = opts.personalStore.uploadLibraryFile({
        name: fileName,
        mime,
        dataBase64: buffer.toString('base64'),
        summary: opts.prompt.slice(0, 260),
      });
      artifactId = libFile.id;
      blobHash = libFile.blobHash || '';
    } else {
      const saved = opts.chatStore.saveBlob(buffer);
      blobHash = saved.hash;
      artifactId = jobId;
    }

    const doneJob: ImageGenJob = {
      ...job,
      status: 'done',
      artifactId,
      blobHash,
      mime,
      width: dims.width,
      height: dims.height,
      updatedAt: Date.now(),
    };
    opts.jobStore.upsert(doneJob);
    opts.broadcast({ e: 'library.updated' });
    opts.broadcast({
      e: 'image.gen',
      jobId,
      chatId: opts.chatId,
      messageId: opts.messageId,
      status: 'done',
      artifactId,
      blobHash,
      mime,
      width: dims.width,
      height: dims.height,
      model: settings.model,
    });
    return { job: doneJob, libraryFile: libFile, artifactId };
  };

  try {
    let rawResult: { b64?: string; mime?: string; url?: string; buffer?: Buffer } | null = null;

    // Auto-detect backend protocol
    let backend: ImageGenLocalBackend | 'gemini' | 'openrouter' = settings.localBackend;
    if (backend === 'auto') {
      if (isGeminiHost(baseUrl)) backend = 'gemini';
      else if (isOpenRouterHost(baseUrl)) backend = 'openrouter';
      else if (/:8188\b/i.test(baseUrl)) backend = 'comfyui';
      else if (/:7860\b/i.test(baseUrl)) backend = 'sdwebui';
      else backend = 'openai';
    }

    const sizeSpec = sizeForAspectRatio(aspectRatio, settings.model);

    if (backend === 'comfyui') {
      let uploadedName: string | undefined;
      if (sources.length > 0) {
        const form = new FormData();
        const s0 = sources[0];
        form.append('image', new Blob([new Uint8Array(s0.buffer)], { type: s0.mime }), s0.name || 'input.png');
        form.append('overwrite', 'true');
        const upRes = await fetch(`${origin}/upload/image`, {
          method: 'POST',
          headers: authHeaders,
          body: form,
          signal: opts.signal,
        });
        if (!upRes.ok) throw new Error(`ComfyUI upload failed: HTTP ${upRes.status}`);
        const upJson: any = await upRes.json();
        uploadedName = String(upJson?.name || '');
      }
      const graph = buildComfyPrompt(settings.model, opts.prompt, sizeSpec.width, sizeSpec.height, uploadedName);
      const pRes = await fetch(`${origin}/prompt`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: graph }),
        signal: opts.signal,
      });
      if (!pRes.ok) throw new Error(`ComfyUI prompt failed: HTTP ${pRes.status}`);
      const pJson: any = await pRes.json();
      const promptId = String(pJson?.prompt_id || '');
      if (!promptId) throw new Error('ComfyUI did not return prompt_id');
      job.pollUrl = `${origin}/history/${encodeURIComponent(promptId)}`;
      job.pollKind = 'comfyui';
      job.updatedAt = Date.now();
      opts.jobStore.upsert(job);
      const downloaded = await pollComfyHistory(origin, promptId, authHeaders, opts.signal);
      return finalizeBuffer(downloaded.buffer, downloaded.mime);
    }

    if (backend === 'sdwebui') {
      const endpoint = sources.length > 0 ? `${origin}/sdapi/v1/img2img` : `${origin}/sdapi/v1/txt2img`;
      const payload: any = {
        prompt: opts.prompt,
        width: sizeSpec.width,
        height: sizeSpec.height,
        steps: 26,
        cfg_scale: 7,
        override_settings: { sd_model_checkpoint: settings.model },
      };
      if (sources.length > 0) {
        payload.init_images = sources.map((s) => `data:${s.mime};base64,${s.buffer.toString('base64')}`);
        payload.denoising_strength = 0.65;
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: opts.signal,
      });
      if (!res.ok) throw new Error(`SD WebUI HTTP ${res.status}: ${await res.text().catch(() => '')}`);
      const json: any = await res.json();
      const firstB64 = Array.isArray(json?.images) ? json.images[0] : null;
      if (!firstB64) throw new Error('SD WebUI вернул пустой список изображений');
      rawResult = { b64: String(firstB64).replace(/^data:image\/[^;]+;base64,/, ''), mime: 'image/png' };
    } else if (backend === 'gemini') {
      const gemHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) gemHeaders['x-goog-api-key'] = apiKey;

      if (/imagen/i.test(settings.model)) {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.model)}:predict`,
          {
            method: 'POST',
            headers: gemHeaders,
            body: JSON.stringify({
              instances: [{ prompt: opts.prompt }],
              parameters: {
                sampleCount: 1,
                ...(aspectRatio !== 'auto' ? { aspectRatio } : {}),
              },
            }),
            signal: opts.signal,
          },
        );
        if (!res.ok) throw new Error(`Imagen HTTP ${res.status}: ${await res.text().catch(() => '')}`);
        const json: any = await res.json();
        const pred = json?.predictions?.[0];
        if (!pred?.bytesBase64Encoded) throw new Error('Imagen не вернул изображение');
        rawResult = { b64: String(pred.bytesBase64Encoded), mime: pred.mimeType || 'image/png' };
      } else {
        const parts: any[] = [];
        for (const s of sources) {
          parts.push({ inlineData: { mimeType: s.mime, data: s.buffer.toString('base64') } });
        }
        parts.push({ text: opts.prompt });
        const genCfg: any = { responseModalities: ['IMAGE', 'TEXT'] };
        if (aspectRatio !== 'auto') genCfg.imageConfig = { aspectRatio };
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.model)}:generateContent`,
          {
            method: 'POST',
            headers: gemHeaders,
            body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: genCfg }),
            signal: opts.signal,
          },
        );
        if (!res.ok) throw new Error(`Gemini Image HTTP ${res.status}: ${await res.text().catch(() => '')}`);
        const json: any = await res.json();
        const resParts = json?.candidates?.[0]?.content?.parts || [];
        for (const p of resParts) {
          const inline = p?.inlineData || p?.inline_data;
          if (inline?.data) {
            rawResult = { b64: String(inline.data), mime: inline.mimeType || inline.mime_type || 'image/png' };
            break;
          }
        }
        if (!rawResult) throw new Error('Gemini не вернул изображение в ответе');
      }
    } else {
      // OpenRouter OR OpenAI Images API with automatic chat-image fallback
      const callChatImage = async () => {
        const content: any[] = [{ type: 'text', text: opts.prompt }];
        for (const s of sources) {
          content.push({
            type: 'image_url',
            image_url: { url: `data:${s.mime};base64,${s.buffer.toString('base64')}` },
          });
        }
        const sendChat = (includeModalities: boolean, includeImgCfg: boolean) => {
          const body: any = {
            model: settings.model,
            messages: [{ role: 'user', content }],
          };
          if (includeModalities) body.modalities = ['image', 'text'];
          if (includeImgCfg && aspectRatio !== 'auto') {
            body.image_config = { aspect_ratio: aspectRatio };
          }
          return fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: opts.signal,
          });
        };
        let res = await sendChat(true, true);
        if (res.status === 400) {
          await res.text().catch(() => '');
          res = await sendChat(false, false);
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}: ${await res.text().catch(() => '')}`);
        }
        const json: any = await res.json();
        const extracted = extractImageFromChatResponse(json);
        if (!extracted) throw new Error('Модель не вернула изображение в ответе chat/completions');
        return extracted;
      };

      if (backend === 'openrouter' || CHAT_IMAGE_MODEL_RE.test(settings.model)) {
        rawResult = await callChatImage();
      } else if (sources.length > 0) {
        // I2I via OpenAI `/images/edits` with raw uncompressed FormData blobs
        const buildEditForm = (withSize: boolean) => {
          const form = new FormData();
          form.append('model', settings.model);
          form.append('prompt', opts.prompt);
          form.append('n', '1');
          if (withSize && sizeSpec.size) form.append('size', sizeSpec.size);
          if (sources.length === 1) {
            const s = sources[0];
            form.append('image', new Blob([new Uint8Array(s.buffer)], { type: s.mime }), s.name || 'image.png');
          } else {
            for (const s of sources) {
              form.append('image[]', new Blob([new Uint8Array(s.buffer)], { type: s.mime }), s.name || 'image.png');
            }
          }
          return form;
        };

        let res = await fetch(`${baseUrl}/images/edits`, {
          method: 'POST',
          headers: authHeaders,
          body: buildEditForm(true),
          signal: opts.signal,
        });
        if (res.status === 400 && sizeSpec.size) {
          res = await fetch(`${baseUrl}/images/edits`, {
            method: 'POST',
            headers: authHeaders,
            body: buildEditForm(false),
            signal: opts.signal,
          });
        }
        if (res.status === 404 || res.status === 405 || res.status === 501) {
          rawResult = await callChatImage();
        } else if (!res.ok) {
          const errText = await res.text().catch(() => '');
          if (
            res.status === 400 ||
            res.status === 422 ||
            /unsupported|not support|chat\/completions|multipart/i.test(errText)
          ) {
            try {
              rawResult = await callChatImage();
            } catch {
              throw new Error(`Image Edit HTTP ${res.status}: ${errText}`);
            }
          } else {
            throw new Error(`Image Edit HTTP ${res.status}: ${errText}`);
          }
        } else {
          const json: any = await res.json();
          const item = json?.data?.[0];
          if (item?.b64_json) rawResult = { b64: String(item.b64_json), mime: 'image/png' };
          else if (item?.url) rawResult = { url: String(item.url) };
          else throw new Error('Сервер не вернул изображение');
        }
      } else {
        // T2I via OpenAI `/images/generations`
        const sendGen = async (includeRespFmt: boolean, includeSize: boolean) => {
          const body: any = { model: settings.model, prompt: opts.prompt, n: 1 };
          if (includeSize && sizeSpec.size) body.size = sizeSpec.size;
          if (includeRespFmt) body.response_format = 'b64_json';
          return fetch(`${baseUrl}/images/generations`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: opts.signal,
          });
        };

        let res = await sendGen(true, true);
        if (res.status === 400) {
          const txt = await res.text().catch(() => '');
          if (/response_format/i.test(txt)) {
            res = await sendGen(false, true);
          } else if (/size/i.test(txt)) {
            res = await sendGen(true, false);
          } else {
            res = await sendGen(false, false);
          }
        }

        if (res.status === 404 || res.status === 405 || res.status === 501) {
          rawResult = await callChatImage();
        } else if (!res.ok) {
          const errText = await res.text().catch(() => '');
          if (/unsupported|not support|chat\/completions/i.test(errText)) {
            rawResult = await callChatImage();
          } else {
            throw new Error(`Image Gen HTTP ${res.status}: ${errText}`);
          }
        } else {
          const json: any = await res.json();
          const item = json?.data?.[0];
          if (item?.b64_json) rawResult = { b64: String(item.b64_json), mime: 'image/png' };
          else if (item?.url) rawResult = { url: String(item.url) };
          else throw new Error('Сервер не вернул изображение');
        }
      }
    }

    if (!rawResult) throw new Error('Не удалось получить изображение от провайдера');

    if (rawResult.buffer) {
      return finalizeBuffer(rawResult.buffer, rawResult.mime || 'image/png');
    }
    if (rawResult.b64) {
      const buf = Buffer.from(rawResult.b64, 'base64');
      if (buf.length === 0) throw new Error('Пустые данные изображения');
      return finalizeBuffer(buf, rawResult.mime || 'image/png');
    }
    if (rawResult.url) {
      // Persist URL BEFORE downloading so network disconnect never loses the generated result!
      const pendingJob: ImageGenJob = {
        ...job,
        status: 'pending_download',
        resultUrl: rawResult.url,
        updatedAt: Date.now(),
      };
      opts.jobStore.upsert(pendingJob);
      try {
        const downloaded = await downloadUrlWithRetry(rawResult.url, opts.signal);
        return finalizeBuffer(downloaded.buffer, downloaded.mime);
      } catch (dlErr: any) {
        opts.jobStore.upsert({
          ...pendingJob,
          error: dlErr?.message || 'Ошибка сети при загрузке',
          updatedAt: Date.now(),
        });
        opts.broadcast({
          e: 'image.gen',
          jobId,
          chatId: opts.chatId,
          messageId: opts.messageId,
          status: 'pending_download',
          model: settings.model,
        });
        return { job: pendingJob, pendingDownload: true };
      }
    }
    throw new Error('Провайдер вернул пустой результат');
  } catch (err: any) {
    const failedJob: ImageGenJob = {
      ...job,
      status: 'error',
      error: String(err?.message || 'Ошибка генерации изображения'),
      updatedAt: Date.now(),
    };
    opts.jobStore.upsert(failedJob);
    opts.broadcast({
      e: 'image.gen',
      jobId,
      chatId: opts.chatId,
      messageId: opts.messageId,
      status: 'error',
      error: failedJob.error,
      model: settings.model,
    });
    throw err;
  }
}

export async function resumePendingImageJob(opts: {
  jobId: string;
  jobStore: ImageJobStore;
  chatStore: ChatStore;
  personalStore?: PersonalStore;
  broadcast: (ev: any) => void;
}): Promise<ImageGenJob | null> {
  const job = opts.jobStore.get(opts.jobId);
  if (!job || job.status === 'done') return job;

  let downloaded: { buffer: Buffer; mime: string } | null = null;
  if (job.resultUrl) {
    downloaded = await downloadUrlWithRetry(job.resultUrl);
  } else if (job.pollUrl && job.pollKind === 'comfyui') {
    const promptId = decodeURIComponent(job.pollUrl.split('/history/')[1] || '');
    const origin = rootOrigin(job.pollUrl);
    const { apiKey } = resolveProviderConnection(job.provider);
    const headers: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    downloaded = await pollComfyHistory(origin, promptId, headers);
  }
  if (!downloaded) return job;

  const dims = detectImageDimensions(downloaded.buffer, downloaded.mime) ?? { width: 1024, height: 1024 };
  const ext = extForMime(downloaded.mime);
  const slug =
    job.prompt
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'image';
  const fileName = `${slug}-${Date.now().toString(36)}.${ext}`;

  let artifactId = job.id;
  let blobHash = '';
  if (opts.personalStore) {
    const lib = opts.personalStore.uploadLibraryFile({
      name: fileName,
      mime: downloaded.mime,
      dataBase64: downloaded.buffer.toString('base64'),
      summary: job.prompt.slice(0, 260),
    });
    artifactId = lib.id;
    blobHash = lib.blobHash || '';
  } else {
    blobHash = opts.chatStore.saveBlob(downloaded.buffer).hash;
  }

  const doneJob: ImageGenJob = {
    ...job,
    status: 'done',
    artifactId,
    blobHash,
    mime: downloaded.mime,
    width: dims.width,
    height: dims.height,
    error: undefined,
    updatedAt: Date.now(),
  };
  opts.jobStore.upsert(doneJob);

  // Replace pending block in chat message so reopening shows finished image seamlessly
  const blockJson = JSON.stringify({
    src: `artifact:${artifactId}`,
    jobId: job.id,
    model: job.model,
    width: dims.width,
    height: dims.height,
  });
  opts.chatStore.updateMessage(job.chatId, job.messageId, (m) => {
    const pendingRe = new RegExp(
      '```devx-image\\s*\\n[^`]*?"jobId":"' + job.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^`]*?```',
      'g',
    );
    const replacement = `\`\`\`devx-image\n${blockJson}\n\`\`\``;
    const nextContent = pendingRe.test(m.content)
      ? m.content.replace(pendingRe, replacement)
      : `${m.content.trimEnd()}\n\n${replacement}`;
    return { ...m, content: nextContent };
  });

  opts.broadcast({ e: 'library.updated' });
  opts.broadcast({ e: 'chat.updated', chatId: job.chatId });
  opts.broadcast({
    e: 'image.gen',
    jobId: job.id,
    chatId: job.chatId,
    messageId: job.messageId,
    status: 'done',
    artifactId,
    blobHash,
    mime: downloaded.mime,
    width: dims.width,
    height: dims.height,
    model: job.model,
  });
  return doneJob;
}
