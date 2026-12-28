import { type CSSProperties, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { IconPinnedOff, IconPlayerPause, IconPlayerPlay, IconPlayerStop, IconX } from '@tabler/icons-react';
import {
  type ComputerUseLiveState,
  dismissComputerUseOverlay,
  getComputerUseState,
  pauseComputerUse,
  resumeComputerUse,
  setComputerUseOverlayPinned,
  stopComputerUse,
} from '../api/computerUse';
import { type LangId, tr, useAppLang } from '../i18n';

function formatCuLabel(
  detail: string | undefined,
  action: string,
  paused: boolean,
  lang: LangId,
): string {
  if (paused) return tr(lang, 'Пауза');
  const d = (detail ?? '').trim();
  if (d && !/^0x[0-9a-f]+$/i.test(d)) return d;
  const a = (action ?? '').trim();
  if (a && a !== 'idle' && !/^0x[0-9a-f]+$/i.test(a)) return a;
  return tr(lang, 'Активен');
}

const baseButtonStyle: CSSProperties = {
  appearance: 'none',
  WebkitAppearance: 'none',
  boxShadow: 'none',
  outline: 'none',
  margin: 0,
  height: 24,
  borderRadius: 7,
  fontSize: 11.5,
  fontWeight: 500,
  fontFamily: 'system-ui, -apple-system, sans-serif',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 4,
  flexShrink: 0,
  lineHeight: 1,
  whiteSpace: 'nowrap',
  transition: 'background 120ms ease, border-color 120ms ease, color 120ms ease',
};

export function ComputerUseOverlay() {
  const lang = useAppLang();
  const [state, setState] = useState<ComputerUseLiveState>({
    active: false,
    paused: false,
    action: 'idle',
    detail: 'Computer Use',
  });
  const [busy, setBusy] = useState(false);
  const [hovered, setHovered] = useState<'pause' | 'stop' | 'unpin' | 'close' | null>(null);

  useEffect(() => {
    const isLinux = /linux/i.test(navigator.platform || navigator.userAgent || '');
    const bg = isLinux ? '#141416' : 'transparent';
    document.documentElement.style.background = bg;
    document.body.style.background = bg;
    const rootEl = document.getElementById('root');
    if (rootEl) rootEl.style.background = bg;
    document.body.style.margin = '0';
    document.body.style.overflow = 'hidden';

    let disposed = false;
    let unlisten: (() => void) | null = null;

    void getComputerUseState().then((s) => {
      if (!disposed && s) {
        setState(s);
      }
    });

    void listen<ComputerUseLiveState>('desktop://computer-use-state', (ev) => {
      if (!disposed && ev.payload) {
        setState(ev.payload);
      }
    })
      .then((u) => {
        if (disposed) {
          u();
          return;
        }
        unlisten = u;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement)?.closest('button')) return;
    void getCurrentWindow().startDragging().catch(() => {});
  };

  const runAction = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      console.warn('[cu-overlay] action failed:', err);
    } finally {
      setBusy(false);
    }
  };

  const label = formatCuLabel(state.detail, state.action, state.paused, lang);

  return (
    <div
      role="region"
      aria-label="Computer Use"
      onPointerDown={handleDrag}
      style={{
        width: '100vw',
        height: '100vh',
        boxSizing: 'border-box',
        background: '#141416',
        border: '1px solid rgba(255, 255, 255, 0.09)',
        borderRadius: 10,
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '0 8px 0 12px',
        color: '#e4e4e7',
        fontSize: 12.5,
        fontFamily: 'system-ui, -apple-system, sans-serif',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        cursor: 'grab',
        overflow: 'hidden',
      }}
    >
      <span
        title={label}
        style={{
          flex: 1,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          fontWeight: 500,
          color: '#e4e4e7',
        }}
      >
        {label}
      </span>

      <span
        aria-hidden="true"
        style={{
          width: 1,
          height: 16,
          background: 'rgba(255, 255, 255, 0.09)',
          flexShrink: 0,
          marginRight: 2,
        }}
      />

      {state.paused ? (
        <button
          type="button"
          disabled={busy}
          onMouseEnter={() => setHovered('pause')}
          onMouseLeave={() => setHovered((h) => (h === 'pause' ? null : h))}
          onClick={() => void runAction(resumeComputerUse)}
          title={tr(lang, 'Продолжить')}
          style={{
            ...baseButtonStyle,
            padding: '0 9px',
            background: hovered === 'pause' ? 'rgba(255, 255, 255, 0.13)' : 'rgba(255, 255, 255, 0.06)',
            border: '1px solid rgba(255, 255, 255, 0.09)',
            color: '#e4e4e7',
            cursor: busy ? 'wait' : 'pointer',
            opacity: busy ? 0.55 : 1,
          }}
        >
          <IconPlayerPlay size={12} />
          {tr(lang, 'Старт')}
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onMouseEnter={() => setHovered('pause')}
          onMouseLeave={() => setHovered((h) => (h === 'pause' ? null : h))}
          onClick={() => void runAction(pauseComputerUse)}
          title={tr(lang, 'Пауза')}
          style={{
            ...baseButtonStyle,
            padding: '0 9px',
            background: hovered === 'pause' ? 'rgba(255, 255, 255, 0.13)' : 'rgba(255, 255, 255, 0.06)',
            border: '1px solid rgba(255, 255, 255, 0.09)',
            color: '#e4e4e7',
            cursor: busy ? 'wait' : 'pointer',
            opacity: busy ? 0.55 : 1,
          }}
        >
          <IconPlayerPause size={12} />
          {tr(lang, 'Пауза')}
        </button>
      )}

      <button
        type="button"
        disabled={busy}
        onMouseEnter={() => setHovered('stop')}
        onMouseLeave={() => setHovered((h) => (h === 'stop' ? null : h))}
        onClick={() => void runAction(stopComputerUse)}
        title={tr(lang, 'Стоп')}
        style={{
          ...baseButtonStyle,
          padding: '0 9px',
          background: hovered === 'stop' ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.13)',
          border: '1px solid rgba(255, 255, 255, 0.15)',
          color: '#ffffff',
          cursor: busy ? 'wait' : 'pointer',
          opacity: busy ? 0.55 : 1,
        }}
      >
        <IconPlayerStop size={12} />
        {tr(lang, 'Стоп')}
      </button>

      <button
        type="button"
        disabled={busy}
        onMouseEnter={() => setHovered('unpin')}
        onMouseLeave={() => setHovered((h) => (h === 'unpin' ? null : h))}
        onClick={() => void runAction(() => setComputerUseOverlayPinned(false))}
        aria-label={tr(lang, 'Открепить (вернуть в приложение)')}
        title={tr(lang, 'Открепить (вернуть в приложение)')}
        style={{
          ...baseButtonStyle,
          width: 24,
          padding: 0,
          background: hovered === 'unpin' ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
          border: 'none',
          color: hovered === 'unpin' ? '#e4e4e7' : '#a1a1aa',
          cursor: busy ? 'wait' : 'pointer',
        }}
      >
        <IconPinnedOff size={13} />
      </button>

      <button
        type="button"
        onMouseEnter={() => setHovered('close')}
        onMouseLeave={() => setHovered((h) => (h === 'close' ? null : h))}
        onClick={() => void runAction(dismissComputerUseOverlay)}
        aria-label={tr(lang, 'Скрыть')}
        title={tr(lang, 'Скрыть')}
        style={{
          ...baseButtonStyle,
          width: 24,
          padding: 0,
          background: hovered === 'close' ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
          border: 'none',
          color: hovered === 'close' ? '#e4e4e7' : '#71717a',
          cursor: 'pointer',
        }}
      >
        <IconX size={13} />
      </button>
    </div>
  );
}
