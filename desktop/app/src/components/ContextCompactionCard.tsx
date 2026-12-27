import { memo, useEffect, useRef, useState } from 'react';
import { IconChevronRight, IconMinimize } from '@tabler/icons-react';
import { tr, useAppLang } from '../i18n';
import { MarkdownView } from './MarkdownView';
import { SmoothCollapse } from './SmoothCollapse';

export function formatCompactTokens(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return k >= 10 ? `${Math.round(k)}k` : `${k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(n);
}

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

/** Cubic-bezier(0.4, 0, 0.2, 1) (FastOutSlowInEasing) evaluator. */
function fastOutSlowIn(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  // Approximate cubic-bezier(0.4, 0.0, 0.2, 1.0) via Newton-Raphson on x(u)
  const p1x = 0.4;
  const p2x = 0.2;
  const p1y = 0.0;
  const p2y = 1.0;
  const sampleX = (u: number) => ((1 - 3 * p2x + 3 * p1x) * u + (3 * p2x - 6 * p1x)) * u * u + 3 * p1x * u;
  const sampleDX = (u: number) => (3 * (1 - 3 * p2x + 3 * p1x) * u + 2 * (3 * p2x - 6 * p1x)) * u + 3 * p1x;
  const sampleY = (u: number) => ((1 - 3 * p2y + 3 * p1y) * u + (3 * p2y - 6 * p1y)) * u * u + 3 * p1y * u;
  let u = t;
  for (let i = 0; i < 6; i++) {
    const dx = sampleDX(u);
    if (Math.abs(dx) < 1e-6) break;
    u -= (sampleX(u) - t) / dx;
  }
  u = Math.max(0, Math.min(1, u));
  return sampleY(u);
}

export interface CompactOriginalItem {
  id?: string;
  role: string;
  content: string;
}

export const CompressingCard = memo(function CompressingCard({
  text,
  startedAt,
  count,
  tokens,
  onCancel,
}: {
  text: string;
  startedAt: number;
  count: number;
  tokens: number;
  onCancel: () => void;
}) {
  const lang = useAppLang();
  const [now, setNow] = useState(() => Date.now());
  const previewRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 250);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  useEffect(() => {
    const el = previewRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [text]);

  const seconds = Math.max(0, Math.floor((now - (startedAt || now)) / 1000));
  const hasPreview = text.length > 0;
  const preview = hasPreview ? (text.length > 700 ? '…' : '') + text.slice(-700).trimStart() : '';

  return (
    <div className="devx-compressing-card" role="status" aria-live="polite">
      <div className="devx-compressing-head">
        <IconMinimize size={22} stroke={2} className="devx-compressing-icon" />
        <div className="devx-compressing-head-text">
          <div className="devx-compressing-title">{tr(lang, 'Сжимаю контекст…')}</div>
          <div className="devx-compressing-sub">
            {tokens > 0
              ? tr(lang, 'Читаю сообщений: {0} · около {1} токенов', count, formatCompactTokens(tokens))
              : tr(lang, 'Читаю сообщений: {0}', count)}
          </div>
        </div>
        <div className="devx-compressing-clock">{formatClock(seconds)}</div>
      </div>

      <div className={`devx-compress-collapse${hasPreview ? ' open' : ''}`}>
        <div className="devx-compress-collapse-inner">
          <div className="devx-compressing-preview-wrap">
            <div ref={previewRef} className="devx-compressing-preview">{preview}</div>
            <div className="devx-compressing-chars">
              {tr(lang, 'Записано: {0} символов', text.length)}
            </div>
          </div>
        </div>
      </div>

      <button type="button" className="devx-compressing-cancel" onClick={onCancel}>
        {tr(lang, 'Отменить')}
      </button>
    </div>
  );
});

export interface CompressingCardSlotProps {
  active: boolean;
  text: string;
  startedAt: number;
  count: number;
  tokens: number;
  onCancel: () => void;
}

export const CompressingCardSlot = memo(function CompressingCardSlot({
  active,
  text,
  startedAt,
  count,
  tokens,
  onCancel,
}: CompressingCardSlotProps) {
  const [mounted, setMounted] = useState(active);
  const [open, setOpen] = useState(false);
  const snapshotRef = useRef({ text, startedAt, count, tokens });

  if (active) {
    snapshotRef.current = { text, startedAt, count, tokens };
  }

  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    let exitTimer: number | null = null;
    if (active) {
      setMounted(true);
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setOpen(true);
        });
      });
    } else if (mounted) {
      setOpen(false);
      exitTimer = window.setTimeout(() => {
        setMounted(false);
      }, 280);
    }
    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (exitTimer !== null) window.clearTimeout(exitTimer);
    };
  }, [active, mounted]);

  if (!mounted) return null;
  const shown = active ? { text, startedAt, count, tokens } : snapshotRef.current;

  return (
    <div className={`devx-compress-stage${open ? ' open' : ''}`}>
      <div className="devx-compress-stage-inner">
        <CompressingCard
          text={shown.text}
          startedAt={shown.startedAt}
          count={shown.count}
          tokens={shown.tokens}
          onCancel={onCancel}
        />
      </div>
    </div>
  );
});

export const CompressedContextCard = memo(function CompressedContextCard({
  summary,
  before = 0,
  after = 0,
  seconds = 0,
  summaryCount = 0,
  originals = [],
  fresh = false,
  onSeen,
}: {
  summary: string;
  before?: number;
  after?: number;
  seconds?: number;
  summaryCount?: number;
  originals?: CompactOriginalItem[];
  fresh?: boolean;
  onSeen?: () => void;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [entered, setEntered] = useState(() => !fresh);
  const [shown, setShown] = useState(() => (fresh && before > after ? before : after));

  useEffect(() => {
    if (entered) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [entered]);

  useEffect(() => {
    if (!fresh) {
      setShown(after);
      return;
    }
    if (!(before > after)) {
      setShown(after);
      onSeen?.();
      return;
    }
    setShown(before);
    let raf = 0;
    const delayTimer = window.setTimeout(() => {
      const startTs = performance.now();
      const duration = 1100;
      const step = (ts: number) => {
        const progress = Math.min(1, (ts - startTs) / duration);
        const eased = fastOutSlowIn(progress);
        setShown(before + (after - before) * eased);
        if (progress < 1) {
          raf = window.requestAnimationFrame(step);
        } else {
          setShown(after);
          onSeen?.();
        }
      };
      raf = window.requestAnimationFrame(step);
    }, 350);

    return () => {
      window.clearTimeout(delayTimer);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [fresh, before, after]);

  const msgCount = originals.length > 0 ? originals.length : summaryCount;
  const metaParts: string[] = [];
  if (before > 0 && after > 0) {
    metaParts.push(`≈${formatCompactTokens(before)} → ≈${formatCompactTokens(Math.round(shown))}`);
  }
  if (msgCount > 0) {
    metaParts.push(tr(lang, 'Сообщений: {0}', msgCount));
  }
  if (seconds > 0) {
    metaParts.push(tr(lang, '{0} с', seconds));
  }

  return (
    <div className={`devx-compress-stage${entered ? ' open' : ''}`}>
      <div className="devx-compress-stage-inner">
        <div className={`devx-compressed-card${fresh ? ' fresh' : ''}`}>
      <button
        type="button"
        className="devx-compressed-head"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <IconMinimize size={22} stroke={2} className="devx-compressed-icon" />
        <div className="devx-compressed-head-text">
          <div className="devx-compressed-title">{tr(lang, 'Контекст сжат')}</div>
          {metaParts.length > 0 && (
            <div className="devx-compressed-meta">{metaParts.join(' · ')}</div>
          )}
        </div>
        <IconChevronRight
          size={20}
          stroke={2}
          className={`devx-compressed-chevron${open ? ' open' : ''}`}
        />
      </button>

      <SmoothCollapse
        open={open}
        collapseClassName="devx-compress-collapse"
        innerClassName="devx-compress-collapse-inner"
      >
        <div className="devx-compressed-body">
          <div className="devx-compressed-label">{tr(lang, 'Что получилось')}</div>
          <div className="devx-compressed-summary">
            <MarkdownView text={summary} serif={false} />
          </div>
          {originals.length > 0 && (
            <>
              <button
                type="button"
                className="devx-compressed-originals-toggle"
                aria-expanded={listOpen}
                onClick={() => setListOpen((v) => !v)}
              >
                <span>{tr(lang, 'Что сжато · сообщений: {0}', originals.length)}</span>
                <IconChevronRight
                  size={18}
                  stroke={2}
                  className={`devx-compressed-chevron${listOpen ? ' open' : ''}`}
                />
              </button>
              <SmoothCollapse
                open={listOpen}
                collapseClassName="devx-compress-collapse"
                innerClassName="devx-compress-collapse-inner"
              >
                <div className="devx-compressed-originals">
                  {originals.map((m, idx) => (
                    <div key={m.id || `orig-${idx}`} className="devx-compressed-orig-row">
                      <span className="devx-compressed-orig-role">
                        {m.role === 'user' ? tr(lang, 'Вы') : 'Devx'}
                      </span>
                      <span className="devx-compressed-orig-text">
                        {m.content.replace(/\s+/g, ' ').trim()}
                      </span>
                    </div>
                  ))}
                </div>
              </SmoothCollapse>
            </>
          )}
        </div>
      </SmoothCollapse>
        </div>
      </div>
    </div>
  );
});
