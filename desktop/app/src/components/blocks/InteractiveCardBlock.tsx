import React, { useMemo, useState } from 'react';
import { IconCheck, IconCode, IconCopy, IconExternalLink, IconGraph, IconMapPin, IconSend } from '@tabler/icons-react';
import { tr, useAppLang } from '../../i18n';
import { DevxImageBlock } from './RichAnswerBlocks';

const CHART_PALETTE = ['#60A5FA', '#4ADE80', '#FBBF24', '#C084FC', '#F87171', '#2DD4BF', '#FB923C'];

export function SvgArtifactBlock({ code }: { code: string }) {
  const lang = useAppLang();
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);

  const srcDoc = useMemo(() => {
    const trimmed = code.trim();
    const isLight = typeof document !== 'undefined' && document.documentElement.style.colorScheme === 'light';
    const textCol = isLight ? '#111111' : '#F3F4F6';
    return `<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;color:${textCol};display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;overflow:hidden;}
      svg{max-width:100%;max-height:100%;height:auto;display:block;}
    </style></head><body>${trimmed}</body></html>`;
  }, [code]);

  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div className="devx-code-wrap devx-mermaid-wrap">
      <div className="devx-code-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <IconGraph size={14} />
          <span>SVG</span>
        </span>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="devx-copy-btn" onClick={() => setShowCode((v) => !v)}>
            <IconCode size={14} />
            <span>{showCode ? tr(lang, 'Вид') : tr(lang, 'Код')}</span>
          </button>
          <button type="button" className="devx-copy-btn" onClick={copy}>
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            <span>{copied ? tr(lang, 'Скопировано') : tr(lang, 'Копировать')}</span>
          </button>
        </div>
      </div>
      {showCode ? (
        <pre className="devx-code-pre"><code>{code}</code></pre>
      ) : (
        <iframe
          className="devx-svg-iframe"
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          title="SVG preview"
        />
      )}
    </div>
  );
}

export function DevxChartBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const kind = String(data?.kind || 'bar').toLowerCase();
  const labels: string[] = Array.isArray(data?.labels) ? data.labels.map(String) : [];
  const rawSeries: Array<{ name?: string; values: number[]; color?: string }> = Array.isArray(data?.series)
    ? data.series.map((s: any, idx: number) => ({
        name: s?.name ? String(s.name) : tr(lang, 'Серия {0}', idx + 1),
        values: Array.isArray(s?.values) ? s.values.map((v: any) => Number(v) || 0) : [],
        color: s?.color || CHART_PALETTE[idx % CHART_PALETTE.length],
      }))
    : [];

  if (labels.length === 0 || rawSeries.length === 0) return null;

  if (kind === 'pie' || kind === 'donut') {
    const vals = rawSeries[0].values;
    const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    let acc = 0;
    const cx = 90;
    const cy = 90;
    const r = 70;
    const arcs = vals.map((v, i) => {
      const frac = Math.max(0, v) / total;
      const startAngle = acc * Math.PI * 2 - Math.PI / 2;
      acc += frac;
      const endAngle = acc * Math.PI * 2 - Math.PI / 2;
      const x1 = cx + r * Math.cos(startAngle);
      const y1 = cy + r * Math.sin(startAngle);
      const x2 = cx + r * Math.cos(endAngle);
      const y2 = cy + r * Math.sin(endAngle);
      const large = frac > 0.5 ? 1 : 0;
      const d = frac >= 0.999
        ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
        : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
      return { d, color: CHART_PALETTE[i % CHART_PALETTE.length], label: labels[i] ?? `#${i + 1}`, val: v, pct: Math.round(frac * 100) };
    });

    return (
      <div className="devx-rich-card">
        {data.title && <div className="devx-rich-card-title">{data.title}</div>}
        <div className="devx-chart-pie-wrap">
          <svg viewBox="0 0 180 180" width={160} height={160}>
            {arcs.map((a, i) => (
              <path key={i} d={a.d} fill={a.color} stroke="var(--devx-card)" strokeWidth={1.5} />
            ))}
          </svg>
          <div className="devx-chart-legend">
            {arcs.map((a, i) => (
              <div key={i} className="devx-chart-legend-row">
                <span className="devx-chart-dot" style={{ backgroundColor: a.color }} />
                <span>{a.label}</span>
                <span className="devx-session-meta" style={{ marginLeft: 'auto' }}>{a.val} ({a.pct}%)</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const allVals = rawSeries.flatMap((s) => s.values);
  const maxVal = Math.max(...allVals, 1);
  const minVal = Math.min(...allVals, 0);
  const span = Math.max(maxVal - minVal, 1);
  const W = 520;
  const H = 200;
  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const toY = (v: number) => padT + plotH - ((v - minVal) / span) * plotH;

  return (
    <div className="devx-rich-card">
      {data.title && <div className="devx-rich-card-title">{data.title}</div>}
      <svg viewBox={`0 0 ${W} ${H}`} className="devx-chart-svg">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padT + plotH * t;
          const v = Math.round(maxVal - span * t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--devx-outline)" strokeDasharray="3 3" opacity={0.5} />
              <text x={padL - 6} y={y + 4} textAnchor="end" fontSize="10" fill="var(--devx-text-secondary)">
                {v}
              </text>
            </g>
          );
        })}

        {kind === 'line'
          ? rawSeries.map((s, sIdx) => {
              const pts = labels
                .map((_, i) => {
                  const x = padL + (labels.length === 1 ? plotW / 2 : (i / (labels.length - 1)) * plotW);
                  const y = toY(s.values[i] ?? 0);
                  return `${x},${y}`;
                })
                .join(' ');
              return (
                <g key={sIdx}>
                  <polyline fill="none" stroke={s.color} strokeWidth={2.4} points={pts} strokeLinejoin="round" />
                  {labels.map((_, i) => {
                    const x = padL + (labels.length === 1 ? plotW / 2 : (i / (labels.length - 1)) * plotW);
                    const y = toY(s.values[i] ?? 0);
                    return <circle key={i} cx={x} cy={y} r={3.5} fill={s.color} />;
                  })}
                </g>
              );
            })
          : labels.map((_, i) => {
              const groupW = plotW / labels.length;
              const barW = Math.min(28, (groupW * 0.72) / rawSeries.length);
              const startX = padL + i * groupW + (groupW - barW * rawSeries.length) / 2;
              const zeroY = toY(0);
              return rawSeries.map((s, sIdx) => {
                const v = s.values[i] ?? 0;
                const y = toY(v);
                const barH = Math.max(2, Math.abs(zeroY - y));
                return (
                  <rect
                    key={`${i}:${sIdx}`}
                    x={startX + sIdx * barW}
                    y={Math.min(y, zeroY)}
                    width={Math.max(3, barW - 2)}
                    height={barH}
                    rx={3}
                    fill={s.color}
                  />
                );
              });
            })}

        {labels.map((lbl, i) => {
          const x =
            kind === 'line'
              ? padL + (labels.length === 1 ? plotW / 2 : (i / (labels.length - 1)) * plotW)
              : padL + (i + 0.5) * (plotW / labels.length);
          return (
            <text key={i} x={x} y={H - 8} textAnchor="middle" fontSize="10.5" fill="var(--devx-text-secondary)">
              {lbl.slice(0, 10)}
            </text>
          );
        })}
      </svg>
      {rawSeries.length > 1 && (
        <div className="devx-chart-legend-inline">
          {rawSeries.map((s, i) => (
            <span key={i} className="devx-chart-legend-row">
              <span className="devx-chart-dot" style={{ backgroundColor: s.color }} />
              <span>{s.name}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function DevxMapBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const markers: any[] = Array.isArray(data?.markers) ? data.markers : [];
  const coords = markers.filter((m) => typeof m?.lat === 'number' && typeof m?.lon === 'number');
  if (typeof data?.route?.from?.lat === 'number') coords.push(data.route.from);
  if (typeof data?.route?.to?.lat === 'number') coords.push(data.route.to);

  let osmEmbed = '';
  let osmHref = 'https://www.openstreetmap.org/';
  if (coords.length > 0) {
    const lats = coords.map((c) => Number(c.lat));
    const lons = coords.map((c) => Number(c.lon));
    const pad = 0.015;
    const minLat = Math.min(...lats) - pad;
    const maxLat = Math.max(...lats) + pad;
    const minLon = Math.min(...lons) - pad;
    const maxLon = Math.max(...lons) + pad;
    const cLat = (minLat + maxLat) / 2;
    const cLon = (minLon + maxLon) / 2;
    osmEmbed = `https://www.openstreetmap.org/export/embed.html?bbox=${minLon},${minLat},${maxLon},${maxLat}&layer=mapnik&marker=${cLat},${cLon}`;
    osmHref = `https://www.openstreetmap.org/?mlat=${cLat}&mlon=${cLon}#map=14/${cLat}/${cLon}`;
  } else if (markers[0]?.address) {
    osmHref = `https://www.openstreetmap.org/search?query=${encodeURIComponent(String(markers[0].address))}`;
  }

  return (
    <div className="devx-rich-card">
      {data?.title && <div className="devx-rich-card-title">{data.title}</div>}
      {osmEmbed && (
        <iframe
          className="devx-map-iframe"
          src={osmEmbed}
          title={data?.title || 'Map'}
          loading="lazy"
        />
      )}
      {markers.length > 0 && (
        <div className="devx-map-markers">
          {markers.map((m, i) => (
            <div key={i} className="devx-contact-row">
              <IconMapPin size={14} />
              <span>{[m.label, m.address, typeof m.lat === 'number' ? `${m.lat.toFixed(4)}, ${m.lon.toFixed(4)}` : ''].filter(Boolean).join(' · ')}</span>
            </div>
          ))}
        </div>
      )}
      <div style={{ marginTop: 8 }}>
        <a href={osmHref} target="_blank" rel="noreferrer noopener" className="devx-ghost-pill">
          <span>{tr(lang, 'Открыть на карте')}</span>
          <IconExternalLink size={13} />
        </a>
      </div>
    </div>
  );
}

function normalizeAnswer(v: string): string {
  return v.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isFieldCorrect(field: any, val: any): boolean | null {
  if (!field?.answer && field?.answer !== 0) return null;
  const accepted = String(field.answer)
    .split('|')
    .map(normalizeAnswer)
    .filter(Boolean);
  if (accepted.length === 0) return null;
  if (Array.isArray(val)) {
    const picked = val.map((x) => normalizeAnswer(String(x))).sort().join(',');
    return accepted.some((acc) => acc.split(',').map(normalizeAnswer).sort().join(',') === picked);
  }
  return accepted.includes(normalizeAnswer(String(val ?? '')));
}

export function DevxCardBlock({
  data,
  onSubmitAnswers,
  renderCode,
}: {
  data: any;
  onSubmitAnswers?: (formatted: string) => void;
  renderCode?: (code: string, lang?: string) => React.ReactNode;
}) {
  const lang = useAppLang();
  const [values, setValues] = useState<Record<string, any>>(() => {
    const init: Record<string, any> = {};
    const collect = (nodes: any[]) => {
      for (const n of nodes || []) {
        if (!n || typeof n !== 'object') continue;
        if (n.id && n.value !== undefined) init[n.id] = n.value;
        if (Array.isArray(n.children)) collect(n.children);
      }
    };
    collect(data?.children || []);
    return init;
  });
  const [otherText, setOtherText] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const answerFields = useMemo(() => {
    const fields: any[] = [];
    const collect = (nodes: any[]) => {
      for (const n of nodes || []) {
        if (!n || typeof n !== 'object') continue;
        if (n.answer !== undefined) fields.push(n);
        if (Array.isArray(n.children)) collect(n.children);
      }
    };
    collect(data?.children || []);
    return fields;
  }, [data]);

  const checkScore = useMemo(() => {
    let ok = 0;
    for (const f of answerFields) {
      if (isFieldCorrect(f, values[f.id])) ok++;
    }
    return { ok, total: answerFields.length };
  }, [answerFields, values]);

  const handleSubmit = (header?: string) => {
    const lines: string[] = [];
    if (header) lines.push(header);
    let idx = 1;
    const walk = (nodes: any[]) => {
      for (const n of nodes || []) {
        if (!n || typeof n !== 'object') continue;
        if (n.type === 'section') {
          if (n.title) lines.push(`\n**${n.title}**`);
          walk(n.children || []);
        } else if (['input', 'choice', 'slider', 'toggle'].includes(n.type)) {
          const val = values[n.id];
          let formatted = '(skipped)';
          if (n.type === 'toggle') formatted = val ? tr(lang, 'Да') : tr(lang, 'Нет');
          else if (Array.isArray(val)) {
            const extra = otherText[n.id]?.trim();
            const list = extra ? [...val, extra] : val;
            formatted = list.length > 0 ? list.join(', ') : '(skipped)';
          } else if (val !== undefined && String(val).trim() !== '') {
            formatted = val === '__other__' ? otherText[n.id]?.trim() || '(skipped)' : String(val);
          } else if (otherText[n.id]?.trim()) {
            formatted = otherText[n.id].trim();
          }
          lines.push(`${idx++}. ${n.label || n.id}: ${formatted}`);
        } else if (Array.isArray(n.children)) {
          walk(n.children);
        }
      }
    };
    walk(data?.children || []);
    setSubmitted(true);
    onSubmitAnswers?.(lines.join('\n').trim());
  };

  const renderNode = (node: any, key: string): React.ReactNode => {
    if (!node || typeof node !== 'object') return null;
    switch (node.type) {
      case 'card':
      case 'section':
        return (
          <div key={key} className={node.type === 'card' ? 'devx-form-card' : 'devx-card-section'}>
            {node.title && <div className={node.type === 'card' ? 'devx-form-title' : 'devx-card-section-title'}>{node.title}</div>}
            {node.subtitle && <div className="devx-session-meta" style={{ marginBottom: 8 }}>{node.subtitle}</div>}
            <div className="devx-card-stack">
              {(node.children || []).map((ch: any, i: number) => renderNode(ch, `${key}-${i}`))}
            </div>
          </div>
        );
      case 'text':
        return (
          <div key={key} className={`devx-card-text style-${node.style || 'body'} color-${node.color || 'default'}`}>
            {node.text}
          </div>
        );
      case 'divider':
        return <hr key={key} className="devx-card-divider" />;
      case 'code':
        return <React.Fragment key={key}>{renderCode ? renderCode(String(node.code ?? ''), node.lang) : <pre className="devx-code-pre"><code>{node.code}</code></pre>}</React.Fragment>;
      case 'svg':
        return <SvgArtifactBlock key={key} code={String(node.svg ?? node.code ?? '')} />;
      case 'chart':
        return <DevxChartBlock key={key} data={node} />;
      case 'map':
        return <DevxMapBlock key={key} data={node} />;
      case 'image':
        return <DevxImageBlock key={key} data={node} />;
      case 'input': {
        const verdict = checked ? isFieldCorrect(node, values[node.id]) : null;
        return (
          <div key={key} className="devx-form-field">
            <label className="devx-form-label">{node.label}</label>
            {node.hint && <div className="devx-session-meta">{node.hint}</div>}
            {node.multiline ? (
              <textarea
                className="devx-input"
                rows={3}
                disabled={submitted}
                placeholder={node.placeholder}
                value={String(values[node.id] ?? '')}
                onChange={(e) => setValues((p) => ({ ...p, [node.id]: e.target.value }))}
              />
            ) : (
              <input
                type={node.keyboard === 'number' ? 'number' : 'text'}
                className="devx-input"
                disabled={submitted}
                placeholder={node.placeholder}
                value={String(values[node.id] ?? '')}
                onChange={(e) => setValues((p) => ({ ...p, [node.id]: e.target.value }))}
              />
            )}
            {verdict !== null && (
              <div className={`devx-card-verdict ${verdict ? 'ok' : 'bad'}`}>
                {verdict ? tr(lang, 'Верно') : tr(lang, 'Правильный ответ: {0}', String(node.answer).split('|')[0])}
              </div>
            )}
          </div>
        );
      }
      case 'choice': {
        const opts: string[] = Array.isArray(node.options) ? node.options.map(String) : [];
        const multi = Boolean(node.multiple);
        const cur = values[node.id];
        const verdict = checked ? isFieldCorrect(node, cur) : null;
        return (
          <div key={key} className="devx-form-field">
            <div className="devx-form-label">{node.label}</div>
            {node.hint && <div className="devx-session-meta">{node.hint}</div>}
            <div className="devx-form-chips">
              {opts.map((opt) => {
                const active = multi
                  ? Array.isArray(cur) && cur.includes(opt)
                  : cur === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={submitted}
                    className={`devx-form-chip ${active ? 'active' : ''}`}
                    onClick={() => {
                      if (multi) {
                        const prev = Array.isArray(cur) ? cur : [];
                        const next = prev.includes(opt) ? prev.filter((x) => x !== opt) : [...prev, opt];
                        setValues((p) => ({ ...p, [node.id]: next }));
                      } else {
                        setValues((p) => ({ ...p, [node.id]: opt }));
                      }
                    }}
                  >
                    {opt}
                  </button>
                );
              })}
              {node.other && !multi && (
                <button
                  type="button"
                  disabled={submitted}
                  className={`devx-form-chip ${cur === '__other__' ? 'active' : ''}`}
                  onClick={() => setValues((p) => ({ ...p, [node.id]: '__other__' }))}
                >
                  {tr(lang, 'Другое…')}
                </button>
              )}
            </div>
            {(node.other && (multi || cur === '__other__')) && (
              <input
                type="text"
                className="devx-input"
                disabled={submitted}
                placeholder={tr(lang, 'Свой вариант…')}
                value={otherText[node.id] ?? ''}
                onChange={(e) => setOtherText((p) => ({ ...p, [node.id]: e.target.value }))}
              />
            )}
            {verdict !== null && (
              <div className={`devx-card-verdict ${verdict ? 'ok' : 'bad'}`}>
                {verdict ? tr(lang, 'Верно') : tr(lang, 'Правильный ответ: {0}', String(node.answer).split('|')[0])}
              </div>
            )}
          </div>
        );
      }
      case 'slider': {
        const min = Number(node.min ?? 0);
        const max = Number(node.max ?? 10);
        const step = Number(node.step ?? 1);
        const val = Number(values[node.id] ?? min);
        return (
          <div key={key} className="devx-form-field">
            <div className="devx-bars-top">
              <span className="devx-form-label">{node.label}</span>
              <span className="devx-bars-val">{val}{node.unit ? ` ${node.unit}` : ''}</span>
            </div>
            {node.hint && <div className="devx-session-meta">{node.hint}</div>}
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              disabled={submitted}
              value={val}
              onChange={(e) => setValues((p) => ({ ...p, [node.id]: Number(e.target.value) }))}
            />
          </div>
        );
      }
      case 'toggle': {
        const on = Boolean(values[node.id]);
        return (
          <div key={key} className="devx-card-toggle-row">
            <div>
              <div className="devx-form-label">{node.label}</div>
              {node.hint && <div className="devx-session-meta">{node.hint}</div>}
            </div>
            <button
              type="button"
              disabled={submitted}
              className={`devx-toggle ${on ? 'on' : ''}`}
              onClick={() => setValues((p) => ({ ...p, [node.id]: !on }))}
            >
              <span className="devx-toggle-knob" />
            </button>
          </div>
        );
      }
      case 'score':
        if (node.when === 'checked' && !checked) return null;
        return (
          <div key={key} className="devx-card-score">
            <span>{node.label || tr(lang, 'Результат')}</span>
            <strong>{checkScore.ok} / {checkScore.total}</strong>
          </div>
        );
      case 'button': {
        const when = node.when || 'always';
        if (when === 'unchecked' && checked) return null;
        if (when === 'checked' && !checked) return null;
        if (when === 'unsubmitted' && submitted) return null;
        const action = node.action || 'submit';
        return (
          <button
            key={key}
            type="button"
            disabled={action === 'submit' && submitted}
            className={node.style === 'outline' ? 'devx-ghost-pill' : 'devx-btn-primary'}
            onClick={() => {
              if (action === 'check') setChecked(true);
              else if (action === 'reset') {
                setChecked(false);
                setSubmitted(false);
                setValues({});
                setOtherText({});
              } else {
                handleSubmit(node.header);
              }
            }}
          >
            {action === 'submit' && <IconSend size={14} />}
            <span>{submitted && action === 'submit' ? node.sentLabel || tr(lang, 'Отправлено') : node.label || tr(lang, 'Отправить')}</span>
          </button>
        );
      }
      default:
        return null;
    }
  };

  return <>{renderNode(data, 'root')}</>;
}
