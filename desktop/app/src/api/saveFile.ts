import { invoke } from '@tauri-apps/api/core';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function openExternalUrl(url: string): void {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return;
  if (isTauriRuntime()) {
    void invoke('open_external_url', { url: trimmed }).catch(() => {
      window.open(trimmed, '_blank', 'noreferrer');
    });
    return;
  }
  window.open(trimmed, '_blank', 'noreferrer');
}

function inferExtension(filename: string): string | null {
  const dot = filename.lastIndexOf('.');
  if (dot < 0 || dot === filename.length - 1) return null;
  const ext = filename.slice(dot + 1).trim().toLowerCase();
  return /^[a-z0-9]{1,12}$/.test(ext) ? ext : null;
}

const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function sanitizeWindowsFilename(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  if (!cleaned) return 'file';
  return WINDOWS_RESERVED_NAME_RE.test(cleaned) ? `_${cleaned}` : cleaned;
}

function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeWindowsFilename(filename);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function pickSavePath(
  defaultName: string,
  filterName?: string,
  extensions?: string[],
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const safeName = sanitizeWindowsFilename(defaultName);
  const exts =
    extensions && extensions.length > 0
      ? extensions
      : (() => {
          const inferred = inferExtension(safeName);
          return inferred ? [inferred] : undefined;
        })();
  const path = await invoke<string | null>('pick_save_path', {
    defaultName: safeName,
    filterName: filterName ?? null,
    extensions: exts ?? null,
  });
  return path ?? null;
}

export async function pickOpenPath(
  filterName?: string,
  extensions?: string[],
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const path = await invoke<string | null>('pick_open_path', {
    filterName: filterName ?? null,
    extensions: extensions && extensions.length > 0 ? extensions : null,
  });
  return path ?? null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function saveBytesWithDialog(
  bytes: Uint8Array,
  defaultName: string,
  mime = 'application/octet-stream',
  filterName?: string,
  extensions?: string[],
): Promise<boolean> {
  if (isTauriRuntime()) {
    const targetPath = await pickSavePath(defaultName, filterName, extensions);
    if (!targetPath) return false;
    await invoke('write_saved_file', {
      path: targetPath,
      dataBase64: bytesToBase64(bytes),
    });
    return true;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  triggerBrowserBlobDownload(blob, defaultName);
  return true;
}

export async function saveBlobWithDialog(
  blob: Blob,
  defaultName: string,
  filterName?: string,
  extensions?: string[],
): Promise<boolean> {
  if (isTauriRuntime()) {
    const targetPath = await pickSavePath(defaultName, filterName, extensions);
    if (!targetPath) return false;
    const buf = await blob.arrayBuffer();
    await invoke('write_saved_file', {
      path: targetPath,
      dataBase64: bytesToBase64(new Uint8Array(buf)),
    });
    return true;
  }
  triggerBrowserBlobDownload(blob, defaultName);
  return true;
}

export async function saveTextWithDialog(
  content: string,
  defaultName: string,
  mime = 'text/plain;charset=utf-8',
  filterName?: string,
  extensions?: string[],
): Promise<boolean> {
  const bytes = new TextEncoder().encode(content);
  return saveBytesWithDialog(bytes, defaultName, mime, filterName, extensions);
}

function decodeDataUrl(dataUrl: string): { bytes: Uint8Array; mime: string } {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) {
    return { bytes: new Uint8Array(0), mime: 'application/octet-stream' };
  }
  const header = dataUrl.slice(5, comma);
  const payload = dataUrl.slice(comma + 1);
  const isBase64 = /;base64$/i.test(header);
  const mime = header.replace(/;base64$/i, '') || 'application/octet-stream';
  if (isBase64) {
    const bin = atob(payload);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return { bytes, mime };
  }
  const decoded = decodeURIComponent(payload);
  return { bytes: new TextEncoder().encode(decoded), mime };
}

export async function saveDataUrlWithDialog(
  dataUrl: string,
  defaultName: string,
  filterName?: string,
  extensions?: string[],
): Promise<boolean> {
  if (dataUrl.startsWith('data:')) {
    const { bytes, mime } = decodeDataUrl(dataUrl);
    return saveBytesWithDialog(bytes, defaultName, mime, filterName, extensions);
  }
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return saveBlobWithDialog(blob, defaultName, filterName, extensions);
}
