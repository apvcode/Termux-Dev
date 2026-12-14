import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconArrowUp,
  IconCheck,
  IconChevronRight,
  IconFileCode,
  IconHierarchy3,
  IconLoader2,
  IconPlayerStop,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { MarkdownView } from '../../components/MarkdownView';
import { ModelBrandIcon } from '../../components/ModelBrandIcon';
import { tr, useAppLang } from '../../i18n';
import {
  type SubagentDetail,
  type SubagentItem,
  type SubagentLogEntry,
  useAgentStore,
} from '../../stores/agentStore';

function shortModel(model: string): string {
  const parts = model.split('/');
  return parts[parts.length - 1] || model;
}

function statusText(lang: ReturnType<typeof useAppLang>, status: SubagentItem['status']): string {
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

function formatStepHeadline(
  lang: ReturnType<typeof useAppLang>,
  toolName: string,
  rawDesc: string,
  done: boolean,
): { title: string; detail?: string } {
  const clean = (rawDesc || toolName || 'tool').replace(/^[→\s]+/, '').trim();
  const low = (toolName || '').toLowerCase();

  if (low.includes('read') || low.includes('view')) {
    const target = clean.replace(/^(Read|View)\s+/i, '').trim();
    return {
      title: done ? tr(lang, 'Прочитал') : tr(lang, 'Читаю файл'),
      detail: target || undefined,
    };
  }
  if (low.includes('list') || low === 'list_dir') {
    const target = clean.replace(/^(List|Ls)\s+/i, '').trim();
    return {
      title: done ? tr(lang, 'Просмотрено') : tr(lang, 'Смотрю файл'),
      detail: target || undefined,
    };
  }
  if (low.includes('search') || low.includes('grep') || low.includes('find')) {
    const target = clean.replace(/^(Search|Grep|Find)\s+/i, '').trim();
    return {
      title: done ? tr(lang, 'Найдено') : tr(lang, 'Ищу…'),
      detail: target || undefined,
    };
  }
  if (low.includes('edit') || low.includes('write') || low.includes('patch')) {
    const target = clean.replace(/^(Edit|Write|Patch|Update)\s+/i, '').trim();
    return {
      title: done ? tr(lang, 'Изменил') : tr(lang, 'Изменяю файл'),
      detail: target || undefined,
    };
  }
  if (low.includes('bash') || low.includes('exec') || low.includes('run') || low.includes('shell')) {
    const target = clean.replace(/^Run:\s*/i, '').trim();
    return {
      title: done ? tr(lang, 'Выполнил') : tr(lang, 'Выполняю команду'),
      detail: target || undefined,
    };
  }
  return { title: clean };
}

type MergedDrawerEntry =
  | { kind: 'thought'; at: number; text: string }
  | { kind: 'assistant'; at: number; text: string }
  | { kind: 'error'; at: number; text: string }
  | { kind: 'system' | 'user'; at: number; text: string }
  | { kind: 'tool'; at: number; title: string; detail?: string; result?: string; done: boolean };

function buildMergedLogs(
  lang: ReturnType<typeof useAppLang>,
  logs: SubagentLogEntry[],
  subagentDone: boolean,
): MergedDrawerEntry[] {
  const out: MergedDrawerEntry[] = [];
  const pendingTools: Array<{ index: number; toolName: string }> = [];

  for (const entry of logs) {
    if (entry.kind === 'tool_start') {
      const tn = entry.toolName || 'tool';
      const head = formatStepHeadline(lang, tn, entry.text || tn, subagentDone);
      const idx = out.length;
      out.push({
        kind: 'tool',
        at: entry.at,
        title: head.title,
        detail: head.detail,
        done: subagentDone,
      });
      pendingTools.push({ index: idx, toolName: tn });
    } else if (entry.kind === 'tool_end') {
      const tn = entry.toolName || 'tool';
      const matchPos = pendingTools.findIndex((p) => p.toolName === tn);
      if (matchPos >= 0) {
        const [{ index }] = pendingTools.splice(matchPos, 1);
        const existing = out[index];
        if (existing && existing.kind === 'tool') {
          existing.done = true;
          existing.result = entry.result;
        }
      } else {
        const head = formatStepHeadline(lang, tn, tn, true);
        out.push({
          kind: 'tool',
          at: entry.at,
          title: head.title,
          detail: head.detail,
          result: entry.result,
          done: true,
        });
      }
    } else {
      out.push({
        kind: entry.kind,
        at: entry.at,
        text: entry.text,
      });
    }
  }
  return out;
}

const TimelineToolNode = memo(function TimelineToolNode({
  item,
  isLast,
}: {
  item: Extract<MergedDrawerEntry, { kind: 'tool' }>;
  isLast: boolean;
}) {
  const [open, setOpen] = useState(false);
  const hasOutput = Boolean(item.result && item.result.trim());

  return (
    <div className="devx-qwen-node">
      <div className="devx-qwen-rail">
        <span className={`devx-qwen-badge${item.done ? ' done' : ' active'}`}>
          {item.done ? (
            <IconCheck size={11} stroke={2.6} />
          ) : (
            <IconLoader2 size={12} className="devx-spin" />
          )}
        </span>
        {!isLast && <span className="devx-qwen-line" />}
      </div>
      <div className="devx-qwen-content">
        <button
          type="button"
          className="devx-sub-timeline-tool-btn"
          disabled={!hasOutput}
          onClick={() => hasOutput && setOpen((v) => !v)}
        >
          <span className="devx-qwen-step-title">{item.title}</span>
          {hasOutput && (
            <IconChevronRight size={12} className={`devx-tool-chev${open ? ' rot' : ''}`} />
          )}
        </button>
        {item.detail && <div className="devx-qwen-step-detail">{item.detail}</div>}
        {hasOutput && (
          <div className={`devx-ag-collapse${open ? ' open' : ''}`}>
            <div className="devx-ag-collapse-inner">
              <pre className="devx-sub-log-pre">{item.result}</pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

export const SubagentInspectorDrawer = memo(function SubagentInspectorDrawer({
  client,
  sessionId,
  subagentId,
  onClose,
  onNotify,
  detailOverride,
}: {
  client: DesktopCoreClient;
  sessionId: string;
  subagentId: string | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
  detailOverride?: SubagentDetail | SubagentItem | null;
}) {
  const lang = useAppLang();
  const subagents = useAgentStore((s) => s.subagents);
  const subagentDetails = useAgentStore((s) => s.subagentDetails);
  const setSubagentDetail = useAgentStore((s) => s.setSubagentDetail);

  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const summary = subagentId ? subagents.find((s) => s.id === subagentId) ?? null : null;
  const detail = subagentId ? subagentDetails[subagentId] ?? null : null;
  const item = detail ?? summary ?? detailOverride ?? null;
  const detailLogs = detail ?? (detailOverride && 'logs' in detailOverride ? detailOverride : null);
  const open = Boolean(subagentId && item);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!subagentId || !sessionId) return;
    let cancelled = false;
    const fetchDetail = async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      try {
        const res = await client.call<any>('session.subagentInspect', { s: sessionId, id: subagentId });
        if (!cancelled && res && res.id) {
          setSubagentDetail(res);
        }
      } catch {
        // Keep cached summary visible.
      } finally {
        if (!cancelled && showSpinner) setLoading(false);
      }
    };

    void fetchDetail(true);
    const interval = summary && (summary.status === 'running' || summary.status === 'queued')
      ? window.setInterval(() => void fetchDetail(false), 1200)
      : null;

    return () => {
      cancelled = true;
      if (interval !== null) window.clearInterval(interval);
    };
  }, [client, sessionId, subagentId, summary?.status, summary?.toolsCount, setSubagentDetail]);

  useEffect(() => {
    if (!bodyRef.current) return;
    bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [detail?.logs.length]);

  const isRunning = item?.status === 'running' || item?.status === 'queued';
  const mergedLogs = useMemo(
    () => buildMergedLogs(lang, detailLogs?.logs ?? [], !isRunning),
    [lang, detailLogs?.logs, isRunning],
  );
  const visibleLogs = useMemo(
    () => mergedLogs.filter((e, i) => !(e.kind === 'user' && i === 0)),
    [mergedLogs],
  );

  const handleSend = async () => {
    const clean = draft.trim();
    if (!clean || !subagentId || sending) return;
    setSending(true);
    try {
      await client.call('session.subagentSend', { s: sessionId, id: subagentId, message: clean });
      setDraft('');
      const refreshed = await client.call<any>('session.subagentInspect', { s: sessionId, id: subagentId }).catch(() => null);
      if (refreshed?.id) setSubagentDetail(refreshed);
    } catch (err: any) {
      onNotify(err?.message ?? tr(lang, 'Не удалось отправить сообщение субагенту'));
    } finally {
      setSending(false);
    }
  };

  const handleStop = async () => {
    if (!subagentId) return;
    try {
      await client.call('session.subagentStop', { s: sessionId, id: subagentId });
    } catch (err: any) {
      onNotify(err?.message ?? tr(lang, 'Не удалось остановить субагента'));
    }
  };

  return (
    <aside className={`devx-thinking-drawer devx-subagent-drawer${open ? ' open' : ''}`} aria-hidden={!open}>
      <div className="devx-thinking-drawer-inner devx-subagent-drawer-inner">
        <div className="devx-thinking-drawer-head">
          <div className="devx-thinking-drawer-title-wrap" style={{ minWidth: 0, flex: 1 }}>
            {item ? (
              <ModelBrandIcon model={item.model} provider={item.provider} size={15} />
            ) : (
              <IconHierarchy3 size={15} />
            )}
            <span
              className="devx-thinking-drawer-title"
              style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            >
              {item ? item.role : tr(lang, 'Инспектор субагента')}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {item && isRunning && (
              <button
                type="button"
                className="devx-swarm-stop-all"
                onClick={() => void handleStop()}
                title={tr(lang, 'Остановить')}
              >
                <IconPlayerStop size={12} />
                <span>{tr(lang, 'Остановить')}</span>
              </button>
            )}
            <button
              type="button"
              className="devx-icon-btn"
              onClick={onClose}
              title={tr(lang, 'Закрыть')}
            >
              <IconX size={17} />
            </button>
          </div>
        </div>

        {item && (
          <div className="devx-subagent-drawer-meta">
            <span className={`devx-sub-status-chip ${item.status}`}>{statusText(lang, item.status)}</span>
            <span className="devx-sub-meta-chip">{shortModel(item.model)}</span>
            <span className="devx-sub-meta-chip">
              {item.mode === 'read_only' ? tr(lang, 'Чтение') : tr(lang, 'Полный доступ')}
            </span>
            {(item.tokensIn > 0 || item.tokensOut > 0) && (
              <span className="devx-sub-meta-chip">
                {tr(lang, 'Токены: {0} вх · {1} исх', item.tokensIn.toLocaleString(), item.tokensOut.toLocaleString())}
              </span>
            )}
            {item.cost > 0 && (
              <span className="devx-sub-meta-chip">
                {`$${item.cost.toFixed(4)}`}
              </span>
            )}
          </div>
        )}

        <div className="devx-thinking-drawer-body" ref={bodyRef}>
          {detailLogs?.prompt && (
            <div className="devx-sub-prompt-box">
              <button
                type="button"
                className="devx-sub-prompt-toggle"
                onClick={() => setPromptOpen((v) => !v)}
              >
                <span className="devx-sub-section-label" style={{ marginBottom: 0 }}>
                  {tr(lang, 'Задача')}
                </span>
                <IconChevronRight size={12} className={`devx-tool-chev${promptOpen ? ' rot' : ''}`} />
              </button>
              <div className={`devx-ag-collapse${promptOpen ? ' open' : ''}`}>
                <div className="devx-ag-collapse-inner">
                  <div className="devx-sub-prompt-text">{detailLogs.prompt}</div>
                </div>
              </div>
            </div>
          )}

          {item && item.filesTouched.length > 0 && (
            <div className="devx-sub-files-box">
              <div className="devx-sub-section-label">{tr(lang, 'Затронутые файлы')}</div>
              <div className="devx-sub-files-chips">
                {item.filesTouched.map((f) => (
                  <span key={f} className="devx-file-chip">
                    <IconFileCode size={12} />
                    <span>{f}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {visibleLogs.length === 0 ? (
            <div className="devx-empty-note" style={{ padding: '16px 4px' }}>
              {loading && <IconLoader2 size={13} className="devx-spin" style={{ marginRight: 6 }} />}
              {item?.liveReasoning ? (
                <div className="devx-qwen-thought-body">
                  <MarkdownView text={item.liveReasoning} serif={false} />
                </div>
              ) : (
                item?.liveSnippet || item?.currentAction || tr(lang, 'Нет записей размышлений.')
              )}
            </div>
          ) : (
            <div className="devx-qwen-timeline">
              {visibleLogs.map((entry, idx) => {
                const isLast = idx === visibleLogs.length - 1;
                if (entry.kind === 'tool') {
                  return <TimelineToolNode key={`${entry.at}-${idx}`} item={entry} isLast={isLast} />;
                }
                if (entry.kind === 'thought') {
                  const activeThought = isRunning && isLast;
                  return (
                    <div key={`${entry.at}-${idx}`} className="devx-qwen-node">
                      <div className="devx-qwen-rail">
                        <span className={`devx-qwen-badge${activeThought ? ' active' : ' done'}`}>
                          {activeThought ? (
                            <IconLoader2 size={12} className="devx-spin" />
                          ) : (
                            <IconCheck size={11} stroke={2.6} />
                          )}
                        </span>
                        {!isLast && <span className="devx-qwen-line" />}
                      </div>
                      <div className="devx-qwen-content">
                        <div className="devx-qwen-step-title">{tr(lang, 'Размышления')}</div>
                        <div className="devx-qwen-thought-body">
                          <MarkdownView text={entry.text} serif={false} />
                        </div>
                      </div>
                    </div>
                  );
                }
                if (entry.kind === 'assistant') {
                  return (
                    <div key={`${entry.at}-${idx}`} className="devx-qwen-node">
                      <div className="devx-qwen-rail">
                        <span className="devx-qwen-badge done">
                          <IconCheck size={11} stroke={2.6} />
                        </span>
                        {!isLast && <span className="devx-qwen-line" />}
                      </div>
                      <div className="devx-qwen-content">
                        <div className="devx-qwen-step-title">{tr(lang, 'Результат')}</div>
                        <div className="devx-sub-log-md">
                          <MarkdownView text={entry.text} serif={false} />
                        </div>
                      </div>
                    </div>
                  );
                }
                if (entry.kind === 'error') {
                  return (
                    <div key={`${entry.at}-${idx}`} className="devx-qwen-node">
                      <div className="devx-qwen-rail">
                        <span className="devx-qwen-badge error">
                          <IconX size={11} stroke={2.5} />
                        </span>
                        {!isLast && <span className="devx-qwen-line" />}
                      </div>
                      <div className="devx-qwen-content">
                        <div className="devx-sub-drawer-err">{entry.text}</div>
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={`${entry.at}-${idx}`} className="devx-qwen-node">
                    <div className="devx-qwen-rail">
                      <span className="devx-qwen-badge done">
                        <IconCheck size={11} stroke={2.6} />
                      </span>
                      {!isLast && <span className="devx-qwen-line" />}
                    </div>
                    <div className="devx-qwen-content">
                      <div className="devx-sub-log-note">{entry.text}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="devx-subagent-drawer-footer">
          <div className={`devx-subagent-reply-pill${draft.trim() ? ' ready' : ''}`}>
            <input
              type="text"
              className="devx-subagent-reply-input"
              placeholder={tr(lang, 'Написать субагенту…')}
              value={draft}
              disabled={sending}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
            <button
              type="button"
              className={`devx-subagent-reply-btn${draft.trim() ? ' ready' : ''}`}
              disabled={!draft.trim() || sending}
              onClick={() => void handleSend()}
              title={tr(lang, 'Отправить')}
            >
              {sending ? <IconLoader2 size={15} className="devx-spin" /> : <IconArrowUp size={16} stroke={2.2} />}
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
});
