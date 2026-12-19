import { useEffect, useMemo, useRef, useState } from 'react';
import { IconFolder } from '@tabler/icons-react';
import { tr, useAppLang } from '../../i18n';
import type { AttachmentRecord, ChatRecord, MessageRecord } from '../../stores/chatStore';

interface ChatContextPopoverProps {
  spaceName: string;
  chat: ChatRecord;
  messages: MessageRecord[];
  attachmentsById: Record<string, AttachmentRecord>;
  modelLimit?: number | null;
  onOpenSpace?: () => void;
}

/** Rough token weight tuned like Android's Tokens.of so Cyrillic is not undercounted 3x. */
function estimateTokens(text: string): number {
  if (!text) return 0;
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else nonAscii++;
  }
  return Math.ceil(ascii / 4 + nonAscii / 1.8);
}

function guessModelLimit(modelId?: string | null): { tokens: number; approximate: boolean } {
  const m = (modelId || '').toLowerCase();
  if (m.includes('gemini')) return { tokens: 1_000_000, approximate: true };
  if (m.includes('claude')) return { tokens: 200_000, approximate: true };
  if (m.includes('gpt-5') || m.includes('gpt-6') || m.includes('o3') || m.includes('o4')) {
    return { tokens: 200_000, approximate: true };
  }
  if (m.includes('deepseek') || m.includes('gpt-4o') || m.includes('gpt-4') || m.includes('qwen')) {
    return { tokens: 128_000, approximate: true };
  }
  return { tokens: 128_000, approximate: true };
}

function fmtTok(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}K`;
  return String(v);
}

function useAnimatedNumber(target: number, active: boolean, durationMs = 460): number {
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
      if (t < 1) raf = window.requestAnimationFrame(step);
      else {
        currentRef.current = target;
        setVal(target);
      }
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [target, active, durationMs]);

  return val;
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
  const v = useAnimatedNumber(value, active);
  return <>{format(v)}</>;
}

export function ChatContextPopover({
  spaceName,
  chat,
  messages,
  attachmentsById,
  modelLimit,
  onOpenSpace,
}: ChatContextPopoverProps) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const [animated, setAnimated] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const handleOpen = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setOpen(true);
  };

  const handleClose = () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => setOpen(false), 120);
  };

  useEffect(() => {
    if (!open) {
      setAnimated(false);
      return;
    }
    const id = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => setAnimated(true));
    });
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  const stats = useMemo(() => {
    const cutIdx = chat.summaryUpTo ? messages.findIndex((m) => m.id === chat.summaryUpTo) : -1;
    const activeSlice = chat.summary && cutIdx >= 0 ? messages.slice(cutIdx + 1) : messages;

    let userTok = 0;
    let assistantTok = 0;
    let fileTok = 0;
    let requests = 0;
    let sentTotal = 0;
    let receivedTotal = 0;
    let lastProviderUsed = 0;

    for (const m of messages) {
      if (m.role === 'assistant') {
        requests += 1;
        const pIn = m.usage?.promptTokens ?? 0;
        const pOut = m.usage?.completionTokens ?? 0;
        if (pIn > 0 || pOut > 0) {
          sentTotal += pIn;
          receivedTotal += pOut;
          lastProviderUsed = pIn + pOut;
        }
      }
    }

    for (const m of activeSlice) {
      if (m.role === 'user') userTok += estimateTokens(m.content || '');
      else if (m.role === 'assistant') {
        assistantTok += estimateTokens(m.content || '');
        if (m.reasoning?.text) assistantTok += estimateTokens(m.reasoning.text);
      }
      for (const aid of m.attachmentIds || []) {
        const a = attachmentsById[aid];
        if (!a) continue;
        if (a.kind === 'image') fileTok += 1100;
        else if (a.kind === 'pdf') fileTok += Math.min(8000, Math.max(400, Math.round(a.size / 18)));
        else fileTok += Math.min(6000, Math.max(120, Math.round(a.size / 5)));
      }
    }

    const baseSystem = 1200; // base system prompt + space instructions rough floor
    const summaryTok = chat.summary && cutIdx >= 0 ? estimateTokens(chat.summary) : 0;
    const systemTok = baseSystem + summaryTok;
    const estimatedTotal = systemTok + userTok + assistantTok + fileTok;

    const exact = lastProviderUsed > 0;
    const totalUsed = exact ? lastProviderUsed : estimatedTotal;
    const limitInfo =
      typeof modelLimit === 'number' && modelLimit >= 1024
        ? { tokens: modelLimit, approximate: false }
        : guessModelLimit(chat.model?.model);

    // Keep legend segments consistent with totalUsed when provider reported exact promptTokens
    const scale = exact && estimatedTotal > 0 ? totalUsed / estimatedTotal : 1;
    const segSystem = Math.round(systemTok * scale);
    const segUser = Math.round(userTok * scale);
    const segAssistant = Math.round(assistantTok * scale);
    const segFiles = Math.round(fileTok * scale);

    return {
      limit: limitInfo.tokens,
      limitApprox: limitInfo.approximate,
      totalUsed,
      free: Math.max(0, limitInfo.tokens - totalUsed),
      exact,
      compacted: Boolean(chat.summary && cutIdx >= 0),
      requests,
      sentTotal,
      receivedTotal,
      hasUsage: sentTotal > 0 || receivedTotal > 0,
      segments: [
        { key: 'system', label: tr(lang, 'Система'), value: segSystem, color: '#8b5cf6' },
        { key: 'user', label: tr(lang, 'Пользователь'), value: segUser, color: '#3b82f6' },
        { key: 'assistant', label: tr(lang, 'Ассистент'), value: segAssistant, color: '#10b981' },
        { key: 'files', label: tr(lang, 'Файлы'), value: segFiles, color: '#f59e0b' },
      ],
    };
  }, [attachmentsById, chat.model?.model, chat.summary, chat.summaryUpTo, lang, messages, modelLimit]);

  const rawPct = stats.limit > 0 ? (stats.totalUsed / stats.limit) * 100 : 0;
  const pctLabel = rawPct > 0 && rawPct < 1 ? '<1%' : `${Math.round(rawPct)}%`;
  const radius = 44;
  const circumference = 2 * Math.PI * radius;

  const arcItems = useMemo(() => {
    const nonZero = stats.segments.filter((s) => s.value > 0);
    if (nonZero.length === 0 || stats.limit <= 0) return [];
    const minSlice = 0.014;
    const rawFracs = nonZero.map((s) => Math.max(s.value / stats.limit, minSlice));
    const sumFracs = rawFracs.reduce((a, b) => a + b, 0);
    const scale = sumFracs > 1 ? 1 / sumFracs : 1;
    let offset = 0;
    return nonZero.map((s, idx) => {
      const len = rawFracs[idx] * scale * circumference;
      const item = { ...s, len, offset };
      offset += len;
      return item;
    });
  }, [stats.segments, stats.limit, circumference]);

  return (
    <div
      className="devx-agent-status-wrap"
      onMouseEnter={handleOpen}
      onMouseLeave={handleClose}
    >
      {onOpenSpace ? (
        <button
          type="button"
          className="devx-topbar-space-pill is-clickable"
          onClick={onOpenSpace}
          onFocus={handleOpen}
          onBlur={handleClose}
          title={spaceName}
        >
          <IconFolder size={13} />
          <span>{spaceName}</span>
        </button>
      ) : (
        <div
          className="devx-topbar-space-pill"
          tabIndex={0}
          onFocus={handleOpen}
          onBlur={handleClose}
        >
          <IconFolder size={13} />
          <span>{spaceName}</span>
        </div>
      )}

      <div
        className={`devx-ctx-popover${open ? ' open' : ''}`}
        role="dialog"
        aria-label={tr(lang, 'Заполнение контекста')}
      >
        <div className="devx-ctx-pop-head">
          <span className="devx-ctx-pop-title">{tr(lang, 'Контекстное окно')}</span>
          <span className="devx-ctx-pop-sub">
            {stats.exact ? '' : '≈ '}
            <AnimatedStat value={stats.totalUsed} active={open} format={fmtTok} /> /{' '}
            {stats.limitApprox ? '~' : ''}
            {fmtTok(stats.limit)}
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
              <span className="devx-ctx-donut-pct">{pctLabel}</span>
              <span className="devx-ctx-donut-lbl">{tr(lang, 'занято')}</span>
            </div>
          </div>

          <div className="devx-ctx-legend">
            {stats.segments.map((seg) => {
              const pctNum = stats.limit > 0 ? (seg.value / stats.limit) * 100 : 0;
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
                <AnimatedStat value={stats.free} active={open} format={fmtTok} />
              </span>
              <span className="devx-ctx-leg-pct">
                <AnimatedStat
                  value={stats.limit > 0 ? (stats.free / stats.limit) * 100 : 0}
                  active={open}
                  format={(n) => `${n.toFixed(1)}%`}
                />
              </span>
            </div>
          </div>
        </div>

        <div className="devx-ctx-pop-divider" />

        <div className="devx-ctx-usage-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Запросов')}</span>
            <span className="devx-ctx-stat-v">
              <AnimatedStat value={stats.requests} active={open} format={(n) => String(Math.round(n))} />
            </span>
          </div>
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Отправлено')}</span>
            <span className="devx-ctx-stat-v">
              {stats.hasUsage ? <AnimatedStat value={stats.sentTotal} active={open} format={fmtTok} /> : '—'}
            </span>
          </div>
          <div className="devx-ctx-stat">
            <span className="devx-ctx-stat-k">{tr(lang, 'Получено')}</span>
            <span className="devx-ctx-stat-v">
              {stats.hasUsage ? <AnimatedStat value={stats.receivedTotal} active={open} format={fmtTok} /> : '—'}
            </span>
          </div>
        </div>

        <div className="devx-ctx-pop-foot">
          <span>
            {stats.exact ? tr(lang, 'По данным провайдера') : tr(lang, 'Примерная оценка')}
          </span>
          {stats.compacted ? <span> · {tr(lang, 'чат сжат')}</span> : null}
        </div>
      </div>
    </div>
  );
}
