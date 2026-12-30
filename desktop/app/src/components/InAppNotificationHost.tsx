import { useEffect, useState } from 'react';
import { IconDownload, IconX } from '@tabler/icons-react';
import { ModelBrandIcon } from './ModelBrandIcon';
import {
  dismissInAppNotification,
  type InAppNotification,
  subscribeInAppNotifications,
} from '../utils/notify';
import { tr, useAppLang } from '../i18n';

const AUTO_DISMISS_MS = 7000;
const UPDATE_DISMISS_MS = 12000;

function ToastCard({
  item,
  onOpen,
}: {
  item: InAppNotification;
  onOpen?: (item: InAppNotification) => void;
}) {
  const lang = useAppLang();
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (hovered) return;
    const ms = item.mode === 'update' ? UPDATE_DISMISS_MS : AUTO_DISMISS_MS;
    const t = window.setTimeout(() => {
      dismissInAppNotification(item.id);
    }, ms);
    return () => window.clearTimeout(t);
  }, [item.id, item.mode, hovered]);

  const badge =
    item.mode === 'update'
      ? tr(lang, 'Обновление')
      : item.orchestrator
        ? tr(lang, 'Оркестратор')
        : item.mode === 'agent'
          ? tr(lang, 'Агент')
          : tr(lang, 'Чат');

  return (
    <div
      role="status"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => {
        onOpen?.(item);
        dismissInAppNotification(item.id);
      }}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 10,
        width: 320,
        maxWidth: 'calc(100vw - 32px)',
        padding: '11px 12px',
        borderRadius: 14,
        background: 'var(--devx-card, rgba(24, 24, 27, 0.96))',
        border: '1px solid var(--devx-outline, rgba(255, 255, 255, 0.12))',
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.38)',
        color: 'var(--devx-text, #f4f4f5)',
        cursor: onOpen ? 'pointer' : 'default',
        pointerEvents: 'auto',
        backdropFilter: 'blur(16px)',
      }}
    >
      <div
        style={{
          width: 34,
          height: 34,
          borderRadius: 10,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--devx-card-inner, rgba(255, 255, 255, 0.06))',
          border: '1px solid var(--devx-outline, rgba(255, 255, 255, 0.09))',
        }}
      >
        {item.mode === 'update' ? (
          <IconDownload size={18} stroke={1.9} />
        ) : (
          <ModelBrandIcon model={item.model || ''} provider={item.provider || ''} size={19} />
        )}
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {item.title}
          </span>
          <span
            style={{
              fontSize: 10,
              fontWeight: 500,
              letterSpacing: '0.02em',
              padding: '1px 6px',
              borderRadius: 999,
              flexShrink: 0,
              color: 'var(--devx-text-secondary, #a1a1aa)',
              background: 'var(--devx-card-inner, rgba(255, 255, 255, 0.07))',
              border: '1px solid var(--devx-outline, rgba(255, 255, 255, 0.08))',
            }}
          >
            {badge}
          </span>
        </div>
        <div
          style={{
            fontSize: 12,
            lineHeight: 1.38,
            color: 'var(--devx-text-secondary, #a1a1aa)',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {item.body}
        </div>
      </div>

      <button
        type="button"
        aria-label={tr(lang, 'Закрыть')}
        onClick={(e) => {
          e.stopPropagation();
          dismissInAppNotification(item.id);
        }}
        style={{
          border: 'none',
          background: 'transparent',
          color: 'var(--devx-text-secondary, #a1a1aa)',
          cursor: 'pointer',
          padding: 2,
          borderRadius: 6,
          display: 'inline-flex',
          flexShrink: 0,
        }}
      >
        <IconX size={14} />
      </button>
    </div>
  );
}

export function InAppNotificationHost({
  onOpen,
}: {
  onOpen?: (item: InAppNotification) => void;
}) {
  const [items, setItems] = useState<InAppNotification[]>([]);

  useEffect(() => subscribeInAppNotifications(setItems), []);

  if (items.length === 0) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 52,
        right: 16,
        zIndex: 9500,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        pointerEvents: 'none',
      }}
    >
      {items.map((item) => (
        <ToastCard key={item.id} item={item} onOpen={onOpen} />
      ))}
    </div>
  );
}
