import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  IconCheck,
  IconCode,
  IconContrast,
  IconCopy,
  IconDownload,
  IconGraph,
  IconMaximize,
  IconPhoto,
  IconX,
  IconZoomIn,
  IconZoomOut,
  IconZoomReset,
} from '@tabler/icons-react';
import { tr, useAppLang } from '../../i18n';

export interface NormalizedSvgResult {
  svg: string;
  width: number | null;
  height: number | null;
  hasScript: boolean;
}

type CanvasBgMode = 'auto' | 'light' | 'dark' | 'checker';

const BG_CYCLE: CanvasBgMode[] = ['auto', 'light', 'dark', 'checker'];
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;

function parseNumericAttr(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith('%')) return null;
  const m = trimmed.match(/^([+-]?(?:\d+\.?\d*|\.\d+))(?:px)?$/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseViewBox(raw: string | undefined): { width: number; height: number } | null {
  if (!raw) return null;
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [, , w, h] = parts;
  return w > 0 && h > 0 ? { width: w, height: h } : null;
}

function upsertSvgAttr(openTag: string, name: string, value: string): string {
  const attrRe = new RegExp(`(\\s${name}\\s*=\\s*)(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  if (attrRe.test(openTag)) {
    return openTag.replace(attrRe, `$1"${value}"`);
  }
  return openTag.replace(/(\/?\s*>)$/, ` ${name}="${value}"$1`);
}

function readSvgAttr(openTag: string, name: string): string | undefined {
  const attrRe = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = openTag.match(attrRe);
  if (!m) return undefined;
  return m[1] ?? m[2] ?? m[3];
}

export function normalizeSvgForPreview(rawCode: string): NormalizedSvgResult {
  const trimmed = rawCode.trim();
  const startMatch = trimmed.match(/<svg\b/i);
  const closeMatches = [...trimmed.matchAll(/<\/svg\s*>/gi)];
  let svg = trimmed;

  if (startMatch && startMatch.index !== undefined && closeMatches.length > 0) {
    const lastClose = closeMatches[closeMatches.length - 1];
    if (lastClose.index !== undefined) {
      svg = trimmed.slice(startMatch.index, lastClose.index + lastClose[0].length);
    }
  }

  const hasScript = /<script[\s>]/i.test(svg);
  const openTagMatch = svg.match(/^<svg\b[^>]*>/i);
  if (!openTagMatch) {
    return { svg, width: null, height: null, hasScript };
  }

  let openTag = openTagMatch[0];

  if (!readSvgAttr(openTag, 'xmlns')) {
    openTag = upsertSvgAttr(openTag, 'xmlns', 'http://www.w3.org/2000/svg');
  }

  const vb = parseViewBox(readSvgAttr(openTag, 'viewBox'));
  const wAttr = parseNumericAttr(readSvgAttr(openTag, 'width'));
  const hAttr = parseNumericAttr(readSvgAttr(openTag, 'height'));

  if (!vb && wAttr && hAttr) {
    openTag = upsertSvgAttr(openTag, 'viewBox', `0 0 ${wAttr} ${hAttr}`);
  }

  const intrinsicW = vb?.width ?? wAttr ?? null;
  const intrinsicH = vb?.height ?? hAttr ?? null;

  if (intrinsicW && intrinsicH) {
    openTag = upsertSvgAttr(openTag, 'width', String(intrinsicW));
    openTag = upsertSvgAttr(openTag, 'height', String(intrinsicH));
  }

  if (!readSvgAttr(openTag, 'preserveAspectRatio')) {
    openTag = upsertSvgAttr(openTag, 'preserveAspectRatio', 'xMidYMid meet');
  }

  svg = openTag + svg.slice(openTagMatch[0].length);

  return {
    svg,
    width: intrinsicW,
    height: intrinsicH,
    hasScript,
  };
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
}

export function SvgArtifactBlock({ code }: { code: string }) {
  const lang = useAppLang();
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);

  const [fullscreen, setFullscreen] = useState(false);
  const [lightboxShowCode, setLightboxShowCode] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [bgMode, setBgMode] = useState<CanvasBgMode>('auto');
  const [viewportSize, setViewportSize] = useState({ w: 960, h: 640 });

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const lightboxImgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const prepared = useMemo(() => normalizeSvgForPreview(code), [code]);

  useEffect(() => {
    setImgError(false);
    setNaturalSize(null);
    const blob = new Blob([prepared.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [prepared.svg]);

  const effectiveWidth = prepared.width ?? naturalSize?.w ?? null;
  const effectiveHeight = prepared.height ?? naturalSize?.h ?? null;

  const iframeSrcDoc = useMemo(() => {
    const isLight = typeof document !== 'undefined' && document.documentElement.style.colorScheme === 'light';
    const textCol = isLight ? '#111111' : '#F3F4F6';
    return `<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;color:${textCol};display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;overflow:hidden;}
      svg{width:100%;height:100%;max-width:100%;max-height:100%;display:block;}
    </style></head><body>${prepared.svg}</body></html>`;
  }, [prepared.svg]);

  const openFullscreen = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setLightboxShowCode(false);
    setFullscreen(true);
  }, []);

  useEffect(() => {
    if (!fullscreen) return;
    const el = canvasRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ w: rect.width, h: rect.height });
      }
    };
    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [fullscreen, lightboxShowCode]);

  useEffect(() => {
    if (!fullscreen || lightboxShowCode) return;
    const el = canvasRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      setZoom((prev) => clampZoom(prev * factor));
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [fullscreen, lightboxShowCode]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setFullscreen(false);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((z) => clampZoom(z * 1.2));
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setZoom((z) => clampZoom(z / 1.2));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen]);

  const copy = useCallback(() => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  }, [code]);

  const downloadSvg = useCallback(() => {
    const blob = new Blob([prepared.svg], { type: 'image/svg+xml;charset=utf-8' });
    triggerBlobDownload(blob, 'diagram.svg');
  }, [prepared.svg]);

  const downloadPng = useCallback(() => {
    const img = lightboxImgRef.current;
    const baseW = effectiveWidth ?? img?.naturalWidth ?? 1200;
    const baseH = effectiveHeight ?? img?.naturalHeight ?? 800;
    const scale = Math.min(2, Math.max(1, 2400 / Math.max(baseW, baseH)));
    const outW = Math.max(1, Math.round(baseW * scale));
    const outH = Math.max(1, Math.round(baseH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (bgMode === 'light') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
    } else if (bgMode === 'dark') {
      ctx.fillStyle = '#141518';
      ctx.fillRect(0, 0, outW, outH);
    }

    const drawAndSave = (sourceImg: HTMLImageElement) => {
      ctx.drawImage(sourceImg, 0, 0, outW, outH);
      canvas.toBlob((pngBlob) => {
        if (pngBlob) triggerBlobDownload(pngBlob, 'diagram.png');
      }, 'image/png');
    };

    if (img && img.complete && img.naturalWidth > 0) {
      drawAndSave(img);
      return;
    }

    if (!blobUrl) return;
    const tmp = new Image();
    tmp.onload = () => drawAndSave(tmp);
    tmp.src = blobUrl;
  }, [bgMode, blobUrl, effectiveHeight, effectiveWidth]);

  const cycleBg = useCallback(() => {
    setBgMode((prev) => {
      const idx = BG_CYCLE.indexOf(prev);
      return BG_CYCLE[(idx + 1) % BG_CYCLE.length];
    });
  }, []);

  const fitDims = useMemo(() => {
    const pad = 48;
    const availW = Math.max(160, viewportSize.w - pad);
    const availH = Math.max(160, viewportSize.h - pad);
    const w = effectiveWidth ?? 960;
    const h = effectiveHeight ?? 540;
    const scale = Math.min(availW / w, availH / h);
    return {
      w: Math.max(1, Math.round(w * scale)),
      h: Math.max(1, Math.round(h * scale)),
    };
  }, [effectiveHeight, effectiveWidth, viewportSize.h, viewportSize.w]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || !d.active || d.pointerId !== e.pointerId) return;
    setPan({
      x: d.origX + (e.clientX - d.startX),
      y: d.origY + (e.clientY - d.startY),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const bgLabel =
    bgMode === 'auto'
      ? tr(lang, 'Авто')
      : bgMode === 'light'
        ? tr(lang, 'Светлый')
        : bgMode === 'dark'
          ? tr(lang, 'Тёмный')
          : tr(lang, 'Шахматка');

  const useIframeFallback = prepared.hasScript || imgError || !blobUrl;
  const aspectStyle =
    effectiveWidth && effectiveHeight
      ? { aspectRatio: `${effectiveWidth} / ${effectiveHeight}` }
      : undefined;

  const lightboxEl =
    fullscreen && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="devx-svg-lightbox"
            role="dialog"
            aria-modal="true"
            onClick={() => setFullscreen(false)}
          >
            <div className="devx-svg-lightbox-bar" onClick={(e) => e.stopPropagation()}>
              <div className="devx-svg-lightbox-group">
                <IconGraph size={15} />
                <span className="devx-svg-lightbox-title">SVG</span>
                {effectiveWidth && effectiveHeight && (
                  <span className="devx-svg-dim-badge">
                    {Math.round(effectiveWidth)}×{Math.round(effectiveHeight)}
                  </span>
                )}
                {!lightboxShowCode && (
                  <span className="devx-svg-dim-badge">{Math.round(zoom * 100)}%</span>
                )}
              </div>

              <div className="devx-svg-lightbox-group">
                {!lightboxShowCode && (
                  <>
                    <button
                      type="button"
                      className="devx-svg-lightbox-btn"
                      onClick={() => setZoom((z) => clampZoom(z / 1.25))}
                      title={tr(lang, 'Уменьшить')}
                    >
                      <IconZoomOut size={15} />
                    </button>
                    <button
                      type="button"
                      className="devx-svg-lightbox-btn"
                      onClick={() => {
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                      }}
                      title={tr(lang, 'По размеру')}
                    >
                      <IconZoomReset size={15} />
                      <span>{tr(lang, 'По размеру')}</span>
                    </button>
                    <button
                      type="button"
                      className="devx-svg-lightbox-btn"
                      onClick={() => setZoom((z) => clampZoom(z * 1.25))}
                      title={tr(lang, 'Увеличить')}
                    >
                      <IconZoomIn size={15} />
                    </button>
                    <button
                      type="button"
                      className="devx-svg-lightbox-btn"
                      onClick={cycleBg}
                      title={tr(lang, 'Фон')}
                    >
                      <IconContrast size={15} />
                      <span>{bgLabel}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="devx-svg-lightbox-btn"
                  onClick={downloadSvg}
                  title={`${tr(lang, 'Скачать')} SVG`}
                >
                  <IconDownload size={15} />
                  <span>SVG</span>
                </button>
                {!useIframeFallback && (
                  <button
                    type="button"
                    className="devx-svg-lightbox-btn"
                    onClick={downloadPng}
                    title={`${tr(lang, 'Скачать')} PNG`}
                  >
                    <IconPhoto size={15} />
                    <span>PNG</span>
                  </button>
                )}
                <button
                  type="button"
                  className="devx-svg-lightbox-btn"
                  onClick={() => setLightboxShowCode((v) => !v)}
                >
                  <IconCode size={15} />
                  <span>{lightboxShowCode ? tr(lang, 'Вид') : tr(lang, 'Код')}</span>
                </button>
                <button
                  type="button"
                  className="devx-svg-lightbox-btn"
                  onClick={copy}
                  title={tr(lang, 'Копировать')}
                >
                  {copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
                  <span>{copied ? tr(lang, 'Скопировано') : tr(lang, 'Копировать')}</span>
                </button>
                <button
                  type="button"
                  className="devx-svg-lightbox-btn is-close"
                  onClick={() => setFullscreen(false)}
                  title={tr(lang, 'Закрыть')}
                >
                  <IconX size={18} />
                </button>
              </div>
            </div>

            {lightboxShowCode ? (
              <div className="devx-svg-lightbox-code-wrap" onClick={(e) => e.stopPropagation()}>
                <pre className="devx-svg-lightbox-code">
                  <code>{code}</code>
                </pre>
              </div>
            ) : (
              <div
                ref={canvasRef}
                className={`devx-svg-lightbox-canvas bg-${bgMode}`}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onDoubleClick={() => {
                  if (zoom > 1.05) {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  } else {
                    setZoom(2);
                  }
                }}
              >
                <div
                  className="devx-svg-lightbox-stage"
                  style={{
                    width: fitDims.w * zoom,
                    height: fitDims.h * zoom,
                    transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
                  }}
                >
                  {useIframeFallback ? (
                    <iframe
                      className="devx-svg-lightbox-iframe"
                      sandbox="allow-scripts"
                      srcDoc={iframeSrcDoc}
                      title="SVG fullscreen preview"
                    />
                  ) : (
                    <img
                      ref={lightboxImgRef}
                      src={blobUrl}
                      alt="SVG"
                      className="devx-svg-lightbox-img"
                      draggable={false}
                    />
                  )}
                </div>
              </div>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="devx-code-wrap devx-mermaid-wrap">
      <div className="devx-code-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <IconGraph size={14} />
          <span>SVG</span>
          {effectiveWidth && effectiveHeight && (
            <span className="devx-svg-dim-badge">
              {Math.round(effectiveWidth)}×{Math.round(effectiveHeight)}
            </span>
          )}
        </span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            type="button"
            className="devx-copy-btn"
            onClick={openFullscreen}
            title={tr(lang, 'На весь экран')}
          >
            <IconMaximize size={14} />
            <span>{tr(lang, 'На весь экран')}</span>
          </button>
          <button
            type="button"
            className="devx-copy-btn"
            onClick={downloadSvg}
            title={tr(lang, 'Скачать')}
          >
            <IconDownload size={14} />
          </button>
          <button type="button" className="devx-copy-btn" onClick={() => setShowCode((v) => !v)}>
            <IconCode size={14} />
            <span>{showCode ? tr(lang, 'Вид') : tr(lang, 'Код')}</span>
          </button>
          <button type="button" className="devx-copy-btn" onClick={copy}>
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            <span>{copied ? tr(lang, 'Скопировано') : tr(lang, 'Копировать')}</span>
          </button>
        </div>
      </div>
      {showCode ? (
        <pre className="devx-code-pre">
          <code>{code}</code>
        </pre>
      ) : useIframeFallback ? (
        <div className="devx-svg-stage is-iframe" style={aspectStyle}>
          <iframe
            className="devx-svg-iframe"
            sandbox="allow-scripts"
            srcDoc={iframeSrcDoc}
            title="SVG preview"
          />
        </div>
      ) : (
        <div
          className="devx-svg-stage"
          onClick={openFullscreen}
          role="button"
          tabIndex={0}
          title={tr(lang, 'На весь экран')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openFullscreen();
            }
          }}
        >
          <img
            src={blobUrl}
            alt="SVG preview"
            className="devx-svg-img"
            draggable={false}
            onLoad={(e) => {
              const im = e.currentTarget;
              if (im.naturalWidth > 0 && im.naturalHeight > 0) {
                setNaturalSize({ w: im.naturalWidth, h: im.naturalHeight });
              }
            }}
            onError={() => setImgError(true)}
          />
        </div>
      )}
      {lightboxEl}
    </div>
  );
}
