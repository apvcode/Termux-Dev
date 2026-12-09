import { useEffect, useMemo, useRef, useState } from 'react';
import { IconFolder } from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import type { SessionState } from '../../stores/agentStore';

interface ContextBreakdownData {
  limit: number;
  system: number;
  tools: number;
  toolCount: number;
  user: number;
  assistant: number;
  toolResults: number;
  images: number;
  imageCount: number;
  total: number;
  inUse: number;
  compactAt: number;
  free: number;
}

interface UsageData {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  cacheRead?: number;
  cacheWrite?: number;
  totalCost: number;
  estimated?: boolean;
}

interface SessionInfoPayload {
  context?: ContextBreakdownData;
  usage?: UsageData;
}

function fmtTok(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

export function ContextUsagePopover({
  client,
  sessionState,
  folderName,
  ctxPct,
  costLabel,
}: {
  client: DesktopCoreClient;
  sessionState: SessionState;
  folderName: string;
  ctxPct: number;
  costLabel: string;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const [animated, setAnimated] = useState(false);
  const [info, setInfo] = useState<SessionInfoPayload | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleOpen = () => {
    cancelClose();
    setOpen(true);
  };

  const handleClose = () => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
    }, 150);
  };

  useEffect(() => () => cancelClose(), []);

  useEffect(() => {
    let cancelled = false;
    void client
      .call<SessionInfoPayload>('session.info', { s: sessionState.id })
      .then((res) => {
        if (!cancelled && res) setInfo(res);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [client, sessionState.id, sessionState.ctx?.used, sessionState.cost]);

  useEffect(() => {
    if (!open) {
      setAnimated(false);
      return;
    }
    let cancelled = false;
    const raf = window.requestAnimationFrame(() => {
      if (!cancelled) setAnimated(true);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [open]);

  const ctx = info?.context;
  const usage = info?.usage;
  const limit = ctx?.limit || sessionState.ctx?.limit || 100000;
  const totalUsed = ctx?.total ?? sessionState.ctx?.used ?? 0;
  const displayPct = limit > 0 ? Math.min(100, Math.round((totalUsed / limit) * 100)) : ctxPct;

  const segments = useMemo(() => {
    const raw = [
      { key: 'system', label: tr(lang, 'Системный промпт'), value: ctx?.system ?? 0, color: '#60a5fa' },
      {
        key: 'tools',
        label: ctx?.toolCount ? tr(lang, 'Инструменты ({0})', ctx.toolCount) : tr(lang, 'Инструменты'),
        value: ctx?.tools ?? 0,
        color: '#a78bfa',
      },
      { key: 'user', label: tr(lang, 'Запросы пользователя'), value: ctx?.user ?? 0, color: '#34d399' },
      { key: 'assistant', label: tr(lang, 'Ответы ИИ'), value: ctx?.assistant ?? 0, color: '#fbbf24' },
      { key: 'toolResults', label: tr(lang, 'Вывод инструментов'), value: ctx?.toolResults ?? 0, color: '#f472b6' },
      {
        key: 'images',
        label: ctx?.imageCount ? tr(lang, 'Изображения ({0})', ctx.imageCount) : tr(lang, 'Изображения'),
        value: ctx?.images ?? 0,
        color: '#38bdf8',
      },
    ];
    return raw;
  }, [ctx, lang]);

  const radius = 44;
  const circumference = 2 * Math.PI * radius;

  const arcItems = useMemo(() => {
    const nonZero = segments.filter((s) => s.value > 0);
    if (nonZero.length === 0 || limit <= 0) return [];
    // Ensure tiny non-zero slices stay visible on the ring while keeping proportions
    const minSlice = 0.014;
    const rawFracs = nonZero.map((s) => Math.max(s.value / limit, minSlice));
    const sumFracs = rawFracs.reduce((a, b) => a + b, 0);
    const scale = sumFracs > 1 ? 1 / sumFracs : 1;

    let offset = 0;
    return nonZero.map((s, idx) => {
      const frac = rawFracs[idx] * scale;
      const len = frac * circumference;
      const item = {
        ...s,
        len,
        offset,
      };
      offset += len;
      return item;
    });
  }, [segments, limit, circumference]);

  const freeTokens = ctx?.free ?? Math.max(0, limit - totalUsed);

  return (
    <div
      className="devx-agent-status-wrap"
      onMouseEnter={handleOpen}
      onMouseLeave={handleClose}
    >
      <div
        className="devx-topbar-space-pill devx-agent-topbar-pill"
        tabIndex={0}
        onFocus={handleOpen}
        onBlur={handleClose}
      >
        <IconFolder size={13} />
        <span className="devx-agent-topbar-folder">{folderName}</span>
        <span className="devx-agent-topbar-sep" aria-hidden="true">·</span>
        <span className="devx-agent-topbar-metric">{displayPct}%</span>
        <span className="devx-agent-topbar-sep" aria-hidden="true">·</span>
        <span className="devx-agent-topbar-metric">{costLabel}</span>
      </div>

      <div
        className={`devx-ctx-popover${open ? ' open' : ''}`}
        role="dialog"
        aria-label={tr(lang, 'Контекст и статистика сессии')}
      >
        <div className="devx-ctx-pop-head">
          <span className="devx-ctx-pop-title">{tr(lang, 'Контекстное окно')}</span>
          <span className="devx-ctx-pop-sub">
            {fmtTok(totalUsed)} / {fmtTok(limit)}
          </span>
        </div>

        <div className="devx-ctx-pop-main">
          <div className="devx-ctx-donut-wrap">
            <svg viewBox="0 0 110 110" className="devx-ctx-donut-svg" aria-hidden="true">
              <circle
                cx="55"
                cy="55"
                r={radius}
                fill="none"
                stroke="color-mix(in srgb, var(--devx-outline) 55%, transparent)"
                strokeWidth="10"
              />
              <g transform="rotate(-90 55 55)">
                {arcItems.map((seg) => (
                  <circle
                    key={seg.key}
                    cx="55"
                    cy="55"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="10"
                    strokeLinecap="butt"
                    strokeDasharray={`${animated ? seg.len : 0} ${circumference}`}
                    strokeDashoffset={-seg.offset}
                    className="devx-ctx-donut-seg"
                  />
                ))}
              </g>
            </svg>
            <div className="devx-ctx-donut-center">
              <span className="devx-ctx-donut-pct">{displayPct}%</span>
              <span className="devx-ctx-donut-lbl">{tr(lang, 'занято')}</span>
            </div>
          </div>

          <div className="devx-ctx-legend">
            {segments.map((seg) => {
              const pct = limit > 0 ? ((seg.value / limit) * 100).toFixed(1) : '0.0';
              return (
                <div key={seg.key} className={`devx-ctx-legend-row${seg.value === 0 ? ' muted' : ''}`}>
                  <span className="devx-ctx-dot" style={{ background: seg.color }} />
                  <span className="devx-ctx-leg-name">{seg.label}</span>
                  <span className="devx-ctx-leg-val">{fmtTok(seg.value)}</span>
                  <span className="devx-ctx-leg-pct">{pct}%</span>
                </div>
              );
            })}
            <div className="devx-ctx-legend-row muted">
              <span
                className="devx-ctx-dot"
                style={{ background: 'color-mix(in srgb, var(--devx-outline) 80%, transparent)' }}
              />
              <span className="devx-ctx-leg-name">{tr(lang, 'Свободно')}</span>
              <span className="devx-ctx-leg-val">{fmtTok(freeTokens)}</span>
              <span className="devx-ctx-leg-pct">
                {limit > 0 ? ((freeTokens / limit) * 100).toFixed(1) : '0.0'}%
              </span>
            </div>
          </div>
        </div>

        <div className="devx-ctx-pop-divider" />

        <div className="devx-ctx-usage-grid">
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Запросов')}</span>
            <span className="devx-ctx-stat-v">{usage ? usage.requests : '—'}</span>
          </div>
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Отправлено')}</span>
            <span className="devx-ctx-stat-v">{usage ? fmtTok(usage.promptTokens) : '—'}</span>
          </div>
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Получено')}</span>
            <span className="devx-ctx-stat-v">{usage ? fmtTok(usage.completionTokens) : '—'}</span>
          </div>
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Стоимость')}</span>
            <span className="devx-ctx-stat-v">{costLabel}</span>
          </div>
        </div>

        {(usage && ((usage.cacheRead ?? 0) > 0 || (usage.cacheWrite ?? 0) > 0)) && (
          <div className="devx-ctx-cache-row">
            {tr(lang, 'Кэш: чтение {0} · запись {1}', fmtTok(usage.cacheRead ?? 0), fmtTok(usage.cacheWrite ?? 0))}
          </div>
        )}

        <div className="devx-ctx-pop-foot" title={sessionState.cwd}>
          <span>{sessionState.cwd}</span>
          {ctx?.compactAt ? <span> · {tr(lang, 'сжатие при {0}', fmtTok(ctx.compactAt))}</span> : null}
        </div>
      </div>
    </div>
  );
}
