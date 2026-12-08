import { useEffect, useRef, useState } from 'react';
import {
  IconFilePlus,
  IconMovie,
  IconPlayerPlayFilled,
  IconQuote,
  IconX,
} from '@tabler/icons-react';
import { FileTypeIcon } from './FileTypeIcon';
import {
  type DraftAttachment,
  formatDuration,
  formatFileSize,
} from '../features/chat/attachments';
import { tr, useAppLang } from '../i18n';

interface ComposerAttachmentBarProps {
  items: DraftAttachment[];
  onRemove: (id: string) => void;
}

function fileExtensionLabel(name: string, mime: string): string {
  const dot = name.lastIndexOf('.');
  if (dot > 0 && dot < name.length - 1) {
    return name.slice(dot + 1).toUpperCase().slice(0, 6);
  }
  const sub = mime.split('/')[1]?.split('+')[0];
  return sub ? sub.toUpperCase().slice(0, 6) : 'FILE';
}

export function ComposerAttachmentBar({ items, onRemove }: ComposerAttachmentBarProps) {
  const lang = useAppLang();
  const [rendered, setRendered] = useState<DraftAttachment[]>(items);
  const [removingIds, setRemovingIds] = useState<Record<string, boolean>>({});
  const collapseTimerRef = useRef<number | null>(null);
  const removeTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (items.length > 0) {
      setRendered(items);
      return;
    }
    if (rendered.length > 0) {
      collapseTimerRef.current = window.setTimeout(() => {
        setRendered([]);
        setRemovingIds({});
        collapseTimerRef.current = null;
      }, 280);
    }
    return () => {
      if (collapseTimerRef.current !== null) {
        window.clearTimeout(collapseTimerRef.current);
      }
    };
  }, [items, rendered.length]);

  useEffect(() => {
    return () => {
      for (const timer of Object.values(removeTimersRef.current)) {
        window.clearTimeout(timer);
      }
    };
  }, []);

  const handleRemove = (id: string) => {
    if (items.length <= 1) {
      onRemove(id);
      return;
    }
    if (removingIds[id]) return;
    setRemovingIds((prev) => ({ ...prev, [id]: true }));
    removeTimersRef.current[id] = window.setTimeout(() => {
      delete removeTimersRef.current[id];
      setRemovingIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      onRemove(id);
    }, 180);
  };

  const isOpen = items.length > 0;
  if (!isOpen && rendered.length === 0) return null;

  return (
    <div className="devx-draft-att-slot" data-open={isOpen ? 'true' : 'false'}>
      <div className="devx-draft-att-slot-inner">
        <div className="devx-draft-att-rail">
          {rendered.map((f) => {
            const isRemoving = Boolean(removingIds[f.id]);
            const cardType = f.isQuote
              ? 'quote'
              : f.isImage || f.isVideo
                ? 'media'
                : 'doc';

            return (
              <div
                key={f.id}
                className={`devx-draft-att-card type-${cardType}${isRemoving ? ' removing' : ''}`}
                title={f.isQuote ? f.quoteText : f.name}
              >
                {f.isImage && f.previewUrl ? (
                  <img src={f.previewUrl} alt={f.name} className="devx-draft-att-thumb" />
                ) : f.isVideo ? (
                  <div className="devx-draft-att-video-wrap">
                    {f.previewUrl ? (
                      <img src={f.previewUrl} alt={f.name} className="devx-draft-att-thumb" />
                    ) : (
                      <div className="devx-draft-att-video-fallback">
                        <IconMovie size={26} stroke={1.6} />
                      </div>
                    )}
                    <span className="devx-draft-att-play-badge" aria-hidden="true">
                      <IconPlayerPlayFilled size={13} />
                    </span>
                    <span className="devx-draft-att-media-tag">
                      {formatDuration(f.durationSec) || 'VIDEO'}
                    </span>
                  </div>
                ) : f.isQuote ? (
                  <div className="devx-draft-att-quote-inner">
                    <span className="devx-draft-att-quote-bar" aria-hidden="true" />
                    <div className="devx-draft-att-quote-body">
                      <div className="devx-draft-att-quote-head">
                        <IconQuote size={12} />
                        <span>DevX</span>
                      </div>
                      <div className="devx-draft-att-quote-text">{f.quoteText}</div>
                    </div>
                  </div>
                ) : (
                  <div className="devx-draft-att-doc-inner">
                    <div className="devx-draft-att-doc-top">
                      <FileTypeIcon name={f.name} size={22} strokeWidth={1.75} />
                    </div>
                    <div className="devx-draft-att-doc-name">{f.name}</div>
                    <div className="devx-draft-att-doc-meta">
                      {fileExtensionLabel(f.name, f.mime)}
                      {f.size > 0 ? ` · ${formatFileSize(f.size)}` : ''}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  className="devx-draft-att-card-rm"
                  onClick={() => handleRemove(f.id)}
                  title={tr(lang, 'Удалить')}
                  aria-label={tr(lang, 'Удалить')}
                >
                  <IconX size={12} stroke={2.4} />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function DropZoneOverlay({ active }: { active: boolean }) {
  const lang = useAppLang();
  return (
    <div className={`devx-drop-overlay${active ? ' active' : ''}`} aria-hidden={!active}>
      <div className="devx-drop-overlay-card">
        <div className="devx-drop-overlay-icon">
          <IconFilePlus size={28} stroke={1.75} />
        </div>
        <div className="devx-drop-overlay-title">{tr(lang, 'Перетащите файлы сюда')}</div>
        <div className="devx-drop-overlay-sub">
          {tr(lang, 'Фото, видео, документы и любые файлы')}
        </div>
      </div>
    </div>
  );
}
