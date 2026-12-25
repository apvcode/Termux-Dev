import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconArrowUp,
  IconChevronRight,
  IconFolder,
  IconLoader2,
  IconPlayerStopFilled,
  IconSearch,
  IconTerminal2,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { MarkdownView } from '../../components/MarkdownView';
import { ModelBrandIcon } from '../../components/ModelBrandIcon';
import { tr, useAppLang } from '../../i18n';
import {
  type SubagentDetail,
  type SubagentItem,
  type SubagentLogEntry,
  useAgentStore,
} from '../../stores/agentStore';
import { formatCompactTokens, formatDurationMs } from '../../utils/formatDuration';

function shortModel(model: string): string {
  const parts = model.split('/');
  return parts[parts.length - 1] || model;
}

function shortTarget(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const looksLikePath =
    /^(?:[a-zA-Z]:[\\/]|\\\\|\.?\.?[\\/]|~[\\/]|[^\s:*?"<>|]+[\\/])/.test(trimmed) &&
    !/[*?"<>|]/.test(trimmed);
  if (looksLikePath && (trimmed.includes('/') || trimmed.includes('\\'))) {
    const parts = trimmed.replace(/\\/g, '/').split('/').filter(Boolean);
    return parts[parts.length - 1] || trimmed;
  }
  return trimmed.length > 72 ? trimmed.slice(0, 72) + '…' : trimmed;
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

type StepKind = 'file' | 'dir' | 'search' | 'shell' | 'other';

function extractSubagentFile(toolName: string, rawDesc: string, args?: string): string | undefined {
  const low = (toolName || '').toLowerCase();
  const isFileTool = /file|read|write|edit|view|patch/.test(low);
  if (args) {
    try {
      const obj = JSON.parse(args);
      const p = obj?.path || obj?.file || obj?.filePath || obj?.target_file || obj?.TargetFile || obj?.AbsolutePath;
      if (typeof p === 'string' && p.trim()) return p.trim();
    } catch {}
  }
  if (!isFileTool) return undefined;
  const cleaned = (rawDesc || '')
    .replace(/^[→\s]+/, '')
    .replace(/^(Read|View|Edit|Write|Patch|Update)\s+/i, '')
    .replace(/\s*\(lines?\s+[\d-]+\)\s*$/i, '')
    .replace(/:\d+(?:-\d+)?$/, '')
    .trim();
  if (!cleaned) return undefined;
  const m = cleaned.match(/([^\s"'`]+\.[a-z0-9]{1,10})/i);
  if (m) return m[1];
  const base = cleaned.split(/[\\/]/).pop() || '';
  if (/^(dockerfile|makefile|procfile|rakefile|gemfile|license|readme|\.gitignore|\.env(?:\..+)?)$/i.test(base)) {
    return cleaned;
  }
  return undefined;
}

function formatStepRow(
  lang: ReturnType<typeof useAppLang>,
  toolName: string,
  rawDesc: string,
  done: boolean,
  args?: string,
): { verb: string; target: string; fullTarget: string; isFile: boolean; filePath?: string; kind: StepKind } {
  const clean = (rawDesc || toolName || 'tool').replace(/^[→\s]+/, '').trim();
  const low = (toolName || '').toLowerCase();
  const extractedFile = extractSubagentFile(toolName, rawDesc, args);

  if (low.includes('read') || low.includes('view')) {
    const full = clean.replace(/^(Read|View)\s+/i, '').trim();
    return {
      verb: done ? tr(lang, 'Прочитал') : tr(lang, 'Читаю'),
      target: shortTarget(full),
      fullTarget: full,
      isFile: true,
      filePath: extractedFile || full,
      kind: 'file',
    };
  }
  if (low.includes('list') || low === 'list_dir') {
    const full = clean.replace(/^(List|Ls)\s+/i, '').trim();
    return {
      verb: done ? tr(lang, 'Просмотрено') : tr(lang, 'Смотрю'),
      target: shortTarget(full),
      fullTarget: full,
      isFile: false,
      kind: 'dir',
    };
  }
  if (low.includes('search') || low.includes('grep') || low.includes('find')) {
    const full = clean.replace(/^(Search|Grep|Find)\s+/i, '').trim();
    return {
      verb: done ? tr(lang, 'Нашёл') : tr(lang, 'Ищу'),
      target: shortTarget(full),
      fullTarget: full,
      isFile: false,
      kind: 'search',
    };
  }
  if (low.includes('edit') || low.includes('write') || low.includes('patch')) {
    const full = clean.replace(/^(Edit|Write|Patch|Update)\s+/i, '').trim();
    return {
      verb: done ? tr(lang, 'Изменил') : tr(lang, 'Изменяю'),
      target: shortTarget(full),
      fullTarget: full,
      isFile: true,
      filePath: extractedFile || full,
      kind: 'file',
    };
  }
  if (low.includes('bash') || low.includes('exec') || low.includes('run') || low.includes('shell')) {
    const full = clean.replace(/^(Run|Ran):\s*/i, '').replace(/^(Run|Ran)\s+/i, '').trim();
    return {
      verb: done ? tr(lang, 'Выполнил') : tr(lang, 'Выполняю'),
      target: shortTarget(full),
      fullTarget: full,
      isFile: false,
      kind: 'shell',
    };
  }
  return {
    verb: shortTarget(clean),
    target: '',
    fullTarget: clean,
    isFile: Boolean(extractedFile),
    filePath: extractedFile,
    kind: extractedFile ? 'file' : 'other',
  };
}

type MergedDrawerEntry =
  | { kind: 'thought'; at: number; text: string }
  | { kind: 'assistant'; at: number; text: string }
  | { kind: 'error'; at: number; text: string }
  | { kind: 'system' | 'user'; at: number; text: string }
  | {
      kind: 'tool';
      at: number;
      verb: string;
      target: string;
      fullTarget: string;
      isFile: boolean;
      filePath?: string;
      stepKind: StepKind;
      result?: string;
      done: boolean;
    };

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
      const head = formatStepRow(lang, tn, entry.text || tn, subagentDone, entry.args);
      const idx = out.length;
      out.push({
        kind: 'tool',
        at: entry.at,
        verb: head.verb,
        target: head.target,
        fullTarget: head.fullTarget,
        isFile: head.isFile,
        filePath: head.filePath,
        stepKind: head.kind,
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
          const updated = formatStepRow(lang, tn, existing.fullTarget || tn, true);
          existing.verb = updated.verb;
        }
      } else {
        const head = formatStepRow(lang, tn, tn, true);
        out.push({
          kind: 'tool',
          at: entry.at,
          verb: head.verb,
          target: head.target,
          fullTarget: head.fullTarget,
          isFile: head.isFile,
          filePath: head.filePath,
          stepKind: head.kind,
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

const FlatStepRow = memo(function FlatStepRow({
  item,
}: {
  item: Extract<MergedDrawerEntry, { kind: 'tool' }>;
}) {
  const [open, setOpen] = useState(false);
  const hasOutput = Boolean(item.result && item.result.trim());
  const iconFile = item.isFile ? (item.filePath || item.target) : '';

  return (
    <div className="devx-subv-step">
      <button
        type="button"
        className={`devx-subv-step-btn${hasOutput ? ' clickable' : ''}`}
        disabled={!hasOutput}
        onClick={() => hasOutput && setOpen((v) => !v)}
        title={item.fullTarget}
      >
        {!iconFile && item.stepKind === 'dir' && <IconFolder size={13} className="devx-subv-step-ico" />}
        {!iconFile && item.stepKind === 'search' && <IconSearch size={13} className="devx-subv-step-ico" />}
        {!iconFile && item.stepKind === 'shell' && <IconTerminal2 size={13} className="devx-subv-step-ico" />}
        <span className="devx-subv-step-verb">{item.verb}</span>
        {iconFile && (
          <FileTypeIcon name={iconFile} size={14} strokeWidth={1.9} className="devx-ag-file-ico" />
        )}
        {item.target && <span className="devx-subv-step-target">{item.target}</span>}
        {hasOutput && (
          <IconChevronRight
            size={12}
            className={`devx-tool-chev devx-subv-chev${open ? ' rot' : ''}`}
          />
        )}
      </button>
      {hasOutput && open && (
        <pre className="devx-subv-step-pre">{item.result}</pre>
      )}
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
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [workOpen, setWorkOpen] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [thoughtsOpen, setThoughtsOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const asideRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);

  const summary = subagentId ? subagents.find((s) => s.id === subagentId) ?? null : null;
  const detail = subagentId ? subagentDetails[subagentId] ?? null : null;
  const item = detail ?? summary ?? detailOverride ?? null;
  const detailLogs = detail ?? (detailOverride && 'logs' in detailOverride ? detailOverride : null);
  const open = Boolean(subagentId && item);
  const isRunning = item?.status === 'running' || item?.status === 'queued';

  useEffect(() => {
    setWorkOpen(false);
    setPromptOpen(false);
    setStepsOpen(false);
    setThoughtsOpen(false);
  }, [subagentId]);

  useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    (el as HTMLElement & { inert?: boolean }).inert = !open;
  }, [open]);

  useEffect(() => {
    if (!open || !isRunning) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, isRunning]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !ev.defaultPrevented) {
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
    setInspectError(null);
    const fetchDetail = async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      try {
        const res = await client.call<any>('session.subagentInspect', { s: sessionId, id: subagentId });
        if (!cancelled && res && res.id) {
          setSubagentDetail(res);
          setInspectError(null);
        }
      } catch (err: any) {
        if (!cancelled && showSpinner) {
          setInspectError(err?.message ?? tr(lang, 'Не удалось загрузить данные субагента'));
        }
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
  }, [client, sessionId, subagentId, summary?.status, setSubagentDetail, lang]);

  useEffect(() => {
    if (!bodyRef.current || !nearBottomRef.current) return;
    bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [detail?.logs.length, item?.liveReasoning]);

  const elapsedMs = item?.startedAt
    ? Math.max(0, (item.endedAt ?? (isRunning ? nowMs : item.startedAt)) - item.startedAt)
    : 0;

  const mergedLogs = useMemo(
    () => buildMergedLogs(lang, detailLogs?.logs ?? [], !isRunning),
    [lang, detailLogs?.logs, isRunning],
  );
  const visibleLogs = useMemo(
    () => mergedLogs.filter((e, i) => !(e.kind === 'user' && i === 0)),
    [mergedLogs],
  );

  const toolSteps = useMemo(
    () => visibleLogs.filter((e): e is Extract<MergedDrawerEntry, { kind: 'tool' }> => e.kind === 'tool'),
    [visibleLogs],
  );
  const thoughtEntries = useMemo(
    () => visibleLogs.filter((e): e is Extract<MergedDrawerEntry, { kind: 'thought' }> => e.kind === 'thought'),
    [visibleLogs],
  );
  const errorEntries = useMemo(
    () => visibleLogs.filter((e): e is Extract<MergedDrawerEntry, { kind: 'error' }> => e.kind === 'error'),
    [visibleLogs],
  );
  const assistantEntries = useMemo(
    () => visibleLogs.filter((e): e is Extract<MergedDrawerEntry, { kind: 'assistant' }> => e.kind === 'assistant'),
    [visibleLogs],
  );
  const finalAssistant = assistantEntries.length > 0 ? assistantEntries[assistantEntries.length - 1] : null;
  const activeStep = useMemo(() => {
    for (let i = toolSteps.length - 1; i >= 0; i--) {
      if (!toolSteps[i].done) return toolSteps[i];
    }
    return toolSteps[toolSteps.length - 1] ?? null;
  }, [toolSteps]);

  const liveLineText = useMemo(() => {
    if (activeStep) {
      return `${activeStep.verb}${activeStep.target ? ' ' + activeStep.target : ''}`;
    }
    if (item?.currentAction) return shortTarget(item.currentAction);
    if (item?.liveSnippet) return shortTarget(item.liveSnippet);
    return tr(lang, 'Выполняется');
  }, [activeStep, item?.currentAction, item?.liveSnippet, lang]);

  const hasPrompt = Boolean(detailLogs?.prompt?.trim());
  const hasStepsOrThoughts = toolSteps.length > 0 || thoughtEntries.length > 0 || hasPrompt;
  const hasErrorBanner = Boolean(item?.error) && errorEntries.length === 0;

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

  const showStopInComposer = Boolean(item && isRunning && !draft.trim());

  return (
    <aside
      ref={asideRef}
      role="dialog"
      aria-label={item ? item.role : tr(lang, 'Инспектор субагента')}
      className={`devx-thinking-drawer devx-subagent-drawer${open ? ' open' : ''}`}
      aria-hidden={!open}
    >
      <div className="devx-thinking-drawer-inner devx-subagent-drawer-inner">
        {/* Clean single-row header — no pills, no blinking dots, no blue */}
        <div className="devx-subv-head">
          <span className="devx-subv-head-title" title={item?.role}>
            {item ? item.role : tr(lang, 'Инспектор субагента')}
          </span>
          {item && !isRunning && item.status !== 'completed' && (
            <span className={`devx-subv-head-status ${item.status}`}>
              {statusText(lang, item.status)}
            </span>
          )}
          <button
            type="button"
            className="devx-icon-btn"
            onClick={onClose}
            title={tr(lang, 'Закрыть')}
            aria-label={tr(lang, 'Закрыть')}
          >
            <IconX size={17} />
          </button>
        </div>

        {/* Calm minimal body matching the reference recording */}
        <div
          className="devx-thinking-drawer-body devx-subv-body"
          ref={bodyRef}
          onScroll={() => {
            const el = bodyRef.current;
            if (!el) return;
            nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          {inspectError && <div className="devx-sub-drawer-err">{inspectError}</div>}

          {loading && !detailLogs && (
            <div className="devx-subv-quiet-row">
              <IconLoader2 size={13} className="devx-spin" />
              <span>{tr(lang, 'Загрузка…')}</span>
            </div>
          )}

          {isRunning ? (
            <>
              {/* Live running state: collapsible prompt + clean active status row + expandable flat steps */}
              {hasPrompt && (
                <div className="devx-subv-section">
                  <button
                    type="button"
                    className="devx-subv-toggle"
                    onClick={() => setPromptOpen((v) => !v)}
                  >
                    <span>{tr(lang, 'Сообщение от родителя')}</span>
                    <IconChevronRight size={12} className={`devx-tool-chev devx-subv-chev${promptOpen ? ' rot' : ''}`} />
                  </button>
                  {promptOpen && <div className="devx-subv-prompt">{detailLogs!.prompt}</div>}
                </div>
              )}

              <button
                type="button"
                className="devx-subv-live-row"
                onClick={() => setWorkOpen((v) => !v)}
              >
                <span className="devx-subv-live-text">{liveLineText}</span>
                {elapsedMs > 0 && (
                  <span className="devx-subv-live-time tabular">{formatDurationMs(elapsedMs)}</span>
                )}
                {toolSteps.length > 0 && (
                  <IconChevronRight size={12} className={`devx-tool-chev devx-subv-chev${workOpen ? ' rot' : ''}`} />
                )}
              </button>

              {workOpen && toolSteps.length > 0 && (
                <div className="devx-subv-steps">
                  {toolSteps.map((step, idx) => (
                    <FlatStepRow key={`${step.at}-${idx}`} item={step} />
                  ))}
                </div>
              )}

              {finalAssistant && (
                <div className="devx-subv-answer">
                  <MarkdownView text={finalAssistant.text} serif={false} />
                </div>
              )}

              {!finalAssistant && item?.liveReasoning && workOpen && (
                <div className="devx-subv-thought">
                  <MarkdownView text={item.liveReasoning} serif={false} />
                </div>
              )}
            </>
          ) : (
            <>
              {/* Finished state: single "Worked for X >" row collapsing prompt/steps/thoughts + clean answer below */}
              {hasStepsOrThoughts && (
                <div className="devx-subv-section">
                  <button
                    type="button"
                    className="devx-subv-toggle devx-subv-worked"
                    onClick={() => setWorkOpen((v) => !v)}
                  >
                    <span className="tabular">
                      {elapsedMs > 0
                        ? tr(lang, 'Работал {0}', formatDurationMs(elapsedMs))
                        : tr(lang, 'Ход работы')}
                    </span>
                    <IconChevronRight size={12} className={`devx-tool-chev devx-subv-chev${workOpen ? ' rot' : ''}`} />
                  </button>

                  {workOpen && (
                    <div className="devx-subv-nested">
                      {hasPrompt && (
                        <div className="devx-subv-section">
                          <button
                            type="button"
                            className="devx-subv-toggle"
                            onClick={() => setPromptOpen((v) => !v)}
                          >
                            <span>{tr(lang, 'Сообщение от родителя')}</span>
                            <IconChevronRight size={12} className={`devx-tool-chev devx-subv-chev${promptOpen ? ' rot' : ''}`} />
                          </button>
                          {promptOpen && <div className="devx-subv-prompt">{detailLogs!.prompt}</div>}
                        </div>
                      )}

                      {toolSteps.length > 0 && (
                        <div className="devx-subv-section">
                          <button
                            type="button"
                            className="devx-subv-toggle"
                            onClick={() => setStepsOpen((v) => !v)}
                          >
                            <span>{tr(lang, 'Файлы и команды')}</span>
                            <IconChevronRight size={12} className={`devx-tool-chev devx-subv-chev${stepsOpen ? ' rot' : ''}`} />
                          </button>
                          {stepsOpen && (
                            <div className="devx-subv-steps">
                              {toolSteps.map((step, idx) => (
                                <FlatStepRow key={`${step.at}-${idx}`} item={step} />
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {thoughtEntries.length > 0 && (
                        <div className="devx-subv-section">
                          <button
                            type="button"
                            className="devx-subv-toggle"
                            onClick={() => setThoughtsOpen((v) => !v)}
                          >
                            <span>{tr(lang, 'Размышления')}</span>
                            <IconChevronRight size={12} className={`devx-tool-chev devx-subv-chev${thoughtsOpen ? ' rot' : ''}`} />
                          </button>
                          {thoughtsOpen && (
                            <div className="devx-subv-thought">
                              {thoughtEntries.map((t, i) => (
                                <MarkdownView key={`${t.at}-${i}`} text={t.text} serif={false} />
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {finalAssistant ? (
                <div className="devx-subv-answer">
                  <MarkdownView text={finalAssistant.text} serif={false} />
                </div>
              ) : !loading && !hasStepsOrThoughts ? (
                <div className="devx-subv-quiet-row">
                  <span>{item?.liveSnippet || tr(lang, 'Нет записей размышлений.')}</span>
                </div>
              ) : null}
            </>
          )}

          {errorEntries.map((e, i) => (
            <div key={`${e.at}-${i}`} className="devx-sub-drawer-err">
              {e.text}
            </div>
          ))}
          {hasErrorBanner && <div className="devx-sub-drawer-err">{item!.error}</div>}
        </div>

        {/* Video-style rounded composer with model + usage bar inside */}
        <div className="devx-subv-footer">
          <div className="devx-subv-composer">
            <input
              type="text"
              className="devx-subv-input"
              placeholder={
                isRunning
                  ? tr(lang, 'Написать субагенту…')
                  : tr(lang, 'Отправить уточнение субагенту…')
              }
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
            <div className="devx-subv-composer-bar">
              <div className="devx-subv-composer-meta">
                {item && (
                  <>
                    <ModelBrandIcon model={item.model} provider={item.provider} size={13} />
                    <span className="devx-subv-model" title={item.model}>
                      {shortModel(item.model)}
                    </span>
                  </>
                )}
                {item && (item.tokensIn > 0 || item.tokensOut > 0) && (
                  <span
                    className="devx-subv-usage tabular"
                    title={`${item.tokensIn.toLocaleString()} in · ${item.tokensOut.toLocaleString()} out`}
                  >
                    {`· ${formatCompactTokens(item.tokensIn)}/${formatCompactTokens(item.tokensOut)}`}
                  </span>
                )}
                {item && item.cost > 0 && (
                  <span className="devx-subv-usage tabular">{`· $${item.cost.toFixed(4)}`}</span>
                )}
              </div>

              {showStopInComposer ? (
                <button
                  type="button"
                  className="devx-subv-stop-btn"
                  onClick={() => void handleStop()}
                  title={tr(lang, 'Остановить')}
                  aria-label={tr(lang, 'Остановить')}
                >
                  <IconPlayerStopFilled size={12} />
                </button>
              ) : (
                <button
                  type="button"
                  className={`devx-subv-send-btn${draft.trim() ? ' ready' : ''}`}
                  disabled={!draft.trim() || sending}
                  onClick={() => void handleSend()}
                  title={tr(lang, 'Отправить')}
                  aria-label={tr(lang, 'Отправить')}
                >
                  {sending ? (
                    <IconLoader2 size={14} className="devx-spin" />
                  ) : (
                    <IconArrowUp size={15} stroke={2.2} />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
});
