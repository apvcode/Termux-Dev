import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  extractClipboardFiles,
  inferMimeFromName,
  MAX_INLINE_DRAFT_BYTES,
  type DiskFileRef,
} from '../features/chat/attachments';

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

interface DroppedFileMeta {
  path: string;
  name: string;
  size: number;
}

let lastDropSig = '';
let lastDropTs = 0;

function hasDraggedFiles(dt: DataTransfer | null | undefined): boolean {
  if (!dt) return false;
  if (dt.files && dt.files.length > 0) return true;
  if (dt.items) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file') return true;
    }
  }
  if (dt.types) {
    const types = Array.from(dt.types);
    if (
      types.includes('Files') ||
      types.includes('text/uri-list') ||
      types.includes('application/x-moz-file') ||
      types.includes('public.file-url')
    ) {
      return true;
    }
  }
  return false;
}

async function resolveDroppedPaths(paths: string[]): Promise<{
  files: File[];
  diskFiles: DiskFileRef[];
}> {
  const files: File[] = [];
  const diskFiles: DiskFileRef[] = [];
  for (const p of paths) {
    try {
      const meta = await invoke<DroppedFileMeta>('stat_dropped_file', { path: p });
      const name = meta.name || p.split(/[/\\]/).pop() || 'file';
      const mime = inferMimeFromName(name) || 'application/octet-stream';
      if (meta.size <= MAX_INLINE_DRAFT_BYTES) {
        try {
          const buf = await invoke<ArrayBuffer>('read_dropped_file', { path: meta.path });
          files.push(new File([buf], name, { type: mime }));
        } finally {
          await invoke('release_dropped_file', { path: meta.path }).catch(() => {});
        }
      } else {
        diskFiles.push({
          path: meta.path,
          name,
          size: meta.size,
          mime,
        });
      }
    } catch {
      // Skip directories or unreadable paths
    }
  }
  return { files, diskFiles };
}

export function useFileDrop(
  onFiles: (files: FileList | File[]) => void | Promise<void>,
  enabled = true,
  onDiskFiles?: (files: DiskFileRef[]) => void | Promise<void>,
) {
  const [dragActive, setDragActive] = useState(false);
  const depthRef = useRef(0);
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;
  const onDiskFilesRef = useRef(onDiskFiles);
  onDiskFilesRef.current = onDiskFiles;

  useEffect(() => {
    const reset = () => {
      depthRef.current = 0;
      setDragActive(false);
    };
    window.addEventListener('blur', reset);
    window.addEventListener('dragend', reset);
    return () => {
      window.removeEventListener('blur', reset);
      window.removeEventListener('dragend', reset);
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      depthRef.current = 0;
      setDragActive(false);
      return;
    }
    if (!isTauriRuntime()) return;

    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    void (async () => {
      const u1 = await listen('desktop://drag-enter', () => {
        if (!cancelled) setDragActive(true);
      });
      const u2 = await listen('desktop://drag-leave', () => {
        if (!cancelled) setDragActive(false);
      });
      const u3 = await listen<string[]>('desktop://file-drop', (ev) => {
        if (cancelled) return;
        setDragActive(false);
        const paths = Array.isArray(ev.payload) ? ev.payload : [];
        if (paths.length === 0) return;
        const sig = paths.join('\0');
        const now = Date.now();
        if (sig === lastDropSig && now - lastDropTs < 400) return;
        lastDropSig = sig;
        lastDropTs = now;
        void resolveDroppedPaths(paths).then(({ files, diskFiles }) => {
          if (cancelled) return;
          if (files.length > 0) {
            void onFilesRef.current(files);
          }
          if (diskFiles.length > 0 && onDiskFilesRef.current) {
            void onDiskFilesRef.current(diskFiles);
          } else if (diskFiles.length > 0) {
            for (const df of diskFiles) {
              void invoke('release_dropped_file', { path: df.path }).catch(() => {});
            }
          }
        });
      });
      if (cancelled) {
        u1();
        u2();
        u3();
      } else {
        unlisteners.push(u1, u2, u3);
      }
    })();

    return () => {
      cancelled = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, [enabled]);

  const onDragEnter = useCallback((e: React.DragEvent) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    depthRef.current += 1;
    setDragActive(true);
  }, []);

  const onDragOver = useCallback((e: React.DragEvent) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dragActive) setDragActive(true);
  }, [dragActive]);

  const onDragLeave = useCallback((e: React.DragEvent) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    depthRef.current = Math.max(0, depthRef.current - 1);
    if (depthRef.current === 0) {
      setDragActive(false);
    }
  }, []);

  const onDrop = useCallback((e: React.DragEvent) => {
    depthRef.current = 0;
    setDragActive(false);
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    void onFilesRef.current(e.dataTransfer.files);
  }, []);

  return {
    dragActive,
    dropProps: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop,
    },
  };
}

type ClipboardPayload =
  | { kind: 'text'; text: string }
  | { kind: 'image'; mime: string; name: string; data_base64: string }
  | { kind: 'files'; paths: string[] }
  | { kind: 'empty' };

interface SafePasteFilesDetail {
  files: File[];
  diskFiles: DiskFileRef[];
}

const SAFE_PASTE_EVENT = 'devx-safe-paste-files';
let linuxSafePasteInstalled = false;
let linuxSafePasteInFlight = false;

function isLinuxTauri(): boolean {
  if (!isTauriRuntime() || typeof navigator === 'undefined') return false;
  return /linux/i.test(navigator.platform || navigator.userAgent);
}

function decodeBase64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = window.atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function insertTextIntoElement(el: HTMLElement | null, text: string): void {
  if (!el || !text) return;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    if (el.disabled || el.readOnly) return;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const nextValue = el.value.slice(0, start) + text + el.value.slice(end);
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (nativeSetter) {
      nativeSetter.call(el, nextValue);
    } else {
      el.value = nextValue;
    }
    const nextCaret = start + text.length;
    try {
      el.setSelectionRange(nextCaret, nextCaret);
    } catch {
      // ignore input types that don't support selectionRange
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (el.isContentEditable) {
    try {
      document.execCommand('insertText', false, text);
    } catch {
      // ignore
    }
  }
}

function ensureLinuxSafePasteListener(): void {
  if (linuxSafePasteInstalled || !isLinuxTauri()) return;
  linuxSafePasteInstalled = true;

  const handleKeyDown = (e: KeyboardEvent) => {
    const isCtrlV =
      e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      (e.code === 'KeyV' || e.key.toLowerCase() === 'v');
    if (!isCtrlV) return;

    // Stop WebKitGTK from running synchronous GTK3 gtk_clipboard_wait_for_contents,
    // which deadlocks on Wayland (Hyprland + cliphist/wl-copy).
    e.preventDefault();
    e.stopImmediatePropagation();

    if (linuxSafePasteInFlight) return;
    linuxSafePasteInFlight = true;
    const activeEl = document.activeElement as HTMLElement | null;
    const isSingleLineInput = activeEl instanceof HTMLInputElement;

    void invoke<ClipboardPayload>('read_linux_clipboard')
      .then(async (payload) => {
        if (!payload || payload.kind === 'empty') return;
        if (payload.kind === 'text') {
          if (activeEl?.closest?.('.devx-browser-viewport')) {
            window.dispatchEvent(new CustomEvent<string>('devx://browser-paste', { detail: payload.text }));
            return;
          }
          if (activeEl && activeEl.isConnected && document.activeElement === activeEl) {
            insertTextIntoElement(activeEl, payload.text);
          }
          return;
        }
        if (isSingleLineInput) {
          if (payload.kind === 'files') {
            for (const p of payload.paths) {
              void invoke('release_dropped_file', { path: p }).catch(() => {});
            }
          }
          return;
        }
        if (payload.kind === 'image') {
          const bytes = decodeBase64ToBytes(payload.data_base64);
          const file = new File([bytes], payload.name || 'clipboard.png', {
            type: payload.mime || 'image/png',
          });
          window.dispatchEvent(
            new CustomEvent<SafePasteFilesDetail>(SAFE_PASTE_EVENT, {
              detail: { files: [file], diskFiles: [] },
            }),
          );
          return;
        }
        if (payload.kind === 'files' && payload.paths.length > 0) {
          const { files, diskFiles } = await resolveDroppedPaths(payload.paths);
          if (files.length > 0 || diskFiles.length > 0) {
            window.dispatchEvent(
              new CustomEvent<SafePasteFilesDetail>(SAFE_PASTE_EVENT, {
                detail: { files, diskFiles },
              }),
            );
          }
        }
      })
      .catch(() => {
        // Never block or crash UI if clipboard helper fails/times out.
      })
      .finally(() => {
        linuxSafePasteInFlight = false;
      });
  };

  window.addEventListener('keydown', handleKeyDown, { capture: true });
}

export function useWindowPasteFiles(
  enabled: boolean,
  onFiles: (files: File[]) => void | Promise<void>,
  onDiskFiles?: (files: DiskFileRef[]) => void | Promise<void>,
) {
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;
  const onDiskFilesRef = useRef(onDiskFiles);
  onDiskFilesRef.current = onDiskFiles;

  useEffect(() => {
    if (!enabled) return;
    ensureLinuxSafePasteListener();

    const handlePaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const files = extractClipboardFiles(e.clipboardData);
      if (files.length === 0) return;
      e.preventDefault();
      void onFilesRef.current(files);
    };

    const handleSafePasteFiles = (e: Event) => {
      const detail = (e as CustomEvent<SafePasteFilesDetail>).detail;
      if (!detail) return;
      if (detail.files.length > 0) {
        void onFilesRef.current(detail.files);
      }
      if (detail.diskFiles.length > 0) {
        if (onDiskFilesRef.current) {
          void onDiskFilesRef.current(detail.diskFiles);
        } else {
          for (const df of detail.diskFiles) {
            void invoke('release_dropped_file', { path: df.path }).catch(() => {});
          }
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    window.addEventListener(SAFE_PASTE_EVENT, handleSafePasteFiles);
    return () => {
      window.removeEventListener('paste', handlePaste);
      window.removeEventListener(SAFE_PASTE_EVENT, handleSafePasteFiles);
    };
  }, [enabled]);
}
