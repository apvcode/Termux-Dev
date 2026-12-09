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

interface FeedStripCache {
  cacheKey: string;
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
  const blurEnabled = document.documentElement.dataset.blur !== '0';
  const bgRgb = parseColorRgb(styles.getPropertyValue('--devx-bg'), isLight ? [255, 255, 255] : [22, 22, 22]);
  const cardRgb = parseColorRgb(styles.getPropertyValue('--devx-card'), isLight ? [235, 235, 235] : [42, 42, 42]);
  const drawerRgb = parseColorRgb(styles.getPropertyValue('--devx-drawer'), isLight ? [241, 241, 241] : [26, 26, 26]);
  const textRgb = parseColorRgb(styles.getPropertyValue('--devx-text'), isLight ? [20, 20, 20] : [240, 240, 240]);
  const baseRgb = mixRgb(cardRgb, drawerRgb, 0.55);
  return { bgRgb, cardRgb, drawerRgb, textRgb, baseRgb, isLight, blurEnabled };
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
    let pillLeftInFeed = 0;
    let pillTopInFeedOffset = 0;
    let pillW = 1;
    let pillH = 1;
    let dw = 16;
    let dh = 16;
    let lastDrawnSy = Number.NaN;

    let scrollRaf = 0;
    let rebuildRaf = 0;

    const drawViewport = (force = false) => {
      const feed = feedRef.current;
      if (!theme.blurEnabled || !feed || !cachedEntry) return;

      const sy = feed.scrollTop;
      if (Math.abs(feed.scrollHeight - cachedEntry.feedHeight) > 80) {
        feedStripCache.delete(feed);
        scheduleRebuild(true);
        return;
      }
      if (!force && Math.abs(sy - lastDrawnSy) < 3) return;

      const { stripCanvas, stripW, stripH, feedWidth, syScale } = cachedEntry;
      const srcX = Math.max(0, Math.min(stripW - 1, (pillLeftInFeed / Math.max(1, feedWidth)) * stripW));
      const srcW = Math.max(1, Math.min(stripW - srcX, (pillW / Math.max(1, feedWidth)) * stripW));
      const srcH = Math.max(1, Math.min(stripH, pillH * syScale));
      const srcY = Math.max(
        0,
        Math.min(Math.max(0, stripH - srcH), (sy + pillTopInFeedOffset) * syScale),
      );

      const dCtx = display.getContext('2d');
      if (dCtx) {
        dCtx.clearRect(0, 0, dw, dh);
        dCtx.imageSmoothingEnabled = true;
        dCtx.imageSmoothingQuality = 'low';
        dCtx.drawImage(stripCanvas, srcX, srcY, srcW, srcH, 0, 0, dw, dh);
        lastDrawnSy = sy;
      }
    };

    const rebuildBackdrop = (invalidate = false) => {
      const feed = feedRef.current;
      const feedInner = feed?.firstElementChild as HTMLElement | null;
      const pillRect = pill.getBoundingClientRect();
      pillW = Math.max(1, pillRect.width);
      pillH = Math.max(1, pillRect.height);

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

      dw = Math.max(16, Math.min(96, Math.round(pillW * 0.12)));
      dh = Math.max(16, Math.min(28, Math.round(pillH * 0.2)));
      if (display.width !== dw) display.width = dw;
      if (display.height !== dh) display.height = dh;
      display.style.height = '100%';
      display.style.transform = 'translate3d(0, 0, 0)';

      const themeKey = `${theme.isLight ? 1 : 0}|${theme.blurEnabled ? 1 : 0}|${theme.bgRgb.join(',')}|${theme.cardRgb.join(',')}|${theme.textRgb.join(',')}`;
      const cacheKey = `${String(contentKey ?? '')}|${Math.round(feedWidth)}|${Math.round(feedHeight)}|${themeKey}`;
      const existing = feedStripCache.get(feed);

      if (existing && existing.cacheKey === cacheKey) {
        cachedEntry = existing;
        drawViewport(true);
        return;
      }

      const scrollTop = feed.scrollTop;

      // Collect block silhouettes once per feed update (never during scroll)
      const blocks: SampledBlock[] = [];
      const children = feedInner.children;
      for (let i = 0; i < children.length; i++) {
        const wrap = children[i] as HTMLElement;
        if (wrap.classList.contains('devx-pin-tail-spacer') || wrap.classList.contains('devx-feed-empty')) {
          continue;
        }

        if (wrap.classList.contains('devx-msg-user-wrap')) {
          const mediaImgs = wrap.querySelectorAll('img');
          for (let m = 0; m < mediaImgs.length; m++) {
            const imgEl = mediaImgs[m] as HTMLImageElement;
            if (imgEl.closest('.devx-ag-collapse:not(.open), details:not([open]), [aria-hidden="true"]')) {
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
            if (pillEl.closest('.devx-ag-collapse:not(.open), details:not([open]), [aria-hidden="true"]')) {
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
          if (
            bubble &&
            !bubble.closest('.devx-ag-collapse:not(.open), details:not([open]), [aria-hidden="true"]')
          ) {
            const br = bubble.getBoundingClientRect();
            if (br.width >= 4 && br.height >= 4) {
              blocks.push({
                kind: 'user-bubble',
                left: br.left - feedRect.left,
                top: br.top - feedRect.top + scrollTop,
                width: br.width,
                height: br.height,
                radius: 22,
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
          if (el.closest('.devx-ag-collapse:not(.open), details:not([open]), [aria-hidden="true"]')) {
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
            blocks.push({ kind: 'card', ...base, radius: 14, bgColor, accentColor: borderLeft });
          } else if (el.classList.contains('katex-display')) {
            blocks.push({ kind: 'katex', ...base, radius: 8 });
          } else {
            blocks.push({
              kind: 'text',
              ...base,
              radius: 10,
              isHeading: /^H[1-4]$/.test(el.tagName),
            });
          }
        }
      }

      // Render static blurred strip spanning the full feedWidth/feedHeight at low resolution
      const stripW = 128;
      const stripH = Math.max(16, Math.min(1600, Math.round(feedHeight * 0.18)));
      const sx = stripW / feedWidth;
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
          x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${isLight ? 0.14 : 0.18})`;
          fillRounded(x0, bx + bw * 0.1, by + bh * 0.24, bw * 0.8, bh * 0.52, 4 * syScale);
        } else if (b.kind === 'card') {
          x0.fillStyle = b.bgColor ?? `rgb(${cardRgb[0]}, ${cardRgb[1]}, ${cardRgb[2]})`;
          fillRounded(x0, bx, by, bw, bh, b.radius * syScale);
          if (b.accentColor) {
            x0.fillStyle = b.accentColor;
            fillRounded(x0, bx, by, Math.max(3, 6 * sx), bh, 2 * syScale);
          }
          x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${isLight ? 0.11 : 0.16})`;
          fillRounded(
            x0,
            bx + 8 * sx,
            by + 6 * syScale,
            Math.max(4, bw - 16 * sx),
            Math.max(2, bh - 12 * syScale),
            4 * syScale,
          );
        } else if (b.kind === 'katex') {
          x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${isLight ? 0.15 : 0.22})`;
          fillRounded(x0, bx + bw * 0.1, by + 1, bw * 0.8, Math.max(2, bh - 2), 4 * syScale);
        } else {
          x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${
            b.isHeading ? (isLight ? 0.20 : 0.26) : isLight ? 0.14 : 0.19
          })`;
          fillRounded(x0, bx, by + 1, bw * 0.92, Math.max(2, bh - 2), 6 * syScale);
        }
      }

      // Smooth multi-stage down/upsample blur once (never during scroll)
      stepBlit(s0, s1);
      stepBlit(s1, s2);
      stepBlit(s2, s1);
      stepBlit(s1, s0);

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
      if (!theme.blurEnabled || scrollRaf) return;
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = 0;
        drawViewport(false);
      });
    };

    let pendingInvalidate = false;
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
      theme = readThemeSnapshot();
      scheduleRebuild(true);
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-blur'] });

    return () => {
      if (scrollRaf) window.cancelAnimationFrame(scrollRaf);
      if (rebuildRaf) window.cancelAnimationFrame(rebuildRaf);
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
