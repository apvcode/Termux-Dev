import { memo, useId } from 'react';
import { useWorkspaceThemeStore } from '../stores/workspaceThemeStore';

const COMPOSER_FX_PARTICLES = [
  { left: '5%', size: 3.5, dur: 4.8, delay: -0.6, drift: 9, top: '32%' },
  { left: '13%', size: 2.8, dur: 6.1, delay: -3.2, drift: -7, top: '58%' },
  { left: '22%', size: 4.2, dur: 4.4, delay: -1.8, drift: 11, top: '20%' },
  { left: '31%', size: 3.0, dur: 5.7, delay: -4.1, drift: -10, top: '68%' },
  { left: '40%', size: 4.0, dur: 4.9, delay: -2.7, drift: -12, top: '24%' },
  { left: '48%', size: 3.2, dur: 5.4, delay: -0.4, drift: 10, top: '50%' },
  { left: '57%', size: 2.6, dur: 6.4, delay: -4.5, drift: -9, top: '28%' },
  { left: '66%', size: 3.8, dur: 4.7, delay: -2.1, drift: 12, top: '66%' },
  { left: '75%', size: 4.4, dur: 4.6, delay: -1.1, drift: 8, top: '22%' },
  { left: '83%', size: 3.0, dur: 5.8, delay: -3.9, drift: -11, top: '40%' },
  { left: '90%', size: 3.6, dur: 5.0, delay: -0.7, drift: 9, top: '34%' },
  { left: '96%', size: 2.6, dur: 6.0, delay: -3.3, drift: -8, top: '26%' },
];

/**
 * Renders decorative overlays directly on `.devx-pill-composer`:
 * - Built-in presets (`snow-cap`, `frost-glass`, `snow-and-frost`, `pixel-frame`, `neon-edge`, `sakura-petals`)
 * - Transparent localized falling/ambient particle FX (`snowfall`, `pixel-snowfall`, `sparkles`, `petals`, `embers`)
 * - Custom uploaded / AI-generated `composerCap` (top rim overlay) and `composerSurface` (inner texture) layers.
 * Strictly `pointer-events: none` and GPU-composited for stable 60fps.
 */
export const ComposerDecorLayer = memo(function ComposerDecorLayer() {
  const uid = useId().replace(/:/g, '');
  const frostRId = `devxFrostR-${uid}`;
  const frostLId = `devxFrostL-${uid}`;
  const frostRimId = `devxFrostRim-${uid}`;
  const snowFillId = `devxSnowFill-${uid}`;
  const snowLipId = `devxSnowLip-${uid}`;
  const decor = useWorkspaceThemeStore((s) => s.config.composerDecor);
  const capLayer = useWorkspaceThemeStore((s) => s.config.wallpapers?.composerCap);
  const surfaceLayer = useWorkspaceThemeStore((s) => s.config.wallpapers?.composerSurface);
  const resolvedAssets = useWorkspaceThemeStore((s) => s.resolvedAssets);

  const preset = decor?.preset ?? 'none';
  const fx = decor?.fx ?? 'none';
  const opacity = typeof decor?.opacity === 'number' ? decor.opacity : 0.92;
  const fxOpacity = typeof decor?.fxOpacity === 'number' ? decor.fxOpacity : 0.85;
  const tint = decor?.tint;

  const customCapUrl = capLayer?.asset ? resolvedAssets[capLayer.asset] : undefined;
  const customSurfaceUrl = surfaceLayer?.asset ? resolvedAssets[surfaceLayer.asset] : undefined;

  const showSnowCap = preset === 'snow-cap' || preset === 'snow-and-frost';
  const showFrostGlass = preset === 'frost-glass' || preset === 'snow-and-frost';
  const showPixelFrame = preset === 'pixel-frame';
  const showNeonEdge = preset === 'neon-edge';
  const showSakuraPetals = preset === 'sakura-petals';
  const showFx = fx !== 'none';

  if (
    !showSnowCap &&
    !showFrostGlass &&
    !showPixelFrame &&
    !showNeonEdge &&
    !showSakuraPetals &&
    !showFx &&
    !customCapUrl &&
    !capLayer?.gradient &&
    !customSurfaceUrl &&
    !surfaceLayer?.gradient
  ) {
    return null;
  }

  const varStyle: React.CSSProperties = tint
    ? ({ '--devx-decor-tint': tint, opacity } as React.CSSProperties)
    : ({ opacity } as React.CSSProperties);

  const fxStyle: React.CSSProperties = tint
    ? ({ '--devx-decor-tint': tint, opacity: fxOpacity } as React.CSSProperties)
    : ({ opacity: fxOpacity } as React.CSSProperties);

  return (
    <>
      {(showFrostGlass || customSurfaceUrl || surfaceLayer?.gradient) && (
        <div
          className="devx-composer-decor-surface"
          aria-hidden="true"
          style={varStyle}
        >
          {showFrostGlass && (
            <svg
              className="devx-composer-frost-svg"
              viewBox="0 0 800 120"
              preserveAspectRatio="none"
              fill="none"
            >
              <defs>
                <radialGradient id={frostRId} cx="96%" cy="88%" r="48%">
                  <stop offset="0%" stopColor={tint || '#e8f6ff'} stopOpacity="0.46" />
                  <stop offset="38%" stopColor={tint || '#cfeaff'} stopOpacity="0.20" />
                  <stop offset="72%" stopColor={tint || '#bae0ff'} stopOpacity="0.06" />
                  <stop offset="100%" stopColor={tint || '#bae0ff'} stopOpacity="0" />
                </radialGradient>
                <radialGradient id={frostLId} cx="4%" cy="92%" r="30%">
                  <stop offset="0%" stopColor={tint || '#e8f6ff'} stopOpacity="0.24" />
                  <stop offset="60%" stopColor={tint || '#cfeaff'} stopOpacity="0.06" />
                  <stop offset="100%" stopColor={tint || '#bae0ff'} stopOpacity="0" />
                </radialGradient>
                <linearGradient id={frostRimId} x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
                  <stop offset="50%" stopColor="#e8f6ff" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#ffffff" stopOpacity="0.28" />
                </linearGradient>
              </defs>
              <rect width="800" height="120" fill={`url(#${frostRId})`} />
              <rect width="800" height="120" fill={`url(#${frostLId})`} />
              <g stroke={tint || '#eef8ff'} strokeLinecap="round" opacity="0.34">
                <path d="M770 116 L750 86 L740 60" strokeWidth="1.2" />
                <path d="M750 86 L768 74 M750 86 L732 82 M744 70 L756 58" strokeWidth="0.9" />
                <path d="M792 104 L768 96 L748 106" strokeWidth="1" />
                <path d="M768 96 L778 82 M768 96 L758 84" strokeWidth="0.8" />
                <path d="M726 118 L718 102 L706 94" strokeWidth="0.9" />
              </g>
              <g fill="#ffffff" opacity="0.45">
                <circle cx="758" cy="72" r="1.4" />
                <circle cx="776" cy="60" r="1.1" />
                <circle cx="736" cy="96" r="1.2" />
                <circle cx="786" cy="84" r="1.5" />
                <circle cx="712" cy="108" r="1.0" />
                <circle cx="690" cy="112" r="0.9" />
                <circle cx="32" cy="104" r="1.0" />
                <circle cx="58" cy="110" r="0.8" />
              </g>
              <rect x="0" y="0" width="800" height="1.5" fill={`url(#${frostRimId})`} />
            </svg>
          )}
          {customSurfaceUrl && (
            <img
              src={customSurfaceUrl}
              alt=""
              className="devx-composer-decor-img"
              decoding="async"
              style={{
                opacity: typeof surfaceLayer?.opacity === 'number' ? surfaceLayer.opacity : 0.45,
                objectFit: surfaceLayer?.fit === 'contain' ? 'contain' : 'cover',
                imageRendering: surfaceLayer?.rendering === 'pixelated' ? 'pixelated' : undefined,
              }}
              draggable={false}
            />
          )}
          {!customSurfaceUrl && surfaceLayer?.gradient && (
            <div
              className="devx-composer-decor-grad"
              style={{
                background: surfaceLayer.gradient,
                opacity: typeof surfaceLayer?.opacity === 'number' ? surfaceLayer.opacity : 0.45,
              }}
            />
          )}
        </div>
      )}

      {showFx && (
        <div
          className={`devx-composer-decor-fx devx-cfx-${fx}`}
          aria-hidden="true"
          style={fxStyle}
        >
          {COMPOSER_FX_PARTICLES.map((p, i) => {
            const w = fx === 'pixel-snowfall' ? Math.max(3, Math.round(p.size * 1.25)) : fx === 'petals' ? p.size * 1.9 : p.size;
            const h = fx === 'pixel-snowfall' ? Math.max(3, Math.round(p.size * 1.25)) : fx === 'petals' ? p.size * 1.05 : p.size;
            return (
              <span
                key={i}
                className="devx-cfx-particle"
                style={
                  {
                    left: p.left,
                    top: fx === 'sparkles' ? p.top : undefined,
                    width: w,
                    height: h,
                    animationDuration: `${p.dur}s`,
                    animationDelay: `${p.delay}s`,
                    '--devx-cfx-drift': `${p.drift}px`,
                  } as React.CSSProperties
                }
              />
            );
          })}
        </div>
      )}

      {showSnowCap && (
        <div
          className="devx-composer-decor-cap devx-composer-snow-cap"
          aria-hidden="true"
          style={varStyle}
        >
          <svg
            viewBox="0 0 800 22"
            preserveAspectRatio="none"
            className="devx-composer-snow-svg"
            fill="none"
          >
            <defs>
              <linearGradient id={snowFillId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={tint || '#ffffff'} stopOpacity="0.98" />
                <stop offset="55%" stopColor={tint || '#eef6ff'} stopOpacity="0.94" />
                <stop offset="100%" stopColor={tint || '#c8dff5'} stopOpacity="0.88" />
              </linearGradient>
              <linearGradient id={snowLipId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#9ec5ea" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#6b9ed1" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M0 12 Q45 10 95 12 T195 11 T295 13 T395 11 T495 13 T595 11 T695 12 T800 11 L800 18 L0 18 Z"
              fill={`url(#${snowLipId})`}
            />
            <path
              d="M0 11.5 C24 11.5 38 6 66 7 C92 8 108 10.5 138 9.5 C172 8.5 188 3.2 224 4.2 C258 5.2 274 9.5 308 9.5 C340 9.5 364 4.5 402 5.2 C436 6 456 9.5 492 8.5 C524 7.5 548 2.8 586 3.8 C620 4.8 644 9.5 676 9.5 C708 9.5 726 5.5 758 7 C778 8 790 10.5 800 11.5 L800 12.8 C782 12.4 764 13.8 742 13 C714 12.2 696 14.4 666 13.4 C636 12.6 612 14.2 578 13.2 C546 12.4 524 14.6 486 13.2 C452 12.2 426 14.2 392 13.2 C360 12.4 332 14 302 13.2 C272 12.4 246 14.4 214 13.2 C182 12.2 156 14 124 13.2 C92 12.4 70 13.8 44 12.8 C22 12.2 10 12.8 0 12.8 Z"
              fill={`url(#${snowFillId})`}
            />
            <path
              d="M42 8.5 C68 6 96 8.5 124 8.5 M190 5.8 C214 3.4 242 5.2 268 7.6 M366 6 C394 4.2 424 5.2 452 7.6 M550 5 C578 2.8 608 4.4 636 7.8 M724 7.8 C744 6 764 7 780 9.6"
              stroke="#ffffff"
              strokeWidth="1.2"
              strokeLinecap="round"
              opacity="0.92"
            />
          </svg>
        </div>
      )}

      {showPixelFrame && (
        <div
          className="devx-composer-decor-pixel"
          aria-hidden="true"
          style={varStyle}
        >
          <span className="devx-px-corner tl" />
          <span className="devx-px-corner tr" />
          <span className="devx-px-corner bl" />
          <span className="devx-px-corner br" />
        </div>
      )}

      {showNeonEdge && (
        <div
          className="devx-composer-decor-neon"
          aria-hidden="true"
          style={varStyle}
        />
      )}

      {showSakuraPetals && (
        <div
          className="devx-composer-decor-cap devx-composer-sakura-cap"
          aria-hidden="true"
          style={varStyle}
        >
          <svg viewBox="0 0 800 20" preserveAspectRatio="none" className="devx-composer-snow-svg" fill="none">
            <ellipse cx="78" cy="11" rx="9" ry="4.5" transform="rotate(-18 78 11)" fill={tint || '#ffb3c6'} opacity="0.9" />
            <ellipse cx="215" cy="10" rx="8" ry="4" transform="rotate(14 215 10)" fill={tint || '#ffc2d1'} opacity="0.88" />
            <ellipse cx="388" cy="11" rx="10" ry="4.5" transform="rotate(-8 388 11)" fill={tint || '#ff9ebb'} opacity="0.86" />
            <ellipse cx="564" cy="9" rx="8.5" ry="4" transform="rotate(22 564 9)" fill={tint || '#ffc8dd'} opacity="0.92" />
            <ellipse cx="710" cy="11" rx="9.5" ry="4.5" transform="rotate(-15 710 11)" fill={tint || '#ffafcc'} opacity="0.9" />
            <ellipse cx="742" cy="13" rx="6" ry="3" transform="rotate(26 742 13)" fill="#ffe5ec" opacity="0.85" />
            <ellipse cx="112" cy="13" rx="5.5" ry="2.8" transform="rotate(12 112 13)" fill="#ffe5ec" opacity="0.8" />
          </svg>
        </div>
      )}

      {(customCapUrl || capLayer?.gradient) && (
        <div
          className="devx-composer-decor-cap devx-composer-custom-cap"
          aria-hidden="true"
          style={{
            opacity: typeof capLayer?.opacity === 'number' ? capLayer.opacity : 1,
            height: typeof capLayer?.heightPx === 'number' ? `${capLayer.heightPx}px` : undefined,
            top: typeof capLayer?.offsetYPx === 'number' ? `${capLayer.offsetYPx}px` : undefined,
            background: !customCapUrl && capLayer?.gradient ? capLayer.gradient : undefined,
            filter: typeof capLayer?.blur === 'number' && capLayer.blur > 0 ? `blur(${capLayer.blur}px)` : undefined,
          }}
        >
          {customCapUrl && (
            <img
              src={customCapUrl}
              alt=""
              className="devx-composer-decor-img"
              decoding="async"
              style={{
                objectFit: capLayer?.fit === 'cover' ? 'cover' : 'contain',
                imageRendering: capLayer?.rendering === 'pixelated' ? 'pixelated' : undefined,
              }}
              draggable={false}
            />
          )}
        </div>
      )}
    </>
  );
});
