import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { saveBytesWithDialog } from '../../api/saveFile';
import { useFileDrop } from '../../hooks/useFileDropAndPaste';
import {
  IconCheck,
  IconDownload,
  IconChevronLeft,
  IconChevronRight,
  IconClipboardList,
  IconExternalLink,
  IconFile,
  IconFileImport,
  IconFileText,
  IconLink,
  IconMessagePlus,
  IconPhoto,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconTrash,
  IconUpload,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { FullscreenFileViewer } from '../../components/FullscreenFileViewer';
import { MarkdownView } from '../../components/MarkdownView';
import { hexToTint } from '../../components/SpaceLook';
import { tr, useAppLang } from '../../i18n';
import { useAgentStore } from '../../stores/agentStore';
import type {
  ConceptLink,
  ConceptNode,
  FlashcardRecord,
  NotebookKind,
  SourceRecord,
  SpaceMemoryNote,
  SrsRating,
} from '../../stores/notebookStore';
import { ConceptMapCanvas } from '../notebooks/ConceptMapCanvas';
import { AndroidModal, AndroidSwitch, DevxField, PillButton } from '../settings/SettingsPrimitives';
import { uploadBlobChunked } from '../chat/attachments';
import { formatBytes, UnifiedSpace, uploadFilesToSpaceSources } from './spaceHelpers';

/* ───────────────── Source Thumb Helper ───────────────── */

export function SpaceSourceThumb({
  src,
  thumbUrl,
  size = 42,
}: {
  src: SourceRecord;
  thumbUrl?: string;
  size?: number;
}) {
  const isImage = src.kind === 'image' || src.mime?.startsWith('image/');
  const isVideo = src.kind === 'video' || src.mime?.startsWith('video/');
  const isPdf = src.kind === 'pdf' || src.mime === 'application/pdf' || src.title.toLowerCase().endsWith('.pdf');
  const isWeb = src.kind === 'web' || Boolean(src.url);

  return (
    <div
      className="devx-sp-src-thumb"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.32) }}
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={src.title}
          className="devx-sp-src-thumb-img"
        />
      ) : isWeb ? (
        <IconLink size={Math.round(size * 0.48)} stroke={1.8} />
      ) : (
        <FileTypeIcon
          name={
            isPdf && !src.title.toLowerCase().endsWith('.pdf')
              ? `${src.title}.pdf`
              : isImage && !src.title.includes('.')
                ? `${src.title}.png`
                : isVideo && !src.title.includes('.')
                  ? `${src.title}.mp4`
                  : src.title
          }
          size={Math.round(size * 0.52)}
        />
      )}
    </div>
  );
}

/* ───────────────── Sources Manager Modal ───────────────── */

interface SourcesManagerModalProps {
  open: boolean;
  onClose: () => void;
  client: DesktopCoreClient;
  space: UnifiedSpace;
  thumbs: Record<string, string>;
  onOpenSource: (src: SourceRecord) => void;
  onChanged: () => Promise<void>;
  onToast: (msg: string, kind?: 'info' | 'error') => void;
}

export function SourcesManagerModal({
  open,
  onClose,
  client,
  space,
  thumbs,
  onOpenSource,
  onChanged,
  onToast,
}: SourcesManagerModalProps) {
  const lang = useAppLang();
  const [search, setSearch] = useState('');
  const [addMode, setAddMode] = useState<'none' | 'text' | 'web'>('none');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = [...space.sources].reverse();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        (s.summary || '').toLowerCase().includes(q) ||
        (s.url || '').toLowerCase().includes(q),
    );
  }, [search, space.sources]);

  const handleUpload = async (files: FileList | File[]) => {
    if (!files.length) return;
    setBusy(true);
    try {
      const count = await uploadFilesToSpaceSources(client, space.id, files);
      await onChanged();
      onToast(tr(lang, 'Добавлено файлов: {0}', count));
    } catch (e: any) {
      onToast(e?.message || tr(lang, 'Не удалось загрузить файл'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      await client.call('notebook.source.add', {
        notebookId: space.id,
        kind: 'text',
        title: title.trim() || text.trim().split('\n')[0]?.slice(0, 48) || tr(lang, 'Заметка'),
        text: text.trim(),
        summarize: true,
      });
      setTitle('');
      setText('');
      setAddMode('none');
      await onChanged();
      onToast(tr(lang, 'Заметка добавлена'));
    } catch (e: any) {
      onToast(e?.message || tr(lang, 'Не удалось добавить заметку'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddWeb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    try {
      const urls = url
        .split(/\s+/)
        .map((u) => u.trim())
        .filter(Boolean);
      for (const u of urls) {
        await client.call(
          'notebook.source.add',
          {
            notebookId: space.id,
            kind: 'web',
            url: u,
            title: urls.length === 1 && title.trim() ? title.trim() : undefined,
            summarize: true,
          },
          35_000,
        );
      }
      setUrl('');
      setTitle('');
      setAddMode('none');
      await onChanged();
      onToast(tr(lang, 'Ссылки добавлены'));
    } catch (e: any) {
      onToast(e?.message || tr(lang, 'Не удалось загрузить страницу'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const { dropProps: sourcesDropProps } = useFileDrop((files) => {
    void handleUpload(files);
  }, open);

  return (
    <AndroidModal
      open={open}
      onClose={onClose}
      title={tr(lang, 'Источники')}
      width={780}
    >
      <div
        className="devx-sp-modal-col"
        {...sourcesDropProps}
      >
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void handleUpload(e.target.files);
            e.target.value = '';
          }}
        />

        <div className="devx-sp-sources-bar">
          <PillButton variant="primary" disabled={busy} onClick={() => fileRef.current?.click()}>
            <IconUpload size={14} />
            <span>{busy ? tr(lang, 'Загрузка…') : tr(lang, 'Файл или фото (до 2 ГБ)')}</span>
          </PillButton>
          <PillButton
            variant={addMode === 'text' ? 'primary' : 'outline'}
            onClick={() => setAddMode(addMode === 'text' ? 'none' : 'text')}
          >
            <IconPlus size={14} />
            <span>{tr(lang, 'Текстовая заметка')}</span>
          </PillButton>
          <PillButton
            variant={addMode === 'web' ? 'primary' : 'outline'}
            onClick={() => setAddMode(addMode === 'web' ? 'none' : 'web')}
          >
            <IconLink size={14} />
            <span>{tr(lang, 'Веб-страница')}</span>
          </PillButton>
        </div>

        {addMode === 'text' && (
          <form className="devx-nb-box-form" onSubmit={(e) => void handleAddText(e)}>
            <DevxField label={tr(lang, 'Заголовок')} value={title} onChange={setTitle} placeholder={tr(lang, 'Название темы…')} />
            <DevxField
              label={tr(lang, 'Текст')}
              value={text}
              onChange={setText}
              multiline
              rows={5}
              placeholder={tr(lang, 'Вставьте конспект, выдержку или заметки…')}
            />
            <div className="devx-nb-form-foot">
              <PillButton variant="ghost" onClick={() => setAddMode('none')}>
                {tr(lang, 'Отмена')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy || !text.trim()}>
                {tr(lang, 'Сохранить')}
              </PillButton>
            </div>
          </form>
        )}

        {addMode === 'web' && (
          <form className="devx-nb-box-form" onSubmit={(e) => void handleAddWeb(e)}>
            <DevxField
              label="URL"
              value={url}
              onChange={setUrl}
              multiline
              rows={2}
              placeholder="https://example.com"
            />
            <DevxField label={tr(lang, 'Название (опц.)')} value={title} onChange={setTitle} placeholder={tr(lang, 'Необязательно')} />
            <div className="devx-nb-form-foot">
              <PillButton variant="ghost" onClick={() => setAddMode('none')}>
                {tr(lang, 'Отмена')}
              </PillButton>
              <PillButton type="submit" variant="primary" disabled={busy || !url.trim()}>
                {busy ? tr(lang, 'Загрузка…') : tr(lang, 'Добавить ссылку')}
              </PillButton>
            </div>
          </form>
        )}

        {space.sources.length >= 3 && (
          <div className="devx-sp-pill-search">
            <IconSearch size={16} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr(lang, 'Поиск по источникам…')}
            />
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="devx-projects-empty">
            {space.sources.length === 0
              ? tr(lang, 'Добавьте файлы, фото или сайты — они сразу появятся в контексте ИИ.')
              : tr(lang, 'Ничего не найдено')}
          </div>
        ) : (
          <div className="devx-sp-sources-mgr-list">
            {filtered.map((src) => (
              <div key={src.id} className={`devx-sp-mgr-row ${src.enabled ? '' : 'disabled'}`}>
                <button
                  type="button"
                  className="devx-sp-mgr-main"
                  onClick={() => onOpenSource(src)}
                >
                  <SpaceSourceThumb src={src} thumbUrl={thumbs[src.id]} size={44} />
                  <div className="devx-sp-mgr-info">
                    <div className="devx-sp-mgr-title">{src.title}</div>
                    <div className="devx-sp-mgr-sub">
                      {!src.enabled
                        ? tr(lang, 'Выключен (не подаётся ИИ)')
                        : src.summary
                          ? src.summary
                          : `${src.kind} • ${formatBytes(src.size)}`}
                    </div>
                  </div>
                </button>
                <div className="devx-sp-mgr-actions">
                  {src.url && (
                    <button
                      type="button"
                      className="devx-icon-btn"
                      title={tr(lang, 'Обновить страницу')}
                      onClick={async () => {
                        try {
                          await client.call('notebook.source.refresh', { spaceId: space.id, sourceId: src.id }, 35_000);
                          await onChanged();
                          onToast(tr(lang, 'Страница обновлена'));
                        } catch (err: any) {
                          onToast(err?.message || tr(lang, 'Не удалось обновить страницу'), 'error');
                        }
                      }}
                    >
                      <IconRefresh size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="devx-icon-btn"
                    title={tr(lang, 'Описать заново с ИИ')}
                    onClick={async () => {
                      try {
                        await client.call('notebook.source.summarize', { spaceId: space.id, sourceId: src.id }, 35_000);
                        await onChanged();
                        onToast(tr(lang, 'Описание обновлено'));
                      } catch {}
                    }}
                  >
                    <IconFileText size={14} />
                  </button>
                  <AndroidSwitch
                    checked={src.enabled}
                    onChange={async () => {
                      await client.call('notebook.source.toggle', {
                        notebookId: space.id,
                        sourceId: src.id,
                        enabled: !src.enabled,
                      });
                      await onChanged();
                    }}
                  />
                  <button
                    type="button"
                    className="devx-icon-btn danger"
                    title={tr(lang, 'Удалить источник')}
                    onClick={async () => {
                      await client.call('notebook.source.delete', { notebookId: space.id, sourceId: src.id });
                      await onChanged();
                    }}
                  >
                    <IconTrash size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </AndroidModal>
  );
}

/* ───────────────── Rich Source Viewer Modal ───────────────── */

interface SourceViewerModalProps {
  source: SourceRecord | null;
  spaceId: string;
  initialPage?: number;
  client: DesktopCoreClient;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onToast: (msg: string, kind?: 'info' | 'error') => void;
  onAskAi?: (prompt: string) => void;
}

export function SourceViewerModal({
  source,
  spaceId,
  initialPage = 1,
  client,
  onClose,
  onChanged,
  onToast,
  onAskAi,
}: SourceViewerModalProps) {
  const lang = useAppLang();
  const [loading, setLoading] = useState(false);
  const [textContent, setTextContent] = useState<string>('');
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfTotal, setPdfTotal] = useState(0);
  const [pdfImgUrl, setPdfImgUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [summarizing, setSummarizing] = useState(false);

  const isImage = Boolean(source && (source.kind === 'image' || source.mime?.startsWith('image/')));
  const isVideo = Boolean(source && (source.kind === 'video' || source.mime?.startsWith('video/')));
  const isPdf = Boolean(
    source && (source.kind === 'pdf' || source.mime === 'application/pdf' || source.title.toLowerCase().endsWith('.pdf')),
  );

  const loadPdfPage = useCallback(
    async (src: SourceRecord, targetPage: number) => {
      if (!src.blobHash) return;
      setPdfLoading(true);
      try {
        const res = await client.call<{ page: number; totalPages: number | null; dataUrl: string }>(
          'library.pdf.page',
          { blobHash: src.blobHash, page: targetPage, scaleTo: 1200 },
          25_000,
        );
        setPdfPage(res.page);
        if (typeof res.totalPages === 'number') setPdfTotal(res.totalPages);
        setPdfImgUrl(res.dataUrl);
      } catch {
        setPdfImgUrl(null);
      } finally {
        setPdfLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    if (!source) return;
    let cancelled = false;
    setTextContent('');
    setDataUrl(null);
    setPdfImgUrl(null);
    setPdfPage(1);
    setPdfTotal(0);

    const run = async () => {
      setLoading(true);
      try {
        if (isPdf && source.blobHash) {
          await loadPdfPage(source, initialPage > 0 ? initialPage : 1);
        } else if ((isImage || isVideo) && source.blobHash) {
          const res = await client.call<{ dataUrl: string }>('blob.get', {
            hash: source.blobHash,
            mime: source.mime || (isImage ? 'image/png' : 'video/mp4'),
          });
          if (!cancelled) setDataUrl(res.dataUrl);
        } else {
          let loadedText = '';
          if (spaceId) {
            try {
              const res = await client.call<{ text: string }>('notebook.source.read', {
                notebookId: spaceId,
                sourceId: source.id,
              });
              loadedText = res.text || '';
            } catch {}
          }
          if (!loadedText && source.blobHash) {
            const res = await client.call<{ dataUrl: string }>('blob.get', {
              hash: source.blobHash,
              mime: source.mime || 'text/plain',
            });
            const comma = res.dataUrl?.indexOf(',') ?? -1;
            if (comma >= 0) {
              const bin = atob(res.dataUrl.slice(comma + 1));
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
              loadedText = new TextDecoder('utf-8').decode(bytes);
            }
          }
          if (!cancelled) setTextContent(loadedText);
        }
      } catch {
        if (!cancelled) setTextContent(source.summary || '');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [client, initialPage, isImage, isPdf, isVideo, loadPdfPage, source, spaceId]);

  return (
    <FullscreenFileViewer
      file={
        source
          ? {
              id: source.id,
              name: source.title,
              mime: source.mime,
              size: source.size,
              blobHash: source.blobHash,
              url: source.url,
              spaceId,
              initialPage,
              summary: source.summary,
            }
          : null
      }
      client={client}
      onClose={onClose}
      onAskAi={onAskAi}
      onToast={onToast}
      extraActions={
        source && spaceId ? (
          <PillButton
            variant="outline"
            disabled={summarizing}
            onClick={async () => {
              setSummarizing(true);
              try {
                await client.call('notebook.source.summarize', { spaceId, sourceId: source.id }, 35_000);
                await onChanged();
                onToast(tr(lang, 'Описание обновлено'));
              } catch (e: any) {
                onToast(e?.message || tr(lang, 'Не удалось описать источник'), 'error');
              } finally {
                setSummarizing(false);
              }
            }}
          >
            <IconFileText size={14} />
            <span>{summarizing ? tr(lang, 'Анализ…') : tr(lang, 'Описать заново')}</span>
          </PillButton>
        ) : undefined
      }
    />
  );
}

/* ───────────────── Flashcards & SM-2 Review Modal ───────────────── */

interface FlashcardsModalProps {
  open: boolean;
  onClose: () => void;
  client: DesktopCoreClient;
  space: UnifiedSpace;
  tint: string;
  onChanged: () => Promise<void>;
  onToast: (msg: string, kind?: 'info' | 'error') => void;
  onOpenImport: () => void;
}

export function FlashcardsModal({
  open,
  onClose,
  client,
  space,
  tint,
  onChanged,
  onToast,
  onOpenImport,
}: FlashcardsModalProps) {
  const lang = useAppLang();
  const [reviewMode, setReviewMode] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [editingCard, setEditingCard] = useState<FlashcardRecord | null>(null);
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [topic, setTopic] = useState('');
  const [blobHash, setBlobHash] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageCache, setImageCache] = useState<Record<string, string>>({});
  const loadingHashesRef = useRef<Set<string>>(new Set());
  const imageInputRef = useRef<HTMLInputElement>(null);

  const loadCardImage = useCallback(
    (hash: string, mime?: string | null) => {
      if (!hash || loadingHashesRef.current.has(hash)) return;
      if (imageCache[hash]) return;
      loadingHashesRef.current.add(hash);
      void client
        .call<{ dataUrl: string }>('blob.get', {
          hash,
          mime: mime || 'image/jpeg',
        })
        .then((res) => {
          if (res?.dataUrl) {
            setImageCache((prev) => (prev[hash] ? prev : { ...prev, [hash]: res.dataUrl }));
          }
        })
        .catch(() => {})
        .finally(() => {
          loadingHashesRef.current.delete(hash);
        });
    },
    [client, imageCache],
  );

  const dueCards = useMemo(() => {
    const now = Date.now();
    return space.cards.filter((c) => (c.srs?.dueAt ?? 0) <= now);
  }, [space.cards]);

  const currentCard = reviewMode ? dueCards[0] ?? null : null;

  useEffect(() => {
    if (!open) return;
    if (reviewMode && currentCard?.blobHash) {
      loadCardImage(currentCard.blobHash, currentCard.imageMime);
    } else if (!reviewMode) {
      for (const card of space.cards) {
        if (card.blobHash) {
          loadCardImage(card.blobHash, card.imageMime);
        }
      }
    }
  }, [currentCard?.blobHash, currentCard?.imageMime, loadCardImage, open, reviewMode, space.cards]);

  const handlePickImage = async (file: File) => {
    if (!file) return;
    setUploadingImage(true);
    try {
      const saved = await uploadBlobChunked(client, file);
      const mime = file.type || 'image/jpeg';
      setBlobHash(saved.hash);
      setImageMime(mime);
      loadCardImage(saved.hash, mime);
    } catch (err: any) {
      onToast(err?.message || tr(lang, 'Не удалось загрузить изображение'), 'error');
    } finally {
      setUploadingImage(false);
    }
  };

  const rateCard = useCallback(
    async (cardId: string, rating: SrsRating) => {
      setFlipped(false);
      try {
        await client.call('notebook.cards.review', {
          notebookId: space.id,
          cardId,
          rating,
        });
        await onChanged();
      } catch {}
    },
    [client, onChanged, space.id],
  );

  useEffect(() => {
    if (!open || !reviewMode || !currentCard) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((v) => !v);
      } else if (flipped) {
        if (e.key === '1') void rateCard(currentCard.id, 'again');
        if (e.key === '2') void rateCard(currentCard.id, 'hard');
        if (e.key === '3') void rateCard(currentCard.id, 'good');
        if (e.key === '4') void rateCard(currentCard.id, 'easy');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentCard, flipped, open, rateCard, reviewMode]);

  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!front.trim() || !back.trim()) return;
    try {
      if (editingCard) {
        await client.call('notebook.cards.update', {
          notebookId: space.id,
          cardId: editingCard.id,
          front: front.trim(),
          back: back.trim(),
          topic: topic.trim(),
          blobHash: blobHash ?? null,
          imageMime: blobHash ? imageMime || 'image/jpeg' : null,
        });
        setEditingCard(null);
      } else {
        await client.call('notebook.cards.create', {
          notebookId: space.id,
          front: front.trim(),
          back: back.trim(),
          topic: topic.trim(),
          ...(blobHash ? { blobHash, imageMime: imageMime || 'image/jpeg' } : {}),
        });
      }
      setFront('');
      setBack('');
      setTopic('');
      setBlobHash(null);
      setImageMime(null);
      await onChanged();
    } catch (err: any) {
      onToast(err?.message || tr(lang, 'Не удалось сохранить карточку'), 'error');
    }
  };

  const handleGenerate = async () => {
    if (generating) return;
    setGenerating(true);
    try {
      await client.call('notebook.cards.generate', { notebookId: space.id, count: 6 }, 60_000);
      await onChanged();
      onToast(tr(lang, 'Карточки созданы'));
    } catch (err: any) {
      onToast(err?.message || tr(lang, 'Не удалось сгенерировать карточки'), 'error');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <AndroidModal
      open={open}
      onClose={onClose}
      title={tr(lang, 'Карточки ({0})', space.cards.length)}
      width={780}
    >
      <div className="devx-sp-modal-col">
        <div className="devx-nb-cards-bar">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <PillButton
              variant={reviewMode ? 'primary' : 'outline'}
              disabled={dueCards.length === 0}
              onClick={() => {
                setReviewMode((v) => !v);
                setFlipped(false);
              }}
            >
              <IconRefresh size={14} />
              <span>{reviewMode ? tr(lang, 'К списку') : tr(lang, 'Учить сейчас ({0})', dueCards.length)}</span>
            </PillButton>
            <PillButton variant="outline" disabled={generating} onClick={() => void handleGenerate()}>
              <IconSparkles size={14} />
              <span>{generating ? tr(lang, 'Генерация…') : tr(lang, 'Сгенерировать ИИ')}</span>
            </PillButton>
            <PillButton variant="outline" onClick={onOpenImport}>
              <IconFileImport size={14} />
              <span>{tr(lang, 'Импорт')}</span>
            </PillButton>
          </div>
        </div>

        {reviewMode && currentCard ? (
          <div className="devx-srs-stage">
            <div className="devx-srs-meta">
              <span>{tr(lang, 'Осталось: {0}', dueCards.length)}</span>
              {currentCard.topic && (
                <span className="devx-srs-topic" style={{ color: tint, borderColor: hexToTint(tint, 0.4) }}>
                  {currentCard.topic}
                </span>
              )}
            </div>
            <button
              type="button"
              className={`devx-srs-card ${flipped ? 'flipped' : ''}`}
              onClick={() => setFlipped((v) => !v)}
            >
              <div className="devx-srs-side-label">{flipped ? tr(lang, 'Ответ') : tr(lang, 'Вопрос')}</div>
              {!flipped && currentCard.blobHash && imageCache[currentCard.blobHash] && (
                <img
                  src={imageCache[currentCard.blobHash]}
                  alt={currentCard.front}
                  className="devx-srs-card-img"
                />
              )}
              <div className="devx-srs-side-body">
                <MarkdownView text={flipped ? currentCard.back : currentCard.front} />
              </div>
              {!flipped && (
                <div className="devx-srs-hint">{tr(lang, 'Нажмите карточку или Space, чтобы показать ответ')}</div>
              )}
            </button>
            {flipped && (
              <div className="devx-srs-ratings">
                <button type="button" className="devx-srs-btn again" onClick={() => void rateCard(currentCard.id, 'again')}>
                  {tr(lang, '1 • Снова')}
                </button>
                <button type="button" className="devx-srs-btn hard" onClick={() => void rateCard(currentCard.id, 'hard')}>
                  {tr(lang, '2 • Трудно')}
                </button>
                <button type="button" className="devx-srs-btn good" onClick={() => void rateCard(currentCard.id, 'good')}>
                  {tr(lang, '3 • Хорошо')}
                </button>
                <button type="button" className="devx-srs-btn easy" onClick={() => void rateCard(currentCard.id, 'easy')}>
                  {tr(lang, '4 • Легко')}
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            <form className="devx-nb-box-form" onSubmit={(e) => void handleSaveCard(e)}>
              <div className="devx-nb-card-inputs">
                <input
                  type="text"
                  className="devx-input"
                  placeholder={tr(lang, 'Вопрос (лицевая сторона)')}
                  value={front}
                  onChange={(e) => setFront(e.target.value)}
                />
                <input
                  type="text"
                  className="devx-input"
                  placeholder={tr(lang, 'Ответ (обратная сторона)')}
                  value={back}
                  onChange={(e) => setBack(e.target.value)}
                />
                <input
                  type="text"
                  className="devx-input"
                  placeholder={tr(lang, 'Тема (опц.)')}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                />
                <div className="devx-nb-card-img-picker">
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handlePickImage(f);
                      e.target.value = '';
                    }}
                  />
                  {blobHash ? (
                    <div className="devx-nb-card-img-preview">
                      {imageCache[blobHash] ? (
                        <img src={imageCache[blobHash]} alt="" />
                      ) : (
                        <IconPhoto size={16} />
                      )}
                      <button
                        type="button"
                        className="devx-nb-card-img-remove"
                        title={tr(lang, 'Удалить изображение')}
                        onClick={() => {
                          setBlobHash(null);
                          setImageMime(null);
                        }}
                      >
                        <IconX size={12} />
                      </button>
                    </div>
                  ) : (
                    <PillButton
                      variant="outline"
                      disabled={uploadingImage}
                      onClick={() => imageInputRef.current?.click()}
                    >
                      <IconPhoto size={14} />
                      <span>{uploadingImage ? tr(lang, 'Загрузка…') : tr(lang, 'Фото')}</span>
                    </PillButton>
                  )}
                  <PillButton type="submit" variant="primary" disabled={uploadingImage || !front.trim() || !back.trim()}>
                    <IconPlus size={14} />
                    <span>{editingCard ? tr(lang, 'Сохранить') : tr(lang, 'Добавить')}</span>
                  </PillButton>
                </div>
              </div>
            </form>

            {space.cards.length === 0 ? (
              <div className="devx-projects-empty">
                {tr(lang, 'Карточек пока нет. Создайте вручную, импортируйте из TSV/CSV или нажмите «Сгенерировать ИИ».')}
              </div>
            ) : (
              <div className="devx-nb-cards-list" style={{ maxHeight: '44vh', overflowY: 'auto' }}>
                {space.cards.map((card) => (
                  <div key={card.id} className="devx-nb-card-row">
                    {card.blobHash && (
                      <div className="devx-nb-card-row-thumb">
                        {imageCache[card.blobHash] ? (
                          <img src={imageCache[card.blobHash]} alt="" />
                        ) : (
                          <IconPhoto size={16} />
                        )}
                      </div>
                    )}
                    <div className="devx-nb-card-row-body">
                      <div className="devx-nb-card-row-front">{card.front}</div>
                      <div className="devx-nb-card-row-back">{card.back}</div>
                      <div className="devx-nb-card-row-meta">
                        {card.topic && <span>{card.topic} • </span>}
                        <span>{tr(lang, 'Интервал: {0} дн.', card.srs?.intervalDays ?? 0)}</span>
                        {(card.srs?.dueAt ?? 0) <= Date.now() && (
                          <span className="devx-nb-due-badge"> • {tr(lang, 'пора повторить')}</span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="devx-icon-btn"
                      onClick={() => {
                        setEditingCard(card);
                        setFront(card.front);
                        setBack(card.back);
                        setTopic(card.topic || '');
                        setBlobHash(card.blobHash ?? null);
                        setImageMime(card.imageMime ?? null);
                        if (card.blobHash) loadCardImage(card.blobHash, card.imageMime);
                      }}
                    >
                      <IconFile size={14} />
                    </button>
                    <button
                      type="button"
                      className="devx-icon-btn danger"
                      onClick={async () => {
                        await client.call('notebook.cards.delete', { notebookId: space.id, cardId: card.id });
                        await onChanged();
                      }}
                    >
                      <IconTrash size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </AndroidModal>
  );
}

/* ───────────────── Concept Map Modal ───────────────── */

export function ConceptMapModal({
  open,
  onClose,
  space,
  generating,
  onGenerate,
  onAskAi,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  space: UnifiedSpace;
  generating: boolean;
  onGenerate: () => void;
  onAskAi: (prompt: string) => void;
  onSave: (concepts: ConceptNode[], links: ConceptLink[]) => Promise<void>;
}) {
  const lang = useAppLang();
  return (
    <AndroidModal
      open={open}
      onClose={onClose}
      title={tr(lang, 'Карта понятий')}
      width={1060}
    >
      <ConceptMapCanvas
        concepts={space.concepts}
        links={space.links}
        cards={space.cards}
        isStudy={space.kind === 'study'}
        generating={generating}
        onGenerate={onGenerate}
        onAskAi={(p) => {
          onClose();
          onAskAi(p);
        }}
        onSave={onSave}
      />
    </AndroidModal>
  );
}

/* ───────────────── Space Knowledge Base Modal ───────────────── */

export function SpaceKnowledgeModal({
  open,
  onClose,
  client,
  space,
  onChanged,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  client: DesktopCoreClient;
  space: UnifiedSpace;
  onChanged: () => Promise<void>;
  onToast: (msg: string, kind?: 'info' | 'error') => void;
}) {
  const lang = useAppLang();
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<SpaceMemoryNote | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    setBusy(true);
    try {
      if (editing) {
        await client.call('memory.update', { id: editing.id, text: draft.trim() });
        setEditing(null);
      } else {
        await client.call('memory.create', {
          text: draft.trim(),
          scope: space.isNotebook ? 'notebook' : 'project',
          spaceId: space.id,
        });
      }
      setDraft('');
      await onChanged();
    } catch (err: any) {
      onToast(err?.message || tr(lang, 'Не удалось сохранить заметку'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AndroidModal
      open={open}
      onClose={onClose}
      title={tr(lang, 'База знаний')}
      width={660}
    >
      <div className="devx-sp-modal-col">
        <form className="devx-nb-box-form" onSubmit={(e) => void submit(e)}>
          <DevxField
            label={editing ? tr(lang, 'Редактировать запись') : tr(lang, 'Новая запись в базу знаний')}
            value={draft}
            onChange={setDraft}
            multiline
            rows={3}
            placeholder={tr(lang, 'Зафиксируйте важный факт, решение, правило или термин…')}
          />
          <div className="devx-nb-form-foot">
            {editing && (
              <PillButton
                variant="ghost"
                onClick={() => {
                  setEditing(null);
                  setDraft('');
                }}
              >
                {tr(lang, 'Отмена')}
              </PillButton>
            )}
            <PillButton type="submit" variant="primary" disabled={busy || !draft.trim()}>
              <IconCheck size={14} />
              <span>{editing ? tr(lang, 'Сохранить') : tr(lang, 'Добавить')}</span>
            </PillButton>
          </div>
        </form>

        {space.memoryNotes.length === 0 ? (
          <div className="devx-projects-empty">
            {tr(lang, 'Заметок памяти для этого пространства пока нет. ИИ сохраняет сюда важные факты автоматически или вы можете добавить их вручную.')}
          </div>
        ) : (
          <div className="devx-nb-cards-list" style={{ maxHeight: '42vh', overflowY: 'auto' }}>
            {space.memoryNotes.map((n) => (
              <div key={n.id} className="devx-nb-card-row">
                <div className="devx-nb-card-row-body">
                  <div className="devx-nb-card-row-front" style={{ fontWeight: 400 }}>
                    {n.text}
                  </div>
                  <div className="devx-nb-card-row-meta">
                    #{n.shortId} • {new Date(n.updatedAt || n.createdAt).toLocaleDateString()}
                  </div>
                </div>
                <button
                  type="button"
                  className="devx-icon-btn"
                  onClick={() => {
                    setEditing(n);
                    setDraft(n.text);
                  }}
                >
                  <IconFile size={14} />
                </button>
                <button
                  type="button"
                  className="devx-icon-btn danger"
                  onClick={async () => {
                    await client.call('memory.delete', { id: n.id });
                    await onChanged();
                  }}
                >
                  <IconTrash size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </AndroidModal>
  );
}

/* ───────────────── Space Summary Modal ───────────────── */

export function SpaceSummaryModal({
  open,
  onClose,
  client,
  space,
  onChanged,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  client: DesktopCoreClient;
  space: UnifiedSpace;
  onChanged: () => Promise<void>;
  onToast: (msg: string, kind?: 'info' | 'error') => void;
}) {
  const lang = useAppLang();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await client.call('space.summary.refresh', { spaceId: space.id }, 45_000);
      await onChanged();
      onToast(tr(lang, 'Сводка обновлена'));
    } catch (err: any) {
      onToast(err?.message || tr(lang, 'Не удалось обновить сводку'), 'error');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <AndroidModal
      open={open}
      onClose={onClose}
      title={space.isNotebook ? tr(lang, 'Сводка блокнота') : tr(lang, 'Сводка проекта')}
      width={680}
    >
      <div className="devx-sp-modal-col">
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <PillButton variant="outline" disabled={refreshing} onClick={() => void handleRefresh()}>
            <IconSparkles size={14} />
            <span>{refreshing ? tr(lang, 'Синтез сводки…') : tr(lang, 'Обновить с ИИ')}</span>
          </PillButton>
        </div>
        <div className="devx-cheatsheet-preview" style={{ maxHeight: '55vh', overflowY: 'auto' }}>
          {space.summary.trim() ? (
            <MarkdownView text={space.summary} />
          ) : (
            <div style={{ color: 'var(--devx-text-secondary)' }}>
              {tr(lang, 'Сводка пока пуста. Нажмите «Обновить с ИИ», чтобы синтезировать краткую картину по источникам и заметкам.')}
            </div>
          )}
        </div>
      </div>
    </AndroidModal>
  );
}

/* ───────────────── Space Settings & Instructions Modal ───────────────── */

export function SpaceSettingsModal({
  open,
  onClose,
  client,
  space,
  onChanged,
  onToast,
  onOpenSources,
}: {
  open: boolean;
  onClose: () => void;
  client: DesktopCoreClient;
  space: UnifiedSpace;
  onChanged: () => Promise<void>;
  onToast: (msg: string, kind?: 'info' | 'error') => void;
  onOpenSources: () => void;
}) {
  const lang = useAppLang();
  const providers = useAgentStore((s) => s.providers);

  const [kind, setKind] = useState<NotebookKind>(space.kind === 'ideas' ? 'ideas' : 'study');
  const [goal, setGoal] = useState(space.goal);
  const [instructions, setInstructions] = useState(space.instructions);
  const [useNotes, setUseNotes] = useState(space.useNotes);
  const [reasoning, setReasoning] = useState(space.reasoningEffort || '');
  const [deadline, setDeadline] = useState(space.deadline || '');
  const [modelKey, setModelKey] = useState(
    space.defaultModel ? `${space.defaultModel.provider}:${space.defaultModel.model}` : '',
  );
  const [modelOptions, setModelOptions] = useState<Array<{ key: string; label: string }>>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKind(space.kind === 'ideas' ? 'ideas' : 'study');
    setGoal(space.goal);
    setInstructions(space.instructions);
    setUseNotes(space.useNotes);
    setReasoning(space.reasoningEffort || '');
    setDeadline(space.deadline || '');
    setModelKey(space.defaultModel ? `${space.defaultModel.provider}:${space.defaultModel.model}` : '');
  }, [open, space]);

  useEffect(() => {
    if (!open || providers.length === 0) return;
    let cancelled = false;
    const apiProviders = providers.filter((p) => !p.subscription && !p.id.startsWith('acp:'));
    const activeProvs = apiProviders.filter((p) => p.hasKey || p.current);
    const list = activeProvs.length > 0 ? activeProvs : apiProviders;
    void (async () => {
      const collected: Array<{ key: string; label: string }> = [];
      for (const p of list) {
        try {
          const res = await client.call<{ models: Array<{ id: string; name?: string }> }>('models.list', {
            provider: p.id,
          });
          for (const m of res.models || []) {
            collected.push({ key: `${p.id}:${m.id}`, label: `${m.name || m.id} · ${p.name}` });
          }
        } catch {}
      }
      if (!cancelled) setModelOptions(collected);
    })();
    return () => {
      cancelled = true;
    };
  }, [client, open, providers]);

  const activeSources = space.sources.filter((s) => s.enabled);
  const approxChars =
    activeSources.reduce((acc, s) => acc + Math.min(s.size || 0, 8000), 0) +
    (space.cheatsheet?.length || 0) +
    instructions.length;
  const approxTokens = Math.round(approxChars / 3.5);

  const save = async () => {
    setSaving(true);
    try {
      let defaultModel: { provider: string; model: string } | null = null;
      if (modelKey) {
        const sep = modelKey.indexOf(':');
        if (sep > 0) {
          defaultModel = { provider: modelKey.slice(0, sep), model: modelKey.slice(sep + 1) };
        }
      }

      if (space.isNotebook) {
        await client.call('notebook.update', {
          notebookId: space.id,
          kind,
          goal: goal.trim(),
          instructions,
          useNotes,
          defaultModel,
          reasoningEffort: reasoning || null,
          deadline: deadline.trim() || null,
        });
      } else {
        await client.call('project.update', {
          projectId: space.id,
          instructions,
          useNotes,
          defaultModel,
          reasoningEffort: reasoning || null,
        });
      }
      await onChanged();
      onToast(tr(lang, 'Настройки сохранены'));
      onClose();
    } catch (err: any) {
      onToast(err?.message || tr(lang, 'Не удалось сохранить настройки'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AndroidModal
      open={open}
      onClose={onClose}
      title={space.isNotebook ? tr(lang, 'Настройки блокнота') : tr(lang, 'Настройки проекта')}
      width={600}
    >
      <div className="devx-sp-modal-col">
        {space.isNotebook && (
          <div className="devx-field-label">
            <span>{tr(lang, 'Тип блокнота')}</span>
            <div className="devx-nb-kind-row">
              {(
                [
                  { id: 'ideas', label: tr(lang, 'Блокнот идей') },
                  { id: 'study', label: tr(lang, 'Учебный блокнот') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`devx-chip-toggle ${kind === opt.id ? 'active' : ''}`}
                  onClick={() => setKind(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="devx-sp-settings-switch-row">
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 500 }}>
              {space.isNotebook ? tr(lang, 'Использовать записи из блокнота') : tr(lang, 'Использовать память проекта')}
            </div>
            <div style={{ fontSize: 12, color: 'var(--devx-text-secondary)' }}>
              {tr(lang, 'Подмешивать источники, шпаргалку и память в чаты')}
            </div>
          </div>
          <AndroidSwitch checked={useNotes} onChange={setUseNotes} />
        </div>

        {space.isNotebook && kind === 'study' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 180px', gap: 10 }}>
            <DevxField
              label={tr(lang, 'Цель обучения')}
              value={goal}
              onChange={setGoal}
              placeholder={tr(lang, 'Например: Сдать экзамен в июне')}
            />
            <label className="devx-field-label">
              <span>{tr(lang, 'Срок (дедлайн)')}</span>
              <input
                type="date"
                className="devx-input"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
              />
            </label>
          </div>
        )}

        <div className="devx-field-label">
          <span>{tr(lang, 'Модель по умолчанию')}</span>
          <select
            className="devx-input"
            value={modelKey}
            onChange={(e) => setModelKey(e.target.value)}
          >
            <option value="">{tr(lang, 'Использовать общую модель')}</option>
            {modelOptions.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div className="devx-field-label">
          <span>{tr(lang, 'Уровень рассуждений')}</span>
          <div className="devx-nb-kind-row" style={{ flexWrap: 'wrap' }}>
            {[
              { id: '', label: tr(lang, 'Общий') },
              { id: 'off', label: tr(lang, 'Выкл') },
              { id: 'low', label: tr(lang, 'Низкий') },
              { id: 'normal', label: tr(lang, 'Средний') },
              { id: 'high', label: tr(lang, 'Высокий') },
            ].map((opt) => (
              <button
                key={opt.id || 'global'}
                type="button"
                className={`devx-chip-toggle ${reasoning === opt.id ? 'active' : ''}`}
                onClick={() => setReasoning(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          className="devx-sp-context-meter"
          onClick={() => {
            onClose();
            onOpenSources();
          }}
        >
          <div>
            <div className="devx-sp-context-lbl">{tr(lang, 'Контекст пространства')}</div>
            <div className="devx-sp-context-val">
              {tr(lang, 'Активно источников: {0}/{1} • ~{2} токенов', activeSources.length, space.sources.length, approxTokens)}
            </div>
          </div>
          <IconChevronRight size={16} />
        </button>

        <DevxField
          label={tr(lang, 'Системные инструкции ИИ')}
          value={instructions}
          onChange={setInstructions}
          multiline
          rows={6}
          placeholder={tr(lang, 'Добавьте подробные инструкции, которым будет следовать ассистент: тон ответов, формат и правила…')}
        />

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <PillButton variant="ghost" onClick={onClose}>
            {tr(lang, 'Отмена')}
          </PillButton>
          <PillButton variant="primary" disabled={saving} onClick={() => void save()}>
            {tr(lang, 'Сохранить')}
          </PillButton>
        </div>
      </div>
    </AndroidModal>
  );
}

/* ───────────────── Cheatsheet Modal ───────────────── */

export function CheatsheetModal({
  open,
  onClose,
  client,
  space,
  onChanged,
  onAskAi,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  client: DesktopCoreClient;
  space: UnifiedSpace;
  onChanged: () => Promise<void>;
  onAskAi: (prompt: string) => void;
  onToast: (msg: string, kind?: 'info' | 'error') => void;
}) {
  const lang = useAppLang();
  const [draft, setDraft] = useState(space.cheatsheet);
  const [preview, setPreview] = useState(Boolean(space.cheatsheet.trim()));
  const [pdfState, setPdfState] = useState<'idle' | 'loading' | 'done'>('idle');

  useEffect(() => {
    if (open) {
      setDraft(space.cheatsheet);
      setPreview(Boolean(space.cheatsheet.trim()));
      setPdfState('idle');
    }
  }, [open, space.cheatsheet]);

  const downloadPdf = async () => {
    if (pdfState === 'loading') return;
    setPdfState('loading');
    try {
      const res = await client.call<{ filename: string; mime: string; base64: string }>(
        'notebook.cheatsheet.pdf',
        { notebookId: space.id },
        30_000,
      );
      const bin = atob(res.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const saved = await saveBytesWithDialog(
        bytes,
        res.filename || 'cheatsheet.pdf',
        res.mime || 'application/pdf',
        'PDF',
        ['pdf'],
      );
      if (saved) {
        setPdfState('done');
        onToast(tr(lang, 'PDF-шпаргалка сохранена: {0}', res.filename));
        window.setTimeout(() => setPdfState('idle'), 2200);
      } else {
        setPdfState('idle');
      }
    } catch (err: any) {
      setPdfState('idle');
      onToast(err?.message || tr(lang, 'Не удалось создать PDF'), 'error');
    }
  };

  const save = async () => {
    try {
      if (space.isNotebook) {
        await client.call('notebook.update', { notebookId: space.id, cheatsheet: draft });
      } else {
        await client.call('project.update', { projectId: space.id, cheatsheet: draft });
      }
      await onChanged();
      onToast(tr(lang, 'Шпаргалка сохранена'));
    } catch (err: any) {
      onToast(err?.message || tr(lang, 'Не удалось сохранить шпаргалку'), 'error');
    }
  };

  return (
    <AndroidModal
      open={open}
      onClose={onClose}
      title={tr(lang, 'Шпаргалка')}
      width={720}
    >
      <div className="devx-sp-modal-col">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`devx-chip-toggle ${preview ? 'active' : ''}`}
              onClick={() => setPreview(true)}
            >
              {tr(lang, 'Предпросмотр')}
            </button>
            <button
              type="button"
              className={`devx-chip-toggle ${!preview ? 'active' : ''}`}
              onClick={() => setPreview(false)}
            >
              {tr(lang, 'Править')}
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {space.isNotebook && (
              <PillButton
                variant="outline"
                onClick={() => void downloadPdf()}
              >
                <span className={pdfState === 'done' ? 'devx-btn-pop' : undefined} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {pdfState === 'done' ? <IconCheck size={14} /> : <IconDownload size={14} />}
                  <span>
                    {pdfState === 'loading'
                      ? tr(lang, 'Создаю PDF…')
                      : pdfState === 'done'
                        ? tr(lang, 'Готово!')
                        : tr(lang, 'Скачать PDF')}
                  </span>
                </span>
              </PillButton>
            )}
            <PillButton
              variant="outline"
              onClick={() => {
                onClose();
                onAskAi(
                  tr(
                    lang,
                    'Дополни живую шпаргалку «{0}»: собери главные определения, формулы и правила в компактном Markdown и LaTeX.',
                    space.name,
                  ),
                );
              }}
            >
              <IconSparkles size={14} />
              <span>{tr(lang, 'Дополнить с ИИ')}</span>
            </PillButton>
            <PillButton variant="primary" onClick={() => void save()}>
              <IconCheck size={14} />
              <span>{tr(lang, 'Сохранить')}</span>
            </PillButton>
          </div>
        </div>

        {preview ? (
          <div className="devx-cheatsheet-preview">
            <MarkdownView
              text={
                draft.trim() ||
                tr(
                  lang,
                  '*Шпаргалка пока пуста. Переключитесь в «Править» или нажмите «Дополнить с ИИ».*',
                )
              }
            />
          </div>
        ) : (
          <textarea
            className="devx-input devx-cheatsheet-area"
            rows={14}
            placeholder={tr(lang, 'Ключевые формулы, определения, команды и правила в Markdown и LaTeX…')}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        )}
      </div>
    </AndroidModal>
  );
}

/* ───────────────── Mistakes Journal Modal ───────────────── */

export function MistakesModal({
  open,
  onClose,
  space,
  tint,
  onDrill,
}: {
  open: boolean;
  onClose: () => void;
  space: UnifiedSpace;
  tint: string;
  onDrill: () => void;
}) {
  const lang = useAppLang();
  const lapsedCards = useMemo(() => space.cards.filter((c) => (c.srs?.lapses ?? 0) > 0), [space.cards]);

  return (
    <AndroidModal
      open={open}
      onClose={onClose}
      title={tr(lang, 'Журнал ошибок')}
      width={600}
    >
      <div className="devx-sp-modal-col">
        {space.lastExam && (
          <div className="devx-nb-exam-summary">
            {tr(lang, 'Последний экзамен ({0}): ', space.lastExam.title || tr(lang, 'Проверка'))}
            <b>{Math.round((space.lastExam.correct / Math.max(1, space.lastExam.total)) * 100)}%</b> (
            {space.lastExam.correct}/{space.lastExam.total})
          </div>
        )}
        {lapsedCards.length === 0 ? (
          <div className="devx-projects-empty">
            {tr(lang, 'Пропущенных карточек пока нет. Сюда автоматически попадают карточки, на которых вы ошибались при повторении или экзаменах.')}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '46vh', overflowY: 'auto' }}>
            {lapsedCards.map((c) => (
              <div key={c.id} className="devx-nb-mistake-row">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 12, color: tint }}>{c.topic || tr(lang, 'Вопрос')}</span>
                  <span style={{ fontSize: 12, color: 'var(--devx-danger)' }}>
                    {tr(lang, 'Ошибок: {0}', c.srs?.lapses ?? 0)}
                  </span>
                </div>
                <div className="devx-nb-mistake-q">
                  <MarkdownView text={c.front} />
                </div>
                <div className="devx-nb-mistake-ok">{c.back}</div>
              </div>
            ))}
          </div>
        )}
        {lapsedCards.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <PillButton
              variant="primary"
              onClick={() => {
                onClose();
                onDrill();
              }}
            >
              <IconClipboardList size={14} />
              <span>{tr(lang, 'Проработать ошибки')}</span>
            </PillButton>
          </div>
        )}
      </div>
    </AndroidModal>
  );
}
