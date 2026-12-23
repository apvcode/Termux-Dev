import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconAdjustmentsHorizontal,
  IconAlignCenter,
  IconAlignLeft,
  IconAlignRight,
  IconArrowsMaximize,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconDownload,
  IconEye,
  IconEyeOff,
  IconLayersIntersect,
  IconLock,
  IconLockOpen,
  IconTrash,
  IconUpload,
  IconX,
} from '@tabler/icons-react';
import { tr, useAppLang } from '../i18n';
import {
  type StandaloneWidget,
  type StandaloneWidgetAlign,
  type StandaloneWidgetAnchor,
  type StandaloneWidgetFx,
  type StandaloneWidgetTransform,
  type WidgetViewContext,
  getWidgetVisibility,
  isWidgetVisibleInContext,
  resolveWidgetLayout,
  useStandaloneWidgetStore,
} from '../stores/standaloneWidgetStore';
import { useWorkspaceThemeStore } from '../stores/workspaceThemeStore';

const FX_PARTICLES = [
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

type HandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const HANDLE_CURSORS: Record<HandleDir, string> = {
  nw: 'nwse-resize',
  n: 'ns-resize',
  ne: 'nesw-resize',
  e: 'ew-resize',
  se: 'nwse-resize',
  s: 'ns-resize',
  sw: 'nesw-resize',
  w: 'ew-resize',
};

const HANDLE_STYLES: Record<HandleDir, React.CSSProperties> = {
  nw: { top: -5, left: -5 },
  n: { top: -5, left: '50%', marginLeft: -5 },
  ne: { top: -5, right: -5 },
  e: { top: '50%', right: -5, marginTop: -5 },
  se: { bottom: -5, right: -5 },
  s: { bottom: -5, left: '50%', marginLeft: -5 },
  sw: { bottom: -5, left: -5 },
  w: { top: '50%', left: -5, marginTop: -5 },
};

// Theme-native tokens (always match active DevX Desktop palette)
const UI_BG = 'color-mix(in srgb, var(--devx-card, #161822) 94%, transparent)';
const UI_BG_INNER = 'color-mix(in srgb, var(--devx-card-inner, #0f1117) 88%, transparent)';
const UI_BORDER = 'color-mix(in srgb, var(--devx-accent, #8ab4ff) 52%, var(--devx-outline, rgba(255,255,255,0.16)))';
const UI_BORDER_SOFT = 'color-mix(in srgb, var(--devx-outline, #3a3a3a) 85%, transparent)';
const UI_ACCENT = 'var(--devx-accent, #8ab4ff)';
const UI_ON_ACCENT = 'var(--devx-on-accent, #0b1020)';
const UI_ACCENT_SOFT = 'color-mix(in srgb, var(--devx-accent, #8ab4ff) 20%, transparent)';
const UI_TEXT = 'var(--devx-text, #f4f4f5)';
const UI_MUTED = 'var(--devx-text-secondary, #a1a1aa)';
const UI_DANGER = 'var(--devx-danger, #f0524f)';

const ANCHOR_LABELS: Record<StandaloneWidgetAnchor, string> = {
  workspace: 'Рабочая область',
  viewport: 'Окно',
  composer: 'Панель ввода',
  'home-composer': 'Панель (новый чат)',
  header: 'Шапка',
};

const VISIBILITY_ITEMS: Array<{ key: WidgetViewContext; label: string }> = [
  { key: 'home', label: 'Новый чат' },
  { key: 'chat', label: 'Чат' },
  { key: 'agent', label: 'Агент' },
  { key: 'settings', label: 'Настройки' },
];

const FX_OPTIONS: Array<{ value: StandaloneWidgetFx; label: string }> = [
  { value: 'snowfall', label: 'Снегопад' },
  { value: 'pixel-snowfall', label: 'Пиксель-снег' },
  { value: 'sparkles', label: 'Искры' },
  { value: 'petals', label: 'Лепестки' },
  { value: 'embers', label: 'Угольки' },
];

function sliderTrackBg(value: number, min: number, max: number): React.CSSProperties {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return {
    background: `linear-gradient(to right, ${UI_ACCENT} 0%, ${UI_ACCENT} ${pct}%, color-mix(in srgb, var(--devx-text, #fff) 16%, transparent) ${pct}%, color-mix(in srgb, var(--devx-text, #fff) 16%, transparent) 100%) center / 100% 4px no-repeat`,
  };
}

function buildFilterString(t: StandaloneWidgetTransform): string | undefined {
  const parts: string[] = [];
  if (t.hueRotate && t.hueRotate !== 0) parts.push(`hue-rotate(${t.hueRotate}deg)`);
  if (t.brightness !== undefined && t.brightness !== 1) parts.push(`brightness(${t.brightness})`);
  if (t.saturate !== undefined && t.saturate !== 1) parts.push(`saturate(${t.saturate})`);
  if (t.blur && t.blur > 0) parts.push(`blur(${t.blur}px)`);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

function buildBoxTransform(t: StandaloneWidgetTransform, align: StandaloneWidgetAlign): string | undefined {
  const parts: string[] = [];
  if (align === 'center') parts.push('translateX(-50%)');
  if (t.rotate && t.rotate !== 0) parts.push(`rotate(${t.rotate}deg)`);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

const BLOCKED_SVG_TAGS = new Set([
  'script',
  'style',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'animate',
  'animatetransform',
  'animatemotion',
  'set',
  'handler',
]);

function sanitizeInlineSvg(svg: string | undefined): string | null {
  if (!svg || svg.length > 512 * 1024) return null;
  if (typeof DOMParser === 'undefined') return null;
  try {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return null;
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg') return null;
    const walk = (el: Element) => {
      const children = Array.from(el.children);
      for (const child of children) {
        const tag = child.tagName.toLowerCase();
        if (BLOCKED_SVG_TAGS.has(tag)) {
          child.remove();
          continue;
        }
        walk(child);
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim().toLowerCase();
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name);
        } else if (name === 'href' || name === 'xlink:href') {
          if (val && !val.startsWith('#')) {
            el.removeAttribute(attr.name);
          }
        } else if (name === 'style' && /url\s*\(|expression\s*\(|javascript\s*:/i.test(attr.value)) {
          el.removeAttribute(attr.name);
        }
      }
    };
    walk(root);
    return new XMLSerializer().serializeToString(root);
  } catch {
    return null;
  }
}

function renderWidgetBody(
  widget: StandaloneWidget,
  assetUrl: string | undefined,
  inlineSvg: string | undefined,
  opts?: { editMode?: boolean; tapped?: boolean; onTap?: () => void },
): React.ReactNode {
  const safeSvg = widget.kind === 'svg' && widget.trackCursor ? sanitizeInlineSvg(inlineSvg) : null;
  if (safeSvg) {
    const interactive = !opts?.editMode;
    return (
      <div
        className={`devx-sw-inline-svg${interactive ? ' interactive' : ''}${opts?.tapped ? ' is-tapped' : ''}`}
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          pointerEvents: 'none',
        }}
        onPointerDown={
          interactive
            ? () => {
                opts?.onTap?.();
              }
            : undefined
        }
        dangerouslySetInnerHTML={{ __html: safeSvg }}
      />
    );
  }
  if (widget.kind === 'svg' || widget.kind === 'image') {
    if (!assetUrl) return null;
    const objFit =
      widget.fit === 'cover' ? 'cover' : widget.fit === 'fill' ? 'fill' : 'contain';
    return (
      <img
        src={assetUrl}
        alt={widget.name}
        draggable={false}
        decoding="async"
        style={{
          width: '100%',
          height: '100%',
          objectFit: objFit,
          display: 'block',
          imageRendering: widget.rendering === 'pixelated' ? 'pixelated' : undefined,
          pointerEvents: 'none',
        }}
      />
    );
  }

  if (widget.kind === 'gradient') {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: widget.gradient || 'linear-gradient(90deg, color-mix(in srgb, var(--devx-accent) 40%, transparent), transparent)',
          borderRadius: 'inherit',
          pointerEvents: 'none',
        }}
      />
    );
  }

  if (widget.kind === 'particles') {
    const fx = widget.fx || 'snowfall';
    return (
      <div
        className={`devx-composer-decor-fx devx-cfx-${fx}`}
        style={
          widget.tint
            ? ({
                position: 'relative',
                inset: 'auto',
                width: '100%',
                height: '100%',
                '--devx-decor-tint': widget.tint,
              } as React.CSSProperties)
            : { position: 'relative', inset: 'auto', width: '100%', height: '100%' }
        }
      >
        {FX_PARTICLES.map((p, i) => {
          const w =
            fx === 'pixel-snowfall'
              ? Math.max(3, Math.round(p.size * 1.25))
              : fx === 'petals'
                ? p.size * 1.9
                : p.size;
          const h =
            fx === 'pixel-snowfall'
              ? Math.max(3, Math.round(p.size * 1.25))
              : fx === 'petals'
                ? p.size * 1.05
                : p.size;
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
    );
  }

  // badge
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        padding: '4px 12px',
        borderRadius: 999,
        background: UI_BG,
        border: `1px solid ${widget.accentColor || UI_BORDER}`,
        color: UI_TEXT,
        fontSize: 12,
        fontWeight: 500,
        boxSizing: 'border-box',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
      }}
    >
      {widget.icon && <span>{widget.icon}</span>}
      <span>{widget.text || widget.name}</span>
    </div>
  );
}

const StandaloneWidgetItem = memo(function StandaloneWidgetItem({
  widget,
  resolvedAnchor,
  resolvedTransform,
  hasScreenOverride,
  viewContext,
  assetUrl,
  inlineSvg,
  editMode,
  selected,
  onSelect,
}: {
  widget: StandaloneWidget;
  resolvedAnchor: StandaloneWidgetAnchor;
  resolvedTransform: StandaloneWidgetTransform;
  hasScreenOverride: boolean;
  viewContext?: WidgetViewContext;
  assetUrl: string | undefined;
  inlineSvg: string | undefined;
  editMode: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<StandaloneWidgetTransform | null>(null);
  const [tapped, setTapped] = useState(false);
  const tapTimerRef = useRef<number | null>(null);
  const triggerTap = useCallback(() => {
    setTapped(false);
    if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
    // Restart CSS keyframe cleanly on rapid repeated clicks
    window.requestAnimationFrame(() => {
      setTapped(true);
      tapTimerRef.current = window.setTimeout(() => {
        setTapped(false);
        tapTimerRef.current = null;
      }, 540);
    });
  }, []);
  useEffect(() => {
    return () => {
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
    };
  }, []);
  const dragRef = useRef<{
    mode: 'move' | HandleDir;
    pointerId: number;
    startX: number;
    startY: number;
    startT: StandaloneWidgetTransform;
    startW: number;
    startH: number;
    align: StandaloneWidgetAlign;
  } | null>(null);

  const lang = useAppLang();
  const updateWidget = useStandaloneWidgetStore((s) => s.update);
  const editPerScreen = useStandaloneWidgetStore((s) => s.editPerScreen);
  const toggleWidget = useStandaloneWidgetStore((s) => s.toggle);
  const exportWidget = useStandaloneWidgetStore((s) => s.exportWidget);
  const removeWidget = useStandaloneWidgetStore((s) => s.remove);
  const inspectorOpen = useStandaloneWidgetStore((s) => s.inspectorOpen);
  const setInspectorOpen = useStandaloneWidgetStore((s) => s.setInspectorOpen);

  const patchTransform = useCallback(
    (partial: Partial<StandaloneWidgetTransform>) => {
      if (viewContext && (editPerScreen || hasScreenOverride)) {
        void updateWidget(widget.id, {
          contextOverrides: { [viewContext]: { transform: partial } },
        });
      } else {
        void updateWidget(widget.id, { transform: partial });
      }
    },
    [editPerScreen, hasScreenOverride, updateWidget, viewContext, widget.id],
  );

  const t = draft ?? resolvedTransform;
  const locked = Boolean(widget.locked);
  const isViewport = resolvedAnchor === 'viewport';
  const supportsAlign = resolvedAnchor === 'workspace' || resolvedAnchor === 'viewport' || resolvedAnchor === 'header';
  const align: StandaloneWidgetAlign = supportsAlign ? (t.align ?? 'left') : 'left';

  // Live 60fps cursor tracking via CSS custom properties (zero React re-renders, no JS inside SVGs).
  useEffect(() => {
    if (!widget.trackCursor) return;
    let raf = 0;
    let lastX = 0;
    let lastY = 0;
    const flush = () => {
      raf = 0;
      const el = boxRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = lastX - cx;
      const dy = lastY - cy;
      const nx = Math.max(-1, Math.min(1, dx / Math.max(180, window.innerWidth * 0.35)));
      const ny = Math.max(-1, Math.min(1, dy / Math.max(180, window.innerHeight * 0.35)));
      const dist = Math.min(1, Math.hypot(nx, ny));
      const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      el.style.setProperty('--devx-cursor-x', nx.toFixed(3));
      el.style.setProperty('--devx-cursor-y', ny.toFixed(3));
      el.style.setProperty('--devx-cursor-angle', `${angle.toFixed(1)}deg`);
      el.style.setProperty('--devx-cursor-dist', dist.toFixed(3));
      // Mirror onto the inline <svg> element directly so WebKitGTK reliably invalidates SVG transforms.
      const svgEl = el.querySelector('svg');
      if (svgEl) {
        svgEl.style.setProperty('--devx-cursor-x', nx.toFixed(3));
        svgEl.style.setProperty('--devx-cursor-y', ny.toFixed(3));
        svgEl.style.setProperty('--devx-cursor-angle', `${angle.toFixed(1)}deg`);
        svgEl.style.setProperty('--devx-cursor-dist', dist.toFixed(3));
      }
    };
    const onMove = (e: PointerEvent) => {
      lastX = e.clientX;
      lastY = e.clientY;
      if (!raf) raf = window.requestAnimationFrame(flush);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [widget.trackCursor]);

  const beginDrag = useCallback(
    (mode: 'move' | HandleDir, e: React.PointerEvent<HTMLElement>) => {
      if (!editMode || e.button !== 0) return;
      if ((e.target as HTMLElement)?.closest('[data-sw-toolbar="1"]')) return;
      e.preventDefault();
      e.stopPropagation();
      onSelect(widget.id);
      if (locked) return;
      const rect = boxRef.current?.getBoundingClientRect();
      dragRef.current = {
        mode,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startT: { ...resolvedTransform },
        startW: Math.round(rect?.width ?? resolvedTransform.width ?? 240),
        startH: Math.round(rect?.height ?? resolvedTransform.height ?? 40),
        align,
      };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    },
    [align, editMode, locked, onSelect, resolvedTransform, widget.id],
  );

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (d.mode === 'move') {
      const nextX =
        d.align === 'right'
          ? Math.round(d.startT.x - dx)
          : Math.round(d.startT.x + dx);
      setDraft({
        ...d.startT,
        x: nextX,
        y: Math.round(d.startT.y + dy),
      });
      return;
    }

    let nextX = d.startT.x;
    let nextY = d.startT.y;
    let nextW = d.startW;
    let nextH = d.startH;

    if (d.mode.includes('e')) {
      nextW = Math.max(16, Math.round(d.startW + dx));
      if (d.align === 'center') nextX = Math.round(d.startT.x + (nextW - d.startW) / 2);
      else if (d.align === 'right') nextX = Math.round(d.startT.x - (nextW - d.startW));
    }
    if (d.mode.includes('w')) {
      const clampedW = Math.max(16, Math.round(d.startW - dx));
      const dw = clampedW - d.startW;
      if (d.align === 'left') nextX = Math.round(d.startT.x - dw);
      else if (d.align === 'center') nextX = Math.round(d.startT.x - dw / 2);
      nextW = clampedW;
    }
    if (d.mode.includes('s')) {
      nextH = Math.max(8, Math.round(d.startH + dy));
    }
    if (d.mode.includes('n')) {
      const clampedH = Math.max(8, Math.round(d.startH - dy));
      nextY = Math.round(d.startT.y + (d.startH - clampedH));
      nextH = clampedH;
    }

    setDraft({
      ...d.startT,
      x: nextX,
      y: nextY,
      width: nextW,
      height: nextH,
    });
  }, []);

  const endDrag = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const d = dragRef.current;
      if (!d || d.pointerId !== e.pointerId) return;
      dragRef.current = null;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}
      setDraft((latest) => {
        if (latest) {
          patchTransform(latest);
        }
        return null;
      });
    },
    [patchTransform],
  );

  const zIndex = editMode
    ? selected
      ? 9000
      : 8900
    : t.zLayer === 'back'
      ? 0
      : isViewport
        ? 42
        : 3;

  const horizontalPos: React.CSSProperties =
    align === 'center'
      ? { left: `calc(50% + ${t.x}px)` }
      : align === 'right'
        ? { right: `${t.x}px` }
        : { left: `${t.x}px` };

  const boxStyle: React.CSSProperties = {
    position: isViewport ? 'fixed' : 'absolute',
    ...horizontalPos,
    top: `${t.y}px`,
    width: t.width && t.width > 0 ? `${t.width}px` : '100%',
    height: `${t.height}px`,
    opacity: t.opacity,
    transform: buildBoxTransform(t, align),
    filter: buildFilterString(t),
    zIndex,
    pointerEvents: editMode ? 'auto' : 'none',
    cursor: editMode ? (locked ? 'default' : 'move') : undefined,
    outline: editMode
      ? selected
        ? `2px solid ${UI_ACCENT}`
        : `1.5px dashed color-mix(in srgb, ${UI_ACCENT} 70%, transparent)`
      : undefined,
    outlineOffset: 1,
    boxSizing: 'border-box',
    touchAction: editMode ? 'none' : undefined,
    userSelect: editMode ? 'none' : undefined,
  };

  return (
    <div
      data-sw-widget-id={widget.id}
      ref={boxRef}
      style={boxStyle}
      onPointerDown={(e) => beginDrag('move', e)}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {renderWidgetBody(widget, assetUrl, inlineSvg, {
        editMode,
        tapped,
        onTap: triggerTap,
      })}

      {editMode && (
        <>
          {!locked &&
            (['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as HandleDir[]).map((dir) => (
              <span
                key={dir}
                className="devx-edit-handle-anim"
                onPointerDown={(e) => beginDrag(dir, e)}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                style={{
                  position: 'absolute',
                  width: 10,
                  height: 10,
                  borderRadius: 3,
                  background: selected ? UI_ACCENT : 'var(--devx-text-secondary, #94a3b8)',
                  border: '1.5px solid var(--devx-bg, #0f172a)',
                  cursor: HANDLE_CURSORS[dir],
                  zIndex: 4,
                  ...HANDLE_STYLES[dir],
                }}
              />
            ))}

          {selected && (
            <div
              data-sw-toolbar="1"
              className="devx-edit-panel-anim"
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                bottom: 'calc(100% + 10px)',
                left: 0,
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                padding: '4px 8px',
                borderRadius: 999,
                background: UI_BG,
                border: `1px solid ${UI_BORDER}`,
                color: UI_TEXT,
                fontSize: 11,
                whiteSpace: 'nowrap',
                boxShadow: '0 8px 22px rgba(0,0,0,0.48)',
                backdropFilter: 'blur(12px)',
                zIndex: 9100,
              }}
            >
              <span style={{ maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 600 }}>
                {widget.name}
              </span>
              <span style={{ color: UI_MUTED, fontVariantNumeric: 'tabular-nums' }}>
                {t.width && t.width > 0 ? `${t.width}` : '100%'}×{t.height}
              </span>
              <input
                type="range"
                className="devx-sw-slider"
                min={0.1}
                max={1}
                step={0.05}
                value={t.opacity}
                title={tr(lang, 'Прозрачность')}
                onChange={(e) => patchTransform({ opacity: Number(e.target.value) })}
                style={{ width: 52, ...sliderTrackBg(t.opacity, 0.1, 1) }}
              />
              <button
                type="button"
                title={locked ? tr(lang, 'Открепить (разрешить двигать)') : tr(lang, 'Закрепить позицию')}
                onClick={() => void updateWidget(widget.id, { locked: !locked })}
                style={locked ? activeMiniBtnStyle : miniBtnStyle}
              >
                {locked ? <IconLock size={12} /> : <IconLockOpen size={12} />}
              </button>
              <button
                type="button"
                title={tr(lang, 'Полные настройки виджета (экраны, якорь, цвет, значения)')}
                onClick={() => setInspectorOpen(!inspectorOpen)}
                style={inspectorOpen ? activeMiniBtnStyle : miniBtnStyle}
              >
                <IconAdjustmentsHorizontal size={12} />
              </button>
              {!isViewport && resolvedAnchor !== 'workspace' && (
                <button
                  type="button"
                  title={tr(lang, 'На всю ширину (100%)')}
                  onClick={() => patchTransform({ x: 0, width: 0 })}
                  style={miniBtnStyle}
                >
                  <IconArrowsMaximize size={12} />
                </button>
              )}
              <button
                type="button"
                title={t.zLayer === 'front' ? tr(lang, 'На задний план') : tr(lang, 'На передний план')}
                onClick={() =>
                  patchTransform({ zLayer: t.zLayer === 'front' ? 'back' : 'front' })
                }
                style={miniBtnStyle}
              >
                <IconLayersIntersect size={12} />
              </button>
              <button
                type="button"
                title={tr(lang, 'Скрыть виджет (не удалять)')}
                onClick={() => void toggleWidget(widget.id, false)}
                style={miniBtnStyle}
              >
                <IconEyeOff size={12} />
              </button>
              <button
                type="button"
                title={tr(lang, 'Экспорт (.devx-widget.json)')}
                onClick={() => void exportWidget(widget.id)}
                style={miniBtnStyle}
              >
                <IconDownload size={12} />
              </button>
              <button
                type="button"
                title={tr(lang, 'Удалить виджет')}
                onClick={() => void removeWidget(widget.id)}
                style={{ ...miniBtnStyle, color: UI_DANGER }}
              >
                <IconTrash size={12} />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
});

const miniBtnStyle: React.CSSProperties = {
  border: '1px solid transparent',
  background: 'color-mix(in srgb, var(--devx-text, #fff) 8%, transparent)',
  color: UI_TEXT,
  borderRadius: 6,
  padding: 3,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
};

const activeMiniBtnStyle: React.CSSProperties = {
  ...miniBtnStyle,
  background: UI_ACCENT_SOFT,
  borderColor: UI_BORDER,
  color: UI_ACCENT,
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '5px 8px',
  borderRadius: 8,
  border: `1px solid ${UI_BORDER_SOFT}`,
  background: UI_BG_INNER,
  color: UI_TEXT,
  fontSize: 12,
  outline: 'none',
};

const numInputStyle: React.CSSProperties = {
  ...inputStyle,
  padding: '4px 6px',
  fontVariantNumeric: 'tabular-nums',
};

const sectionLabelStyle: React.CSSProperties = {
  fontSize: 10,
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  color: UI_MUTED,
  marginBottom: 4,
};

export const StandaloneWidgetsLayer = memo(function StandaloneWidgetsLayer({
  anchor,
  viewContext,
}: {
  anchor: StandaloneWidgetAnchor;
  viewContext?: WidgetViewContext;
}) {
  const widgets = useStandaloneWidgetStore((s) => s.widgets);
  const resolvedAssets = useStandaloneWidgetStore((s) => s.resolvedAssets);
  const resolvedSvgs = useStandaloneWidgetStore((s) => s.resolvedSvgs);
  const editMode = useStandaloneWidgetStore((s) => s.editMode);
  const selectedId = useStandaloneWidgetStore((s) => s.selectedId);
  const select = useStandaloneWidgetStore((s) => s.select);

  const visible = useMemo(() => {
    return widgets
      .filter((w) => w.enabled && isWidgetVisibleInContext(w, viewContext))
      .map((w) => ({ w, layout: resolveWidgetLayout(w, viewContext) }))
      .filter(({ layout }) => layout.anchor === anchor);
  }, [widgets, anchor, viewContext]);

  if (visible.length === 0) return null;

  const isViewport = anchor === 'viewport';

  return (
    <div
      className="devx-sw-host"
      style={{
        position: isViewport ? 'fixed' : 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: editMode ? 8800 : isViewport ? 40 : 3,
      }}
    >
      {visible.map(({ w, layout }) => (
        <StandaloneWidgetItem
          key={w.id}
          widget={w}
          resolvedAnchor={layout.anchor}
          resolvedTransform={layout.transform}
          hasScreenOverride={layout.hasOverride}
          viewContext={viewContext}
          assetUrl={w.asset ? resolvedAssets[w.asset] : undefined}
          inlineSvg={w.asset ? resolvedSvgs[w.asset] : undefined}
          editMode={editMode}
          selected={selectedId === w.id}
          onSelect={select}
        />
      ))}
    </div>
  );
});

const INSPECTOR_POS_KEY = 'devx.widgetInspectorPos';

/**
 * Floating draggable full-customization inspector panel for the selected standalone widget.
 */
const WidgetInspectorPanel = memo(function WidgetInspectorPanel() {
  const lang = useAppLang();
  const editMode = useStandaloneWidgetStore((s) => s.editMode);
  const inspectorOpen = useStandaloneWidgetStore((s) => s.inspectorOpen);
  const selectedId = useStandaloneWidgetStore((s) => s.selectedId);
  const activeContext = useStandaloneWidgetStore((s) => s.activeContext);
  const editPerScreen = useStandaloneWidgetStore((s) => s.editPerScreen);
  const setEditPerScreen = useStandaloneWidgetStore((s) => s.setEditPerScreen);
  const widgets = useStandaloneWidgetStore((s) => s.widgets);
  const setInspectorOpen = useStandaloneWidgetStore((s) => s.setInspectorOpen);
  const update = useStandaloneWidgetStore((s) => s.update);
  const toggle = useStandaloneWidgetStore((s) => s.toggle);
  const duplicate = useStandaloneWidgetStore((s) => s.duplicate);
  const exportWidget = useStandaloneWidgetStore((s) => s.exportWidget);
  const remove = useStandaloneWidgetStore((s) => s.remove);

  const panelRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    offsetX: number;
    offsetY: number;
    w: number;
    h: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(() => {
    try {
      const raw = localStorage.getItem(INSPECTOR_POS_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (typeof p?.left === 'number' && typeof p?.top === 'number') {
          return { left: p.left, top: p.top };
        }
      }
    } catch {}
    return null;
  });

  const clampPos = useCallback((left: number, top: number, w = 280, h = 420) => {
    const margin = 8;
    const maxL = Math.max(margin, window.innerWidth - w - margin);
    const maxT = Math.max(margin, window.innerHeight - Math.min(h, window.innerHeight - margin * 2) - margin);
    return {
      left: Math.round(Math.max(margin, Math.min(maxL, left))),
      top: Math.round(Math.max(margin, Math.min(maxT, top))),
    };
  }, []);

  useEffect(() => {
    const onResize = () => {
      setPos((prev) => {
        if (!prev) return prev;
        const rect = panelRef.current?.getBoundingClientRect();
        return clampPos(prev.left, prev.top, rect?.width ?? 280, rect?.height ?? 420);
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [clampPos]);

  const onHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement)?.closest('button')) return;
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      w: rect.width,
      h: rect.height,
    };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    setPos(clampPos(e.clientX - d.offsetX, e.clientY - d.offsetY, d.w, d.h));
  };

  const onHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    const next = clampPos(e.clientX - d.offsetX, e.clientY - d.offsetY, d.w, d.h);
    setPos(next);
    try {
      localStorage.setItem(INSPECTOR_POS_KEY, JSON.stringify(next));
    } catch {}
  };

  const widget = useMemo(
    () => (selectedId ? widgets.find((w) => w.id === selectedId) ?? null : null),
    [selectedId, widgets],
  );

  const [nameDraft, setNameDraft] = useState(widget?.name ?? '');
  useEffect(() => {
    setNameDraft(widget?.name ?? '');
  }, [widget?.id, widget?.name]);

  const commitName = useCallback(() => {
    if (!widget) return;
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setNameDraft(widget.name);
      return;
    }
    if (trimmed !== widget.name) {
      void update(widget.id, { name: trimmed });
    }
  }, [nameDraft, update, widget]);

  if (!editMode || !inspectorOpen || !widget) return null;

  const vis = getWidgetVisibility(widget);
  const resolvedLayout = resolveWidgetLayout(widget, activeContext);
  const effAnchor = resolvedLayout.anchor;
  const t = resolvedLayout.transform;
  const useScreenScope = editPerScreen || resolvedLayout.hasOverride;
  const supportsAlign =
    effAnchor === 'workspace' || effAnchor === 'viewport' || effAnchor === 'header';
  const align: StandaloneWidgetAlign = supportsAlign ? (t.align ?? 'left') : 'left';

  const patchLayout = (patch: {
    anchor?: StandaloneWidgetAnchor;
    transform?: Partial<StandaloneWidgetTransform>;
  }) => {
    if (useScreenScope) {
      void update(widget.id, {
        contextOverrides: {
          [activeContext]: {
            ...(patch.anchor ? { anchor: patch.anchor } : {}),
            ...(patch.transform ? { transform: patch.transform } : {}),
          },
        },
      });
    } else {
      void update(widget.id, patch);
    }
  };

  const patchNum = (key: keyof StandaloneWidgetTransform, raw: string) => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    patchLayout({ transform: { [key]: n } as Partial<StandaloneWidgetTransform> });
  };

  const contextLabel =
    activeContext === 'home'
      ? tr(lang, 'Новый чат')
      : activeContext === 'chat'
        ? tr(lang, 'Чат')
        : activeContext === 'agent'
          ? tr(lang, 'Агент')
          : tr(lang, 'Настройки');

  return (
    <aside
      ref={panelRef}
      data-sw-toolbar="1"
      className="devx-edit-panel-anim"
      aria-label={tr(lang, 'Настройки виджета')}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        top: pos ? pos.top : 66,
        left: pos ? pos.left : undefined,
        right: pos ? undefined : 16,
        width: 280,
        maxHeight: 'calc(100vh - 82px)',
        overflowY: 'auto',
        zIndex: 9920,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: '10px 14px 14px',
        borderRadius: 16,
        background: UI_BG,
        border: `1px solid ${UI_BORDER}`,
        color: UI_TEXT,
        fontSize: 12,
        boxShadow: '0 16px 40px rgba(0, 0, 0, 0.5)',
        backdropFilter: 'blur(16px)',
      }}
    >
      <div
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
        onPointerCancel={onHeaderPointerUp}
        title={tr(lang, 'Перетащите, чтобы переместить панель')}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          cursor: dragging ? 'grabbing' : 'grab',
          userSelect: 'none',
          padding: '4px 0 6px',
          borderBottom: `1px solid ${UI_BORDER_SOFT}`,
          touchAction: 'none',
        }}
      >
        <strong style={{ fontSize: 13 }}>{tr(lang, 'Настройка виджета')}</strong>
        <button
          type="button"
          onClick={() => setInspectorOpen(false)}
          style={miniBtnStyle}
          title={tr(lang, 'Закрыть панель')}
        >
          <IconX size={14} />
        </button>
      </div>

      {/* Name */}
      <div>
        <div style={sectionLabelStyle}>{tr(lang, 'Название')}</div>
        <input
          type="text"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              setNameDraft(widget.name);
              e.currentTarget.blur();
            }
          }}
          style={inputStyle}
        />
      </div>

      {/* Per-screen Layout Scope */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ ...sectionLabelStyle, marginBottom: 0 }}>{tr(lang, 'Позиция для экрана')}</span>
          {resolvedLayout.hasOverride && (
            <button
              type="button"
              onClick={() => {
                void update(widget.id, {
                  contextOverrides: { [activeContext]: null },
                });
                setEditPerScreen(false);
              }}
              style={{
                border: 'none',
                background: 'transparent',
                color: UI_ACCENT,
                fontSize: 10,
                cursor: 'pointer',
                padding: 0,
              }}
            >
              {tr(lang, 'Сбросить экран')}
            </button>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
          <button
            type="button"
            onClick={() => setEditPerScreen(false)}
            style={{
              border: `1px solid ${!useScreenScope ? UI_BORDER : UI_BORDER_SOFT}`,
              background: !useScreenScope ? UI_ACCENT_SOFT : UI_BG_INNER,
              color: !useScreenScope ? UI_ACCENT : UI_MUTED,
              borderRadius: 8,
              padding: '5px 6px',
              fontSize: 11,
              cursor: 'pointer',
            }}
          >
            {tr(lang, 'Все экраны')}
          </button>
          <button
            type="button"
            onClick={() => setEditPerScreen(true)}
            style={{
              border: `1px solid ${useScreenScope ? UI_BORDER : UI_BORDER_SOFT}`,
              background: useScreenScope ? UI_ACCENT_SOFT : UI_BG_INNER,
              color: useScreenScope ? UI_ACCENT : UI_MUTED,
              borderRadius: 8,
              padding: '5px 6px',
              fontSize: 11,
              fontWeight: useScreenScope ? 600 : 400,
              cursor: 'pointer',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={`${tr(lang, 'Только этот')}: ${contextLabel}`}
          >
            {contextLabel}
          </button>
        </div>
      </div>

      {/* Visibility Rules */}
      <div>
        <div style={sectionLabelStyle}>{tr(lang, 'Где показывать')}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          {VISIBILITY_ITEMS.map((item) => {
            const on = vis[item.key];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() =>
                  void update(widget.id, { visibility: { [item.key]: !on } })
                }
                style={{
                  border: `1px solid ${on ? UI_BORDER : UI_BORDER_SOFT}`,
                  background: on ? UI_ACCENT_SOFT : UI_BG_INNER,
                  color: on ? UI_ACCENT : UI_MUTED,
                  borderRadius: 8,
                  padding: '6px 8px',
                  fontSize: 11,
                  fontWeight: on ? 600 : 400,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span>{tr(lang, item.label)}</span>
                <span>{on ? '●' : '○'}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Anchor */}
      <div>
        <div style={sectionLabelStyle}>{tr(lang, 'Привязка (якорь)')}</div>
        <select
          value={effAnchor}
          onChange={(e) => {
            const nextAnchor = e.target.value as StandaloneWidgetAnchor;
            const prevEl = document.querySelector(
              `[data-sw-widget-id="${widget.id}"]`,
            ) as HTMLElement | null;
            const prevRect = prevEl?.getBoundingClientRect();
            const isPrevVisible =
              Boolean(prevRect) &&
              prevRect!.bottom > 0 &&
              prevRect!.top < window.innerHeight &&
              prevRect!.right > 0 &&
              prevRect!.left < window.innerWidth;

            const nextAlign: StandaloneWidgetAlign =
              nextAnchor === 'workspace' ? 'center' : nextAnchor === 'viewport' ? (t.align ?? 'left') : 'left';

            let nextX = 0;
            let nextY = nextAnchor === 'composer' || nextAnchor === 'home-composer' ? -Math.min(t.height, 140) : 24;

            if (isPrevVisible && prevRect) {
              const targetHost =
                nextAnchor === 'workspace'
                  ? (document.querySelector('.devx-main') as HTMLElement | null)
                  : nextAnchor === 'composer' || nextAnchor === 'home-composer'
                    ? (document.querySelector('.devx-pill-composer') as HTMLElement | null)
                    : null;
              const hostRect = targetHost?.getBoundingClientRect() ?? {
                left: 0,
                top: 0,
                width: window.innerWidth,
                height: window.innerHeight,
              };
              const relY = Math.round(prevRect.top - hostRect.top);
              const w = prevRect.width || t.width || 160;
              if (nextAlign === 'center') {
                nextX = Math.round(prevRect.left + w / 2 - (hostRect.left + hostRect.width / 2));
              } else if (nextAlign === 'right') {
                nextX = Math.round(hostRect.left + hostRect.width - (prevRect.left + w));
              } else {
                nextX = Math.round(prevRect.left - hostRect.left);
              }
              nextY = Math.max(-1200, Math.min(window.innerHeight, relY));
            }

            patchLayout({
              anchor: nextAnchor,
              transform: {
                align: nextAlign,
                x: nextX,
                y: nextY,
              },
            });
          }}
          style={inputStyle}
        >
          <option value="workspace">{tr(lang, 'Рабочая область (двигается с сайдбаром)')}</option>
          <option value="viewport">{tr(lang, 'Окно (фиксировано)')}</option>
          <option value="composer">{tr(lang, 'Панель ввода (чат / агент)')}</option>
          <option value="home-composer">{tr(lang, 'Панель ввода (новый чат)')}</option>
        </select>
      </div>

      {/* Alignment */}
      {supportsAlign && (
        <div>
          <div style={sectionLabelStyle}>{tr(lang, 'Выравнивание по горизонтали')}</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
            {(
              [
                { id: 'left', label: 'Слева', Icon: IconAlignLeft },
                { id: 'center', label: 'Центр', Icon: IconAlignCenter },
                { id: 'right', label: 'Справа', Icon: IconAlignRight },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = align === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    const el = document.querySelector(
                      `[data-sw-widget-id="${widget.id}"]`,
                    ) as HTMLElement | null;
                    const rect = el?.getBoundingClientRect();
                    const host =
                      effAnchor === 'workspace'
                        ? (document.querySelector('.devx-main') as HTMLElement | null)
                        : null;
                    const hostRect = host?.getBoundingClientRect() ?? {
                      left: 0,
                      width: window.innerWidth,
                    };
                    let nextX = 0;
                    if (rect && rect.width > 0) {
                      if (id === 'center') {
                        nextX = Math.round(rect.left + rect.width / 2 - (hostRect.left + hostRect.width / 2));
                      } else if (id === 'right') {
                        nextX = Math.round(hostRect.left + hostRect.width - (rect.left + rect.width));
                      } else {
                        nextX = Math.round(rect.left - hostRect.left);
                      }
                    }
                    patchLayout({ transform: { align: id, x: nextX } });
                  }}
                  style={{
                    border: `1px solid ${active ? UI_BORDER : UI_BORDER_SOFT}`,
                    background: active ? UI_ACCENT_SOFT : UI_BG_INNER,
                    color: active ? UI_ACCENT : UI_MUTED,
                    borderRadius: 8,
                    padding: '5px 4px',
                    fontSize: 11,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 4,
                  }}
                >
                  <Icon size={12} />
                  {tr(lang, label)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Lock + Layer */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <button
          type="button"
          onClick={() => void update(widget.id, { locked: !widget.locked })}
          style={{
            border: `1px solid ${widget.locked ? UI_BORDER : UI_BORDER_SOFT}`,
            background: widget.locked ? UI_ACCENT_SOFT : UI_BG_INNER,
            color: widget.locked ? UI_ACCENT : UI_TEXT,
            borderRadius: 8,
            padding: '6px 8px',
            fontSize: 11,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 5,
          }}
        >
          {widget.locked ? <IconLock size={13} /> : <IconLockOpen size={13} />}
          {widget.locked ? tr(lang, 'Закреплён') : tr(lang, 'Закрепить')}
        </button>
        <button
          type="button"
          onClick={() =>
            patchLayout({
              transform: { zLayer: t.zLayer === 'front' ? 'back' : 'front' },
            })
          }
          style={{
            border: `1px solid ${UI_BORDER_SOFT}`,
            background: UI_BG_INNER,
            color: UI_TEXT,
            borderRadius: 8,
            padding: '6px 8px',
            fontSize: 11,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 5,
          }}
        >
          <IconLayersIntersect size={13} />
          {t.zLayer === 'front' ? tr(lang, 'Спереди') : tr(lang, 'Сзади')}
        </button>
      </div>

      {/* Cursor Tracking toggle */}
      <button
        type="button"
        onClick={() => void update(widget.id, { trackCursor: !widget.trackCursor })}
        style={{
          border: `1px solid ${widget.trackCursor ? UI_BORDER : UI_BORDER_SOFT}`,
          background: widget.trackCursor ? UI_ACCENT_SOFT : UI_BG_INNER,
          color: widget.trackCursor ? UI_ACCENT : UI_TEXT,
          borderRadius: 8,
          padding: '6px 8px',
          fontSize: 11,
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <span>{tr(lang, 'Следить за курсором')}</span>
        <span>{widget.trackCursor ? '●' : '○'}</span>
      </button>

      {/* Exact Coordinates & Size */}
      <div>
        <div style={sectionLabelStyle}>{tr(lang, 'Позиция и размер (px)')}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <label style={{ fontSize: 11, color: UI_MUTED }}>
            X
            <input
              type="number"
              value={t.x}
              onChange={(e) => patchNum('x', e.target.value)}
              style={numInputStyle}
            />
          </label>
          <label style={{ fontSize: 11, color: UI_MUTED }}>
            Y
            <input
              type="number"
              value={t.y}
              onChange={(e) => patchNum('y', e.target.value)}
              style={numInputStyle}
            />
          </label>
          <label style={{ fontSize: 11, color: UI_MUTED }}>
            {tr(lang, 'Ширина (0 = 100%)')}
            <input
              type="number"
              min={0}
              max={2600}
              value={t.width ?? 0}
              onChange={(e) => patchNum('width', e.target.value)}
              style={numInputStyle}
            />
          </label>
          <label style={{ fontSize: 11, color: UI_MUTED }}>
            {tr(lang, 'Высота')}
            <input
              type="number"
              min={8}
              max={1600}
              value={t.height}
              onChange={(e) => patchNum('height', e.target.value)}
              style={numInputStyle}
            />
          </label>
        </div>
      </div>

      {/* Sliders: Opacity, Rotate, Hue/Brightness/Saturation/Blur */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={sectionLabelStyle}>{tr(lang, 'Эффекты и цвет')}</span>
          <button
            type="button"
            onClick={() =>
              patchLayout({
                transform: { rotate: 0, hueRotate: 0, brightness: 1, saturate: 1, blur: 0 },
              })
            }
            style={{
              border: 'none',
              background: 'transparent',
              color: UI_ACCENT,
              fontSize: 10,
              cursor: 'pointer',
              padding: 0,
            }}
          >
            {tr(lang, 'Сбросить')}
          </button>
        </div>

        <label style={{ fontSize: 11, color: UI_MUTED, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span>{tr(lang, 'Прозрачность')}: {Math.round(t.opacity * 100)}%</span>
          <input
            type="range"
            className="devx-sw-slider"
            min={0.05}
            max={1}
            step={0.05}
            value={t.opacity}
            onChange={(e) => patchLayout({ transform: { opacity: Number(e.target.value) } })}
            style={sliderTrackBg(t.opacity, 0.05, 1)}
          />
        </label>

        <label style={{ fontSize: 11, color: UI_MUTED, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span>{tr(lang, 'Поворот')}: {t.rotate ?? 0}°</span>
          <input
            type="range"
            className="devx-sw-slider"
            min={-180}
            max={180}
            step={1}
            value={t.rotate ?? 0}
            onChange={(e) => patchLayout({ transform: { rotate: Number(e.target.value) } })}
            style={sliderTrackBg(t.rotate ?? 0, -180, 180)}
          />
        </label>

        <label style={{ fontSize: 11, color: UI_MUTED, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span>{tr(lang, 'Оттенок (под тему)')}: {t.hueRotate ?? 0}°</span>
          <input
            type="range"
            className="devx-sw-slider"
            min={-180}
            max={180}
            step={5}
            value={t.hueRotate ?? 0}
            onChange={(e) => patchLayout({ transform: { hueRotate: Number(e.target.value) } })}
            style={sliderTrackBg(t.hueRotate ?? 0, -180, 180)}
          />
        </label>

        <label style={{ fontSize: 11, color: UI_MUTED, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span>{tr(lang, 'Яркость')}: {Math.round((t.brightness ?? 1) * 100)}%</span>
          <input
            type="range"
            className="devx-sw-slider"
            min={0.2}
            max={2}
            step={0.05}
            value={t.brightness ?? 1}
            onChange={(e) => patchLayout({ transform: { brightness: Number(e.target.value) } })}
            style={sliderTrackBg(t.brightness ?? 1, 0.2, 2)}
          />
        </label>

        <label style={{ fontSize: 11, color: UI_MUTED, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span>{tr(lang, 'Насыщенность')}: {Math.round((t.saturate ?? 1) * 100)}%</span>
          <input
            type="range"
            className="devx-sw-slider"
            min={0}
            max={2.5}
            step={0.05}
            value={t.saturate ?? 1}
            onChange={(e) => patchLayout({ transform: { saturate: Number(e.target.value) } })}
            style={sliderTrackBg(t.saturate ?? 1, 0, 2.5)}
          />
        </label>

        <label style={{ fontSize: 11, color: UI_MUTED, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span>{tr(lang, 'Размытие')}: {t.blur ?? 0}px</span>
          <input
            type="range"
            className="devx-sw-slider"
            min={0}
            max={16}
            step={0.5}
            value={t.blur ?? 0}
            onChange={(e) => patchLayout({ transform: { blur: Number(e.target.value) } })}
            style={sliderTrackBg(t.blur ?? 0, 0, 16)}
          />
        </label>
      </div>

      {/* Kind-specific options */}
      {(widget.kind === 'svg' || widget.kind === 'image') && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <select
            value={widget.fit ?? 'contain'}
            onChange={(e) => void update(widget.id, { fit: e.target.value as any })}
            style={{ ...inputStyle, flex: 1 }}
          >
            <option value="contain">{tr(lang, 'Вписать (contain)')}</option>
            <option value="cover">{tr(lang, 'Заполнить (cover)')}</option>
            <option value="fill">{tr(lang, 'Растянуть (fill)')}</option>
          </select>
          <button
            type="button"
            title={tr(lang, 'Пиксельный рендер')}
            onClick={() =>
              void update(widget.id, {
                rendering: widget.rendering === 'pixelated' ? 'auto' : 'pixelated',
              })
            }
            style={{
              border: `1px solid ${widget.rendering === 'pixelated' ? UI_BORDER : UI_BORDER_SOFT}`,
              background: widget.rendering === 'pixelated' ? UI_ACCENT_SOFT : UI_BG_INNER,
              color: widget.rendering === 'pixelated' ? UI_ACCENT : UI_MUTED,
              borderRadius: 8,
              padding: '5px 8px',
              fontSize: 11,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            PX
          </button>
        </div>
      )}

      {widget.kind === 'particles' && (
        <div style={{ display: 'flex', gap: 6 }}>
          <select
            value={widget.fx ?? 'snowfall'}
            onChange={(e) => void update(widget.id, { fx: e.target.value as StandaloneWidgetFx })}
            style={{ ...inputStyle, flex: 1 }}
          >
            {FX_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {tr(lang, o.label)}
              </option>
            ))}
          </select>
          <input
            type="color"
            title={tr(lang, 'Цвет частиц')}
            value={widget.tint?.startsWith('#') ? widget.tint : '#e0f2fe'}
            onChange={(e) => void update(widget.id, { tint: e.target.value })}
            style={{ width: 32, height: 28, border: 'none', background: 'transparent', cursor: 'pointer' }}
          />
        </div>
      )}

      {widget.kind === 'badge' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              placeholder={tr(lang, 'Иконка')}
              value={widget.icon ?? ''}
              onChange={(e) => void update(widget.id, { icon: e.target.value })}
              style={{ ...inputStyle, width: 52 }}
            />
            <input
              type="text"
              placeholder={tr(lang, 'Текст')}
              value={widget.text ?? ''}
              onChange={(e) => void update(widget.id, { text: e.target.value })}
              style={{ ...inputStyle, flex: 1 }}
            />
          </div>
          <label style={{ fontSize: 11, color: UI_MUTED, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span>{tr(lang, 'Цвет рамки')}</span>
            <input
              type="color"
              value={widget.accentColor?.startsWith('#') ? widget.accentColor : '#8ab4ff'}
              onChange={(e) => void update(widget.id, { accentColor: e.target.value })}
              style={{ width: 36, height: 24, border: 'none', background: 'transparent', cursor: 'pointer' }}
            />
          </label>
        </div>
      )}

      {/* Actions */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 'auto', paddingTop: 6, borderTop: `1px solid ${UI_BORDER_SOFT}` }}>
        <button
          type="button"
          onClick={() => void duplicate(widget.id)}
          style={{
            border: `1px solid ${UI_BORDER_SOFT}`,
            background: UI_BG_INNER,
            color: UI_TEXT,
            borderRadius: 8,
            padding: '6px 8px',
            fontSize: 11,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
          }}
        >
          <IconCopy size={12} />
          {tr(lang, 'Копия')}
        </button>
        <button
          type="button"
          onClick={() => void toggle(widget.id, !widget.enabled)}
          style={{
            border: `1px solid ${UI_BORDER_SOFT}`,
            background: UI_BG_INNER,
            color: UI_TEXT,
            borderRadius: 8,
            padding: '6px 8px',
            fontSize: 11,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
          }}
        >
          {widget.enabled ? <IconEyeOff size={12} /> : <IconEye size={12} />}
          {widget.enabled ? tr(lang, 'Скрыть') : tr(lang, 'Показать')}
        </button>
        <button
          type="button"
          onClick={() => void exportWidget(widget.id)}
          style={{
            border: `1px solid ${UI_BORDER_SOFT}`,
            background: UI_BG_INNER,
            color: UI_TEXT,
            borderRadius: 8,
            padding: '6px 8px',
            fontSize: 11,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
          }}
        >
          <IconDownload size={12} />
          {tr(lang, 'Экспорт')}
        </button>
        <button
          type="button"
          onClick={() => void remove(widget.id)}
          style={{
            border: `1px solid color-mix(in srgb, ${UI_DANGER} 45%, transparent)`,
            background: `color-mix(in srgb, ${UI_DANGER} 16%, transparent)`,
            color: UI_DANGER,
            borderRadius: 8,
            padding: '6px 8px',
            fontSize: 11,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
          }}
        >
          <IconTrash size={12} />
          {tr(lang, 'Удалить')}
        </button>
      </div>
    </aside>
  );
});

/**
 * Rendered inside `.devx-pill-composer` when Edit Mode is active.
 * Lets the user visually drag the left/right/top edges to stretch/shrink
 * the prompt composer width and minimum height directly on screen.
 */
export const ComposerResizeHandles = memo(function ComposerResizeHandles({
  isHome = false,
}: {
  isHome?: boolean;
}) {
  const lang = useAppLang();
  const editMode = useStandaloneWidgetStore((s) => s.editMode);
  const layout = useWorkspaceThemeStore((s) => s.config.layout);
  const patchTheme = useWorkspaceThemeStore((s) => s.patch);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    dir: 'left' | 'right' | 'top';
    pointerId: number;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);
  const [badge, setBadge] = useState<string | null>(null);

  if (!editMode) return null;

  const startResize = (dir: 'left' | 'right' | 'top', e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const composer = hostRef.current?.closest('.devx-pill-composer') as HTMLElement | null;
    const rect = composer?.getBoundingClientRect();
    const startW = Math.round(
      rect?.width ?? (isHome ? layout?.homeComposerMaxWidthPx : layout?.composerMaxWidthPx) ?? 720,
    );
    const startH = Math.round(rect?.height ?? layout?.composerMinHeightPx ?? 64);
    dragRef.current = {
      dir,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startW,
      startH,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setBadge(`${startW} × ${startH} px`);
  };

  const onMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const root = document.documentElement;
    if (d.dir === 'top') {
      const nextH = Math.max(44, Math.min(220, Math.round(d.startH - (e.clientY - d.startY))));
      root.style.setProperty('--devx-composer-min-height', `${nextH}px`);
      root.setAttribute('data-ws-composer-height', '1');
      setBadge(`${tr(lang, 'В')}: ${nextH} px`);
      return;
    }
    const delta = d.dir === 'right' ? e.clientX - d.startX : d.startX - e.clientX;
    const nextW = Math.max(420, Math.min(1280, Math.round(d.startW + delta * 2)));
    const cssVar = isHome ? '--devx-home-composer-max-width' : '--devx-composer-max-width';
    const attr = isHome ? 'data-ws-home-composer-width' : 'data-ws-composer-width';
    root.style.setProperty(cssVar, `${nextW}px`);
    root.setAttribute(attr, '1');
    setBadge(`${tr(lang, 'Ш')}: ${nextW} px`);
  };

  const onUp = (e: React.PointerEvent<HTMLSpanElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    const root = document.documentElement;
    if (d.dir === 'top') {
      const val = parseInt(root.style.getPropertyValue('--devx-composer-min-height'), 10);
      if (Number.isFinite(val)) {
        void patchTheme({ layout: { composerMinHeightPx: val } }, 'Высота панели ввода');
      }
    } else {
      const cssVar = isHome ? '--devx-home-composer-max-width' : '--devx-composer-max-width';
      const val = parseInt(root.style.getPropertyValue(cssVar), 10);
      if (Number.isFinite(val)) {
        void patchTheme(
          {
            layout: isHome ? { homeComposerMaxWidthPx: val } : { composerMaxWidthPx: val },
          },
          'Ширина панели ввода',
        );
      }
    }
    setBadge(null);
  };

  const barBase: React.CSSProperties = {
    position: 'absolute',
    background: UI_ACCENT,
    borderRadius: 999,
    pointerEvents: 'auto',
    touchAction: 'none',
    zIndex: 8850,
    boxShadow: `0 0 8px color-mix(in srgb, ${UI_ACCENT} 55%, transparent)`,
  };

  return (
    <div
      ref={hostRef}
      className="devx-composer-resize-host devx-edit-outline-anim"
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        border: `1.5px dashed color-mix(in srgb, ${UI_ACCENT} 62%, transparent)`,
        borderRadius: 'inherit',
        zIndex: 8840,
      }}
    >
      <span
        className="devx-edit-handle-anim"
        title={tr(lang, 'Потяните, чтобы изменить ширину панели ввода')}
        onPointerDown={(e) => startResize('left', e)}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        style={{
          ...barBase,
          left: -7,
          top: '50%',
          marginTop: -18,
          width: 6,
          height: 36,
          cursor: 'ew-resize',
        }}
      />
      <span
        className="devx-edit-handle-anim"
        title={tr(lang, 'Потяните, чтобы изменить ширину панели ввода')}
        onPointerDown={(e) => startResize('right', e)}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        style={{
          ...barBase,
          right: -7,
          top: '50%',
          marginTop: -18,
          width: 6,
          height: 36,
          cursor: 'ew-resize',
        }}
      />
      <span
        className="devx-edit-handle-anim"
        title={tr(lang, 'Потяните, чтобы изменить высоту панели ввода')}
        onPointerDown={(e) => startResize('top', e)}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        style={{
          ...barBase,
          top: -7,
          left: '50%',
          marginLeft: -24,
          width: 48,
          height: 6,
          cursor: 'ns-resize',
        }}
      />
      {badge && (
        <span
          style={{
            position: 'absolute',
            top: -32,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '2px 8px',
            borderRadius: 999,
            background: UI_ACCENT,
            color: UI_ON_ACCENT,
            fontSize: 11,
            fontWeight: 600,
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
            zIndex: 9200,
          }}
        >
          {badge}
        </span>
      )}
    </div>
  );
});

/**
 * Floating top toolbar + Inspector displayed while Layout Edit Mode (`Ctrl+Shift+E`) is active.
 */
export const LayoutEditBar = memo(function LayoutEditBar() {
  const lang = useAppLang();
  const editMode = useStandaloneWidgetStore((s) => s.editMode);
  const widgets = useStandaloneWidgetStore((s) => s.widgets);
  const resolvedAssets = useStandaloneWidgetStore((s) => s.resolvedAssets);
  const selectedId = useStandaloneWidgetStore((s) => s.selectedId);
  const setEditMode = useStandaloneWidgetStore((s) => s.setEditMode);
  const select = useStandaloneWidgetStore((s) => s.select);
  const setInspectorOpen = useStandaloneWidgetStore((s) => s.setInspectorOpen);
  const toggleWidget = useStandaloneWidgetStore((s) => s.toggle);
  const importWidget = useStandaloneWidgetStore((s) => s.importWidget);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [rendered, setRendered] = useState(editMode);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [menuOpen]);

  useEffect(() => {
    if (editMode) {
      setRendered(true);
      setClosing(false);
      return;
    }
    setMenuOpen(false);
    if (!rendered) return;
    setClosing(true);
    const t = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, 180);
    return () => window.clearTimeout(t);
  }, [editMode, rendered]);

  useEffect(() => {
    if (!editMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (menuOpen) setMenuOpen(false);
        else setEditMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editMode, menuOpen, setEditMode]);

  if (!rendered) return null;

  return (
    <>
      <div
        ref={menuRef}
        role="toolbar"
        className={`devx-edit-bar-anim${closing ? ' closing' : ''}`}
        aria-label={tr(lang, 'Режим правки виджетов и панели ввода')}
        style={{
          position: 'fixed',
          top: 14,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 9900,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px 6px 14px',
          borderRadius: 999,
          background: UI_BG,
          border: `1px solid ${UI_BORDER}`,
          color: UI_TEXT,
          fontSize: 12,
          boxShadow: '0 10px 28px rgba(0,0,0,0.48)',
          backdropFilter: 'blur(14px)',
          maxWidth: 'calc(100vw - 32px)',
        }}
      >
        <span style={{ fontWeight: 600, color: UI_ACCENT, whiteSpace: 'nowrap' }}>
          {tr(lang, 'Режим правки')}
        </span>

        {/* Compact Widgets Dropdown */}
        <div style={{ position: 'relative' }}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            style={{
              border: `1px solid ${menuOpen ? UI_BORDER : UI_BORDER_SOFT}`,
              background: menuOpen ? UI_ACCENT_SOFT : UI_BG_INNER,
              color: menuOpen ? UI_ACCENT : UI_TEXT,
              borderRadius: 999,
              padding: '3px 10px',
              fontSize: 11,
              fontWeight: 500,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              whiteSpace: 'nowrap',
            }}
          >
            <span>{tr(lang, 'Виджеты')}</span>
            <span style={{ color: UI_MUTED, fontVariantNumeric: 'tabular-nums' }}>
              {widgets.length}
            </span>
            <IconChevronDown
              size={12}
              style={{
                transform: menuOpen ? 'rotate(180deg)' : 'none',
                transition: 'transform 160ms ease',
              }}
            />
          </button>

          {menuOpen && (
            <div
              className="devx-edit-panel-anim"
              style={{
                position: 'absolute',
                top: 'calc(100% + 10px)',
                left: '50%',
                marginLeft: -150,
                width: 300,
                maxHeight: 'min(420px, calc(100vh - 96px))',
                overflowY: 'auto',
                padding: 6,
                borderRadius: 14,
                background: UI_BG,
                border: `1px solid ${UI_BORDER}`,
                boxShadow: '0 16px 40px rgba(0, 0, 0, 0.55)',
                backdropFilter: 'blur(16px)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                zIndex: 9950,
              }}
            >
              {widgets.length === 0 ? (
                <div style={{ padding: '14px 10px', textAlign: 'center', color: UI_MUTED, fontSize: 11 }}>
                  {tr(lang, 'Нет виджетов')}
                </div>
              ) : (
                widgets.map((w) => {
                  const isSel = selectedId === w.id;
                  const thumb = w.asset ? resolvedAssets[w.asset] : undefined;
                  return (
                    <div
                      key={w.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '6px 8px',
                        borderRadius: 10,
                        border: `1px solid ${isSel ? UI_BORDER : 'transparent'}`,
                        background: isSel
                          ? UI_ACCENT_SOFT
                          : 'color-mix(in srgb, var(--devx-text, #fff) 4%, transparent)',
                        opacity: w.enabled ? 1 : 0.62,
                      }}
                    >
                      <div
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: 7,
                          background: UI_BG_INNER,
                          border: `1px solid ${UI_BORDER_SOFT}`,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          overflow: 'hidden',
                          flexShrink: 0,
                          fontSize: 13,
                        }}
                      >
                        {thumb ? (
                          <img
                            src={thumb}
                            alt=""
                            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                          />
                        ) : w.kind === 'particles' ? (
                          '❄'
                        ) : w.kind === 'badge' ? (
                          w.icon || '🏷'
                        ) : (
                          '◈'
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          select(w.id);
                          setInspectorOpen(true);
                          setMenuOpen(false);
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          textAlign: 'left',
                          border: 'none',
                          background: 'transparent',
                          color: UI_TEXT,
                          cursor: 'pointer',
                          padding: 0,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 1,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 500,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {w.name}
                        </span>
                        <span style={{ fontSize: 10, color: UI_MUTED, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {tr(lang, ANCHOR_LABELS[w.anchor] || w.anchor)}
                          {w.locked && <IconLock size={9} />}
                          {w.trackCursor && ' · ✦'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleWidget(w.id)}
                        title={w.enabled ? `${tr(lang, 'Скрыть')} «${w.name}»` : `${tr(lang, 'Показать')} «${w.name}»`}
                        style={{
                          border: `1px solid ${UI_BORDER_SOFT}`,
                          background: UI_BG_INNER,
                          color: w.enabled ? UI_ACCENT : UI_MUTED,
                          borderRadius: 7,
                          width: 26,
                          height: 26,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {w.enabled ? <IconEye size={13} /> : <IconEyeOff size={13} />}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          style={{
            border: `1px solid ${UI_BORDER_SOFT}`,
            background: UI_BG_INNER,
            color: UI_TEXT,
            borderRadius: 999,
            padding: '3px 9px',
            fontSize: 11,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <IconUpload size={12} />
          {tr(lang, 'Импорт')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importWidget(f);
            e.target.value = '';
          }}
        />

        <button
          type="button"
          onClick={() => setEditMode(false)}
          style={{
            border: `1px solid ${UI_ACCENT}`,
            background: UI_ACCENT,
            color: UI_ON_ACCENT,
            borderRadius: 999,
            padding: '3px 11px',
            fontSize: 11,
            fontWeight: 600,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <IconCheck size={12} />
          {tr(lang, 'Готово')}
        </button>
      </div>

      <WidgetInspectorPanel />
    </>
  );
});

export { ANCHOR_LABELS };
