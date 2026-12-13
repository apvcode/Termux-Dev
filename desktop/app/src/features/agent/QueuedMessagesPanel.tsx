import { useState } from 'react';
import {
  IconArrowRight,
  IconChevronDown,
  IconPencil,
  IconPhoto,
  IconTrash,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { tr, useAppLang } from '../../i18n';
import { type QueuedMessageItem, useAgentStore } from '../../stores/agentStore';
import type { DraftAttachment } from '../chat/attachments';

function queuedImageToDraft(
  img: QueuedMessageItem['images'][number],
  idx: number,
): DraftAttachment | null {
  if (!img.dataUrl) return null;
  const comma = img.dataUrl.indexOf(',');
  const base64 = comma >= 0 ? img.dataUrl.slice(comma + 1) : '';
  if (!base64) return null;
  const approxBytes = Math.floor((base64.length * 3) / 4);
  return {
    id: `qedit_${Date.now()}_${idx}`,
    name: img.name || `image_${idx + 1}.png`,
    mime: img.mime || 'image/png',
    size: approxBytes,
    dataBase64: base64,
    isImage: true,
    previewUrl: img.dataUrl,
  };
}

export function QueuedMessagesPanel({
  client,
  onEditRestore,
}: {
  client: DesktopCoreClient;
  onEditRestore: (text: string, restoredImages: DraftAttachment[]) => void;
}) {
  const lang = useAppLang();
  const activeSessionId = useAgentStore((s) => s.activeSessionId);
  const queuedMessages = useAgentStore((s) => s.queuedMessages);
  const [collapsed, setCollapsed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [leavingIds, setLeavingIds] = useState<Record<string, boolean>>({});

  if (!activeSessionId || queuedMessages.length === 0) return null;

  const waitRowExit = (id: string) =>
    new Promise<void>((resolve) => {
      setLeavingIds((prev) => ({ ...prev, [id]: true }));
      window.setTimeout(resolve, 160);
    });

  const clearLeaving = (id: string) => {
    setLeavingIds((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleSendNow = async (id: string) => {
    setBusyId(id);
    try {
      await waitRowExit(id);
      await client.call('session.queueSendNow', { s: activeSessionId, id });
    } catch {
      clearLeaving(id);
    } finally {
      setBusyId(null);
    }
  };

  const handleEdit = async (item: QueuedMessageItem) => {
    setBusyId(item.id);
    try {
      await waitRowExit(item.id);
      await client.call('session.queueRemove', { s: activeSessionId, id: item.id });
      const restoredImages = item.images
        .map((img, i) => queuedImageToDraft(img, i))
        .filter((x): x is DraftAttachment => x !== null);
      onEditRestore(item.text, restoredImages);
    } catch {
      clearLeaving(item.id);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await waitRowExit(id);
      await client.call('session.queueRemove', { s: activeSessionId, id });
    } catch {
      clearLeaving(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className={`devx-queue-panel${collapsed ? ' collapsed' : ''}`}>
      <button
        type="button"
        className="devx-queue-head"
        onClick={() => setCollapsed((v) => !v)}
        aria-expanded={!collapsed}
      >
        <div className="devx-queue-head-left">
          <span className="devx-queue-title">{tr(lang, 'Сообщения в очереди')}</span>
          <span className="devx-queue-count">{queuedMessages.length}</span>
          <span className="devx-queue-sub">
            {tr(lang, 'Отправится после завершения работы агента')}
          </span>
        </div>
        <span className={`devx-queue-chevron${collapsed ? ' collapsed' : ''}`} aria-hidden="true">
          <IconChevronDown size={15} stroke={2} />
        </span>
      </button>

      <div className="devx-queue-body-wrap">
        <div className="devx-queue-body-inner">
          <div className="devx-queue-list">
            {queuedMessages.map((q) => {
              const isBusy = busyId === q.id;
              const isLeaving = Boolean(leavingIds[q.id]);
              const hasMedia = q.images.length > 0 || q.files.length > 0;
              return (
                <div key={q.id} className={`devx-queue-row${isLeaving ? ' leaving' : ''}`}>
                  <div className="devx-queue-row-content">
                    {hasMedia && (
                      <div className="devx-queue-attachments">
                        {q.images.map((img, i) =>
                          img.dataUrl ? (
                            <div key={`${q.id}-img-${i}`} className="devx-queue-thumb-wrap" title={img.name}>
                              <img src={img.dataUrl} alt={img.name} className="devx-queue-thumb" />
                            </div>
                          ) : (
                            <span key={`${q.id}-img-${i}`} className="devx-queue-file-chip">
                              <IconPhoto size={12} stroke={1.9} />
                              <span>{img.name}</span>
                            </span>
                          ),
                        )}
                        {q.files.map((fileName, i) => (
                          <span key={`${q.id}-file-${i}`} className="devx-queue-file-chip">
                            <FileTypeIcon name={fileName} size={12} strokeWidth={1.9} />
                            <span>{fileName}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    {q.text && <div className="devx-queue-row-text">{q.text}</div>}
                  </div>

                  <div className="devx-queue-actions">
                    <button
                      type="button"
                      className="devx-queue-act-btn"
                      disabled={isBusy}
                      onClick={() => void handleSendNow(q.id)}
                      title={tr(lang, 'Отправить сейчас')}
                      aria-label={tr(lang, 'Отправить сейчас')}
                    >
                      <IconArrowRight size={14} stroke={2} />
                    </button>
                    <button
                      type="button"
                      className="devx-queue-act-btn"
                      disabled={isBusy}
                      onClick={() => void handleEdit(q)}
                      title={tr(lang, 'Редактировать')}
                      aria-label={tr(lang, 'Редактировать')}
                    >
                      <IconPencil size={13.5} stroke={1.9} />
                    </button>
                    <button
                      type="button"
                      className="devx-queue-act-btn danger"
                      disabled={isBusy}
                      onClick={() => void handleDelete(q.id)}
                      title={tr(lang, 'Удалить')}
                      aria-label={tr(lang, 'Удалить')}
                    >
                      <IconTrash size={13.5} stroke={1.9} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
