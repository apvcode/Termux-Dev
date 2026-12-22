import { memo, useEffect, useMemo, useState } from 'react';
import { useWorkspaceThemeStore } from '../stores/workspaceThemeStore';
import type { WallpaperLayerConfig } from '../styles/themes';

interface WorkspaceBackdropProps {
  /** True when the chat or agent session has no messages yet (shows `home` wallpaper layer). */
  isHome: boolean;
}

const blobUrlCache = new Map<string, string>();
const blobRefCounts = new Map<string, number>();
const pendingRevoke = new Set<string>();
const MAX_CACHE = 10;
const MAX_BAKE_W = 2560;
const MAX_BAKE_H = 1440;

function retainBlobUrl(url: string | undefined): void {
  if (!url || !url.startsWith('blob:')) return;
  blobRefCounts.set(url, (blobRefCounts.get(url) ?? 0) + 1);
  pendingRevoke.delete(url);
}

function releaseBlobUrl(url: string | undefined): void {
  if (!url || !url.startsWith('blob:')) return;
  const next = (blobRefCounts.get(url) ?? 1) - 1;
  if (next <= 0) {
    blobRefCounts.delete(url);
    if (pendingRevoke.delete(url)) {
      try { URL.revokeObjectURL(url); } catch {}
    }
  } else {
    blobRefCounts.set(url, next);
  }
}

function cacheSet(key: string, url: string): void {
  const existing = blobUrlCache.get(key);
  if (existing && existing !== url) {
    blobUrlCache.delete(key);
    if (existing.startsWith('blob:')) {
      if ((blobRefCounts.get(existing) ?? 0) <= 0) {
        try { URL.revokeObjectURL(existing); } catch {}
      } else {
        pendingRevoke.add(existing);
      }
    }
  }
  if (blobUrlCache.size >= MAX_CACHE && !blobUrlCache.has(key)) {
    const oldest = blobUrlCache.keys().next().value;
    if (oldest) {
      const oldUrl = blobUrlCache.get(oldest);
      blobUrlCache.delete(oldest);
      if (oldUrl && oldUrl.startsWith('blob:')) {
        if ((blobRefCounts.get(oldUrl) ?? 0) <= 0) {
          try { URL.revokeObjectURL(oldUrl); } catch {}
        } else {
          pendingRevoke.add(oldUrl);
        }
      }
    }
  }
  blobUrlCache.set(key, url);
}

function hashString(s: string): string {
  let h = 0x811c9dc5;
  const step = s.length > 65536 ? Math.floor(s.length / 16384) : 1;
  for (let i = 0; i < s.length; i += step) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Serves wallpapers at full crisp resolution via cached `blob:` URLs:
 * - Raster (PNG/JPG/WebP) with blur === 0: zero re-encoding, 100% original quality.
 * - SVG or blur > 0: baked ONCE at up to 1920x1080 into a JPEG blob (never falls
 *   back to WebKitGTK's 3.5MB uncompressed base64 PNG from toDataURL('image/webp')).
 */
const SVG_ANIM_RE = /<animate(?:Transform|Motion)?\b|<set\b|@keyframes\b|animation(?:-name)?\s*:/i;

function decodeSvgDataUrl(src: string): string | null {
  try {
    const comma = src.indexOf(',');
    if (comma === -1) return null;
    const header = src.slice(0, comma);
    const body = src.slice(comma + 1);
    return header.includes(';base64') ? atob(body) : decodeURIComponent(body);
  } catch {
    return null;
  }
}

function isAnimatedSvgText(svgText: string | null): boolean {
  return Boolean(svgText && SVG_ANIM_RE.test(svgText));
}

function getResponsiveSvgTarget(
  svgText: string | null,
  fit: WallpaperLayerConfig['fit'],
): { w: number; h: number; patchedDataUrl: string } | null {
  if (!svgText || fit === 'tile') return null;
  const openMatch = svgText.match(/<svg\b[^>]*>/i);
  if (!openMatch) return null;
  const openTag = openMatch[0];
  const wAttr = openTag.match(/\bwidth\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
  const hAttr = openTag.match(/\bheight\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
  const isPercentOrMissing = (val: string | undefined) => !val || val.endsWith('%');
  // Responsive SVGs (e.g. width="100%" height="100%" without viewBox) default to
  // 300x150 in WebKitGTK <img> elements. Inject explicit viewport dimensions
  // before baking so vectors rasterize at full crisp resolution.
  if (!isPercentOrMissing(wAttr) && !isPercentOrMissing(hAttr)) return null;
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const vw = Math.max(window.innerWidth || 1280, 1280);
  const vh = Math.max(window.innerHeight || 720, 720);
  const scale = Math.min(1, MAX_BAKE_W / Math.max(1, vw * dpr), MAX_BAKE_H / Math.max(1, vh * dpr));
  const w = Math.max(64, Math.round(vw * dpr * scale));
  const h = Math.max(64, Math.round(vh * dpr * scale));
  let patchedTag = openTag
    .replace(/\s+width\s*=\s*["'][^"']*["']/i, '')
    .replace(/\s+height\s*=\s*["'][^"']*["']/i, '');
  patchedTag = patchedTag.replace(/^<svg\b/i, `<svg width="${w}" height="${h}"`);
  const idx = openMatch.index ?? 0;
  const patchedSvg = svgText.slice(0, idx) + patchedTag + svgText.slice(idx + openTag.length);
  return {
    w,
    h,
    patchedDataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(patchedSvg)}`,
  };
}

function useWallpaperObjectUrl(
  src: string | undefined,
  blurPx: number,
  preserveAlpha = false,
  fit: WallpaperLayerConfig['fit'] = 'cover',
): { url: string | undefined; cssBlur: boolean } {
  const isSvg = Boolean(src && src.startsWith('data:image/svg+xml'));
  const isAlphaRaster = Boolean(
    src && (src.startsWith('data:image/png') || src.startsWith('data:image/webp')),
  );
  const svgText = useMemo(
    () => (isSvg && src ? decodeSvgDataUrl(src) : null),
    [isSvg, src],
  );
  const isAnimatedSvg = useMemo(
    () => isAnimatedSvgText(svgText),
    [svgText],
  );
  // Keep animated SVGs as native blob URLs so @keyframes/SMIL stay alive.
  // Static SVGs (especially full-viewport <mask>/<pattern> SVGs) are baked ONCE to a crisp PNG bitmap
  // so WebKitGTK never re-rasterizes vector masks/patterns in software on every scroll/repaint frame.
  const needsBake = Boolean(src && ((isSvg && !isAnimatedSvg) || (blurPx > 0 && !isAnimatedSvg)));
  const keepAlpha = isSvg || preserveAlpha || isAlphaRaster;
  const isDataUrl = Boolean(src && src.startsWith('data:'));
  const responsiveTarget = useMemo(
    () => (needsBake && isSvg ? getResponsiveSvgTarget(svgText, fit) : null),
    [needsBake, isSvg, svgText, fit],
  );
  const cacheKey = useMemo(
    () =>
      src
        ? `${src.length}:${hashString(src)}:${src.slice(-32)}:${
            needsBake
              ? `bake:${Math.round(blurPx)}:${keepAlpha ? 'png' : 'jpg'}${
                  isSvg ? `:${fit === 'tile' ? 'tile' : responsiveTarget ? `${responsiveTarget.w}x${responsiveTarget.h}` : 'fit'}` : ''
                }`
              : 'raw'
          }`
        : '',
    [src, needsBake, blurPx, keepAlpha, isSvg, fit, responsiveTarget],
  );

  const [resolved, setResolved] = useState<string | undefined>(() => {
    if (!src) return undefined;
    if (!isDataUrl) return src;
    return blobUrlCache.get(cacheKey);
  });

  useEffect(() => {
    retainBlobUrl(resolved);
    return () => {
      releaseBlobUrl(resolved);
    };
  }, [resolved]);

  useEffect(() => {
    if (!src) {
      setResolved(undefined);
      return;
    }
    if (!isDataUrl) {
      setResolved(src);
      return;
    }
    const cached = blobUrlCache.get(cacheKey);
    if (cached) {
      setResolved(cached);
      return;
    }

    if (!needsBake) {
      let cancelled = false;
      fetch(src)
        .then((r) => r.blob())
        .then((blob) => {
          if (cancelled) return;
          const blobUrl = URL.createObjectURL(blob);
          retainBlobUrl(blobUrl);
          cacheSet(cacheKey, blobUrl);
          setResolved(blobUrl);
          releaseBlobUrl(blobUrl);
        })
        .catch(() => {
          if (!cancelled) setResolved(src);
        });
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (cancelled) return;
      try {
        let w: number;
        let h: number;
        if (responsiveTarget) {
          w = responsiveTarget.w;
          h = responsiveTarget.h;
        } else {
          const nw = img.naturalWidth || MAX_BAKE_W;
          const nh = img.naturalHeight || MAX_BAKE_H;
          const scale = Math.min(1, MAX_BAKE_W / Math.max(1, nw), MAX_BAKE_H / Math.max(1, nh));
          w = Math.max(64, Math.round(nw * scale));
          h = Math.max(64, Math.round(nh * scale));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setResolved(src);
          return;
        }
        if (blurPx > 0) {
          const pad = Math.ceil(blurPx * 2);
          ctx.filter = `blur(${Math.min(28, blurPx)}px)`;
          ctx.drawImage(img, -pad, -pad, w + pad * 2, h + pad * 2);
          ctx.filter = 'none';
        } else {
          ctx.drawImage(img, 0, 0, w, h);
        }
        canvas.toBlob(
          (blob) => {
            if (cancelled) return;
            if (!blob) {
              setResolved(src);
              return;
            }
            const blobUrl = URL.createObjectURL(blob);
            retainBlobUrl(blobUrl);
            cacheSet(cacheKey, blobUrl);
            setResolved(blobUrl);
            releaseBlobUrl(blobUrl);
          },
          keepAlpha ? 'image/png' : 'image/jpeg',
          keepAlpha ? undefined : 0.94,
        );
      } catch {
        setResolved(src);
      }
    };
    img.onerror = () => {
      if (!cancelled) setResolved(src);
    };
    img.src = responsiveTarget ? responsiveTarget.patchedDataUrl : src;

    return () => {
      cancelled = true;
    };
  }, [src, isDataUrl, isSvg, needsBake, keepAlpha, cacheKey, blurPx, fit, responsiveTarget]);

  return { url: resolved, cssBlur: blurPx > 0 && isAnimatedSvg };
}

const BakedLayer = memo(function BakedLayer({
  layerKey,
  layer,
  rawDataUrl,
}: {
  layerKey: 'home' | 'chat' | 'chatColumn';
  layer: WallpaperLayerConfig;
  rawDataUrl?: string;
}) {
  const opacity = typeof layer.opacity === 'number' ? layer.opacity : layerKey === 'chat' ? 0.65 : 1;
  const blur = typeof layer.blur === 'number' ? layer.blur : 0;
  const dim = typeof layer.dim === 'number' ? layer.dim : 0;
  const fit = layer.fit ?? 'cover';
  const pixelated = layer.rendering === 'pixelated';

  const { url: displayUrl, cssBlur } = useWallpaperObjectUrl(rawDataUrl, blur, layerKey === 'chatColumn', fit);
  const hasGradient = Boolean(layer.gradient);

  if (!displayUrl && !hasGradient) return null;

  const imgStyle: React.CSSProperties = {
    opacity,
    imageRendering: pixelated ? 'pixelated' : undefined,
    objectFit: fit === 'tile' ? undefined : fit,
    filter: cssBlur ? `blur(${Math.min(28, blur)}px)` : undefined,
  };

  return (
    <div
      className={`devx-backdrop-layer devx-backdrop-${layerKey} devx-backdrop-enter`}
      aria-hidden="true"
    >
      {displayUrl ? (
        fit === 'tile' ? (
          <div
            className="devx-backdrop-tile"
            style={{
              backgroundImage: `url("${displayUrl}")`,
              opacity,
              imageRendering: pixelated ? 'pixelated' : undefined,
              filter: cssBlur ? `blur(${Math.min(28, blur)}px)` : undefined,
            }}
          />
        ) : (
          <img
            src={displayUrl}
            alt=""
            className="devx-backdrop-img"
            style={imgStyle}
            decoding="sync"
            loading="eager"
            draggable={false}
          />
        )
      ) : (
        <div
          className="devx-backdrop-grad"
          style={{
            background: layer.gradient,
            opacity,
          }}
        />
      )}
      {dim > 0 && <div className="devx-backdrop-dim" style={{ opacity: dim }} />}
    </div>
  );
});

const BUBBLE_SPECS = [
  { left: '10%', size: 62, dur: 20, delay: 0 },
  { left: '28%', size: 36, dur: 15, delay: -5 },
  { left: '52%', size: 84, dur: 24, delay: -9 },
  { left: '72%', size: 54, dur: 19, delay: -3 },
  { left: '89%', size: 38, dur: 17, delay: -11 },
];

const SNOW_SPECS = [
  { left: '6%', size: 4, dur: 11, delay: -2, drift: 18 },
  { left: '14%', size: 3, dur: 15, delay: -7, drift: -14 },
  { left: '22%', size: 5, dur: 10, delay: -4, drift: 22 },
  { left: '31%', size: 3, dur: 14, delay: -11, drift: -18 },
  { left: '39%', size: 4.5, dur: 12, delay: -8, drift: -20 },
  { left: '47%', size: 3.5, dur: 13, delay: -12, drift: -15 },
  { left: '55%', size: 5, dur: 9.5, delay: -3, drift: 20 },
  { left: '64%', size: 3, dur: 15.5, delay: -13, drift: 14 },
  { left: '72%', size: 4.5, dur: 10.5, delay: -2.5, drift: -22 },
  { left: '80%', size: 3, dur: 16.5, delay: -10, drift: 18 },
  { left: '88%', size: 4, dur: 12, delay: -1.5, drift: -18 },
  { left: '95%', size: 2.5, dur: 15, delay: -6.5, drift: 10 },
];

const PIXEL_MOTE_SPECS = [
  { left: '7%', top: '18%', size: 8, dur: 4.2, delay: -1 },
  { left: '14%', top: '62%', size: 6, dur: 5.4, delay: -2.4 },
  { left: '22%', top: '34%', size: 10, dur: 6.1, delay: -0.5 },
  { left: '78%', top: '24%', size: 8, dur: 4.8, delay: -3.1 },
  { left: '86%', top: '54%', size: 10, dur: 5.6, delay: -1.7 },
  { left: '91%', top: '76%', size: 6, dur: 4.0, delay: -2.9 },
  { left: '11%', top: '82%', size: 8, dur: 5.0, delay: -0.8 },
  { left: '83%', top: '12%', size: 6, dur: 6.3, delay: -3.8 },
];

const RAIN_SPECS = [
  { left: '6%', dur: 0.9, delay: -0.2 },
  { left: '14%', dur: 1.1, delay: -0.7 },
  { left: '23%', dur: 0.85, delay: -0.4 },
  { left: '31%', dur: 1.05, delay: -0.1 },
  { left: '41%', dur: 0.95, delay: -0.6 },
  { left: '50%', dur: 1.15, delay: -0.3 },
  { left: '59%', dur: 0.88, delay: -0.8 },
  { left: '68%', dur: 1.08, delay: -0.5 },
  { left: '77%', dur: 0.92, delay: -0.15 },
  { left: '85%', dur: 1.12, delay: -0.65 },
  { left: '93%', dur: 0.96, delay: -0.35 },
];

const SAKURA_SPECS = [
  { left: '8%', size: 10, dur: 13, delay: -2 },
  { left: '20%', size: 8, dur: 16, delay: -7 },
  { left: '34%', size: 11, dur: 12, delay: -4 },
  { left: '49%', size: 9, dur: 15, delay: -9 },
  { left: '63%', size: 10, dur: 14, delay: -3 },
  { left: '76%', size: 8, dur: 17, delay: -11 },
  { left: '88%', size: 11, dur: 13.5, delay: -6 },
  { left: '94%', size: 9, dur: 15.5, delay: -1 },
];

const FIREFLY_SPECS = [
  { left: '12%', top: '28%', dur: 6.5, delay: -1 },
  { left: '26%', top: '68%', dur: 7.8, delay: -3.2 },
  { left: '42%', top: '22%', dur: 8.4, delay: -5.1 },
  { left: '58%', top: '74%', dur: 7.2, delay: -2.4 },
  { left: '71%', top: '38%', dur: 6.8, delay: -4.6 },
  { left: '84%', top: '60%', dur: 8.1, delay: -0.8 },
  { left: '90%', top: '20%', dur: 7.4, delay: -6.0 },
  { left: '18%', top: '52%', dur: 9.0, delay: -2.9 },
];

export const WorkspaceBackdrop = memo(function WorkspaceBackdrop({ isHome }: WorkspaceBackdropProps) {
  const config = useWorkspaceThemeStore((s) => s.config);
  const resolvedAssets = useWorkspaceThemeStore((s) => s.resolvedAssets);

  const fx = config.effects?.ambientFx ?? 'none';
  const fxOpacity = typeof config.effects?.ambientOpacity === 'number' ? config.effects.ambientOpacity : 0.55;
  const fxColor = config.effects?.ambientColor;
  const fxStyle: React.CSSProperties = fxColor
    ? ({ opacity: fxOpacity, '--devx-ambient-color': fxColor } as React.CSSProperties)
    : { opacity: fxOpacity };

  const homeLayer = isHome ? config.wallpapers?.home : null;
  const hasHomeLayer = Boolean(
    homeLayer && ((homeLayer.asset && resolvedAssets[homeLayer.asset]) || homeLayer.gradient),
  );
  const chatLayer = isHome && hasHomeLayer ? null : config.wallpapers?.chat;
  const columnLayer = !isHome ? config.wallpapers?.chatColumn : null;

  const hasResolvedChatWp = useMemo(() => {
    const check = (l: WallpaperLayerConfig | null | undefined) =>
      Boolean(l && ((l.asset && resolvedAssets[l.asset]) || l.gradient));
    return check(config.wallpapers?.chat) || check(config.wallpapers?.chatColumn);
  }, [config.wallpapers?.chat, config.wallpapers?.chatColumn, resolvedAssets]);

  useEffect(() => {
    if (hasResolvedChatWp) {
      document.documentElement.setAttribute('data-has-chat-wallpaper', '1');
    } else {
      document.documentElement.removeAttribute('data-has-chat-wallpaper');
    }
  }, [hasResolvedChatWp]);

  const hasAny = useMemo(() => {
    const check = (l: WallpaperLayerConfig | null | undefined) =>
      Boolean(l && ((l.asset && resolvedAssets[l.asset]) || l.gradient));
    return check(homeLayer) || check(chatLayer) || check(columnLayer) || fx !== 'none';
  }, [homeLayer, chatLayer, columnLayer, fx, resolvedAssets]);

  if (!hasAny) return null;

  return (
    <div className="devx-workspace-backdrop" aria-hidden="true">
      {chatLayer && (
        <BakedLayer
          key={`chat:${chatLayer.asset || chatLayer.gradient || ''}`}
          layerKey="chat"
          layer={chatLayer}
          rawDataUrl={chatLayer.asset ? resolvedAssets[chatLayer.asset] : undefined}
        />
      )}
      {columnLayer && (
        <BakedLayer
          key={`col:${columnLayer.asset || columnLayer.gradient || ''}`}
          layerKey="chatColumn"
          layer={columnLayer}
          rawDataUrl={columnLayer.asset ? resolvedAssets[columnLayer.asset] : undefined}
        />
      )}
      {homeLayer && (
        <BakedLayer
          key={`home:${homeLayer.asset || homeLayer.gradient || ''}`}
          layerKey="home"
          layer={homeLayer}
          rawDataUrl={homeLayer.asset ? resolvedAssets[homeLayer.asset] : undefined}
        />
      )}

      {fx === 'bubbles' && (
        <div className="devx-ambient-fx devx-ambient-bubbles" style={fxStyle}>
          {BUBBLE_SPECS.map((b, i) => (
            <span
              key={i}
              className="devx-ambient-bubble"
              style={{
                left: b.left,
                width: b.size,
                height: b.size,
                animationDuration: `${b.dur}s`,
                animationDelay: `${b.delay}s`,
              }}
            />
          ))}
        </div>
      )}
      {(fx === 'snow' || fx === 'pixel-snow') && (
        <div
          className={`devx-ambient-fx ${fx === 'pixel-snow' ? 'devx-ambient-pixel-snow' : 'devx-ambient-snow'}`}
          style={fxStyle}
        >
          {SNOW_SPECS.map((f, i) => (
            <span
              key={i}
              className={fx === 'pixel-snow' ? 'devx-ambient-px-flake' : 'devx-ambient-flake'}
              style={
                {
                  left: f.left,
                  width: fx === 'pixel-snow' ? Math.max(3, Math.round(f.size * 1.4)) : f.size,
                  height: fx === 'pixel-snow' ? Math.max(3, Math.round(f.size * 1.4)) : f.size,
                  animationDuration: `${f.dur}s`,
                  animationDelay: `${f.delay}s`,
                  '--devx-snow-drift': `${f.drift}px`,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}
      {fx === 'pixels' && (
        <div className="devx-ambient-fx devx-ambient-pixels" style={fxStyle}>
          <div className="devx-ambient-pixel-grid" />
          {PIXEL_MOTE_SPECS.map((p, i) => (
            <span
              key={i}
              className="devx-ambient-pixel-mote"
              style={{
                left: p.left,
                top: p.top,
                width: p.size,
                height: p.size,
                animationDuration: `${p.dur}s`,
                animationDelay: `${p.delay}s`,
              }}
            />
          ))}
        </div>
      )}
      {fx === 'rain' && (
        <div className="devx-ambient-fx devx-ambient-rain" style={fxStyle}>
          {RAIN_SPECS.map((r, i) => (
            <span
              key={i}
              className="devx-ambient-rain-drop"
              style={{
                left: r.left,
                animationDuration: `${r.dur}s`,
                animationDelay: `${r.delay}s`,
              }}
            />
          ))}
        </div>
      )}
      {fx === 'sakura' && (
        <div className="devx-ambient-fx devx-ambient-sakura" style={fxStyle}>
          {SAKURA_SPECS.map((p, i) => (
            <span
              key={i}
              className="devx-ambient-petal"
              style={{
                left: p.left,
                width: p.size,
                height: Math.round(p.size * 0.65),
                animationDuration: `${p.dur}s`,
                animationDelay: `${p.delay}s`,
              }}
            />
          ))}
        </div>
      )}
      {fx === 'fireflies' && (
        <div className="devx-ambient-fx devx-ambient-fireflies" style={fxStyle}>
          {FIREFLY_SPECS.map((f, i) => (
            <span
              key={i}
              className="devx-ambient-firefly"
              style={{
                left: f.left,
                top: f.top,
                animationDuration: `${f.dur}s`,
                animationDelay: `${f.delay}s`,
              }}
            />
          ))}
        </div>
      )}
      {fx === 'grid' && (
        <div className="devx-ambient-fx devx-ambient-grid" style={fxStyle} />
      )}
      {fx === 'stars' && (
        <div className="devx-ambient-fx devx-ambient-stars" style={fxStyle} />
      )}
      {fx === 'grain' && (
        <div className="devx-ambient-fx devx-ambient-grain" style={{ ...fxStyle, opacity: fxOpacity * 0.45 }} />
      )}
    </div>
  );
});
