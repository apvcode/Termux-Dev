import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  IconBrain,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDotsVertical,
  IconDownload,
  IconExternalLink,
  IconFileText,
  IconListCheck,
  IconMessageCircle,
  IconPlayerPlayFilled,
  IconSearch,
  IconTrash,
  IconUpload,
  IconWorld,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { localeFor, tr, trStatic, useAppLang } from '../../i18n';
import { filesToDraftAttachments, uploadBlobChunked } from '../chat/attachments';
import { AndroidModal, PillButton, SettingsToast } from '../settings/SettingsPrimitives';

interface LibraryFileItem {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: 'image' | 'pdf' | 'word' | 'sheet' | 'slides' | 'text' | 'code' | 'video' | 'site' | 'other';
  origin: 'sent' | 'made' | 'source';
  blobHash: string | null;
  url: string | null;
  summary: string;
  uses: Array<{ chatId: string; chatTitle: string; messageId: string; at: number }>;
  spaceIds: string[];
  firstSeenAt: number;
  updatedAt: number;
}

interface LibraryViewProps {
  client: DesktopCoreClient | null;
  connected: boolean;
  onOpenChat?: (chatId: string) => void;
}

type FilterGroup = 'all' | 'image' | 'docs' | 'sites' | 'made';

const KIND_ACCENT: Partial<Record<LibraryFileItem['kind'], { color: string; bg: string }>> = {
  word: { color: '#6C9BE8', bg: 'rgba(108, 155, 232, 0.11)' },
  sheet: { color: '#6FBF8E', bg: 'rgba(111, 191, 142, 0.11)' },
  slides: { color: '#E8A05C', bg: 'rgba(232, 160, 92, 0.11)' },
  site: { color: '#5FB3C4', bg: 'rgba(95, 179, 196, 0.11)' },
  code: { color: '#A78BFA', bg: 'rgba(167, 139, 250, 0.11)' },
};

function matchesFilter(item: LibraryFileItem, filter: FilterGroup): boolean {
  if (filter === 'all') return true;
  if (filter === 'image') return item.kind === 'image' || item.kind === 'video';
  if (filter === 'docs') {
    return (
      item.kind === 'pdf' ||
      item.kind === 'word' ||
      item.kind === 'sheet' ||
      item.kind === 'slides' ||
      item.kind === 'text' ||
      item.kind === 'code'
    );
  }
  if (filter === 'sites') return item.kind === 'site';
  return item.origin === 'made';
}

function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return trStatic('{0} Б', 0);
  if (size < 1024) return trStatic('{0} Б', size);
  if (size < 1024 * 1024) return trStatic('{0} КБ', (size / 1024).toFixed(1));
  return trStatic('{0} МБ', (size / (1024 * 1024)).toFixed(1));
}

function formatShortDate(ts: number, lang: ReturnType<typeof useAppLang>): string {
  if (!Number.isFinite(ts) || ts <= 86_400_000) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(localeFor(lang), { day: 'numeric', month: 'short' });
}

function hostFromUrl(url: string | null): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function hasRenderableThumb(item: LibraryFileItem): boolean {
  return Boolean(item.blobHash && (item.kind === 'image' || item.kind === 'pdf' || item.kind === 'video'));
}

function FileTypeBadge({ item }: { item: LibraryFileItem }) {
  const accent = KIND_ACCENT[item.kind];
  if (item.kind === 'site') {
    const host = hostFromUrl(item.url);
    return (
      <div className="devx-lib-thumb-tint" style={{ background: accent?.bg, color: accent?.color }}>
        <IconWorld size={38} stroke={1.55} />
        {host && <span className="devx-lib-site-host">{host}</span>}
      </div>
    );
  }
  return (
    <div
      className="devx-lib-thumb-tint"
      style={accent ? { background: accent.bg, color: accent.color } : undefined}
    >
      <FileTypeIcon name={item.name} size={40} strokeWidth={1.65} />
    </div>
  );
}

type PreviewState = {
  item: LibraryFileItem;
  kind: 'image' | 'video' | 'pdf' | 'text' | 'binary';
  dataUrl?: string;
  text?: string;
  size: number;
  pdfPage?: number;
  pdfTotalPages?: number;
  pdfLoading?: boolean;
};

export function LibraryView({ client, connected, onOpenChat }: LibraryViewProps) {
  const lang = useAppLang();
  const [files, setFiles] = useState<LibraryFileItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({});
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterGroup>('all');
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [menuState, setMenuState] = useState<{ item: LibraryFileItem; x: number; y: number } | null>(null);
  const [deleteConfirmItems, setDeleteConfirmItems] = useState<LibraryFileItem[] | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: 'info' | 'error' } | null>(null);
  const [usesItem, setUsesItem] = useState<LibraryFileItem | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [renderLimit, setRenderLimit] = useState(48);
  const [thumbIndicator, setThumbIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestedThumbsRef = useRef<Set<string>>(new Set());
  const pendingThumbsRef = useRef<Record<string, string | null>>({});
  const flushTimerRef = useRef<number | null>(null);
  const thumbsRef = useRef<Record<string, string | null>>({});
  thumbsRef.current = thumbs;
  const mountedRef = useRef(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const filterTrackRef = useRef<HTMLDivElement | null>(null);
  const chipRefs = useRef<Partial<Record<FilterGroup, HTMLButtonElement | null>>>({});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadFiles = useCallback(async () => {
    if (!client || !connected) return;
    setLoading(true);
    try {
      const res = await client.call<{ files: LibraryFileItem[] }>('library.list', {});
      setFiles(res.files ?? []);
    } catch (error: any) {
      setToast({ msg: error?.message || tr(lang, 'Не удалось загрузить библиотеку'), kind: 'error' });
    } finally {
      setLoading(false);
    }
  }, [client, connected, lang]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  useEffect(() => {
    if (!client || !connected) return;
    return client.addGlobalListener((ev) => {
      if (
        ev?.e === 'library.updated' ||
        ev?.e === 'chat.list.updated' ||
        ev?.e === 'notebook.list.updated' ||
        ev?.e === 'sync.updated'
      ) {
        if (ev?.e === 'sync.updated') {
          setThumbs((prev) => {
            let changed = false;
            const next: Record<string, string | null> = {};
            for (const [k, v] of Object.entries(prev)) {
              if (v === null) {
                requestedThumbsRef.current.delete(k);
                changed = true;
              } else {
                next[k] = v;
              }
            }
            return changed ? next : prev;
          });
        }
        void loadFiles();
      }
    });
  }, [client, connected, loadFiles]);

  const openCardMenu = useCallback((item: LibraryFileItem, rawX: number, rawY: number) => {
    const menuW = 220;
    const menuH = 220;
    const x = Math.max(8, Math.min(rawX, window.innerWidth - menuW - 8));
    const y = Math.max(8, Math.min(rawY, window.innerHeight - menuH - 8));
    setMenuState({ item, x, y });
  }, []);

  useEffect(() => {
    if (!menuState) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.devx-lib-context-menu') && !target?.closest('.devx-lib-card-menu-btn')) {
        setMenuState(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuState(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuState]);

  const counts = useMemo(() => {
    const out: Record<FilterGroup, number> = {
      all: files.length,
      image: 0,
      docs: 0,
      sites: 0,
      made: 0,
    };
    for (const f of files) {
      if (matchesFilter(f, 'image')) out.image++;
      if (matchesFilter(f, 'docs')) out.docs++;
      if (matchesFilter(f, 'sites')) out.sites++;
      if (matchesFilter(f, 'made')) out.made++;
    }
    return out;
  }, [files]);

  const visibleFiles = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return files
      .filter((f) => matchesFilter(f, filter))
      .filter((f) => {
        if (words.length === 0) return true;
        const name = f.name.toLowerCase();
        const rest = `${f.summary} ${f.url ?? ''} ${f.uses.map((u) => u.chatTitle).join(' ')}`.toLowerCase();
        return words.every((w) => name.includes(w) || rest.includes(w));
      });
  }, [files, filter, search]);

  const filters: Array<{ id: FilterGroup; label: string; count: number }> = useMemo(
    () => [
      { id: 'all', label: tr(lang, 'Все'), count: counts.all },
      { id: 'image', label: tr(lang, 'Изображения'), count: counts.image },
      { id: 'docs', label: tr(lang, 'Документы'), count: counts.docs },
      { id: 'sites', label: tr(lang, 'Сайты'), count: counts.sites },
      { id: 'made', label: tr(lang, 'Созданные'), count: counts.made },
    ],
    [lang, counts],
  );

  const syncFilterThumb = useCallback(() => {
    const btn = chipRefs.current[filter];
    const track = filterTrackRef.current;
    if (!btn || !track) return;
    setThumbIndicator({
      left: btn.offsetLeft,
      width: btn.offsetWidth,
      ready: true,
    });
  }, [filter]);

  useLayoutEffect(() => {
    syncFilterThumb();
  }, [syncFilterThumb, filters]);

  useEffect(() => {
    const track = filterTrackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncFilterThumb());
    ro.observe(track);
    return () => ro.disconnect();
  }, [syncFilterThumb]);

  const renderedFiles = useMemo(
    () => visibleFiles.slice(0, renderLimit),
    [visibleFiles, renderLimit],
  );

  useEffect(() => {
    setRenderLimit(48);
  }, [filter, search]);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root || renderLimit >= visibleFiles.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setRenderLimit((prev) => Math.min(visibleFiles.length, prev + 48));
        }
      },
      { root, rootMargin: '600px 0px' },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [renderLimit, visibleFiles.length]);

  useEffect(() => {
    if (!client || !connected) {
      requestedThumbsRef.current.clear();
      pendingThumbsRef.current = {};
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      return;
    }
    let cancelled = false;
    const queue = renderedFiles.filter(
      (f) =>
        hasRenderableThumb(f) &&
        f.blobHash &&
        thumbsRef.current[f.blobHash] === undefined &&
        !requestedThumbsRef.current.has(f.blobHash),
    );
    if (queue.length === 0) return;

    const flushPending = () => {
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      const batch = pendingThumbsRef.current;
      const keys = Object.keys(batch);
      if (keys.length === 0 || !mountedRef.current) return;
      pendingThumbsRef.current = {};
      setThumbs((prev) => ({ ...prev, ...batch }));
    };

    const scheduleThumbUpdate = (hash: string, value: string | null) => {
      pendingThumbsRef.current[hash] = value;
      if (flushTimerRef.current === null) {
        flushTimerRef.current = window.setTimeout(flushPending, 90);
      }
    };

    let cursor = 0;
    const workerCount = Math.min(3, queue.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (!cancelled && cursor < queue.length) {
        const f = queue[cursor++];
        const hash = f.blobHash;
        if (!hash || requestedThumbsRef.current.has(hash)) continue;
        requestedThumbsRef.current.add(hash);
        try {
          let dataUrl: string | null = null;
          try {
            const res = await client.call<{ dataUrl: string | null }>('library.thumb', {
              id: f.id,
              blobHash: hash,
              mime: f.mime,
              kind: f.kind,
              name: f.name,
            });
            dataUrl = res?.dataUrl ?? null;
          } catch {
            if (f.kind === 'image' && f.size <= 4 * 1024 * 1024) {
              const fb = await client
                .call<{ dataUrl?: string }>('blob.get', { hash, mime: f.mime })
                .catch(() => null);
              dataUrl = fb?.dataUrl ?? null;
            }
          }
          if (mountedRef.current) {
            scheduleThumbUpdate(hash, dataUrl);
          }
        } catch {
          if (mountedRef.current) {
            scheduleThumbUpdate(hash, null);
          }
        }
      }
    });
    void Promise.all(workers).then(() => {
      if (!cancelled) flushPending();
    });
    return () => {
      cancelled = true;
      flushPending();
    };
  }, [renderedFiles, client, connected]);

  const uploadFiles = async (fileList: FileList) => {
    if (!client || !connected) return;
    setUploading(true);
    try {
      const rawFiles = Array.from(fileList);
      let uploadedCount = 0;
      for (const file of rawFiles) {
        if (file.size > 8 * 1024 * 1024) {
          const saved = await uploadBlobChunked(client, file);
          await client.call('library.upload', {
            name: file.name || 'file',
            mime: file.type || 'application/octet-stream',
            blobHash: saved.hash,
          });
          uploadedCount++;
        } else {
          const drafts = await filesToDraftAttachments([file]);
          for (const d of drafts) {
            await client.call('library.upload', {
              name: d.name,
              mime: d.mime,
              dataBase64: d.dataBase64,
            });
            uploadedCount++;
          }
        }
      }
      await loadFiles();
      setToast({ msg: tr(lang, 'Загружено файлов: {0}', uploadedCount), kind: 'info' });
    } catch (error: any) {
      setToast({ msg: error?.message || tr(lang, 'Не удалось загрузить файл'), kind: 'error' });
    } finally {
      setUploading(false);
    }
  };

  const loadPdfPage = useCallback(
    async (item: LibraryFileItem, targetPage: number) => {
      if (!client) return;
      setPreview((cur) =>
        cur && cur.item.id === item.id ? { ...cur, pdfLoading: true } : cur,
      );
      try {
        const res = await client.call<{ page: number; totalPages: number; dataUrl: string | null }>(
          'library.pdf.page',
          {
            id: item.id,
            blobHash: item.blobHash || undefined,
            page: targetPage,
          },
        );
        setPreview((cur) =>
          cur && cur.item.id === item.id
            ? {
                ...cur,
                kind: res.dataUrl ? 'pdf' : 'binary',
                dataUrl: res.dataUrl ?? undefined,
                pdfPage: res.page,
                pdfTotalPages: res.totalPages,
                pdfLoading: false,
              }
            : cur,
        );
      } catch {
        setPreview((cur) =>
          cur && cur.item.id === item.id
            ? { ...cur, kind: 'binary', pdfLoading: false }
            : cur,
        );
      }
    },
    [client],
  );

  const openPreview = async (item: LibraryFileItem) => {
    if (!client) return;
    if (item.kind === 'pdf' && item.blobHash) {
      setPreview({
        item,
        kind: 'pdf',
        dataUrl: thumbs[item.blobHash] ?? undefined,
        size: item.size,
        pdfPage: 1,
        pdfTotalPages: 1,
        pdfLoading: true,
      });
      void loadPdfPage(item, 1);
      return;
    }
    try {
      const res = await client.call<{
        kind: 'image' | 'video' | 'pdf' | 'text' | 'binary';
        dataUrl?: string;
        text?: string;
        size: number;
      }>('library.read', {
        id: item.id,
        blobHash: item.blobHash || undefined,
        mime: item.mime,
      });
      setPreview({
        item,
        kind: res.kind,
        dataUrl: res.dataUrl,
        text: res.text,
        size: res.size,
      });
    } catch (error: any) {
      setToast({ msg: error?.message || tr(lang, 'Не удалось открыть файл'), kind: 'error' });
    }
  };

  const downloadFile = async (item: LibraryFileItem) => {
    if (!client) return;
    try {
      if (item.blobHash) {
        const res = await client.call<{ dataUrl: string }>('blob.get', {
          hash: item.blobHash,
          mime: item.mime,
        });
        const a = document.createElement('a');
        a.href = res.dataUrl;
        a.download = item.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setToast({ msg: tr(lang, 'Сохранено.'), kind: 'info' });
      }
    } catch {
      setToast({ msg: tr(lang, 'Не удалось скачать файл'), kind: 'error' });
    }
  };

  const removeFile = async (item: LibraryFileItem) => {
    if (!client) return;
    try {
      const res = await client.call<{ deleted?: boolean }>('library.delete', {
        id: item.id,
        blobHash: item.blobHash || undefined,
        everywhere: true,
      });
      if (res?.deleted === false) {
        setToast({ msg: tr(lang, 'Файл не найден для удаления.'), kind: 'error' });
        return;
      }
      if (preview?.item.id === item.id) setPreview(null);
      if (usesItem?.id === item.id) setUsesItem(null);
      await loadFiles();
      setToast({ msg: tr(lang, 'Файл удалён.'), kind: 'info' });
    } catch (error: any) {
      setToast({ msg: error?.message || tr(lang, 'Не удалось удалить файл'), kind: 'error' });
    }
  };

  const deleteSelected = async (explicitTargets?: LibraryFileItem[]) => {
    if (!client) return;
    const targets = explicitTargets ?? files.filter((f) => selectedIds.has(f.id));
    if (targets.length === 0) return;
    let deletedCount = 0;
    let firstError: string | null = null;
    const deletedIds = new Set<string>();
    for (const item of targets) {
      try {
        const res = await client.call<{ deleted?: boolean }>('library.delete', {
          id: item.id,
          blobHash: item.blobHash || undefined,
          everywhere: true,
        });
        if (res?.deleted !== false) {
          deletedCount++;
          deletedIds.add(item.id);
        }
      } catch (err: any) {
        if (!firstError) firstError = err?.message || tr(lang, 'Не удалось удалить файл');
      }
    }
    if (preview && deletedIds.has(preview.item.id)) setPreview(null);
    if (usesItem && deletedIds.has(usesItem.id)) setUsesItem(null);
    if (!explicitTargets) {
      setSelectedIds(new Set());
      setSelectMode(false);
    }
    await loadFiles();
    if (firstError && deletedCount === 0) {
      setToast({ msg: firstError, kind: 'error' });
    } else if (deletedCount === 0) {
      setToast({ msg: tr(lang, 'Не удалось удалить выбранные файлы.'), kind: 'error' });
    } else if (deletedCount < targets.length) {
      setToast({ msg: tr(lang, 'Удалено файлов: {0} из {1}', deletedCount, targets.length), kind: 'info' });
    } else if (targets.length === 1) {
      setToast({ msg: tr(lang, 'Файл удалён.'), kind: 'info' });
    } else {
      setToast({ msg: tr(lang, 'Удалено файлов: {0}', deletedCount), kind: 'info' });
    }
  };

  return (
    <div
      className="devx-lib-screen"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        if (e.dataTransfer.files?.length) {
          e.preventDefault();
          void uploadFiles(e.dataTransfer.files);
        }
      }}
    >
      <header className="devx-lib-header">
        <div>
          <h1 className="devx-lib-title">{tr(lang, 'Библиотека')}</h1>
          <div className="devx-session-meta">
            {tr(lang, 'Все файлы из чатов, источников и созданные ассистентом ({0})', visibleFiles.length)}
          </div>
        </div>
        <div className="devx-lib-head-actions">
          <PillButton
            variant="ghost"
            onClick={() => {
              setSelectMode((s) => !s);
              setSelectedIds(new Set());
            }}
          >
            <IconListCheck size={16} stroke={1.9} />
            <span>{selectMode ? tr(lang, 'Готово') : tr(lang, 'Выбрать')}</span>
          </PillButton>
          <PillButton
            variant="primary"
            disabled={!connected || uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <IconUpload size={16} stroke={1.9} />
            <span>{uploading ? tr(lang, 'Загрузка…') : tr(lang, 'Загрузить')}</span>
          </PillButton>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void uploadFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </header>

      <div className="devx-lib-controls">
        <div className="devx-lib-filter-track" ref={filterTrackRef}>
          {thumbIndicator.ready && (
            <span
              className="devx-lib-filter-thumb"
              style={{
                width: `${thumbIndicator.width}px`,
                transform: `translate3d(${thumbIndicator.left}px, 0, 0)`,
              }}
              aria-hidden="true"
            />
          )}
          {filters.map((c) => {
            const active = filter === c.id;
            return (
              <button
                key={c.id}
                ref={(el) => {
                  chipRefs.current[c.id] = el;
                }}
                type="button"
                className={`devx-lib-filter-btn${active ? ' active' : ''}`}
                onClick={() => setFilter(c.id)}
              >
                <span>{c.label}</span>
                {c.count > 0 && <span className="devx-lib-filter-count">{c.count}</span>}
              </button>
            );
          })}
        </div>

        <label className="devx-lib-search-pill">
          <IconSearch size={17} stroke={1.8} className="devx-lib-search-ico" />
          <input
            type="text"
            placeholder={tr(lang, 'Поиск по библиотеке…')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="devx-lib-search-clear"
              onClick={() => setSearch('')}
              aria-label={tr(lang, 'Очистить')}
            >
              <IconX size={14} stroke={2} />
            </button>
          )}
        </label>
      </div>

      <div
        ref={scrollRef}
        className="devx-lib-scroll"
        onScroll={() => {
          if (menuState) setMenuState(null);
        }}
      >
        {loading && files.length === 0 ? (
          <div className="devx-empty-note">{tr(lang, 'Загрузка…')}</div>
        ) : visibleFiles.length === 0 ? (
          <div key={`empty:${filter}`} className="devx-lib-empty-anim devx-empty-note">
            {files.length === 0
              ? tr(lang, 'Файлов пока нет. Нажмите «Загрузить» или перетащите файл сюда.')
              : tr(lang, 'Ничего не найдено')}
          </div>
        ) : (
          <>
          <div key={filter} className="devx-lib-grid">
            {renderedFiles.map((item, idx) => {
              const checked = selectedIds.has(item.id);
              const thumbUrl = item.blobHash ? thumbs[item.blobHash] : undefined;
              const thumbLoading =
                hasRenderableThumb(item) && item.blobHash ? thumbs[item.blobHash] === undefined : false;
              const dateText = formatShortDate(item.updatedAt, lang);
              const hostText = item.kind === 'site' ? hostFromUrl(item.url) : '';
              const metaFallback = [
                hostText || dateText,
                item.kind === 'site' ? dateText : formatBytes(item.size),
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <div
                  key={item.id}
                  className={`devx-lib-card${checked ? ' selected' : ''}${menuState?.item.id === item.id ? ' menu-open' : ''}`}
                  style={idx < 16 ? { animationDelay: `${idx * 18}ms` } : undefined}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openCardMenu(item, e.clientX, e.clientY);
                  }}
                  onClick={() => {
                    if (selectMode) {
                      setSelectedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        return next;
                      });
                    } else {
                      void openPreview(item);
                    }
                  }}
                >
                  <div className={`devx-lib-card-thumb${thumbLoading ? ' loading' : ''}`}>
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={item.name}
                        loading="lazy"
                        decoding="async"
                        className={`devx-lib-thumb-img${item.kind === 'pdf' ? ' is-pdf' : ''}`}
                      />
                    ) : (
                      <FileTypeBadge item={item} />
                    )}

                    {item.kind === 'video' && (
                      <span className="devx-lib-play-badge" aria-hidden="true">
                        <IconPlayerPlayFilled size={15} />
                      </span>
                    )}

                    {item.kind === 'pdf' && thumbUrl && (
                      <span className="devx-lib-kind-tag">PDF</span>
                    )}

                    {item.origin === 'made' && (
                      <span className="devx-lib-card-badge left" title={tr(lang, 'Создано ассистентом')}>
                        <IconBrain size={13} />
                      </span>
                    )}
                    {item.uses.length > 1 && (
                      <span className="devx-lib-card-badge right">
                        {item.uses.length}
                      </span>
                    )}
                    {selectMode && (
                      <span className={`devx-select-dot devx-lib-card-check${checked ? ' checked' : ''}`}>
                        {checked && <IconCheck size={12} stroke={2.4} />}
                      </span>
                    )}
                  </div>

                  <div className="devx-lib-card-body">
                    <div className="devx-lib-card-head">
                      <div className="devx-lib-card-title" title={item.name}>
                        {item.name}
                      </div>

                      {!selectMode && (
                        <div
                          className="devx-pop-menu devx-lib-card-menu"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className="devx-lib-card-menu-btn"
                            onClick={(e) => {
                              if (menuState?.item.id === item.id) {
                                setMenuState(null);
                              } else {
                                const rect = e.currentTarget.getBoundingClientRect();
                                openCardMenu(item, rect.right - 216, rect.bottom + 6);
                              }
                            }}
                            aria-label={tr(lang, 'Действия')}
                          >
                            <IconDotsVertical size={15} />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className={item.summary ? 'devx-lib-card-summary' : 'devx-lib-card-meta'}>
                      {item.summary || metaFallback}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {renderLimit < visibleFiles.length && (
            <div ref={loadMoreRef} style={{ height: 1, width: '100%' }} aria-hidden="true" />
          )}
          </>
        )}
      </div>

      {menuState && (
        <div
          className="devx-pop-menu-list devx-lib-context-menu"
          style={{ left: menuState.x, top: menuState.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="devx-pop-menu-item"
            onClick={() => {
              const targetItem = menuState.item;
              setMenuState(null);
              void openPreview(targetItem);
            }}
          >
            <IconFileText size={16} />
            <span>{tr(lang, 'Открыть')}</span>
          </button>
          {menuState.item.url && (
            <button
              type="button"
              className="devx-pop-menu-item"
              onClick={() => {
                const targetUrl = menuState.item.url!;
                setMenuState(null);
                window.open(targetUrl, '_blank', 'noreferrer');
              }}
            >
              <IconExternalLink size={16} />
              <span>{tr(lang, 'Открыть сайт')}</span>
            </button>
          )}
          {menuState.item.blobHash && (
            <button
              type="button"
              className="devx-pop-menu-item"
              onClick={() => {
                const targetItem = menuState.item;
                setMenuState(null);
                void downloadFile(targetItem);
              }}
            >
              <IconDownload size={16} />
              <span>{tr(lang, 'Скачать')}</span>
            </button>
          )}
          {menuState.item.uses.length > 0 && onOpenChat && (
            <button
              type="button"
              className="devx-pop-menu-item"
              onClick={() => {
                const targetItem = menuState.item;
                setMenuState(null);
                if (targetItem.uses.length === 1) {
                  onOpenChat(targetItem.uses[0].chatId);
                } else {
                  setUsesItem(targetItem);
                }
              }}
            >
              <IconMessageCircle size={16} />
              <span>
                {menuState.item.uses.length === 1 ? tr(lang, 'Открыть чат') : tr(lang, 'Где использован')}
              </span>
            </button>
          )}
          <button
            type="button"
            className="devx-pop-menu-item danger"
            onClick={() => {
              const targetItem = menuState.item;
              setMenuState(null);
              setDeleteConfirmItems([targetItem]);
            }}
          >
            <IconTrash size={16} />
            <span>{tr(lang, 'Удалить')}</span>
          </button>
        </div>
      )}

      {selectMode && (
        <div className="devx-lib-sel-bar">
          <PillButton
            variant="outline"
            onClick={() => {
              if (selectedIds.size === visibleFiles.length) setSelectedIds(new Set());
              else setSelectedIds(new Set(visibleFiles.map((f) => f.id)));
            }}
          >
            {selectedIds.size === visibleFiles.length ? tr(lang, 'Снять все') : tr(lang, 'Выбрать все')}
          </PillButton>
          <span className="devx-session-meta">{tr(lang, 'Выбрано: {0}', selectedIds.size)}</span>
          <PillButton
            variant="danger"
            disabled={selectedIds.size === 0}
            onClick={() => {
              const targets = files.filter((f) => selectedIds.has(f.id));
              if (targets.length > 0) setDeleteConfirmItems(targets);
            }}
          >
            {tr(lang, 'Удалить')}
          </PillButton>
        </div>
      )}

      <AndroidModal
        open={Boolean(preview)}
        title={preview?.item.name ?? ''}
        onClose={() => setPreview(null)}
        width={preview?.kind === 'pdf' ? 760 : 680}
      >
        {preview?.item.url && (
          <div className="devx-lib-preview-url-bar">
            <IconWorld size={15} />
            <span className="devx-lib-preview-url-text">{preview.item.url}</span>
            <button
              type="button"
              className="devx-ghost-pill"
              onClick={() => window.open(preview.item.url!, '_blank', 'noreferrer')}
            >
              <IconExternalLink size={14} />
              <span>{tr(lang, 'Открыть сайт')}</span>
            </button>
          </div>
        )}
        {preview?.kind === 'image' && preview.dataUrl && (
          <div className="devx-lib-preview-img-wrap">
            <img src={preview.dataUrl} alt={preview.item.name} className="devx-lib-preview-img" />
          </div>
        )}
        {preview?.kind === 'video' && preview.dataUrl && (
          <div className="devx-lib-preview-img-wrap">
            <video src={preview.dataUrl} controls className="devx-lib-preview-img" />
          </div>
        )}
        {preview?.kind === 'pdf' && (
          <div className="devx-lib-pdf-viewer">
            {preview.dataUrl && (
              <div className="devx-lib-preview-img-wrap">
                <img
                  src={preview.dataUrl}
                  alt={preview.item.name}
                  className="devx-lib-preview-img"
                  style={{ opacity: preview.pdfLoading ? 0.65 : 1, transition: 'opacity 0.16s ease' }}
                />
              </div>
            )}
            <div className="devx-lib-pdf-pager">
              <PillButton
                variant="outline"
                disabled={preview.pdfLoading || (preview.pdfPage ?? 1) <= 1}
                onClick={() => void loadPdfPage(preview.item, (preview.pdfPage ?? 1) - 1)}
              >
                <IconChevronLeft size={15} />
                <span>{tr(lang, 'Назад')}</span>
              </PillButton>
              <span className="devx-session-meta">
                {preview.pdfLoading
                  ? tr(lang, 'Загрузка…')
                  : `${preview.pdfPage ?? 1} / ${preview.pdfTotalPages ?? 1}`}
              </span>
              <PillButton
                variant="outline"
                disabled={preview.pdfLoading || (preview.pdfPage ?? 1) >= (preview.pdfTotalPages ?? 1)}
                onClick={() => void loadPdfPage(preview.item, (preview.pdfPage ?? 1) + 1)}
              >
                <span>{tr(lang, 'Далее')}</span>
                <IconChevronRight size={15} />
              </PillButton>
            </div>
          </div>
        )}
        {preview?.kind === 'text' && (
          <pre className="devx-source-pre">{preview.text || tr(lang, '(Пустой файл)')}</pre>
        )}
        {preview?.kind === 'binary' && (
          <div className="devx-hint-caption" style={{ padding: 0 }}>
            {tr(lang, 'Предпросмотр недоступен ({0}). Нажмите «Скачать», чтобы сохранить файл.', formatBytes(preview.size))}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
          {preview && (
            <PillButton
              variant="danger"
              onClick={() => {
                const target = preview.item;
                setDeleteConfirmItems([target]);
              }}
            >
              <IconTrash size={16} />
              <span>{tr(lang, 'Удалить')}</span>
            </PillButton>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            {preview && preview.item.uses.length > 0 && onOpenChat && (
              <PillButton
                variant="outline"
                onClick={() => {
                  const chatId = preview.item.uses[0].chatId;
                  setPreview(null);
                  onOpenChat(chatId);
                }}
              >
                <IconMessageCircle size={16} />
                <span>{tr(lang, 'Открыть чат')}</span>
              </PillButton>
            )}
            {preview?.item.blobHash && (
              <PillButton variant="primary" onClick={() => void downloadFile(preview.item)}>
                <IconDownload size={16} />
                <span>{tr(lang, 'Скачать')}</span>
              </PillButton>
            )}
          </div>
        </div>
      </AndroidModal>

      <AndroidModal
        open={Boolean(usesItem)}
        title={tr(lang, 'Где использован')}
        onClose={() => setUsesItem(null)}
        width={420}
      >
        <div className="devx-android-group">
          {(usesItem?.uses ?? []).map((u, idx) => (
            <div key={`${u.chatId}-${u.messageId}`}>
              {idx > 0 && <div className="devx-android-divider" />}
              <button
                type="button"
                className="devx-android-row"
                onClick={() => {
                  setUsesItem(null);
                  onOpenChat?.(u.chatId);
                }}
              >
                <span className="devx-android-row-title">{u.chatTitle || tr(lang, 'Чат')}</span>
                <span className="devx-session-meta">
                  {formatShortDate(u.at, lang)}
                </span>
              </button>
            </div>
          ))}
        </div>
      </AndroidModal>

      <AndroidModal
        open={Boolean(deleteConfirmItems && deleteConfirmItems.length > 0)}
        title={
          deleteConfirmItems && deleteConfirmItems.length > 1
            ? tr(lang, 'Удалить выбранные файлы ({0})?', deleteConfirmItems.length)
            : deleteConfirmItems?.[0]?.name || tr(lang, 'Удалить файл?')
        }
        onClose={() => setDeleteConfirmItems(null)}
        width={420}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          {tr(lang, 'Файл будет убран только из библиотеки. Чаты, сообщения и вложения в переписках останутся на месте.')}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <PillButton variant="ghost" onClick={() => setDeleteConfirmItems(null)}>
            {tr(lang, 'Отмена')}
          </PillButton>
          <PillButton
            variant="danger"
            onClick={() => {
              const targets = deleteConfirmItems ?? [];
              setDeleteConfirmItems(null);
              if (targets.length === 1 && !selectMode) {
                void removeFile(targets[0]);
              } else if (targets.length > 0) {
                void deleteSelected(targets);
              }
            }}
          >
            <IconTrash size={16} />
            <span>{tr(lang, 'Удалить')}</span>
          </PillButton>
        </div>
      </AndroidModal>

      <SettingsToast
        message={toast?.msg ?? null}
        kind={toast?.kind ?? 'info'}
        onClear={() => setToast(null)}
      />
    </div>
  );
}
