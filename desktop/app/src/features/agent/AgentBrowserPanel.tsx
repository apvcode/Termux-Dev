import { type KeyboardEvent, type MouseEvent, type WheelEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  IconArrowLeft,
  IconArrowRight,
  IconCamera,
  IconCheck,
  IconDownload,
  IconExternalLink,
  IconHandStop,
  IconLock,
  IconMaximize,
  IconMinimize,
  IconPlayerStop,
  IconPlus,
  IconRefresh,
  IconRobot,
  IconTerminal2,
  IconVolume,
  IconVolumeOff,
  IconWorld,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { openExternalUrl, saveDataUrlWithDialog } from '../../api/saveFile';
import { tr, useAppLang } from '../../i18n';

export interface BrowserTabInfo {
  id: string;
  title: string;
  url: string;
  active: boolean;
}

export interface BrowserState {
  running: boolean;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  userControl: boolean;
  handoverReason: string | null;
  muted?: boolean;
  activeTabId: string | null;
  tabs: BrowserTabInfo[];
  viewport: { width: number; height: number };
  binary: string | null;
}

export interface BrowserFrameEvent {
  data: string;
  width: number;
  height: number;
  deviceWidth: number;
  deviceHeight: number;
  timestamp: number;
}

export interface BrowserActionEvent {
  kind: 'move' | 'click' | 'type' | 'key' | 'scroll';
  x: number;
  y: number;
  box?: { x: number; y: number; width: number; height: number };
  label?: string;
  timestamp: number;
}

interface RippleItem {
  id: number;
  leftPct: number;
  topPct: number;
  source: 'agent' | 'user';
}

interface ConsoleEntry {
  level: string;
  text: string;
  url?: string;
  timestamp: number;
}

interface NetworkEntry {
  requestId: string;
  url: string;
  method: string;
  status?: number;
  type?: string;
  error?: string;
  timestamp: number;
}

function getModifiers(ev: { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }): number {
  let m = 0;
  if (ev.altKey) m |= 1;
  if (ev.ctrlKey) m |= 2;
  if (ev.metaKey) m |= 4;
  if (ev.shiftKey) m |= 8;
  return m;
}

function faviconUrlFor(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname || u.hostname === 'localhost' || u.hostname === '127.0.0.1') return null;
    return `https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(u.hostname)}`;
  } catch {
    return null;
  }
}

function TabFavicon({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  const src = faviconUrlFor(url);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (!src || failed) return <IconWorld size={14} stroke={1.7} className="devx-browser-tab-ico" />;
  return (
    <img
      src={src}
      alt=""
      className="devx-browser-tab-favicon"
      onError={() => setFailed(true)}
    />
  );
}

export function AgentBrowserPanel({
  open,
  client,
  state,
  frame,
  lastAction,
  onStateChange,
  onClose,
}: {
  open: boolean;
  client: DesktopCoreClient;
  state: BrowserState | null;
  frame: BrowserFrameEvent | null;
  lastAction?: BrowserActionEvent | null;
  onStateChange: (next: BrowserState) => void;
  onClose: () => void;
}) {
  const lang = useAppLang();
  const [urlDraft, setUrlDraft] = useState(state?.url || 'https://www.google.com');
  const [editingUrl, setEditingUrl] = useState(false);
  const [panelWidth, setPanelWidth] = useState(640);
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedShot, setCopiedShot] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logsTab, setLogsTab] = useState<'console' | 'network'>('console');
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);
  const [networkLogs, setNetworkLogs] = useState<NetworkEntry[]>([]);

  // Interactive cursor & highlight overlay state
  const [agentVisible, setAgentVisible] = useState(false);
  const [agentClicking, setAgentClicking] = useState(false);
  const [ripples, setRipples] = useState<RippleItem[]>([]);
  const [userHover, setUserHover] = useState<{ x: number; y: number; active: boolean; pressed: boolean }>({
    x: 50,
    y: 50,
    active: false,
    pressed: false,
  });

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const lastMoveRef = useRef(0);
  const dragStartRef = useRef<{ x: number; width: number } | null>(null);
  const resizeTimerRef = useRef<number | null>(null);
  const rippleIdRef = useRef(1);
  const agentFadeRef = useRef<number | null>(null);

  const vw = frame?.deviceWidth || state?.viewport?.width || 1280;
  const vh = frame?.deviceHeight || state?.viewport?.height || 800;

  const pushRipple = useCallback((leftPct: number, topPct: number, source: 'agent' | 'user') => {
    const id = rippleIdRef.current++;
    setRipples((prev) => [...prev.slice(-6), { id, leftPct, topPct, source }]);
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 460);
  }, []);

  // React to agent action telemetry (gliding cursor, focus box, click ripple)
  useEffect(() => {
    if (!lastAction || !open) return;
    setAgentVisible(true);
    if (agentFadeRef.current !== null) window.clearTimeout(agentFadeRef.current);
    agentFadeRef.current = window.setTimeout(() => {
      setAgentVisible(false);
      agentFadeRef.current = null;
    }, 4000);

    if (lastAction.kind === 'click') {
      const lx = Math.max(0, Math.min(100, (lastAction.x / Math.max(1, vw)) * 100));
      const ly = Math.max(0, Math.min(100, (lastAction.y / Math.max(1, vh)) * 100));
      pushRipple(lx, ly, 'agent');
      setAgentClicking(true);
      const clickTimer = window.setTimeout(() => setAgentClicking(false), 150);
      return () => {
        window.clearTimeout(clickTimer);
        if (agentFadeRef.current !== null) {
          window.clearTimeout(agentFadeRef.current);
          agentFadeRef.current = null;
        }
      };
    }
    return () => {
      if (agentFadeRef.current !== null) {
        window.clearTimeout(agentFadeRef.current);
        agentFadeRef.current = null;
      }
    };
  }, [lastAction, open, vw, vh, pushRipple]);

  useEffect(() => {
    if (!editingUrl && state?.url) {
      setUrlDraft(state.url);
    }
  }, [state?.url, editingUrl]);

  // Start/stop screencast with panel visibility
  useEffect(() => {
    if (!open) return;
    let active = true;
    void client
      .call<BrowserState>('browser.status', {})
      .then((st) => {
        if (!active || !st) return;
        onStateChange(st);
        if (st.running) {
          void client.call('browser.screencast.start', {}).catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      void client.call('browser.screencast.stop', {}).catch(() => {});
    };
  }, [open, client, onStateChange]);

  useEffect(() => {
    if (open && state?.running) {
      void client.call('browser.screencast.start', {}).catch(() => {});
    }
  }, [open, state?.running, client]);

  // Dynamically sync Chromium viewport to panel container size (zero black letterbox bars!)
  useEffect(() => {
    if (!open || !state?.running) return;
    const el = viewportRef.current;
    if (!el) return;

    const sendResize = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      if (w >= 320 && h >= 280) {
        void client.call<BrowserState>('browser.resize', { width: w, height: h }).catch(() => {});
      }
    };

    const scheduleResize = () => {
      if (resizeTimerRef.current !== null) window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = window.setTimeout(() => {
        resizeTimerRef.current = null;
        sendResize();
      }, 180);
    };

    const initialTimer = window.setTimeout(sendResize, 340); // after slide-in animation settles
    const ro = new ResizeObserver(scheduleResize);
    ro.observe(el);
    return () => {
      window.clearTimeout(initialTimer);
      ro.disconnect();
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current);
        resizeTimerRef.current = null;
      }
    };
  }, [open, state?.running, client, logsOpen, expanded]);

  // Refresh console/network when tray opens
  useEffect(() => {
    if (!open || !logsOpen || !state?.running) return;
    const load = () => {
      void client
        .call<{ entries?: ConsoleEntry[] }>('browser.console', { limit: 40 })
        .then((r) => setConsoleLogs(Array.isArray(r?.entries) ? r.entries : []))
        .catch(() => {});
      void client
        .call<{ entries?: NetworkEntry[] }>('browser.network', { limit: 40 })
        .then((r) => setNetworkLogs(Array.isArray(r?.entries) ? r.entries : []))
        .catch(() => {});
    };
    load();
    const timer = window.setInterval(load, 2000);
    return () => window.clearInterval(timer);
  }, [open, logsOpen, state?.running, client]);

  const mapCoords = useCallback(
    (e: MouseEvent<HTMLImageElement>) => {
      const el = imgRef.current;
      if (!el) return { x: 0, y: 0, leftPct: 50, topPct: 50 };
      const rect = el.getBoundingClientRect();
      const leftPct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
      const topPct = Math.max(0, Math.min(100, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100));
      return {
        x: (leftPct / 100) * vw,
        y: (topPct / 100) * vh,
        leftPct,
        topPct,
      };
    },
    [vw, vh],
  );

  const sendInput = useCallback(
    (payload: Record<string, any>) => {
      void client.call('browser.input', payload).catch(() => {});
    },
    [client],
  );

  const handleNavigate = async (targetUrl?: string) => {
    const raw = (targetUrl ?? urlDraft).trim();
    if (!raw) return;
    setBusy(true);
    setError(null);
    setEditingUrl(false);
    try {
      const next = await client.call<BrowserState>('browser.navigate', { url: raw });
      if (next) onStateChange(next);
      void client.call('browser.screencast.start', {}).catch(() => {});
    } catch (err: any) {
      setError(err?.message || tr(lang, 'Не удалось открыть страницу.'));
    } finally {
      setBusy(false);
    }
  };

  const handleControlToggle = async () => {
    const next = !(state?.userControl ?? false);
    try {
      const st = await client.call<BrowserState>('browser.control', { userControl: next });
      if (st) onStateChange(st);
    } catch {}
  };

  const handleMuteToggle = async () => {
    const next = !(state?.muted ?? false);
    try {
      const st = await client.call<BrowserState>('browser.mute', { muted: next });
      if (st) onStateChange(st);
    } catch {}
  };

  const handleSaveScreenshot = async () => {
    try {
      const shot = await client.call<{ dataUrl?: string }>('browser.screenshot', { fullPage: false });
      if (shot?.dataUrl) {
        const host = (() => {
          try {
            return new URL(state?.url || '').hostname.replace(/[^a-z0-9.-]/gi, '_') || 'page';
          } catch {
            return 'page';
          }
        })();
        await saveDataUrlWithDialog(shot.dataUrl, `devx-browser-${host}.jpg`);
      }
    } catch (err: any) {
      setError(err?.message || tr(lang, 'Не удалось сохранить скриншот.'));
    }
  };

  const handleCopyScreenshot = async () => {
    try {
      if (!navigator.clipboard?.write) {
        throw new Error(tr(lang, 'Буфер обмена недоступен.'));
      }
      const pngPromise = (async () => {
        const shot = await client.call<{ dataUrl?: string }>('browser.screenshot', { fullPage: false });
        if (!shot?.dataUrl) throw new Error(tr(lang, 'Не удалось скопировать скриншот.'));
        const resp = await fetch(shot.dataUrl);
        const blob = await resp.blob();
        const img = await createImageBitmap(blob);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0);
          const pngBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
          if (!pngBlob) throw new Error(tr(lang, 'Не удалось скопировать скриншот.'));
          return pngBlob;
        } finally {
          img.close();
        }
      })();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngPromise })]);
      setCopiedShot(true);
      window.setTimeout(() => setCopiedShot(false), 1600);
    } catch (err: any) {
      setError(err?.message || tr(lang, 'Не удалось скопировать скриншот.'));
    }
  };

  const handleCloseBrowser = async () => {
    setBusy(true);
    try {
      await client.call('browser.close', {});
      const st = await client.call<BrowserState>('browser.status', {});
      if (st) onStateChange(st);
    } catch {} finally {
      setBusy(false);
    }
  };

  const handleResizeStart = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    setExpanded(false);
    setDragging(true);
    const startW = viewportRef.current?.getBoundingClientRect().width || panelWidth;
    dragStartRef.current = { x: e.clientX, width: startW };
    const onMove = (ev: globalThis.MouseEvent) => {
      if (!dragStartRef.current) return;
      const dx = dragStartRef.current.x - ev.clientX;
      const maxW = Math.floor(window.innerWidth * 0.72);
      setPanelWidth(Math.max(380, Math.min(maxW, dragStartRef.current.width + dx)));
    };
    const onUp = () => {
      dragStartRef.current = null;
      setDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!state?.running) return;
    if (document.activeElement instanceof HTMLInputElement) return;
    const key = e.key;
    const isAltGr =
      (typeof e.getModifierState === 'function' && e.getModifierState('AltGraph')) ||
      (e.ctrlKey && e.altKey && key.length === 1);
    const isFnKey = /^F([1-9]|1[0-2])$/.test(key);
    const isPasteShortcut = (e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyV';
    if (
      !isPasteShortcut &&
      (e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        isFnKey ||
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', ' ', 'Tab', 'Backspace'].includes(key))
    ) {
      e.preventDefault();
    }
    if (isAltGr && key.length === 1) {
      sendInput({ type: 'char', text: key });
      return;
    }
    // Let DOM `paste` event handle Ctrl+V / Cmd+V without triggering WebView2 clipboard permission prompts.
    if (isPasteShortcut) {
      return;
    }
    if (key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      sendInput({ type: 'char', text: key });
    } else {
      sendInput({
        type: 'keyDown',
        key,
        code: e.code,
        modifiers: getModifiers(e),
      });
    }
  };

  const handleKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!state?.running) return;
    if (document.activeElement instanceof HTMLInputElement) return;
    if (e.key.length > 1 || e.ctrlKey || e.metaKey || e.altKey) {
      sendInput({
        type: 'keyUp',
        key: e.key,
        code: e.code,
        modifiers: getModifiers(e),
      });
    }
  };

  useEffect(() => {
    const onBrowserPaste = (ev: Event) => {
      const text = (ev as CustomEvent<string>).detail;
      if (text) sendInput({ type: 'char', text });
    };
    window.addEventListener('devx://browser-paste', onBrowserPaste);
    return () => window.removeEventListener('devx://browser-paste', onBrowserPaste);
  }, [sendInput]);

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (!state?.running) return;
    if (document.activeElement instanceof HTMLInputElement) return;
    const text = e.clipboardData?.getData('text');
    if (text) {
      e.preventDefault();
      sendInput({ type: 'char', text });
    }
  };

  const handleWheel = (e: WheelEvent<HTMLImageElement>) => {
    if (!state?.running) return;
    const pos = mapCoords(e);
    const scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? (state.viewport?.height || 720) : 1;
    sendInput({
      type: 'mouseWheel',
      x: pos.x,
      y: pos.y,
      deltaX: e.deltaX * scale,
      deltaY: e.deltaY * scale,
    });
  };

  const running = Boolean(state?.running);
  const tabs = state?.tabs ?? [];
  const isHttps = (state?.url || '').startsWith('https://');
  const isMuted = Boolean(state?.muted);
  const netErrorCount = networkLogs.filter(
    (n) => n.error || (typeof n.status === 'number' && n.status >= 400),
  ).length;
  const consoleErrorCount = consoleLogs.filter((c) => c.level === 'error').length;

  const agentLeftPct = lastAction ? Math.max(0, Math.min(100, (lastAction.x / Math.max(1, vw)) * 100)) : 50;
  const agentTopPct = lastAction ? Math.max(0, Math.min(100, (lastAction.y / Math.max(1, vh)) * 100)) : 50;
  const agentLabel =
    lastAction?.kind === 'type'
      ? 'Typing…'
      : lastAction?.kind === 'key' && lastAction.label
        ? lastAction.label
        : lastAction?.kind === 'scroll'
          ? 'Scrolling'
          : 'Agent';

  return (
    <aside
      className={`devx-browser-panel${open ? ' open' : ''}${expanded && open ? ' expanded' : ''}${dragging ? ' dragging' : ''}`}
      style={!open ? { width: 0 } : expanded ? undefined : { width: panelWidth }}
      aria-hidden={!open}
    >
      <div className="devx-browser-inner">
        <div
          className="devx-browser-resizer"
          onMouseDown={handleResizeStart}
          aria-hidden="true"
        />

        {/* Top tab strip */}
        <div className="devx-browser-topbar">
          <div className="devx-browser-tabs">
            {tabs.length === 0 ? (
              <div className="devx-browser-tab active">
                <IconWorld size={13} stroke={1.7} className="devx-browser-tab-ico" />
                <span className="devx-browser-tab-label">{tr(lang, 'Браузер')}</span>
              </div>
            ) : (
              tabs.map((t) => (
                <div
                  key={t.id}
                  className={`devx-browser-tab${t.active ? ' active' : ''}`}
                  onClick={() => {
                    void client
                      .call<BrowserState>('browser.tab.select', { tabId: t.id })
                      .then((st) => st && onStateChange(st))
                      .catch(() => {});
                  }}
                  title={t.url}
                >
                  <TabFavicon url={t.url} />
                  <span className="devx-browser-tab-label">{t.title || t.url || 'New tab'}</span>
                  <button
                    type="button"
                    className="devx-browser-tab-close"
                    onClick={(e) => {
                      e.stopPropagation();
                      void client
                        .call<BrowserState>('browser.tab.close', { tabId: t.id })
                        .then((st) => st && onStateChange(st))
                        .catch(() => {});
                    }}
                  >
                    <IconX size={11} stroke={1.9} />
                  </button>
                </div>
              ))
            )}
            {running && (
              <button
                type="button"
                className="devx-browser-icon-btn"
                title={tr(lang, 'Новая вкладка')}
                onClick={() => {
                  void client
                    .call<BrowserState>('browser.tab.new', { url: 'https://www.google.com' })
                    .then((st) => st && onStateChange(st))
                    .catch(() => {});
                }}
              >
                <IconPlus size={14} stroke={1.8} />
              </button>
            )}
          </div>

          <div className="devx-browser-top-actions">
            {running && (
              <button
                type="button"
                className={`devx-browser-control-btn${state?.userControl ? ' active' : ''}`}
                onClick={() => void handleControlToggle()}
                title={
                  state?.userControl
                    ? tr(lang, 'Вернуть управление агенту')
                    : tr(lang, 'Перехватить управление')
                }
              >
                {state?.userControl ? <IconHandStop size={13} stroke={1.8} /> : <IconRobot size={13} stroke={1.8} />}
                <span>{state?.userControl ? tr(lang, 'Вы') : tr(lang, 'Агент')}</span>
              </button>
            )}
            {running && (
              <button
                type="button"
                className={`devx-browser-icon-btn${isMuted ? ' active' : ''}`}
                onClick={() => void handleMuteToggle()}
                title={isMuted ? tr(lang, 'Включить звук') : tr(lang, 'Выключить звук')}
              >
                {isMuted ? <IconVolumeOff size={14} stroke={1.7} /> : <IconVolume size={14} stroke={1.7} />}
              </button>
            )}
            <button
              type="button"
              className="devx-browser-icon-btn"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? tr(lang, 'Обычная ширина') : tr(lang, 'Расширить')}
            >
              {expanded ? <IconMinimize size={14} stroke={1.7} /> : <IconMaximize size={14} stroke={1.7} />}
            </button>
            <button
              type="button"
              className={`devx-browser-icon-btn${logsOpen ? ' active' : ''}`}
              onClick={() => setLogsOpen((v) => !v)}
              title={tr(lang, 'Консоль и сеть')}
            >
              <IconTerminal2 size={14} stroke={1.7} />
              {(consoleErrorCount > 0 || netErrorCount > 0) && (
                <span className="devx-browser-err-count">
                  {consoleErrorCount + netErrorCount}
                </span>
              )}
            </button>
            {running && (
              <button
                type="button"
                className="devx-browser-icon-btn"
                title={tr(lang, 'Остановить браузер')}
                onClick={() => void handleCloseBrowser()}
              >
                <IconPlayerStop size={14} stroke={1.8} />
              </button>
            )}
            <button
              type="button"
              className="devx-browser-icon-btn"
              title={tr(lang, 'Скрыть панель')}
              onClick={onClose}
            >
              <IconX size={15} stroke={1.8} />
            </button>
          </div>
        </div>

        {/* Navigation & rounded pill URL bar */}
        <div className="devx-browser-navbar">
          <button
            type="button"
            className="devx-browser-icon-btn"
            disabled={!running || !state?.canGoBack}
            onClick={() =>
              void client
                .call<BrowserState>('browser.back', {})
                .then((st) => st && onStateChange(st))
                .catch(() => {})
            }
            title={tr(lang, 'Назад')}
          >
            <IconArrowLeft size={15} stroke={1.7} />
          </button>
          <button
            type="button"
            className="devx-browser-icon-btn"
            disabled={!running || !state?.canGoForward}
            onClick={() =>
              void client
                .call<BrowserState>('browser.forward', {})
                .then((st) => st && onStateChange(st))
                .catch(() => {})
            }
            title={tr(lang, 'Вперёд')}
          >
            <IconArrowRight size={15} stroke={1.7} />
          </button>
          <button
            type="button"
            className="devx-browser-icon-btn"
            disabled={!running || busy}
            onClick={() =>
              void client
                .call<BrowserState>('browser.reload', {})
                .then((st) => st && onStateChange(st))
                .catch(() => {})
            }
            title={tr(lang, 'Обновить')}
          >
            <IconRefresh size={14} stroke={1.7} className={state?.loading || busy ? 'devx-spin' : ''} />
          </button>
          <form
            className="devx-browser-url-form"
            onSubmit={(e) => {
              e.preventDefault();
              void handleNavigate();
            }}
          >
            <span className="devx-browser-url-lock" aria-hidden="true">
              {isHttps ? <IconLock size={13} stroke={1.8} /> : <IconWorld size={13} stroke={1.7} />}
            </span>
            <input
              type="text"
              className="devx-browser-url-input"
              value={urlDraft}
              placeholder="https://www.google.com"
              onFocus={(e) => {
                setEditingUrl(true);
                e.currentTarget.select();
              }}
              onBlur={() => setEditingUrl(false)}
              onChange={(e) => setUrlDraft(e.target.value)}
            />
          </form>
          <button
            type="button"
            className="devx-browser-icon-btn"
            disabled={!running}
            onClick={() => void handleSaveScreenshot()}
            title={tr(lang, 'Сохранить скриншот')}
          >
            <IconDownload size={15} stroke={1.7} />
          </button>
          <button
            type="button"
            className="devx-browser-icon-btn"
            disabled={!running}
            onClick={() => void handleCopyScreenshot()}
            title={tr(lang, 'Скопировать скриншот')}
          >
            {copiedShot ? <IconCheck size={15} stroke={2} /> : <IconCamera size={15} stroke={1.7} />}
          </button>
          <button
            type="button"
            className="devx-browser-icon-btn"
            disabled={!state?.url || state.url === 'about:blank'}
            onClick={() => {
              if (state?.url) void openExternalUrl(state.url);
            }}
            title={tr(lang, 'Открыть в системном браузере')}
          >
            <IconExternalLink size={14} stroke={1.7} />
          </button>
          {(state?.loading || busy) && <div className="devx-browser-loading-bar" aria-hidden="true" />}
        </div>

        {/* Handover banner */}
        {state?.handoverReason && (
          <div className="devx-browser-handover">
            <div className="devx-browser-handover-text">{state.handoverReason}</div>
            <button
              type="button"
              className="devx-pill-btn primary sm"
              onClick={() => {
                void client
                  .call<BrowserState>('browser.control', { userControl: false })
                  .then((st) => st && onStateChange(st))
                  .catch(() => {});
              }}
            >
              {tr(lang, 'Готово, продолжить')}
            </button>
          </div>
        )}

        {error && <div className="devx-browser-error">{error}</div>}

        {/* Full-bleed edge-to-edge Viewport with interactive cursor & highlight overlay */}
        <div
          ref={viewportRef}
          className="devx-browser-viewport"
          tabIndex={0}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          onPaste={handlePaste}
          onMouseLeave={() => setUserHover((h) => ({ ...h, active: false, pressed: false }))}
        >
          {!running ? (
            <div className="devx-browser-empty">
              <div className="devx-browser-empty-icon">
                <IconWorld size={28} stroke={1.5} />
              </div>
              <div className="devx-browser-empty-title">
                {tr(lang, 'Встроенный браузер агента')}
              </div>
              <div className="devx-browser-empty-sub">
                {tr(lang, 'Постоянный профиль Chromium: агент открывает сайты, тестирует интерфейс и передаёт управление при входе или 2FA.')}
              </div>
              <button
                type="button"
                className="devx-pill-btn primary"
                disabled={busy}
                onClick={() => void handleNavigate(urlDraft || 'https://www.google.com')}
              >
                {busy ? tr(lang, 'Запуск…') : tr(lang, 'Запустить браузер')}
              </button>
            </div>
          ) : frame?.data ? (
            <>
              <img
                ref={imgRef}
                className="devx-browser-frame"
                src={`data:image/jpeg;base64,${frame.data}`}
                alt={state?.title || 'Browser'}
                draggable={false}
                onMouseDown={(e) => {
                  (e.currentTarget.parentElement as HTMLElement)?.focus();
                  const pos = mapCoords(e);
                  setUserHover({ x: pos.leftPct, y: pos.topPct, active: true, pressed: true });
                  pushRipple(pos.leftPct, pos.topPct, 'user');
                  const btn = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
                  sendInput({
                    type: 'mousePressed',
                    x: pos.x,
                    y: pos.y,
                    button: btn,
                    clickCount: e.detail || 1,
                    modifiers: getModifiers(e),
                  });
                }}
                onMouseUp={(e) => {
                  const pos = mapCoords(e);
                  setUserHover((h) => ({ ...h, x: pos.leftPct, y: pos.topPct, pressed: false }));
                  const btn = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
                  sendInput({
                    type: 'mouseReleased',
                    x: pos.x,
                    y: pos.y,
                    button: btn,
                    clickCount: e.detail || 1,
                    modifiers: getModifiers(e),
                  });
                }}
                onMouseMove={(e) => {
                  const pos = mapCoords(e);
                  setUserHover((h) => ({ ...h, x: pos.leftPct, y: pos.topPct, active: true }));
                  const now = Date.now();
                  if (now - lastMoveRef.current < 40) return;
                  lastMoveRef.current = now;
                  sendInput({ type: 'mouseMoved', x: pos.x, y: pos.y });
                }}
                onWheel={handleWheel}
                onContextMenu={(e) => e.preventDefault()}
              />

              {/* Smooth cursor & click ripple overlay */}
              <div className="devx-browser-overlay" aria-hidden="true">
                {ripples.map((r) => (
                  <span
                    key={r.id}
                    className={`devx-browser-ripple ${r.source}`}
                    style={{ left: `${r.leftPct}%`, top: `${r.topPct}%` }}
                  />
                ))}

                {userHover.active && (
                  <span
                    className={`devx-browser-user-halo${userHover.pressed ? ' pressed' : ''}`}
                    style={{ left: `${userHover.x}%`, top: `${userHover.y}%` }}
                  />
                )}

                {lastAction && (
                  <div
                    className={`devx-browser-agent-cursor${agentVisible ? ' visible' : ''}${agentClicking ? ' clicking' : ''}`}
                    style={{ left: `${agentLeftPct}%`, top: `${agentTopPct}%` }}
                  >
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M5.65 3.45c-.62-.38-1.4.08-1.36.8l.72 13.85c.04.8 1.01 1.15 1.56.57l3.2-3.36 4.78-.3c.78-.05 1.1-1.01.5-1.5L5.65 3.45z"
                        fill="#FFFFFF"
                        stroke="#111111"
                        strokeWidth="1.45"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span className="devx-browser-agent-pill">{agentLabel}</span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="devx-browser-empty">
              <div className="devx-browser-empty-sub">{tr(lang, 'Ожидание кадра Chromium…')}</div>
            </div>
          )}
        </div>

        {/* Console / Network tray */}
        {logsOpen && (
          <div className="devx-browser-logs">
            <div className="devx-browser-logs-bar">
              <button
                type="button"
                className={`devx-browser-logs-tab${logsTab === 'console' ? ' active' : ''}`}
                onClick={() => setLogsTab('console')}
              >
                Console ({consoleLogs.length})
              </button>
              <button
                type="button"
                className={`devx-browser-logs-tab${logsTab === 'network' ? ' active' : ''}`}
                onClick={() => setLogsTab('network')}
              >
                Network ({networkLogs.length})
              </button>
            </div>
            <div className="devx-browser-logs-body">
              {logsTab === 'console' ? (
                consoleLogs.length === 0 ? (
                  <div className="devx-browser-log-empty">{tr(lang, 'Нет записей в консоли')}</div>
                ) : (
                  consoleLogs.map((entry, idx) => (
                    <div key={idx} className={`devx-browser-log-row level-${entry.level}`}>
                      <span className="devx-browser-log-level">{entry.level}</span>
                      <span className="devx-browser-log-msg">{entry.text}</span>
                    </div>
                  ))
                )
              ) : networkLogs.length === 0 ? (
                <div className="devx-browser-log-empty">{tr(lang, 'Нет сетевых запросов')}</div>
              ) : (
                networkLogs.map((entry) => (
                  <div
                    key={entry.requestId}
                    className={`devx-browser-log-row${entry.error || (entry.status && entry.status >= 400) ? ' level-error' : ''}`}
                  >
                    <span className="devx-browser-log-level">
                      {entry.error ? 'ERR' : entry.status ?? '…'}
                    </span>
                    <span className="devx-browser-log-msg">
                      {entry.method} {entry.url}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
