import { memo, useEffect, useMemo, useState } from 'react';
import { useWorkspaceThemeStore } from '../stores/workspaceThemeStore';
import type { WallpaperLayerConfig } from '../styles/themes';

interface WorkspaceBackdropProps {
  /** True when the chat or agent session has no messages yet (shows `home` wallpaper layer). */
  isHome: boolean;
}

const blobUrlCache = new Map<string, string>();
const MAX_CACHE = 10;
const MAX_BAKE_W = 1920;
const MAX_BAKE_H = 1080;

function cacheSet(key: string, url: string): void {
  if (blobUrlCache.size >= MAX_CACHE) {
    const oldest = blobUrlCache.keys().next().value;
    if (oldest) {
      const oldUrl = blobUrlCache.get(oldest);
      if (oldUrl && oldUrl.startsWith('blob:')) {
        try { URL.revokeObjectURL(oldUrl); } catch {}
      }
      blobUrlCache.delete(oldest);
    }
  }
  blobUrlCache.set(key, url);
}

/**
 * Serves wallpapers at full crisp resolution via cached `blob:` URLs:
 * - Raster (PNG/JPG/WebP) with blur === 0: zero re-encoding, 100% original quality.
 * - SVG or blur > 0: baked ONCE at up to 1920x1080 into a JPEG blob (never falls
 *   back to WebKitGTK's 3.5MB uncompressed base64 PNG from toDataURL('image/webp')).
 */
const SVG_ANIM_RE = /<animate(?:Transform|Motion)?\b|<set\b|@keyframes\b|animation(?:-name)?\s*:/i;

function isAnimatedSvgDataUrl(src: string): boolean {
  try {
    const comma = src.indexOf(',');
    if (comma === -1) return false;
    const header = src.slice(0, comma);
    const body = src.slice(comma + 1);
    const decoded = header.includes(';base64')
      ? atob(body)
      : decodeURIComponent(body);
    return SVG_ANIM_RE.test(decoded);
  } catch {
    return false;
  }
}

function useWallpaperObjectUrl(src: string | undefined, blurPx: number): string | undefined {
  const isSvg = Boolean(src && src.startsWith('data:image/svg+xml'));
  const isAnimatedSvg = useMemo(
    () => (isSvg && blurPx === 0 && src ? isAnimatedSvgDataUrl(src) : false),
    [isSvg, blurPx, src],
  );
  const needsBake = Boolean(src && ((isSvg && !isAnimatedSvg) || blurPx > 0));
  const isDataUrl = Boolean(src && src.startsWith('data:'));
  const cacheKey = src ? `${src.length}:${src.slice(-48)}:${needsBake ? Math.round(blurPx) : 'raw'}` : '';

  const [resolved, setResolved] = useState<string | undefined>(() => {
    if (!src) return undefined;
    if (!isDataUrl) return src;
    return blobUrlCache.get(cacheKey);
  });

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
          cacheSet(cacheKey, blobUrl);
          setResolved(blobUrl);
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
        const nw = img.naturalWidth || MAX_BAKE_W;
        const nh = img.naturalHeight || MAX_BAKE_H;
        const scale = Math.min(1, MAX_BAKE_W / Math.max(1, nw), MAX_BAKE_H / Math.max(1, nh));
        const w = Math.max(64, Math.round(nw * scale));
        const h = Math.max(64, Math.round(nh * scale));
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
            cacheSet(cacheKey, blobUrl);
            setResolved(blobUrl);
          },
          'image/jpeg',
          0.94,
        );
      } catch {
        setResolved(src);
      }
    };
    img.onerror = () => {
      if (!cancelled) setResolved(src);
    };
    img.src = src;

    return () => {
      cancelled = true;
    };
  }, [src, isDataUrl, needsBake, cacheKey, blurPx]);

  return resolved;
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

  const displayUrl = useWallpaperObjectUrl(rawDataUrl, blur);
  const hasGradient = Boolean(layer.gradient);

  if (!displayUrl && !hasGradient) return null;

  const imgStyle: React.CSSProperties = {
    opacity,
    imageRendering: pixelated ? 'pixelated' : undefined,
    objectFit: fit === 'tile' ? undefined : fit,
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
            }}
          />
        ) : (
          <img
            src={displayUrl}
            alt=""
            className="devx-backdrop-img"
            style={imgStyle}
            decoding="async"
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

export const WorkspaceBackdrop = memo(function WorkspaceBackdrop({ isHome }: WorkspaceBackdropProps) {
  const config = useWorkspaceThemeStore((s) => s.config);
  const resolvedAssets = useWorkspaceThemeStore((s) => s.resolvedAssets);

  const fx = config.effects?.ambientFx ?? 'none';
  const fxOpacity = typeof config.effects?.ambientOpacity === 'number' ? config.effects.ambientOpacity : 0.55;

  const homeLayer = isHome ? config.wallpapers?.home : null;
  const hasHomeLayer = Boolean(
    homeLayer && ((homeLayer.asset && resolvedAssets[homeLayer.asset]) || homeLayer.gradient),
  );
  const chatLayer = isHome && hasHomeLayer ? null : config.wallpapers?.chat;
  const columnLayer = !isHome ? config.wallpapers?.chatColumn : null;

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
        <div className="devx-ambient-fx devx-ambient-bubbles" style={{ opacity: fxOpacity }}>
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
      {fx === 'grid' && (
        <div className="devx-ambient-fx devx-ambient-grid" style={{ opacity: fxOpacity }} />
      )}
      {fx === 'stars' && (
        <div className="devx-ambient-fx devx-ambient-stars" style={{ opacity: fxOpacity }} />
      )}
      {fx === 'grain' && (
        <div className="devx-ambient-fx devx-ambient-grain" style={{ opacity: fxOpacity * 0.45 }} />
      )}
    </div>
  );
});
