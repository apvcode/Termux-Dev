import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { extractClipboardFiles, inferMimeFromName } from '../features/chat/attachments';

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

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

async function pathsToFiles(paths: string[]): Promise<File[]> {
  const out: File[] = [];
  for (const p of paths) {
    try {
      const buf = await invoke<ArrayBuffer>('read_dropped_file', { path: p });
      const name = p.split(/[/\\]/).pop() || 'file';
      const mime = inferMimeFromName(name) || 'application/octet-stream';
      out.push(new File([buf], name, { type: mime }));
    } catch {
      // Skip directories or unreadable paths
    }
  }
  return out;
}

export function useFileDrop(
  onFiles: (files: FileList | File[]) => void | Promise<void>,
  enabled = true,
) {
  const [dragActive, setDragActive] = useState(false);
  const depthRef = useRef(0);
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;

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
        void pathsToFiles(paths).then((files) => {
          if (!cancelled && files.length > 0) {
            void onFilesRef.current(files);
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

export function useWindowPasteFiles(
  enabled: boolean,
  onFiles: (files: File[]) => void | Promise<void>,
) {
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;

  useEffect(() => {
    if (!enabled) return;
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
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [enabled]);
}
