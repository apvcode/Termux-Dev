import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconCode,
  IconCopy,
  IconCheck,
  IconDownload,
  IconExternalLink,
  IconEye,
  IconFileZip,
  IconLayoutGrid,
  IconNotes,
  IconSearch,
  IconTextWrap,
  IconX,
  IconZoomIn,
  IconZoomOut,
  IconZoomReset,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../api/coreClient';
import { tr, useAppLang } from '../i18n';
import { FileTypeIcon } from './FileTypeIcon';
import { MarkdownView } from './MarkdownView';

export type OfficePreviewPayload =
  | {
      format: 'slides';
      slides: Array<{
        index: number;
        title: string;
        blocks: Array<{ text: string; level: number; isBullet: boolean }>;
        notes?: string;
      }>;
    }
  | {
      format: 'document';
      blocks: Array<
        | { type: 'heading'; level: number; text: string }
        | { type: 'paragraph'; text: string }
        | { type: 'list-item'; text: string }
        | { type: 'table'; rows: string[][] }
      >;
    }
  | {
      format: 'sheets';
      sheets: Array<{ name: string; rows: string[][]; formulas?: Record<string, string> }>;
    };

export interface PreviewFileTarget {
  id?: string;
  name: string;
  mime?: string;
  size?: number;
  blobHash?: string | null;
  url?: string | null;
  spaceId?: string;
  initialPage?: number;
  summary?: string;
}

interface LoadedPreview {
  kind: 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'office' | 'archive' | 'binary';
  dataUrl?: string;
  text?: string;
  office?: OfficePreviewPayload;
  archiveEntries?: Array<{ name: string; size: number }>;
  mime: string;
  size: number;
}

interface FullscreenFileViewerProps {
  file: PreviewFileTarget | null;
  client: DesktopCoreClient;
  onClose: () => void;
  onToast?: (msg: string, kind?: 'info' | 'error') => void;
  extraActions?: React.ReactNode;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function fileExtensionLabel(name: string, mime?: string): string {
  const ext = extOf(name);
  if (ext) return ext.toUpperCase();
  if (mime) {
    const sub = mime.split('/').pop()?.split(';')[0]?.trim();
    if (sub) return sub.toUpperCase();
  }
  return 'FILE';
}

function parseDelimitedRows(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(cur);
      cur = '';
    } else if (ch === '\n') {
      row.push(cur);
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cur = '';
    } else if (ch !== '\r') {
      cur += ch;
    }
  }
  if (cur !== '' || row.length > 0) {
    row.push(cur);
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows.slice(0, 1000);
}

function colLetter(index: number): string {
  let n = index;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export function FullscreenFileViewer({
  file,
  client,
  onClose,
  onToast,
  extraActions,
}: FullscreenFileViewerProps) {
  const lang = useAppLang();
  const [closing, setClosing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<LoadedPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  // View mode for md/html/office
  const [viewMode, setViewMode] = useState<'rendered' | 'source'>('rendered');
  const [wrapLines, setWrapLines] = useState(true);
  const [copied, setCopied] = useState(false);

  // Slides / PDF navigation
  const [slideIdx, setSlideIdx] = useState(0);
  const [slideDir, setSlideDir] = useState<'next' | 'prev'>('next');
  const [showNotes, setShowNotes] = useState(false);

  const [pdfPage, setPdfPage] = useState(1);
  const [pdfTotal, setPdfTotal] = useState(0);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfDir, setPdfDir] = useState<'next' | 'prev'>('next');
  const [pdfScrubbing, setPdfScrubbing] = useState(false);
  const [pdfScrubPage, setPdfScrubPage] = useState<number | null>(null);
  const pdfTrackRef = useRef<HTMLDivElement | null>(null);

  // Sheets
  const [sheetIdx, setSheetIdx] = useState(0);
  const [sheetSearch, setSheetSearch] = useState('');
  const [selectedCell, setSelectedCell] = useState<{ row: number; col: number } | null>(null);
  const [sheetSort, setSheetSort] = useState<{ col: number; dir: 'asc' | 'desc' } | null>(null);
  const [showSlideGrid, setShowSlideGrid] = useState(false);

  // Zoom (images + PDF)
  const [zoom, setZoom] = useState(1);

  // In-file search
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatch, setActiveMatch] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const codeBodyRef = useRef<HTMLDivElement | null>(null);

  const ext = file ? extOf(file.name) : '';
  const isMarkdown = ext === 'md' || ext === 'markdown' || ext === 'mdx';
  const isHtml = ext === 'html' || ext === 'htm';
  const isCsv = ext === 'csv' || ext === 'tsv';
  const isAudio =
    Boolean(file?.mime?.startsWith('audio/')) ||
    ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus'].includes(ext);

  const handleRequestClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(() => {
      setClosing(false);
      onClose();
    }, 240);
  }, [closing, onClose]);

  const pdfReqRef = useRef(0);

  const loadPdfPage = useCallback(
    async (target: PreviewFileTarget, page: number, dir: 'next' | 'prev' = 'next') => {
      if (!target.blobHash && !target.id) return;
      const reqId = ++pdfReqRef.current;
      setPdfDir(dir);
      setPdfLoading(true);
      try {
        const res = await client.call<{ page: number; totalPages: number | null; dataUrl: string }>(
          'library.pdf.page',
          {
            id: target.id,
            blobHash: target.blobHash || undefined,
            page,
            scaleTo: 1600,
          },
          25_000,
        );
        if (reqId !== pdfReqRef.current) return;
        setPdfPage(res.page);
        if (typeof res.totalPages === 'number') setPdfTotal(res.totalPages);
        setPdfUrl(res.dataUrl);
      } catch {
        if (reqId !== pdfReqRef.current) return;
        setPdfUrl(null);
      } finally {
        if (reqId === pdfReqRef.current) setPdfLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    if (!file) {
      setData(null);
      setError(null);
      setClosing(false);
      return;
    }
    let cancelled = false;
    pdfReqRef.current++;
    setClosing(false);
    setLoading(true);
    setError(null);
    setData(null);
    setViewMode('rendered');
    setSlideIdx(0);
    setShowNotes(false);
    setSheetIdx(0);
    setZoom(1);
    setSearchQuery('');
    setActiveMatch(0);
    setPdfUrl(null);
    setPdfTotal(0);
    setPdfPage(file.initialPage && file.initialPage > 0 ? file.initialPage : 1);

    const run = async () => {
      const isPdf = ext === 'pdf' || file.mime === 'application/pdf';
      if (isPdf && (file.blobHash || file.id)) {
        setData({ kind: 'pdf', mime: file.mime || 'application/pdf', size: file.size || 0 });
        setLoading(false);
        await loadPdfPage(file, file.initialPage && file.initialPage > 0 ? file.initialPage : 1);
        return;
      }

      if (isAudio && file.blobHash) {
        try {
          const res = await client.call<{ dataUrl: string }>('blob.get', {
            hash: file.blobHash,
            mime: file.mime || 'audio/mpeg',
          });
          if (!cancelled) {
            setData({
              kind: 'audio',
              dataUrl: res.dataUrl,
              mime: file.mime || 'audio/mpeg',
              size: file.size || 0,
            });
          }
          return;
        } catch {}
      }

      try {
        if (file.blobHash || file.id) {
          const res = await client.call<LoadedPreview>('library.read', {
            id: file.id,
            blobHash: file.blobHash || undefined,
            mime: file.mime,
            name: file.name,
          });
          if (!cancelled) {
            setData(res);
            return;
          }
        }
        if (file.spaceId && file.id) {
          const res = await client.call<{ text: string }>('notebook.source.read', {
            notebookId: file.spaceId,
            sourceId: file.id,
          });
          if (!cancelled) {
            setData({
              kind: 'text',
              text: res.text || file.summary || '',
              mime: file.mime || 'text/plain',
              size: file.size || 0,
            });
            return;
          }
        }
        if (!cancelled) {
          setData({
            kind: 'text',
            text: file.url ? `URL: ${file.url}\n\n${file.summary || ''}`.trim() : file.summary || '',
            mime: file.mime || 'text/plain',
            size: file.size || 0,
          });
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || tr(lang, 'Не удалось открыть файл'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [client, ext, file, isAudio, lang, loadPdfPage]);

  const parsedCsvSheets = useMemo(() => {
    if (!isCsv || !data?.text) return null;
    const rows = parseDelimitedRows(data.text, ext === 'tsv' ? '\t' : ',');
    return [{ name: file?.name || 'Table', rows }];
  }, [data?.text, ext, file?.name, isCsv]);

  const slidesCount = data?.kind === 'office' && data.office?.format === 'slides' ? data.office.slides.length : 0;

  const goSlide = useCallback(
    (next: number) => {
      if (slidesCount <= 0) return;
      const clamped = Math.max(0, Math.min(slidesCount - 1, next));
      if (clamped === slideIdx) return;
      setSlideDir(clamped > slideIdx ? 'next' : 'prev');
      setSlideIdx(clamped);
    },
    [slideIdx, slidesCount],
  );

  // Keyboard shortcuts
  useEffect(() => {
    if (!file) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleRequestClose();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (searchInputRef.current) {
          e.preventDefault();
          searchInputRef.current.focus();
          searchInputRef.current.select();
        }
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (slidesCount > 0) {
        if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
          e.preventDefault();
          goSlide(slideIdx + 1);
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          goSlide(slideIdx - 1);
        }
      } else if (data?.kind === 'pdf') {
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          if (pdfPage < (pdfTotal || 1) && !pdfLoading) {
            void loadPdfPage(file, pdfPage + 1, 'next');
          }
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          if (pdfPage > 1 && !pdfLoading) {
            void loadPdfPage(file, pdfPage - 1, 'prev');
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [data?.kind, file, goSlide, handleRequestClose, loadPdfPage, pdfLoading, pdfPage, pdfTotal, slideIdx, slidesCount]);

  // Text lines & search matches
  const textLines = useMemo(() => {
    if (!data?.text) return [];
    return data.text.split('\n');
  }, [data?.text]);

  const matchingLineIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const out: number[] = [];
    for (let i = 0; i < textLines.length; i += 1) {
      if (textLines[i].toLowerCase().includes(q)) out.push(i);
    }
    return out;
  }, [searchQuery, textLines]);

  useEffect(() => {
    setActiveMatch(0);
  }, [searchQuery]);

  useEffect(() => {
    if (matchingLineIndices.length === 0) return;
    const lineIdx = matchingLineIndices[activeMatch % matchingLineIndices.length];
    const rowEl = codeBodyRef.current?.querySelector(`[data-line-idx="${lineIdx}"]`);
    if (rowEl) rowEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeMatch, matchingLineIndices]);

  const handleCopyText = useCallback(async () => {
    const txt = data?.text ?? '';
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {}
  }, [data?.text]);

  const handleDownload = useCallback(async () => {
    if (!file?.blobHash) return;
    try {
      const res = await client.call<{ dataUrl: string }>('blob.get', {
        hash: file.blobHash,
        mime: file.mime || 'application/octet-stream',
      });
      const a = document.createElement('a');
      a.href = res.dataUrl;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      onToast?.(tr(lang, 'Сохранено.'), 'info');
    } catch {
      onToast?.(tr(lang, 'Не удалось скачать файл'), 'error');
    }
  }, [client, file, lang, onToast]);

  if (!file) return null;

  const activeSheets =
    data?.kind === 'office' && data.office?.format === 'sheets'
      ? data.office.sheets
      : parsedCsvSheets;
  const currentSheet = activeSheets?.[sheetIdx] ?? activeSheets?.[0];
  const currentSlide =
    data?.kind === 'office' && data.office?.format === 'slides'
      ? data.office.slides[slideIdx]
      : null;

  const canSwitchSource =
    Boolean(data?.text) &&
    (isMarkdown || isHtml || isCsv || (data?.kind === 'office' && data.office?.format !== 'sheets'));

  const showSearch =
    Boolean(data?.text) &&
    (viewMode === 'source' || (data?.kind === 'text' && !isMarkdown && !isHtml && !isCsv));

  return createPortal(
    <div
      className={`devx-fv-backdrop${closing ? ' closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={file.name}
      onClick={handleRequestClose}
    >
      <div className="devx-fv-shell" onClick={(e) => e.stopPropagation()}>
        {/* Top Floating Glass Toolbar */}
        <header className="devx-fv-topbar">
          <div className="devx-fv-title-group">
            <span className="devx-fv-file-icon">
              <FileTypeIcon name={file.name} size={20} strokeWidth={1.8} />
            </span>
            <div className="devx-fv-title-meta">
              <div className="devx-fv-filename" title={file.name}>
                {file.name}
              </div>
              <div className="devx-fv-submeta">
                <span className="devx-fv-badge">{fileExtensionLabel(file.name, file.mime)}</span>
                {(data?.size ?? file.size ?? 0) > 0 && (
                  <span>{formatBytes(data?.size ?? file.size)}</span>
                )}
                {slidesCount > 0 && <span>· {slidesCount} {tr(lang, 'сл.')}</span>}
                {data?.kind === 'pdf' && pdfTotal > 0 && <span>· {pdfTotal} {tr(lang, 'стр.')}</span>}
                {textLines.length > 0 && data?.kind === 'text' && (
                  <span>· {textLines.length} {tr(lang, 'строк')}</span>
                )}
              </div>
            </div>
          </div>

          <div className="devx-fv-center-controls">
            {canSwitchSource && (
              <div className="devx-fv-segmented">
                <button
                  type="button"
                  className={`devx-fv-seg-btn${viewMode === 'rendered' ? ' active' : ''}`}
                  onClick={() => setViewMode('rendered')}
                >
                  <IconEye size={14} />
                  <span>{tr(lang, 'Предпросмотр')}</span>
                </button>
                <button
                  type="button"
                  className={`devx-fv-seg-btn${viewMode === 'source' ? ' active' : ''}`}
                  onClick={() => setViewMode('source')}
                >
                  <IconCode size={14} />
                  <span>{tr(lang, 'Исходник')}</span>
                </button>
              </div>
            )}

            {showSearch && (
              <div className="devx-fv-search-box">
                <IconSearch size={14} />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={tr(lang, 'Поиск в файле…')}
                />
                {searchQuery && (
                  <>
                    <span className="devx-fv-search-count">
                      {matchingLineIndices.length > 0
                        ? `${(activeMatch % matchingLineIndices.length) + 1}/${matchingLineIndices.length}`
                        : '0'}
                    </span>
                    <button
                      type="button"
                      className="devx-fv-mini-btn"
                      disabled={matchingLineIndices.length === 0}
                      onClick={() =>
                        setActiveMatch((m) =>
                          (m - 1 + matchingLineIndices.length) % Math.max(1, matchingLineIndices.length),
                        )
                      }
                    >
                      <IconChevronUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="devx-fv-mini-btn"
                      disabled={matchingLineIndices.length === 0}
                      onClick={() =>
                        setActiveMatch((m) => (m + 1) % Math.max(1, matchingLineIndices.length))
                      }
                    >
                      <IconChevronDown size={13} />
                    </button>
                  </>
                )}
              </div>
            )}

            {(data?.kind === 'image' || data?.kind === 'pdf') && (
              <div className="devx-fv-zoom-pill">
                <button
                  type="button"
                  className="devx-fv-mini-btn"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  title={tr(lang, 'Уменьшить')}
                >
                  <IconZoomOut size={15} />
                </button>
                <span className="devx-fv-zoom-val">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  className="devx-fv-mini-btn"
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  title={tr(lang, 'Увеличить')}
                >
                  <IconZoomIn size={15} />
                </button>
                {zoom !== 1 && (
                  <button
                    type="button"
                    className="devx-fv-mini-btn"
                    onClick={() => setZoom(1)}
                    title={tr(lang, 'Сбросить масштаб')}
                  >
                    <IconZoomReset size={14} />
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="devx-fv-actions">
            {extraActions}
            {file.url && (
              <button
                type="button"
                className="devx-fv-action-btn"
                onClick={() => window.open(file.url!, '_blank', 'noreferrer')}
                title={tr(lang, 'Открыть сайт')}
              >
                <IconExternalLink size={16} />
              </button>
            )}
            {showSearch && (
              <button
                type="button"
                className={`devx-fv-action-btn${wrapLines ? ' active' : ''}`}
                onClick={() => setWrapLines((w) => !w)}
                title={tr(lang, 'Перенос строк')}
              >
                <IconTextWrap size={16} />
              </button>
            )}
            {data?.text && (
              <button
                type="button"
                className="devx-fv-action-btn"
                onClick={() => void handleCopyText()}
                title={tr(lang, 'Копировать')}
              >
                {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
              </button>
            )}
            {file.blobHash && (
              <button
                type="button"
                className="devx-fv-action-btn"
                onClick={() => void handleDownload()}
                title={tr(lang, 'Скачать')}
              >
                <IconDownload size={16} />
              </button>
            )}
            <button
              type="button"
              className="devx-fv-close-btn"
              onClick={handleRequestClose}
              title={tr(lang, 'Закрыть')}
              aria-label={tr(lang, 'Закрыть')}
            >
              <IconX size={18} />
            </button>
          </div>
        </header>

        {/* Main Stage */}
        <div className="devx-fv-stage">
          {loading ? (
            <div className="devx-fv-loading">
              <div className="devx-fv-spinner" />
              <span>{tr(lang, 'Загрузка предпросмотра…')}</span>
            </div>
          ) : error ? (
            <div className="devx-fv-empty-card">{error}</div>
          ) : data?.kind === 'office' && data.office?.format === 'slides' && viewMode === 'rendered' && currentSlide ? (
            <div className="devx-fv-slides-wrap">
              {showSlideGrid ? (
                <div className="devx-fv-slide-grid">
                  {data.office.slides.map((sl, i) => (
                    <button
                      key={sl.index}
                      type="button"
                      className={`devx-fv-slide-grid-card${i === slideIdx ? ' active' : ''}`}
                      onClick={() => {
                        goSlide(i);
                        setShowSlideGrid(false);
                      }}
                    >
                      <div className="devx-fv-slide-grid-num">{i + 1} / {slidesCount}</div>
                      <div className="devx-fv-slide-grid-title">{sl.title}</div>
                      <div className="devx-fv-slide-grid-preview">
                        {sl.blocks.slice(0, 3).map((b, bi) => (
                          <div key={bi} className="devx-fv-slide-grid-line">
                            {b.isBullet ? '• ' : ''}{b.text}
                          </div>
                        ))}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="devx-fv-slide-viewport">
                  <button
                    type="button"
                    className="devx-fv-nav-arrow left"
                    disabled={slideIdx <= 0}
                    onClick={() => goSlide(slideIdx - 1)}
                    aria-label={tr(lang, 'Назад')}
                  >
                    <IconChevronLeft size={22} />
                  </button>

                  <div key={currentSlide.index} className={`devx-fv-slide-card dir-${slideDir}`}>
                    <div className="devx-fv-slide-glow" aria-hidden="true" />
                    <div className="devx-fv-slide-top-meta">
                      <span>{file.name}</span>
                      <span>
                        {slideIdx + 1} / {slidesCount}
                      </span>
                    </div>
                    <h2 className="devx-fv-slide-title">{currentSlide.title}</h2>
                    <div className="devx-fv-slide-body">
                      {currentSlide.blocks.length === 0 ? (
                        <div className="devx-fv-slide-empty">{tr(lang, 'Слайд без текста')}</div>
                      ) : (
                        currentSlide.blocks.map((blk, i) => (
                          <div
                            key={i}
                            className={`devx-fv-slide-line lvl-${Math.min(3, blk.level)}${blk.isBullet ? ' bullet' : ''}`}
                            style={{ animationDelay: `${Math.min(i * 35, 240)}ms` }}
                          >
                            {blk.isBullet && <span className="devx-fv-slide-dot" />}
                            <span>{blk.text}</span>
                          </div>
                        ))
                      )}
                    </div>
                    {currentSlide.notes && (
                      <div className="devx-fv-slide-notes-bar">
                        <button
                          type="button"
                          className="devx-fv-notes-toggle"
                          onClick={() => setShowNotes((v) => !v)}
                        >
                          <IconNotes size={14} />
                          <span>{tr(lang, 'Заметки докладчика')}</span>
                        </button>
                        {showNotes && <div className="devx-fv-slide-notes-text">{currentSlide.notes}</div>}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    className="devx-fv-nav-arrow right"
                    disabled={slideIdx >= slidesCount - 1}
                    onClick={() => goSlide(slideIdx + 1)}
                    aria-label={tr(lang, 'Далее')}
                  >
                    <IconChevronRight size={22} />
                  </button>
                </div>
              )}

              {slidesCount > 1 && (
                <div className="devx-fv-slide-dock">
                  <button
                    type="button"
                    className={`devx-fv-slide-thumb${showSlideGrid ? ' active' : ''}`}
                    onClick={() => setShowSlideGrid((v) => !v)}
                    title={tr(lang, 'Сетка слайдов')}
                  >
                    <IconLayoutGrid size={14} />
                  </button>
                  {data.office.slides.map((sl, i) => (
                    <button
                      key={sl.index}
                      type="button"
                      className={`devx-fv-slide-thumb${i === slideIdx && !showSlideGrid ? ' active' : ''}`}
                      onClick={() => {
                        goSlide(i);
                        setShowSlideGrid(false);
                      }}
                      title={sl.title}
                    >
                      <span className="devx-fv-slide-thumb-num">{i + 1}</span>
                      <span className="devx-fv-slide-thumb-title">{sl.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : data?.kind === 'office' && data.office?.format === 'document' && viewMode === 'rendered' ? (
            <div className="devx-fv-scroll-area">
              <article className="devx-fv-doc-paper">
                {data.office.blocks.length === 0 ? (
                  <p className="devx-fv-doc-p">{tr(lang, '(Пустой документ)')}</p>
                ) : (
                  data.office.blocks.map((blk, idx) => {
                    if (blk.type === 'heading') {
                      const Tag = (`h${Math.min(4, Math.max(1, blk.level))}` as 'h1' | 'h2' | 'h3' | 'h4');
                      return (
                        <Tag key={idx} className={`devx-fv-doc-h devx-fv-doc-h${blk.level}`}>
                          {blk.text}
                        </Tag>
                      );
                    }
                    if (blk.type === 'list-item') {
                      return (
                        <div key={idx} className="devx-fv-doc-li">
                          <span className="devx-fv-doc-bullet" />
                          <span>{blk.text}</span>
                        </div>
                      );
                    }
                    if (blk.type === 'table') {
                      return (
                        <div key={idx} className="devx-fv-doc-table-wrap">
                          <table className="devx-fv-doc-table">
                            <tbody>
                              {blk.rows.map((row, rIdx) => (
                                <tr key={rIdx}>
                                  {row.map((cell, cIdx) =>
                                    rIdx === 0 ? <th key={cIdx}>{cell}</th> : <td key={cIdx}>{cell}</td>,
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    }
                    return (
                      <p key={idx} className="devx-fv-doc-p">
                        {blk.text}
                      </p>
                    );
                  })
                )}
              </article>
            </div>
          ) : activeSheets && viewMode === 'rendered' && currentSheet ? (
            (() => {
              const colCount = Math.max(1, ...currentSheet.rows.map((r) => r.length));
              const q = sheetSearch.trim().toLowerCase();
              const indexedRows = currentSheet.rows.map((row, ri) => ({ row, ri }));
              const filteredRows = q
                ? indexedRows.filter(({ row, ri }) => ri === 0 || row.some((c) => c.toLowerCase().includes(q)))
                : indexedRows;
              const sortedRows = sheetSort
                ? [
                    ...(filteredRows.length > 0 ? [filteredRows[0]] : []),
                    ...filteredRows.slice(1).sort((a, b) => {
                      const av = a.row[sheetSort.col] ?? '';
                      const bv = b.row[sheetSort.col] ?? '';
                      const an = Number(av);
                      const bn = Number(bv);
                      const cmp =
                        av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)
                          ? an - bn
                          : av.localeCompare(bv);
                      return sheetSort.dir === 'asc' ? cmp : -cmp;
                    }),
                  ]
                : filteredRows;
              const selVal = selectedCell ? currentSheet.rows[selectedCell.row]?.[selectedCell.col] ?? '' : '';
              const selFormula = selectedCell
                ? (currentSheet as any).formulas?.[`${selectedCell.row},${selectedCell.col}`]
                : undefined;
              const exportSheetCsv = () => {
                const csv = currentSheet.rows
                  .map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
                  .join('\n');
                const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${currentSheet.name || 'sheet'}.csv`;
                a.click();
                URL.revokeObjectURL(url);
              };

              return (
                <div className="devx-fv-sheet-wrap">
                  <div className="devx-fv-sheet-toolbar">
                    {activeSheets.length > 1 && (
                      <div className="devx-fv-sheet-tabs">
                        {activeSheets.map((sh, i) => (
                          <button
                            key={sh.name + i}
                            type="button"
                            className={`devx-fv-sheet-tab${i === sheetIdx ? ' active' : ''}`}
                            onClick={() => {
                              setSheetIdx(i);
                              setSelectedCell(null);
                              setSheetSort(null);
                            }}
                          >
                            {sh.name}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="devx-fv-sheet-controls">
                      <div className="devx-fv-sheet-search">
                        <IconSearch size={14} />
                        <input
                          type="text"
                          value={sheetSearch}
                          onChange={(e) => setSheetSearch(e.target.value)}
                          placeholder={tr(lang, 'Поиск в таблице')}
                        />
                      </div>
                      <button
                        type="button"
                        className="devx-fv-sheet-tab"
                        onClick={exportSheetCsv}
                        title="CSV"
                      >
                        CSV
                      </button>
                    </div>
                  </div>
                  {selectedCell && (
                    <div className="devx-fv-sheet-formula-bar">
                      <span className="devx-fv-sheet-ref">
                        {colLetter(selectedCell.col)}{selectedCell.row + 1}
                      </span>
                      {selFormula && <span className="devx-fv-sheet-fx">fx {selFormula}</span>}
                      <span className="devx-fv-sheet-fval">{selVal || '—'}</span>
                    </div>
                  )}
                  <div className="devx-fv-sheet-scroll">
                    <table className="devx-fv-sheet-table" key={sheetIdx}>
                      <thead>
                        <tr>
                          <th className="devx-fv-sheet-corner">#</th>
                          {Array.from({ length: colCount }, (_, ci) => {
                            const isSorted = sheetSort?.col === ci;
                            return (
                              <th
                                key={ci}
                                className={`devx-fv-sheet-colhead${isSorted ? ' sorted' : ''}`}
                                onClick={() =>
                                  setSheetSort((prev) =>
                                    prev?.col === ci
                                      ? prev.dir === 'asc'
                                        ? { col: ci, dir: 'desc' }
                                        : null
                                      : { col: ci, dir: 'asc' },
                                  )
                                }
                                title={tr(lang, 'Сортировать')}
                              >
                                {colLetter(ci)}
                                {isSorted ? (sheetSort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {sortedRows.map(({ row, ri }) => (
                          <tr key={ri}>
                            <td className="devx-fv-sheet-rownum">{ri + 1}</td>
                            {Array.from({ length: colCount }, (_, ci) => {
                              const cell = row[ci] ?? '';
                              const isSel = selectedCell?.row === ri && selectedCell?.col === ci;
                              const hasF = Boolean((currentSheet as any).formulas?.[`${ri},${ci}`]);
                              return (
                                <td
                                  key={ci}
                                  className={`${isSel ? 'selected' : ''}${hasF ? ' has-formula' : ''}`}
                                  onClick={() => setSelectedCell({ row: ri, col: ci })}
                                  title={hasF ? `${(currentSheet as any).formulas[`${ri},${ci}`]} → ${cell}` : cell}
                                >
                                  {cell}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()
          ) : isMarkdown && viewMode === 'rendered' && data?.text !== undefined ? (
            <div className="devx-fv-scroll-area">
              <article className="devx-fv-doc-paper devx-fv-md-paper" key="md-rendered">
                <MarkdownView text={data.text} />
              </article>
            </div>
          ) : isHtml && viewMode === 'rendered' && data?.text !== undefined ? (
            <div className="devx-fv-html-wrap" key="html-rendered">
              <iframe
                title={file.name}
                sandbox=""
                srcDoc={data.text}
                className="devx-fv-html-frame"
              />
            </div>
          ) : data?.kind === 'pdf' ? (
            <div className="devx-fv-pdf-wrap">
              <div className="devx-fv-pdf-stage">
                {pdfTotal > 1 && (
                  <button
                    type="button"
                    className="devx-fv-nav-arrow left"
                    disabled={pdfPage <= 1 || pdfLoading}
                    onClick={() => void loadPdfPage(file, pdfPage - 1, 'prev')}
                  >
                    <IconChevronLeft size={22} />
                  </button>
                )}
                <div className="devx-fv-pdf-scroll">
                  {pdfUrl ? (
                    <img
                      key={pdfPage}
                      src={pdfUrl}
                      alt={`${file.name} — ${pdfPage}`}
                      className={`devx-fv-pdf-img dir-${pdfDir}${pdfLoading ? ' loading' : ''}`}
                      style={{ transform: `scale(${zoom})` }}
                    />
                  ) : (
                    <div className="devx-fv-empty-card">
                      {pdfLoading ? tr(lang, 'Загрузка…') : tr(lang, 'Не удалось отрендерить страницу PDF')}
                    </div>
                  )}
                </div>
                {pdfTotal > 1 && (
                  <button
                    type="button"
                    className="devx-fv-nav-arrow right"
                    disabled={pdfPage >= pdfTotal || pdfLoading}
                    onClick={() => void loadPdfPage(file, pdfPage + 1, 'next')}
                  >
                    <IconChevronRight size={22} />
                  </button>
                )}
                {pdfTotal > 1 && (() => {
                  const shownPage = pdfScrubbing && pdfScrubPage !== null ? pdfScrubPage : pdfPage;
                  const frac = pdfTotal > 1 ? (shownPage - 1) / (pdfTotal - 1) : 0;
                  const pct = Math.max(0, Math.min(1, frac));
                  const pageFromClientY = (clientY: number) => {
                    const rect = pdfTrackRef.current?.getBoundingClientRect();
                    if (!rect || rect.height <= 0) return pdfPage;
                    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
                    return Math.round(ratio * (pdfTotal - 1)) + 1;
                  };
                  return (
                    <div
                      className={`devx-fv-pdf-scrubber${pdfScrubbing ? ' dragging' : ''}`}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        const next = pageFromClientY(e.clientY);
                        setPdfScrubbing(true);
                        setPdfScrubPage(next);
                      }}
                      onPointerMove={(e) => {
                        if (!pdfScrubbing) return;
                        setPdfScrubPage(pageFromClientY(e.clientY));
                      }}
                      onPointerUp={(e) => {
                        if (!pdfScrubbing) return;
                        const next = pageFromClientY(e.clientY);
                        setPdfScrubbing(false);
                        setPdfScrubPage(null);
                        if (next !== pdfPage) {
                          void loadPdfPage(file, next, next > pdfPage ? 'next' : 'prev');
                        }
                      }}
                      onPointerCancel={() => {
                        setPdfScrubbing(false);
                        setPdfScrubPage(null);
                      }}
                    >
                      <div ref={pdfTrackRef} className="devx-fv-pdf-scrubber-track">
                        <div
                          className="devx-fv-pdf-scrubber-bubble"
                          style={{ top: `calc(${pct} * (100% - 46px) + 23px)` }}
                        >
                          {shownPage} / {pdfTotal}
                        </div>
                        <div
                          className="devx-fv-pdf-scrubber-thumb"
                          style={{ top: `calc(${pct} * (100% - 46px))` }}
                        >
                          <span />
                          <span />
                          <span />
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
              {pdfTotal > 0 && (
                <div className="devx-fv-pdf-dock">
                  <span>
                    {tr(lang, 'Стр. {0}', pdfPage)} / {pdfTotal}
                  </span>
                </div>
              )}
            </div>
          ) : data?.kind === 'image' && data.dataUrl ? (
            <div
              className="devx-fv-media-stage"
              onWheel={(e) => {
                if (e.deltaY < 0) setZoom((z) => Math.min(3, Number((z + 0.15).toFixed(2))));
                else if (e.deltaY > 0) setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))));
              }}
            >
              <img
                src={data.dataUrl}
                alt={file.name}
                className="devx-fv-media-img"
                style={{ transform: `scale(${zoom})` }}
              />
            </div>
          ) : data?.kind === 'video' && data.dataUrl ? (
            <div className="devx-fv-media-stage">
              <video src={data.dataUrl} controls autoPlay={false} className="devx-fv-media-video" />
            </div>
          ) : data?.kind === 'audio' && data.dataUrl ? (
            <div className="devx-fv-media-stage">
              <div className="devx-fv-audio-card">
                <FileTypeIcon name={file.name} size={42} strokeWidth={1.6} />
                <div className="devx-fv-audio-name">{file.name}</div>
                <audio src={data.dataUrl} controls style={{ width: '100%' }} />
              </div>
            </div>
          ) : data?.kind === 'archive' && data.archiveEntries ? (
            <div className="devx-fv-scroll-area">
              <div className="devx-fv-archive-card">
                <div className="devx-fv-archive-head">
                  <IconFileZip size={18} />
                  <span>{tr(lang, 'Файлов в архиве: {0}', data.archiveEntries.length)}</span>
                </div>
                <div className="devx-fv-archive-list">
                  {data.archiveEntries.map((entry, idx) => (
                    <div key={entry.name + idx} className="devx-fv-archive-row">
                      <FileTypeIcon name={entry.name} size={16} strokeWidth={1.7} />
                      <span className="devx-fv-archive-name">{entry.name}</span>
                      <span className="devx-fv-archive-size">{formatBytes(entry.size)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : data?.text !== undefined ? (
            <div className="devx-fv-code-wrap" ref={codeBodyRef}>
              <div className={`devx-fv-code-lines${wrapLines ? ' wrap' : ''}`}>
                {textLines.map((line, i) => {
                  const q = searchQuery.trim().toLowerCase();
                  const isMatch = Boolean(q && line.toLowerCase().includes(q));
                  const isActive =
                    isMatch &&
                    matchingLineIndices.length > 0 &&
                    matchingLineIndices[activeMatch % matchingLineIndices.length] === i;
                  return (
                    <div
                      key={i}
                      data-line-idx={i}
                      className={`devx-fv-code-row${isMatch ? ' match' : ''}${isActive ? ' active-match' : ''}`}
                    >
                      <span className="devx-fv-code-ln">{i + 1}</span>
                      <span className="devx-fv-code-txt">{line || ' '}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="devx-fv-empty-card">
              <p>
                {tr(
                  lang,
                  'Предпросмотр недоступен ({0}). Нажмите «Скачать», чтобы сохранить файл.',
                  formatBytes(data?.size ?? file.size),
                )}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
