import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconMicrophone, IconPlayerStop, IconX } from '@tabler/icons-react';
import type { VoiceWaveStyle } from '../api/localAsr';
import { tr, useAppLang } from '../i18n';
import { ThinkingOrb } from './ThinkingOrb';
import { useOrbPrefs } from '../lib/orbPrefs';

export type VoiceStagePhase = 'idle' | 'listening' | 'finishing' | 'settling';

interface WordToken {
  idx: number;
  text: string;
  isBase: boolean;
}

interface FlyingParticle {
  p0x: number;
  p0y: number;
  cpx: number;
  cpy: number;
  p2x: number;
  p2y: number;
  prevX: number;
  prevY: number;
  birthMs: number;
  delayMs: number;
  durationMs: number;
  size: number;
  alpha: number;
  char: string;
}

interface LandingBurst {
  x: number;
  y: number;
  w: number;
  h: number;
  birthMs: number;
  delayMs: number;
  durationMs: number;
  dots: Array<{ rx: number; ry: number; size: number; char: string }>;
}

interface WaveSurge {
  normX: number;
  birthMs: number;
  durationMs: number;
  amp: number;
}

const ASCII_RAMP = "·.,:;'~-=+*/?()|cvunxzrjftLCJUYQ0dpqwhko#$@8BMW%&";
const ASCII_SPARKS = "·.,:;~-+*=?()'\"";

function tokenizeSegments(baseText: string, liveText: string): WordToken[] {
  const tokens: WordToken[] = [];
  const baseTrim = baseText.trimEnd();
  const liveTrim = liveText.trim();

  if (baseTrim) {
    const parts = baseTrim.match(/\S+\s*/g) ?? [];
    for (let i = 0; i < parts.length; i++) {
      const needTrailingSpace = i === parts.length - 1 && liveTrim.length > 0 && !/\s$/.test(parts[i]);
      tokens.push({
        idx: tokens.length,
        text: needTrailingSpace ? `${parts[i]} ` : parts[i],
        isBase: true,
      });
    }
  }

  if (liveTrim) {
    const parts = liveTrim.match(/\S+\s*/g) ?? [];
    for (let i = 0; i < parts.length; i++) {
      tokens.push({
        idx: tokens.length,
        text: parts[i],
        isBase: false,
      });
    }
  }

  return tokens;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const inv = 1 - clamp(t, 0, 1);
  return 1 - inv * inv * inv;
}

function hash3(x: number, y: number, z: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

function isLightScheme(): boolean {
  try {
    return document.documentElement.style.colorScheme === 'light';
  } catch {
    return false;
  }
}

export function VoiceWaveStage({
  variant,
  phase,
  level,
  baseText,
  liveText,
  detectedLang,
  elapsedSec,
  onCancel,
  idlePlaceholder,
  clipMode = 'composer',
}: {
  variant: VoiceWaveStyle;
  phase: VoiceStagePhase;
  level: number;
  baseText: string;
  liveText: string;
  detectedLang?: string;
  elapsedSec: number;
  onCancel?: () => void;
  idlePlaceholder?: string;
  clipMode?: 'composer' | 'box';
}) {
  const lang = useAppLang();
  const clipRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glowCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textScrollRef = useRef<HTMLDivElement | null>(null);
  const wordRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const [overflowTop, setOverflowTop] = useState(false);

  const tokens = useMemo(() => tokenizeSegments(baseText, liveText), [baseText, liveText]);
  const tokensRef = useRef(tokens);
  tokensRef.current = tokens;

  // Live simulation refs accessed cleanly at 60fps without React re-renders
  const simRef = useRef({
    variant,
    clipMode,
    phase,
    targetLevel: level,
    smoothAmp: 0,
    fadeAlpha: phase === 'idle' ? 0 : 1,
    crestHeight: 16,
    crestX: 0.48,
    particles: [] as FlyingParticle[],
    landings: [] as LandingBurst[],
    surges: [] as WaveSurge[],
    launchedLiveCount: 0,
    maxSeenIdx: -1,
    prevLiveWords: [] as string[],
    revealAt: new Map<number, number>(),
    lastTick: performance.now(),
    phaseStartedAt: performance.now(),
    prevPhase: phase,
  });

  simRef.current.variant = variant;
  simRef.current.clipMode = clipMode;
  simRef.current.phase = phase;
  simRef.current.targetLevel = level;
  if (simRef.current.prevPhase !== phase) {
    simRef.current.prevPhase = phase;
    simRef.current.phaseStartedAt = performance.now();
    if (phase === 'idle') {
      simRef.current.launchedLiveCount = 0;
      simRef.current.maxSeenIdx = -1;
      simRef.current.prevLiveWords = [];
      simRef.current.revealAt.clear();
      simRef.current.particles = [];
      simRef.current.landings = [];
    }
  }

  // Track which word tokens should reveal cleanly via CSS after particle convergence
  const [revealTick, setRevealTick] = useState(0);

  // When live tokens change, detect newly arrived words, measure their exact coordinates,
  // and launch particle streams from the current crest of the bottom wave!
  useLayoutEffect(() => {
    const liveTokens = tokens.filter((t) => !t.isBase);
    const sim = simRef.current;

    // Always keep long dictation scrolled smoothly to the newest line
    if (textScrollRef.current) {
      const sc = textScrollRef.current;
      if (sc.scrollHeight > sc.clientHeight + 2) {
        sc.scrollTop = sc.scrollHeight;
      }
      setOverflowTop(sc.scrollTop > 2 && sc.scrollHeight > sc.clientHeight + 2);
    }

    const normWord = (s: string) => s.trim().toLowerCase().replace(/[.,!?;:«»"']+$/g, '');
    const currWords = liveTokens.map((t) => normWord(t.text));
    const prevWords = sim.prevLiveWords;
    let commonPrefix = 0;
    const maxCheck = Math.min(prevWords.length, currWords.length);
    while (commonPrefix < maxCheck && prevWords[commonPrefix] === currWords[commonPrefix]) {
      commonPrefix += 1;
    }

    // Keep already-seen token indices immediately visible so ASR revisions never hide words
    const now = performance.now();
    const prevMaxSeen = sim.maxSeenIdx;
    for (let i = 0; i < liveTokens.length; i += 1) {
      const tok = liveTokens[i];
      if (i < commonPrefix || tok.idx <= prevMaxSeen) {
        const curRev = sim.revealAt.get(tok.idx);
        if (curRev === undefined || curRev > now) {
          sim.revealAt.set(tok.idx, now);
        }
      }
    }
    if (liveTokens.length > 0) {
      const lastIdx = liveTokens[liveTokens.length - 1].idx;
      if (lastIdx > sim.maxSeenIdx) sim.maxSeenIdx = lastIdx;
    }
    if (textScrollRef.current) {
      const sc = textScrollRef.current;
      window.requestAnimationFrame(() => {
        if (sc.scrollHeight > sc.clientHeight + 2) {
          sc.scrollTop = sc.scrollHeight;
        }
      });
    }
    for (const k of Array.from(sim.revealAt.keys())) {
      if (k >= tokens.length) sim.revealAt.delete(k);
    }

    sim.prevLiveWords = currWords;
    if (liveTokens.length <= commonPrefix || liveTokens.length <= sim.launchedLiveCount && commonPrefix === liveTokens.length) {
      sim.launchedLiveCount = liveTokens.length;
      setRevealTick((v) => v + 1);
      return;
    }

    const startIdx = Math.max(commonPrefix, Math.min(sim.launchedLiveCount, liveTokens.length));
    const clipEl = clipRef.current;
    if (!clipEl) return;
    const clipRect = clipEl.getBoundingClientRect();
    const w = clipRect.width;
    const h = clipRect.height;
    if (w < 40 || h < 40) {
      sim.launchedLiveCount = liveTokens.length;
      return;
    }

    const updatedClipRect = clipEl.getBoundingClientRect();
    const newSlice = liveTokens.slice(startIdx);
    if (newSlice.length === 0) {
      sim.launchedLiveCount = liveTokens.length;
      return;
    }

    newSlice.forEach((tok, offset) => {
      const el = wordRefs.current[tok.idx];
      if (!el) return;
      const r = el.getBoundingClientRect();
      const tx = r.left - updatedClipRect.left;
      const ty = r.top - updatedClipRect.top;
      const tw = Math.max(10, r.width);
      const th = Math.max(14, r.height);

      // Ignore offscreen scrolled words
      if (ty < -20 || ty > h) {
        sim.revealAt.set(tok.idx, now);
        return;
      }

      const staggerLaunch = Math.min(offset * 38, 120);
      const startTime = now + staggerLaunch;
      const launchNorm = clamp(sim.crestX + (Math.random() - 0.5) * 0.14, 0.24, 0.68);
      const startX = launchNorm * w;
      const startY = h - Math.max(18, sim.crestHeight);

      // Add upward crest surge impulse on wave right where word launches
      sim.surges.push({
        normX: launchNorm * 2 - 1,
        birthMs: startTime - 40,
        durationMs: 420,
        amp: 0.36,
      });

      const count = clamp(Math.round(tw / 2.9), 14, 28);
      let minArrival = Infinity;

      for (let k = 0; k < count; k++) {
        const frac = k / Math.max(1, count - 1);
        const delayMs = staggerLaunch + frac * 115 + Math.random() * 24;
        const durationMs = 340 + Math.random() * 90;
        const p0x = startX + (Math.random() - 0.5) * 26;
        const p0y = startY + (Math.random() - 0.5) * 14;
        const p2x = tx + frac * tw + (Math.random() - 0.5) * 4;
        const p2y = ty + th * (0.28 + Math.random() * 0.46);

        // Graceful swooping arc rising from wave peak and curving left/right into the word
        const arcLift = 14 + Math.random() * 28;
        const cpX = lerp(p0x, p2x, 0.42 + (Math.random() - 0.5) * 0.16);
        const cpY = Math.min(p0y, p2y) - arcLift;

        sim.particles.push({
          p0x,
          p0y,
          cpx: cpX,
          cpy: cpY,
          p2x,
          p2y,
          prevX: p0x,
          prevY: p0y,
          birthMs: now,
          delayMs,
          durationMs,
          size: 1.05 + Math.random() * 1.15,
          alpha: 0.65 + Math.random() * 0.35,
          char: ASCII_SPARKS[Math.floor(Math.random() * ASCII_SPARKS.length)],
        });

        const arrival = now + delayMs + durationMs * 0.66;
        if (arrival < minArrival) minArrival = arrival;
      }

      // Converging sparkle cluster at target word bounding box
      const burstDots = Array.from({ length: clamp(Math.round(tw / 4.2), 7, 16) }, (_, b) => ({
        rx: (b / Math.max(1, Math.round(tw / 4.2) - 1)) * 0.92 + (Math.random() - 0.5) * 0.08,
        ry: 0.25 + Math.random() * 0.55,
        size: 1.0 + Math.random() * 1.15,
        char: ASCII_SPARKS[Math.floor(Math.random() * ASCII_SPARKS.length)],
      }));

      sim.landings.push({
        x: tx,
        y: ty,
        w: tw,
        h: th,
        birthMs: now,
        delayMs: staggerLaunch + 210,
        durationMs: 320,
        dots: burstDots,
      });

      if (tok.idx <= prevMaxSeen) {
        sim.revealAt.set(tok.idx, now);
      } else {
        sim.revealAt.set(tok.idx, Math.max(now + staggerLaunch + 170, minArrival - 20));
      }
    });

    sim.launchedLiveCount = liveTokens.length;
    setRevealTick((v) => v + 1);
  }, [tokens]);

  // Schedule state tick to trigger crystallize class toggles accurately when words arrive
  useEffect(() => {
    const sim = simRef.current;
    const now = performance.now();
    let soonest = Infinity;
    for (const tok of tokens) {
      if (tok.isBase) continue;
      const rev = sim.revealAt.get(tok.idx);
      if (rev !== undefined && rev > now && rev < soonest) {
        soonest = rev;
      }
    }
    if (!Number.isFinite(soonest)) return;
    const id = window.setTimeout(() => setRevealTick((v) => v + 1), Math.max(12, soonest - now + 6));
    return () => window.clearTimeout(id);
  }, [tokens, revealTick]);

  // Main 60fps canvas animation loop
  useEffect(() => {
    let rafId = 0;

    const frame = (now: number) => {
      rafId = window.requestAnimationFrame(frame);
      const clip = clipRef.current;
      const canvas = canvasRef.current;
      if (!clip || !canvas) return;

      const sim = simRef.current;
      const dt = clamp((now - sim.lastTick) / 1000, 0.001, 0.05);
      sim.lastTick = now;

      const w = clip.clientWidth;
      const h = clip.clientHeight;
      if (w <= 2 || h <= 2) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      let glowCanvas = glowCanvasRef.current;
      if (!glowCanvas) {
        glowCanvas = document.createElement('canvas');
        glowCanvasRef.current = glowCanvas;
      }
      const gw = Math.max(1, Math.round(w * 0.5));
      const gh = Math.max(1, Math.round(h * 0.5));
      if (glowCanvas.width !== gw || glowCanvas.height !== gh) {
        glowCanvas.width = gw;
        glowCanvas.height = gh;
      }

      const ctx = canvas.getContext('2d');
      const gCtx = glowCanvas.getContext('2d');
      if (!ctx || !gCtx) return;

      // Update wave energy envelope
      const rawLevel = clamp(sim.targetLevel, 0, 1);
      const shapedLevel = Math.pow(rawLevel, 0.66);
      let goalAmp = 0;
      let goalFade = 1;

      if (sim.phase === 'listening') {
        // Gentle simmering base floor when silent so the wave stays alive
        goalAmp = clamp(0.14 + shapedLevel * 0.86, 0.12, 1.0);
        goalFade = 1;
      } else if (sim.phase === 'finishing') {
        // Settle softly to low simmering baseline glow during "thinking"
        goalAmp = 0.14;
        goalFade = 0.82;
      } else if (sim.phase === 'settling') {
        goalAmp = 0.02;
        goalFade = 0;
      } else {
        goalAmp = 0;
        goalFade = 0;
      }

      const rate = goalAmp > sim.smoothAmp ? 11.5 : 5.2;
      sim.smoothAmp += (goalAmp - sim.smoothAmp) * (1 - Math.exp(-rate * dt));
      const fadeRate = goalFade > sim.fadeAlpha ? 9.0 : 5.8;
      sim.fadeAlpha += (goalFade - sim.fadeAlpha) * (1 - Math.exp(-fadeRate * dt));

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      gCtx.setTransform(0.5, 0, 0, 0.5, 0, 0);
      gCtx.clearRect(0, 0, w, h);

      // Prune expired surges
      sim.surges = sim.surges.filter((s) => now - s.birthMs < s.durationMs);

      const light = isLightScheme();
      const rgb = light ? '20, 22, 28' : '255, 255, 255';
      const tSec = now * 0.001;

      if (sim.fadeAlpha > 0.015) {
        const isAscii = sim.variant === 'ascii';
        const colStep = isAscii ? 6.2 : 6.8;
        const rowStep = isAscii ? 9.2 : 6.8;
        const isComposer = sim.clipMode === 'composer';
        const startColX = 12;
        const endColX = isComposer ? Math.max(startColX + 40, w - 112) : Math.min(w - 58, w * 0.47 + Math.min(w * 0.42, 260));
        const spanHalf = isComposer
          ? Math.max(40, (endColX - startColX) * 0.5)
          : Math.min(w * 0.42, 260);
        const centerX = isComposer ? (startColX + endColX) * 0.5 : w * 0.47;
        const bottomPad = 6;
        const maxWaveH = isComposer ? Math.min(h * 0.82, 38) : Math.min(h * 0.56, 78);
        const maxRows = Math.max(3, Math.floor(maxWaveH / rowStep));

        // Subtle drifting peak horizontally so the hill breathes organically
        const peakDrift = Math.sin(tSec * 1.45) * 0.14 + Math.cos(tSec * 2.25) * 0.08;
        sim.crestX = (centerX + peakDrift * spanHalf * 0.35) / w;
        let frameMaxH = 12;

        if (isAscii) {
          ctx.font = '600 9.5px "JetBrains Mono", "SFMono-Regular", ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          gCtx.font = ctx.font;
          gCtx.textAlign = 'center';
          gCtx.textBaseline = 'middle';
        }

        const timeStepBucket = Math.floor(tSec * 9.5);
        const numCols = Math.max(1, Math.floor((endColX - startColX) / colStep));

        for (let ci = 0; ci <= numCols; ci++) {
          const x = startColX + ci * colStep;
          const normX = (x - centerX) / Math.max(1, spanHalf); // -1..1
          if (Math.abs(normX) > 1.05) continue;

          // Gaussian bell core + softer horizontal tail envelope
          const dx = normX - peakDrift;
          const bell = Math.exp(-(dx * dx) / (2 * 0.30 * 0.30));
          const tailBell = Math.exp(-(normX * normX) / (2 * 0.54 * 0.54));
          const edgeMask = clamp(1 - Math.pow(Math.abs(normX), 2.4), 0, 1);

          // Multi-harmonic wave undulation
          const harmonic =
            0.55 +
            0.24 * Math.sin(normX * 4.4 - tSec * 3.1) +
            0.14 * Math.cos(normX * 8.1 + tSec * 4.7) +
            0.09 * Math.sin(normX * 13.0 - tSec * 6.4);

          let surgeBoost = 0;
          for (const sg of sim.surges) {
            const p = (now - sg.birthMs) / sg.durationMs;
            if (p >= 0 && p <= 1) {
              const envTime = Math.sin(Math.PI * p) * Math.exp(-p * 1.6);
              const sdx = normX - sg.normX;
              surgeBoost += sg.amp * envTime * Math.exp(-(sdx * sdx) / 0.055);
            }
          }

          const colNormH =
            bell * clamp(harmonic, 0.25, 1.15) * (sim.smoothAmp + surgeBoost) +
            tailBell * 0.055 * sim.fadeAlpha;
          const colRows = colNormH * maxRows;
          const pxH = colRows * rowStep;
          if (pxH > frameMaxH) frameMaxH = pxH;

          const topRowCheck = Math.min(maxRows + 2, Math.ceil(colRows) + 2);
          for (let r = 0; r <= topRowCheck; r++) {
            const y = h - bottomPad - r * rowStep;
            if (y < 14) continue;
            const d = colRows - r; // >0 inside body, <=0 above crest

            let intensity = 0;
            if (d > 0) {
              const depthFrac = clamp(d / Math.max(1.5, maxRows * 0.55), 0, 1);
              intensity =
                clamp((0.28 + 0.72 * depthFrac) * (0.42 + 0.58 * bell), 0.08, 1) *
                edgeMask *
                sim.fadeAlpha;
            } else if (d > -2.3) {
              // Sparse organic mist / sparkles above wave crest
              const dist = -d;
              const mistRand = hash3(ci, r, timeStepBucket);
              if (mistRand > 0.78 + dist * 0.085) {
                intensity = (0.14 + (1 - dist / 2.3) * 0.24) * edgeMask * sim.fadeAlpha;
              }
            }

            if (intensity <= 0.03) continue;

            if (isAscii) {
              const flicker = (hash3(ci * 3 + 7, r * 5 + 11, timeStepBucket) - 0.5) * 0.22;
              const rampFrac = clamp(intensity * 0.92 + flicker + (r === 0 ? 0.14 : 0), 0.01, 0.999);
              const ch = ASCII_RAMP[Math.floor(rampFrac * ASCII_RAMP.length)];
              const alpha = clamp(intensity * 0.95, 0.06, 0.96);

              ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
              ctx.fillText(ch, x, y);

              if (intensity > 0.42) {
                gCtx.fillStyle = `rgba(${rgb}, ${(alpha * (light ? 0.25 : 0.72)).toFixed(3)})`;
                gCtx.fillText(ch, x, y);
              }
            } else {
              // Halftone dot matrix
              const cellPulse = 0.86 + 0.28 * hash3(ci * 7, r * 13, timeStepBucket);
              const radius = clamp((0.52 + Math.pow(intensity, 0.85) * 2.38) * cellPulse, 0.45, 2.95);
              const alpha = clamp(0.14 + intensity * 0.86, 0.08, 0.98);

              ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(x, y, radius, 0, Math.PI * 2);
              ctx.fill();

              if (intensity > 0.36) {
                gCtx.fillStyle = `rgba(${rgb}, ${(alpha * (light ? 0.28 : 0.78)).toFixed(3)})`;
                gCtx.beginPath();
                gCtx.arc(x, y, radius * 1.45, 0, Math.PI * 2);
                gCtx.fill();
              }
            }
          }
        }
        sim.crestHeight += (frameMaxH - sim.crestHeight) * (1 - Math.exp(-10 * dt));
      }

      // Render arcing word-launch comet particles & target converging sparkles
      const nextParticles: FlyingParticle[] = [];
      for (const p of sim.particles) {
        const elapsed = now - p.birthMs - p.delayMs;
        if (elapsed < 0) {
          nextParticles.push(p);
          continue;
        }
        const rawT = elapsed / p.durationMs;
        if (rawT >= 1) continue;
        nextParticles.push(p);

        const u = easeOutCubic(rawT);
        const inv = 1 - u;
        const x = inv * inv * p.p0x + 2 * inv * u * p.cpx + u * u * p.p2x;
        const y = inv * inv * p.p0y + 2 * inv * u * p.cpy + u * u * p.p2y;

        // Envelope: bright ramp in during takeoff, dissolves cleanly into word target at u -> 1
        const lifeAlpha =
          rawT < 0.14
            ? rawT / 0.14
            : rawT > 0.72
              ? 1 - (rawT - 0.72) / 0.28
              : 1;
        const a = clamp(p.alpha * lifeAlpha, 0, 1);
        const r = p.size * (0.65 + 0.55 * (1 - rawT * 0.5));

        // Motion-streak tail back toward previous coordinate
        const dx = x - p.prevX;
        const dy = y - p.prevY;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.4) {
          const streakLen = clamp(dist * 2.4, 3, 15);
          const ux = dx / dist;
          const uy = dy / dist;
          const tx0 = x - ux * streakLen;
          const ty0 = y - uy * streakLen;

          const grad = ctx.createLinearGradient(tx0, ty0, x, y);
          grad.addColorStop(0, `rgba(${rgb}, 0)`);
          grad.addColorStop(1, `rgba(${rgb}, ${(a * 0.68).toFixed(3)})`);
          ctx.strokeStyle = grad;
          ctx.lineWidth = Math.max(0.9, r * 1.15);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(tx0, ty0);
          ctx.lineTo(x, y);
          ctx.stroke();
        }

        // Crisp luminous head
        ctx.fillStyle = `rgba(${rgb}, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();

        gCtx.fillStyle = `rgba(${rgb}, ${(a * (light ? 0.3 : 0.85)).toFixed(3)})`;
        gCtx.beginPath();
        gCtx.arc(x, y, r * 1.8, 0, Math.PI * 2);
        gCtx.fill();

        p.prevX = x;
        p.prevY = y;
      }
      sim.particles = nextParticles;

      // Converging sparkle cluster inside word bounding box as text crystallizes
      const nextLandings: LandingBurst[] = [];
      for (const lb of sim.landings) {
        const elapsed = now - lb.birthMs - lb.delayMs;
        if (elapsed < 0) {
          nextLandings.push(lb);
          continue;
        }
        const t = elapsed / lb.durationMs;
        if (t >= 1) continue;
        nextLandings.push(lb);

        const scatter = (1 - easeOutCubic(t)) * 5.2;
        const burstAlpha = (t < 0.25 ? t / 0.25 : 1 - (t - 0.25) / 0.75) * 0.78;
        const tick = Math.floor(now / 55);

        for (let di = 0; di < lb.dots.length; di++) {
          const d = lb.dots[di];
          const jx = (hash3(di, tick, 3) - 0.5) * 2 * scatter;
          const jy = (hash3(di, tick, 9) - 0.5) * 1.8 * scatter;
          const px = lb.x + d.rx * lb.w + jx;
          const py = lb.y + d.ry * lb.h + jy;
          const rad = Math.max(0.65, d.size * (1 - t * 0.55));

          ctx.fillStyle = `rgba(${rgb}, ${burstAlpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();

          gCtx.fillStyle = `rgba(${rgb}, ${(burstAlpha * 0.65).toFixed(3)})`;
          gCtx.beginPath();
          gCtx.arc(px, py, rad * 1.7, 0, Math.PI * 2);
          gCtx.fill();
        }
      }
      sim.landings = nextLandings;

      // Composite soft glow pass cleanly under/around the crisp wave & sparks
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (typeof ctx.filter === 'string') {
        ctx.filter = `blur(${Math.max(2, Math.round(3.5 * dpr))}px)`;
      }
      ctx.globalAlpha = light ? 0.28 : 0.62;
      ctx.drawImage(glowCanvas, 0, 0, canvas.width, canvas.height);
      ctx.restore();
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const sim = simRef.current;
  const now = performance.now();
  const hasAnyWords = tokens.length > 0;
  const liveCount = tokens.filter((t) => !t.isBase).length;

  return (
    <>
      <div
        ref={clipRef}
        className={clipMode === 'composer' ? 'devx-voice-canvas-clip' : 'devx-voice-canvas-clip box'}
        aria-hidden="true"
      >
        <canvas ref={canvasRef} className="devx-voice-canvas" />
      </div>

      <div className="devx-voice-stage-top">
        <div
          ref={textScrollRef}
          className={`devx-voice-stage-text${overflowTop ? ' overflow-top' : ''}`}
          onScroll={(e) => {
            const sc = e.currentTarget;
            setOverflowTop(sc.scrollTop > 2 && sc.scrollHeight > sc.clientHeight + 2);
          }}
        >
          {!hasAnyWords && (
            <span className={`devx-voice-stage-placeholder${phase === 'idle' ? ' idle' : ''}`}>
              {phase === 'idle'
                ? idlePlaceholder || tr(lang, 'Нажмите на микрофон и говорите')
                : tr(lang, 'Слушаю…')}
            </span>
          )}
          {hasAnyWords && (
            <div className="devx-voice-words">
              {tokens.map((tok) => {
                const revAt = sim.revealAt.get(tok.idx);
                const visible = tok.isBase || revAt === undefined || now >= revAt;
                const justArrived = !tok.isBase && visible && revAt !== undefined && now - revAt < 460;
                return (
                  <span
                    key={`${tok.idx}-${tok.isBase ? 'b' : 'l'}`}
                    ref={(el) => {
                      wordRefs.current[tok.idx] = el;
                    }}
                    className={`devx-voice-word${!visible ? ' pending' : ''}${justArrived ? ' crystallize' : ''}`}
                  >
                    {tok.text}
                  </span>
                );
              })}
              {phase === 'listening' && liveCount === 0 && baseText.trim().length > 0 && (
                <span className="devx-voice-word-listening-hint"> {tr(lang, 'Слушаю…')}</span>
              )}
            </div>
          )}
        </div>

        <div className="devx-voice-stage-meta">
          {phase !== 'idle' && (
            <div className={`devx-voice-status-pill${phase === 'finishing' ? ' thinking' : ''}`}>
              <ThinkingOrb
                kind={phase === 'finishing' ? 'thinking' : 'listening'}
                size={22}
                respectPrefs
              />
              <span className="devx-voice-status-dot" />
              <span className="devx-voice-status-label">
                {phase === 'finishing'
                  ? tr(lang, 'Обработка')
                  : formatTimer(elapsedSec)}
              </span>
            </div>
          )}
          {detectedLang && phase !== 'idle' && (
            <span className="devx-voice-lang-badge subtle">{detectedLang.toUpperCase()}</span>
          )}
          {onCancel && phase !== 'idle' && phase !== 'settling' && (
            <button
              type="button"
              className="devx-voice-mini-btn stage-cancel"
              onClick={onCancel}
              title={tr(lang, 'Отменить диктовку (Esc)')}
            >
              <IconX size={13} stroke={2} />
            </button>
          )}
        </div>
      </div>
    </>
  );
}

interface DemoScriptStep {
  atSec: number;
  phrase: string;
  energy: number;
}

const DEMO_SCRIPT_RU: DemoScriptStep[] = [
  { atSec: 0.75, phrase: 'Напомни', energy: 0.64 },
  { atSec: 1.25, phrase: 'Напомни позвонить', energy: 0.86 },
  { atSec: 1.8, phrase: 'Напомни позвонить Мае', energy: 0.72 },
  { atSec: 2.35, phrase: 'Напомни позвонить Мае завтра', energy: 0.92 },
  { atSec: 2.95, phrase: 'Напомни позвонить Мае завтра утром,', energy: 0.78 },
  { atSec: 3.65, phrase: 'Напомни позвонить Мае завтра утром, а потом', energy: 0.88 },
  { atSec: 4.35, phrase: 'Напомни позвонить Мае завтра утром, а потом забронировать', energy: 0.95 },
  { atSec: 5.0, phrase: 'Напомни позвонить Мае завтра утром, а потом забронировать тихий столик', energy: 0.82 },
  { atSec: 5.7, phrase: 'Напомни позвонить Мае завтра утром, а потом забронировать тихий столик у реки.', energy: 0.74 },
];

const DEMO_SCRIPT_EN: DemoScriptStep[] = [
  { atSec: 0.75, phrase: 'Remind', energy: 0.64 },
  { atSec: 1.15, phrase: 'Remind me', energy: 0.76 },
  { atSec: 1.6, phrase: 'Remind me to call', energy: 0.88 },
  { atSec: 2.15, phrase: 'Remind me to call Maya', energy: 0.74 },
  { atSec: 2.75, phrase: 'Remind me to call Maya tomorrow', energy: 0.92 },
  { atSec: 3.4, phrase: 'Remind me to call Maya tomorrow morning,', energy: 0.78 },
  { atSec: 4.05, phrase: 'Remind me to call Maya tomorrow morning, then', energy: 0.86 },
  { atSec: 4.75, phrase: 'Remind me to call Maya tomorrow morning, then book a quiet', energy: 0.94 },
  { atSec: 5.4, phrase: 'Remind me to call Maya tomorrow morning, then book a quiet table for two', energy: 0.82 },
  { atSec: 6.05, phrase: 'Remind me to call Maya tomorrow morning, then book a quiet table for two by the river.', energy: 0.72 },
];

export function VoiceWaveDemoCard({
  variant,
  label,
  title,
  subtitle,
  selected,
  onSelect,
  clockAnchorMs,
}: {
  variant: VoiceWaveStyle;
  label: 'A' | 'B';
  title: string;
  subtitle: string;
  selected: boolean;
  onSelect: () => void;
  clockAnchorMs: number;
}) {
  const lang = useAppLang();
  const script = lang === 'en' ? DEMO_SCRIPT_EN : DEMO_SCRIPT_RU;
  const [snap, setSnap] = useState<{
    phase: VoiceStagePhase;
    level: number;
    text: string;
    elapsedSec: number;
    buttonMode: 'mic' | 'stop' | 'dots';
  }>({
    phase: 'listening',
    level: 0.25,
    text: '',
    elapsedSec: 0,
    buttonMode: 'stop',
  });

  useEffect(() => {
    const CYCLE_SEC = 12.2;
    const update = () => {
      const sec = ((performance.now() - clockAnchorMs) * 0.001) % CYCLE_SEC;

      if (sec < 0.35) {
        setSnap({
          phase: 'idle',
          level: 0,
          text: '',
          elapsedSec: 0,
          buttonMode: 'mic',
        });
        return;
      }

      if (sec < 6.7) {
        let phrase = '';
        let stepEnergy = 0.28;
        let sinceStep = 99;
        for (let i = 0; i < script.length; i++) {
          if (sec >= script[i].atSec) {
            phrase = script[i].phrase;
            stepEnergy = script[i].energy;
            sinceStep = sec - script[i].atSec;
          }
        }
        // Expressive multi-syllable speech envelope synchronized with word launches
        const syllable =
          0.32 +
          0.35 * Math.max(0, Math.sin(sec * 7.2)) +
          0.22 * Math.max(0, Math.cos(sec * 11.4)) +
          (sinceStep < 0.38 ? stepEnergy * 0.45 * Math.exp(-sinceStep * 5.2) : 0);
        setSnap({
          phase: 'listening',
          level: clamp(syllable, 0.14, 0.98),
          text: phrase,
          elapsedSec: Math.floor(sec - 0.35),
          buttonMode: 'stop',
        });
        return;
      }

      if (sec < 8.6) {
        setSnap({
          phase: 'finishing',
          level: 0.08,
          text: script[script.length - 1].phrase,
          elapsedSec: 6,
          buttonMode: 'dots',
        });
        return;
      }

      if (sec < 11.2) {
        setSnap({
          phase: 'settling',
          level: 0,
          text: script[script.length - 1].phrase,
          elapsedSec: 6,
          buttonMode: 'mic',
        });
        return;
      }

      setSnap({
        phase: 'idle',
        level: 0,
        text: '',
        elapsedSec: 0,
        buttonMode: 'mic',
      });
    };

    update();
    const id = window.setInterval(update, 60);
    return () => window.clearInterval(id);
  }, [clockAnchorMs, script]);

  return (
    <div
      role="button"
      tabIndex={0}
      className={`devx-voice-ab-card${selected ? ' selected' : ''}`}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <div className="devx-voice-ab-head">
        <div className="devx-voice-ab-title-row">
          <span className="devx-voice-ab-badge">{label}</span>
          <div>
            <div className="devx-android-row-title">{title}</div>
            <div className="devx-session-meta">{subtitle}</div>
          </div>
        </div>
        <span className={`devx-voice-ab-selected-pill${selected ? ' on' : ''}`}>
          {selected ? tr(lang, 'Выбран') : tr(lang, 'Выбрать')}
        </span>
      </div>

      <div className="devx-voice-demo-box">
        <VoiceWaveStage
          variant={variant}
          phase={snap.phase}
          level={snap.level}
          baseText=""
          liveText={snap.text}
          elapsedSec={snap.elapsedSec}
          clipMode="box"
          idlePlaceholder={tr(lang, 'Нажмите на микрофон и говорите')}
        />
        <div className="devx-voice-demo-btn" aria-hidden="true">
          {snap.buttonMode === 'stop' ? (
            <IconPlayerStop size={15} />
          ) : snap.buttonMode === 'dots' ? (
            <span className="devx-voice-thinking-dots">
              <span />
              <span />
              <span />
            </span>
          ) : (
            <IconMicrophone size={16} stroke={1.85} />
          )}
        </div>
      </div>
    </div>
  );
}
