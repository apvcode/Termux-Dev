import { memo, useEffect, useRef } from 'react';

interface FrostedGlassCanvasProps {
  /** Scrollable feed container behind the floating composer. */
  feedRef: React.RefObject<HTMLDivElement | null>;
  /** Composer pill container whose bounds clip the sampled region. */
  pillRef: React.RefObject<HTMLDivElement | null>;
  /** Changes whenever feed content length/updates change so backdrop refreshes cleanly. */
  contentKey?: string | number;
}

function parseColorRgb(raw: string, fallback: [number, number, number]): [number, number, number] {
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

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  weightA: number,
): [number, number, number] {
  const wB = 1 - weightA;
  return [
    Math.round(a[0] * weightA + b[0] * wB),
    Math.round(a[1] * weightA + b[1] * wB),
    Math.round(a[2] * weightA + b[2] * wB),
  ];
}

/**
 * High-speed bilinear downscale-upscale frosted glass backdrop (matching Android Haze's
 * low-res inputScale technique). Produces real moving blurred wisps of scrolled messages
 * behind the composer bar in <0.2ms on WebKitGTK without CSS backdrop-filter lag.
 */
export const FrostedGlassCanvas = memo(function FrostedGlassCanvas({
  feedRef,
  pillRef,
  contentKey,
}: FrostedGlassCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const s0Ref = useRef<HTMLCanvasElement | null>(null);
  const s1Ref = useRef<HTMLCanvasElement | null>(null);
  const s2Ref = useRef<HTMLCanvasElement | null>(null);
  const s3Ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const display = canvasRef.current;
    const pill = pillRef.current;
    if (!display || !pill) return;

    const ensureBuf = (ref: React.MutableRefObject<HTMLCanvasElement | null>, bw: number, bh: number) => {
      if (!ref.current) {
        const c = document.createElement('canvas');
        c.width = bw;
        c.height = bh;
        ref.current = c;
      }
      return ref.current;
    };

    const s0 = ensureBuf(s0Ref, 240, 36);
    const s1 = ensureBuf(s1Ref, 120, 18);
    const s2 = ensureBuf(s2Ref, 60, 10);
    const s3 = ensureBuf(s3Ref, 36, 6);

    const fillRounded = (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      rw: number,
      rh: number,
      rx: number,
    ) => {
      const r = Math.max(0, Math.min(rx, rw * 0.5, rh * 0.5));
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, rw, rh, r);
      } else {
        ctx.rect(x, y, rw, rh);
      }
      ctx.fill();
    };

    const stepBlit = (src: HTMLCanvasElement, dst: HTMLCanvasElement) => {
      const ctx = dst.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, dst.width, dst.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, 0, 0, dst.width, dst.height);
    };

    let raf = 0;

    const renderFrost = () => {
      raf = 0;
      const dCtx = display.getContext('2d');
      const x0 = s0.getContext('2d');
      if (!dCtx || !x0) return;

      const styles = getComputedStyle(document.documentElement);
      const isLight = document.documentElement.style.colorScheme === 'light';
      const blurEnabled = document.documentElement.dataset.blur !== '0';

      const bgRgb = parseColorRgb(styles.getPropertyValue('--devx-bg'), isLight ? [255, 255, 255] : [22, 22, 22]);
      const cardRgb = parseColorRgb(styles.getPropertyValue('--devx-card'), isLight ? [235, 235, 235] : [42, 42, 42]);
      const drawerRgb = parseColorRgb(styles.getPropertyValue('--devx-drawer'), isLight ? [241, 241, 241] : [26, 26, 26]);
      const textRgb = parseColorRgb(styles.getPropertyValue('--devx-text'), isLight ? [20, 20, 20] : [240, 240, 240]);

      const baseRgb = mixRgb(cardRgb, drawerRgb, 0.55);
      const w = display.width;
      const h = display.height;

      if (!blurEnabled) {
        dCtx.fillStyle = `rgb(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]})`;
        dCtx.fillRect(0, 0, w, h);
        return;
      }

      const sw = s0.width;
      const sh = s0.height;
      x0.clearRect(0, 0, sw, sh);
      x0.fillStyle = `rgb(${bgRgb[0]}, ${bgRgb[1]}, ${bgRgb[2]})`;
      x0.fillRect(0, 0, sw, sh);

      const feed = feedRef.current;
      const feedInner = feed?.firstElementChild as HTMLElement | null;
      const pillRect = pill.getBoundingClientRect();

      if (feed && feedInner && pillRect.width > 0 && pillRect.height > 0) {
        const sx = sw / pillRect.width;
        const sy = sh / pillRect.height;

        const textRange = document.createRange();
        const children = feedInner.children;
        for (let i = 0; i < children.length; i++) {
          const wrap = children[i] as HTMLElement;
          if (wrap.classList.contains('devx-pin-tail-spacer') || wrap.classList.contains('devx-feed-empty')) {
            continue;
          }
          const wr = wrap.getBoundingClientRect();
          if (wr.height < 2 || wr.bottom < pillRect.top - 16 || wr.top > pillRect.bottom + 16) continue;

          if (wrap.classList.contains('devx-msg-user-wrap')) {
            const bubble = wrap.querySelector('.devx-msg-user') as HTMLElement | null;
            const br = (bubble ?? wrap).getBoundingClientRect();
            if (br.height >= 2 && br.bottom >= pillRect.top - 8 && br.top <= pillRect.bottom + 8) {
              x0.fillStyle = `rgb(${cardRgb[0]}, ${cardRgb[1]}, ${cardRgb[2]})`;
              fillRounded(
                x0,
                (br.left - pillRect.left) * sx,
                (br.top - pillRect.top) * sy,
                Math.max(4, br.width * sx),
                Math.max(3, br.height * sy),
                20 * sy,
              );
              x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${isLight ? 0.06 : 0.09})`;
              const padX = Math.min(18, br.width * 0.15);
              const padY = Math.min(10, br.height * 0.2);
              fillRounded(
                x0,
                (br.left + padX - pillRect.left) * sx,
                (br.top + padY - pillRect.top) * sy,
                Math.max(3, (br.width - padX * 2) * sx),
                Math.max(2, (br.height - padY * 2) * sy),
                6 * sy,
              );
            }
          } else {
            const blocks = wrap.querySelectorAll('p, li, h1, h2, h3, h4, blockquote, .devx-code-wrap, pre, table, .katex-display');
            for (let b = 0; b < blocks.length; b++) {
              const blk = blocks[b] as HTMLElement;
              if (blk.tagName === 'PRE' && blk.closest('.devx-code-wrap')) continue;
              const br = blk.getBoundingClientRect();
              if (br.height < 2 || br.bottom < pillRect.top - 8 || br.top > pillRect.bottom + 8) continue;
              const isCard = blk.tagName === 'PRE' || blk.tagName === 'TABLE' || blk.classList.contains('devx-code-wrap');
              if (isCard) {
                x0.fillStyle = `rgb(${cardRgb[0]}, ${cardRgb[1]}, ${cardRgb[2]})`;
                fillRounded(
                  x0,
                  (br.left - pillRect.left) * sx,
                  (br.top - pillRect.top) * sy,
                  Math.max(6, br.width * sx),
                  Math.max(4, br.height * sy),
                  10 * sy,
                );
                x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${isLight ? 0.06 : 0.08})`;
                fillRounded(
                  x0,
                  (br.left + 12 - pillRect.left) * sx,
                  (br.top + 10 - pillRect.top) * sy,
                  Math.max(4, (br.width - 24) * sx),
                  Math.max(2, (br.height - 20) * sy),
                  4 * sy,
                );
              } else if (blk.classList.contains('katex-display')) {
                x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${isLight ? 0.08 : 0.11})`;
                fillRounded(
                  x0,
                  (br.left - pillRect.left) * sx,
                  (br.top + 2 - pillRect.top) * sy,
                  Math.max(6, br.width * sx),
                  Math.max(2, (br.height - 4) * sy),
                  4 * sy,
                );
              } else {
                x0.fillStyle = `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${isLight ? 0.075 : 0.11})`;
                textRange.selectNodeContents(blk);
                const rects = textRange.getClientRects();
                if (rects.length > 0) {
                  for (let r = 0; r < rects.length; r++) {
                    const lr = rects[r];
                    if (lr.width < 2 || lr.height < 2 || lr.bottom < pillRect.top - 8 || lr.top > pillRect.bottom + 8) {
                      continue;
                    }
                    fillRounded(
                      x0,
                      (lr.left - pillRect.left) * sx,
                      (lr.top + 1 - pillRect.top) * sy,
                      Math.max(3, lr.width * sx),
                      Math.max(2, Math.max(4, lr.height - 2) * sy),
                      3 * sy,
                    );
                  }
                }
              }
            }
          }
        }
        textRange.detach();
      }

      // Smooth 3-level Gaussian-like pyramid (down then step-by-step up) — zero facet artifacts
      stepBlit(s0, s1);
      stepBlit(s1, s2);
      stepBlit(s2, s3);
      stepBlit(s3, s2);
      stepBlit(s2, s1);
      stepBlit(s1, s0);

      dCtx.clearRect(0, 0, w, h);
      dCtx.imageSmoothingEnabled = true;
      dCtx.imageSmoothingQuality = 'high';
      dCtx.drawImage(s0, 0, 0, w, h);

      // Uniform Android-like frosted glaze tint on top (zero vertical gradient, zero harsh spots)
      dCtx.fillStyle = `rgba(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]}, ${isLight ? 0.72 : 0.64})`;
      dCtx.fillRect(0, 0, w, h);
    };

    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(renderFrost);
    };

    renderFrost();

    const feedEl = feedRef.current;
    feedEl?.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });

    const ro = new ResizeObserver(schedule);
    ro.observe(pill);
    if (feedEl) ro.observe(feedEl);

    const mo = new MutationObserver(schedule);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-blur'] });

    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      feedEl?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      ro.disconnect();
      mo.disconnect();
    };
  }, [feedRef, pillRef, contentKey]);

  return (
    <canvas
      ref={canvasRef}
      width={320}
      height={44}
      className="devx-frost-canvas"
      aria-hidden="true"
    />
  );
});
