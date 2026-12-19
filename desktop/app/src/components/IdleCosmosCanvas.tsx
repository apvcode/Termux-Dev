import React, { useEffect, useState } from 'react';

export const IDLE_COSMOS_TIMEOUT_MS = 5 * 60_000;

export function useIdleDetector(timeoutMs: number, enabled: boolean): boolean {
  const [idle, setIdle] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setIdle(false);
      return;
    }
    let timer: number | null = null;
    const arm = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setIdle(true);
      }, timeoutMs);
    };
    const onActivity = () => {
      setIdle((prev) => (prev ? false : prev));
      arm();
    };
    const events: Array<keyof WindowEventMap> = [
      'pointermove',
      'pointerdown',
      'keydown',
      'wheel',
      'touchstart',
      'focus',
    ];
    for (const ev of events) {
      window.addEventListener(ev, onActivity, { passive: true });
    }
    arm();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      for (const ev of events) {
        window.removeEventListener(ev, onActivity);
      }
    };
  }, [timeoutMs, enabled]);

  return idle;
}

interface SvgStar {
  cx: number;
  cy: number;
  r: number;
  o: number;
  fill: string;
}

const STAR_FILLS = ['#ffffff', '#f2f3f5', '#e4e6eb', '#f5f0e6'];

function buildDeterministicStars(): {
  staticStars: SvgStar[];
  twinkleA: SvgStar[];
  twinkleB: SvgStar[];
} {
  let seed = 0x51a7f3c9;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  const staticStars: SvgStar[] = [];
  const twinkleA: SvgStar[] = [];
  const twinkleB: SvgStar[] = [];

  for (let i = 0; i < 115; i++) {
    const cx = Math.round(rand() * 16000) / 10;
    const cy = Math.round(rand() * 9000) / 10;
    const pick = rand();
    const fill = STAR_FILLS[Math.floor(rand() * STAR_FILLS.length)];
    if (pick > 0.65 && twinkleA.length < 20) {
      twinkleA.push({
        cx,
        cy,
        r: Math.round((0.8 + rand() * 0.35) * 100) / 100,
        o: Math.round((0.55 + rand() * 0.32) * 100) / 100,
        fill,
      });
    } else if (pick > 0.35 && twinkleB.length < 20) {
      twinkleB.push({
        cx,
        cy,
        r: Math.round((0.8 + rand() * 0.35) * 100) / 100,
        o: Math.round((0.55 + rand() * 0.32) * 100) / 100,
        fill,
      });
    } else {
      staticStars.push({
        cx,
        cy,
        r: Math.round((0.45 + rand() * 0.45) * 100) / 100,
        o: Math.round((0.18 + rand() * 0.32) * 100) / 100,
        fill,
      });
    }
  }
  return { staticStars, twinkleA, twinkleB };
}

const STAR_FIELD = buildDeterministicStars();

export function IdleCosmosCanvas({ active }: { active: boolean }) {
  const [rendered, setRendered] = useState(active);

  useEffect(() => {
    if (active) {
      setRendered(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setRendered(false);
    }, 850);
    return () => window.clearTimeout(timer);
  }, [active]);

  const showContent = active || rendered;

  return (
    <div
      className={`devx-idle-cosmos-layer${active ? ' active' : ''}`}
      aria-hidden="true"
    >
      {showContent && (
        <>
          <svg
            className="devx-cosmos-stars-svg"
            viewBox="0 0 1600 900"
            preserveAspectRatio="xMidYMid slice"
          >
            <g className="devx-cosmos-stars-static">
              {STAR_FIELD.staticStars.map((s, i) => (
                <circle key={`s${i}`} cx={s.cx} cy={s.cy} r={s.r} fill={s.fill} fillOpacity={s.o} />
              ))}
            </g>
            <g className="devx-cosmos-stars-twinkle a">
              {STAR_FIELD.twinkleA.map((s, i) => (
                <circle key={`a${i}`} cx={s.cx} cy={s.cy} r={s.r} fill={s.fill} fillOpacity={s.o} />
              ))}
            </g>
            <g className="devx-cosmos-stars-twinkle b">
              {STAR_FIELD.twinkleB.map((s, i) => (
                <circle key={`b${i}`} cx={s.cx} cy={s.cy} r={s.r} fill={s.fill} fillOpacity={s.o} />
              ))}
            </g>
          </svg>
          <span className="devx-cosmos-meteor m1" />
          <span className="devx-cosmos-meteor m2" />
          <span className="devx-cosmos-meteor m3" />
          <span className="devx-cosmos-meteor m4" />
        </>
      )}
    </div>
  );
}
