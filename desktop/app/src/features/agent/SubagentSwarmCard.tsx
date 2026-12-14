import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconCheck,
  IconChevronRight,
  IconCircleDot,
  IconClock,
  IconEye,
  IconHierarchy3,
  IconPlayerStop,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import { ModelBrandIcon } from '../../components/ModelBrandIcon';
import { type SubagentItem, useAgentStore } from '../../stores/agentStore';

type SwarmFilter = 'all' | 'running' | 'queued' | 'completed' | 'failed';

function shortModel(model: string): string {
  const parts = model.split('/');
  return parts[parts.length - 1] || model;
}

function formatDurationShort(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function statusLabel(lang: ReturnType<typeof useAppLang>, status: SubagentItem['status']): string {
  switch (status) {
    case 'queued':
      return tr(lang, 'В очереди');
    case 'running':
      return tr(lang, 'Выполняется');
    case 'completed':
      return tr(lang, 'Завершён');
    case 'failed':
      return tr(lang, 'Ошибка');
    case 'stopped':
      return tr(lang, 'Остановлен');
  }
}

const DONE_AUTO_CLEAR_MS = 12_000;
const FAILED_AUTO_CLEAR_MS = 35_000;

export const SubagentsFloatingPill = memo(function SubagentsFloatingPill({
  client,
  sessionId,
  onInspect,
  itemsOverride,
}: {
  client: DesktopCoreClient;
  sessionId: string;
  onInspect: (id: string) => void;
  itemsOverride?: SubagentItem[];
}) {
  const lang = useAppLang();
  const storeSubagents = useAgentStore((s) => s.subagents);
  const subagents = itemsOverride ?? storeSubagents;
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [dismissedIds, setDismissedIds] = useState<Record<string, true>>({});
  const finishedSeenAtRef = useRef<Record<string, number>>({});
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const currentNow = Date.now();
    const expiredIds: string[] = [];
    let nextExpiryDelay = Infinity;

    for (const s of subagents) {
      if (s.status === 'running' || s.status === 'queued' || dismissedIds[s.id]) continue;
      const clearAfter = s.status === 'failed' ? FAILED_AUTO_CLEAR_MS : DONE_AUTO_CLEAR_MS;
      const finishedAt =
        s.endedAt && s.endedAt > 0
          ? s.endedAt
          : (finishedSeenAtRef.current[s.id] ??= currentNow);
      const elapsed = currentNow - finishedAt;
      if (elapsed >= clearAfter) {
        if (!open) expiredIds.push(s.id);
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
  }, [subagents, dismissedIds, now, open]);

  const visibleSubagents = useMemo(
    () =>
      subagents.filter((s) => {
        if (s.status === 'running' || s.status === 'queued') return true;
        if (dismissedIds[s.id]) return false;
        if (!open) {
          const clearAfter = s.status === 'failed' ? FAILED_AUTO_CLEAR_MS : DONE_AUTO_CLEAR_MS;
          const finishedAt =
            s.endedAt && s.endedAt > 0
              ? s.endedAt
              : finishedSeenAtRef.current[s.id];
          if (finishedAt && now - finishedAt >= clearAfter) return false;
        }
        return true;
      }),
    [subagents, dismissedIds, now, open],
  );

  const running = useMemo(() => visibleSubagents.filter((s) => s.status === 'running'), [visibleSubagents]);
  const queued = useMemo(() => visibleSubagents.filter((s) => s.status === 'queued'), [visibleSubagents]);
  const activeCount = running.length + queued.length;

  useEffect(() => {
    if (!open || activeCount === 0) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [open, activeCount]);

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      if (rootRef.current && ev.target instanceof Node && !rootRef.current.contains(ev.target)) {
        setOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (visibleSubagents.length === 0) return null;

  return (
    <div className="devx-swarm-pill-wrap" ref={rootRef}>
      <button
        type="button"
        className={`devx-swarm-pill${activeCount > 0 ? ' active' : ''}${open ? ' open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title={tr(lang, 'Субагенты')}
      >
        <span className={`devx-bg-pill-indicator ${activeCount > 0 ? 'running' : 'done'}`}>
          {activeCount > 0 ? (
            <svg className="devx-bg-orbital" width="15" height="15" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.8" />
              <path d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
            </svg>
          ) : (
            <IconHierarchy3 size={14} stroke={2} />
          )}
        </span>
        <span className="devx-swarm-pill-text">
          {activeCount > 0
            ? tr(lang, 'Субагенты · {0}', activeCount)
            : `${tr(lang, 'Субагенты')}: ${visibleSubagents.length}`}
        </span>
      </button>

      {open && (
        <div className="devx-swarm-popover devx-ag-card-in">
          <div className="devx-swarm-popover-head">
            <span className="devx-swarm-popover-title">
              <IconHierarchy3 size={15} />
              <span>{tr(lang, 'Субагенты')} ({visibleSubagents.length})</span>
            </span>
            {activeCount > 0 && (
              <button
                type="button"
                className="devx-swarm-stop-all"
                onClick={() =>
                  void client.call('session.subagentStop', { s: sessionId, id: 'all' }).catch(() => {})
                }
              >
                <IconPlayerStop size={12} />
                <span>{tr(lang, 'Остановить всех')}</span>
              </button>
            )}
          </div>

          <div className="devx-swarm-popover-list">
            {visibleSubagents.slice(0, 30).map((s) => {
              const elapsed = s.startedAt ? formatDurationShort((s.endedAt ?? now) - s.startedAt) : null;
              return (
                <div key={s.id} className={`devx-swarm-pop-row status-${s.status}`}>
                  <button
                    type="button"
                    className="devx-swarm-pop-main"
                    onClick={() => {
                      setOpen(false);
                      onInspect(s.id);
                    }}
                  >
                    <ModelBrandIcon model={s.model} provider={s.provider} size={15} />
                    <span className="devx-swarm-pop-info">
                      <span className="devx-swarm-pop-role-row">
                        <span className="devx-swarm-pop-role">{s.role}</span>
                        {elapsed && <span className="devx-swarm-pop-time">{elapsed}</span>}
                      </span>
                      <span className="devx-swarm-pop-sub">
                        {shortModel(s.model)} · {s.currentAction || s.liveSnippet || statusLabel(lang, s.status)}
                      </span>
                    </span>
                  </button>
                  {(s.status === 'running' || s.status === 'queued') && (
                    <button
                      type="button"
                      className="devx-sub-stop-btn"
                      title={tr(lang, 'Остановить')}
                      onClick={() =>
                        void client.call('session.subagentStop', { s: sessionId, id: s.id }).catch(() => {})
                      }
                    >
                      <IconX size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});

export const SubagentSwarmCard = memo(function SubagentSwarmCard({
  client,
  sessionId,
  onInspect,
  inspectedId,
  itemsOverride,
}: {
  client: DesktopCoreClient;
  sessionId: string;
  onInspect: (id: string) => void;
  inspectedId: string | null;
  itemsOverride?: SubagentItem[];
}) {
  const lang = useAppLang();
  const storeSubagents = useAgentStore((s) => s.subagents);
  const subagents = itemsOverride ?? storeSubagents;
  const [expanded, setExpanded] = useState(true);
  const [filter, setFilter] = useState<SwarmFilter>('all');
  const [now, setNow] = useState(() => Date.now());

  const runningCount = useMemo(
    () => subagents.filter((s) => s.status === 'running').length,
    [subagents],
  );
  const queuedCount = useMemo(
    () => subagents.filter((s) => s.status === 'queued').length,
    [subagents],
  );
  const completedCount = useMemo(
    () => subagents.filter((s) => s.status === 'completed').length,
    [subagents],
  );
  const failedCount = useMemo(
    () => subagents.filter((s) => s.status === 'failed' || s.status === 'stopped').length,
    [subagents],
  );

  const hasActive = runningCount > 0 || queuedCount > 0;

  useEffect(() => {
    if (!hasActive) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [hasActive]);

  const filtered = useMemo(() => {
    if (filter === 'all') return subagents;
    if (filter === 'failed') return subagents.filter((s) => s.status === 'failed' || s.status === 'stopped');
    return subagents.filter((s) => s.status === filter);
  }, [subagents, filter]);

  if (subagents.length === 0) return null;

  const doneCount = completedCount + failedCount;
  const pct = subagents.length > 0 ? Math.round((doneCount / subagents.length) * 100) : 0;

  return (
    <section className={`devx-swarm-card devx-ag-card-in${hasActive ? ' active' : ''}`}>
      <div className="devx-swarm-head">
        <button
          type="button"
          className="devx-swarm-title-btn"
          onClick={() => setExpanded((v) => !v)}
        >
          <span className="devx-swarm-orb">
            <IconHierarchy3 size={14} />
          </span>
          <span className="devx-swarm-title-text">
            {tr(lang, 'Оркестр')} · {subagents.length}
          </span>
          <span className="devx-swarm-stats">
            {runningCount > 0 && <span className="devx-swarm-stat running">{runningCount} {tr(lang, 'Активные').toLowerCase()}</span>}
            {queuedCount > 0 && <span className="devx-swarm-stat queued">{queuedCount} {tr(lang, 'Очередь').toLowerCase()}</span>}
            {completedCount > 0 && <span className="devx-swarm-stat done">{completedCount} {tr(lang, 'Готово').toLowerCase()}</span>}
            {failedCount > 0 && <span className="devx-swarm-stat err">{failedCount} {tr(lang, 'Ошибки').toLowerCase()}</span>}
          </span>
          <IconChevronRight size={14} className={`devx-tool-chev${expanded ? ' rot' : ''}`} />
        </button>

        {hasActive && (
          <button
            type="button"
            className="devx-swarm-stop-all"
            onClick={() =>
              void client.call('session.subagentStop', { s: sessionId, id: 'all' }).catch(() => {})
            }
          >
            <IconPlayerStop size={13} />
            <span>{tr(lang, 'Остановить всех')}</span>
          </button>
        )}
      </div>

      <div className="devx-swarm-progress-track" aria-hidden="true">
        <div
          className={`devx-swarm-progress-fill${hasActive ? ' running' : ''}`}
          style={{ width: `${Math.max(hasActive ? 6 : 0, pct)}%` }}
        />
      </div>

      <div className={`devx-ag-collapse${expanded ? ' open' : ''}`}>
        <div className="devx-ag-collapse-inner">
          {subagents.length > 4 && (
            <div className="devx-swarm-filters">
              {(
                [
                  { id: 'all', label: tr(lang, 'Все'), count: subagents.length },
                  { id: 'running', label: tr(lang, 'Активные'), count: runningCount },
                  { id: 'queued', label: tr(lang, 'Очередь'), count: queuedCount },
                  { id: 'completed', label: tr(lang, 'Готово'), count: completedCount },
                  ...(failedCount > 0 ? [{ id: 'failed' as const, label: tr(lang, 'Ошибки'), count: failedCount }] : []),
                ] as Array<{ id: SwarmFilter; label: string; count: number }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`devx-swarm-filter-pill${filter === tab.id ? ' active' : ''}`}
                  onClick={() => setFilter(tab.id)}
                >
                  <span>{tab.label}</span>
                  <span className="devx-swarm-filter-count">{tab.count}</span>
                </button>
              ))}
            </div>
          )}

          <div className="devx-swarm-list">
            {filtered.map((sub, idx) => {
              const elapsed = sub.startedAt ? formatDurationShort((sub.endedAt ?? now) - sub.startedAt) : null;
              const isInspected = inspectedId === sub.id;
              return (
                <div
                  key={sub.id}
                  className={`devx-subagent-row status-${sub.status}${isInspected ? ' selected' : ''}`}
                  style={{ animationDelay: `${Math.min(idx, 12) * 28}ms` }}
                >
                  <button
                    type="button"
                    className="devx-subagent-main"
                    onClick={() => onInspect(sub.id)}
                  >
                    <span className={`devx-sub-dot ${sub.status}`}>
                      {sub.status === 'completed' ? (
                        <IconCheck size={10} stroke={3} />
                      ) : sub.status === 'failed' || sub.status === 'stopped' ? (
                        <IconX size={10} stroke={3} />
                      ) : sub.status === 'queued' ? (
                        <IconClock size={10} />
                      ) : (
                        <IconCircleDot size={11} />
                      )}
                    </span>

                    <div className="devx-subagent-body">
                      <div className="devx-subagent-top">
                        <ModelBrandIcon model={sub.model} provider={sub.provider} size={13} />
                        <span className="devx-subagent-role">{sub.role}</span>
                        <span className="devx-subagent-model">{shortModel(sub.model)}</span>
                        <span className="devx-subagent-mode">
                          {sub.mode === 'read_only' ? tr(lang, 'Чтение') : tr(lang, 'Полный доступ')}
                        </span>
                      </div>
                      <div className="devx-subagent-snippet">
                        {sub.liveReasoning || sub.liveSnippet || sub.currentAction || statusLabel(lang, sub.status)}
                      </div>
                    </div>

                    <div className="devx-subagent-meta">
                      {elapsed && <span className="devx-subagent-time">{elapsed}</span>}
                      <span className="devx-subagent-open" title={tr(lang, 'Открыть')}>
                        <IconEye size={13} />
                      </span>
                    </div>
                  </button>

                  {(sub.status === 'running' || sub.status === 'queued') && (
                    <button
                      type="button"
                      className="devx-sub-stop-btn"
                      title={tr(lang, 'Остановить')}
                      onClick={() =>
                        void client.call('session.subagentStop', { s: sessionId, id: sub.id }).catch(() => {})
                      }
                    >
                      <IconPlayerStop size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
});
