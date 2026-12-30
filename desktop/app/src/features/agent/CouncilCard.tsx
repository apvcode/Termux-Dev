import { type CSSProperties, memo, useEffect, useMemo, useState } from 'react';
import {
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconUsersGroup,
  IconAlertCircle,
} from '@tabler/icons-react';
import { ModelBrandIcon } from '../../components/ModelBrandIcon';
import { MarkdownView } from '../../components/MarkdownView';
import { tr, useAppLang, type LangId } from '../../i18n';
import type { CouncilFeedData, CouncilMemberRun } from '../../stores/agentStore';
import { formatDurationMs } from '../../utils/formatDuration';

function shortModel(model: string): string {
  const parts = model.split('/');
  return parts[parts.length - 1] || model;
}

function formatTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function statusText(status: CouncilMemberRun['status'], lang: LangId): string {
  switch (status) {
    case 'pending':
      return tr(lang, 'Ожидает');
    case 'thinking':
      return tr(lang, 'Думает…');
    case 'responding':
      return tr(lang, 'Отвечает…');
    case 'done':
      return tr(lang, 'Готово');
    case 'error':
      return tr(lang, 'Ошибка');
  }
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^\d+\.\s+/, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/_([^_\n]+)_/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

const CouncilThinkingBlock = memo(function CouncilThinkingBlock({
  reasoning,
  isThinking,
  onOpenFile,
}: {
  reasoning: string;
  isThinking: boolean;
  onOpenFile?: (filePath: string, line?: number, endLine?: number) => void;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const trimmed = reasoning.trim();
  if (!trimmed) return null;

  const rawPreviewLine = trimmed.split('\n').filter(Boolean).slice(-1)[0] || '';
  const previewLine = stripInlineMarkdown(rawPreviewLine);

  return (
    <div className="devx-council-thinking">
      <button
        type="button"
        className="devx-council-thinking-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <IconChevronDown size={12} className={`devx-council-chev${open ? ' open' : ''}`} />
        <span className="devx-council-thinking-label">
          {isThinking ? tr(lang, 'Рассуждения…') : tr(lang, 'Рассуждения')}
        </span>
        {!open && previewLine && (
          <span className="devx-council-thinking-preview">{previewLine}</span>
        )}
      </button>
      <div className={`devx-council-collapse${open ? ' open' : ''}`}>
        <div className="devx-council-collapse-inner">
          <div className="devx-council-thinking-body">
            <MarkdownView text={trimmed} serif={false} onOpenFile={onOpenFile} />
          </div>
        </div>
      </div>
    </div>
  );
});

const CouncilMemberCard = memo(function CouncilMemberCard({
  label,
  role,
  provider,
  model,
  run,
  rowIndex,
  onOpenFile,
}: {
  label: string;
  role: string;
  provider: string;
  model: string;
  run?: CouncilMemberRun;
  rowIndex: number;
  onOpenFile?: (filePath: string, line?: number, endLine?: number) => void;
}) {
  const lang = useAppLang();
  const status = run?.status ?? 'pending';
  const durationMs =
    run?.startedAt && run?.endedAt && run.endedAt > run.startedAt
      ? run.endedAt - run.startedAt
      : null;
  const tokTotal = (run?.tokensIn ?? 0) + (run?.tokensOut ?? 0);

  return (
    <div
      className={`devx-council-member devx-council-member-${status}`}
      style={{ '--row-i': Math.min(rowIndex, 6) } as CSSProperties}
    >
      <div className="devx-council-member-head">
        <div className="devx-council-member-id">
          <span className="devx-council-avatar">
            <ModelBrandIcon model={model} provider={provider} size={15} />
          </span>
          <div className="devx-council-member-titles">
            <span className="devx-council-member-model">{shortModel(model)}</span>
            <span className="devx-council-member-role">
              {label} · {role}
            </span>
          </div>
        </div>
        <div className="devx-council-member-meta">
          {tokTotal > 0 && (
            <span className="devx-council-stat tabular-nums">{formatTokens(tokTotal)} tok</span>
          )}
          {durationMs !== null && (
            <span className="devx-council-stat tabular-nums">{formatDurationMs(durationMs)}</span>
          )}
          <span className={`devx-council-status devx-council-status-${status}`}>
            {status === 'done' && <IconCheck size={12} />}
            {status === 'error' && <IconAlertCircle size={12} />}
            {statusText(status, lang)}
          </span>
        </div>
      </div>

      {run?.reasoning ? (
        <CouncilThinkingBlock
          reasoning={run.reasoning}
          isThinking={status === 'thinking'}
          onOpenFile={onOpenFile}
        />
      ) : null}

      {run?.error ? (
        <div className="devx-council-member-error">{run.error}</div>
      ) : run?.content ? (
        <div className="devx-council-member-body">
          <MarkdownView text={run.content} serif={false} onOpenFile={onOpenFile} />
        </div>
      ) : status === 'thinking' || status === 'responding' ? (
        <div className="devx-council-member-skeleton">
          <span className="devx-council-skel-line" style={{ width: '84%' }} />
          <span className="devx-council-skel-line" style={{ width: '62%' }} />
        </div>
      ) : null}
    </div>
  );
});

export const CouncilCard = memo(function CouncilCard({
  data,
  onOpenFile,
}: {
  data: CouncilFeedData;
  onOpenFile?: (filePath: string, line?: number, endLine?: number) => void;
}) {
  const lang = useAppLang();
  const isRunning = data.status === 'running';
  const showSynthesisTab =
    data.chairman === 'first' ||
    Boolean(data.synthesis) ||
    (data.status === 'completed' && Boolean(data.finalAnswer));

  const [expanded, setExpanded] = useState(isRunning);
  const [userPickedTab, setUserPickedTab] = useState(false);
  const [activeTab, setActiveTab] = useState<'synthesis' | number>(
    (data.currentPhase === 'synthesis' || data.status === 'completed') && showSynthesisTab
      ? 'synthesis'
      : Math.max(1, Object.keys(data.rounds || {}).length || data.currentRound || 1),
  );
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isRunning) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [isRunning]);

  useEffect(() => {
    if (isRunning) {
      setExpanded(true);
    }
  }, [isRunning]);

  useEffect(() => {
    if (userPickedTab) return;
    if (data.status === 'completed' && showSynthesisTab) {
      setActiveTab('synthesis');
    } else if (data.currentPhase === 'synthesis' && showSynthesisTab) {
      setActiveTab('synthesis');
    } else if (data.currentRound >= 1 && data.currentRound <= data.totalRounds) {
      setActiveTab(data.currentRound);
    }
  }, [data.currentPhase, data.currentRound, data.status, data.totalRounds, showSynthesisTab, userPickedTab]);

  const elapsedMs = isRunning
    ? Math.max(0, now - data.startedAt)
    : (data.durationMs ?? (data.endedAt ? Math.max(0, data.endedAt - data.startedAt) : 0));

  const totalSteps = data.totalRounds + (data.chairman === 'first' ? 1 : 0);
  const progressPct = useMemo(() => {
    if (data.status === 'completed') return 100;
    if (data.currentPhase === 'synthesis') {
      return Math.min(96, Math.round(((data.totalRounds + 0.5) / Math.max(1, totalSteps)) * 100));
    }
    const r = Math.max(1, Math.min(data.totalRounds, data.currentRound));
    const roundMap = data.rounds[r] || {};
    const doneCount = Object.values(roundMap).filter((m) => m.status === 'done' || m.status === 'error').length;
    const memberRatio = data.members.length > 0 ? doneCount / data.members.length : 0;
    return Math.max(8, Math.min(94, Math.round(((r - 1 + Math.max(0.2, memberRatio)) / Math.max(1, totalSteps)) * 100)));
  }, [data.chairman, data.currentPhase, data.currentRound, data.members.length, data.rounds, data.status, data.totalRounds, totalSteps]);

  const roundNumbers = useMemo(
    () => Array.from({ length: data.totalRounds }, (_, i) => i + 1),
    [data.totalRounds],
  );

  const handleCopyFinal = () => {
    const text = data.finalAnswer || data.synthesis?.content || '';
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  };

  return (
    <div className={`devx-council-card${isRunning ? ' running' : ''}${data.status === 'error' ? ' error' : ''}`}>
      <button
        type="button"
        className="devx-council-head"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <div className="devx-council-head-left">
          <span className="devx-council-emblem">
            <IconUsersGroup size={15} />
          </span>
          <div className="devx-council-head-titles">
            <span className="devx-council-title">{tr(lang, 'Консилиум')}</span>
            <span key={data.announcement} className="devx-council-announce">
              {data.announcement}
            </span>
          </div>
        </div>
        <div className="devx-council-head-right">
          <div className="devx-council-stack">
            {data.members.slice(0, 5).map((m, i) => (
              <span
                key={m.id}
                className="devx-council-stack-icon"
                style={{ '--i': i } as CSSProperties}
                title={`${m.model} (${m.role})`}
              >
                <ModelBrandIcon model={m.model} provider={m.provider} size={13} />
              </span>
            ))}
          </div>
          {elapsedMs > 0 && (
            <span className="devx-council-stat tabular-nums">{formatDurationMs(elapsedMs)}</span>
          )}
          {typeof data.totalCost === 'number' && data.totalCost > 0 && !isRunning && (
            <span className="devx-council-stat tabular-nums">${data.totalCost.toFixed(4)}</span>
          )}
          <IconChevronDown size={15} className={`devx-council-chev${expanded ? ' open' : ''}`} />
        </div>
      </button>

      <div className="devx-council-rail">
        <div
          className={`devx-council-rail-fill${isRunning ? ' active' : ''}`}
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className={`devx-council-collapse${expanded ? ' open' : ''}`}>
        <div className="devx-council-collapse-inner">
          <div className="devx-council-body">
            <div className="devx-council-tabs" role="tablist" aria-label={tr(lang, 'Раунды консилиума')}>
              {roundNumbers.map((r) => {
                const isSelected = activeTab === r;
                const isCurrent = isRunning && data.currentPhase === 'round' && data.currentRound === r;
                return (
                  <button
                    key={r}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`devx-council-tab${isSelected ? ' active' : ''}${isCurrent ? ' current' : ''}`}
                    onClick={() => {
                      setUserPickedTab(true);
                      setActiveTab(r);
                    }}
                  >
                    {tr(lang, 'Раунд {0}', r)}
                  </button>
                );
              })}
              {showSynthesisTab && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'synthesis'}
                  className={`devx-council-tab${activeTab === 'synthesis' ? ' active' : ''}${isRunning && data.currentPhase === 'synthesis' ? ' current' : ''}`}
                  onClick={() => {
                    setUserPickedTab(true);
                    setActiveTab('synthesis');
                  }}
                >
                  {tr(lang, 'Итог')}
                </button>
              )}
            </div>

            <div key={String(activeTab)} className="devx-council-panel">
              {activeTab === 'synthesis' ? (
                <div className="devx-council-synthesis">
                  {data.synthesis && (
                    <div className="devx-council-member-head">
                      <div className="devx-council-member-id">
                        <span className="devx-council-avatar">
                          <ModelBrandIcon model={data.synthesis.model} provider={data.synthesis.provider} size={15} />
                        </span>
                        <div className="devx-council-member-titles">
                          <span className="devx-council-member-model">
                            {shortModel(data.synthesis.model)}
                          </span>
                          <span className="devx-council-member-role">
                            {data.synthesis.role || tr(lang, 'Председатель')}
                          </span>
                        </div>
                      </div>
                      <div className="devx-council-member-meta">
                        {(data.finalAnswer || data.synthesis.content) && (
                          <button
                            type="button"
                            className="devx-council-copy-btn"
                            onClick={handleCopyFinal}
                            title={tr(lang, 'Копировать итог')}
                          >
                            {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                            {copied ? tr(lang, 'Скопировано') : tr(lang, 'Копировать')}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {data.synthesis?.reasoning ? (
                    <CouncilThinkingBlock
                      reasoning={data.synthesis.reasoning}
                      isThinking={data.synthesis.status === 'thinking'}
                      onOpenFile={onOpenFile}
                    />
                  ) : null}
                  {data.finalAnswer || data.synthesis?.content ? (
                    <div className="devx-council-member-body">
                      <MarkdownView
                        text={data.finalAnswer || data.synthesis?.content || ''}
                        serif={false}
                        onOpenFile={onOpenFile}
                      />
                    </div>
                  ) : isRunning && data.currentPhase === 'synthesis' ? (
                    <div className="devx-council-member-skeleton">
                      <span className="devx-council-skel-line" style={{ width: '90%' }} />
                      <span className="devx-council-skel-line" style={{ width: '74%' }} />
                      <span className="devx-council-skel-line" style={{ width: '56%' }} />
                    </div>
                  ) : (
                    <div className="devx-council-empty">{tr(lang, 'Ожидает завершения раундов обсуждения…')}</div>
                  )}
                </div>
              ) : (
                <div className="devx-council-members">
                  {data.members.map((m, idx) => (
                    <CouncilMemberCard
                      key={`${activeTab}-${m.id}`}
                      label={m.label}
                      role={m.role}
                      provider={m.provider}
                      model={m.model}
                      run={data.rounds[activeTab]?.[m.id]}
                      rowIndex={idx}
                      onOpenFile={onOpenFile}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
