import { invoke } from '@tauri-apps/api/core';
import type { DesktopCoreClient } from '../../api/coreClient';

export const QUOTE_MIME = 'text/x-devx-quote';

export interface DiskFileRef {
  path: string;
  name: string;
  size: number;
  mime: string;
}

export interface DraftAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  dataBase64: string;
  diskPath?: string;
  isImage: boolean;
  isVideo?: boolean;
  isQuote?: boolean;
  quoteText?: string;
  durationSec?: number;
  previewUrl?: string;
}

export const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_INLINE_DRAFT_BYTES = 64 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024;

const EXT_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  m4v: 'video/x-m4v',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  docm: 'application/vnd.ms-word.document.macroEnabled.12',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  zip: 'application/zip',
  '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  bz2: 'application/x-bzip2',
  xz: 'application/x-xz',
  db: 'application/vnd.sqlite3',
  sqlite: 'application/vnd.sqlite3',
  sqlite3: 'application/vnd.sqlite3',
  db3: 'application/vnd.sqlite3',
  json: 'application/json',
  txt: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  ts: 'text/plain',
  tsx: 'text/plain',
  js: 'text/javascript',
  jsx: 'text/javascript',
  py: 'text/x-python',
  rs: 'text/rust',
  kt: 'text/plain',
  kts: 'text/plain',
  java: 'text/plain',
  c: 'text/plain',
  h: 'text/plain',
  cpp: 'text/plain',
  hpp: 'text/plain',
  cs: 'text/plain',
  go: 'text/plain',
  rb: 'text/plain',
  php: 'text/plain',
  swift: 'text/plain',
  sh: 'text/x-shellscript',
  bash: 'text/x-shellscript',
  ps1: 'text/plain',
  bat: 'text/plain',
  sql: 'text/plain',
  html: 'text/html',
  htm: 'text/html',
  xhtml: 'application/xhtml+xml',
  css: 'text/css',
  scss: 'text/css',
  less: 'text/css',
  xml: 'application/xml',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  toml: 'text/plain',
  ini: 'text/plain',
  conf: 'text/plain',
  env: 'text/plain',
  gradle: 'text/plain',
  properties: 'text/plain',
  tex: 'text/plain',
  bib: 'text/plain',
  rst: 'text/plain',
};

export function inferMimeFromName(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return '';
  const ext = name.slice(dot + 1).toLowerCase();
  return EXT_MIME_MAP[ext] || '';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(blob);
  });
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function encodeUtf8Base64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

export function diskFileToDraftAttachment(meta: DiskFileRef): DraftAttachment {
  const mime = meta.mime || inferMimeFromName(meta.name) || 'application/octet-stream';
  return {
    id: `disk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: meta.name || 'file',
    mime,
    size: meta.size,
    dataBase64: '',
    diskPath: meta.path,
    isImage: mime.startsWith('image/'),
    isVideo: mime.startsWith('video/'),
  };
}

function extractVideoPreview(file: File): Promise<{ previewUrl?: string; durationSec?: number }> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof URL === 'undefined') {
      resolve({});
      return;
    }
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    let settled = false;
    const cleanup = () => {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    };
    const finish = (res: { previewUrl?: string; durationSec?: number }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve(res);
    };
    const timer = window.setTimeout(() => finish({}), 1600);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.onloadeddata = () => {
      const targetTime = Number.isFinite(video.duration) && video.duration > 0.4 ? 0.2 : 0;
      if (targetTime > 0) {
        try {
          video.currentTime = targetTime;
          return;
        } catch {
          // Fall through to immediate draw
        }
      }
      drawFrame();
    };
    const drawFrame = () => {
      try {
        const vw = video.videoWidth || 0;
        const vh = video.videoHeight || 0;
        const durationSec = Number.isFinite(video.duration) ? video.duration : undefined;
        if (!vw || !vh) {
          finish({ durationSec });
          return;
        }
        const maxSide = 220;
        const scale = Math.min(1, maxSide / Math.max(vw, vh));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish({ durationSec });
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish({ previewUrl: canvas.toDataURL('image/jpeg', 0.8), durationSec });
      } catch {
        finish({});
      }
    };
    video.onseeked = drawFrame;
    video.onerror = () => finish({});
    video.src = url;
  });
}

export function createQuoteAttachment(rawText: string): DraftAttachment | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const dataBase64 = encodeUtf8Base64(trimmed);
  return {
    id: `quote-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: 'quote.txt',
    mime: QUOTE_MIME,
    size: new TextEncoder().encode(trimmed).length,
    dataBase64,
    isImage: false,
    isQuote: true,
    quoteText: trimmed,
  };
}

export function createSnippetAttachment(
  rawText: string,
  existingNames: Iterable<string> = [],
  nameTemplate = 'Fragment {0}.txt',
): DraftAttachment | null {
  const trimmed = rawText.trim().slice(0, 12_000);
  if (!trimmed) return null;
  const taken = new Set(existingNames);
  let n = 1;
  let name = nameTemplate.replace('{0}', String(n));
  while (taken.has(name)) {
    n += 1;
    name = nameTemplate.replace('{0}', String(n));
  }
  const size = new TextEncoder().encode(trimmed).length;
  return {
    id: `snippet-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    mime: 'text/plain',
    size,
    dataBase64: encodeUtf8Base64(trimmed),
    isImage: false,
  };
}

export function extractClipboardFiles(clipboardData: DataTransfer | null | undefined): File[] {
  if (!clipboardData) return [];
  // Prefer `files` and only fall back to `items` when `files` is empty:
  // in WebKitGTK/Chromium, `item.getAsFile()` creates a new File with a fresh
  // `lastModified` (and sometimes different name), causing the same pasted image
  // to be extracted twice if both lists are scanned.
  if (clipboardData.files && clipboardData.files.length > 0) {
    return Array.from(clipboardData.files).filter((f): f is File => Boolean(f));
  }
  const out: File[] = [];
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) out.push(file);
      }
    }
  }
  return out;
}

export async function uploadBlobChunked(
  client: DesktopCoreClient,
  file: File,
): Promise<{ hash: string; size: number }> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`File ${file.name} exceeds 2 GB limit`);
  }
  const { uploadId } = await client.call<{ uploadId: string }>('blob.upload.begin', {});
  for (let offset = 0; offset < file.size; offset += UPLOAD_CHUNK_BYTES) {
    const slice = file.slice(offset, Math.min(file.size, offset + UPLOAD_CHUNK_BYTES));
    const dataBase64 = await readBlobAsBase64(slice);
    await client.call('blob.upload.chunk', { uploadId, dataBase64 });
  }
  return client.call<{ hash: string; size: number }>('blob.upload.finish', { uploadId });
}

export async function uploadDiskFileToBlobChunked(
  client: DesktopCoreClient,
  meta: DiskFileRef,
): Promise<{ hash: string; size: number }> {
  if (meta.size > MAX_FILE_BYTES) {
    throw new Error(`File ${meta.name} exceeds 2 GB limit`);
  }
  try {
    const { uploadId } = await client.call<{ uploadId: string }>('blob.upload.begin', {});
    for (let offset = 0; offset < meta.size; offset += UPLOAD_CHUNK_BYTES) {
      const length = Math.min(UPLOAD_CHUNK_BYTES, meta.size - offset);
      const buf = await invoke<ArrayBuffer>('read_dropped_file_chunk', {
        path: meta.path,
        offset,
        length,
      });
      const bytes = new Uint8Array(buf);
      if (bytes.byteLength === 0) break;
      await client.call('blob.upload.chunk', { uploadId, dataBase64: bytesToBase64(bytes) });
    }
    return await client.call<{ hash: string; size: number }>('blob.upload.finish', { uploadId });
  } finally {
    await invoke('release_dropped_file', { path: meta.path }).catch(() => {});
  }
}

export async function filesToDraftAttachments(files: FileList | File[]): Promise<DraftAttachment[]> {
  const arr = Array.from(files);
  const out: DraftAttachment[] = [];
  for (const file of arr) {
    if (file.size > MAX_INLINE_DRAFT_BYTES) continue;
    const dataBase64 = await readBlobAsBase64(file);
    const mime = file.type || inferMimeFromName(file.name) || 'application/octet-stream';
    const isImage = mime.startsWith('image/');
    const isVideo = mime.startsWith('video/');
    let previewUrl = isImage ? `data:${mime};base64,${dataBase64}` : undefined;
    let durationSec: number | undefined;
    if (isVideo) {
      const videoMeta = await extractVideoPreview(file);
      previewUrl = videoMeta.previewUrl;
      durationSec = videoMeta.durationSec;
    }
    const ext = isImage ? (mime.split('/')[1]?.split('+')[0] || 'png') : 'bin';
    out.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name || (isImage ? `image.${ext}` : isVideo ? 'video.mp4' : 'file'),
      mime,
      size: file.size,
      dataBase64,
      isImage,
      isVideo,
      durationSec,
      previewUrl,
    });
  }
  return out;
}
