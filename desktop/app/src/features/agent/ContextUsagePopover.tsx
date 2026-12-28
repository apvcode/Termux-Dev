import { useEffect, useMemo, useRef, useState } from 'react';
import { IconFolder } from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import type { SessionState } from '../../stores/agentStore';
import {
  formatQuotaReset,
  formatQuotaWindowLabel,
  quotaBarColor,
  type SubscriptionUsageData,
} from '../../utils/subscriptionUsage';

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

function useAnimatedNumber(target: number, active: boolean, durationMs = 560): number {
  const [val, setVal] = useState(0);
  const currentRef = useRef(0);
  const wasActiveRef = useRef(false);

  useEffect(() => {
    if (!active) {
      wasActiveRef.current = false;
      currentRef.current = 0;
      setVal(0);
      return;
    }

    const from = wasActiveRef.current ? currentRef.current : 0;
    wasActiveRef.current = true;

    if (from === target) {
      setVal(target);
      return;
    }

    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = from + (target - from) * eased;
      currentRef.current = next;
      setVal(next);
      if (t < 1) {
        raf = window.requestAnimationFrame(step);
      } else {
        currentRef.current = target;
        setVal(target);
      }
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [target, active, durationMs]);

  return val;
}

function RollingText({ value, className }: { value: string; className?: string }) {
  const chars = Array.from(value);
  let digitOrder = 0;
  const totalDigits = chars.filter((c) => c >= '0' && c <= '9').length;

  return (
    <span className={`devx-odometer${className ? ` ${className}` : ''}`} aria-label={value}>
      {chars.map((ch, idx) => {
        const key = `p${chars.length - 1 - idx}`;
        if (ch >= '0' && ch <= '9') {
          const fromRight = totalDigits - 1 - digitOrder;
          digitOrder += 1;
          const delayMs = Math.min(fromRight, 5) * 26;
          return (
            <span key={key} className="devx-odometer-slot" aria-hidden="true">
              <span
                className="devx-odometer-reel"
                style={{
                  transform: `translateY(${-Number(ch) * 1.25}em)`,
                  transitionDelay: `${delayMs}ms`,
                }}
              >
                <span>0</span>
                <span>1</span>
                <span>2</span>
                <span>3</span>
                <span>4</span>
                <span>5</span>
                <span>6</span>
                <span>7</span>
                <span>8</span>
                <span>9</span>
              </span>
            </span>
          );
        }
        return (
          <span key={key} className="devx-odometer-static" aria-hidden="true">
            {ch}
          </span>
        );
      })}
    </span>
  );
}

function AnimatedStat({
  value,
  active,
  format,
}: {
  value: number;
  active: boolean;
  format: (n: number) => string;
}) {
  const animated = useAnimatedNumber(value, active);
  return <>{format(animated)}</>;
}

function fmtTok(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return Math.round(n).toLocaleString();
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
  const [subUsage, setSubUsage] = useState<Record<string, SubscriptionUsageData>>({});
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
    void client
      .call<{ usage?: Record<string, SubscriptionUsageData> }>('subscriptions.usage', { force: true })
      .then((res) => {
        if (!cancelled && res?.usage) setSubUsage(res.usage);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [open, client]);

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
  const costValue = Number(usage?.totalCost ?? sessionState.cost ?? 0);
  const costEstimated = Boolean(usage?.estimated ?? sessionState.costEstimated);
  const animCacheRead = useAnimatedNumber(usage?.cacheRead ?? 0, open);
  const animCacheWrite = useAnimatedNumber(usage?.cacheWrite ?? 0, open);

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
        <RollingText value={`${displayPct}%`} className="devx-agent-topbar-metric" />
        <span className="devx-agent-topbar-sep" aria-hidden="true">·</span>
        <RollingText value={costLabel} className="devx-agent-topbar-metric" />
      </div>

      <div
        className={`devx-ctx-popover${open ? ' open' : ''}`}
        role="dialog"
        aria-label={tr(lang, 'Контекст и статистика сессии')}
      >
        <div className="devx-ctx-pop-head">
          <span className="devx-ctx-pop-title">{tr(lang, 'Контекстное окно')}</span>
          <span className="devx-ctx-pop-sub">
            <AnimatedStat value={totalUsed} active={open} format={fmtTok} /> / {fmtTok(limit)}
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
              <span className="devx-ctx-donut-pct">
                <AnimatedStat value={displayPct} active={open} format={(n) => `${Math.round(n)}%`} />
              </span>
              <span className="devx-ctx-donut-lbl">{tr(lang, 'занято')}</span>
            </div>
          </div>

          <div className="devx-ctx-legend">
            {segments.map((seg) => {
              const pctNum = limit > 0 ? (seg.value / limit) * 100 : 0;
              return (
                <div key={seg.key} className={`devx-ctx-legend-row${seg.value === 0 ? ' muted' : ''}`}>
                  <span className="devx-ctx-dot" style={{ background: seg.color }} />
                  <span className="devx-ctx-leg-name">{seg.label}</span>
                  <span className="devx-ctx-leg-val">
                    <AnimatedStat value={seg.value} active={open} format={fmtTok} />
                  </span>
                  <span className="devx-ctx-leg-pct">
                    <AnimatedStat value={pctNum} active={open} format={(n) => `${n.toFixed(1)}%`} />
                  </span>
                </div>
              );
            })}
            <div className="devx-ctx-legend-row muted">
              <span
                className="devx-ctx-dot"
                style={{ background: 'color-mix(in srgb, var(--devx-outline) 80%, transparent)' }}
              />
              <span className="devx-ctx-leg-name">{tr(lang, 'Свободно')}</span>
              <span className="devx-ctx-leg-val">
                <AnimatedStat value={freeTokens} active={open} format={fmtTok} />
              </span>
              <span className="devx-ctx-leg-pct">
                <AnimatedStat
                  value={limit > 0 ? (freeTokens / limit) * 100 : 0}
                  active={open}
                  format={(n) => `${n.toFixed(1)}%`}
                />
              </span>
            </div>
          </div>
        </div>

        <div className="devx-ctx-pop-divider" />

        <div className="devx-ctx-usage-grid">
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Запросов')}</span>
            <span className="devx-ctx-stat-v">
              {usage ? <AnimatedStat value={usage.requests} active={open} format={(n) => String(Math.round(n))} /> : '—'}
            </span>
          </div>
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Отправлено')}</span>
            <span className="devx-ctx-stat-v">
              {usage ? <AnimatedStat value={usage.promptTokens} active={open} format={fmtTok} /> : '—'}
            </span>
          </div>
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Получено')}</span>
            <span className="devx-ctx-stat-v">
              {usage ? <AnimatedStat value={usage.completionTokens} active={open} format={fmtTok} /> : '—'}
            </span>
          </div>
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Стоимость')}</span>
            <span className="devx-ctx-stat-v">
              <AnimatedStat
                value={costValue}
                active={open}
                format={(n) => `${costEstimated ? '~' : ''}$${n.toFixed(4)}`}
              />
            </span>
          </div>
        </div>

        {(usage && ((usage.cacheRead ?? 0) > 0 || (usage.cacheWrite ?? 0) > 0)) && (
          <div className="devx-ctx-cache-row">
            {tr(lang, 'Кэш: чтение {0} · запись {1}', fmtTok(animCacheRead), fmtTok(animCacheWrite))}
          </div>
        )}

        {Object.values(subUsage).some((u) => u.groups.length > 0) && (
          <>
            <div className="devx-ctx-pop-divider" />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 0' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--devx-text-secondary)' }}>
                {tr(lang, 'Лимиты подписки')}
              </div>
              {Object.values(subUsage)
                .filter((u) => u.groups.length > 0)
                .flatMap((u) => u.groups.map((g) => ({ pid: u.providerId, group: g })))
                .map(({ pid, group }) => (
                  <div key={`${pid}:${group.name}`} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ fontSize: 11, color: 'var(--devx-text)', opacity: 0.9 }}>{group.name}</div>
                    {group.buckets.map((b) => {
                      const reset = formatQuotaReset(b.resetTime, lang);
                      const barCol = quotaBarColor(b.remainingPercent);
                      return (
                        <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
                          <span style={{ width: 48, color: 'var(--devx-text-secondary)', flexShrink: 0 }}>
                            {formatQuotaWindowLabel(b.window, b.label, lang)}
                          </span>
                          <div
                            style={{
                              flex: 1,
                              height: 4,
                              borderRadius: 99,
                              background: 'color-mix(in srgb, var(--devx-outline) 55%, transparent)',
                              overflow: 'hidden',
                            }}
                          >
                            <div
                              style={{
                                width: `${b.remainingPercent}%`,
                                height: '100%',
                                borderRadius: 99,
                                background: barCol,
                                transition: 'width 0.25s ease',
                              }}
                            />
                          </div>
                          <span
                            style={{
                              width: 34,
                              textAlign: 'right',
                              fontVariantNumeric: 'tabular-nums',
                              color: 'var(--devx-text)',
                              flexShrink: 0,
                            }}
                          >
                            {b.remainingPercent}%
                          </span>
                          {reset && (
                            <span
                              style={{
                                fontSize: 10,
                                color: 'var(--devx-text-secondary)',
                                whiteSpace: 'nowrap',
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {reset}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
            </div>
          </>
        )}

        <div className="devx-ctx-pop-foot" title={sessionState.cwd}>
          <span>{sessionState.cwd}</span>
          {ctx?.compactAt ? <span> · {tr(lang, 'сжатие при {0}', fmtTok(ctx.compactAt))}</span> : null}
        </div>
      </div>
    </div>
  );
}
