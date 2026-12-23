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

export function ComputerUseOverlay() {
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
    ? 'Пауза'
    : state.detail || (state.action === 'idle' ? 'Активен' : state.action);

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
          background: 'rgba(20, 22, 30, 0.94)',
          border: state.paused
            ? '1px solid rgba(217, 169, 43, 0.7)'
            : '1px solid rgba(110, 130, 180, 0.45)',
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
            width: 8,
            height: 8,
            borderRadius: '50%',
            flexShrink: 0,
            background: state.paused ? '#e5b832' : state.active ? '#22c55e' : '#60a5fa',
            boxShadow: state.paused
              ? '0 0 6px rgba(229, 184, 50, 0.7)'
              : state.active
                ? '0 0 8px rgba(34, 197, 94, 0.8)'
                : '0 0 6px rgba(96, 165, 250, 0.6)',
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
            title="Продолжить"
            style={{
              border: '1px solid rgba(96, 165, 250, 0.45)',
              background: 'rgba(37, 99, 235, 0.25)',
              color: '#dbeafe',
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
            Старт
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction(pauseComputerUse)}
            title="Пауза"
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
            Пауза
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void runAction(stopComputerUse)}
          title="Стоп"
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
          Стоп
        </button>
        <button
          type="button"
          onClick={() => void runAction(dismissComputerUseOverlay)}
          aria-label="Скрыть"
          title="Скрыть"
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
