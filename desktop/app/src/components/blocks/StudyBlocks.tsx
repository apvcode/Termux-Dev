import React, { useMemo, useState } from 'react';
import {
  IconAlertTriangle,
  IconArrowRight,
  IconBook,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconInfoCircle,
  IconLighter,
  IconRotate,
} from '@tabler/icons-react';
import { tr, useAppLang } from '../../i18n';
import type { MarkdownRenderer } from './RichAnswerBlocks';

interface LongDivStep {
  num: string;
  sub: string;
  col: number;
  rem: string;
  bring: string;
}

function computeLongDivisionSteps(dividend: string, divisor: string): {
  dividend: string;
  divisor: string;
  quotient: string;
  steps: LongDivStep[];
  remainder: string;
} | null {
  const dd = dividend.trim();
  const dv = divisor.trim();
  if (!dd || !dv || !/^\d+$/.test(dd) || !/^\d+$/.test(dv)) return null;
  const d = Number(dv);
  if (!Number.isSafeInteger(d) || d <= 0) return null;
  const ddVal = Number(dd);
  if (Number.isSafeInteger(ddVal) && ddVal < d) {
    return { dividend: dd, divisor: dv, quotient: '0', steps: [], remainder: String(ddVal) };
  }

  let quotient = '';
  const steps: LongDivStep[] = [];
  let cur = 0;
  let started = false;
  let i = 0;

  while (i < dd.length) {
    cur = cur * 10 + Number(dd[i]);
    if (!started && cur < d) {
      i++;
      continue;
    }
    started = true;
    if (cur >= d) {
      const qDigit = Math.floor(cur / d);
      const subVal = qDigit * d;
      const remVal = cur - subVal;
      quotient += String(qDigit);
      const stepNum = String(cur);
      cur = remVal;

      let bring = '';
      let j = i + 1;
      let peek = remVal;
      while (j < dd.length) {
        const nextDigit = Number(dd[j]);
        peek = peek * 10 + nextDigit;
        bring += String(nextDigit);
        if (peek >= d) break;
        quotient += '0';
        j++;
      }

      steps.push({
        num: stepNum,
        sub: String(subVal),
        col: i,
        rem: String(remVal),
        bring,
      });

      if (j > i + 1 && peek < d) {
        cur = peek;
        i = dd.length;
        break;
      }
      i++;
    } else {
      i++;
    }
  }

  return {
    dividend: dd,
    divisor: dv,
    quotient: quotient || '0',
    steps,
    remainder: String(cur),
  };
}

export function DevxColumnBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const op = String(data?.op || '+').trim();

  if (op === '/') {
    const dividend = String(data?.dividend ?? data?.a ?? '');
    const divisor = String(data?.divisor ?? data?.b ?? '');
    const computed = useMemo(() => computeLongDivisionSteps(dividend, divisor), [dividend, divisor]);
    const steps: LongDivStep[] = Array.isArray(data?.steps) && data.steps.length > 0
      ? data.steps
      : computed?.steps ?? [];
    const quotient = String(data?.quotient ?? computed?.quotient ?? '?');
    const remainder = String(data?.remainder ?? computed?.remainder ?? '0');

    return (
      <div className="devx-rich-card devx-study-grid-card">
        {data?.title && <div className="devx-rich-card-title">{data.title}</div>}
        <div className="devx-longdiv-wrap">
          <div className="devx-longdiv-left">
            <div className="devx-longdiv-row">{dividend}</div>
            {steps.map((st, idx) => {
              const pad = Math.max(0, st.col + 1 - st.sub.length);
              const subLine = `${' '.repeat(pad)}${st.sub}`;
              const nextLineVal = `${st.rem}${st.bring}`;
              const nextCol = st.col + st.bring.length;
              const nextPad = Math.max(0, nextCol + 1 - nextLineVal.length);
              const remLine = `${' '.repeat(nextPad)}${nextLineVal}`;
              return (
                <React.Fragment key={idx}>
                  <div className="devx-longdiv-row sub">
                    <span className="devx-longdiv-minus">−</span>
                    <span>{subLine}</span>
                  </div>
                  <div className="devx-longdiv-rule" />
                  <div className="devx-longdiv-row">
                    {idx === steps.length - 1 ? remLine : remLine}
                  </div>
                </React.Fragment>
              );
            })}
            {steps.length === 0 && (
              <div className="devx-session-meta">{tr(lang, 'Остаток: {0}', remainder)}</div>
            )}
          </div>
          <div className="devx-longdiv-right">
            <div className="devx-longdiv-divisor">{divisor}</div>
            <div className="devx-longdiv-quotient">{quotient}</div>
          </div>
        </div>
      </div>
    );
  }

  const a = String(data?.a ?? '');
  const b = String(data?.b ?? '');
  const carries = data?.carries ? String(data.carries) : '';
  const partials: string[] = Array.isArray(data?.partials) ? data.partials.map(String) : [];
  const result = String(data?.result ?? '');
  const maxLen = Math.max(a.length, b.length, carries.length, result.length, ...partials.map((p) => p.length));
  const padRight = (s: string) => s.padStart(maxLen, ' ');

  return (
    <div className="devx-rich-card devx-study-grid-card">
      {data?.title && <div className="devx-rich-card-title">{data.title}</div>}
      <div className="devx-colmath">
        {carries && <div className="devx-colmath-carries">{padRight(carries)}</div>}
        <div className="devx-colmath-row">{padRight(a)}</div>
        <div className="devx-colmath-row op">
          <span className="devx-colmath-op">{op}</span>
          <span>{padRight(b)}</span>
        </div>
        <div className="devx-colmath-rule" />
        {partials.map((p, idx) => (
          <div key={idx} className="devx-colmath-row partial">{padRight(p)}</div>
        ))}
        {partials.length > 0 && <div className="devx-colmath-rule" />}
        <div className="devx-colmath-row result">{padRight(result)}</div>
      </div>
    </div>
  );
}

export function DevxGivenBlock({
  data,
  renderMd,
}: {
  data: any;
  renderMd: MarkdownRenderer;
}) {
  const lang = useAppLang();
  const given: string[] = Array.isArray(data?.given) ? data.given.map(String) : [];
  const si: string[] = Array.isArray(data?.si) ? data.si.map(String) : [];
  const find: string[] = Array.isArray(data?.find) ? data.find.map(String) : [];

  return (
    <div className="devx-rich-card">
      {data?.title && <div className="devx-rich-card-title">{data.title}</div>}
      <div className="devx-given-grid">
        <div className="devx-given-left">
          <div className="devx-given-col">
            <div className="devx-given-head">{tr(lang, 'Дано:')}</div>
            {given.map((g, i) => (
              <div key={i} className="devx-given-item">{renderMd(g)}</div>
            ))}
            {find.length > 0 && (
              <>
                <div className="devx-given-divider" />
                <div className="devx-given-head">{tr(lang, 'Найти:')}</div>
                {find.map((f, i) => (
                  <div key={i} className="devx-given-item">{renderMd(f)}</div>
                ))}
              </>
            )}
          </div>
          {si.length > 0 && (
            <div className="devx-given-si">
              <div className="devx-given-head">{tr(lang, 'СИ:')}</div>
              {si.map((s, i) => (
                <div key={i} className="devx-given-item">{renderMd(s)}</div>
              ))}
            </div>
          )}
        </div>
        <div className="devx-given-right">
          <div className="devx-given-head">{tr(lang, 'Решение:')}</div>
          {data?.solution && <div className="devx-given-sol">{renderMd(String(data.solution))}</div>}
          {data?.answer && (
            <div className="devx-given-ans">
              <strong>{tr(lang, 'Ответ:')}</strong> {renderMd(String(data.answer))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function DevxNumberlineBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const points: Array<{ value: string; closed?: boolean }> = Array.isArray(data?.points) ? data.points : [];
  const signs: string[] = Array.isArray(data?.signs) ? data.signs.map(String) : [];
  const shaded: boolean[] = Array.isArray(data?.shaded) ? data.shaded.map(Boolean) : [];
  if (points.length === 0) return null;

  const W = 460;
  const H = 96;
  const axisY = 50;
  const startX = 36;
  const endX = W - 36;
  const span = endX - startX;
  const xs = points.map((_, i) => startX + ((i + 1) / (points.length + 1)) * span);
  const segBounds = [startX - 16, ...xs, endX + 8];

  return (
    <div className="devx-rich-card">
      {data?.title && <div className="devx-rich-card-title">{data.title}</div>}
      <svg viewBox={`0 0 ${W} ${H}`} className="devx-numberline-svg">
        <defs>
          <pattern id="devx-hatch" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
            <line x1="0" y1="0" x2="0" y2="6" stroke="#60A5FA" strokeWidth="1.5" opacity="0.55" />
          </pattern>
        </defs>
        {shaded.map((isOn, idx) => {
          if (!isOn || idx >= segBounds.length - 1) return null;
          const x1 = segBounds[idx];
          const x2 = segBounds[idx + 1];
          return <rect key={`sh-${idx}`} x={x1} y={axisY - 14} width={Math.max(4, x2 - x1)} height={14} fill="url(#devx-hatch)" />;
        })}

        <line x1={18} y1={axisY} x2={W - 18} y2={axisY} stroke="var(--devx-text)" strokeWidth={1.6} />
        <polyline points={`${W - 25},${axisY - 5} ${W - 17},${axisY} ${W - 25},${axisY + 5}`} fill="none" stroke="var(--devx-text)" strokeWidth={1.6} />
        <text x={W - 12} y={axisY + 14} fontSize="11" fill="var(--devx-text-secondary)">x</text>

        {signs.map((sgn, idx) => {
          if (idx >= segBounds.length - 1) return null;
          const midX = (segBounds[idx] + segBounds[idx + 1]) / 2;
          return (
            <text
              key={`sg-${idx}`}
              x={midX}
              y={axisY - 22}
              textAnchor="middle"
              fontSize="13"
              fontWeight="700"
              fill={sgn.includes('+') ? '#4ADE80' : '#F87171'}
            >
              {sgn}
            </text>
          );
        })}

        {points.map((pt, i) => (
          <g key={`pt-${i}`}>
            <circle
              cx={xs[i]}
              cy={axisY}
              r={5}
              fill={pt.closed ? '#60A5FA' : 'var(--devx-card)'}
              stroke="#60A5FA"
              strokeWidth={2}
            />
            <text x={xs[i]} y={axisY + 22} textAnchor="middle" fontSize="12" fill="var(--devx-text)">
              {pt.value}
            </text>
          </g>
        ))}
      </svg>
      {data?.answer && <div className="devx-numberline-ans">{tr(lang, 'Ответ: {0}', data.answer)}</div>}
    </div>
  );
}

const ELEMENT_COLORS: Record<string, string> = {
  metal: '#60A5FA',
  nonmetal: '#4ADE80',
  noble: '#C084FC',
  halogen: '#FBBF24',
  metalloid: '#2DD4BF',
  alkali: '#F87171',
  lanthanide: '#F472B6',
};

export function DevxElementBlock({ data }: { data: any }) {
  const lang = useAppLang();
  const accent = ELEMENT_COLORS[String(data?.category || '').toLowerCase()] || '#60A5FA';
  const metaParts = [
    data?.period ? tr(lang, 'Период {0}', data.period) : '',
    data?.group ? tr(lang, 'Группа {0}', data.group) : '',
    data?.valence ? tr(lang, 'Валентность {0}', data.valence) : '',
  ].filter(Boolean);
  return (
    <div className="devx-rich-card devx-element-card" style={{ borderColor: `color-mix(in srgb, ${accent} 40%, var(--devx-outline))` }}>
      <div className="devx-element-badge" style={{ backgroundColor: `color-mix(in srgb, ${accent} 16%, transparent)`, borderColor: `color-mix(in srgb, ${accent} 45%, transparent)` }}>
        <div className="devx-element-num">{data?.number}</div>
        <div className="devx-element-sym" style={{ color: accent }}>{data?.symbol}</div>
        <div className="devx-element-mass">{data?.mass}</div>
      </div>
      <div className="devx-element-meta">
        <div className="devx-rich-card-title" style={{ marginBottom: 4 }}>{data?.name}</div>
        {metaParts.length > 0 && <div className="devx-session-meta">{metaParts.join(' · ')}</div>}
        {data?.config && <div className="devx-element-cfg">{data.config}</div>}
        {Array.isArray(data?.shells) && data.shells.length > 0 && (
          <div className="devx-session-meta">{tr(lang, 'Оболочки: {0}', data.shells.join(' · '))}</div>
        )}
      </div>
    </div>
  );
}

export function DevxMorphemeBlock({ data }: { data: any }) {
  const parts: Array<{ text: string; kind: string }> = Array.isArray(data?.parts) ? data.parts : [];
  if (parts.length === 0) return null;
  const stemRange: number[] = Array.isArray(data?.stem) ? data.stem : [];

  const renderMarkSvg = (kind: string) => {
    switch (kind) {
      case 'prefix':
        return (
          <svg viewBox="0 0 100 16" preserveAspectRatio="none" className="devx-morph-svg">
            <polyline points="2,4 96,4 96,14" fill="none" stroke="#60A5FA" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
          </svg>
        );
      case 'root':
        return (
          <svg viewBox="0 0 100 16" preserveAspectRatio="none" className="devx-morph-svg">
            <path d="M 2,14 Q 50,-2 98,14" fill="none" stroke="#4ADE80" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
          </svg>
        );
      case 'suffix':
        return (
          <svg viewBox="0 0 100 16" preserveAspectRatio="none" className="devx-morph-svg">
            <polyline points="2,14 50,2 98,14" fill="none" stroke="#FBBF24" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
          </svg>
        );
      case 'postfix':
        return (
          <svg viewBox="0 0 100 16" preserveAspectRatio="none" className="devx-morph-svg">
            <polyline points="2,14 50,3 98,14" fill="none" stroke="#C084FC" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
          </svg>
        );
      default:
        return <div className="devx-morph-spacer" />;
    }
  };

  return (
    <div className="devx-rich-card">
      <div className="devx-morph-word">
        {parts.map((p, idx) => {
          const inStem = stemRange.length === 2 && idx >= stemRange[0] && idx <= stemRange[1];
          return (
            <div key={idx} className={`devx-morph-part kind-${p.kind}`}>
              {renderMarkSvg(p.kind)}
              <span className={`devx-morph-text${p.kind === 'ending' ? ' ending' : ''}${inStem ? ' stem' : ''}`}>
                {p.text}
              </span>
            </div>
          );
        })}
      </div>
      {data?.note && <div className="devx-session-meta" style={{ marginTop: 8 }}>{data.note}</div>}
    </div>
  );
}

function getCalloutMeta(lang: ReturnType<typeof useAppLang>, kind: string): { color: string; icon: React.ComponentType<any>; title: string } {
  switch (kind) {
    case 'rule':
      return { color: '#60A5FA', icon: IconBook, title: tr(lang, 'Правило') };
    case 'remember':
      return { color: '#C084FC', icon: IconLighter, title: tr(lang, 'Запомнить') };
    case 'warning':
      return { color: '#FBBF24', icon: IconAlertTriangle, title: tr(lang, 'Внимание') };
    case 'example':
      return { color: '#2DD4BF', icon: IconArrowRight, title: tr(lang, 'Пример') };
    case 'answer':
      return { color: '#4ADE80', icon: IconCheck, title: tr(lang, 'Ответ') };
    default:
      return { color: '#9CA3AF', icon: IconInfoCircle, title: tr(lang, 'Заметка') };
  }
}

export function DevxCalloutBlock({
  data,
  renderMd,
}: {
  data: any;
  renderMd: MarkdownRenderer;
}) {
  const lang = useAppLang();
  const kind = String(data?.kind || 'info').toLowerCase();
  const meta = getCalloutMeta(lang, kind);
  const Icon = meta.icon;
  return (
    <div
      className="devx-callout-card"
      style={{
        borderLeftColor: meta.color,
        backgroundColor: `color-mix(in srgb, ${meta.color} 9%, var(--devx-card))`,
      }}
    >
      <div className="devx-callout-head" style={{ color: meta.color }}>
        <Icon size={16} />
        <span>{data?.title || meta.title}</span>
      </div>
      {data?.body && <div className="devx-callout-body">{renderMd(String(data.body))}</div>}
    </div>
  );
}

export function DevxStepsBlock({
  data,
  renderMd,
}: {
  data: any;
  renderMd: MarkdownRenderer;
}) {
  const lang = useAppLang();
  const steps: Array<{ title?: string; body?: string }> = Array.isArray(data?.steps) ? data.steps : [];
  const [revealedCount, setRevealedCount] = useState(1);
  if (steps.length === 0) return null;
  const allShown = revealedCount >= steps.length;

  return (
    <div className="devx-rich-card">
      {data?.title && <div className="devx-rich-card-title">{data.title}</div>}
      <div className="devx-steps-list">
        {steps.slice(0, revealedCount).map((st, idx) => (
          <div key={idx} className="devx-step-item">
            <div className="devx-step-num">{idx + 1}</div>
            <div className="devx-step-content">
              {st.title && <div className="devx-step-title">{st.title}</div>}
              {st.body && <div className="devx-step-body">{renderMd(String(st.body))}</div>}
            </div>
          </div>
        ))}
      </div>
      {allShown && data?.answer && (
        <div className="devx-given-ans" style={{ marginTop: 10 }}>
          <strong>{tr(lang, 'Ответ:')}</strong> {renderMd(String(data.answer))}
        </div>
      )}
      {!allShown && (
        <div className="devx-steps-actions">
          <button
            type="button"
            className="devx-step-pill primary"
            onClick={() => setRevealedCount((c) => Math.min(steps.length, c + 1))}
          >
            <span>{tr(lang, 'Следующий шаг ({0}/{1})', revealedCount, steps.length)}</span>
          </button>
          <button
            type="button"
            className="devx-step-pill secondary"
            onClick={() => setRevealedCount(steps.length)}
          >
            <span>{tr(lang, 'Показать все')}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function DevxFlashcardBlock({
  data,
  renderMd,
}: {
  data: any;
  renderMd: MarkdownRenderer;
}) {
  const lang = useAppLang();
  const cards: Array<{ front: string; back: string; hint?: string }> = Array.isArray(data?.cards) ? data.cards : [];
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  if (cards.length === 0) return null;
  const cur = cards[idx] || cards[0];

  return (
    <div className="devx-rich-card">
      <div className="devx-bars-top" style={{ marginBottom: 10 }}>
        <span className="devx-rich-card-title" style={{ marginBottom: 0 }}>
          {data?.title || tr(lang, 'Карточки для запоминания')}
        </span>
        {cards.length > 1 && (
          <span className="devx-session-meta">
            {idx + 1} / {cards.length}
          </span>
        )}
      </div>
      <div
        role="button"
        tabIndex={0}
        className={`devx-flashcard-face${flipped ? ' flipped' : ''}`}
        onClick={() => setFlipped((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            setFlipped((v) => !v);
          }
        }}
      >
        <div className="devx-flashcard-head">
          <span className="devx-flashcard-tag">{flipped ? tr(lang, 'Ответ') : tr(lang, 'Вопрос')}</span>
          <span className="devx-flashcard-tap">{tr(lang, 'Нажми, чтобы перевернуть')}</span>
        </div>
        <div className="devx-flashcard-content">{renderMd(flipped ? String(cur.back) : String(cur.front))}</div>
        {!flipped && showHint && cur.hint && (
          <div className="devx-flashcard-hint">{tr(lang, 'Подсказка: {0}', cur.hint)}</div>
        )}
      </div>
      <div className="devx-flashcard-nav">
        <div className="devx-flashcard-nav-group">
          {cards.length > 1 ? (
            <>
              <button
                type="button"
                className="devx-ghost-pill"
                onClick={() => {
                  setIdx((i) => (i > 0 ? i - 1 : cards.length - 1));
                  setFlipped(false);
                  setShowHint(false);
                }}
              >
                {tr(lang, 'Назад')}
              </button>
              <button
                type="button"
                className="devx-ghost-pill"
                onClick={() => {
                  setIdx((i) => (i + 1) % cards.length);
                  setFlipped(false);
                  setShowHint(false);
                }}
              >
                {tr(lang, 'Дальше')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="devx-ghost-pill"
              onClick={() => setFlipped((v) => !v)}
            >
              {flipped ? tr(lang, 'Показать вопрос') : tr(lang, 'Показать ответ')}
            </button>
          )}
        </div>
        <div className="devx-flashcard-nav-group">
          {!flipped && cur.hint && (
            <button
              type="button"
              className="devx-ghost-pill"
              onClick={() => setShowHint((v) => !v)}
            >
              {showHint ? tr(lang, 'Скрыть подсказку') : tr(lang, 'Подсказка')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
