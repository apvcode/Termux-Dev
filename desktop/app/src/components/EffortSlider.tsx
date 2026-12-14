import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type LangId, tr, useAppLang } from '../i18n';

export interface EffortStep {
  value: string | null;
  label: string;
}

export function getEffortDisplayLabel(lang: LangId, level: string | null): string {
  if (!level) return tr(lang, 'Авто');
  switch (level) {
    case 'off':
      return tr(lang, 'Выкл.');
    case 'low':
      return tr(lang, 'Низкий');
    case 'normal':
    case 'medium':
      return tr(lang, 'Средний');
    case 'high':
      return tr(lang, 'Высокий');
    case 'xhigh':
      return tr(lang, 'Очень высокий');
    case 'max':
      return tr(lang, 'Максимум');
    default:
      return level;
  }
}

interface EffortSliderProps {
  levels: string[];
  value: string | null;
  onChange: (level: string | null) => void | Promise<void>;
  caption?: string;
  disabled?: boolean;
}

interface SparkleParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  speed: number;
  kind: 'dot' | 'star';
  tint: string;
  burst?: boolean;
  life?: number;
  maxLife?: number;
}

const SPARKLE_TINTS = [
  '255, 255, 255',
  '233, 213, 255',
  '196, 181, 253',
  '147, 197, 253',
];

function createAmbientSparkle(w: number, h: number, randomX = true): SparkleParticle {
  return {
    x: randomX ? Math.random() * Math.max(24, w) : Math.random() * 14,
    y: 3 + Math.random() * Math.max(4, h - 6),
    vx: 6 + Math.random() * 14,
    vy: (Math.random() - 0.5) * 4.5,
    size: 0.9 + Math.random() * 1.45,
    phase: Math.random() * Math.PI * 2,
    speed: 2.2 + Math.random() * 3.4,
    kind: Math.random() < 0.28 ? 'star' : 'dot',
    tint: SPARKLE_TINTS[Math.floor(Math.random() * SPARKLE_TINTS.length)]!,
  };
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  alpha: number,
  tint: string,
) {
  const outer = r * 2.15;
  const inner = outer * 0.24;
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(0, -outer);
  ctx.quadraticCurveTo(inner, -inner, outer, 0);
  ctx.quadraticCurveTo(inner, inner, 0, outer);
  ctx.quadraticCurveTo(-inner, inner, -outer, 0);
  ctx.quadraticCurveTo(-inner, -inner, 0, -outer);
  ctx.closePath();
  ctx.fillStyle = `rgba(${tint}, ${alpha})`;
  ctx.shadowColor = `rgba(${tint}, ${Math.min(1, alpha * 0.9)})`;
  ctx.shadowBlur = r * 3.5;
  ctx.fill();
  ctx.restore();
}

export const EffortSlider = memo(function EffortSlider({
  levels,
  value,
  onChange,
  caption,
  disabled = false,
}: EffortSliderProps) {
  const lang = useAppLang();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const sparkleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerDownClientXRef = useRef<number | null>(null);
  const didDragMoveRef = useRef(false);

  const steps: EffortStep[] = useMemo(
    () => [
      { value: null, label: tr(lang, 'Авто') },
      ...levels.map((lvl) => ({ value: lvl, label: getEffortDisplayLabel(lang, lvl) })),
    ],
    [lang, levels],
  );

  const activeIndex = useMemo(() => {
    const idx = steps.findIndex((s) => s.value === value);
    return idx >= 0 ? idx : 0;
  }, [steps, value]);

  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const maxIndex = Math.max(1, steps.length - 1);

  const ratioFromClientX = useCallback((clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    // Thumb radius is 10px + 2px padding = 12px from each edge
    const pad = 12;
    const usable = Math.max(1, rect.width - pad * 2);
    const raw = (clientX - (rect.left + pad)) / usable;
    return Math.min(1, Math.max(0, raw));
  }, []);

  const indexFromRatio = useCallback(
    (ratio: number): number => {
      if (steps.length <= 1) return 0;
      return Math.min(steps.length - 1, Math.max(0, Math.round(ratio * maxIndex)));
    },
    [maxIndex, steps.length],
  );

  const previewIndex = dragRatio !== null ? indexFromRatio(dragRatio) : activeIndex;
  const previewStep = steps[previewIndex] ?? steps[0];
  const progress =
    dragRatio !== null
      ? dragRatio
      : steps.length <= 1
        ? 1
        : activeIndex / maxIndex;

  const tier: 'base' | 'mid' | 'max' =
    steps.length > 1 && previewIndex >= steps.length - 1
      ? 'max'
      : previewIndex > 0
        ? 'mid'
        : 'base';

  const prevTierRef = useRef(tier);
  const burstQueueRef = useRef(0);

  useEffect(() => {
    if (tier === 'max' && prevTierRef.current !== 'max') {
      burstQueueRef.current += 1;
    }
    prevTierRef.current = tier;
  }, [tier]);

  useEffect(() => {
    const canvas = sparkleCanvasRef.current;
    if (!canvas || tier !== 'max' || disabled) {
      if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTs = performance.now();
    let lastBurstHandled = burstQueueRef.current;
    const particles: SparkleParticle[] = [];

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w: rect.width, h: rect.height };
    };

    const initRect = syncSize();
    for (let i = 0; i < 26; i++) {
      particles.push(createAmbientSparkle(initRect.w, initRect.h, true));
    }

    const spawnBurst = (w: number, h: number) => {
      const originX = Math.max(24, w - 16);
      const originY = h * 0.5;
      for (let i = 0; i < 12; i++) {
        const angle = (Math.random() - 0.5) * Math.PI * 1.4 + Math.PI; // fan leftward & around thumb
        const spd = 22 + Math.random() * 38;
        particles.push({
          x: originX + (Math.random() - 0.5) * 10,
          y: originY + (Math.random() - 0.5) * 10,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd * 0.45,
          size: 1.1 + Math.random() * 1.5,
          phase: Math.random() * Math.PI * 2,
          speed: 5,
          kind: i % 3 === 0 ? 'star' : 'dot',
          tint: SPARKLE_TINTS[i % SPARKLE_TINTS.length]!,
          burst: true,
          life: 0,
          maxLife: 0.55 + Math.random() * 0.35,
        });
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const { w, h } = syncSize();
      ctx.clearRect(0, 0, w, h);

      if (burstQueueRef.current !== lastBurstHandled) {
        lastBurstHandled = burstQueueRef.current;
        spawnBurst(w, h);
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]!;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.phase += p.speed * dt;

        let alpha: number;
        if (p.burst) {
          p.life = (p.life ?? 0) + dt;
          const maxLife = p.maxLife ?? 0.7;
          if (p.life >= maxLife) {
            particles.splice(i, 1);
            continue;
          }
          const t = p.life / maxLife;
          alpha = (1 - t) * (0.75 + 0.25 * Math.sin(p.phase));
        } else {
          if (p.x > w - 4) {
            p.x = 4 + Math.random() * 12;
            p.y = 3 + Math.random() * Math.max(4, h - 6);
          }
          if (p.y < 2) p.y = h - 3;
          if (p.y > h - 2) p.y = 3;
          const twinkle = 0.22 + 0.78 * (0.5 + 0.5 * Math.sin(p.phase));
          const edgeFade = Math.min(1, Math.min(p.x / 12, (w - p.x) / 10));
          alpha = twinkle * Math.max(0.15, edgeFade);
        }

        if (p.kind === 'star') {
          drawFourPointStar(ctx, p.x, p.y, p.size, alpha, p.tint);
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${p.tint}, ${alpha})`;
          ctx.shadowColor = `rgba(${p.tint}, ${alpha * 0.85})`;
          ctx.shadowBlur = p.size * 3;
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [tier, disabled]);

  const commitIndex = useCallback(
    (idx: number) => {
      const target = steps[idx];
      if (!target) return;
      if (target.value !== value) {
        void onChange(target.value);
      }
    },
    [onChange, steps, value],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || steps.length <= 1) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      pointerDownClientXRef.current = e.clientX;
      didDragMoveRef.current = false;
      setDragging(true);
    },
    [disabled, steps.length],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      if (
        !didDragMoveRef.current &&
        pointerDownClientXRef.current !== null &&
        Math.abs(e.clientX - pointerDownClientXRef.current) >= 3
      ) {
        didDragMoveRef.current = true;
      }
      if (didDragMoveRef.current) {
        setDragRatio(ratioFromClientX(e.clientX));
      }
    },
    [dragging, ratioFromClientX],
  );

  const finishDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const ratio = ratioFromClientX(e.clientX);
      const nextIdx = indexFromRatio(ratio);
      pointerDownClientXRef.current = null;
      didDragMoveRef.current = false;
      setDragging(false);
      setDragRatio(null);
      commitIndex(nextIdx);
    },
    [commitIndex, dragging, indexFromRatio, ratioFromClientX],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled || steps.length <= 1) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        commitIndex(Math.min(steps.length - 1, activeIndex + 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        commitIndex(Math.max(0, activeIndex - 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        commitIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        commitIndex(steps.length - 1);
      }
    },
    [activeIndex, commitIndex, disabled, steps.length],
  );

  return (
    <div
      className={`devx-effort-slider tier-${tier}${dragging && didDragMoveRef.current ? ' dragging' : ''}${disabled ? ' disabled' : ''}`}
    >
      <div className="devx-effort-slider-top">
        {caption && <span className="devx-effort-slider-caption">{caption}</span>}
        <span key={previewStep.label} className={`devx-effort-slider-badge tier-${tier}`}>
          {previewStep.label}
        </span>
      </div>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={caption || tr(lang, 'Уровень рассуждений')}
        aria-valuemin={0}
        aria-valuemax={maxIndex}
        aria-valuenow={previewIndex}
        aria-valuetext={previewStep.label}
        className="devx-effort-slider-track"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={handleKeyDown}
      >
        <div
          className={`devx-effort-slider-fill tier-${tier}`}
          style={{ width: `calc(24px + (100% - 24px) * ${progress})` }}
        >
          <canvas
            ref={sparkleCanvasRef}
            className="devx-effort-slider-sparkles"
            aria-hidden="true"
          />
        </div>

        {steps.map((step, idx) => {
          const dotProgress = steps.length <= 1 ? 0.5 : idx / maxIndex;
          const isPassed = dotProgress <= progress + 0.001;
          return (
            <span
              key={step.value ?? '__auto'}
              className={`devx-effort-slider-dot${isPassed ? ' passed' : ''}${idx === previewIndex ? ' active' : ''}`}
              style={{ left: `calc(12px + (100% - 24px) * ${dotProgress})` }}
            />
          );
        })}

        <div
          className={`devx-effort-slider-thumb tier-${tier}`}
          style={{ left: `calc(2px + (100% - 24px) * ${progress})` }}
        />
      </div>
    </div>
  );
});
