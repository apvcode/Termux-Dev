import React, { useEffect, useMemo, useState } from 'react';
import {
  IconCheck,
  IconCircleCheck,
  IconCircleX,
  IconCode,
  IconCopy,
  IconExternalLink,
  IconGraph,
  IconMapPin,
} from '@tabler/icons-react';
import { getActiveCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import { DevxImageBlock } from './RichAnswerBlocks';

let cardStatesCache: Record<string, any> | null = null;
let cardStatesFetchPromise: Promise<Record<string, any>> | null = null;

async function ensureCardStates(): Promise<Record<string, any>> {
  if (cardStatesCache) return cardStatesCache;
  if (cardStatesFetchPromise) return cardStatesFetchPromise;
  const client = getActiveCoreClient();
  if (!client) return {};
  cardStatesFetchPromise = client
    .call<{ states?: Record<string, any> }>('card.states.list', {})
    .then((res) => {
      cardStatesCache = res?.states ?? {};
      return cardStatesCache;
    })
    .catch(() => ({}))
    .finally(() => {
      cardStatesFetchPromise = null;
    });
  return cardStatesFetchPromise;
}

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

function hashCardJson(str: string): string {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  }
  return String(h);
}

function asFlag(v: any, def = false): boolean {
  if (v === undefined || v === null) return def;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return /^(true|yes|1)$/i.test(v.trim());
  return def;
}

function pickStr(obj: any, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = obj?.[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v);
  }
  return undefined;
}

function extractOptions(obj: any): string[] {
  const arr = obj?.options ?? obj?.choices ?? obj?.items;
  if (!Array.isArray(arr)) return [];
  const out: string[] = [];
  for (const item of arr.slice(0, 16)) {
    if (item && typeof item === 'object') {
      const s = pickStr(item, 'label', 'text', 'title', 'value');
      if (s) out.push(s);
    } else if (item !== null && item !== undefined && String(item).trim() !== '') {
      out.push(String(item));
    }
  }
  return out;
}

function normalizeCardTree(rawNode: any, depth = 0, counter = { n: 0 }): any | null {
  if (!rawNode || typeof rawNode !== 'object' || depth > 8 || ++counter.n > 150) return null;
  const rawType = String(rawNode.type ?? '').toLowerCase().trim();
  const id = pickStr(rawNode, 'id') ?? `f${counter.n}`;
  const label = pickStr(rawNode, 'label', 'question', 'title', 'name');
  const hint = pickStr(rawNode, 'hint', 'help', 'description', 'helper');
  const children = Array.isArray(rawNode.children)
    ? rawNode.children.map((c: any) => normalizeCardTree(c, depth + 1, counter)).filter(Boolean)
    : [];

  switch (rawType) {
    case 'card':
      return { type: 'card', title: pickStr(rawNode, 'title'), subtitle: pickStr(rawNode, 'subtitle'), children };
    case 'section':
      return { type: 'section', title: pickStr(rawNode, 'title'), children };
    case 'text':
    case 'heading':
    case 'paragraph':
    case 'title':
    case 'caption':
      return {
        type: 'text',
        text: pickStr(rawNode, 'text', 'label', 'title') ?? '',
        style:
          pickStr(rawNode, 'style') ??
          (rawType === 'heading' || rawType === 'title' ? 'heading' : rawType === 'caption' ? 'caption' : 'body'),
        color: pickStr(rawNode, 'color') ?? 'default',
      };
    case 'input':
    case 'textarea':
    case 'field':
    case 'text_input':
    case 'textfield':
    case 'text_field':
      return {
        type: 'input',
        id,
        label,
        hint,
        placeholder: pickStr(rawNode, 'placeholder', 'example'),
        multiline: rawType === 'textarea' || asFlag(rawNode.multiline) || Number(rawNode.lines ?? 1) > 1,
        keyboard: (pickStr(rawNode, 'keyboard', 'kind') ?? 'text').toLowerCase(),
        required: asFlag(rawNode.required),
        value: rawNode.value ?? rawNode.default,
        answer: rawNode.answer !== undefined && rawNode.answer !== null ? String(rawNode.answer) : undefined,
      };
    case 'choice':
    case 'radio':
    case 'select':
    case 'single':
    case 'checkboxes':
    case 'multiselect':
    case 'multi':
    case 'checkbox_group':
    case 'chips': {
      const multiple =
        asFlag(rawNode.multiple) ||
        ['checkboxes', 'multiselect', 'multi', 'checkbox_group'].includes(rawType);
      return {
        type: 'choice',
        id,
        label,
        hint,
        options: extractOptions(rawNode),
        answer: rawNode.answer !== undefined && rawNode.answer !== null ? String(rawNode.answer) : undefined,
        multiple,
        chips: asFlag(rawNode.chips) || rawType === 'chips' || rawNode.layout === 'chips',
        other: asFlag(rawNode.other) || asFlag(rawNode.allowOther),
        required: asFlag(rawNode.required),
      };
    }
    case 'slider':
    case 'range':
    case 'scale': {
      const min = Number(rawNode.min ?? 0);
      const rawMax = Number(rawNode.max ?? 10);
      const max = rawMax <= min ? min + 1 : rawMax;
      const step = Math.max(0.01, Number(rawNode.step ?? 1) || 1);
      const val = Math.min(max, Math.max(min, Number(rawNode.value ?? min)));
      return {
        type: 'slider',
        id,
        label,
        hint,
        min,
        max,
        step,
        unit: pickStr(rawNode, 'unit'),
        value: val,
      };
    }
    case 'toggle':
    case 'switch':
    case 'yesno':
    case 'yes_no':
      return { type: 'toggle', id, label, hint, value: asFlag(rawNode.value) };
    case 'button':
    case 'submit':
      return {
        type: 'button',
        label: pickStr(rawNode, 'label') ?? '',
        action: pickStr(rawNode, 'action') ?? (rawType === 'submit' ? 'submit' : 'submit'),
        style: pickStr(rawNode, 'style') ?? 'filled',
        when: pickStr(rawNode, 'when') ?? 'always',
        header: pickStr(rawNode, 'header'),
        sentLabel: pickStr(rawNode, 'sentLabel'),
      };
    case 'score':
      return {
        type: 'score',
        label: pickStr(rawNode, 'label') ?? '',
        when: pickStr(rawNode, 'when') ?? 'checked',
      };
    case 'svg':
    case 'code':
    case 'chart':
    case 'map':
    case 'image':
    case 'divider':
      return { ...rawNode, type: rawType };
    default:
      return null;
  }
}

function collectInitialValues(node: any, out: Record<string, any> = {}): Record<string, any> {
  if (!node || typeof node !== 'object') return out;
  if (node.id && node.value !== undefined) out[node.id] = node.value;
  if (Array.isArray(node.children)) {
    for (const ch of node.children) collectInitialValues(ch, out);
  }
  return out;
}

export function DevxCardBlock({
  data,
  rawJson,
  onSubmitAnswers,
  renderCode,
}: {
  data: any;
  rawJson?: string;
  onSubmitAnswers?: (formatted: string) => void;
  renderCode?: (code: string, lang?: string) => React.ReactNode;
}) {
  const lang = useAppLang();
  const root = useMemo(() => normalizeCardTree(data), [data]);
  const cardKey = useMemo(() => hashCardJson(rawJson ?? JSON.stringify(data ?? {})), [rawJson, data]);
  const storageKey = `devx.card.${cardKey}`;

  const savedState = useMemo(() => {
    const cached = cardStatesCache?.[cardKey];
    if (cached && typeof cached === 'object') {
      return { values: cached.v, otherText: cached.o, checked: cached.c, submitted: cached.s };
    }
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, [cardKey, storageKey]);

  const [values, setValues] = useState<Record<string, any>>(() => {
    if (savedState?.values && typeof savedState.values === 'object') return savedState.values;
    return collectInitialValues(root);
  });
  const [otherText, setOtherText] = useState<Record<string, string>>(() =>
    savedState?.otherText && typeof savedState.otherText === 'object' ? savedState.otherText : {},
  );
  const [checked, setChecked] = useState<boolean>(() => Boolean(savedState?.checked));
  const [submitted, setSubmitted] = useState<boolean>(() => Boolean(savedState?.submitted));

  const pushStateToServer = (next: { v: Record<string, any>; o: Record<string, string>; c: boolean; s: boolean }) => {
    const entry = { ...next, t: Date.now() };
    if (cardStatesCache) cardStatesCache[cardKey] = entry;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ values: next.v, otherText: next.o, checked: next.c, submitted: next.s }));
    } catch {}
    const client = getActiveCoreClient();
    if (client) {
      void client.call('card.states.set', { key: cardKey, state: entry }).catch(() => {});
    }
  };

  useEffect(() => {
    let alive = true;
    void ensureCardStates().then((all) => {
      if (!alive) return;
      const remote = all[cardKey];
      if (remote && typeof remote === 'object') {
        if (remote.v && typeof remote.v === 'object') setValues(remote.v);
        if (remote.o && typeof remote.o === 'object') setOtherText(remote.o);
        setChecked(Boolean(remote.c));
        setSubmitted(Boolean(remote.s));
      }
    });
    const client = getActiveCoreClient();
    const unsub = client?.addGlobalListener((ev) => {
      if (ev?.e === 'card.state' && String(ev.key) === cardKey && ev.state) {
        const st = ev.state;
        if (cardStatesCache) cardStatesCache[cardKey] = st;
        if (st.v && typeof st.v === 'object') setValues(st.v);
        if (st.o && typeof st.o === 'object') setOtherText(st.o);
        setChecked(Boolean(st.c));
        setSubmitted(Boolean(st.s));
      }
    });
    return () => {
      alive = false;
      unsub?.();
    };
  }, [cardKey]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ values, otherText, checked, submitted }));
    } catch {}
    const timer = window.setTimeout(() => {
      const client = getActiveCoreClient();
      if (!client) return;
      const entry = { v: values, o: otherText, c: checked, s: submitted, t: Date.now() };
      if (cardStatesCache) cardStatesCache[cardKey] = entry;
      void client.call('card.states.set', { key: cardKey, state: entry }).catch(() => {});
    }, 450);
    return () => window.clearTimeout(timer);
  }, [cardKey, storageKey, values, otherText, checked, submitted]);

  const allFields = useMemo(() => {
    const fields: Array<{ node: any; section?: string }> = [];
    const walk = (n: any, section?: string) => {
      if (!n || typeof n !== 'object') return;
      if (['input', 'choice', 'slider', 'toggle'].includes(n.type)) {
        fields.push({ node: n, section });
      }
      const nextSec = n.type === 'section' && n.title ? String(n.title) : section;
      if (Array.isArray(n.children)) {
        for (const ch of n.children) walk(ch, nextSec);
      }
    };
    walk(root);
    return fields;
  }, [root]);

  const answerFields = useMemo(
    () => allFields.map((f) => f.node).filter((n) => n.answer !== undefined),
    [allFields],
  );

  const checkScore = useMemo(() => {
    let ok = 0;
    for (const f of answerFields) {
      if (isFieldCorrect(f, values[f.id])) ok++;
    }
    return { ok, total: answerFields.length };
  }, [answerFields, values]);

  const hasAnyInput = useMemo(() => {
    return allFields.some(({ node: f }) => {
      if (f.type === 'slider' || f.type === 'toggle') return true;
      const v = values[f.id];
      const extra = otherText[f.id]?.trim();
      if (Array.isArray(v)) return v.length > 0 || Boolean(extra);
      return (v !== undefined && String(v).trim() !== '') || Boolean(extra);
    });
  }, [allFields, values, otherText]);

  const missingRequired = useMemo(() => {
    return allFields.some(({ node: f }) => {
      if (!f.required) return false;
      const v = values[f.id];
      const extra = otherText[f.id]?.trim();
      if (Array.isArray(v)) return v.length === 0 && !extra;
      return (v === undefined || String(v).trim() === '') && !extra;
    });
  }, [allFields, values, otherText]);

  const handleSubmit = (header?: string) => {
    const groups = new Map<string | undefined, string[]>();
    let skipped = 0;

    allFields.forEach(({ node: f, section }, i) => {
      const label = f.label || f.placeholder;
      let valStr = '';
      if (f.type === 'input') {
        valStr = String(values[f.id] ?? '').trim();
      } else if (f.type === 'choice') {
        const rawVal = values[f.id];
        const picked = Array.isArray(rawVal)
          ? rawVal.map(String)
          : rawVal !== undefined && String(rawVal).trim() !== ''
            ? [String(rawVal)]
            : [];
        const extra = otherText[f.id]?.trim();
        if (extra) picked.push(extra);
        valStr = picked.join(', ');
      } else if (f.type === 'slider') {
        const cur = values[f.id] ?? f.value ?? f.min ?? 0;
        valStr = `${cur}${f.unit ? ` ${f.unit}` : ''}`;
      } else if (f.type === 'toggle') {
        const on = Boolean(values[f.id] ?? f.value);
        valStr = on ? tr(lang, 'Да') : tr(lang, 'Нет');
      }

      if (!valStr) {
        skipped++;
        return;
      }
      const prefix = label ? `${String(label).trim()} — ` : `Field ${i + 1} — `;
      const list = groups.get(section) ?? [];
      list.push(`- ${prefix}${valStr.replace(/\n+/g, ' ')}`);
      groups.set(section, list);
    });

    const out: string[] = [header || tr(lang, 'Мой ответ:')];
    groups.forEach((lines, sec) => {
      out.push('');
      if (sec) out.push(`**${sec}**\n`);
      out.push(lines.join('\n'));
    });
    if (skipped > 0) out.push(`\n${tr(lang, '(Остальные поля оставлены пустыми.)')}`);

    setSubmitted(true);
    pushStateToServer({ v: values, o: otherText, c: checked, s: true });
    onSubmitAnswers?.(out.join('\n').trim());
  };

  if (!root) return null;
  const locked = checked || submitted;

  const renderFeedback = (correct: boolean, answer: string) => (
    <div className={`devx-card-verdict ${correct ? 'ok' : 'bad'}`}>
      {correct ? <IconCircleCheck size={18} stroke={1.9} /> : <IconCircleX size={18} stroke={1.9} />}
      <span>
        {correct
          ? tr(lang, 'Верно!')
          : tr(lang, 'Ответ: {0}', String(answer).split('|')[0].trim())}
      </span>
    </div>
  );

  const renderNode = (node: any, key: string): React.ReactNode => {
    if (!node || typeof node !== 'object') return null;
    switch (node.type) {
      case 'card':
      case 'section':
        return (
          <div key={key} className={node.type === 'card' ? 'devx-form-card' : 'devx-card-section'}>
            {node.title && (
              <div className={node.type === 'card' ? 'devx-form-title' : 'devx-card-section-title'}>
                {node.title}
              </div>
            )}
            {node.subtitle && <div className="devx-form-subtitle">{node.subtitle}</div>}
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
        return (
          <React.Fragment key={key}>
            {renderCode ? (
              renderCode(String(node.code ?? ''), node.language || node.lang)
            ) : (
              <pre className="devx-code-pre">
                <code>{node.code}</code>
              </pre>
            )}
          </React.Fragment>
        );
      case 'svg':
        return <SvgArtifactBlock key={key} code={String(node.svg ?? node.code ?? '')} />;
      case 'chart':
        return <DevxChartBlock key={key} data={node} />;
      case 'map':
        return <DevxMapBlock key={key} data={node} />;
      case 'image':
        return <DevxImageBlock key={key} data={node} />;
      case 'input': {
        const verdict = checked && node.answer !== undefined ? isFieldCorrect(node, values[node.id]) : null;
        const borderState = verdict === true ? ' ok' : verdict === false ? ' bad' : '';
        return (
          <div key={key} className="devx-form-field">
            {(node.label || node.hint) && (
              <div className="devx-form-head">
                {node.label && (
                  <label className="devx-form-label">
                    {node.required ? `${node.label} *` : node.label}
                  </label>
                )}
                {node.hint && <div className="devx-form-hint">{node.hint}</div>}
              </div>
            )}
            {node.multiline ? (
              <textarea
                className={`devx-card-input multiline${borderState}`}
                rows={3}
                disabled={locked}
                placeholder={node.placeholder || tr(lang, 'Впиши свой ответ…')}
                value={String(values[node.id] ?? '')}
                onChange={(e) => setValues((p) => ({ ...p, [node.id]: e.target.value }))}
              />
            ) : (
              <input
                type={node.keyboard === 'number' || node.keyboard === 'numeric' || node.keyboard === 'integer' || node.keyboard === 'decimal' ? 'number' : node.keyboard === 'email' ? 'email' : node.keyboard === 'tel' || node.keyboard === 'phone' ? 'tel' : node.keyboard === 'url' ? 'url' : 'text'}
                className={`devx-card-input${borderState}`}
                disabled={locked}
                placeholder={node.placeholder || tr(lang, 'Впиши свой ответ…')}
                value={String(values[node.id] ?? '')}
                onChange={(e) => setValues((p) => ({ ...p, [node.id]: e.target.value }))}
              />
            )}
            {verdict !== null && renderFeedback(verdict, String(node.answer))}
          </div>
        );
      }
      case 'choice': {
        const opts: string[] = Array.isArray(node.options) ? node.options.map(String) : [];
        const multi = Boolean(node.multiple);
        const isChips = Boolean(node.chips);
        const cur = values[node.id];
        const pickedList = multi
          ? Array.isArray(cur)
            ? cur.map(String)
            : []
          : cur !== undefined && cur !== ''
            ? [String(cur)]
            : [];
        const hintText = node.hint || (multi ? tr(lang, 'Можно выбрать несколько') : undefined);

        const toggleOption = (opt: string) => {
          if (locked) return;
          if (multi) {
            const prev = Array.isArray(cur) ? cur.map(String) : [];
            const next = prev.includes(opt) ? prev.filter((x) => x !== opt) : [...prev, opt];
            setValues((p) => ({ ...p, [node.id]: next }));
          } else {
            setValues((p) => ({ ...p, [node.id]: opt }));
          }
        };

        const fieldVerdict =
          checked && node.answer !== undefined
            ? pickedList.length > 0 && pickedList.every((it) => isFieldCorrect(node, it) === true)
            : null;

        return (
          <div key={key} className="devx-form-field">
            {(node.label || hintText) && (
              <div className="devx-form-head">
                {node.label && (
                  <div className="devx-form-label">
                    {node.required ? `${node.label} *` : node.label}
                  </div>
                )}
                {hintText && <div className="devx-form-hint">{hintText}</div>}
              </div>
            )}
            <div className={isChips ? 'devx-form-chips' : 'devx-form-choice-list'}>
              {opts.map((opt) => {
                const active = pickedList.includes(opt);
                const optVerdict =
                  checked && node.answer !== undefined && active ? isFieldCorrect(node, opt) : null;
                const stateCls =
                  optVerdict === true
                    ? ' ok'
                    : optVerdict === false
                      ? ' bad'
                      : active
                        ? ' active'
                        : '';
                if (isChips) {
                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={locked}
                      className={`devx-form-chip${stateCls}`}
                      onClick={() => toggleOption(opt)}
                    >
                      {opt}
                    </button>
                  );
                }
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={locked}
                    className={`devx-form-choice-row${stateCls}`}
                    onClick={() => toggleOption(opt)}
                  >
                    <span className={`devx-form-choice-mark${multi ? ' multi' : ''}`}>
                      {active && <span className="devx-form-choice-dot" />}
                    </span>
                    <span className="devx-form-choice-text">{opt}</span>
                  </button>
                );
              })}
            </div>
            {node.other && (
              <input
                type="text"
                className="devx-card-input"
                disabled={locked}
                placeholder={tr(lang, 'Свой вариант…')}
                value={otherText[node.id] ?? ''}
                onChange={(e) => setOtherText((p) => ({ ...p, [node.id]: e.target.value }))}
              />
            )}
            {fieldVerdict !== null && renderFeedback(fieldVerdict, String(node.answer))}
          </div>
        );
      }
      case 'slider': {
        const min = Number(node.min ?? 0);
        const max = Number(node.max ?? 10);
        const step = Number(node.step ?? 1);
        const val = Number(values[node.id] ?? node.value ?? min);
        return (
          <div key={key} className="devx-form-field">
            <div className="devx-bars-top">
              <div className="devx-form-head">
                {node.label && <span className="devx-form-label">{node.label}</span>}
                {node.hint && <span className="devx-form-hint">{node.hint}</span>}
              </div>
              <span className="devx-bars-val">
                {val}
                {node.unit ? ` ${node.unit}` : ''}
              </span>
            </div>
            <input
              type="range"
              className="devx-card-slider"
              min={min}
              max={max}
              step={step}
              disabled={locked}
              value={val}
              onChange={(e) => setValues((p) => ({ ...p, [node.id]: Number(e.target.value) }))}
            />
          </div>
        );
      }
      case 'toggle': {
        const on = Boolean(values[node.id] ?? node.value);
        return (
          <div key={key} className="devx-card-toggle-row">
            <div className="devx-form-head">
              {node.label && <div className="devx-form-label">{node.label}</div>}
              {node.hint && <div className="devx-form-hint">{node.hint}</div>}
            </div>
            <button
              type="button"
              disabled={locked}
              className={`devx-toggle ${on ? 'on' : ''}`}
              onClick={() => setValues((p) => ({ ...p, [node.id]: !on }))}
            >
              <span className="devx-toggle-knob" />
            </button>
          </div>
        );
      }
      case 'score': {
        if (node.when === 'checked' && !checked) return null;
        if (node.when === 'unchecked' && checked) return null;
        if (node.when === 'unsubmitted' && submitted) return null;
        const toneCls =
          checkScore.total === 0
            ? ''
            : checkScore.ok === checkScore.total
              ? ' ok'
              : checkScore.ok === 0
                ? ' bad'
                : ' warn';
        return (
          <div key={key} className="devx-card-score">
            <div className={`devx-card-score-num${toneCls}`}>
              {checkScore.ok} / {checkScore.total}
            </div>
            {node.label && <div className="devx-card-score-label">{node.label}</div>}
          </div>
        );
      }
      case 'button': {
        const when = node.when || 'always';
        if (when === 'unchecked' && checked) return null;
        if (when === 'checked' && !checked) return null;
        if (when === 'unsubmitted' && submitted) return null;
        const action = node.action || 'submit';
        const isSubmit = action === 'submit';
        const disabled = isSubmit ? submitted || !hasAnyInput || missingRequired : false;
        const isOutline = node.style === 'outline';
        const btnLabel =
          submitted && isSubmit
            ? node.sentLabel || tr(lang, 'Отправлено')
            : node.label || tr(lang, 'Отправить');
        return (
          <button
            key={key}
            type="button"
            disabled={disabled}
            className={`devx-pill-btn ${isOutline ? 'outline' : 'filled'}`}
            onClick={() => {
              if (action === 'check') {
                setChecked(true);
                pushStateToServer({ v: values, o: otherText, c: true, s: submitted });
              } else if (action === 'reset') {
                const initVals = collectInitialValues(root);
                setChecked(false);
                setSubmitted(false);
                setValues(initVals);
                setOtherText({});
                pushStateToServer({ v: initVals, o: {}, c: false, s: false });
              } else if (action === 'submit') {
                handleSubmit(node.header);
              }
            }}
          >
            {btnLabel}
          </button>
        );
      }
      default:
        return null;
    }
  };

  return <>{renderNode(root, 'root')}</>;
}
