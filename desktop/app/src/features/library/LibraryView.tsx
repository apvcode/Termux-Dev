import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconCode,
  IconEye,
  IconFile,
  IconFileText,
  IconLink,
  IconPhoto,
  IconSearch,
  IconTrash,
  IconUpload,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { filesToDraftAttachments } from '../chat/attachments';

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
}

type FilterGroup = 'all' | 'image' | 'text' | 'doc' | 'other';

function formatBytes(size: number): string {
  if (size < 1024) return `${size} Б`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} КБ`;
  return `${(size / (1024 * 1024)).toFixed(1)} МБ`;
}

function FileTypeIcon({ kind }: { kind: LibraryFileItem['kind'] }) {
  if (kind === 'image') return <IconPhoto size={18} />;
  if (kind === 'code') return <IconCode size={18} />;
  if (kind === 'text') return <IconFileText size={18} />;
  if (kind === 'site') return <IconLink size={18} />;
  return <IconFile size={18} />;
}

export function LibraryView({ client, connected }: LibraryViewProps) {
  const [files, setFiles] = useState<LibraryFileItem[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterGroup>('all');
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    name: string;
    kind: 'image' | 'text' | 'binary';
    dataUrl?: string;
    text?: string;
    size: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadFiles = useCallback(async () => {
    if (!client || !connected) return;
    setLoading(true);
    setErr(null);
    try {
      const res = await client.call<{ files: LibraryFileItem[] }>('library.list', {
        search: search.trim() || undefined,
      });
      setFiles(res.files ?? []);
    } catch (error: any) {
      setErr(error?.message || 'Не удалось загрузить библиотеку');
    } finally {
      setLoading(false);
    }
  }, [client, connected, search]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadFiles(), 120);
    return () => window.clearTimeout(t);
  }, [loadFiles]);

  const uploadFiles = async (fileList: FileList) => {
    if (!client || !connected) return;
    setUploading(true);
    setErr(null);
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
    } catch (error: any) {
      setErr(error?.message || 'Не удалось загрузить файл');
    } finally {
      setUploading(false);
    }
  };

  const openPreview = async (item: LibraryFileItem) => {
    if (!client) return;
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
        name: item.name,
        kind: res.kind,
        dataUrl: res.dataUrl,
        text: res.text,
        size: res.size,
      });
    } catch (error: any) {
      setErr(error?.message || 'Не удалось открыть файл');
    }
  };

  const removeFile = async (id: string) => {
    if (!client) return;
    try {
      await client.call('library.delete', { id });
      await loadFiles();
    } catch (error: any) {
      setErr(error?.message || 'Не удалось удалить файл');
    }
  };

  const visibleFiles = files.filter((f) => {
    if (filter === 'all') return true;
    if (filter === 'image') return f.kind === 'image';
    if (filter === 'text') return f.kind === 'text' || f.kind === 'code';
    if (filter === 'doc') return f.kind === 'pdf' || f.kind === 'word' || f.kind === 'sheet' || f.kind === 'slides';
    return f.kind === 'other' || f.kind === 'video' || f.kind === 'site';
  });

  const originLabel = (origin: LibraryFileItem['origin']) => {
    if (origin === 'sent') return 'Чат';
    if (origin === 'source') return 'Источник';
    return 'Библиотека';
  };

  return (
    <section className="devx-projects-stage">
      <div className="devx-projects-header">
        <div>
          <h1 className="devx-projects-title">Библиотека файлов</h1>
          <p className="devx-projects-sub">
            Все файлы, загруженные в библиотеку, вложения из чатов и источники блокнотов.
          </p>
        </div>
        <button
          type="button"
          className="devx-btn-primary"
          disabled={!connected || uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          <IconUpload size={15} />
          <span>{uploading ? 'Загрузка…' : 'Загрузить файл'}</span>
        </button>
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
      </div>

      <div className="devx-lib-toolbar">
        <div className="devx-sidebar-search devx-lib-search">
          <IconSearch size={14} color="var(--devx-text-secondary)" />
          <input
            type="text"
            placeholder="Поиск по имени файла…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="devx-nb-actions-row">
          {(
            [
              ['all', 'Все'],
              ['image', 'Изображения'],
              ['text', 'Текст и код'],
              ['doc', 'Документы'],
              ['other', 'Другое'],
            ] as Array<[FilterGroup, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`devx-chip-toggle ${filter === id ? 'active' : ''}`}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {err && <div className="devx-inline-error">{err}</div>}

      {loading && files.length === 0 ? (
        <div className="devx-projects-empty">Загрузка библиотеки…</div>
      ) : visibleFiles.length === 0 ? (
        <div className="devx-projects-empty">
          Файлов пока нет. Загрузите файл или прикрепите вложение в чате — оно автоматически появится здесь.
        </div>
      ) : (
        <div className="devx-nb-sources-list">
          {visibleFiles.map((item) => (
            <div key={`${item.id}-${item.blobHash ?? ''}`} className="devx-nb-source-row">
              <div className="devx-lib-file-lead">
                <span className="devx-lib-file-icon">
                  <FileTypeIcon kind={item.kind} />
                </span>
                <div className="devx-nb-source-info">
                  <div className="devx-nb-source-title">{item.name}</div>
                  <div className="devx-nb-source-meta">
                    {formatBytes(item.size)} · {item.kind}
                    {item.uses.length > 0 ? ` · Чаты: ${item.uses.length}` : ''}
                    {item.spaceIds.length > 0 ? ` · Пространства: ${item.spaceIds.length}` : ''}
                  </div>
                </div>
              </div>

              <div className="devx-nb-source-actions">
                <span className="devx-badge">{originLabel(item.origin)}</span>
                <button
                  type="button"
                  className="devx-icon-btn"
                  onClick={() => void openPreview(item)}
                  title="Просмотреть"
                >
                  <IconEye size={16} />
                </button>
                {item.origin === 'made' && (
                  <button
                    type="button"
                    className="devx-icon-btn devx-danger-text"
                    onClick={() => void removeFile(item.id)}
                    title="Удалить из библиотеки"
                  >
                    <IconTrash size={16} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {preview && (
        <div className="devx-modal-backdrop" onClick={() => setPreview(null)}>
          <div className="devx-modal devx-source-viewer" onClick={(e) => e.stopPropagation()}>
            <div className="devx-modal-head">
              <strong>{preview.name}</strong>
              <button type="button" className="devx-icon-btn" onClick={() => setPreview(null)}>
                <IconX size={18} />
              </button>
            </div>
            {preview.kind === 'image' && preview.dataUrl ? (
              <div className="devx-lib-preview-img-wrap">
                <img src={preview.dataUrl} alt={preview.name} className="devx-lib-preview-img" />
              </div>
            ) : preview.kind === 'text' ? (
              <pre className="devx-source-viewer-body">{preview.text || '(пустой файл)'}</pre>
            ) : (
              <div className="devx-projects-empty">
                Бинарный файл ({formatBytes(preview.size)}). Предпросмотр недоступен.
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
