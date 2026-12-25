import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconAlertTriangle,
  IconCheck,
  IconLoader2,
  IconPlayerStop,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import { type BackgroundTaskItem, useAgentStore } from '../../stores/agentStore';

const DONE_AUTO_CLEAR_MS = 8_000;
const FAILED_AUTO_CLEAR_MS = 15_000;

function OrbitalSpinner({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className="devx-bg-orbital"
      aria-hidden="true"
    >
      <circle
        cx="8"
        cy="8"
        r="5.5"
        stroke="currentColor"
        strokeOpacity="0.2"
        strokeWidth="1.8"
      />
      <path
        d="M8 2.5A5.5 5.5 0 0 1 13.5 8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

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
  const [now, setNow] = useState(() => Date.now());
  const [stoppingIds, setStoppingIds] = useState<Record<string, boolean>>({});
  const [dismissedIds, setDismissedIds] = useState<Record<string, boolean>>({});
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const finishedSeenAtRef = useRef<Record<string, number>>({});
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  useEffect(() => {
    setDismissedIds({});
    setStoppingIds({});
    finishedSeenAtRef.current = {};
    setOpen(false);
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
      setDismissedIds({});
      setOpen(true);
    }
  }, [openSignal]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    const currentNow = Date.now();
    const expiredIds: string[] = [];
    let nextExpiryDelay = Infinity;

    for (const t of bgTasks) {
      if (t.status === 'running' || dismissedIds[t.id]) continue;
      const clearAfter = t.status === 'failed' ? FAILED_AUTO_CLEAR_MS : DONE_AUTO_CLEAR_MS;
      const finishedAt =
        t.endedAt && t.endedAt > 0
          ? t.endedAt
          : (finishedSeenAtRef.current[t.id] ??= currentNow);
      const elapsed = currentNow - finishedAt;
      if (elapsed >= clearAfter) {
        if (!open) expiredIds.push(t.id);
      } else {
        nextExpiryDelay = Math.min(nextExpiryDelay, clearAfter - elapsed);
      }
    }

    if (expiredIds.length > 0) {
      setDismissedIds((prev) => {
        const next = { ...prev };
        for (const id of expiredIds) next[id] = true;
        return next;
      });
    }

    if (!open && Number.isFinite(nextExpiryDelay)) {
      const timer = window.setTimeout(() => {
        setNow(Date.now());
      }, Math.max(50, nextExpiryDelay));
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [bgTasks, dismissedIds, now, open]);

  const visibleTasks = useMemo(
    () =>
      bgTasks.filter((t) => {
        if (t.status === 'running') return true;
        if (dismissedIds[t.id]) return false;
        if (!open) {
          const clearAfter = t.status === 'failed' ? FAILED_AUTO_CLEAR_MS : DONE_AUTO_CLEAR_MS;
          const finishedAt =
            t.endedAt && t.endedAt > 0
              ? t.endedAt
              : finishedSeenAtRef.current[t.id];
          if (finishedAt && now - finishedAt >= clearAfter) return false;
        }
        return true;
      }),
    [bgTasks, dismissedIds, now, open],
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
  const primaryFinished = finishedTasks[finishedTasks.length - 1];
  const allStopped = !hasRunning && !hasFailed && finishedTasks.length > 0 && finishedTasks.every((t) => t.status === 'stopped');
  const pillStateClass = hasRunning
    ? 'running'
    : hasFailed
      ? 'failed'
      : allStopped
        ? 'stopped'
        : 'done';

  const pillSummary = hasRunning
    ? runningTasks.length === 1
      ? primaryRunning.label || primaryRunning.command || primaryRunning.id
      : tr(lang, 'Фоновых: {0}', runningTasks.length)
    : visibleTasks.length === 1 && primaryFinished
      ? primaryFinished.label || primaryFinished.command || primaryFinished.id
      : hasFailed
        ? tr(lang, 'Ошибка задачи')
        : tr(lang, 'Завершено: {0}', visibleTasks.length);

  const pillTimer = hasRunning
    ? primaryRunning?.startedAt
      ? formatElapsed(primaryRunning.startedAt, undefined, now)
      : null
    : visibleTasks.length === 1 && primaryFinished?.startedAt
      ? formatElapsed(primaryFinished.startedAt, primaryFinished.endedAt, now)
      : null;

  const handleStop = async (taskId: string) => {
    setStoppingIds((prev) => ({ ...prev, [taskId]: true }));
    try {
      await client.call('session.stopTask', { s: sessionId, id: taskId });
      const updated = await client.call<BackgroundTaskItem[]>('session.tasks', { s: sessionId });
      if (sessionIdRef.current === sessionId && Array.isArray(updated)) setBgTasks(updated);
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

  const handleDismiss = (taskId: string) => {
    setDismissedIds((prev) => ({ ...prev, [taskId]: true }));
  };

  const handleClearFinished = () => {
    setDismissedIds((prev) => {
      const next = { ...prev };
      for (const t of finishedTasks) next[t.id] = true;
      return next;
    });
  };

  return (
    <div ref={wrapRef} className="devx-bg-tasks-wrap">
      <button
        type="button"
        className={`devx-topbar-space-pill devx-bg-tasks-pill ${pillStateClass}${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-label={tr(lang, 'Фоновые задачи')}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`devx-bg-pill-indicator ${pillStateClass}`} aria-hidden="true">
          {hasRunning ? (
            <OrbitalSpinner size={13} />
          ) : hasFailed ? (
            <IconAlertTriangle size={13} stroke={2.1} />
          ) : allStopped ? (
            <IconPlayerStop size={12} stroke={2.1} />
          ) : (
            <IconCheck size={13} stroke={2.3} />
          )}
        </span>

        <span className="devx-bg-pill-label">{pillSummary}</span>

        {pillTimer && (
          <>
            <span className="devx-agent-topbar-sep" aria-hidden="true">·</span>
            <span className="devx-bg-pill-timer">{pillTimer}</span>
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
                    <OrbitalSpinner size={15} />
                  ) : isFailed ? (
                    <IconAlertTriangle size={14} stroke={2.1} />
                  ) : isStopped ? (
                    <IconPlayerStop size={13} stroke={2.1} />
                  ) : (
                    <IconCheck size={14} stroke={2.4} />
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

                {isRunning ? (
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
                ) : (
                  <button
                    type="button"
                    className="devx-bg-dismiss-btn"
                    onClick={() => handleDismiss(task.id)}
                    title={tr(lang, 'Скрыть')}
                    aria-label={tr(lang, 'Скрыть')}
                  >
                    <IconX size={13} stroke={2} />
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
