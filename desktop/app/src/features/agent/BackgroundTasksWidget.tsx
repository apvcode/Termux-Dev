import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconAlertTriangle,
  IconCheck,
  IconLoader2,
  IconPlayerStop,
  IconTerminal2,
  IconTrash,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import { type BackgroundTaskItem, useAgentStore } from '../../stores/agentStore';

const FAILED_AUTO_CLEAR_MS = 90_000;

function formatElapsed(startedAt?: number, endedAt?: number, now = Date.now()): string {
  if (!startedAt || startedAt <= 0) return '0s';
  const end = endedAt && endedAt > startedAt ? endedAt : now;
  const totalSec = Math.max(0, Math.floor((end - startedAt) / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return `${min}m ${String(sec).padStart(2, '0')}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${String(min % 60).padStart(2, '0')}m`;
}

export function BackgroundTasksWidget({
  client,
  sessionId,
  openSignal = 0,
}: {
  client: DesktopCoreClient;
  sessionId: string;
  openSignal?: number;
}) {
  const lang = useAppLang();
  const bgTasks = useAgentStore((s) => s.bgTasks);
  const setBgTasks = useAgentStore((s) => s.setBgTasks);

  const [open, setOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [stoppingIds, setStoppingIds] = useState<Record<string, boolean>>({});
  const [dismissedIds, setDismissedIds] = useState<Record<string, boolean>>({});
  const closeTimerRef = useRef<number | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const failedSeenAtRef = useRef<Record<string, number>>({});

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => () => cancelClose(), []);

  useEffect(() => {
    setDismissedIds({});
    setStoppingIds({});
    failedSeenAtRef.current = {};
    setOpen(false);
    setPinnedOpen(false);
    let cancelled = false;
    void client
      .call<BackgroundTaskItem[]>('session.tasks', { s: sessionId })
      .then((res) => {
        if (!cancelled && Array.isArray(res)) {
          setBgTasks(res);
        }
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [client, sessionId, setBgTasks]);

  useEffect(() => {
    if (openSignal > 0) {
      cancelClose();
      setOpen(true);
      setPinnedOpen(true);
    }
  }, [openSignal]);

  useEffect(() => {
    if (!pinnedOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setPinnedOpen(false);
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedOpen(false);
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [pinnedOpen]);

  useEffect(() => {
    const currentNow = Date.now();
    const expiredIds: string[] = [];
    let nextExpiryDelay = Infinity;

    for (const t of bgTasks) {
      if (t.status !== 'failed' || dismissedIds[t.id]) continue;
      const failedAt =
        t.endedAt && t.endedAt > 0
          ? t.endedAt
          : (failedSeenAtRef.current[t.id] ??= currentNow);
      const elapsed = currentNow - failedAt;
      if (elapsed >= FAILED_AUTO_CLEAR_MS) {
        expiredIds.push(t.id);
      } else {
        nextExpiryDelay = Math.min(nextExpiryDelay, FAILED_AUTO_CLEAR_MS - elapsed);
      }
    }

    if (expiredIds.length > 0) {
      setDismissedIds((prev) => {
        const next = { ...prev };
        for (const id of expiredIds) next[id] = true;
        return next;
      });
    }

    if (Number.isFinite(nextExpiryDelay)) {
      const timer = window.setTimeout(() => {
        setNow(Date.now());
      }, Math.max(50, nextExpiryDelay));
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [bgTasks, dismissedIds, now]);

  const visibleTasks = useMemo(
    () =>
      bgTasks.filter((t) => {
        if (t.status === 'running') return true;
        if (dismissedIds[t.id]) return false;
        if (t.status === 'failed') {
          const failedAt =
            t.endedAt && t.endedAt > 0
              ? t.endedAt
              : failedSeenAtRef.current[t.id];
          if (failedAt && now - failedAt >= FAILED_AUTO_CLEAR_MS) return false;
        }
        return true;
      }),
    [bgTasks, dismissedIds, now],
  );

  const runningTasks = useMemo(
    () => visibleTasks.filter((t) => t.status === 'running'),
    [visibleTasks],
  );

  const finishedTasks = useMemo(
    () => visibleTasks.filter((t) => t.status !== 'running'),
    [visibleTasks],
  );

  const hasRunning = runningTasks.length > 0;
  const hasFailed = visibleTasks.some((t) => t.status === 'failed');

  useEffect(() => {
    if (!hasRunning) return;
    setNow(Date.now());
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasRunning]);

  if (visibleTasks.length === 0) return null;

  const primaryRunning = runningTasks[runningTasks.length - 1];
  const pillStateClass = hasRunning
    ? 'running'
    : hasFailed
      ? 'failed'
      : 'done';

  const pillSummary = hasRunning
    ? runningTasks.length === 1
      ? primaryRunning.label || primaryRunning.command || primaryRunning.id
      : tr(lang, 'Фоновых: {0}', runningTasks.length)
    : hasFailed
      ? tr(lang, 'Ошибка задачи')
      : tr(lang, 'Завершено: {0}', visibleTasks.length);

  const handleMouseEnter = () => {
    cancelClose();
    setOpen(true);
  };

  const handleMouseLeave = () => {
    if (pinnedOpen) return;
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
    }, 170);
  };

  const handleStop = async (taskId: string) => {
    setStoppingIds((prev) => ({ ...prev, [taskId]: true }));
    try {
      await client.call('session.stopTask', { s: sessionId, id: taskId });
      const updated = await client.call<BackgroundTaskItem[]>('session.tasks', { s: sessionId });
      if (Array.isArray(updated)) setBgTasks(updated);
    } catch {
      // ignore; live events will reconcile
    } finally {
      setStoppingIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  };

  const handleClearFinished = () => {
    setDismissedIds((prev) => {
      const next = { ...prev };
      for (const t of finishedTasks) next[t.id] = true;
      return next;
    });
  };

  return (
    <div
      ref={wrapRef}
      className="devx-bg-tasks-wrap"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        type="button"
        className={`devx-topbar-space-pill devx-bg-tasks-pill ${pillStateClass}${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-label={tr(lang, 'Фоновые задачи')}
        onClick={() => {
          cancelClose();
          if (pinnedOpen) {
            setPinnedOpen(false);
            setOpen(false);
          } else {
            setPinnedOpen(true);
            setOpen(true);
          }
        }}
      >
        <span className={`devx-bg-pill-indicator ${pillStateClass}`} aria-hidden="true">
          {hasRunning ? (
            <span className="devx-bg-radar-core" />
          ) : hasFailed ? (
            <IconAlertTriangle size={13} stroke={2.1} />
          ) : (
            <IconCheck size={13} stroke={2.3} />
          )}
        </span>

        <span className="devx-bg-pill-label">{pillSummary}</span>

        {hasRunning && primaryRunning?.startedAt && (
          <>
            <span className="devx-agent-topbar-sep" aria-hidden="true">·</span>
            <span className="devx-bg-pill-timer">
              {formatElapsed(primaryRunning.startedAt, undefined, now)}
            </span>
          </>
        )}
      </button>

      <div
        className={`devx-bg-popover${open ? ' open' : ''}`}
        role="dialog"
        aria-label={tr(lang, 'Фоновые задачи')}
      >
        <div className="devx-bg-pop-head">
          <div className="devx-bg-pop-title-group">
            <span className="devx-bg-pop-ico" aria-hidden="true">
              <IconTerminal2 size={15} stroke={1.9} />
            </span>
            <span className="devx-bg-pop-title">{tr(lang, 'Фоновые задачи')}</span>
            <span className="devx-bg-pop-count">
              {runningTasks.length > 0
                ? `${runningTasks.length}/${visibleTasks.length}`
                : visibleTasks.length}
            </span>
          </div>

          {finishedTasks.length > 0 && (
            <button
              type="button"
              className="devx-bg-clear-btn"
              onClick={handleClearFinished}
              title={tr(lang, 'Скрыть завершённые задачи')}
            >
              <IconTrash size={12} stroke={1.9} />
              <span>{tr(lang, 'Очистить')}</span>
            </button>
          )}
        </div>

        <div className="devx-bg-task-list">
          {visibleTasks.map((task, idx) => {
            const isRunning = task.status === 'running';
            const isFailed = task.status === 'failed';
            const isStopped = task.status === 'stopped';
            const isStopping = Boolean(stoppingIds[task.id]);
            const statusText = isRunning
              ? tr(lang, 'Выполняется')
              : isFailed
                ? typeof task.code === 'number'
                  ? tr(lang, 'Ошибка ({0})', task.code)
                  : tr(lang, 'Ошибка')
                : isStopped
                  ? tr(lang, 'Остановлена')
                  : tr(lang, 'Готово');

            return (
              <div
                key={task.id}
                className={`devx-bg-task-row ${task.status}`}
                style={{ '--row-i': Math.min(idx, 8) } as CSSProperties}
              >
                <span className={`devx-bg-status-badge ${task.status}`} aria-hidden="true">
                  {isRunning ? (
                    <span className="devx-bg-radar-core" />
                  ) : isFailed ? (
                    <IconAlertTriangle size={13} stroke={2.1} />
                  ) : isStopped ? (
                    <IconPlayerStop size={12} stroke={2.1} />
                  ) : (
                    <IconCheck size={13} stroke={2.4} />
                  )}
                </span>

                <div className="devx-bg-task-body">
                  <div className="devx-bg-task-top">
                    <span className="devx-bg-task-name">{task.label || task.id}</span>
                    <span className={`devx-bg-task-meta ${task.status}`}>
                      <span>{statusText}</span>
                      {task.startedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="devx-bg-task-time">
                            {formatElapsed(task.startedAt, task.endedAt, now)}
                          </span>
                        </>
                      )}
                    </span>
                  </div>
                  {task.command && (
                    <div className="devx-bg-task-cmd" title={task.command}>
                      {task.command}
                    </div>
                  )}
                </div>

                {isRunning && (
                  <button
                    type="button"
                    className="devx-bg-stop-btn"
                    disabled={isStopping}
                    onClick={() => void handleStop(task.id)}
                    title={tr(lang, 'Остановить задачу')}
                    aria-label={tr(lang, 'Остановить')}
                  >
                    {isStopping ? (
                      <IconLoader2 size={13} className="devx-spin" />
                    ) : (
                      <IconPlayerStop size={13} stroke={2.1} />
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
