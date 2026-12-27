import { memo, useEffect, useRef } from 'react';

interface FrostedGlassCanvasProps {
  /** Scrollable feed container behind the floating composer. */
  feedRef: React.RefObject<HTMLDivElement | null>;
  /** Composer pill or button container whose bounds clip the sampled region. */
  pillRef: React.RefObject<HTMLElement | null>;
  /** Changes whenever feed content length/updates change so blurred backdrop refreshes cleanly. */
  contentKey?: string | number;
  /** When false (e.g. hidden scroll-to-bottom button), skip observers and scroll sampling. */
  active?: boolean;
}

export type GlassMode = 'off' | 'blur' | 'liquid';

export interface LiquidLensMap {
  w: number;
  h: number;
  /** X displacement in working buffer pixels per bevel pixel. */
  dx: Float32Array;
  /** Y displacement in working buffer pixels per bevel pixel. */
  dy: Float32Array;
  /** Specular rim highlight intensity (0..255) per pixel. */
  spec: Uint8Array;
  /** Chromatic dispersion strength (0..1) per pixel. */
  disp: Float32Array;
  /** Compact list of indices where refraction/specular is non-zero (fast scroll loop). */
  activeIndices: Int32Array;
}

/**
 * Precomputes a Snell's-law beveled capsule/circle refraction map once per element resize.
 * Flat interior has zero displacement (clear transparent center); the curved outer bevel
 * bends underlying pixels inward along the SDF normal with subtle chromatic RGB dispersion.
 */
export function buildLiquidLensMap(
  w: number,
  h: number,
  cornerRadius: number,
  bezelWidth: number,
  strength: number,
): LiquidLensMap {
  const count = w * h;
  const dx = new Float32Array(count);
  const dy = new Float32Array(count);
  const spec = new Uint8Array(count);
  const disp = new Float32Array(count);
  const activeList: number[] = [];

  const hx = w * 0.5;
  const hy = h * 0.5;
  const r = Math.max(0, Math.min(cornerRadius, hx, hy));
  const ix = Math.max(0, hx - r);
  const iy = Math.max(0, hy - r);
  const bezel = Math.max(2, Math.min(bezelWidth, Math.min(hx, hy)));

  // Directional studio highlight (top-left key light + subtle bottom-right bounce)
  const lx = -0.52;
  const ly = -0.85;

  for (let y = 0; y < h; y++) {
    const py = y + 0.5 - hy;
    const ay = Math.abs(py);
    const qy = ay - iy;
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - hx;
      const ax = Math.abs(px);
      const qx = ax - ix;

      const ox = qx > 0 ? qx : 0;
      const oy = qy > 0 ? qy : 0;
      const outside = Math.hypot(ox, oy);
      const inside = Math.min(Math.max(qx, qy), 0);
      const dist = outside + inside - r;

      if (dist < -bezel) continue;

      let nx = 0;
      let ny = 0;
      if (outside > 0.0001) {
        nx = (ox / outside) * (px < 0 ? -1 : 1);
        ny = (oy / outside) * (py < 0 ? -1 : 1);
      } else if (qx > qy) {
        nx = px < 0 ? -1 : 1;
      } else {
        ny = py < 0 ? -1 : 1;
      }

      const idx = y * w + x;
      const t = Math.max(0, Math.min(1, 1 + dist / bezel));
      // Convex bevel profile: flat inner edge, steep glass curvature toward the rim
      const curve = t * t * (0.35 + 0.65 * t);
      const mag = curve * strength;

      dx[idx] = -nx * mag;
      dy[idx] = -ny * mag;
      disp[idx] = curve;

      // Subtle directional glass rim gleam (no harsh white ring)
      const rim = t * t * t;
      const dotKey = nx * lx + ny * ly;
      const key = dotKey > 0 ? dotKey * dotKey : 0;
      const bounce = dotKey < 0 ? (-dotKey) * (-dotKey) * 0.25 : 0;
      const sVal = Math.min(1, (key * 0.45 + bounce) * rim);
      spec[idx] = Math.round(sVal * 255);

      activeList.push(idx);
    }
  }

  return {
    w,
    h,
    dx,
    dy,
    spec,
    disp,
    activeIndices: Int32Array.from(activeList),
  };
}

export function normalizeGlassMode(raw: string | null | undefined): GlassMode {
  if (raw === '0' || raw === 'off') return 'off';
  if (raw === 'liquid') return 'liquid';
  return 'blur';
}

interface FeedStripCache {
  cacheKey: string;
  mode: GlassMode;
  feedWidth: number;
  feedHeight: number;
  stripCanvas: HTMLCanvasElement;
  stripW: number;
  stripH: number;
  syScale: number;
}

const feedStripCache = new WeakMap<HTMLElement, FeedStripCache>();

type Rgb = [number, number, number];

interface ThemeSnapshot {
  bgRgb: Rgb;
  cardRgb: Rgb;
  drawerRgb: Rgb;
  textRgb: Rgb;
  baseRgb: Rgb;
  isLight: boolean;
  glassMode: GlassMode;
  blurEnabled: boolean;
}

interface SampledBlock {
  kind: 'user-bubble' | 'file-pill' | 'image' | 'card' | 'katex' | 'text';
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
  isHeading?: boolean;
  bgColor?: string;
  accentColor?: string;
  imgEl?: HTMLImageElement;
  text?: string;
  fontSize?: number;
  fontWeight?: string;
  fontFamily?: string;
  lineHeight?: number;
  textColor?: string;
  textAlign?: CanvasTextAlign;
  padLeft?: number;
  padTop?: number;
  padRight?: number;
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  x: number,
  y: number,
  maxW: number,
  maxH: number,
  lineHeight: number,
  align: CanvasTextAlign,
) {
  if (maxW < 8 || maxH < 6 || !rawText) return;
  const paragraphs = rawText.split('\n');
  let curY = y;
  const endY = y + maxH + lineHeight * 0.35;
  ctx.textBaseline = 'top';
  ctx.textAlign = align;
  const drawX = align === 'center' ? x + maxW * 0.5 : align === 'right' ? x + maxW : x;

  for (let p = 0; p < paragraphs.length; p++) {
    if (curY > endY) break;
    const para = paragraphs[p];
    if (!para.trim()) {
      curY += lineHeight * 0.65;
      continue;
    }
    const words = para.split(/\s+/);
    let line = '';
    for (let w = 0; w < words.length; w++) {
      const word = words[w];
      if (!word) continue;
      const test = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(test).width > maxW) {
        ctx.fillText(line, drawX, curY);
        curY += lineHeight;
        if (curY > endY) return;
        line = word;
      } else {
        line = test;
      }
    }
    if (line) {
      ctx.fillText(line, drawX, curY);
      curY += lineHeight;
    }
  }
}

function parseColorRgb(raw: string, fallback: Rgb): Rgb {
  const s = raw.trim();
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
      ];
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ];
    }
  }
  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return fallback;
}

function mixRgb(a: Rgb, b: Rgb, weightA: number): Rgb {
  const wB = 1 - weightA;
  return [
    Math.round(a[0] * weightA + b[0] * wB),
    Math.round(a[1] * weightA + b[1] * wB),
    Math.round(a[2] * weightA + b[2] * wB),
  ];
}

function readThemeSnapshot(): ThemeSnapshot {
  const styles = getComputedStyle(document.documentElement);
  const isLight = document.documentElement.style.colorScheme === 'light';
  const glassMode = normalizeGlassMode(document.documentElement.dataset.blur);
  const blurEnabled = glassMode !== 'off';
  const bgRgb = parseColorRgb(styles.getPropertyValue('--devx-bg'), isLight ? [255, 255, 255] : [22, 22, 22]);
  const cardRgb = parseColorRgb(styles.getPropertyValue('--devx-card'), isLight ? [235, 235, 235] : [42, 42, 42]);
  const drawerRgb = parseColorRgb(styles.getPropertyValue('--devx-drawer'), isLight ? [241, 241, 241] : [26, 26, 26]);
  const textRgb = parseColorRgb(styles.getPropertyValue('--devx-text'), isLight ? [20, 20, 20] : [240, 240, 240]);
  const baseRgb = mixRgb(cardRgb, drawerRgb, 0.55);
  return { bgRgb, cardRgb, drawerRgb, textRgb, baseRgb, isLight, glassMode, blurEnabled };
}

function fillRounded(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rw: number,
  rh: number,
  rx: number,
) {
  const r = Math.max(0, Math.min(rx, rw * 0.5, rh * 0.5));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, rw, rh, r);
  } else {
    ctx.rect(x, y, rw, rh);
  }
  ctx.fill();
}

function stepBlit(src: HTMLCanvasElement, dst: HTMLCanvasElement) {
  const ctx = dst.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, dst.width, dst.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(src, 0, 0, dst.width, dst.height);
}

/**
 * Freeze-free liquid glass composer backdrop for WebKitGTK.
 * Pre-renders a single blurred strip of the chat feed into a shared offscreen cache,
 * then blits ONLY the small visible pill viewport onto a tiny fixed-size <canvas>
 * during scroll (avoiding giant CSS-height composited layers under CPU/SHM tiling).
 */
export const FrostedGlassCanvas = memo(function FrostedGlassCanvas({
  feedRef,
  pillRef,
  contentKey,
  active = true,
}: FrostedGlassCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const s0Ref = useRef<HTMLCanvasElement | null>(null);
  const s1Ref = useRef<HTMLCanvasElement | null>(null);
  const s2Ref = useRef<HTMLCanvasElement | null>(null);
  const workRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;

    const display = canvasRef.current;
    const pill = pillRef.current;
    if (!display || !pill) return;

    const ensureSize = (
      ref: React.MutableRefObject<HTMLCanvasElement | null>,
      bw: number,
      bh: number,
    ) => {
      if (!ref.current) ref.current = document.createElement('canvas');
      if (ref.current.width !== bw) ref.current.width = bw;
      if (ref.current.height !== bh) ref.current.height = bh;
      return ref.current;
    };

    let theme = readThemeSnapshot();
    let cachedEntry: FeedStripCache | null = null;
    let lensMap: LiquidLensMap | null = null;
    let workOut: ImageData | null = null;
    let pillLeftInFeed = 0;
    let pillTopInFeedOffset = 0;
    let pillW = 1;
    let pillH = 1;
    let dw = 16;
    let dh = 16;
    let lastDrawnSy = Number.NaN;

    let lastThemeKey = '';
    let isHidden = false;
    let scrollRaf = 0;
    let rebuildRaf = 0;
    let debouncedRebuildTimer = 0;
    let liquidSettleTimer = 0;

    const themeKeyOf = (t: ThemeSnapshot) =>
      `${t.isLight ? 1 : 0}|${t.glassMode}|${t.bgRgb.join(',')}|${t.cardRgb.join(',')}|${t.drawerRgb.join(',')}|${t.textRgb.join(',')}`;

    const isPillHidden = () => {
      const rect = pill.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return true;
      const cs = getComputedStyle(pill);
      return cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01;
    };

    const drawViewport = (force = false, allowLiquidPass = true) => {
      const feed = feedRef.current;
      if (isHidden) {
        if (isPillHidden()) return;
        isHidden = false;
        scheduleRebuild(false);
        return;
      }
      if (!theme.blurEnabled || !feed || !cachedEntry) return;

      const isLiquid = theme.glassMode === 'liquid';
      const sy = feed.scrollTop;
      if (Math.abs(feed.scrollHeight - cachedEntry.feedHeight) > 80) {
        scheduleDebouncedRebuild(true);
      }
      if (!force && Math.abs(sy - lastDrawnSy) < (isLiquid ? 1 : 3)) return;

      const { stripCanvas, stripW, stripH, feedWidth, syScale } = cachedEntry;
      const srcX = Math.max(0, Math.min(stripW - 1, (pillLeftInFeed / Math.max(1, feedWidth)) * stripW));
      const srcW = Math.max(1, Math.min(stripW - srcX, (pillW / Math.max(1, feedWidth)) * stripW));
      const srcH = Math.max(1, Math.min(stripH, pillH * syScale));
      const srcY = Math.max(
        0,
        Math.min(Math.max(0, stripH - srcH), (sy + pillTopInFeedOffset) * syScale),
      );

      const dCtx = display.getContext('2d');
      if (!dCtx) return;

      // Fast GPU-only blit for blur mode AND during active scrolling in liquid mode
      // (deferring the synchronous getImageData/putImageData refraction pass until scroll settles).
      if (!isLiquid || !allowLiquidPass || !lensMap || !workRef.current) {
        dCtx.clearRect(0, 0, dw, dh);
        dCtx.imageSmoothingEnabled = true;
        dCtx.drawImage(stripCanvas, srcX, srcY, srcW, srcH, 0, 0, dw, dh);
        lastDrawnSy = sy;
        return;
      }

      const work = workRef.current;
      const wCtx = work.getContext('2d', { willReadFrequently: true });
      if (!wCtx) return;

      // Sample slightly padded region so edge refraction pulls authentic nearby pixels
      const padX = Math.min(16, Math.max(4, Math.round(dw * 0.035)));
      const padY = Math.min(16, Math.max(4, Math.round(dh * 0.08)));
      const stripPadX = (padX / Math.max(1, dw)) * srcW;
      const stripPadY = (padY / Math.max(1, dh)) * srcH;
      const sX = Math.max(0, srcX - stripPadX);
      const sY = Math.max(0, srcY - stripPadY);
      const sW = Math.max(1, Math.min(stripW - sX, srcW + stripPadX * 2));
      const sH = Math.max(1, Math.min(stripH - sY, srcH + stripPadY * 2));

      wCtx.clearRect(0, 0, dw, dh);
      wCtx.imageSmoothingEnabled = true;
      wCtx.drawImage(stripCanvas, sX, sY, sW, sH, 0, 0, dw, dh);

      const srcData = wCtx.getImageData(0, 0, dw, dh).data;
      if (!workOut || workOut.width !== dw || workOut.height !== dh) {
        workOut = dCtx.createImageData(dw, dh);
      }
      const dstData = workOut.data;

      // Fast direct copy for the crystal-clear center zone
      dstData.set(srcData);

      // Apply Snell's-law refraction with smooth bilinear interpolation + chromatic dispersion
      const { dx, dy, spec, disp, activeIndices } = lensMap;
      const maxX = dw - 1.001;
      const maxY = dh - 1.001;
      const chromaScale = theme.isLight ? 0.14 : 0.15;
      const specStrength = theme.isLight ? 0.26 : 0.12;
      const specTone = 255;

      const sampleBilinear = (fx: number, fy: number, ch: number): number => {
        const cx = fx < 0 ? 0 : fx > maxX ? maxX : fx;
        const cy = fy < 0 ? 0 : fy > maxY ? maxY : fy;
        const x0 = cx | 0;
        const y0 = cy | 0;
        const tx = cx - x0;
        const ty = cy - y0;
        const row0 = y0 * dw;
        const row1 = row0 + dw;
        const i00 = (row0 + x0) * 4 + ch;
        const i10 = i00 + 4;
        const i01 = (row1 + x0) * 4 + ch;
        const i11 = i01 + 4;
        const top = srcData[i00] + (srcData[i10] - srcData[i00]) * tx;
        const bot = srcData[i01] + (srcData[i11] - srcData[i01]) * tx;
        return top + (bot - top) * ty;
      };

      for (let k = 0; k < activeIndices.length; k++) {
        const idx = activeIndices[k];
        const x = idx % dw;
        const y = (idx - x) / dw;
        const ox = dx[idx];
        const oy = dy[idx];
        const dCurve = disp[idx];

        const sp = 1 + chromaScale * dCurve;
        const sm = 1 - chromaScale * dCurve;

        let rr = sampleBilinear(x + ox * sp, y + oy * sp, 0);
        let gg = sampleBilinear(x + ox, y + oy, 1);
        let bb = sampleBilinear(x + ox * sm, y + oy * sm, 2);

        const sAlpha = (spec[idx] / 255) * specStrength;
        if (sAlpha > 0.004) {
          const inv = 1 - sAlpha;
          rr = rr * inv + specTone * sAlpha;
          gg = gg * inv + specTone * sAlpha;
          bb = bb * inv + specTone * sAlpha;
        }

        const outOff = idx * 4;
        dstData[outOff] = rr > 255 ? 255 : rr | 0;
        dstData[outOff + 1] = gg > 255 ? 255 : gg | 0;
        dstData[outOff + 2] = bb > 255 ? 255 : bb | 0;
        dstData[outOff + 3] = 255;
      }

      dCtx.putImageData(workOut, 0, 0);
      lastDrawnSy = sy;
    };

    const rebuildBackdrop = (invalidate = false) => {
      const feed = feedRef.current;
      const feedInner = feed?.firstElementChild as HTMLElement | null;
      const pillRect = pill.getBoundingClientRect();
      pillW = Math.max(1, pillRect.width);
      pillH = Math.max(1, pillRect.height);

      if (isPillHidden()) {
        isHidden = true;
        return;
      }
      isHidden = false;

      if (!theme.blurEnabled || !feed || !feedInner) {
        cachedEntry = null;
        lastDrawnSy = Number.NaN;
        if (display.width !== 8) display.width = 8;
        if (display.height !== 8) display.height = 8;
        display.style.height = '100%';
        display.style.transform = 'translate3d(0, 0, 0)';
        const dCtx = display.getContext('2d');
        if (dCtx) {
          dCtx.fillStyle = `rgb(${theme.baseRgb[0]}, ${theme.baseRgb[1]}, ${theme.baseRgb[2]})`;
          dCtx.fillRect(0, 0, 8, 8);
        }
        return;
      }

      if (invalidate) {
        feedStripCache.delete(feed);
      }

      const feedRect = feed.getBoundingClientRect();
      const feedWidth = Math.max(1, feedRect.width);
      const feedHeight = Math.max(pillH, feed.scrollHeight);
      pillLeftInFeed = pillRect.left - feedRect.left;
      pillTopInFeedOffset = pillRect.top - feedRect.top;

      const isLiquid = theme.glassMode === 'liquid';
      if (isLiquid) {
        const isCircle = pillW <= 120 && Math.abs(pillW - pillH) <= 20;
        dw = isCircle
          ? Math.max(40, Math.min(76, Math.round(pillW * 1.4)))
          : Math.max(140, Math.min(320, Math.round(pillW * 0.48)));
        dh = isCircle
          ? Math.max(40, Math.min(76, Math.round(pillH * 1.4)))
          : Math.max(36, Math.min(84, Math.round(pillH * 0.52)));
        ensureSize(workRef, dw, dh);
        const cssRadius = parseFloat(getComputedStyle(pill).borderTopLeftRadius) || (isCircle ? pillH * 0.5 : 26);
        const scaledRadius = Math.min(dw, dh) * 0.5 < (cssRadius * dh) / Math.max(1, pillH)
          ? Math.min(dw, dh) * 0.5
          : (cssRadius * dh) / Math.max(1, pillH);
        const bezel = isCircle
          ? Math.min(dw, dh) * 0.36
          : Math.max(12, Math.min(26, dh * 0.30));
        const strength = isCircle
          ? Math.min(dw, dh) * 0.22
          : Math.max(10, Math.min(19, dh * 0.22));
        if (!lensMap || lensMap.w !== dw || lensMap.h !== dh) {
          lensMap = buildLiquidLensMap(dw, dh, scaledRadius, bezel, strength);
          workOut = null;
        }
      } else {
        lensMap = null;
        workOut = null;
        dw = Math.max(16, Math.min(96, Math.round(pillW * 0.12)));
        dh = Math.max(16, Math.min(28, Math.round(pillH * 0.2)));
      }
      if (display.width !== dw) display.width = dw;
      if (display.height !== dh) display.height = dh;
      display.style.height = '100%';
      display.style.transform = 'translate3d(0, 0, 0)';

      const themeKey = themeKeyOf(theme);
      lastThemeKey = themeKey;
      const cacheKey = `${String(contentKey ?? '')}|${Math.round(feedWidth)}|${Math.round(feedHeight)}|${themeKey}`;
      const existing = feedStripCache.get(feed);

      if (existing && existing.cacheKey === cacheKey && existing.mode === theme.glassMode) {
        cachedEntry = existing;
        drawViewport(true);
        return;
      }

      const scrollTop = feed.scrollTop;

      const collectTextMeta = (el: HTMLElement) => {
        if (!isLiquid) return undefined;
        const raw = (el.textContent || '').trim();
        if (!raw) return undefined;
        const cs = getComputedStyle(el);
        const fontSize = parseFloat(cs.fontSize) || 14;
        const rawLh = parseFloat(cs.lineHeight);
        const lineHeight = Number.isFinite(rawLh) && rawLh > 0 ? rawLh : fontSize * 1.45;
        const alignRaw = cs.textAlign;
        const textAlign: CanvasTextAlign =
          alignRaw === 'center' ? 'center' : alignRaw === 'right' || alignRaw === 'end' ? 'right' : 'left';
        return {
          text: raw.length > 600 ? raw.slice(0, 600) : raw,
          fontSize,
          fontWeight: cs.fontWeight || '400',
          fontFamily: cs.fontFamily || 'system-ui, sans-serif',
          lineHeight,
          textColor: cs.color || `rgb(${theme.textRgb[0]}, ${theme.textRgb[1]}, ${theme.textRgb[2]})`,
          textAlign,
          padLeft: parseFloat(cs.paddingLeft) || 0,
          padTop: parseFloat(cs.paddingTop) || 0,
          padRight: parseFloat(cs.paddingRight) || 0,
        };
      };

      // Selector covering all collapsed/hidden accordions so hidden DOM text never leaks into glass
      const HIDDEN_SEL =
        '.devx-ag-collapse:not(.open), .devx-compress-collapse:not(.open), .devx-ag-tools-body:not(.open), details:not([open]), [aria-hidden="true"]';
      const isHiddenInCollapsed = (el: HTMLElement): boolean => {
        if (el.closest(HIDDEN_SEL)) return true;
        // Also skip anything inside a zero-height grid/overflow collapse wrapper
        let p: HTMLElement | null = el.parentElement;
        while (p && p !== feedInner) {
          if (p.classList.contains('devx-compress-collapse-inner') && (p.parentElement?.getBoundingClientRect().height ?? 0) < 2) {
            return true;
          }
          if (p.classList.contains('devx-collapse-body') && (p.getBoundingClientRect().height ?? 0) < 2) {
            return true;
          }
          p = p.parentElement;
        }
        return false;
      };

      // Collect block silhouettes once per feed update (never during scroll)
      const blocks: SampledBlock[] = [];
      const children = feedInner.children;
      for (let i = 0; i < children.length; i++) {
        if (blocks.length >= 80) break;
        const wrap = children[i] as HTMLElement;
        if (wrap.classList.contains('devx-pin-tail-spacer') || wrap.classList.contains('devx-feed-empty')) {
          continue;
        }
        const wr = wrap.getBoundingClientRect();
        if (wr.height < 2 || wr.bottom < feedRect.top - 1600 || wr.top > feedRect.bottom + 1600) {
          continue;
        }

        if (wrap.classList.contains('devx-msg-user-wrap')) {
          const mediaImgs = wrap.querySelectorAll('img');
          for (let m = 0; m < mediaImgs.length; m++) {
            const imgEl = mediaImgs[m] as HTMLImageElement;
            if (isHiddenInCollapsed(imgEl)) {
              continue;
            }
            const ir = imgEl.getBoundingClientRect();
            if (ir.width < 4 || ir.height < 4) continue;
            blocks.push({
              kind: 'image',
              left: ir.left - feedRect.left,
              top: ir.top - feedRect.top + scrollTop,
              width: ir.width,
              height: ir.height,
              radius: 18,
              imgEl,
            });
          }

          const filePills = wrap.querySelectorAll('.devx-att-file-pill, .devx-att-chip');
          for (let f = 0; f < filePills.length; f++) {
            const pillEl = filePills[f] as HTMLElement;
            if (isHiddenInCollapsed(pillEl)) {
              continue;
            }
            const fr = pillEl.getBoundingClientRect();
            if (fr.width < 4 || fr.height < 4) continue;
            blocks.push({
              kind: 'file-pill',
              left: fr.left - feedRect.left,
              top: fr.top - feedRect.top + scrollTop,
              width: fr.width,
              height: fr.height,
              radius: 16,
            });
          }

          const bubble = wrap.querySelector('.devx-msg-user') as HTMLElement | null;
          if (bubble && !isHiddenInCollapsed(bubble)) {
            const br = bubble.getBoundingClientRect();
            if (br.width >= 4 && br.height >= 4) {
              const textMeta = collectTextMeta(bubble);
              blocks.push({
                kind: 'user-bubble',
                left: br.left - feedRect.left,
                top: br.top - feedRect.top + scrollTop,
                width: br.width,
                height: br.height,
                radius: 22,
                ...textMeta,
              });
            }
          }
          continue;
        }

        const els = wrap.querySelectorAll(
          '.devx-callout-card, .devx-rich-card, .devx-code-wrap, .devx-md-table-card, .devx-math-block, pre, table, .katex-display, img, p, li, h1, h2, h3, h4, blockquote',
        );
        for (let b = 0; b < els.length; b++) {
          const el = els[b] as HTMLElement;
          if (isHiddenInCollapsed(el)) {
            continue;
          }
          if (el.tagName === 'PRE' && el.closest('.devx-code-wrap')) continue;
          if (el.tagName === 'TABLE' && el.closest('.devx-md-table-card, .devx-rich-card')) continue;
          const closestCard = el.closest('.devx-callout-card, .devx-rich-card, .devx-code-wrap, .devx-md-table-card');
          if (closestCard && el !== closestCard) continue;

          const br = el.getBoundingClientRect();
          if (br.width < 4 || br.height < 4) continue;

          const base = {
            left: br.left - feedRect.left,
            top: br.top - feedRect.top + scrollTop,
            width: br.width,
            height: br.height,
          };

          if (el.tagName === 'IMG') {
            blocks.push({ kind: 'image', ...base, radius: 14, imgEl: el as HTMLImageElement });
          } else if (
            el.classList.contains('devx-callout-card') ||
            el.classList.contains('devx-rich-card') ||
            el.classList.contains('devx-code-wrap') ||
            el.classList.contains('devx-md-table-card') ||
            el.classList.contains('devx-math-block') ||
            el.tagName === 'PRE' ||
            el.tagName === 'TABLE'
          ) {
            const cs = getComputedStyle(el);
            const bgColor =
              cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? cs.backgroundColor : undefined;
            const borderLeft =
              cs.borderLeftColor && cs.borderLeftWidth !== '0px' ? cs.borderLeftColor : undefined;
            const textMeta = collectTextMeta(el);
            blocks.push({ kind: 'card', ...base, radius: 14, bgColor, accentColor: borderLeft, ...textMeta });
          } else if (el.classList.contains('katex-display')) {
            const textMeta = collectTextMeta(el);
            blocks.push({ kind: 'katex', ...base, radius: 8, ...textMeta });
          } else {
            const textMeta = collectTextMeta(el);
            blocks.push({
              kind: 'text',
              ...base,
              radius: 10,
              isHeading: /^H[1-4]$/.test(el.tagName),
              ...textMeta,
            });
          }
        }
      }

      // Render static strip spanning the full feedWidth/feedHeight.
      // Liquid mode keeps a uniform aspect ratio (sx === syScale) so real rasterized text
      // and images refract cleanly without squishing or fake placeholder bars.
      const stripW = isLiquid ? 640 : 128;
      const sx = stripW / feedWidth;
      const stripH = isLiquid
        ? Math.max(32, Math.min(2048, Math.round(feedHeight * sx)))
        : Math.max(16, Math.min(1600, Math.round(feedHeight * 0.18)));
      const syScale = stripH / feedHeight;

      const s0 = ensureSize(s0Ref, stripW, stripH);
      const s1 = ensureSize(
        s1Ref,
        Math.max(28, Math.round(stripW * 0.42)),
        Math.max(8, Math.round(stripH * 0.42)),
      );
      const s2 = ensureSize(
        s2Ref,
        Math.max(18, Math.round(stripW * 0.2)),
        Math.max(4, Math.round(stripH * 0.2)),
      );

      const x0 = s0.getContext('2d');
      if (!x0) return;

      const { bgRgb, cardRgb, textRgb, isLight } = theme;
      x0.clearRect(0, 0, stripW, stripH);
      x0.fillStyle = `rgb(${bgRgb[0]}, ${bgRgb[1]}, ${bgRgb[2]})`;
      x0.fillRect(0, 0, stripW, stripH);

      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        const bx = b.left * sx;
        const by = b.top * syScale;
        const bw = Math.max(3, b.width * sx);
        const bh = Math.max(2, b.height * syScale);

        if (b.kind === 'image' && b.imgEl && b.imgEl.complete && b.imgEl.naturalWidth > 0) {
          x0.save();
          x0.beginPath();
          if (typeof x0.roundRect === 'function') {
            x0.roundRect(bx, by, bw, bh, Math.min(b.radius * syScale, bw * 0.4, bh * 0.4));
          } else {
            x0.rect(bx, by, bw, bh);
          }
          x0.clip();
          x0.drawImage(b.imgEl, bx, by, bw, bh);
          x0.restore();
        } else if (b.kind === 'user-bubble' || b.kind === 'file-pill') {
          x0.fillStyle = `rgb(${cardRgb[0]}, ${cardRgb[1]}, ${cardRgb[2]})`;
          fillRounded(x0, bx, by, bw, bh, b.radius * syScale);
          if (isLiquid && b.text && b.fontSize && b.lineHeight) {
            x0.save();
            x0.scale(sx, syScale);
            x0.beginPath();
            if (typeof x0.roundRect === 'function') {
              x0.roundRect(b.left, b.top, b.width, b.height, b.radius);
            } else {
              x0.rect(b.left, b.top, b.width, b.height);
            }
            x0.clip();
            x0.font = `${b.fontWeight ?? '400'} ${b.fontSize}px ${b.fontFamily ?? 'system-ui, sans-serif'}`;
            x0.fillStyle = b.textColor ?? `rgb(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]})`;
            const pl = b.padLeft ?? 14;
            const pt = b.padTop ?? 10;
            const pr = b.padRight ?? 14;
            drawWrappedText(x0, b.text, b.left + pl, b.top + pt, b.width - pl - pr, b.height - pt, b.lineHeight, b.textAlign ?? 'left');
            x0.restore();
          } else if (!isLiquid) {
            x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${isLight ? 0.14 : 0.18})`;
            fillRounded(x0, bx + bw * 0.1, by + bh * 0.24, bw * 0.8, bh * 0.52, 4 * syScale);
          }
        } else if (b.kind === 'card') {
          x0.fillStyle = b.bgColor ?? `rgb(${cardRgb[0]}, ${cardRgb[1]}, ${cardRgb[2]})`;
          fillRounded(x0, bx, by, bw, bh, b.radius * syScale);
          if (b.accentColor) {
            x0.fillStyle = b.accentColor;
            fillRounded(x0, bx, by, Math.max(3, 6 * sx), bh, 2 * syScale);
          }
          if (isLiquid && b.text && b.fontSize && b.lineHeight) {
            x0.save();
            x0.scale(sx, syScale);
            x0.beginPath();
            if (typeof x0.roundRect === 'function') {
              x0.roundRect(b.left, b.top, b.width, b.height, b.radius);
            } else {
              x0.rect(b.left, b.top, b.width, b.height);
            }
            x0.clip();
            x0.font = `${b.fontWeight ?? '400'} ${Math.min(13.5, b.fontSize)}px ${b.fontFamily ?? 'monospace'}`;
            x0.fillStyle = b.textColor ?? `rgb(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]})`;
            const pl = Math.max(10, b.padLeft ?? 12);
            const pt = Math.max(8, b.padTop ?? 10);
            const pr = Math.max(10, b.padRight ?? 12);
            drawWrappedText(x0, b.text, b.left + pl, b.top + pt, b.width - pl - pr, b.height - pt, b.lineHeight, b.textAlign ?? 'left');
            x0.restore();
          } else if (!isLiquid) {
            x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${isLight ? 0.11 : 0.16})`;
            fillRounded(
              x0,
              bx + 8 * sx,
              by + 6 * syScale,
              Math.max(4, bw - 16 * sx),
              Math.max(2, bh - 12 * syScale),
              4 * syScale,
            );
          }
        } else if (b.kind === 'katex') {
          if (isLiquid && b.text && b.fontSize) {
            x0.save();
            x0.scale(sx, syScale);
            x0.font = `${b.fontWeight ?? '400'} ${b.fontSize}px ${b.fontFamily ?? 'serif'}`;
            x0.fillStyle = b.textColor ?? `rgb(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]})`;
            x0.textBaseline = 'middle';
            x0.textAlign = 'center';
            x0.fillText(b.text.slice(0, 60), b.left + b.width * 0.5, b.top + b.height * 0.5);
            x0.restore();
          } else if (!isLiquid) {
            x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${isLight ? 0.15 : 0.22})`;
            fillRounded(x0, bx + bw * 0.1, by + 1, bw * 0.8, Math.max(2, bh - 2), 4 * syScale);
          }
        } else {
          if (isLiquid && b.text && b.fontSize && b.lineHeight) {
            x0.save();
            x0.scale(sx, syScale);
            x0.font = `${b.fontWeight ?? '400'} ${b.fontSize}px ${b.fontFamily ?? 'system-ui, sans-serif'}`;
            x0.fillStyle = b.textColor ?? `rgb(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]})`;
            const pl = b.padLeft ?? 0;
            const pt = b.padTop ?? 0;
            const pr = b.padRight ?? 0;
            drawWrappedText(x0, b.text, b.left + pl, b.top + pt, b.width - pl - pr, b.height - pt, b.lineHeight, b.textAlign ?? 'left');
            x0.restore();
          } else if (!isLiquid) {
            x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${
              b.isHeading ? (isLight ? 0.20 : 0.26) : isLight ? 0.14 : 0.19
            })`;
            fillRounded(x0, bx, by + 1, bw * 0.92, Math.max(2, bh - 2), 6 * syScale);
          }
        }
      }

      if (!isLiquid) {
        // Smooth multi-stage down/upsample blur once (never during scroll)
        stepBlit(s0, s1);
        stepBlit(s1, s2);
        stepBlit(s2, s1);
        stepBlit(s1, s0);
      }

      const stripCanvas = existing?.stripCanvas ?? document.createElement('canvas');
      if (stripCanvas.width !== stripW) stripCanvas.width = stripW;
      if (stripCanvas.height !== stripH) stripCanvas.height = stripH;
      const stripCtx = stripCanvas.getContext('2d');
      if (stripCtx) {
        stripCtx.clearRect(0, 0, stripW, stripH);
        stripCtx.drawImage(s0, 0, 0, stripW, stripH);
      }

      const nextEntry: FeedStripCache = {
        cacheKey,
        mode: theme.glassMode,
        feedWidth,
        feedHeight,
        stripCanvas,
        stripW,
        stripH,
        syScale,
      };
      feedStripCache.set(feed, nextEntry);
      cachedEntry = nextEntry;
      drawViewport(true);
    };

    const scheduleDraw = () => {
      if (!theme.blurEnabled) return;
      if (isHidden) {
        if (isPillHidden()) return;
        isHidden = false;
        scheduleRebuild(false);
        return;
      }
      if (!scrollRaf) {
        scrollRaf = window.requestAnimationFrame(() => {
          scrollRaf = 0;
          drawViewport(false, false);
        });
      }
      if (theme.glassMode === 'liquid') {
        if (liquidSettleTimer) window.clearTimeout(liquidSettleTimer);
        liquidSettleTimer = window.setTimeout(() => {
          liquidSettleTimer = 0;
          drawViewport(true, true);
        }, 180);
      }
    };

    let pendingInvalidate = false;
    function scheduleDebouncedRebuild(invalidate = false) {
      if (invalidate) pendingInvalidate = true;
      if (debouncedRebuildTimer) window.clearTimeout(debouncedRebuildTimer);
      debouncedRebuildTimer = window.setTimeout(() => {
        debouncedRebuildTimer = 0;
        scheduleRebuild(pendingInvalidate);
      }, 260);
    }
    function scheduleRebuild(invalidate = false) {
      if (invalidate) pendingInvalidate = true;
      if (document.documentElement.dataset.sidebarAnimating === '1') return;
      if (rebuildRaf) return;
      rebuildRaf = window.requestAnimationFrame(() => {
        rebuildRaf = 0;
        const doInvalidate = pendingInvalidate;
        pendingInvalidate = false;
        if (document.documentElement.dataset.sidebarAnimating === '1') return;
        rebuildBackdrop(doInvalidate);
      });
    }

    const scheduleInvalidateRebuild = () => scheduleRebuild(true);
    const scheduleRebuildNoInvalidate = () => scheduleRebuild(false);

    rebuildBackdrop(false);

    const feedEl = feedRef.current;
    const dockEl = pill.closest('.devx-composer-dock');
    feedEl?.addEventListener('scroll', scheduleDraw, { passive: true });
    feedEl?.addEventListener('load', scheduleInvalidateRebuild, true);
    dockEl?.addEventListener('animationend', scheduleRebuildNoInvalidate);
    window.addEventListener('resize', scheduleInvalidateRebuild, { passive: true });
    window.addEventListener('devx:sidebar-settled', scheduleInvalidateRebuild);

    const ro = new ResizeObserver(scheduleRebuildNoInvalidate);
    ro.observe(pill);

    const mo = new MutationObserver(() => {
      const next = readThemeSnapshot();
      const nextKey = themeKeyOf(next);
      if (nextKey === lastThemeKey) return;
      theme = next;
      lastThemeKey = nextKey;
      scheduleRebuild(true);
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-blur'] });

    return () => {
      if (scrollRaf) window.cancelAnimationFrame(scrollRaf);
      if (rebuildRaf) window.cancelAnimationFrame(rebuildRaf);
      if (debouncedRebuildTimer) window.clearTimeout(debouncedRebuildTimer);
      if (liquidSettleTimer) window.clearTimeout(liquidSettleTimer);
      feedEl?.removeEventListener('scroll', scheduleDraw);
      feedEl?.removeEventListener('load', scheduleInvalidateRebuild, true);
      dockEl?.removeEventListener('animationend', scheduleRebuildNoInvalidate);
      window.removeEventListener('resize', scheduleInvalidateRebuild);
      window.removeEventListener('devx:sidebar-settled', scheduleInvalidateRebuild);
      ro.disconnect();
      mo.disconnect();
    };
  }, [feedRef, pillRef, contentKey, active]);

  return (
    <div className="devx-glass-clip" aria-hidden="true">
      <canvas ref={canvasRef} className="devx-frost-canvas" />
      <div className="devx-glass-glaze" />
    </div>
  );
});
