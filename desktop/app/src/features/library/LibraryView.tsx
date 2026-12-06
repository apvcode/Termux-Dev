import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconBrain,
  IconCheck,
  IconCode,
  IconDotsVertical,
  IconDownload,
  IconFile,
  IconFileText,
  IconLink,
  IconListCheck,
  IconMessageCircle,
  IconPhoto,
  IconSearch,
  IconTrash,
  IconUpload,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { localeFor, tr, trStatic, useAppLang } from '../../i18n';
import { filesToDraftAttachments } from '../chat/attachments';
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

function formatBytes(size: number): string {
  if (size < 1024) return trStatic('{0} Б', size);
  if (size < 1024 * 1024) return trStatic('{0} КБ', (size / 1024).toFixed(1));
  return trStatic('{0} МБ', (size / (1024 * 1024)).toFixed(1));
}

function FileTypeBadge({ kind }: { kind: LibraryFileItem['kind'] }) {
  if (kind === 'image' || kind === 'video') return <IconPhoto size={24} stroke={1.6} />;
  if (kind === 'code') return <IconCode size={24} stroke={1.6} />;
  if (kind === 'text' || kind === 'pdf' || kind === 'word' || kind === 'sheet' || kind === 'slides') {
    return <IconFileText size={24} stroke={1.6} />;
  }
  if (kind === 'site') return <IconLink size={24} stroke={1.6} />;
  return <IconFile size={24} stroke={1.6} />;
}

export function LibraryView({ client, connected, onOpenChat }: LibraryViewProps) {
  const lang = useAppLang();
  const [files, setFiles] = useState<LibraryFileItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterGroup>('all');
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [menuId, setMenuId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: 'info' | 'error' } | null>(null);
  const [usesItem, setUsesItem] = useState<LibraryFileItem | null>(null);
  const [preview, setPreview] = useState<{
    item: LibraryFileItem;
    kind: 'image' | 'text' | 'binary';
    dataUrl?: string;
    text?: string;
    size: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestedThumbsRef = useRef<Set<string>>(new Set());

  const loadFiles = useCallback(async () => {
    if (!client || !connected) return;
    setLoading(true);
    try {
      const res = await client.call<{ files: LibraryFileItem[] }>('library.list', {
        search: search.trim() || undefined,
      });
      setFiles(res.files ?? []);
    } catch (error: any) {
      setToast({ msg: error?.message || tr(lang, 'Не удалось загрузить библиотеку'), kind: 'error' });
    } finally {
      setLoading(false);
    }
  }, [client, connected, search]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadFiles(), 140);
    return () => window.clearTimeout(t);
  }, [loadFiles]);

  useEffect(() => {
    if (!client || !connected) return;
    return client.addGlobalListener((ev) => {
      if (
        ev?.e === 'library.updated' ||
        ev?.e === 'chat.list.updated' ||
        ev?.e === 'notebook.list.updated'
      ) {
        void loadFiles();
      }
    });
  }, [client, connected, loadFiles]);

  useEffect(() => {
    if (!menuId) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest('.devx-pop-menu')) setMenuId(null);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [menuId]);

  useEffect(() => {
    if (!client || !connected) return;
    for (const f of files.slice(0, 30)) {
      if (f.kind === 'image' && f.blobHash && !thumbs[f.blobHash] && !requestedThumbsRef.current.has(f.blobHash)) {
        requestedThumbsRef.current.add(f.blobHash);
        void client
          .call<{ dataUrl: string }>('blob.get', { hash: f.blobHash, mime: f.mime })
          .then((res) => {
            if (res?.dataUrl) {
              setThumbs((prev) => ({ ...prev, [f.blobHash!]: res.dataUrl }));
            }
          })
          .catch(() => {});
      }
    }
  }, [files, client, connected, thumbs]);

  const uploadFiles = async (fileList: FileList) => {
    if (!client || !connected) return;
    setUploading(true);
    try {
      const drafts = await filesToDraftAttachments(fileList);
      for (const f of drafts) {
        await client.call('library.upload', {
          name: f.name,
          mime: f.mime,
          dataBase64: f.dataBase64,
        });
      }
      await loadFiles();
      setToast({ msg: tr(lang, 'Загружено файлов: {0}', drafts.length), kind: 'info' });
    } catch (error: any) {
      setToast({ msg: error?.message || tr(lang, 'Не удалось загрузить файл'), kind: 'error' });
    } finally {
      setUploading(false);
    }
  };

  const openPreview = async (item: LibraryFileItem) => {
    if (!client) return;
    if (item.url && item.kind === 'site') {
      window.open(item.url, '_blank', 'noreferrer');
      return;
    }
    try {
      const res = await client.call<{
        kind: 'image' | 'text' | 'binary';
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

  const deleteSelected = async () => {
    if (!client || selectedIds.size === 0) return;
    const targets = files.filter((f) => selectedIds.has(f.id));
    let deletedCount = 0;
    let firstError: string | null = null;
    for (const item of targets) {
      try {
        const res = await client.call<{ deleted?: boolean }>('library.delete', {
          id: item.id,
          blobHash: item.blobHash || undefined,
          everywhere: true,
        });
        if (res?.deleted !== false) deletedCount++;
      } catch (err: any) {
        if (!firstError) firstError = err?.message || tr(lang, 'Не удалось удалить файл');
      }
    }
    setSelectedIds(new Set());
    setSelectMode(false);
    await loadFiles();
    if (firstError && deletedCount === 0) {
      setToast({ msg: firstError, kind: 'error' });
    } else if (deletedCount === 0) {
      setToast({ msg: tr(lang, 'Не удалось удалить выбранные файлы.'), kind: 'error' });
    } else if (deletedCount < targets.length) {
      setToast({ msg: tr(lang, 'Удалено файлов: {0} из {1}', deletedCount, targets.length), kind: 'info' });
    } else {
      setToast({ msg: tr(lang, 'Удалено файлов: {0}', deletedCount), kind: 'info' });
    }
  };

  const visibleFiles = files.filter((f) => {
    if (filter === 'all') return true;
    if (filter === 'image') return f.kind === 'image' || f.kind === 'video';
    if (filter === 'docs') {
      return (
        f.kind === 'pdf' ||
        f.kind === 'word' ||
        f.kind === 'sheet' ||
        f.kind === 'slides' ||
        f.kind === 'text' ||
        f.kind === 'code'
      );
    }
    if (filter === 'sites') return f.kind === 'site';
    return f.origin === 'made';
  });

  const filters: Array<{ id: FilterGroup; label: string }> = [
    { id: 'all', label: tr(lang, 'Все') },
    { id: 'image', label: tr(lang, 'Изображения') },
    { id: 'docs', label: tr(lang, 'Документы') },
    { id: 'sites', label: tr(lang, 'Сайты') },
    { id: 'made', label: tr(lang, 'Созданные') },
  ];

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
          <h1 className="devx-settings-page-title">{tr(lang, 'Библиотека')}</h1>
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
        <div className="devx-lib-search">
          <IconSearch size={16} stroke={1.8} color="var(--devx-text-secondary)" />
          <input
            type="text"
            placeholder={tr(lang, 'Поиск по названию или описанию…')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button type="button" className="devx-icon-btn" onClick={() => setSearch('')}>
              <IconX size={14} />
            </button>
          )}
        </div>

        <div className="devx-lib-chips">
          {filters.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`devx-lib-chip ${filter === c.id ? 'active' : ''}`}
              onClick={() => setFilter(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="devx-lib-scroll">
        {loading && visibleFiles.length === 0 ? (
          <div className="devx-empty-note">{tr(lang, 'Загрузка…')}</div>
        ) : visibleFiles.length === 0 ? (
          <div className="devx-empty-note">
            {tr(lang, 'Файлов пока нет. Нажмите «Загрузить» или перетащите файл сюда.')} </div>
        ) : (
          <div className="devx-lib-grid">
            {visibleFiles.map((item) => {
              const checked = selectedIds.has(item.id);
              const thumbUrl = item.blobHash ? thumbs[item.blobHash] : undefined;
              return (
                <div
                  key={item.id}
                  className={`devx-lib-card${checked ? ' selected' : ''}`}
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
                  <div className="devx-lib-card-thumb">
                    {thumbUrl ? (
                      <img src={thumbUrl} alt={item.name} />
                    ) : (
                      <FileTypeBadge kind={item.kind} />
                    )}

                    {item.origin === 'made' && (
                      <span className="devx-lib-card-badge left" title={tr(lang, 'Создано ассистентом')}>
                        <IconBrain size={13} />
                      </span>
                    )}
                    {item.uses.length > 0 && (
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
                    <div className="devx-lib-card-title">{item.name}</div>
                    <div className="devx-session-meta">
                      {item.summary
                        ? item.summary.slice(0, 70)
                        : `${new Date(item.updatedAt).toLocaleDateString(localeFor(lang))} · ${formatBytes(item.size)}`}
                    </div>
                  </div>

                  {!selectMode && (
                    <div
                      className="devx-pop-menu devx-lib-card-menu"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="devx-icon-btn"
                        onClick={() => setMenuId((cur) => (cur === item.id ? null : item.id))}
                        aria-label={tr(lang, 'Действия')}
                      >
                        <IconDotsVertical size={16} />
                      </button>

                      {menuId === item.id && (
                        <div className="devx-pop-menu-list" style={{ right: 0 }}>
                          <button
                            type="button"
                            className="devx-pop-menu-item"
                            onClick={() => {
                              setMenuId(null);
                              void openPreview(item);
                            }}
                          >
                            <IconFileText size={16} />
                            <span>{tr(lang, 'Открыть')}</span>
                          </button>
                          {item.blobHash && (
                            <button
                              type="button"
                              className="devx-pop-menu-item"
                              onClick={() => {
                                setMenuId(null);
                                void downloadFile(item);
                              }}
                            >
                              <IconDownload size={16} />
                              <span>{tr(lang, 'Скачать')}</span>
                            </button>
                          )}
                          {item.uses.length > 0 && onOpenChat && (
                            <button
                              type="button"
                              className="devx-pop-menu-item"
                              onClick={() => {
                                setMenuId(null);
                                if (item.uses.length === 1) {
                                  onOpenChat(item.uses[0].chatId);
                                } else {
                                  setUsesItem(item);
                                }
                              }}
                            >
                              <IconMessageCircle size={16} />
                              <span>{item.uses.length === 1 ? tr(lang, 'Открыть чат') : tr(lang, 'Где использован')}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="devx-pop-menu-item"
                            style={{ color: 'var(--devx-danger)' }}
                            onClick={() => {
                              setMenuId(null);
                              void removeFile(item);
                            }}
                          >
                            <IconTrash size={16} />
                            <span>{tr(lang, 'Удалить')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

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
            onClick={() => void deleteSelected()}
          >
            {tr(lang, 'Удалить')} </PillButton>
        </div>
      )}

      <AndroidModal
        open={Boolean(preview)}
        title={preview?.item.name ?? ''}
        onClose={() => setPreview(null)}
        width={680}
      >
        {preview?.kind === 'image' && preview.dataUrl && (
          <div className="devx-lib-preview-img-wrap">
            <img src={preview.dataUrl} alt={preview.item.name} className="devx-lib-preview-img" />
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
                void removeFile(target);
              }}
            >
              <IconTrash size={16} />
              <span>{tr(lang, 'Удалить')}</span>
            </PillButton>
          )}
          {preview?.item.blobHash && (
            <PillButton variant="primary" onClick={() => void downloadFile(preview.item)}>
              <IconDownload size={16} />
              <span>{tr(lang, 'Скачать')}</span>
            </PillButton>
          )}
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
                  {new Date(u.at).toLocaleDateString(localeFor(lang))}
                </span>
              </button>
            </div>
          ))}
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
