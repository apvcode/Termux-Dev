import React, { useMemo, useState } from 'react';
import { tr, useAppLang } from '../i18n';

export type OfficeChartType = 'pie' | 'doughnut' | 'bar' | 'line';

export interface OfficeChartSeries {
  name: string;
  values: number[];
}

export interface OfficeChartData {
  type: OfficeChartType;
  title?: string;
  categories: string[];
  series: OfficeChartSeries[];
}

const CHART_COLORS = [
  '#3B82F6',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#8B5CF6',
  '#06B6D4',
  '#EC4899',
  '#F97316',
  '#14B8A6',
  '#6366F1',
];

function formatNum(v: number): string {
  if (!Number.isFinite(v)) return '0';
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (Math.abs(v) >= 10_000) return `${Math.round(v).toLocaleString()}`;
  const r = Math.round(v * 100) / 100;
  return r.toLocaleString();
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const delta = Math.min(359.99, Math.max(0.01, endAngle - startAngle));
  const start = polarToCartesian(cx, cy, r, startAngle + delta);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const large = delta > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${large} 0 ${end.x} ${end.y} Z`;
}

function ringArcPath(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startAngle: number,
  endAngle: number,
): string {
  const delta = Math.min(359.99, Math.max(0.01, endAngle - startAngle));
  const oStart = polarToCartesian(cx, cy, rOuter, startAngle + delta);
  const oEnd = polarToCartesian(cx, cy, rOuter, startAngle);
  const iStart = polarToCartesian(cx, cy, rInner, startAngle + delta);
  const iEnd = polarToCartesian(cx, cy, rInner, startAngle);
  const large = delta > 180 ? 1 : 0;
  return [
    `M ${oStart.x} ${oStart.y}`,
    `A ${rOuter} ${rOuter} 0 ${large} 0 ${oEnd.x} ${oEnd.y}`,
    `L ${iEnd.x} ${iEnd.y}`,
    `A ${rInner} ${rInner} 0 ${large} 1 ${iStart.x} ${iStart.y}`,
    'Z',
  ].join(' ');
}

interface OfficeChartViewProps {
  chart: OfficeChartData;
  compact?: boolean;
}

export function OfficeChartView({ chart, compact = false }: OfficeChartViewProps) {
  const lang = useAppLang();
  const [hovered, setHovered] = useState<{ label: string; value: number; pct?: number; series?: string } | null>(null);
  const [activeSlice, setActiveSlice] = useState<number | null>(null);

  const isPieLike = chart.type === 'pie' || chart.type === 'doughnut';
  const primarySeries = chart.series[0];

  const pieSlices = useMemo(() => {
    if (!isPieLike || !primarySeries) return [];
    const values = primarySeries.values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
    const total = values.reduce((a, b) => a + b, 0);
    if (total <= 0) return [];
    let angle = 0;
    return values.map((val, i) => {
      const pct = (val / total) * 100;
      const sweep = (val / total) * 360;
      const start = angle;
      const end = angle + sweep;
      angle = end;
      return {
        index: i,
        label: chart.categories[i] || String(i + 1),
        value: val,
        pct,
        start,
        end,
        mid: start + sweep / 2,
        color: CHART_COLORS[i % CHART_COLORS.length],
      };
    });
  }, [isPieLike, primarySeries, chart.categories]);

  const totalValue = useMemo(
    () => (primarySeries ? primarySeries.values.reduce((a, b) => a + (Number.isFinite(b) && b > 0 ? b : 0), 0) : 0),
    [primarySeries],
  );

  const maxVal = useMemo(() => {
    let m = 0;
    for (const s of chart.series) {
      for (const v of s.values) {
        if (Number.isFinite(v) && v > m) m = v;
      }
    }
    return m > 0 ? m : 1;
  }, [chart.series]);

  if (isPieLike) {
    const size = compact ? 168 : 220;
    const cx = size / 2;
    const cy = size / 2;
    const r = size / 2 - 14;
    const innerR = chart.type === 'doughnut' ? r * 0.56 : 0;
    const selectedSlice = activeSlice !== null ? pieSlices[activeSlice] : null;

    return (
      <div className={`devx-chart-card${compact ? ' compact' : ''}`}>
        <div className="devx-chart-head">
          <div className="devx-chart-title">{chart.title || (chart.type === 'doughnut' ? tr(lang, 'Кольцевая диаграмма') : tr(lang, 'Круговая диаграмма'))}</div>
          {hovered && (
            <div className="devx-chart-tooltip-pill">
              <span className="devx-chart-tt-label">{hovered.label}</span>
              <span className="devx-chart-tt-val">
                {formatNum(hovered.value)}
                {hovered.pct !== undefined ? ` (${hovered.pct.toFixed(1)}%)` : ''}
              </span>
            </div>
          )}
        </div>
        <div className="devx-chart-pie-layout">
          <div className="devx-chart-svg-wrap" style={{ width: size, height: size }}>
            <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="devx-chart-pie-svg">
              {pieSlices.length === 0 ? (
                <circle cx={cx} cy={cy} r={r} fill="rgba(148,163,184,0.2)" />
              ) : (
                pieSlices.map((sl) => {
                  const isActive = activeSlice === sl.index;
                  const rad = ((sl.mid - 90) * Math.PI) / 180;
                  const dx = isActive ? Math.cos(rad) * 7 : 0;
                  const dy = isActive ? Math.sin(rad) * 7 : 0;
                  const d =
                    chart.type === 'doughnut'
                      ? ringArcPath(cx, cy, r, innerR, sl.start, sl.end)
                      : arcPath(cx, cy, r, sl.start, sl.end);
                  return (
                    <path
                      key={sl.index}
                      d={d}
                      fill={sl.color}
                      stroke="rgba(15,23,42,0.22)"
                      strokeWidth="1.5"
                      className="devx-chart-slice"
                      style={{
                        transform: `translate(${dx}px, ${dy}px)`,
                        opacity: activeSlice !== null && !isActive ? 0.52 : 1,
                        animationDelay: `${sl.index * 40}ms`,
                      }}
                      onMouseEnter={() => {
                        setActiveSlice(sl.index);
                        setHovered({ label: sl.label, value: sl.value, pct: sl.pct });
                      }}
                      onMouseLeave={() => {
                        setActiveSlice(null);
                        setHovered(null);
                      }}
                      onClick={() => setActiveSlice((prev) => (prev === sl.index ? null : sl.index))}
                    />
                  );
                })
              )}
            </svg>
            {chart.type === 'doughnut' && (
              <div className="devx-chart-center-label">
                <div className="devx-chart-center-num">
                  {selectedSlice ? `${selectedSlice.pct.toFixed(1)}%` : formatNum(totalValue)}
                </div>
                <div className="devx-chart-center-sub">
                  {selectedSlice ? selectedSlice.label : tr(lang, 'Итого')}
                </div>
              </div>
            )}
          </div>
          <div className="devx-chart-legend">
            {pieSlices.map((sl) => (
              <button
                key={sl.index}
                type="button"
                className={`devx-chart-legend-item${activeSlice === sl.index ? ' active' : ''}`}
                onMouseEnter={() => {
                  setActiveSlice(sl.index);
                  setHovered({ label: sl.label, value: sl.value, pct: sl.pct });
                }}
                onMouseLeave={() => {
                  setActiveSlice(null);
                  setHovered(null);
                }}
                onClick={() => setActiveSlice((prev) => (prev === sl.index ? null : sl.index))}
              >
                <span className="devx-chart-dot" style={{ background: sl.color }} />
                <span className="devx-chart-leg-name">{sl.label}</span>
                <span className="devx-chart-leg-pct">{sl.pct.toFixed(1)}%</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Bar & Line charts
  const w = 520;
  const h = compact ? 175 : 220;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const cats = chart.categories.length > 0 ? chart.categories : (primarySeries?.values ?? []).map((_, i) => String(i + 1));
  const stepX = plotW / Math.max(1, cats.length);

  return (
    <div className={`devx-chart-card${compact ? ' compact' : ''}`}>
      <div className="devx-chart-head">
        <div className="devx-chart-title">
          {chart.title || (chart.type === 'line' ? tr(lang, 'График') : tr(lang, 'Гистограмма'))}
        </div>
        {hovered && (
          <div className="devx-chart-tooltip-pill">
            {hovered.series && <span className="devx-chart-tt-ser">{hovered.series}:</span>}
            <span className="devx-chart-tt-label">{hovered.label}</span>
            <span className="devx-chart-tt-val">{formatNum(hovered.value)}</span>
          </div>
        )}
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="devx-chart-axis-svg" preserveAspectRatio="xMidYMid meet">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padT + plotH - t * plotH;
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(148,163,184,0.18)" strokeDasharray={t === 0 ? undefined : '3 3'} />
              <text x={padL - 6} y={y + 4} textAnchor="end" className="devx-chart-tick">
                {formatNum(maxVal * t)}
              </text>
            </g>
          );
        })}

        {chart.type === 'bar'
          ? cats.map((cat, ci) => {
              const serCount = Math.max(1, chart.series.length);
              const groupW = stepX * 0.72;
              const barW = Math.max(4, groupW / serCount - 2);
              const gx = padL + ci * stepX + (stepX - groupW) / 2;
              return (
                <g key={ci}>
                  {chart.series.map((s, si) => {
                    const raw = s.values[ci] ?? 0;
                    const val = Number.isFinite(raw) && raw > 0 ? raw : 0;
                    const bh = (val / maxVal) * plotH;
                    const bx = gx + si * (barW + 2);
                    const by = padT + plotH - bh;
                    return (
                      <rect
                        key={si}
                        x={bx}
                        y={by}
                        width={barW}
                        height={Math.max(1, bh)}
                        rx={4}
                        fill={CHART_COLORS[si % CHART_COLORS.length]}
                        className="devx-chart-bar"
                        style={{ animationDelay: `${ci * 30}ms` }}
                        onMouseEnter={() => setHovered({ label: cat, value: raw, series: chart.series.length > 1 ? s.name : undefined })}
                        onMouseLeave={() => setHovered(null)}
                      />
                    );
                  })}
                  <text
                    x={padL + ci * stepX + stepX / 2}
                    y={h - 10}
                    textAnchor="middle"
                    className="devx-chart-cat"
                  >
                    {cat.length > 10 ? `${cat.slice(0, 9)}…` : cat}
                  </text>
                </g>
              );
            })
          : chart.series.map((s, si) => {
              const color = CHART_COLORS[si % CHART_COLORS.length];
              const pts = cats.map((cat, ci) => {
                const raw = s.values[ci] ?? 0;
                const val = Number.isFinite(raw) ? Math.max(0, raw) : 0;
                const x = padL + (cats.length === 1 ? plotW / 2 : (ci / (cats.length - 1)) * plotW);
                const y = padT + plotH - (val / maxVal) * plotH;
                return { x, y, val, cat };
              });
              const poly = pts.map((p) => `${p.x},${p.y}`).join(' ');
              const area =
                pts.length > 1
                  ? `M ${pts[0].x},${padT + plotH} L ${pts.map((p) => `${p.x},${p.y}`).join(' L ')} L ${pts[pts.length - 1].x},${padT + plotH} Z`
                  : '';
              return (
                <g key={si}>
                  {area && si === 0 && <path d={area} fill={color} fillOpacity={0.14} />}
                  <polyline points={poly} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" className="devx-chart-line" />
                  {pts.map((p, ci) => (
                    <g key={ci}>
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={4.5}
                        fill={color}
                        stroke="var(--bg-surface, #0f172a)"
                        strokeWidth={1.8}
                        className="devx-chart-dot-pt"
                        onMouseEnter={() => setHovered({ label: p.cat, value: p.val, series: chart.series.length > 1 ? s.name : undefined })}
                        onMouseLeave={() => setHovered(null)}
                      />
                      {si === 0 && (
                        <text x={p.x} y={h - 10} textAnchor="middle" className="devx-chart-cat">
                          {p.cat.length > 10 ? `${p.cat.slice(0, 9)}…` : p.cat}
                        </text>
                      )}
                    </g>
                  ))}
                </g>
              );
            })}
      </svg>

      {chart.series.length > 1 && (
        <div className="devx-chart-legend inline">
          {chart.series.map((s, si) => (
            <div key={si} className="devx-chart-legend-item static">
              <span className="devx-chart-dot" style={{ background: CHART_COLORS[si % CHART_COLORS.length] }} />
              <span className="devx-chart-leg-name">{s.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
