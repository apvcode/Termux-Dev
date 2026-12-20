import React, { useEffect, useMemo, useState } from 'react';
import {
  IconApps,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconCopy,
  IconDownload,
  IconExternalLink,
  IconEye,
  IconFileCode,
  IconMail,
  IconMapPin,
  IconMaximize,
  IconPhone,
  IconPhoto,
  IconPlayerPause,
  IconPlayerPlay,
  IconQuote,
  IconRotateClockwise,
  IconShoppingBag,
  IconStarFilled,
  IconSun,
  IconWorld,
  IconX,
} from '@tabler/icons-react';
import { getActiveCoreClient } from '../../api/coreClient';
import { claimFreshImageReveal, useChatStore } from '../../stores/chatStore';
import { HalftoneCardStatus, HalftoneImageCard } from '../HalftoneImageCard';
import { formatFileSize } from '../../features/chat/attachments';
import { tr, useAppLang } from '../../i18n';
import { FileTypeIcon } from '../FileTypeIcon';
import { resolveDevxColor } from './InlineRichText';
import { buildCsvFromRows, buildMarkdownTable, downloadCsvFile } from './tableExport';

export function safeParseBlockJson(raw: string): any | null {
  try {
    return JSON.parse(raw.trim());
  } catch {
    return null;
  }
}

export type MarkdownRenderer = (text: string) => React.ReactNode;

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

export function DevxTimelineBlock({ data }: { data: any }) {
  const items: any[] = Array.isArray(data?.items) ? data.items : [];
  if (items.length === 0) return null;
  return (
    <div className="devx-rich-card">
      {data.title && <div className="devx-rich-card-title">{data.title}</div>}
      <div className="devx-timeline-list">
        {items.map((it, idx) => {
          const col = resolveDevxColor(it.color, 'var(--devx-accent)');
          return (
            <div key={idx} className="devx-timeline-item">
              <div className="devx-timeline-rail">
                <span className="devx-timeline-dot" style={{ backgroundColor: col }} />
                {idx < items.length - 1 && <span className="devx-timeline-line" />}
              </div>
              <div className="devx-timeline-body">
                {it.date && (
                  <span
                    className="devx-timeline-date"
                    style={{ borderColor: `color-mix(in srgb, ${col} 35%, transparent)`, color: col }}
                  >
                    {it.date}
                  </span>
                )}
                {it.title && <div className="devx-timeline-heading">{it.title}</div>}
                {it.body && <div className="devx-timeline-text">{it.body}</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DevxCompareBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const left = data?.left ?? (Array.isArray(data?.pros) ? { title: tr(lang, 'Плюсы'), color: 'green', items: data.pros } : null);
  const right = data?.right ?? (Array.isArray(data?.cons) ? { title: tr(lang, 'Минусы'), color: 'red', items: data.cons } : null);
  if (!left && !right) return null;
  const renderCol = (col: any, fallbackColor: string) => {
    if (!col) return null;
    const accent = resolveDevxColor(col.color, fallbackColor);
    const items: string[] = Array.isArray(col.items) ? col.items : [];
    return (
      <div className="devx-compare-col" style={{ borderColor: `color-mix(in srgb, ${accent} 32%, var(--devx-outline))` }}>
        {col.title && (
          <div className="devx-compare-col-title" style={{ color: accent }}>
            {col.title}
          </div>
        )}
        <ul className="devx-compare-list">
          {items.map((item, i) => (
            <li key={i}>{String(item)}</li>
          ))}
        </ul>
      </div>
    );
  };
  return (
    <div className="devx-rich-card">
      {data.title && <div className="devx-rich-card-title">{data.title}</div>}
      <div className="devx-compare-grid">
        {renderCol(left, '#4ADE80')}
        {renderCol(right, '#F87171')}
      </div>
    </div>
  );
}

export function DevxBarsBlock({ data }: { data: any }) {
  const items: any[] = Array.isArray(data?.items) ? data.items : [];
  if (items.length === 0) return null;
  return (
    <div className="devx-rich-card">
      {data.title && <div className="devx-rich-card-title">{data.title}</div>}
      <div className="devx-bars-list">
        {items.map((it, idx) => {
          const val = Number(it.value ?? 0);
          const max = Math.max(Number(it.max ?? 100) || 100, val || 1);
          const pct = Math.max(0, Math.min(100, (val / max) * 100));
          const col = resolveDevxColor(it.color, '#60A5FA');
          return (
            <div key={idx} className="devx-bars-row">
              <div className="devx-bars-top">
                <span>{it.label}</span>
                <span className="devx-bars-val">
                  {val}
                  {it.unit ? ` ${it.unit}` : ''}
                </span>
              </div>
              <div className="devx-bars-track">
                <div className="devx-bars-fill" style={{ width: `${pct}%`, backgroundColor: col }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DevxCollapseBlock({
  data,
  renderMd,
}: {
  data: any;
  renderMd: MarkdownRenderer;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(Boolean(data?.open));
  return (
    <div className="devx-rich-card devx-collapse-card">
      <button type="button" className="devx-collapse-head" onClick={() => setOpen((v) => !v)}>
        <span>{data?.title || tr(lang, 'Подробнее')}</span>
        {open ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
      </button>
      {open && data?.body && <div className="devx-collapse-body">{renderMd(String(data.body))}</div>}
    </div>
  );
}

export function DevxQuoteBlock({ data }: { data: any }) {
  return (
    <div className="devx-rich-quote">
      <IconQuote size={18} className="devx-rich-quote-icon" />
      <div className="devx-rich-quote-body">
        <div className="devx-rich-quote-text">{String(data?.text ?? '')}</div>
        {(data?.author || data?.source) && (
          <div className="devx-rich-quote-attr">
            {[data?.author, data?.source].filter(Boolean).join(' · ')}
          </div>
        )}
      </div>
    </div>
  );
}

export function DevxReplyBlock({
  data,
  onSend,
}: {
  data: any;
  onSend?: (text: string) => void;
}) {
  const items: string[] = Array.isArray(data)
    ? data.map(String).filter(Boolean)
    : Array.isArray(data?.replies)
      ? data.replies.map(String).filter(Boolean)
      : [];
  const [picked, setPicked] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <div className="devx-reply-chips">
      {items.map((label, i) => (
        <button
          key={i}
          type="button"
          className={`devx-reply-chip${picked === label ? ' picked' : ''}`}
          disabled={picked !== null}
          onClick={() => {
            setPicked(label);
            onSend?.(label);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function DevxChecklistBlock({ raw, data }: { raw: string; data: any }) {
  const parsedItems: Array<{ label: string; done: boolean }> = Array.isArray(data?.items)
    ? data.items.map((it: any) =>
        typeof it === 'string'
          ? { label: it, done: false }
          : { label: String(it?.label ?? it?.text ?? ''), done: Boolean(it?.done) },
      )
    : [];
  const storageKey = useMemo(() => {
    let h = 0;
    for (let i = 0; i < raw.length; i++) h = (Math.imul(31, h) + raw.charCodeAt(i)) | 0;
    return `devx.checklist.${h}`;
  }, [raw]);

  const [checked, setChecked] = useState<Record<number, boolean>>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) return JSON.parse(saved);
    } catch {}
    const init: Record<number, boolean> = {};
    parsedItems.forEach((it, idx) => {
      if (it.done) init[idx] = true;
    });
    return init;
  });

  const toggle = (idx: number) => {
    setChecked((prev) => {
      const next = { ...prev, [idx]: !prev[idx] };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  if (parsedItems.length === 0) return null;
  return (
    <div className="devx-rich-card">
      {data?.title && <div className="devx-rich-card-title">{data.title}</div>}
      <div className="devx-checklist">
        {parsedItems.map((item, idx) => {
          const on = Boolean(checked[idx]);
          return (
            <button key={idx} type="button" className={`devx-check-row${on ? ' checked' : ''}`} onClick={() => toggle(idx)}>
              <span className="devx-check-box">{on && <IconCheck size={12} stroke={2.6} />}</span>
              <span className="devx-check-label">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DevxTableBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const [copied, setCopied] = useState(false);
  const [exported, setExported] = useState(false);
  const cols: string[] = Array.isArray(data?.columns) ? data.columns.map(String) : [];
  const rows: any[][] = Array.isArray(data?.rows) ? data.rows : [];
  const highlightSet = new Set<number>(Array.isArray(data?.highlight) ? data.highlight : []);

  const bestCells = useMemo(() => {
    const winners = new Set<string>();
    const bestSpecs: Array<{ column: number; mode: 'max' | 'min' }> = Array.isArray(data?.best) ? data.best : [];
    for (const spec of bestSpecs) {
      let bestVal: number | null = null;
      let bestIdx = -1;
      rows.forEach((row, rIdx) => {
        const num = parseFloat(String(row?.[spec.column] ?? '').replace(/[^\d.-]/g, ''));
        if (!Number.isFinite(num)) return;
        if (bestVal === null || (spec.mode === 'min' ? num < bestVal : num > bestVal)) {
          bestVal = num;
          bestIdx = rIdx;
        }
      });
      if (bestIdx >= 0) winners.add(`${bestIdx}:${spec.column}`);
    }
    return winners;
  }, [data?.best, rows]);

  if (cols.length === 0 || rows.length === 0) return null;

  const stringRows = rows.map((r) => cols.map((_, i) => String(r?.[i] ?? '')));

  const copyTable = () => {
    const md = buildMarkdownTable(cols, stringRows);
    if (!md) return;
    void navigator.clipboard?.writeText(md).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  const exportCsv = () => {
    const csv = buildCsvFromRows(cols, stringRows);
    downloadCsvFile(`devx-table-${Date.now()}.csv`, csv);
    setExported(true);
    window.setTimeout(() => setExported(false), 1500);
  };

  return (
    <div className="devx-md-table-card">
      <div className="devx-md-table-header">
        <span className="devx-md-table-title">{data?.title || tr(lang, 'Таблица')}</span>
        <div className="devx-md-table-actions">
          <button type="button" className="devx-copy-btn" onClick={copyTable} title={tr(lang, 'Копировать')}>
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            <span>{copied ? tr(lang, 'Скопировано') : tr(lang, 'Копировать')}</span>
          </button>
          <button type="button" className="devx-copy-btn" onClick={exportCsv} title={tr(lang, 'Экспорт CSV')}>
            {exported ? <IconCheck size={14} /> : <IconDownload size={14} />}
            <span>{exported ? tr(lang, 'Экспортировано') : tr(lang, 'Экспорт CSV')}</span>
          </button>
        </div>
      </div>
      <div className="devx-md-table-scroll">
        <table className="devx-rich-table">
          <thead>
            <tr>
              {cols.map((c, i) => (
                <th key={i}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className={highlightSet.has(rIdx) ? 'highlighted' : ''}>
                {cols.map((_, cIdx) => {
                  const isBest = bestCells.has(`${rIdx}:${cIdx}`);
                  return (
                    <td key={cIdx} className={isBest ? 'best-cell' : ''}>
                      <span>{String(row?.[cIdx] ?? '')}</span>
                      {isBest && <span className="devx-best-dot">★</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function weatherIconLabel(lang: ReturnType<typeof useAppLang>, code: number): string {
  if (code === 0) return tr(lang, 'Ясно');
  if (code <= 2) return tr(lang, 'Малооблачно');
  if (code <= 3) return tr(lang, 'Пасмурно');
  if (code === 45 || code === 48) return tr(lang, 'Туман');
  if (code >= 51 && code <= 67) return tr(lang, 'Дождь');
  if (code >= 71 && code <= 77) return tr(lang, 'Снег');
  if (code >= 80 && code <= 82) return tr(lang, 'Ливень');
  if (code >= 95) return tr(lang, 'Гроза');
  return tr(lang, 'Облачно');
}

export function DevxWeatherBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const [live, setLive] = useState<any>(data?.now ? data : null);

  useEffect(() => {
    if (data?.now || typeof data?.lat !== 'number' || typeof data?.lon !== 'number') return;
    let cancelled = false;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${data.lat}&longitude=${data.lon}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=5`;
    fetch(url)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled || !j?.current) return;
        const days = Array.isArray(j?.daily?.time)
          ? j.daily.time.map((t: string, idx: number) => ({
              label: t.slice(5),
              min: Math.round(j.daily.temperature_2m_min?.[idx] ?? 0),
              max: Math.round(j.daily.temperature_2m_max?.[idx] ?? 0),
              code: Number(j.daily.weather_code?.[idx] ?? 0),
              rain: j.daily.precipitation_probability_max?.[idx],
            }))
          : [];
        setLive({
          place: data.place,
          now: {
            temp: Math.round(j.current.temperature_2m),
            feels: Math.round(j.current.apparent_temperature),
            code: Number(j.current.weather_code ?? 0),
            wind: Math.round(j.current.wind_speed_10m ?? 0),
          },
          days,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [data]);

  const w = live || data;
  const now = w?.now;
  const days: any[] = Array.isArray(w?.days) ? w.days : [];
  return (
    <div className="devx-rich-card devx-weather-card">
      <div className="devx-weather-head">
        <div>
          <div className="devx-rich-card-title" style={{ marginBottom: 2 }}>
            {w?.place || tr(lang, 'Погода')}
          </div>
          {now && <div className="devx-session-meta">{weatherIconLabel(lang, Number(now.code ?? 0))}</div>}
        </div>
        {now ? (
          <div className="devx-weather-temp-wrap">
            <IconSun size={22} />
            <span className="devx-weather-temp">{now.temp}°</span>
          </div>
        ) : (
          <div className="devx-session-meta">{tr(lang, 'Загрузка…')}</div>
        )}
      </div>
      {now && (
        <div className="devx-session-meta" style={{ marginTop: 4 }}>
          {tr(lang, 'Ощущается как {0}° · Ветер {1} м/с', now.feels, now.wind)}
        </div>
      )}
      {days.length > 0 && (
        <div className="devx-weather-days">
          {days.map((d, i) => (
            <div key={i} className="devx-weather-day">
              <span>{d.label}</span>
              <span>{weatherIconLabel(lang, Number(d.code ?? 0))}</span>
              <span>
                {d.min}° / {d.max}°
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function DevxTimerBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const isStopwatch = data?.kind === 'stopwatch';
  const totalSec = isStopwatch
    ? 0
    : Math.max(1, Math.round(Number(data?.seconds ?? Number(data?.minutes ?? 5) * 60)));
  const [sec, setSec] = useState(totalSec);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setSec((prev) => {
        if (isStopwatch) return prev + 1;
        if (prev <= 1) {
          setRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, isStopwatch]);

  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  const formatted = `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;

  return (
    <div className="devx-rich-card devx-timer-card">
      <div className="devx-timer-left">
        <IconClock size={18} />
        <div>
          <div className="devx-rich-card-title" style={{ marginBottom: 0 }}>
            {data?.title || (isStopwatch ? tr(lang, 'Секундомер') : tr(lang, 'Таймер'))}
          </div>
          {!isStopwatch && sec === 0 && <div className="devx-session-meta">{tr(lang, 'Время вышло')}</div>}
        </div>
      </div>
      <div className="devx-timer-right">
        <span className="devx-timer-clock">{formatted}</span>
        <button type="button" className="devx-ghost-pill" onClick={() => setRunning((r) => !r)}>
          {running ? <IconPlayerPause size={14} /> : <IconPlayerPlay size={14} />}
        </button>
        <button
          type="button"
          className="devx-ghost-pill"
          onClick={() => {
            setRunning(false);
            setSec(totalSec);
          }}
        >
          <IconRotateClockwise size={14} />
        </button>
      </div>
    </div>
  );
}

export function DevxContactBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const [copied, setCopied] = useState(false);
  const summary = [data?.name, data?.phone, data?.email, data?.address].filter(Boolean).join('\n');
  return (
    <div className="devx-rich-card">
      <div className="devx-rich-card-title">{data?.name || tr(lang, 'Контакт')}</div>
      {data?.note && <div className="devx-session-meta" style={{ marginBottom: 8 }}>{data.note}</div>}
      <div className="devx-contact-rows">
        {data?.phone && (
          <a href={`tel:${data.phone}`} className="devx-contact-row">
            <IconPhone size={15} />
            <span>{data.phone}</span>
          </a>
        )}
        {data?.email && (
          <a href={`mailto:${data.email}`} className="devx-contact-row">
            <IconMail size={15} />
            <span>{data.email}</span>
          </a>
        )}
        {data?.address && (
          <div className="devx-contact-row">
            <IconMapPin size={15} />
            <span>{data.address}</span>
          </div>
        )}
      </div>
      <div style={{ marginTop: 10 }}>
        <button
          type="button"
          className="devx-ghost-pill"
          onClick={() => {
            void navigator.clipboard?.writeText(summary).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1400);
            });
          }}
        >
          {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          <span>{copied ? tr(lang, 'Скопировано') : tr(lang, 'Копировать')}</span>
        </button>
      </div>
    </div>
  );
}

const linkPreviewMemoryCache = new Map<
  string,
  { title: string; description: string; image: string | null; host: string } | null
>();

export function DevxLinkBlock({ data }: { data: any }) {
  const url = String(data?.url ?? '').trim();
  const [preview, setPreview] = useState<{
    title: string;
    description: string;
    image: string | null;
    host: string;
  } | null>(() => (url && linkPreviewMemoryCache.has(url) ? linkPreviewMemoryCache.get(url) ?? null : null));

  useEffect(() => {
    if (!url || linkPreviewMemoryCache.has(url)) return;
    const client = getActiveCoreClient();
    if (!client) return;
    let alive = true;
    void client
      .call<{ preview?: { title: string; description: string; image: string | null; host: string } | null }>(
        'link.preview',
        { url },
      )
      .then((res) => {
        const p = res?.preview ?? null;
        linkPreviewMemoryCache.set(url, p);
        if (alive) setPreview(p);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [url]);

  if (!url) return null;
  const host = preview?.host || extractDomain(url);
  const title = preview?.title || data?.title || host;
  const description = preview?.description || data?.description || '';

  return (
    <a href={url} target="_blank" rel="noreferrer noopener" className="devx-rich-card devx-link-card-rich">
      {preview?.image && (
        <div className="devx-link-banner">
          <img src={preview.image} alt={title} loading="lazy" />
        </div>
      )}
      <div className="devx-link-body">
        <div className="devx-link-host-row">
          <IconWorld size={14} />
          <span>{host}</span>
          <IconExternalLink size={14} style={{ marginLeft: 'auto', opacity: 0.6 }} />
        </div>
        <div className="devx-link-title">{title}</div>
        {description ? (
          <div className="devx-link-desc">{description}</div>
        ) : (
          <div className="devx-link-url">{url}</div>
        )}
      </div>
    </a>
  );
}

export function DevxAppsBlock({ data }: { data: any }) {
  const ids: string[] = Array.isArray(data?.ids) ? data.ids.map(String) : [];
  const store = String(data?.store ?? 'google_play');
  if (ids.length === 0) return null;
  return (
    <div className="devx-rich-grid">
      {ids.map((id) => {
        const href =
          store === 'f_droid'
            ? `https://f-droid.org/packages/${encodeURIComponent(id)}/`
            : `https://play.google.com/store/apps/details?id=${encodeURIComponent(id)}`;
        return (
          <a key={id} href={href} target="_blank" rel="noreferrer noopener" className="devx-rich-card devx-app-card">
            <IconApps size={18} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="devx-rich-card-title" style={{ marginBottom: 2 }}>{id}</div>
              <div className="devx-session-meta">{store === 'f_droid' ? 'F-Droid' : 'Google Play'}</div>
            </div>
            <IconExternalLink size={15} />
          </a>
        );
      })}
    </div>
  );
}

export function DevxShopBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const products: any[] = Array.isArray(data?.products) ? data.products : [];
  if (products.length === 0) return null;
  return (
    <div className="devx-shop-grid">
      {products.slice(0, 6).map((p, idx) => {
        const url = String(p.url ?? '');
        const host = url ? extractDomain(url) : '';
        return (
          <div key={idx} className="devx-rich-card devx-shop-card">
            {p.image && (
              <div className="devx-shop-thumb">
                <img src={p.image} alt={p.title || ''} loading="lazy" />
              </div>
            )}
            <div className="devx-shop-body">
              {host && <div className="devx-shop-host"><IconShoppingBag size={12} /><span>{host}</span></div>}
              <div className="devx-shop-title">{p.title}</div>
              <div className="devx-shop-meta">
                {p.price && <span className="devx-shop-price">{p.price}</span>}
                {p.rating && (
                  <span className="devx-shop-rating">
                    <IconStarFilled size={12} />
                    <span>{p.rating}</span>
                    {p.reviews ? <span className="devx-session-meta">({p.reviews})</span> : null}
                  </span>
                )}
              </div>
              {p.note && <div className="devx-session-meta">{p.note}</div>}
              {url && (
                <a href={url} target="_blank" rel="noreferrer noopener" className="devx-ghost-pill devx-shop-open">
                  <span>{tr(lang, 'Открыть')}</span>
                  <IconExternalLink size={13} />
                </a>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const artifactDataUrlCache = new Map<string, { dataUrl: string; name?: string }>();
const artifactPreloadInflight = new Set<string>();

export function preloadArtifactImage(artifactId: string, blobHash?: string, mime?: string): void {
  if (!artifactId || !blobHash || artifactDataUrlCache.has(artifactId) || artifactPreloadInflight.has(artifactId)) {
    return;
  }
  const client = getActiveCoreClient();
  if (!client) return;
  artifactPreloadInflight.add(artifactId);
  void client
    .call<{ dataUrl?: string }>('blob.get', {
      hash: blobHash,
      mime: mime || 'image/png',
    })
    .then((blob) => {
      if (blob?.dataUrl) {
        artifactDataUrlCache.set(artifactId, { dataUrl: blob.dataUrl });
      }
    })
    .catch(() => {})
    .finally(() => {
      artifactPreloadInflight.delete(artifactId);
    });
}

export interface RawImageItem {
  src?: string;
  status?: string;
  jobId?: string;
  caption?: string;
  model?: string;
  width?: number;
  height?: number;
  aspectRatio?: string;
  error?: string;
  sourceUrl?: string;
  source?: string;
  pageUrl?: string;
  link?: string;
  sourceTitle?: string;
  site?: string;
  credit?: string;
  author?: string;
}

export interface ZoomImagePayload {
  src: string;
  caption?: string;
  sourceUrl?: string;
  sourceTitle?: string;
}

function resolvePhotoSource(item: RawImageItem): { sourceUrl?: string; sourceLabel?: string } {
  const rawLink = (item.sourceUrl || item.pageUrl || item.link || (item.source && /^https?:\/\//i.test(item.source) ? item.source : '') || '').trim();
  const sourceUrl = /^https?:\/\//i.test(rawLink) ? rawLink : undefined;
  const fallbackHref = sourceUrl || (item.src && /^https?:\/\//i.test(item.src) ? item.src : undefined);
  const explicitLabel = (item.sourceTitle || item.site || item.credit || item.author || (item.source && !/^https?:\/\//i.test(item.source) ? item.source : '') || '').trim();
  const sourceLabel = explicitLabel || (fallbackHref ? extractDomain(fallbackHref) : undefined);
  return { sourceUrl: fallbackHref, sourceLabel };
}

export function WebPhotoLightbox({
  payload,
  onClose,
}: {
  payload: ZoomImagePayload | null;
  onClose: () => void;
}) {
  const lang = useAppLang();
  useEffect(() => {
    if (!payload) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [payload, onClose]);

  if (!payload) return null;
  const targetUrl = payload.sourceUrl || payload.src;
  const label = payload.sourceTitle || (targetUrl ? extractDomain(targetUrl) : '');

  return (
    <div className="devx-img-lightbox" onClick={onClose} role="dialog" aria-modal="true">
      <div className="devx-img-lightbox-top" onClick={(e) => e.stopPropagation()}>
        {targetUrl && /^https?:\/\//i.test(targetUrl) && (
          <a
            className="devx-img-lightbox-btn"
            href={targetUrl}
            target="_blank"
            rel="noreferrer noopener"
            title={tr(lang, 'Открыть источник')}
          >
            <IconExternalLink size={16} />
            <span>{label || tr(lang, 'Источник')}</span>
          </a>
        )}
        <button
          type="button"
          className="devx-img-lightbox-close"
          onClick={onClose}
          aria-label={tr(lang, 'Закрыть')}
        >
          <IconX size={18} />
        </button>
      </div>
      <div className="devx-img-lightbox-body" onClick={(e) => e.stopPropagation()}>
        <img src={payload.src} alt={payload.caption || ''} referrerPolicy="no-referrer" />
        {(payload.caption || label) && (
          <div className="devx-img-lightbox-caption">
            {payload.caption && <span>{payload.caption}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

export function WebPhotoCard({
  item,
  single = true,
  onZoom,
}: {
  item: RawImageItem;
  single?: boolean;
  onZoom?: (payload: ZoomImagePayload) => void;
}) {
  const lang = useAppLang();
  const src = String(item.src || '').trim();
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [localZoom, setLocalZoom] = useState<ZoomImagePayload | null>(null);
  const { sourceUrl, sourceLabel } = resolvePhotoSource(item);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [src]);

  if (!src) return null;

  const openZoom = () => {
    const payload: ZoomImagePayload = {
      src,
      caption: item.caption,
      sourceUrl,
      sourceTitle: sourceLabel,
    };
    if (onZoom) onZoom(payload);
    else setLocalZoom(payload);
  };

  if (failed) {
    return (
      <a
        className={`devx-web-photo-fallback ${single ? 'is-single' : ''}`}
        href={sourceUrl || src}
        target="_blank"
        rel="noreferrer noopener"
      >
        <div className="devx-web-photo-fallback-icon">
          <IconPhoto size={18} />
        </div>
        <div className="devx-web-photo-fallback-meta">
          <div className="devx-web-photo-fallback-title">
            {item.caption || tr(lang, 'Изображение')}
          </div>
          <div className="devx-web-photo-fallback-sub">
            <IconExternalLink size={12} />
            <span>{sourceLabel || extractDomain(src)}</span>
          </div>
        </div>
      </a>
    );
  }

  return (
    <>
      <figure className={`devx-web-photo-card ${single ? 'is-single' : ''}`}>
        <div className="devx-web-photo-media" onClick={openZoom}>
          {!loaded && <div className="devx-web-photo-shimmer" aria-hidden="true" />}
          <img
            src={src}
            alt={item.caption || ''}
            loading="lazy"
            referrerPolicy="no-referrer"
            className={`devx-web-photo-img ${loaded ? 'is-loaded' : ''}`}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
          <div className="devx-web-photo-actions" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="devx-halftone-action-btn"
              onClick={openZoom}
              title={tr(lang, 'Увеличить')}
              aria-label={tr(lang, 'Увеличить')}
            >
              <IconMaximize size={15} />
            </button>
            {sourceUrl && (
              <a
                className="devx-halftone-action-btn"
                href={sourceUrl}
                target="_blank"
                rel="noreferrer noopener"
                title={tr(lang, 'Открыть источник')}
                aria-label={tr(lang, 'Открыть источник')}
              >
                <IconExternalLink size={15} />
              </a>
            )}
          </div>
        </div>
        {(item.caption || sourceUrl) && (
          <figcaption className="devx-web-photo-footer">
            {item.caption && <span className="devx-web-photo-caption">{item.caption}</span>}
            {sourceUrl && (
              <a
                className="devx-web-photo-source"
                href={sourceUrl}
                target="_blank"
                rel="noreferrer noopener"
              >
                <IconExternalLink size={11} />
                <span>{sourceLabel}</span>
              </a>
            )}
          </figcaption>
        )}
      </figure>
      {!onZoom && <WebPhotoLightbox payload={localZoom} onClose={() => setLocalZoom(null)} />}
    </>
  );
}

export function DevxImageTile({
  item,
  onZoom,
  onZoomPayload,
  single = true,
  forceLiveGenerating,
  forcePlayReveal,
  onRevealSettled,
}: {
  item?: RawImageItem | null;
  onZoom?: (src: string) => void;
  onZoomPayload?: (payload: ZoomImagePayload) => void;
  single?: boolean;
  forceLiveGenerating?: boolean;
  forcePlayReveal?: boolean;
  onRevealSettled?: () => void;
}) {
  const safeItem: RawImageItem = item ?? {};
  const lang = useAppLang();
  const jobId = typeof safeItem.jobId === 'string' ? safeItem.jobId : '';
  const liveJob = useChatStore((s) => (jobId ? s.imageGenJobs[jobId] : undefined));
  const attachmentsById = useChatStore((s) => s.attachmentsById);

  const effectiveArtifactId = useMemo(() => {
    if (liveJob?.status === 'done' && liveJob.artifactId) return liveJob.artifactId;
    const raw = typeof safeItem.src === 'string' ? safeItem.src.trim() : '';
    if (raw.startsWith('artifact:')) return raw.slice('artifact:'.length).trim();
    return '';
  }, [liveJob?.status, liveJob?.artifactId, safeItem.src]);

  const rawSrc = typeof safeItem.src === 'string' ? safeItem.src.trim() : '';
  const directValidSrc =
    rawSrc.startsWith('https://') ||
    rawSrc.startsWith('http://') ||
    rawSrc.startsWith('data:') ||
    rawSrc.startsWith('blob:');
  const isExternalWebPhoto =
    directValidSrc && !effectiveArtifactId && !jobId && !safeItem.status && !forceLiveGenerating;

  const initialCacheKey = effectiveArtifactId || rawSrc;
  const [resolved, setResolved] = useState<{ dataUrl: string; name?: string } | null>(() =>
    effectiveArtifactId
      ? artifactDataUrlCache.get(effectiveArtifactId) ?? null
      : directValidSrc
        ? { dataUrl: rawSrc }
        : null,
  );
  const [resolveFailed, setResolveFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const [claimedReveal] = useState<boolean>(() =>
    Boolean(forcePlayReveal) ||
    claimFreshImageReveal([
      effectiveArtifactId ? `artifact:${effectiveArtifactId}` : null,
      rawSrc.startsWith('artifact:') ? rawSrc : null,
      jobId ? `job:${jobId}` : null,
    ]),
  );
  const shouldPlayReveal = Boolean(forcePlayReveal) || claimedReveal;

  // Also allow late-arriving done events to trigger reveal if this tile transitioned from pending/generating
  const [lateReveal, setLateReveal] = useState(false);
  useEffect(() => {
    if (liveJob?.status === 'done' && liveJob.artifactId) {
      if (claimFreshImageReveal([`artifact:${liveJob.artifactId}`, `job:${liveJob.jobId}`])) {
        setLateReveal(true);
      }
    }
  }, [liveJob?.status, liveJob?.artifactId, liveJob?.jobId]);

  useEffect(() => {
    if (directValidSrc && !effectiveArtifactId) {
      setResolved({ dataUrl: rawSrc });
      setResolveFailed(false);
      return;
    }

    if (effectiveArtifactId) {
      const cached = artifactDataUrlCache.get(effectiveArtifactId);
      if (cached) {
        setResolved(cached);
        setResolveFailed(false);
        return;
      }
      const client = getActiveCoreClient();
      if (!client) {
        setResolveFailed(true);
        return;
      }
      let cancelled = false;
      setResolveFailed(false);
      void client
        .call<{ file?: ArtifactRecord | null }>('library.get', { id: effectiveArtifactId })
        .then(async (res) => {
          if (cancelled) return;
          const file = res?.file;
          if (!file?.blobHash) {
            setResolveFailed(true);
            return;
          }
          artifactRecordCache.set(effectiveArtifactId, file);
          const blob = await client.call<{ dataUrl?: string }>('blob.get', {
            hash: file.blobHash,
            mime: file.mime || 'image/png',
          });
          if (cancelled) return;
          if (blob?.dataUrl) {
            const val = { dataUrl: blob.dataUrl, name: file.name };
            artifactDataUrlCache.set(effectiveArtifactId, val);
            setResolved(val);
          } else {
            setResolveFailed(true);
          }
        })
        .catch(() => {
          if (!cancelled) setResolveFailed(true);
        });
      return () => {
        cancelled = true;
      };
    }

    if (rawSrc.startsWith('attachment:')) {
      const key = rawSrc.slice('attachment:'.length).trim();
      const att =
        attachmentsById[key] ||
        Object.values(attachmentsById).find((a) => a.name === key || a.id === key);
      const client = getActiveCoreClient();
      if (!att?.blobHash || !client) {
        setResolveFailed(true);
        return;
      }
      let cancelled = false;
      void client
        .call<{ dataUrl?: string }>('blob.get', {
          hash: att.blobHash,
          mime: att.mime || 'image/png',
        })
        .then((blob) => {
          if (cancelled) return;
          if (blob?.dataUrl) setResolved({ dataUrl: blob.dataUrl, name: att.name });
          else setResolveFailed(true);
        })
        .catch(() => {
          if (!cancelled) setResolveFailed(true);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [initialCacheKey, effectiveArtifactId, rawSrc, directValidSrc, attachmentsById]);

  const effectiveStatus: HalftoneCardStatus = (() => {
    if (forceLiveGenerating && !resolved && safeItem.status !== 'pending_download' && safeItem.status !== 'error') {
      return 'generating';
    }
    if (liveJob?.status === 'pending_download') return 'pending_download';
    if (liveJob?.status === 'error' && !resolved) return 'error';
    if (liveJob?.status === 'generating' && !resolved) return 'generating';
    if (safeItem.status === 'pending_download' && liveJob?.status !== 'done' && !resolved) {
      return 'pending_download';
    }
    if (resolved) return shouldPlayReveal || lateReveal ? 'revealing' : 'done';
    if (resolveFailed) return 'error';
    return 'loading';
  })();

  const handleRetry = jobId
    ? async () => {
        const client = getActiveCoreClient();
        if (!client || retrying) return;
        setRetrying(true);
        setResolveFailed(false);
        try {
          const res = await client.call<{ job?: any }>('imageGen.retryJob', { jobId });
          if (res?.job) {
            useChatStore.getState().applyImageGenEvent({
              e: 'image.gen',
              jobId: res.job.id,
              chatId: res.job.chatId,
              messageId: res.job.messageId,
              status: res.job.status,
              artifactId: res.job.artifactId,
              width: res.job.width,
              height: res.job.height,
              model: res.job.model,
              error: res.job.error,
            });
          }
        } catch {
          // error state comes from job event or stays pending_download
        } finally {
          setRetrying(false);
        }
      }
    : undefined;

  if (!forceLiveGenerating && !shouldPlayReveal && !lateReveal && effectiveStatus === 'loading' && !jobId) {
    return (
      <div className="devx-halftone-wrap">
        <div
          className="devx-halftone-stage devx-halftone-skeleton"
          style={{ width: 'min(100%, 410px)', aspectRatio: '1' }}
        />
      </div>
    );
  }

  if (isExternalWebPhoto) {
    return (
      <WebPhotoCard
        item={safeItem}
        single={single}
        onZoom={
          onZoomPayload
            ? onZoomPayload
            : onZoom
              ? (p) => onZoom(p.src)
              : undefined
        }
      />
    );
  }

  return (
    <HalftoneImageCard
      src={resolved?.dataUrl || null}
      status={effectiveStatus}
      width={liveJob?.width ?? safeItem.width}
      height={liveJob?.height ?? safeItem.height}
      aspectRatioHint={safeItem.aspectRatio}
      caption={safeItem.caption}
      model={liveJob?.model ?? safeItem.model}
      error={liveJob?.error ?? safeItem.error ?? (resolveFailed ? tr(lang, 'Изображение недоступно') : undefined)}
      playReveal={shouldPlayReveal || lateReveal}
      retrying={retrying}
      onRetry={handleRetry}
      onZoom={onZoom}
      onRevealSettled={onRevealSettled}
      fileName={resolved?.name}
    />
  );
}

export function DevxImageBlock({ data }: { data: any }) {
  const images: RawImageItem[] = Array.isArray(data?.images)
    ? data.images
    : data?.src || data?.jobId || data?.status
      ? [
          {
            src: data.src,
            status: data.status,
            jobId: data.jobId,
            caption: data.caption,
            model: data.model,
            width: data.width,
            height: data.height,
            aspectRatio: data.aspectRatio,
            error: data.error,
            sourceUrl: data.sourceUrl,
            source: data.source,
            pageUrl: data.pageUrl,
            link: data.link,
            sourceTitle: data.sourceTitle,
            site: data.site,
            credit: data.credit,
            author: data.author,
          },
        ]
      : [];
  const [zoomPayload, setZoomPayload] = useState<ZoomImagePayload | null>(null);
  if (images.length === 0) return null;
  const isSingle = images.length === 1;
  return (
    <>
      <div className={`devx-image-gallery ${isSingle ? 'is-single' : ''}`}>
        {images.map((im, i) => (
          <DevxImageTile
            key={im.jobId || im.src || i}
            item={im}
            single={isSingle}
            onZoom={(src) =>
              setZoomPayload({
                src,
                caption: im.caption,
                ...resolvePhotoSource(im),
              })
            }
            onZoomPayload={(p) => setZoomPayload(p)}
          />
        ))}
      </div>
      <WebPhotoLightbox payload={zoomPayload} onClose={() => setZoomPayload(null)} />
    </>
  );
}

type ArtifactRecord = {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: string;
  blobHash: string;
};

const artifactRecordCache = new Map<string, ArtifactRecord>();
const ARCHIVE_EXT_RE = /\.(zip|7z|rar|tar|gz|bz2|xz)$/i;

function artifactKindLabel(lang: ReturnType<typeof useAppLang>, rec: ArtifactRecord): string {
  const dot = rec.name.lastIndexOf('.');
  const ext = dot >= 0 ? rec.name.slice(dot + 1).trim() : '';
  let kind: string;
  switch (rec.kind) {
    case 'word':
      kind = tr(lang, 'Документ');
      break;
    case 'sheet':
      kind = tr(lang, 'Таблица');
      break;
    case 'slides':
      kind = tr(lang, 'Презентация');
      break;
    case 'pdf':
      kind = 'PDF';
      break;
    case 'image':
      kind = tr(lang, 'Изображение');
      break;
    case 'video':
      kind = tr(lang, 'Видео');
      break;
    case 'code':
      kind = tr(lang, 'Код');
      break;
    case 'text':
      kind = tr(lang, 'Текст');
      break;
    case 'site':
      kind = tr(lang, 'Сайт');
      break;
    default:
      kind = ARCHIVE_EXT_RE.test(rec.name) ? tr(lang, 'Архив') : tr(lang, 'Файл');
      break;
  }
  const withExt = ext && ext.toUpperCase() !== kind.toUpperCase() ? `${kind} · ${ext.toUpperCase()}` : kind;
  return rec.size > 0 ? `${withExt} · ${formatFileSize(rec.size)}` : withExt;
}

function DevxArtifactFileCard({ artifactId }: { artifactId: string }) {
  const lang = useAppLang();
  const [record, setRecord] = useState<ArtifactRecord | null | undefined>(() =>
    artifactRecordCache.get(artifactId),
  );
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const cached = artifactRecordCache.get(artifactId);
    if (cached) {
      setRecord(cached);
      return;
    }
    const client = getActiveCoreClient();
    if (!client) {
      setRecord(null);
      return;
    }
    let cancelled = false;
    setRecord(undefined);
    void client
      .call<{ file?: ArtifactRecord | null }>('library.get', { id: artifactId })
      .then((res) => {
        if (cancelled) return;
        const found = res?.file ?? null;
        if (found) artifactRecordCache.set(artifactId, found);
        setRecord(found);
      })
      .catch(() => {
        if (!cancelled) setRecord(null);
      });
    return () => {
      cancelled = true;
    };
  }, [artifactId]);

  if (record === undefined) {
    return (
      <div className="devx-rich-card devx-session-meta">
        {tr(lang, 'Загрузка файла…')}
      </div>
    );
  }

  if (!record) {
    return (
      <div className="devx-rich-card devx-session-meta">
        {tr(lang, 'Файл недоступен')}
      </div>
    );
  }

  const handleDownload = async () => {
    const client = getActiveCoreClient();
    if (!client || !record.blobHash || downloading) return;
    setDownloading(true);
    try {
      const res = await client.call<{ dataUrl?: string }>('blob.get', {
        hash: record.blobHash,
        mime: record.mime || 'application/octet-stream',
      });
      if (!res?.dataUrl) return;
      const a = document.createElement('a');
      a.href = res.dataUrl;
      a.download = record.name || 'file';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setDownloading(false);
    }
  };

  const handleOpenPreview = () => {
    window.dispatchEvent(
      new CustomEvent('devx:open-file-preview', {
        detail: {
          id: record.id,
          name: record.name,
          mime: record.mime,
          size: record.size,
          blobHash: record.blobHash,
        },
      }),
    );
  };

  return (
    <div
      className="devx-rich-card devx-file-card clickable"
      onClick={handleOpenPreview}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleOpenPreview();
        }
      }}
    >
      <div className="devx-file-head">
        <div className="devx-file-info">
          <FileTypeIcon name={record.name} size={32} strokeWidth={1.75} />
          <div style={{ minWidth: 0 }}>
            <div className="devx-rich-card-title" style={{ marginBottom: 0 }}>{record.name}</div>
            <div className="devx-session-meta">{artifactKindLabel(lang, record)}</div>
          </div>
        </div>
        <div className="devx-file-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="devx-ghost-pill"
            onClick={handleOpenPreview}
            title={tr(lang, 'Открыть')}
          >
            <IconEye size={14} />
            <span>{tr(lang, 'Открыть')}</span>
          </button>
          {record.blobHash && (
            <button
              type="button"
              className="devx-ghost-pill"
              onClick={() => void handleDownload()}
              disabled={downloading}
              title={tr(lang, 'Скачать')}
            >
              <IconDownload size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function DevxFileBlock({ data, artifactId }: { data?: any; artifactId?: string }) {
  if (artifactId) {
    return <DevxArtifactFileCard artifactId={artifactId} />;
  }
  const lang = useAppLang();
  const name = String(data?.name || data?.filename || 'file.txt');
  const content = String(data?.content ?? data?.text ?? '');
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const download = () => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="devx-rich-card devx-file-card">
      <div className="devx-file-head">
        <div className="devx-file-info">
          <IconFileCode size={18} />
          <div>
            <div className="devx-rich-card-title" style={{ marginBottom: 0 }}>{name}</div>
            {content && <div className="devx-session-meta">{tr(lang, '{0} симв.', content.length)}</div>}
          </div>
        </div>
        <div className="devx-file-actions">
          {content && (
            <button type="button" className="devx-ghost-pill" onClick={() => setExpanded((v) => !v)}>
              <span>{expanded ? tr(lang, 'Скрыть') : tr(lang, 'Открыть')}</span>
            </button>
          )}
          <button
            type="button"
            className="devx-ghost-pill"
            onClick={() => {
              void navigator.clipboard?.writeText(content).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              });
            }}
          >
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          </button>
          {content && (
            <button type="button" className="devx-ghost-pill" onClick={download} title={tr(lang, 'Скачать')}>
              <IconDownload size={14} />
            </button>
          )}
        </div>
      </div>
      {expanded && content && (
        <pre className="devx-code-pre" style={{ marginTop: 10 }}>
          <code>{content}</code>
        </pre>
      )}
    </div>
  );
}
