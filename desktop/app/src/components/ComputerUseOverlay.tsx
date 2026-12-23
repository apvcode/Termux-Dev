import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { IconPlayerPause, IconPlayerPlay, IconPlayerStop, IconX } from '@tabler/icons-react';
import {
  type ComputerUseLiveState,
  dismissComputerUseOverlay,
  getComputerUseState,
  pauseComputerUse,
  resumeComputerUse,
  stopComputerUse,
} from '../api/computerUse';
import { tr, useAppLang } from '../i18n';

export function ComputerUseOverlay() {
  const lang = useAppLang();
  const [state, setState] = useState<ComputerUseLiveState>({
    active: false,
    paused: false,
    action: 'idle',
    detail: 'Computer Use',
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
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

  const label = state.paused
    ? tr(lang, 'Пауза')
    : state.detail || (state.action === 'idle' ? tr(lang, 'Активен') : state.action);

  return (
    <div
      onPointerDown={handleDrag}
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'transparent',
        boxSizing: 'border-box',
        padding: 4,
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      <div
        role="region"
        aria-label="Computer Use"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          maxWidth: '100%',
          padding: '6px 12px',
          borderRadius: 999,
          background: 'rgba(20, 20, 22, 0.94)',
          border: '1px solid rgba(255, 255, 255, 0.14)',
          color: '#f4f4f5',
          fontSize: 12,
          fontFamily: 'system-ui, -apple-system, sans-serif',
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.55)',
          cursor: 'grab',
        }}
      >
        <span
          aria-hidden="true"
          style={{
            width: 7,
            height: 7,
            borderRadius: '50%',
            flexShrink: 0,
            background: state.paused ? '#d4d4d8' : state.active ? '#f4f4f5' : '#71717a',
          }}
        />
        <span
          title={label}
          style={{
            maxWidth: 190,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontWeight: 500,
          }}
        >
          {label}
        </span>
        {state.paused ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction(resumeComputerUse)}
            title={tr(lang, 'Продолжить')}
            style={{
              border: '1px solid rgba(255, 255, 255, 0.22)',
              background: 'rgba(255, 255, 255, 0.12)',
              color: '#f4f4f5',
              borderRadius: 999,
              padding: '3px 9px',
              fontSize: 11,
              cursor: busy ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              flexShrink: 0,
            }}
          >
            <IconPlayerPlay size={12} />
            {tr(lang, 'Старт')}
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction(pauseComputerUse)}
            title={tr(lang, 'Пауза')}
            style={{
              border: '1px solid rgba(229, 184, 50, 0.45)',
              background: 'rgba(133, 107, 29, 0.28)',
              color: '#fef08a',
              borderRadius: 999,
              padding: '3px 9px',
              fontSize: 11,
              cursor: busy ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              flexShrink: 0,
            }}
          >
            <IconPlayerPause size={12} />
            {tr(lang, 'Пауза')}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void runAction(stopComputerUse)}
          title={tr(lang, 'Стоп')}
          style={{
            border: '1px solid rgba(220, 38, 38, 0.5)',
            background: 'rgba(127, 29, 29, 0.45)',
            color: '#fecaca',
            borderRadius: 999,
            padding: '3px 9px',
            fontSize: 11,
            cursor: busy ? 'wait' : 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            flexShrink: 0,
          }}
        >
          <IconPlayerStop size={12} />
          {tr(lang, 'Стоп')}
        </button>
        <button
          type="button"
          onClick={() => void runAction(dismissComputerUseOverlay)}
          aria-label={tr(lang, 'Скрыть')}
          title={tr(lang, 'Скрыть')}
          style={{
            border: 'none',
            background: 'transparent',
            color: '#a1a1aa',
            cursor: 'pointer',
            padding: 2,
            display: 'inline-flex',
            flexShrink: 0,
          }}
        >
          <IconX size={13} />
        </button>
      </div>
    </div>
  );
}
