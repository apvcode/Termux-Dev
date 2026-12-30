import { type CSSProperties, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconArrowBackUp,
  IconCheck,
  IconChevronRight,
  IconCircle,
  IconDownload,
  IconEdit,
  IconFileDiff,
  IconFolderOpen,
  IconGitBranch,
  IconListCheck,
  IconLoader2,
  IconMinimize,
  IconPlayerStop,
  IconRefresh,
  IconTerminal2,
  IconWorld,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { ThinkingSparkle } from '../../components/Ceremony';
import { orbKindForAgentTool, OrbKind, useOrbPrefs } from '../../lib/orbPrefs';
import { saveRememberedAgentExecMode } from '../../components/ComposerControls';
import { CompressedContextCard, CompressingCardSlot } from '../../components/ContextCompactionCard';
import { DropZoneOverlay } from '../../components/ComposerAttachmentBar';
import { DiffBlock } from '../../components/DiffBlock';
import { FeedSkeleton } from '../../components/FeedSkeleton';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { MarkdownView, StreamingMarkdownView } from '../../components/MarkdownView';
import { SmoothCollapse } from '../../components/SmoothCollapse';
import { isFileEditDiff, ToolCard } from '../../components/ToolCard';
import { CouncilCard } from './CouncilCard';
import { WorkspaceHudLayer, type WorkspaceHudMetrics } from '../../components/WorkspaceHudLayer';
import { useFileDrop } from '../../hooks/useFileDropAndPaste';
import { saveDataUrlWithDialog, saveTextWithDialog } from '../../api/saveFile';
import { tr, useAppLang } from '../../i18n';
import { FeedItem, useAgentStore } from '../../stores/agentStore';
import type { ChatStep } from '../../stores/chatStore';
import type { DiskFileRef, DraftAttachment } from '../chat/attachments';
import {
  AnimatedCopyButton,
  AssistantOverflowMenu,
  FlyingUserBubble,
  FoldedUserText,
  SelectTextModal,
  ThinkingSidePanel,
} from '../chat/ChatMessageParts';
import { consumeFreshSendPin } from '../chat/composerFlight';
import { formatDurationHms } from '../../utils/formatDuration';
import { Composer } from './Composer';
import type { PendingTurnChange } from './ComposerChangesDock';
import { AgentStepsList, type AgentTaskStep } from './ComposerPlanDock';
import { BackgroundTasksWidget } from './BackgroundTasksWidget';
import { ContextUsagePopover } from './ContextUsagePopover';
import { RepoExplorer, type RepoTargetFile } from './RepoExplorer';
import { resolveFileOpenTarget } from '../../utils/fileLinks';
import {
  AgentBrowserPanel,
  type BrowserActionEvent,
  type BrowserFrameEvent,
  type BrowserState,
} from './AgentBrowserPanel';
import type { RepoExplorerTab, RepoSummary } from './repoExplorerUtils';
import { AskCard, PermCard, PlanCard } from './InteractiveCards';
import { SubagentsFloatingPill } from './SubagentSwarmCard';
import { SubagentInspectorDrawer } from './SubagentInspectorDrawer';
import { BtwSideDrawer } from './BtwSideDrawer';
import { uploadFilesToCore } from './uploadAgentFiles';

type TaskStep = AgentTaskStep;

const EMPTY_PLAN_TASKS: TaskStep[] = [];

interface DiffSummaryEntry {
  id: string;
  name: string;
  desc?: string;
  diff: string;
  added: number;
  removed: number;
}

interface IndexedItem<T = FeedItem> {
  item: T;
  idx: number;
}

interface AgentTurnGroup {
  key: string;
  userItem: IndexedItem<Extract<FeedItem, { k: 'user' }>> | null;
  userTurnIndex: number | null;
  workItems: IndexedItem<
    Extract<FeedItem, { k: 'thought' | 'tool' | 'assistant' | 'note' | 'council' }>
  >[];
  specialItems: IndexedItem<
    Extract<FeedItem, { k: 'plan' | 'compact' | 'media' | 'note' | 'system' | 'error' }>
  >[];
  trailingItems: IndexedItem<
    Extract<FeedItem, { k: 'plan' | 'compact' | 'media' | 'note' | 'system' | 'error' }>
  >[];
  finalAssistant: IndexedItem<Extract<FeedItem, { k: 'assistant' }>> | null;
  tasks: TaskStep[];
  diffs: DiffSummaryEntry[];
  durationSec: number | null;
}

function countDiffLines(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.replace(/\r\n?/g, '\n').split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue;
    if (line.startsWith('+')) added += 1;
    else if (line.startsWith('-')) removed += 1;
  }
  return { added, removed };
}

function parseTodoTasks(toolItem: Extract<FeedItem, { k: 'tool' }>): TaskStep[] | null {
  if (toolItem.name !== 'todo_list') return null;
  const tryParse = (raw: string | null | undefined): TaskStep[] | null => {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.tasks)) {
        return parsed.tasks
          .filter((t: any) => t && typeof t.text === 'string')
          .map((t: any) => ({
            text: String(t.text),
            status:
              t.status === 'completed' || t.status === 'in_progress'
                ? t.status
                : 'pending',
          }));
      }
    } catch { }
    return null;
  };
  return tryParse(toolItem.result) ?? tryParse(toolItem.args);
}

function cleanToolDetail(desc?: string): string | undefined {
  if (!desc) return undefined;
  const cleaned = desc
    .replace(/^[→\s]+/, '')
    .replace(/^(Run:\s*|Read\s+|Edit\s+|Write\s+|Search\s+)/i, '')
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > 140 ? `${cleaned.slice(0, 140)}…` : cleaned;
}

export function buildTurnThinkingData(
  workItems: Array<IndexedItem<Extract<FeedItem, { k: 'thought' | 'tool' | 'assistant' | 'note' | 'council' }>>>,
  liveReasoning = '',
): { reasoning: string; steps: ChatStep[] } {
  let reasoning = '';
  const steps: ChatStep[] = [];

  for (const entry of workItems) {
    const { item, idx } = entry;
    if (item.k === 'thought') {
      if (item.text) {
        reasoning += (reasoning.length > 0 ? '\n\n' : '') + item.text;
      }
    } else if (item.k === 'tool' && item.name !== 'todo_list') {
      steps.push({
        id: item.id || `tool-${idx}`,
        name: item.name,
        kind: classifyAgentToolKind(item.name),
        label: item.desc || item.name,
        detail: cleanToolDetail(item.desc),
        status: item.result === null ? 'running' : 'done',
        at: reasoning.length,
      });
    } else if (item.k === 'note' && item.kind === 'bg') {
      const parsed = parseBackgroundNote(item.text);
      const out = parsed.output
        ? parsed.output.length > 600
          ? `${parsed.output.slice(0, 600)}…`
          : parsed.output
        : undefined;
      steps.push({
        id: `bg-${idx}`,
        name: 'background_task',
        kind: 'terminal',
        label: parsed.label,
        detail: [parsed.statusText, parsed.duration].filter(Boolean).join(' · ') || undefined,
        note: out,
        status: 'done',
        at: reasoning.length,
      });
    } else if (item.k === 'note' && item.kind === 'call') {
      steps.push({
        id: `call-${idx}`,
        name: 'phone_call',
        kind: 'terminal',
        label: item.text,
        status: 'done',
        at: reasoning.length,
      });
    }
  }

  if (liveReasoning) {
    reasoning += (reasoning.length > 0 ? '\n\n' : '') + liveReasoning;
  }

  return { reasoning, steps };
}

function classifyAgentToolKind(name: string): ChatStep['kind'] {
  const n = name.toLowerCase();
  if (n.includes('search') || n.includes('web')) return 'search';
  if (n.includes('fetch') || n.includes('url')) return 'read';
  if (
    n.includes('read') ||
    n.includes('edit') ||
    n.includes('write') ||
    n.includes('file') ||
    n.includes('grep') ||
    n.includes('find')
  ) {
    return 'file';
  }
  if (n.includes('mcp')) return 'mcp';
  return 'terminal';
}

function summarizeToolCategories(
  lang: ReturnType<typeof useAppLang>,
  tools: Array<Extract<FeedItem, { k: 'tool' }>>,
): string {
  const hasFiles = tools.some((t) => {
    const n = t.name.toLowerCase();
    return n.includes('read') || n.includes('list') || n.includes('view') || n.includes('grep') || n.includes('find');
  });
  const hasEdits = tools.some((t) => {
    const n = t.name.toLowerCase();
    return n.includes('edit') || n.includes('write') || isFileEditDiff(t.name, t.result);
  });
  const hasSearch = tools.some((t) => {
    const n = t.name.toLowerCase();
    return n.includes('search') || n.includes('web') || n.includes('fetch');
  });
  const hasCmds = tools.some((t) => {
    const n = t.name.toLowerCase();
    return n.includes('bash') || n.includes('exec') || n.includes('run') || n.includes('cmd') || n.includes('shell');
  });

  const parts: string[] = [];
  if (hasFiles) parts.push(tr(lang, 'Изучил файлы'));
  if (hasSearch) parts.push(tr(lang, 'выполнил поиск'));
  if (hasCmds) parts.push(tr(lang, 'выполнил команды'));
  if (hasEdits) parts.push(tr(lang, 'изменил файлы'));
  if (parts.length === 0) return tr(lang, 'Ход работы');
  const joined = parts.join(', ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

function extractReasoningHeading(reasoning: string): string | null {
  if (!reasoning) return null;
  const tail = reasoning.length > 2400 ? reasoning.slice(-2400) : reasoning;
  const re = /\*\*([^*\n]{3,65})\*\*/g;
  let last: string | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tail)) !== null) {
    last = m[1].replace(/[`*_#]+/g, '').trim().replace(/[:.…]+$/, '');
  }
  return last;
}

function getLiveStatusInfo(
  lang: ReturnType<typeof useAppLang>,
  liveTools: Array<{ id: string; name: string; args: string; desc?: string }>,
  liveReasoning: string,
): { icon: 'tool' | 'sparkle'; label: string; orbKind: OrbKind } {
  const visibleTools = liveTools.filter((t) => t.name !== 'todo_list');
  const activeTool = visibleTools[visibleTools.length - 1];
  if (activeTool) {
    const n = activeTool.name.toLowerCase();
    const orbKind = orbKindForAgentTool(activeTool.name, Boolean(liveReasoning.trim()));
    if (n === 'spawn_subagent') {
      return { icon: 'sparkle', label: tr(lang, 'Запускаю субагента…'), orbKind };
    }
    if (n === 'spawn_swarm') {
      return { icon: 'sparkle', label: tr(lang, 'Запускаю субагентов…'), orbKind };
    }
    if (n === 'wait_subagents') {
      return { icon: 'sparkle', label: tr(lang, 'Ожидаю субагентов…'), orbKind };
    }
    if (n === 'send_to_subagent') {
      return { icon: 'sparkle', label: tr(lang, 'Отправляю задачу субагенту…'), orbKind };
    }
    if (n.includes('bash') || n.includes('exec') || n.includes('run') || n.includes('shell')) {
      return { icon: 'tool', label: tr(lang, 'Выполняю команду'), orbKind };
    }
    if (n.includes('edit') || n.includes('write') || n.includes('patch') || n.includes('replace')) {
      return { icon: 'tool', label: tr(lang, 'Изменяю файл'), orbKind };
    }
    if (n.includes('read') || n.includes('view') || n.includes('list')) {
      return { icon: 'tool', label: tr(lang, 'Читаю файл'), orbKind };
    }
    if (n.includes('search') || n.includes('grep') || n.includes('find') || n.includes('web')) {
      return { icon: 'tool', label: tr(lang, 'Ищу…'), orbKind };
    }
    return { icon: 'tool', label: activeTool.desc || activeTool.name, orbKind };
  }

  const heading = extractReasoningHeading(liveReasoning);
  if (heading) return { icon: 'sparkle', label: heading, orbKind: 'thinking' };
  if (liveReasoning.trim()) return { icon: 'sparkle', label: tr(lang, 'Думаю…'), orbKind: 'thinking' };
  return { icon: 'sparkle', label: tr(lang, 'Работаю…'), orbKind: 'working' };
}

function useSmoothedLiveStatus(
  raw: { icon: 'sparkle' | 'tool'; label: string; orbKind: OrbKind },
  running: boolean,
): { icon: 'sparkle' | 'tool'; label: string; orbKind: OrbKind } {
  const [shown, setShown] = useState(raw);
  const lastChangedRef = useRef<number>(0);

  useEffect(() => {
    if (!running) {
      setShown(raw);
      lastChangedRef.current = 0;
      return;
    }
    if (shown.label === raw.label && shown.icon === raw.icon) return;

    const now = Date.now();
    const minHoldMs = 520;
    const elapsed = now - lastChangedRef.current;

    if (lastChangedRef.current === 0 || elapsed >= minHoldMs) {
      lastChangedRef.current = now;
      setShown(raw);
      return;
    }

    const timer = window.setTimeout(() => {
      lastChangedRef.current = Date.now();
      setShown(raw);
    }, minHoldMs - elapsed);

    return () => window.clearTimeout(timer);
  }, [raw.label, raw.icon, running, shown.label, shown.icon]);

  return shown;
}

function SmoothRevealNote({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setOpen(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, []);
  return (
    <div className={`devx-ag-note-reveal${open ? ' open' : ''}`}>
      <div className="devx-ag-note-reveal-inner">{children}</div>
    </div>
  );
}

function groupItemsIntoTurns(items: FeedItem[], running: boolean): AgentTurnGroup[] {
  const rawTurns: Array<{
    key: string;
    userItem: IndexedItem<Extract<FeedItem, { k: 'user' }>> | null;
    rawBody: IndexedItem[];
  }> = [];

  let cur: {
    key: string;
    userItem: IndexedItem<Extract<FeedItem, { k: 'user' }>> | null;
    rawBody: IndexedItem[];
  } | null = null;

  let userTurnOrdinal = 0;
  items.forEach((item, idx) => {
    if (item.k === 'user') {
      cur = {
        key: `turn-u-${userTurnOrdinal++}`,
        userItem: { item, idx },
        rawBody: [],
      };
      rawTurns.push(cur);
    } else {
      if (!cur) {
        cur = { key: 'turn-init', userItem: null, rawBody: [] };
        rawTurns.push(cur);
      }
      cur.rawBody.push({ item, idx });
    }
  });

  let userTurnCounter = 0;
  let prevTurnTasks: TaskStep[] = [];

  return rawTurns.map((turn, turnIdx) => {
    const isLastTurn = turnIdx === rawTurns.length - 1;
    const userTurnIndex = turn.userItem && !turn.userItem.item.archived ? userTurnCounter++ : null;
    const tasks: TaskStep[] = [];
    const diffs: DiffSummaryEntry[] = [];
    let latestTasks: TaskStep[] = [];
    let totalDurationSec = 0;
    let hasDuration = false;

    const specialItems: AgentTurnGroup['specialItems'] = [];
    const trailingItems: AgentTurnGroup['trailingItems'] = [];
    const flowItems: IndexedItem<Extract<FeedItem, { k: 'thought' | 'tool' | 'assistant' | 'note' | 'council' }>>[] = [];

    const isLiveTurn = isLastTurn && running;
    let lastAssistantRawPos = -1;
    if (!isLiveTurn) {
      for (let i = turn.rawBody.length - 1; i >= 0; i--) {
        if (turn.rawBody[i].item.k === 'assistant') {
          lastAssistantRawPos = i;
          break;
        }
      }
    }

    let explicitDurationSec: number | null = null;
    for (let rawPos = 0; rawPos < turn.rawBody.length; rawPos++) {
      const entry = turn.rawBody[rawPos];
      const { item, idx } = entry;
      if (item.k === 'tool') {
        if (item.name === 'council_discuss') {
          continue;
        }
        if (typeof item.durationSec === 'number' && item.durationSec > 0) {
          explicitDurationSec = item.durationSec;
        }
        const parsedTasks = parseTodoTasks(item);
        if (parsedTasks) {
          latestTasks = parsedTasks;
          flowItems.push({ item, idx });
          continue;
        }
        if (isFileEditDiff(item.name, item.result)) {
          const { added, removed } = countDiffLines(item.result!);
          diffs.push({
            id: item.id || `diff-${idx}`,
            name: item.name,
            desc: item.desc,
            diff: item.result!,
            added,
            removed,
          });
        }
        flowItems.push({ item, idx });
      } else if (item.k === 'thought') {
        if (item.sec) {
          const parsed = Number(item.sec);
          if (!Number.isNaN(parsed) && parsed > 0) {
            totalDurationSec += parsed;
            hasDuration = true;
          }
        }
        flowItems.push({ item, idx });
      } else if (item.k === 'assistant') {
        if (typeof item.durationSec === 'number' && item.durationSec > 0) {
          explicitDurationSec = item.durationSec;
        }
        flowItems.push({ item, idx });
      } else if (item.k === 'note' && (item.kind === 'bg' || item.kind === 'call')) {
        flowItems.push({ item, idx });
      } else if (item.k === 'council') {
        flowItems.push({ item, idx });
      } else {
        const specialEntry = {
          item: item as Extract<FeedItem, { k: 'plan' | 'compact' | 'media' | 'note' | 'system' | 'error' }>,
          idx,
        };
        if (lastAssistantRawPos >= 0 && rawPos > lastAssistantRawPos) {
          trailingItems.push(specialEntry);
        } else {
          specialItems.push(specialEntry);
        }
      }
    }

    if (latestTasks.length > 0) {
      tasks.push(...latestTasks);
    }
    prevTurnTasks = tasks;

    let finalAssistant: AgentTurnGroup['finalAssistant'] = null;
    if (!isLiveTurn && flowItems.length > 0) {
      for (let i = flowItems.length - 1; i >= 0; i -= 1) {
        const candidate = flowItems[i];
        if (candidate.item.k === 'note' || candidate.item.k === 'council') continue;
        if (candidate.item.k === 'assistant') {
          finalAssistant = { item: candidate.item, idx: candidate.idx };
          flowItems.splice(i, 1);
        }
        break;
      }
    }

    const cleanDuration = explicitDurationSec !== null
      ? explicitDurationSec
      : hasDuration
        ? totalDurationSec >= 10
          ? Math.round(totalDurationSec)
          : Math.round(totalDurationSec * 10) / 10
        : null;

    return {
      key: turn.key,
      userItem: turn.userItem,
      userTurnIndex,
      workItems: flowItems,
      specialItems,
      trailingItems,
      finalAssistant,
      tasks,
      diffs,
      durationSec: cleanDuration,
    };
  });
}

const SettledPlanCard = memo(function SettledPlanCard({
  item,
}: {
  item: Extract<FeedItem, { k: 'plan' }>;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const statusText =
    item.choice === 'go'
      ? tr(lang, 'Утверждён')
      : item.choice === 'compact'
        ? tr(lang, 'Сжат и утверждён')
        : tr(lang, 'На доработке');

  return (
    <div className={`devx-ag-plan-settled devx-ag-card-in${open ? ' open' : ''}`}>
      <button
        type="button"
        className="devx-ag-plan-settled-head"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="devx-ag-plan-settled-left">
          <IconChevronRight size={14} className={`devx-tool-chev${open ? ' rot' : ''}`} />
          <IconListCheck size={15} />
          <span>{tr(lang, 'План')}</span>
          <span className="devx-ag-plan-status">{statusText}</span>
        </span>
        {item.steps.length > 0 && (
          <span className="devx-ag-plan-count">
            {tr(lang, 'Шагов: {0}', item.steps.length)}
          </span>
        )}
      </button>
      <SmoothCollapse open={open}>
        <div className="devx-ag-plan-settled-body">
          {item.summary && (
            <div className="devx-ag-plan-md">
              <MarkdownView text={item.summary} serif={false} />
            </div>
          )}
          {item.steps.length > 0 && (
            <ol className="devx-plan-steps">
              {item.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          )}
        </div>
      </SmoothCollapse>
    </div>
  );
});

const TurnDiffSummaryCard = memo(function TurnDiffSummaryCard({
  entries,
  onRevert,
  reverting = false,
}: {
  entries: DiffSummaryEntry[];
  onRevert?: () => void;
  reverting?: boolean;
}) {
  const lang = useAppLang();
  const [expanded, setExpanded] = useState(false);
  const totalAdded = entries.reduce((acc, e) => acc + e.added, 0);
  const totalRemoved = entries.reduce((acc, e) => acc + e.removed, 0);

  return (
    <div className="devx-ag-diff-card">
      <div className="devx-ag-diff-bar">
        <button
          type="button"
          className="devx-ag-diff-summary-btn"
          onClick={() => setExpanded((v) => !v)}
        >
          <span>
            {entries.length === 1
              ? tr(lang, 'Изменён 1 файл')
              : tr(lang, 'Изменено файлов: {0}', entries.length)}
          </span>
          <span className="devx-ag-diff-add">+{totalAdded}</span>
          <span className="devx-ag-diff-del">-{totalRemoved}</span>
          <IconChevronRight size={14} className={`devx-tool-chev${expanded ? ' rot' : ''}`} />
        </button>
        <div className="devx-ag-diff-bar-actions">
          {onRevert && (
            <button
              type="button"
              className="devx-ag-review-btn"
              disabled={reverting}
              onClick={onRevert}
              title={tr(lang, 'Откатить файлы этого шага')}
            >
              <IconArrowBackUp size={14} />
              <span>{tr(lang, 'Откатить')}</span>
            </button>
          )}
          <button
            type="button"
            className="devx-ag-review-btn"
            onClick={() => setExpanded((v) => !v)}
          >
            <IconFileDiff size={14} />
            <span>{expanded ? tr(lang, 'Скрыть') : tr(lang, 'Обзор')}</span>
          </button>
        </div>
      </div>
      <SmoothCollapse open={expanded}>
        <div className="devx-ag-diff-body">
          {entries.map((entry) => (
            <div key={entry.id} className="devx-ag-diff-item">
              {entry.desc && (
                <div className="devx-tool-label devx-ag-diff-file-head">
                  <FileTypeIcon name={entry.desc} size={14} strokeWidth={1.9} className="devx-ag-file-ico" />
                  <span>{entry.desc}</span>
                </div>
              )}
              <DiffBlock text={entry.diff} />
            </div>
          ))}
        </div>
      </SmoothCollapse>
    </div>
  );
});

function ScrollableToolList({
  open,
  tools,
}: {
  open: boolean;
  tools: Array<{
    key: string;
    name: string;
    desc?: string;
    args: string;
    result: string | null;
    images?: Array<{ path: string; dataUrl: string }>;
  }>;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [fadeTop, setFadeTop] = useState(false);
  const [fadeBottom, setFadeBottom] = useState(false);

  const updateFades = useCallback(() => {
    const el = listRef.current;
    if (!el || !open) {
      setFadeTop(false);
      setFadeBottom(false);
      return;
    }
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 4) {
      setFadeTop(false);
      setFadeBottom(false);
      return;
    }
    setFadeTop(el.scrollTop > 4);
    setFadeBottom(maxScroll - el.scrollTop > 4);
  }, [open]);

  useEffect(() => {
    updateFades();
    const el = listRef.current;
    const inner = innerRef.current;
    if (!el || !open) return;
    const ro = new ResizeObserver(updateFades);
    ro.observe(el);
    if (inner) ro.observe(inner);
    return () => ro.disconnect();
  }, [open, tools.length, updateFades]);

  const cls = [
    'devx-ag-tool-list',
    open ? 'open' : '',
    fadeTop ? 'fade-top' : '',
    fadeBottom ? 'fade-bottom' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={listRef} className={cls} onScroll={updateFades}>
      <div ref={innerRef} className="devx-ag-tool-list-inner">
        {tools.map((t, i) => (
          <div
            key={t.key}
            className="devx-ag-tool-item"
            style={{ '--row-i': Math.min(i, 10) } as CSSProperties}
          >
            <ToolCard
              name={t.name}
              desc={t.desc}
              args={t.args}
              result={t.result}
              images={t.images}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

const CollapsibleTurnWork = memo(function CollapsibleTurnWork({
  turn,
  isLastTurn,
  isLiveTurn = false,
  liveStatus,
  elapsedSec = null,
  liveReasoning = '',
  hasTurnThinking = false,
  visibleLiveToolsCount = 0,
  onOpenThinking,
  onOpenFile,
}: {
  turn: AgentTurnGroup;
  isLastTurn: boolean;
  isLiveTurn?: boolean;
  liveStatus?: { label: string; icon: 'sparkle' | 'tool'; orbKind: OrbKind };
  elapsedSec?: number | null;
  liveReasoning?: string;
  hasTurnThinking?: boolean;
  visibleLiveToolsCount?: number;
  onOpenThinking: () => void;
  onOpenFile?: (filePath: string, line?: number, endLine?: number) => void;
}) {
  const lang = useAppLang();
  const [workOpen, setWorkOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const hasIncompleteSteps = turn.tasks.some((t) => t.status !== 'completed');
  const [stepsOpen, setStepsOpen] = useState(false);

  const prevLiveRef = useRef(isLiveTurn);
  const wasLiveRef = useRef(isLiveTurn);
  const lastLiveStatusRef = useRef(liveStatus);
  if (isLiveTurn) {
    wasLiveRef.current = true;
    if (liveStatus) lastLiveStatusRef.current = liveStatus;
  }

  const tools = useMemo(
    () =>
      turn.workItems
        .filter((e) => e.item.k === 'tool' && e.item.name !== 'todo_list')
        .map((e) => e.item as Extract<FeedItem, { k: 'tool' }>),
    [turn.workItems],
  );
  const hasThought = useMemo(
    () =>
      turn.workItems.some(
        (e) =>
          (e.item.k === 'thought' && Boolean(e.item.text.trim())) ||
          (e.item.k === 'note' && (e.item.kind === 'bg' || e.item.kind === 'call')),
      ),
    [turn.workItems],
  );
  const callNotes = useMemo(
    () =>
      turn.workItems.filter(
        (e) => e.item.k === 'note' && e.item.kind === 'call',
      ) as IndexedItem<Extract<FeedItem, { k: 'note' }>>[],
    [turn.workItems],
  );
  const midNotes = useMemo(
    () =>
      turn.workItems.filter((e) => e.item.k === 'assistant') as IndexedItem<
        Extract<FeedItem, { k: 'assistant' }>
      >[],
    [turn.workItems],
  );
  const councils = useMemo(
    () =>
      turn.workItems.filter((e) => e.item.k === 'council') as IndexedItem<
        Extract<FeedItem, { k: 'council' }>
      >[],
    [turn.workItems],
  );
  const toolSummaryLabel = useMemo(() => summarizeToolCategories(lang, tools), [lang, tools]);

  const completedSteps = turn.tasks.filter((t) => t.status === 'completed').length;
  const totalSteps = turn.tasks.length;
  const hasWork = tools.length > 0 || hasThought || midNotes.length > 0 || councils.length > 0 || callNotes.length > 0;
  const hasLiveThinking = Boolean(liveReasoning.trim()) || hasTurnThinking;
  const hasExpandableLiveDetails = hasLiveThinking || tools.length > 0 || visibleLiveToolsCount > 0;

  useEffect(() => {
    const wasLive = prevLiveRef.current;
    prevLiveRef.current = isLiveTurn;

    if (!isLastTurn || isLiveTurn) {
      setStepsOpen(false);
      return;
    }
    if (wasLive && !isLiveTurn) {
      setActivityOpen(false);
      setStepsOpen(false);
    }
  }, [isLiveTurn, isLastTurn, totalSteps, hasIncompleteSteps]);

  const effectiveLiveStatus = liveStatus ?? lastLiveStatusRef.current ?? {
    icon: 'sparkle' as const,
    label: tr(lang, 'Работаю…'),
    orbKind: 'working' as OrbKind,
  };

  if (!isLiveTurn && !wasLiveRef.current && !hasWork && totalSteps === 0) return null;

  return (
    <div className="devx-ag-turn-work">
      <div className="devx-ag-turn-summary-bar">
        {!isLiveTurn && hasWork && (
          <button
            type="button"
            className={`devx-ag-worked-btn${workOpen ? ' open' : ''}`}
            onClick={() => setWorkOpen((v) => !v)}
          >
            <span>
              {turn.durationSec
                ? tr(lang, 'Работал {0}', formatDurationHms(turn.durationSec))
                : tr(lang, 'Ход работы')}
            </span>
            <IconChevronRight size={14} stroke={1.85} className={`devx-tool-chev${workOpen ? ' rot' : ''}`} />
          </button>
        )}

        {!isLiveTurn && totalSteps > 0 && (
          <button
            type="button"
            className={`devx-ag-steps-pill${stepsOpen ? ' open' : ''}`}
            onClick={() => setStepsOpen((v) => !v)}
          >
            {completedSteps === totalSteps ? (
              <IconCheck size={13} stroke={2.4} />
            ) : turn.tasks.some((t) => t.status === 'in_progress') ? (
              <IconAlertCircle size={13} stroke={2.2} className="devx-ag-step-stopped" />
            ) : (
              <IconCircle size={12} stroke={2} />
            )}
            <span>{tr(lang, '{0}/{1} шагов', completedSteps, totalSteps)}</span>
            <IconChevronRight size={13} stroke={1.85} className={`devx-tool-chev${stepsOpen ? ' rot' : ''}`} />
          </button>
        )}
      </div>

      {!isLiveTurn && totalSteps > 0 && (
        <SmoothCollapse open={stepsOpen} spaced>
          <div className="devx-ag-steps-card">
            <AgentStepsList tasks={turn.tasks} stopped />
          </div>
        </SmoothCollapse>
      )}

      {!isLiveTurn && hasWork && (
        <SmoothCollapse open={workOpen} spaced>
          <div className="devx-ag-work-drawer">
            {hasThought && (
              <button
                type="button"
                className="devx-ag-thought-row"
                onClick={onOpenThinking}
              >
                <span>{tr(lang, 'Размышления')}</span>
                <IconChevronRight size={13} stroke={1.85} />
              </button>
            )}

            {tools.length > 0 && (
              <div className="devx-ag-tool-subgroup">
                <button
                  type="button"
                  className={`devx-ag-subgroup-head${toolsOpen ? ' open' : ''}`}
                  onClick={() => setToolsOpen((v) => !v)}
                >
                  <span>{toolSummaryLabel}</span>
                  <IconChevronRight size={13} stroke={1.85} className={`devx-tool-chev${toolsOpen ? ' rot' : ''}`} />
                </button>
                <SmoothCollapse open={toolsOpen}>
                  <ScrollableToolList
                    open={toolsOpen}
                    tools={tools.map((t, i) => ({
                      key: t.id || `tool-${i}`,
                      name: t.name,
                      desc: t.desc,
                      args: t.args,
                      result: t.result,
                      images: t.images,
                    }))}
                  />
                </SmoothCollapse>
              </div>
            )}

            {councils.map((entry) => (
              <CouncilCard
                key={`council-settled-${entry.item.id}-${entry.idx}`}
                data={entry.item.data}
                onOpenFile={onOpenFile}
              />
            ))}

            {callNotes.length > 0 && (
              <div className="devx-ag-call-log">
                <div className="devx-ag-call-log-head">{tr(lang, 'Звонок')}</div>
                {callNotes.map((entry) => (
                  <div key={`call-settled-${entry.idx}`} className="devx-ag-call-line">
                    {entry.item.text}
                  </div>
                ))}
              </div>
            )}

            {midNotes.map((entry) => (
              <div key={`mid-asst-${entry.idx}`} className="devx-ag-mid-note">
                <MarkdownView text={entry.item.text} serif={false} onOpenFile={onOpenFile} />
              </div>
            ))}
          </div>
        </SmoothCollapse>
      )}

      {isLiveTurn && councils.map((entry) => (
        <CouncilCard
          key={`council-live-${entry.item.id}-${entry.idx}`}
          data={entry.item.data}
          onOpenFile={onOpenFile}
        />
      ))}

      {isLiveTurn && callNotes.length > 0 && (
        <div className="devx-ag-call-log live">
          {callNotes.map((entry) => (
            <div key={`call-live-${entry.idx}`} className="devx-ag-call-line">
              {entry.item.text}
            </div>
          ))}
        </div>
      )}

      {isLiveTurn && midNotes.map((entry) => (
        <SmoothRevealNote key={`live-asst-${entry.idx}`}>
          <div className="devx-msg-assistant-wrap">
            <MarkdownView text={entry.item.text} serif={false} onOpenFile={onOpenFile} />
          </div>
        </SmoothRevealNote>
      ))}

      {(isLiveTurn || wasLiveRef.current) && (
        <SmoothCollapse open={isLiveTurn} spaced>
          <div className="devx-ag-live-block">
            <button
              type="button"
              className={`devx-ag-live-status-btn${activityOpen ? ' open' : ''}`}
              onClick={() => setActivityOpen((v) => !v)}
              aria-expanded={activityOpen}
              title={tr(lang, 'Открыть ход работы и размышлений')}
            >
              <span className="devx-ag-live-icon">
                {isLiveTurn ? (
                  <ThinkingSparkle size={28} orbKind={effectiveLiveStatus.orbKind} />
                ) : (
                  <span />
                )}
              </span>
              <span
                key={effectiveLiveStatus.label}
                className="devx-ag-live-label devx-ag-status-swap devx-orb-shimmer-text"
              >
                {effectiveLiveStatus.label}
              </span>
              {elapsedSec !== null && (
                <>
                  <span className="devx-ag-live-sec">{formatDurationHms(elapsedSec)}</span>
                  <IconChevronRight
                    size={14}
                    stroke={1.85}
                    className={`devx-ag-live-chev${activityOpen ? ' rot' : ''}`}
                  />
                </>
              )}
            </button>

            {hasExpandableLiveDetails && (
              <SmoothCollapse open={activityOpen}>
                <div className={`devx-ag-live-drawer${activityOpen ? ' open' : ''}`}>
                  {hasLiveThinking && (
                    <button
                      type="button"
                      className="devx-ag-thought-row"
                      onClick={onOpenThinking}
                    >
                      <span>{tr(lang, 'Размышления')}</span>
                      <IconChevronRight size={13} stroke={1.85} />
                    </button>
                  )}

                  {tools.length > 0 && (
                    <ScrollableToolList
                      open={activityOpen}
                      tools={tools.map((t, i) => ({
                        key: t.id || `live-tool-${i}`,
                        name: t.name,
                        desc: t.desc,
                        args: t.args,
                        result: t.result,
                        images: t.images,
                      }))}
                    />
                  )}

                  {visibleLiveToolsCount > 0 && (
                    <div className="devx-ag-task-running">
                      {tr(lang, 'Выполняется задач: {0}', visibleLiveToolsCount)}
                    </div>
                  )}
                </div>
              </SmoothCollapse>
            )}
          </div>
        </SmoothCollapse>
      )}
    </div>
  );
});

interface ParsedBackgroundNote {
  id: string;
  label: string;
  statusKind: 'ok' | 'warn' | 'err' | 'neutral';
  statusText: string;
  duration: string;
  output: string;
}

function parseBackgroundNote(
  text: string,
  lang?: ReturnType<typeof useAppLang>,
): ParsedBackgroundNote {
  const labelFallback = lang ? tr(lang, 'Фоновая задача') : 'Background task';
  const re =
    /^(\S+)\s+"([^"]+)"\s+(finished \(exit code 0\)|was stopped: its time limit ran out|stopped unexpectedly|failed \(exit code (-?\d+)\))\s+after\s+([^.\n]+)\.(?:\nLast output:\n([\s\S]*))?$/;
  const m = re.exec(text.trim());
  if (!m) {
    return {
      id: '',
      label: labelFallback,
      statusKind: 'neutral',
      statusText: '',
      duration: '',
      output: text.trim(),
    };
  }
  const [, id, label, statusRaw, exitCode, duration, outputRaw] = m;
  let statusKind: ParsedBackgroundNote['statusKind'] = 'neutral';
  let statusText = '';
  if (statusRaw === 'finished (exit code 0)') {
    statusKind = 'ok';
    statusText = lang ? tr(lang, 'Завершена') : 'Completed';
  } else if (statusRaw === 'was stopped: its time limit ran out') {
    statusKind = 'warn';
    statusText = lang ? tr(lang, 'Таймаут') : 'Timed out';
  } else if (statusRaw === 'stopped unexpectedly') {
    statusKind = 'warn';
    statusText = lang ? tr(lang, 'Остановлена') : 'Stopped';
  } else if (exitCode !== undefined) {
    statusKind = 'err';
    statusText = lang ? tr(lang, 'Ошибка · код {0}', exitCode) : `Failed · exit ${exitCode}`;
  }
  return {
    id,
    label,
    statusKind,
    statusText,
    duration,
    output: (outputRaw ?? '').trim(),
  };
}

function renderSpecialFeedItem(
  entry: IndexedItem<Extract<FeedItem, { k: 'plan' | 'compact' | 'media' | 'note' | 'system' | 'error' }>>,
  lang: ReturnType<typeof useAppLang>,
  onCompactSeen?: () => void,
  onDismissError?: (idx: number) => void,
  _onOpenFile?: (filePath: string, line?: number, endLine?: number) => void,
) {
  const { item, idx } = entry;
  switch (item.k) {
    case 'plan':
      return <SettledPlanCard key={`plan-${item.id}-${idx}`} item={item} />;
    case 'compact':
      return (
        <CompressedContextCard
          key={`compact-${idx}`}
          summary={item.text}
          before={item.before}
          after={item.after}
          seconds={item.seconds}
          summaryCount={item.count}
          originals={item.originals}
          fresh={item.fresh}
          onSeen={onCompactSeen}
        />
      );
    case 'media':
      return null;
    case 'note':
      if (item.kind === 'bg') {
        return null;
      }
      if (item.kind === 'subagent') {
        return null;
      }
    case 'system':
      return (
        <div key={`note-${idx}`} className="devx-feed-notice">
          {item.text}
        </div>
      );
    case 'error':
      return (
        <div key={`err-${idx}`} className="devx-error-banner">
          <span className="devx-error-banner-text">
            {item.text}
            {item.count && item.count > 1 && (
              <span className="devx-error-count">×{item.count}</span>
            )}
          </span>
          {onDismissError && (
            <button
              type="button"
              className="devx-error-dismiss"
              aria-label="Close"
              title={tr(lang, 'Закрыть')}
              onClick={() => onDismissError(idx)}
            >
              ×
            </button>
          )}
        </div>
      );
    default:
      return null;
  }
}

export function AgentWorkspace({
  client,
  onDeleted: _onDeleted,
}: {
  client: DesktopCoreClient;
  onDeleted: (id: string) => void;
}) {
  const lang = useAppLang();
  const activeSessionId = useAgentStore((s) => s.activeSessionId);
  const sessionState = useAgentStore((s) => s.sessionState);
  const items = useAgentStore((s) => s.items);
  const moreCount = useAgentStore((s) => s.moreCount);
  const loadSnapshot = useAgentStore((s) => s.loadSnapshot);
  const liveText = useAgentStore((s) => s.liveText);
  const liveReasoning = useAgentStore((s) => s.liveReasoning);
  const liveTools = useAgentStore((s) => s.liveTools);
  const pendingPerm = useAgentStore((s) => s.pendingPerm);
  const pendingAsk = useAgentStore((s) => s.pendingAsk);
  const pendingPlan = useAgentStore((s) => s.pendingPlan);
  const commands = useAgentStore((s) => s.commands);
  const workStartedAt = useAgentStore((s) => s.workStartedAt);
  const compacting = useAgentStore((s) => s.compacting);
  const markCompactSeen = useAgentStore((s) => s.markCompactSeen);
  const loadingSession = useAgentStore((s) => s.loadingSession);
  const errorBanner = useAgentStore((s) => s.errorBanner);
  const setErrorBanner = useAgentStore((s) => s.setErrorBanner);
  const dismissErrorItem = useAgentStore((s) => s.dismissErrorItem);
  const setBgTasks = useAgentStore((s) => s.setBgTasks);
  const appendSystemNotice = useAgentStore((s) => s.appendSystemNotice);
  const enqueueOptimisticUser = useAgentStore((s) => s.enqueueOptimisticUser);
  const rollbackOptimisticUser = useAgentStore((s) => s.rollbackOptimisticUser);
  const subagents = useAgentStore((s) => s.subagents);
  const inspectedSubagentId = useAgentStore((s) => s.inspectedSubagentId);
  const setInspectedSubagentId = useAgentStore((s) => s.setInspectedSubagentId);
  const setBtwOpen = useAgentStore((s) => s.setBtwOpen);

  const [loadingOlder, setLoadingOlder] = useState(false);
  const [thinkingModalState, setThinkingModalState] = useState<
    | { kind: 'live' }
    | { kind: 'settled'; reasoning: string; steps: ChatStep[]; sec?: string }
    | null
  >(null);
  const [selectModalText, setSelectModalText] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [elapsedSec, setElapsedSec] = useState<number | null>(null);
  const [editingTurnKey, setEditingTurnKey] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [draftRestore, setDraftRestore] = useState<{ key: number; text: string } | null>(null);
  const [diffModal, setDiffModal] = useState<{ status: string; diff: string } | null>(null);
  const [commitModal, setCommitModal] = useState<{ message: string; status: string; diff: string; busy?: boolean } | null>(null);
  const [rewindModal, setRewindModal] = useState<Array<{ turnIndex: number; msgIndex: number; label: string; timeAgo: string; hasCheckpoint: boolean }> | null>(null);
  const [rewindRestoreFiles, setRewindRestoreFiles] = useState(true);
  const [confirmRewindTurn, setConfirmRewindTurn] = useState<{ turnIndex: number; label: string } | null>(null);
  const [acceptedTurnKey, setAcceptedTurnKey] = useState<Record<string, string>>({});
  const [revertingTurnKey, setRevertingTurnKey] = useState<string | null>(null);
  const [fileDiffPreview, setFileDiffPreview] = useState<{ title: string; diff: string } | null>(null);
  const [bgTasksOpenSignal, setBgTasksOpenSignal] = useState(0);
  const [lightboxImg, setLightboxImg] = useState<{ url: string; name: string } | null>(null);

  useEffect(() => {
    if (!lightboxImg) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setLightboxImg(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxImg]);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const feedInnerRef = useRef<HTMLDivElement | null>(null);
  const lastUserRef = useRef<HTMLDivElement | null>(null);
  const spacerRef = useRef<HTMLDivElement | null>(null);
  const stickBottomRef = useRef(true);
  const showScrollBottomRef = useRef(false);
  const pinTurnRef = useRef(false);
  const pendingInstantScrollRef = useRef(false);
  const prevSessionIdRef = useRef<string | null>(null);
  const prevLastUserIdxRef = useRef(-1);
  const lastScrollTopRef = useRef(0);
  const programmaticUntilRef = useRef(0);
  const userInteractingRef = useRef(false);
  const userInteractTimerRef = useRef<number | null>(null);
  const autoScrollRafRef = useRef(0);
  const addFilesRef = useRef<((files: FileList | File[]) => Promise<void>) | null>(null);
  const addDiskFilesRef = useRef<((files: DiskFileRef[]) => void) | null>(null);

  const { dragActive, dropProps } = useFileDrop(
    (files) => {
      void addFilesRef.current?.(files);
    },
    true,
    (diskFiles) => {
      addDiskFilesRef.current?.(diskFiles);
    },
  );
  const registerAddFiles = useCallback((fn: ((files: FileList | File[]) => Promise<void>) | null) => {
    addFilesRef.current = fn;
  }, []);
  const registerAddDiskFiles = useCallback((fn: ((files: DiskFileRef[]) => void) | null) => {
    addDiskFilesRef.current = fn;
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current) {
      window.cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = 0;
    }
  }, []);

  const runningRef = useRef(false);
  runningRef.current = Boolean(sessionState?.running);

  const markProgrammaticScroll = useCallback((ms = 140) => {
    const until = performance.now() + ms;
    if (until > programmaticUntilRef.current) programmaticUntilRef.current = until;
  }, []);

  const ensureSpacerHeight = useCallback((): { pinned: boolean; target: number; desired: number } => {
    const feed = feedRef.current;
    const spacer = spacerRef.current;
    if (!feed || !spacer) return { pinned: false, target: 0, desired: 0 };
    const userEl = lastUserRef.current;

    if (!userEl) {
      if (spacer.style.height !== '0px' && !pinTurnRef.current) {
        markProgrammaticScroll(120);
        spacer.style.height = '0px';
      }
      return {
        pinned: false,
        target: Math.max(0, feed.scrollHeight - feed.clientHeight),
        desired: 0,
      };
    }

    const userTop =
      userEl.getBoundingClientRect().top - feed.getBoundingClientRect().top + feed.scrollTop;
    const curSpacer = spacer.offsetHeight;
    let desired = 0;
    if (userTop > 96) {
      const contentBelowUser = feed.scrollHeight - curSpacer - userTop;
      desired = Math.max(0, Math.round(feed.clientHeight - 64 - contentBelowUser));
    }

    if (!stickBottomRef.current && desired === 0 && curSpacer === 0) {
      return {
        pinned: false,
        target: Math.max(0, feed.scrollHeight - feed.clientHeight),
        desired: 0,
      };
    }

    const spacerChanged = desired === 0 ? curSpacer > 0 : Math.abs(desired - curSpacer) >= 1;
    if (spacerChanged) {
      markProgrammaticScroll(160);
      spacer.style.height = `${desired}px`;
    }

    const maxScroll = Math.max(0, feed.scrollHeight - feed.clientHeight);
    const target = desired > 0 ? Math.min(maxScroll, Math.max(0, userTop - 64)) : maxScroll;
    return { pinned: desired > 0, target, desired };
  }, [markProgrammaticScroll]);

  const syncPinnedSpacerAndScroll = useCallback((instant: boolean) => {
    const feed = feedRef.current;
    if (!feed) return;
    const { target, desired } = ensureSpacerHeight();

    if (stickBottomRef.current && (instant || (pinTurnRef.current && desired > 0))) {
      if (Math.abs(feed.scrollTop - target) > 0.5) {
        markProgrammaticScroll(180);
        feed.scrollTop = target;
        lastScrollTopRef.current = feed.scrollTop;
      }
      showScrollBottomRef.current = false;
      setShowScrollBottom(false);
    }
  }, [ensureSpacerHeight, markProgrammaticScroll]);

  useEffect(() => {
    if (!sessionState?.running || !workStartedAt) {
      setElapsedSec(null);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - workStartedAt) / 1000)));
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [sessionState?.running, workStartedAt]);

  useLayoutEffect(() => {
    if (activeSessionId === prevSessionIdRef.current) return;
    prevSessionIdRef.current = activeSessionId;
    prevLastUserIdxRef.current = -1;
    stopAutoScroll();
    setThinkingModalState(null);
    setSelectModalText(null);
    stickBottomRef.current = true;
    showScrollBottomRef.current = false;
    setShowScrollBottom(false);
    consumeFreshSendPin();
    pinTurnRef.current = Boolean(activeSessionId);
    pendingInstantScrollRef.current = Boolean(activeSessionId);
    lastScrollTopRef.current = 0;
    if (spacerRef.current) spacerRef.current.style.height = '0px';
  }, [activeSessionId, stopAutoScroll]);

  useEffect(() => {
    if (thinkingModalState === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectModalText === null) {
        setThinkingModalState(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [thinkingModalState, selectModalText]);

  useLayoutEffect(() => {
    if (pendingInstantScrollRef.current) return;
    syncPinnedSpacerAndScroll(false);
  }, [
    items.length,
    sessionState?.running,
    liveTools.length,
    pendingPerm?.id,
    pendingAsk?.id,
    pendingPlan?.id,
    compacting?.startedAt,
    syncPinnedSpacerAndScroll,
  ]);

  useLayoutEffect(() => {
    const feed = feedRef.current;
    if (!feed || !activeSessionId || !pendingInstantScrollRef.current) return;
    if (loadingSession) return;

    pendingInstantScrollRef.current = false;
    stopAutoScroll();
    syncPinnedSpacerAndScroll(true);
  }, [activeSessionId, items.length, loadingSession, stopAutoScroll, syncPinnedSpacerAndScroll]);

  useEffect(() => () => stopAutoScroll(), [stopAutoScroll]);

  useEffect(() => {
    const el = feedRef.current;
    if (!el || !stickBottomRef.current || pendingInstantScrollRef.current) return;
    if (autoScrollRafRef.current) return;

    let lastStepTs = performance.now();
    const stepScroll = (now: number) => {
      autoScrollRafRef.current = 0;
      const feed = feedRef.current;
      if (!feed || !stickBottomRef.current) return;
      const dt = Math.min(0.05, Math.max(0.004, (now - lastStepTs) / 1000));
      lastStepTs = now;
      const userEl = lastUserRef.current;
      const spacer = spacerRef.current;
      const maxScroll = Math.max(0, feed.scrollHeight - feed.clientHeight);
      const pinnedMode = Boolean(
        pinTurnRef.current && userEl && (spacer && spacer.offsetHeight > 0),
      );
      let target = maxScroll;
      if (pinnedMode && userEl) {
        const userTop = userEl.getBoundingClientRect().top - feed.getBoundingClientRect().top + feed.scrollTop;
        if (userTop > 96) {
          target = Math.min(maxScroll, Math.max(0, userTop - 64));
        }
      }
      const diff = target - feed.scrollTop;
      if (pinnedMode ? Math.abs(diff) <= 0.8 : diff <= 0) {
        if (pinnedMode && Math.abs(diff) > 0) {
          markProgrammaticScroll(120);
          feed.scrollTop = target;
          lastScrollTopRef.current = feed.scrollTop;
        }
        return;
      }
      if (Math.abs(diff) <= 0.8) {
        markProgrammaticScroll(120);
        feed.scrollTop = target;
        lastScrollTopRef.current = feed.scrollTop;
        return;
      }
      const alpha = 1 - Math.exp(-dt * 10);
      const step = diff > 0 ? Math.max(0.8, diff * alpha) : Math.min(-0.8, diff * alpha);
      markProgrammaticScroll(120);
      feed.scrollTop += step;
      lastScrollTopRef.current = feed.scrollTop;
      autoScrollRafRef.current = window.requestAnimationFrame(stepScroll);
    };

    autoScrollRafRef.current = window.requestAnimationFrame(stepScroll);
  }, [
    activeSessionId,
    items.length,
    sessionState?.running,
    liveTools.length,
    pendingPerm?.id,
    pendingAsk?.id,
    pendingPlan?.id,
    compacting?.startedAt,
  ]);

  const hasFeed = Boolean(activeSessionId && sessionState);

  useEffect(() => {
    const feed = feedRef.current;
    const inner = feedInnerRef.current;
    if (!hasFeed || !feed || typeof ResizeObserver === 'undefined') return;

    let roRaf = 0;
    const ro = new ResizeObserver(() => {
      if (pendingInstantScrollRef.current || roRaf) return;
      roRaf = window.requestAnimationFrame(() => {
        roRaf = 0;
        if (pendingInstantScrollRef.current) return;
        const curSpacer = spacerRef.current?.offsetHeight ?? 0;
        if (!stickBottomRef.current && curSpacer === 0) return;
        ensureSpacerHeight();
      });
    });
    ro.observe(feed);
    if (inner) ro.observe(inner);
    return () => {
      ro.disconnect();
      if (roRaf) window.cancelAnimationFrame(roRaf);
    };
  }, [hasFeed, activeSessionId, ensureSpacerHeight]);

  useEffect(() => {
    const el = feedRef.current;
    if (!hasFeed || !el) return;

    let metricsRaf = 0;

    const markUserInteracting = () => {
      userInteractingRef.current = true;
      if (userInteractTimerRef.current !== null) {
        window.clearTimeout(userInteractTimerRef.current);
      }
      userInteractTimerRef.current = window.setTimeout(() => {
        userInteractingRef.current = false;
        userInteractTimerRef.current = null;
      }, 240);
    };

    const flushScrollMetrics = () => {
      metricsRaf = 0;
      const curTop = el.scrollTop;
      const distFromBottom = Math.max(0, el.scrollHeight - curTop - el.clientHeight);
      const nextShow = distFromBottom > 140;
      if (nextShow !== showScrollBottomRef.current) {
        showScrollBottomRef.current = nextShow;
        setShowScrollBottom(nextShow);
      }
      const isProgrammatic = performance.now() < programmaticUntilRef.current;
      if (!isProgrammatic && !stickBottomRef.current && distFromBottom <= 14) {
        pinTurnRef.current = true;
        stickBottomRef.current = true;
      }
    };

    const onScroll = () => {
      const curTop = el.scrollTop;
      const isProgrammatic = performance.now() < programmaticUntilRef.current;

      if (isProgrammatic) {
        lastScrollTopRef.current = curTop;
      } else {
        const prevTop = lastScrollTopRef.current;
        lastScrollTopRef.current = curTop;

        if (userInteractingRef.current && curTop < prevTop - 2) {
          stickBottomRef.current = false;
          stopAutoScroll();
        }
      }

      if (!metricsRaf) {
        metricsRaf = window.requestAnimationFrame(flushScrollMetrics);
      }
    };

    const onWheel = (e: WheelEvent) => {
      markUserInteracting();
      if (e.deltaY < 0) {
        stickBottomRef.current = false;
        stopAutoScroll();
      }
    };

    const onTouchStart = () => {
      markUserInteracting();
      stopAutoScroll();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.clientX >= el.getBoundingClientRect().right - 16) {
        markUserInteracting();
      }
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => {
      if (metricsRaf) window.cancelAnimationFrame(metricsRaf);
      if (userInteractTimerRef.current !== null) {
        window.clearTimeout(userInteractTimerRef.current);
        userInteractTimerRef.current = null;
      }
      userInteractingRef.current = false;
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('pointerdown', onPointerDown);
    };
  }, [hasFeed, activeSessionId, stopAutoScroll]);

  const scrollToBottomSmooth = useCallback(() => {
    const el = feedRef.current;
    if (!el) return;
    stopAutoScroll();
    // Re-enable pin mode and glide smoothly back to the pinned target so the
    // latest user message stays anchored at the top instead of collapsing the spacer.
    pinTurnRef.current = true;
    stickBottomRef.current = true;
    const { target: targetTop } = ensureSpacerHeight();
    const startTop = el.scrollTop;
    const distance = targetTop - startTop;
    if (Math.abs(distance) <= 2) {
      markProgrammaticScroll(140);
      el.scrollTop = targetTop;
      lastScrollTopRef.current = el.scrollTop;
      showScrollBottomRef.current = false;
      setShowScrollBottom(false);
      return;
    }

    const duration = Math.min(560, Math.max(280, Math.abs(distance) * 0.28));
    const startTime = performance.now();

    const tick = (now: number) => {
      const feed = feedRef.current;
      if (!feed) {
        autoScrollRafRef.current = 0;
        return;
      }
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 4);
      const currentTarget = ensureSpacerHeight().target;
      const nextTop = startTop + (currentTarget - startTop) * eased;

      markProgrammaticScroll(140);
      feed.scrollTop = nextTop;
      lastScrollTopRef.current = feed.scrollTop;

      if (t >= 0.82 && showScrollBottomRef.current) {
        showScrollBottomRef.current = false;
        setShowScrollBottom(false);
      }

      if (t < 1) {
        autoScrollRafRef.current = window.requestAnimationFrame(tick);
      } else {
        autoScrollRafRef.current = 0;
        showScrollBottomRef.current = false;
        setShowScrollBottom(false);
      }
    };

    autoScrollRafRef.current = window.requestAnimationFrame(tick);
  }, [ensureSpacerHeight, markProgrammaticScroll, stopAutoScroll]);

  const handleStartEdit = useCallback((turnKey: string, text: string) => {
    setEditingTurnKey(turnKey);
    setEditDraft(text);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingTurnKey(null);
  }, []);

  const editDraftRef = useRef(editDraft);
  editDraftRef.current = editDraft;

  const handleSubmitEdit = useCallback(
    async (userTurnIndex: number) => {
      const nextText = editDraftRef.current.trim();
      if (!nextText || sessionState?.running) return;
      setEditingTurnKey(null);
      setErrorBanner(null);
      pinTurnRef.current = true;
      stickBottomRef.current = true;
      try {
        await client.call('session.edit', {
          s: activeSessionId,
          turnIndex: userTurnIndex,
          text: nextText,
        });
      } catch (err: any) {
        setErrorBanner(err?.message || tr(lang, 'Не удалось отредактировать сообщение'));
      }
    },
    [activeSessionId, client, lang, sessionState?.running, setErrorBanner],
  );

  const handleRegenerate = useCallback(
    async (userTurnIndex: number) => {
      if (sessionState?.running) return;
      setErrorBanner(null);
      stickBottomRef.current = true;
      try {
        await client.call('session.regenerate', {
          s: activeSessionId,
          turnIndex: userTurnIndex,
        });
      } catch (err: any) {
        setErrorBanner(err?.message || tr(lang, 'Не удалось перегенерировать ответ'));
      }
    },
    [activeSessionId, client, lang, sessionState?.running, setErrorBanner],
  );

  const handleCopy = useCallback((_id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
  }, []);

  const turns = useMemo(
    () => groupItemsIntoTurns(items, Boolean(sessionState?.running)),
    [items, sessionState?.running],
  );

  const activePlanTasks = useMemo(() => {
    if (!sessionState?.running) return EMPTY_PLAN_TASKS;
    const last = turns[turns.length - 1];
    return last && last.tasks.length > 0 ? last.tasks : EMPTY_PLAN_TASKS;
  }, [sessionState?.running, turns]);

  const lastUserIdx = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (items[i]?.k === 'user') return i;
    }
    return -1;
  }, [items]);

  useLayoutEffect(() => {
    if (lastUserIdx > prevLastUserIdxRef.current) {
      prevLastUserIdxRef.current = lastUserIdx;
      if (stickBottomRef.current && !pendingInstantScrollRef.current) {
        pinTurnRef.current = true;
        syncPinnedSpacerAndScroll(true);
      }
    } else if (lastUserIdx < prevLastUserIdxRef.current) {
      prevLastUserIdxRef.current = lastUserIdx;
    }
  }, [lastUserIdx, syncPinnedSpacerAndScroll]);

  const liveTurnThinking = useMemo(() => {
    if (thinkingModalState?.kind !== 'live') {
      return { reasoning: '', steps: [] };
    }
    const lastTurn = turns[turns.length - 1];
    const base = buildTurnThinkingData(lastTurn?.workItems ?? [], liveReasoning);
    if (!lastTurn && liveTools.length > 0) {
      for (const t of liveTools) {
        if (t.name === 'todo_list') continue;
        base.steps.push({
          id: t.id,
          name: t.name,
          kind: classifyAgentToolKind(t.name),
          label: t.desc || t.name,
          detail: cleanToolDetail(t.desc),
          status: 'running',
          at: base.reasoning.length,
        });
      }
    }
    return base;
  }, [thinkingModalState?.kind, turns, liveReasoning, liveTools]);

  const rawLiveStatus = useMemo(
    () => getLiveStatusInfo(lang, liveTools, liveReasoning),
    [lang, liveTools, liveReasoning],
  );
  const liveStatus = useSmoothedLiveStatus(rawLiveStatus, Boolean(sessionState?.running));

  const openSubagentInspector = useCallback(
    (id: string) => {
      setThinkingModalState(null);
      setBtwOpen(false);
      setInspectedSubagentId(id);
    },
    [setBtwOpen, setInspectedSubagentId],
  );

  useEffect(() => {
    if (thinkingModalState !== null) {
      setBtwOpen(false);
      setInspectedSubagentId(null);
    }
  }, [setBtwOpen, setInspectedSubagentId, thinkingModalState]);

  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [selectedRepoPath, setSelectedRepoPath] = useState<string | null>(null);
  const [repoExplorerOpen, setRepoExplorerOpen] = useState(false);
  const [repoTargetFile, setRepoTargetFile] = useState<RepoTargetFile | null>(null);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browserState, setBrowserState] = useState<BrowserState | null>(null);
  const [browserFrame, setBrowserFrame] = useState<BrowserFrameEvent | null>(null);
  const [browserAction, setBrowserAction] = useState<BrowserActionEvent | null>(null);

  useEffect(() => {
    if (!client) return;
    return client.addGlobalListener((ev) => {
      if (ev?.e === 'browser.state') {
        const next = ev as unknown as BrowserState & { autoOpen?: boolean };
        setBrowserState(next);
        if (next.autoOpen || next.handoverReason) {
          setBrowserOpen(true);
        }
      } else if (ev?.e === 'browser.frame') {
        setBrowserFrame(ev as unknown as BrowserFrameEvent);
      } else if (ev?.e === 'browser.handover') {
        setBrowserOpen(true);
      } else if (ev?.e === 'browser.action') {
        setBrowserAction(ev as unknown as BrowserActionEvent);
      }
    });
  }, [client]);
  const [repoExplorerTab, setRepoExplorerTab] = useState<RepoExplorerTab>('changes');
  const activeCwd = sessionState?.cwd ?? '';
  const isAgentRunning = Boolean(sessionState?.running);

  const scanAgentRepos = useCallback(async () => {
    if (!activeCwd) {
      setRepos([]);
      return;
    }
    try {
      const res = await client.call<{ repos: RepoSummary[] }>('git.repos', { root: activeCwd });
      const list = Array.isArray(res?.repos) ? res.repos : [];
      setRepos(list);
      setSelectedRepoPath((prev) => {
        if (prev && list.some((r) => r.path === prev)) return prev;
        return list[0]?.path ?? null;
      });
    } catch {
      // keep previous repos on transient errors
    }
  }, [activeCwd, client]);

  useEffect(() => {
    setRepos([]);
    setSelectedRepoPath(null);
    if (!activeCwd) return;
    void scanAgentRepos();
  }, [activeCwd, scanAgentRepos]);

  useEffect(() => {
    if (!activeCwd || repoExplorerOpen) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !isAgentRunning) {
        void scanAgentRepos();
      }
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [activeCwd, isAgentRunning, repoExplorerOpen, scanAgentRepos]);

  const primaryRepo = useMemo(() => {
    if (!repos.length) return null;
    if (selectedRepoPath) {
      const found = repos.find((r) => r.path === selectedRepoPath);
      if (found) return found;
    }
    return repos[0];
  }, [repos, selectedRepoPath]);

  const closeRepoExplorer = useCallback(() => {
    setRepoExplorerOpen(false);
    void scanAgentRepos();
  }, [scanAgentRepos]);

  const openRepoExplorer = useCallback(
    (nextTab: RepoExplorerTab) => {
      if (repoExplorerOpen && repoExplorerTab === nextTab) {
        closeRepoExplorer();
        return;
      }
      setBrowserOpen(false);
      setRepoExplorerTab(nextTab);
      setRepoExplorerOpen(true);
    },
    [repoExplorerOpen, repoExplorerTab, closeRepoExplorer],
  );

  const handleOpenFileMention = useCallback(
    (filePath: string, line?: number, endLine?: number) => {
      const target = resolveFileOpenTarget(filePath, sessionState?.cwd ?? '');
      setBrowserOpen(false);
      setRepoExplorerTab('files');
      setRepoTargetFile({
        root: target.root,
        rel: target.rel,
        line,
        endLine,
        nonce: Date.now(),
      });
      setRepoExplorerOpen(true);
    },
    [sessionState?.cwd],
  );

  const agentHudMetrics = useMemo<WorkspaceHudMetrics>(() => ({
    mode: 'agent',
    contextUsed: sessionState?.ctx?.used ?? 0,
    contextLimit: sessionState?.ctx?.limit ?? 128_000,
    promptTokens: sessionState?.ctx?.used ?? 0,
    completionTokens: 0,
    totalCost: sessionState?.cost ?? 0,
    modelName: sessionState?.model,
    streaming: Boolean(sessionState?.running),
    messageCount: turns.length,
    attachmentCount: 0,
  }), [
    sessionState?.ctx?.used,
    sessionState?.ctx?.limit,
    sessionState?.cost,
    sessionState?.model,
    sessionState?.running,
    turns.length,
  ]);

  const sendTextRef = useRef<(raw: string, attachments?: DraftAttachment[]) => Promise<void>>(async () => {});
  const isSwitchingSessionRef = useRef(false);
  const lastTurnForDock = turns.length > 0 ? turns[turns.length - 1] : null;

  const markTurnAccepted = useCallback((sessionId: string, turnKey: string) => {
    setAcceptedTurnKey((prev) => (prev[sessionId] === turnKey ? prev : { ...prev, [sessionId]: turnKey }));
  }, []);

  const handleRevertTurnFiles = useCallback(async (turnIndex: number, turnKey: string) => {
    if (!activeSessionId || isSwitchingSessionRef.current) return;
    setRevertingTurnKey(turnKey);
    setErrorBanner(null);
    try {
      const res = await client.call<{ ok?: boolean; restoredFiles?: number; text?: string }>(
        'session.revertTurnFiles',
        { s: activeSessionId, turnIndex },
      );
      if (res?.ok) {
        markTurnAccepted(activeSessionId, turnKey);
        if (res.text) appendSystemNotice(res.text);
      } else {
        setErrorBanner(res?.text || tr(lang, 'Не удалось откатить файлы.'));
      }
    } catch (err: any) {
      setErrorBanner(err?.message || tr(lang, 'Не удалось откатить файлы.'));
    } finally {
      setRevertingTurnKey(null);
    }
  }, [activeSessionId, appendSystemNotice, client, lang, markTurnAccepted]);

  const handleComposerSend = useCallback((t: string, atts: DraftAttachment[]) => {
    if (activeSessionId && lastTurnForDock && lastTurnForDock.diffs.length > 0) {
      markTurnAccepted(activeSessionId, lastTurnForDock.key);
    }
    void sendTextRef.current(t, atts);
  }, [activeSessionId, lastTurnForDock, markTurnAccepted]);
  const handleComposerStop = useCallback(() => {
    if (isSwitchingSessionRef.current || !activeSessionId) return;
    void client.call('session.stop', { s: activeSessionId });
  }, [activeSessionId, client]);

  if (!activeSessionId || !sessionState) return null;

  const isSwitchingSession =
    loadingSession || Boolean(sessionState.id && sessionState.id !== activeSessionId);
  isSwitchingSessionRef.current = isSwitchingSession;

  const ctxPct =
    sessionState.ctx?.limit > 0
      ? Math.min(100, Math.round((sessionState.ctx.used / sessionState.ctx.limit) * 100))
      : 0;
  const folderName = isSwitchingSession
    ? '…'
    : sessionState.cwd.split(/[\\/]/).filter(Boolean).pop() || sessionState.cwd;
  const costLabel = `${sessionState.costEstimated ? '~' : ''}$${Number(sessionState.cost ?? 0).toFixed(4)}`;

  const sendText = async (raw: string, attachments: DraftAttachment[] = []) => {
    if (isSwitchingSession) return;
    const trimmed = raw.trim();
    if (!trimmed && attachments.length === 0) return;
    setErrorBanner(null);
    try {
      if (attachments.length === 0) {
        if (trimmed === '/compact') {
          if (compacting) return;
          stickBottomRef.current = true;
          const res = await client.call<{ ok?: boolean; cancelled?: boolean; text?: string }>('session.compact', { s: activeSessionId }, 180_000);
          if (res && res.ok === false && !res.cancelled && res.text) {
            setErrorBanner(res.text);
          }
          return;
        }
        if (trimmed === '/undo') {
          if (sessionState.running) {
            await client.call('session.send', { s: activeSessionId, text: trimmed });
            return;
          }
          await client.call('session.undo', { s: activeSessionId });
          return;
        }
        if (trimmed === '/clear') {
          if (sessionState.running) {
            await client.call('session.send', { s: activeSessionId, text: trimmed });
            return;
          }
          const prevSid = activeSessionId;
          const res = await client.call<{ id?: string }>('session.reset', { s: prevSid });
          if (res?.id && useAgentStore.getState().activeSessionId === prevSid) {
            useAgentStore.getState().applyEvent(prevSid, 0, {
              e: 'reset',
              id: String(res.id),
              prevId: prevSid,
            });
          }
          return;
        }
        if (trimmed === '/plan') {
          await client.call('session.mode', { s: activeSessionId, plan: !sessionState.plan });
          return;
        }
        if (trimmed === '/orchestra' || trimmed === '/orchestra on' || trimmed === '/orchestra off') {
          const nextEnabled = trimmed === '/orchestra on'
            ? true
            : trimmed === '/orchestra off'
              ? false
              : !sessionState.orchestra?.enabled;
          useAgentStore.getState().setSessionOrchestra({ enabled: nextEnabled });
          const res = await client.call<{ orchestra?: Partial<import('../../stores/agentStore').OrchestraState> }>(
            'session.orchestra',
            { s: activeSessionId, enabled: nextEnabled },
          );
          if (res?.orchestra) {
            useAgentStore.getState().setSessionOrchestra(res.orchestra);
          }
          appendSystemNotice(
            nextEnabled ? tr(lang, 'Режим оркестра включён') : tr(lang, 'Режим оркестра выключен'),
          );
          return;
        }
        if (trimmed === '/subagents') {
          if (subagents.length === 0) {
            appendSystemNotice(tr(lang, 'Нет логов'));
          } else {
            setThinkingModalState(null);
            setBtwOpen(false);
            setInspectedSubagentId(subagents[0].id);
          }
          return;
        }
        if (trimmed === '/agent') {
          saveRememberedAgentExecMode('agent');
          await client.call('session.mode', { s: activeSessionId, plan: false, yolo: false, extra: false });
          return;
        }
        if (trimmed === '/yolo') {
          saveRememberedAgentExecMode('yolo');
          await client.call('session.mode', { s: activeSessionId, plan: false, yolo: true, extra: false });
          return;
        }
        if (trimmed === '/extra') {
          saveRememberedAgentExecMode('extra');
          await client.call('session.mode', { s: activeSessionId, plan: false, yolo: true, extra: true });
          return;
        }
        if (trimmed === '/trust') {
          await client.call('session.trust', { s: activeSessionId });
          return;
        }
        if (trimmed === '/info' || trimmed === '/usage') {
          const info = await client.call<any>('session.info', { s: activeSessionId });
          const ctx = info?.context ?? {};
          const usage = info?.usage ?? {};
          const pct = ctx.limit > 0 ? Math.min(100, Math.round((Number(ctx.total ?? 0) / Number(ctx.limit)) * 100)) : 0;
          const costStr = `${usage.estimated ? '~' : ''}$${Number(usage.totalCost ?? sessionState.cost ?? 0).toFixed(4)}`;
          const promptTok = Number(usage.promptTokens ?? 0).toLocaleString();
          const compTok = Number(usage.completionTokens ?? 0).toLocaleString();
          appendSystemNotice(
            tr(
              lang,
              'Контекст: {0}% ({1} / {2}) · Запросов: {3} · Токены: {4} вх / {5} исх · Стоимость: {6}',
              pct,
              Number(ctx.total ?? 0).toLocaleString(),
              Number(ctx.limit ?? 0).toLocaleString(),
              usage.requests ?? 0,
              promptTok,
              compTok,
              costStr,
            ),
          );
          stickBottomRef.current = true;
          return;
        }
        if (trimmed === '/tasks') {
          const list = await client.call<any[]>('session.tasks', { s: activeSessionId });
          if (!Array.isArray(list) || list.length === 0) {
            appendSystemNotice(tr(lang, 'Нет активных фоновых задач.'));
          } else {
            setBgTasks(list);
            setBgTasksOpenSignal((n) => n + 1);
          }
          stickBottomRef.current = true;
          return;
        }
        if (trimmed === '/btw' || trimmed.startsWith('/btw ')) {
          const question = trimmed.slice(4).trim();
          setThinkingModalState(null);
          setInspectedSubagentId(null);
          setBtwOpen(true);
          if (question) {
            void client
              .call<{ ok?: boolean; answer?: string; error?: string; stopped?: boolean }>(
                'session.btw',
                { s: activeSessionId, question },
                300_000,
              )
              .then((res) => {
                if (res && res.ok === false && res.error) {
                  setErrorBanner(res.error);
                }
              })
              .catch((err: any) => {
                setErrorBanner(err?.message || tr(lang, 'Не удалось выполнить /btw.'));
              });
          }
          return;
        }
        if (trimmed === '/diff') {
          const res = await client.call<{ ok?: boolean; diff?: string; status?: string; error?: string }>('session.diff', {
            s: activeSessionId,
          });
          if (!res?.ok) {
            setErrorBanner(res?.error || tr(lang, 'Не удалось получить git diff.'));
          } else if (!res.diff?.trim() && !res.status?.trim()) {
            appendSystemNotice(tr(lang, 'Нет незакоммиченных изменений в git.'));
          } else {
            setDiffModal({ status: res.status || '', diff: res.diff || '' });
          }
          return;
        }
        if (trimmed === '/commit' || trimmed.startsWith('/commit ')) {
          if (sessionState.running) {
            await client.call('session.send', { s: activeSessionId, text: trimmed });
            return;
          }
          const customMsg = trimmed.slice(7).trim();
          const res = await client.call<{ ok?: boolean; message?: string; status?: string; diff?: string; error?: string }>(
            'session.commitPreview',
            { s: activeSessionId, message: customMsg || undefined },
            120_000,
          );
          if (!res?.ok) {
            setErrorBanner(res?.error || tr(lang, 'Не удалось подготовить коммит.'));
          } else {
            setCommitModal({
              message: res.message || '',
              status: res.status || '',
              diff: res.diff || '',
            });
          }
          return;
        }
        if (trimmed === '/rewind') {
          const list = await client.call<Array<{ turnIndex: number; msgIndex: number; label: string; timeAgo: string; hasCheckpoint: boolean }>>(
            'session.rewindList',
            { s: activeSessionId },
          );
          if (!Array.isArray(list) || list.length === 0) {
            appendSystemNotice(tr(lang, 'Нет прошлых сообщений для отката.'));
          } else {
            setRewindRestoreFiles(true);
            setRewindModal(list);
          }
          return;
        }
        if (trimmed === '/init') {
          const res = await client.call<{ ok?: boolean; text?: string }>('session.initAgents', { s: activeSessionId });
          appendSystemNotice(res?.text || 'AGENTS.md');
          stickBottomRef.current = true;
          return;
        }
        if (trimmed === '/permissions' || trimmed.startsWith('/permissions ')) {
          const action = trimmed.slice(12).trim() || 'list';
          const res = await client.call<{ ok?: boolean; text?: string }>('session.permissions', {
            s: activeSessionId,
            action,
          });
          appendSystemNotice(res?.text || '');
          stickBottomRef.current = true;
          return;
        }
        if (trimmed === '/memory' || trimmed.startsWith('/memory ')) {
          const rest = trimmed.slice(7).trim();
          const [sub, ...more] = rest.split(/\s+/);
          const action = sub?.toLowerCase() === 'add' || sub?.toLowerCase() === 'clear' ? sub.toLowerCase() : 'get';
          const fact = action === 'add' ? more.join(' ') : '';
          const res = await client.call<{ ok?: boolean; text?: string }>('session.memory', {
            s: activeSessionId,
            action,
            fact,
          });
          appendSystemNotice(res?.text || '');
          stickBottomRef.current = true;
          return;
        }
        if (trimmed === '/doctor') {
          const res = await client.call<{ ok?: boolean; text?: string }>('session.doctor', { s: activeSessionId });
          appendSystemNotice(res?.text || '');
          stickBottomRef.current = true;
          return;
        }
        if (trimmed === '/export' || trimmed.startsWith('/export ')) {
          const arg = trimmed.slice(7).trim().toLowerCase();
          const format = arg === 'json' ? 'json' : 'markdown';
          const res = await client.call<{ ok?: boolean; filename?: string; content?: string; filePath?: string; error?: string }>(
            'session.export',
            { s: activeSessionId, format },
          );
          if (!res?.ok) {
            setErrorBanner(res?.error || tr(lang, 'Не удалось экспортировать диалог.'));
          } else {
            let saved = true;
            if (res.content) {
              saved = await saveTextWithDialog(
                res.content,
                res.filename || (format === 'json' ? 'chat.json' : 'chat.md'),
                format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8',
                format === 'json' ? 'JSON' : 'Markdown',
                [format === 'json' ? 'json' : 'md'],
              );
            }
            if (saved) {
              appendSystemNotice(
                res.filePath
                  ? tr(lang, 'Диалог экспортирован: {0}', res.filePath)
                  : tr(lang, 'Диалог экспортирован ({0}).', res.filename || format),
              );
            }
          }
          stickBottomRef.current = true;
          return;
        }
        if (trimmed === '/copy') {
          const lastAssistant = [...items].reverse().find((x) => x.k === 'assistant') as { k: 'assistant'; text: string } | undefined;
          if (!lastAssistant?.text) {
            appendSystemNotice(tr(lang, 'Нет ответа ассистента для копирования.'));
          } else {
            await navigator.clipboard.writeText(lastAssistant.text);
            appendSystemNotice(tr(lang, 'Последний ответ скопирован в буфер обмена.'));
          }
          stickBottomRef.current = true;
          return;
        }
        if (trimmed === '/mcp' || trimmed.startsWith('/mcp ')) {
          const args = trimmed === '/mcp' ? '' : trimmed.slice(5).trim();
          const res = await client.call<{ ok?: boolean; text?: string }>(
            'session.mcp',
            { s: activeSessionId, args },
            120_000,
          );
          appendSystemNotice(res?.text || tr(lang, 'Нет данных о MCP-серверах.'));
          stickBottomRef.current = true;
          return;
        }
      }

      let toSend = trimmed;
      if (trimmed.startsWith('/plan ') && trimmed.slice(6).trim()) {
        toSend = trimmed.slice(6).trim();
        if (!sessionState.plan) {
          await client.call('session.mode', { s: activeSessionId, plan: true });
        }
      } else if (trimmed.startsWith('/')) {
        const expanded = await client.call<{ text: string | null }>('session.expand', {
          s: activeSessionId,
          line: trimmed,
        }).catch(() => ({ text: null }));
        if (expanded?.text) toSend = expanded.text;
      }

      const fileNames = attachments.filter((a) => !a.isImage).map((a) => a.name);
      const imageAtts = attachments.filter((a) => a.isImage);
      const imageCount = imageAtts.length;
      const imageUrls = imageAtts
        .map((a) => a.previewUrl || (a.dataBase64 ? `data:${a.mime};base64,${a.dataBase64}` : ''))
        .filter(Boolean);
      const shouldOptimistic = !sessionState.running;

      if (shouldOptimistic) {
        pinTurnRef.current = true;
        stickBottomRef.current = true;
        enqueueOptimisticUser(toSend, fileNames, imageCount, imageUrls);
      }

      try {
        const fileUids = attachments.length > 0 ? await uploadFilesToCore(client, attachments) : [];
        await client.call('session.send', {
          s: activeSessionId,
          text: toSend,
          ...(fileUids.length > 0 ? { files: fileUids } : {}),
        });
      } catch (sendErr: any) {
        if (shouldOptimistic) rollbackOptimisticUser();
        throw sendErr;
      }
    } catch (err: any) {
      setErrorBanner(err?.message ?? tr(lang, 'Не удалось отправить сообщение'));
    }
  };
  sendTextRef.current = sendText;

  const panelOpen = thinkingModalState !== null && inspectedSubagentId === null;
  const panelReasoning =
    thinkingModalState?.kind === 'live'
      ? liveTurnThinking.reasoning
      : thinkingModalState?.kind === 'settled'
        ? thinkingModalState.reasoning
        : '';
  const panelSteps =
    thinkingModalState?.kind === 'live'
      ? liveTurnThinking.steps
      : thinkingModalState?.kind === 'settled'
        ? thinkingModalState.steps
        : [];
  const panelDurationSec =
    thinkingModalState?.kind === 'settled' && thinkingModalState.sec
      ? Number(thinkingModalState.sec) || undefined
      : undefined;
  const panelStreaming = thinkingModalState?.kind === 'live' && Boolean(sessionState.running);

  const visibleLiveToolsCount = liveTools.filter((t) => t.name !== 'todo_list').length;

  return (
    <div className="devx-chat-layout devx-agent-workspace">
      <div className="devx-workspace devx-chat-workspace" {...dropProps}>
        <WorkspaceHudLayer slot="top-left" metrics={agentHudMetrics} />
        <WorkspaceHudLayer slot="top-center" metrics={agentHudMetrics} />
        <WorkspaceHudLayer slot="top-right" metrics={agentHudMetrics} />
        <WorkspaceHudLayer slot="bottom-left" metrics={agentHudMetrics} />
        <WorkspaceHudLayer slot="bottom-right" metrics={agentHudMetrics} />
        <DropZoneOverlay active={dragActive} />

        <div className="devx-ag-top-left-widgets">
          <BackgroundTasksWidget
            client={client}
            sessionId={activeSessionId}
            openSignal={bgTasksOpenSignal}
          />
          <SubagentsFloatingPill
            client={client}
            sessionId={activeSessionId}
            onInspect={openSubagentInspector}
          />
        </div>

        <div className="devx-ag-top-right">
          {primaryRepo && (
            <button
              type="button"
              className={`devx-topbar-space-pill devx-rx-trigger${repoExplorerOpen && repoExplorerTab === 'changes' ? ' active' : ''}`}
              onClick={() => openRepoExplorer('changes')}
              title={`${primaryRepo.rel === '.' ? primaryRepo.name : primaryRepo.rel} · ${primaryRepo.branch}`}
            >
              <IconGitBranch size={14} stroke={1.85} />
              <span className="devx-rx-trigger-branch">{primaryRepo.branch}</span>
              {primaryRepo.changed > 0 && (
                <span className="devx-rx-trigger-count">{primaryRepo.changed}</span>
              )}
            </button>
          )}
          <button
            type="button"
            className={`devx-topbar-space-pill devx-rx-trigger${repoExplorerOpen && repoExplorerTab === 'files' ? ' active' : ''}`}
            onClick={() => openRepoExplorer('files')}
            title={tr(lang, 'Файлы')}
          >
            <IconFolderOpen size={14} stroke={1.85} />
            <span>{tr(lang, 'Файлы')}</span>
          </button>
          <button
            type="button"
            className={`devx-topbar-space-pill devx-rx-trigger${browserOpen ? ' active' : ''}`}
            onClick={() => setBrowserOpen((v) => !v)}
            title={tr(lang, 'Браузер')}
          >
            <IconWorld size={14} stroke={1.85} />
            <span>{tr(lang, 'Браузер')}</span>
          </button>
          <ContextUsagePopover
            client={client}
            sessionState={sessionState}
            folderName={folderName}
            ctxPct={ctxPct}
            costLabel={costLabel}
          />
        </div>

        {errorBanner && (
          <div className="devx-error-banner devx-chat-error-float">
            <span className="devx-error-banner-text">{errorBanner}</span>
            <button
              type="button"
              className="devx-error-dismiss"
              aria-label="Close"
              title={tr(lang, 'Закрыть')}
              onClick={() => setErrorBanner(null)}
            >
              ×
            </button>
          </div>
        )}

        <div className="devx-feed devx-chat-feed" ref={feedRef}>
          <div className="devx-feed-inner" ref={feedInnerRef}>
            {loadingSession && items.length === 0 ? (
              <FeedSkeleton label={tr(lang, 'Загрузка сессии…')} />
            ) : turns.length === 0 && !liveText && !liveReasoning && !sessionState.running ? (
              <div className="devx-feed-empty devx-feed-switch-in" key={`empty-${activeSessionId || 'none'}`}>
                <h3 className="devx-greeting" style={{ fontSize: 24, lineHeight: '32px' }}>
                  {tr(lang, 'Готов к работе в {0}', folderName)}
                </h3>
                <p className="devx-reply-sample">
                  {tr(lang, 'Опишите задачу ниже. Агент может читать и править файлы, запускать команды и предлагать план.')}
                </p>
              </div>
            ) : (
              <div key={activeSessionId || 'session'} className="devx-ag-turns devx-feed-switch-in">
                {moreCount > 0 && (
                  <div className="devx-ag-load-more-wrap">
                    <button
                      type="button"
                      className="devx-ag-steps-pill"
                      disabled={loadingOlder}
                      onClick={async () => {
                        if (!activeSessionId || loadingOlder) return;
                        setLoadingOlder(true);
                        try {
                          const snap = await client.call<any>(
                            'session.snapshot',
                            { s: activeSessionId, limit: 0 },
                            60_000,
                          );
                          if (snap && Array.isArray(snap.items)) {
                            loadSnapshot(activeSessionId, snap, Number(snap.seq ?? 0));
                          }
                        } catch (err: any) {
                          setErrorBanner(err?.message ?? tr(lang, 'Не удалось загрузить ранние сообщения'));
                        } finally {
                          setLoadingOlder(false);
                        }
                      }}
                    >
                      {loadingOlder ? (
                        <IconLoader2 size={13} className="devx-spin" />
                      ) : null}
                      <span>{tr(lang, 'Показать ранние сообщения ({0})', moreCount)}</span>
                    </button>
                  </div>
                )}
                {turns.map((turn, turnIdx) => {
                  const isLastTurn = turnIdx === turns.length - 1;
                  const isLiveTurn = isLastTurn && Boolean(sessionState.running);
                  const hasTurnThinking =
                    (isLiveTurn && Boolean(liveReasoning.trim())) ||
                    turn.workItems.some(
                      (e) =>
                        (e.item.k === 'thought' && Boolean(e.item.text.trim())) ||
                        (e.item.k === 'tool' && e.item.name !== 'todo_list') ||
                        (e.item.k === 'note' && e.item.kind === 'bg'),
                    );
                  const displayAssistantText = isLiveTurn
                    ? liveText
                    : (turn.finalAssistant?.item.text ?? '');

                  return (
                    <div key={`${activeSessionId}:${turn.key}`} className="devx-ag-turn">
                      {turn.userItem && (() => {
                        const { item, idx } = turn.userItem;
                        const isLatest = idx === lastUserIdx;
                        const editingThis = editingTurnKey === turn.key;
                        const imageUrls = item.imageUrls ?? [];
                        const hasFiles = Boolean(
                          (item.files && item.files.length > 0) ||
                          imageUrls.length > 0 ||
                          (item.images ?? 0) > 0,
                        );
                        return (
                          <div
                            ref={isLatest ? lastUserRef : undefined}
                            className="devx-msg-user-wrap"
                          >
                            {!editingThis && hasFiles && (
                              <div className="devx-msg-attachments-col" style={{ alignItems: 'flex-end' }}>
                                {imageUrls.length > 0 ? (
                                  <div
                                    className={
                                      imageUrls.length === 1
                                        ? 'devx-msg-media-group single'
                                        : 'devx-msg-media-group grid'
                                    }
                                  >
                                    {imageUrls.map((url, imgIdx) => (
                                      <button
                                        key={imgIdx}
                                        type="button"
                                        className={
                                          imageUrls.length === 1
                                            ? 'devx-msg-media-single'
                                            : 'devx-msg-media-tile'
                                        }
                                        onClick={() =>
                                          setLightboxImg({
                                            url,
                                            name: tr(lang, 'Изображение {0}', imgIdx + 1),
                                          })
                                        }
                                        title={tr(lang, 'Открыть изображение')}
                                      >
                                        <img
                                          src={url}
                                          alt={tr(lang, 'Изображение {0}', imgIdx + 1)}
                                          loading="lazy"
                                          decoding="async"
                                        />
                                      </button>
                                    ))}
                                  </div>
                                ) : (item.images ?? 0) > 0 ? (
                                  <div className="devx-msg-attachments" style={{ justifyContent: 'flex-end' }}>
                                    <span className="devx-file-chip">
                                      {tr(lang, 'Изображений: {0}', item.images ?? 0)}
                                    </span>
                                  </div>
                                ) : null}
                                {item.files && item.files.length > 0 && (
                                  <div className="devx-msg-attachments" style={{ justifyContent: 'flex-end' }}>
                                    {item.files.map((f, i) => (
                                      <span key={i} className="devx-file-chip">
                                        <FileTypeIcon name={f} size={13} strokeWidth={1.9} className="devx-ag-file-ico" />
                                        <span>{f}</span>
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                            {(item.text || editingThis) && (
                              <FlyingUserBubble isLatest={isLatest}>
                                {editingThis ? (
                                  <div className="devx-user-edit-box">
                                    <textarea
                                      className="devx-user-edit-input"
                                      rows={Math.min(10, Math.max(2, editDraft.split('\n').length))}
                                      value={editDraft}
                                      onChange={(e) => setEditDraft(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Escape') {
                                          e.preventDefault();
                                          handleCancelEdit();
                                        } else if (e.key === 'Enter' && !e.shiftKey) {
                                          e.preventDefault();
                                          if (editDraft.trim() && !sessionState.running && turn.userTurnIndex !== null) {
                                            void handleSubmitEdit(turn.userTurnIndex);
                                          }
                                        }
                                      }}
                                      autoFocus
                                    />
                                    <div className="devx-user-edit-actions">
                                      <button type="button" className="devx-user-edit-cancel" onClick={handleCancelEdit}>
                                        {tr(lang, 'Отмена')}
                                      </button>
                                      <button
                                        type="button"
                                        className="devx-user-edit-submit"
                                        disabled={!editDraft.trim() || Boolean(sessionState.running) || turn.userTurnIndex === null}
                                        onClick={() => turn.userTurnIndex !== null && void handleSubmitEdit(turn.userTurnIndex)}
                                      >
                                        {tr(lang, 'Сохранить и отправить')}
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <FoldedUserText text={item.text} />
                                )}
                              </FlyingUserBubble>
                            )}
                            {!editingThis && item.text && (
                              <div className="devx-msg-actions user">
                                <AnimatedCopyButton
                                  onCopy={() => handleCopy(`user-${idx}`, item.text)}
                                  title={tr(lang, 'Копировать')}
                                />
                                {turn.userTurnIndex !== null && (
                                  <button
                                    type="button"
                                    className="devx-msg-act-btn"
                                    disabled={Boolean(sessionState.running)}
                                    onClick={() => handleStartEdit(turn.key, item.text)}
                                    title={tr(lang, 'Редактировать')}
                                  >
                                    <IconEdit size={14} />
                                  </button>
                                )}
                                {turn.userTurnIndex !== null && (
                                  <button
                                    type="button"
                                    className="devx-msg-act-btn"
                                    disabled={Boolean(sessionState.running)}
                                    onClick={() => {
                                      setRewindRestoreFiles(true);
                                      setConfirmRewindTurn({
                                        turnIndex: turn.userTurnIndex!,
                                        label: item.text.slice(0, 80),
                                      });
                                    }}
                                    title={tr(lang, 'Откатить к этому шагу')}
                                  >
                                    <IconArrowBackUp size={14} />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      <CollapsibleTurnWork
                        turn={turn}
                        isLastTurn={isLastTurn}
                        isLiveTurn={isLiveTurn}
                        liveStatus={isLiveTurn ? liveStatus : undefined}
                        elapsedSec={isLiveTurn ? elapsedSec : null}
                        liveReasoning={isLiveTurn ? liveReasoning : ''}
                        onOpenFile={handleOpenFileMention}
                        hasTurnThinking={hasTurnThinking}
                        visibleLiveToolsCount={isLiveTurn ? visibleLiveToolsCount : 0}
                        onOpenThinking={() => {
                          if (isLiveTurn) {
                            setThinkingModalState({ kind: 'live' });
                          } else {
                            const tt = buildTurnThinkingData(turn.workItems);
                            setThinkingModalState({
                              kind: 'settled',
                              reasoning: tt.reasoning,
                              steps: tt.steps,
                              sec: turn.durationSec ? String(turn.durationSec) : undefined,
                            });
                          }
                        }}
                      />

                      {turn.specialItems.map((entry) => renderSpecialFeedItem(entry, lang, markCompactSeen, dismissErrorItem, handleOpenFileMention))}

                      {!isLiveTurn && turn.diffs.length > 0 && (
                        <TurnDiffSummaryCard
                          entries={turn.diffs}
                          reverting={revertingTurnKey === turn.key}
                          onRevert={
                            !sessionState.running && turn.userTurnIndex !== null
                              ? () => void handleRevertTurnFiles(turn.userTurnIndex!, turn.key)
                              : undefined
                          }
                        />
                      )}

                      {displayAssistantText && (
                        <div className="devx-msg-assistant-wrap">
                          {isLastTurn ? (
                            <StreamingMarkdownView
                              text={displayAssistantText}
                              streaming={isLiveTurn}
                              serif={false}
                              onOpenFile={handleOpenFileMention}
                            />
                          ) : (
                            <MarkdownView
                              text={displayAssistantText}
                              serif={false}
                              onOpenFile={handleOpenFileMention}
                            />
                          )}
                          {!isLiveTurn && (
                            <div className="devx-msg-actions">
                              <AnimatedCopyButton
                                onCopy={() => handleCopy(`asst-${turn.key}`, displayAssistantText)}
                                title={tr(lang, 'Копировать ответ')}
                              />
                              {turn.userTurnIndex !== null && (
                                <button
                                  type="button"
                                  className="devx-msg-act-btn"
                                  disabled={Boolean(sessionState.running)}
                                  onClick={() => void handleRegenerate(turn.userTurnIndex!)}
                                  title={tr(lang, 'Перегенерировать ответ')}
                                >
                                  <IconRefresh size={14} />
                                </button>
                              )}
                              <AssistantOverflowMenu
                                hasThinking={hasTurnThinking}
                                hasSources={false}
                                onOpenThinking={() => {
                                  const tt = buildTurnThinkingData(turn.workItems);
                                  setThinkingModalState({
                                    kind: 'settled',
                                    reasoning: tt.reasoning,
                                    steps: tt.steps,
                                    sec: turn.durationSec ? String(turn.durationSec) : undefined,
                                  });
                                }}
                                onOpenSources={() => { }}
                                onSelectText={() => setSelectModalText(displayAssistantText)}
                                onCopy={() => handleCopy(`asst-${turn.key}`, displayAssistantText)}
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {turn.trailingItems.map((entry) => renderSpecialFeedItem(entry, lang, markCompactSeen, dismissErrorItem, handleOpenFileMention))}
                    </div>
                  );
                })}
              </div>
            )}

            {turns.length === 0 && (sessionState.running || liveReasoning) && (
              <div className="devx-ag-live-block">
                <button
                  type="button"
                  className="devx-ag-live-status-btn"
                  onClick={() => setThinkingModalState({ kind: 'live' })}
                  title={tr(lang, 'Открыть ход работы и размышлений')}
                >
                  <span className="devx-ag-live-icon">
                    <ThinkingSparkle size={28} orbKind={liveStatus.orbKind} />
                  </span>
                  <span key={liveStatus.label} className="devx-ag-live-label devx-ag-status-swap devx-orb-shimmer-text">
                    {liveStatus.label}
                  </span>
                  {elapsedSec !== null && (
                    <>
                      <span className="devx-ag-live-sec">{formatDurationHms(elapsedSec)}</span>
                      <IconChevronRight size={14} stroke={1.85} className="devx-ag-live-chev" />
                    </>
                  )}
                </button>
              </div>
            )}

            {turns.length === 0 && liveText && (
              <div className="devx-msg-assistant-wrap">
                <StreamingMarkdownView
                  text={liveText}
                  streaming={Boolean(sessionState.running)}
                  serif={false}
                  onOpenFile={handleOpenFileMention}
                />
              </div>
            )}

            <CompressingCardSlot
              active={Boolean(compacting)}
              text={compacting?.text ?? ''}
              startedAt={compacting?.startedAt ?? 0}
              count={compacting?.count ?? 0}
              tokens={compacting?.tokens ?? 0}
              onCancel={() =>
                void client.call('session.compact.cancel', { s: activeSessionId }).catch((err: any) => setErrorBanner(err?.message || String(err)))
              }
            />

            {pendingPerm && (
              <PermCard
                perm={pendingPerm}
                onAnswer={(id, answer) =>
                  void client.call('perm.answer', { s: activeSessionId, id, answer }).catch((err: any) => setErrorBanner(err?.message || String(err)))
                }
              />
            )}
            {pendingPlan && (
              <PlanCard
                plan={pendingPlan}
                onDecide={(id, choice, note) =>
                  void client
                    .call('plan.decide', { s: activeSessionId, id, choice, ...(note ? { note } : {}) })
                    .catch((err: any) => setErrorBanner(err?.message || String(err)))
                }
              />
            )}
            {pendingAsk && (
              <AskCard
                ask={pendingAsk}
                onAnswer={(id, answers) =>
                  void client.call('ask.answer', { s: activeSessionId, id, answers }).catch((err: any) => setErrorBanner(err?.message || String(err)))
                }
              />
            )}

          </div>
          <div ref={spacerRef} className="devx-pin-tail-spacer" aria-hidden="true" />
        </div>

        <Composer
          client={client}
          hudMetrics={agentHudMetrics}
          running={!isSwitchingSession && sessionState.running}
          disabled={isSwitchingSession}
          commands={commands}
          onSend={handleComposerSend}
          onStop={handleComposerStop}
          onNotify={setErrorBanner}
          registerAddFiles={registerAddFiles}
          registerAddDiskFiles={registerAddDiskFiles}
          feedRef={feedRef}
          contentKey={`${activeSessionId}:${items.length}:${sessionState.running ? 'live' : 'idle'}:${Math.floor(liveText.length / 600)}`}
          showScrollBottom={showScrollBottom}
          onScrollToBottom={scrollToBottomSmooth}
          draftRestore={draftRestore}
          planTasks={activePlanTasks}
          pendingChanges={
            !sessionState.running &&
            lastTurnForDock &&
            lastTurnForDock.diffs.length > 0 &&
            lastTurnForDock.userTurnIndex !== null &&
            acceptedTurnKey[activeSessionId] !== lastTurnForDock.key
              ? {
                  entries: lastTurnForDock.diffs.map((d) => ({
                    id: d.id,
                    desc: d.desc || d.name,
                    diff: d.diff,
                    added: d.added,
                    removed: d.removed,
                  })) as PendingTurnChange[],
                  reverting: revertingTurnKey === lastTurnForDock.key,
                  onAcceptAll: () => markTurnAccepted(activeSessionId, lastTurnForDock.key),
                  onRejectAll: () =>
                    void handleRevertTurnFiles(lastTurnForDock.userTurnIndex!, lastTurnForDock.key),
                  onOpenFileDiff: (entry) =>
                    setFileDiffPreview({ title: entry.desc, diff: entry.diff }),
                }
              : null
          }
        />
      </div>

      <ThinkingSidePanel
        open={panelOpen}
        onClose={() => setThinkingModalState(null)}
        reasoning={panelReasoning}
        steps={panelSteps}
        sources={[]}
        durationSec={panelDurationSec}
        streaming={panelStreaming}
      />

      <SubagentInspectorDrawer
        client={client}
        sessionId={activeSessionId}
        subagentId={inspectedSubagentId}
        onClose={() => setInspectedSubagentId(null)}
        onNotify={setErrorBanner}
      />

      <BtwSideDrawer
        client={client}
        sessionId={activeSessionId}
        onClose={() => setBtwOpen(false)}
        onNotify={setErrorBanner}
      />

      <SelectTextModal
        text={selectModalText}
        onClose={() => setSelectModalText(null)}
      />

      {diffModal && (
        <div className="devx-modal-backdrop" onClick={() => setDiffModal(null)}>
          <div className="devx-modal" style={{ maxWidth: 820, width: '92vw' }} onClick={(e) => e.stopPropagation()}>
            <div className="devx-modal-head">
              <h3>Git Diff</h3>
              <button type="button" className="devx-icon-btn" onClick={() => setDiffModal(null)}>
                <IconX size={16} />
              </button>
            </div>
            <div style={{ padding: '12px 18px', maxHeight: '70vh', overflowY: 'auto' }}>
              {diffModal.status && (
                <pre style={{ fontSize: 12, opacity: 0.8, marginBottom: 12, whiteSpace: 'pre-wrap' }}>
                  {diffModal.status}
                </pre>
              )}
              {diffModal.diff ? (
                <DiffBlock text={diffModal.diff} />
              ) : (
                <div style={{ opacity: 0.7 }}>{tr(lang, 'Только неотслеживаемые файлы (untracked) без diff.')}</div>
              )}
            </div>
            <div className="devx-modal-foot">
              <button type="button" className="devx-btn" onClick={() => setDiffModal(null)}>
                {tr(lang, 'Закрыть')}
              </button>
            </div>
          </div>
        </div>
      )}

      {commitModal && (
        <div className="devx-modal-backdrop" onClick={() => !commitModal.busy && setCommitModal(null)}>
          <div className="devx-modal" style={{ maxWidth: 680, width: '92vw' }} onClick={(e) => e.stopPropagation()}>
            <div className="devx-modal-head">
              <h3>{tr(lang, 'Git Commit')}</h3>
              <button type="button" className="devx-icon-btn" onClick={() => !commitModal.busy && setCommitModal(null)}>
                <IconX size={16} />
              </button>
            </div>
            <div style={{ padding: '12px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ fontSize: 12, opacity: 0.75 }}>{tr(lang, 'Сообщение коммита')}</label>
              <input
                type="text"
                value={commitModal.message}
                disabled={commitModal.busy}
                onChange={(e) => setCommitModal({ ...commitModal, message: e.target.value })}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-subtle)',
                  color: 'inherit',
                  fontSize: 13,
                }}
              />
              {commitModal.status && (
                <pre style={{ fontSize: 12, opacity: 0.8, maxHeight: 160, overflowY: 'auto', margin: 0 }}>
                  {commitModal.status}
                </pre>
              )}
            </div>
            <div className="devx-modal-foot">
              <button type="button" className="devx-btn" disabled={commitModal.busy} onClick={() => setCommitModal(null)}>
                {tr(lang, 'Отмена')}
              </button>
              <button
                type="button"
                className="devx-btn primary"
                disabled={commitModal.busy || !commitModal.message.trim()}
                onClick={async () => {
                  const msg = commitModal.message.trim();
                  setCommitModal({ ...commitModal, busy: true });
                  try {
                    const res = await client.call<{ ok?: boolean; message?: string; error?: string }>(
                      'session.commit',
                      { s: activeSessionId, message: msg },
                      120_000,
                    );
                    if (res?.ok) {
                      setCommitModal(null);
                      appendSystemNotice(tr(lang, 'Закоммичено: {0}', res.message || msg));
                    } else {
                      setCommitModal({ ...commitModal, busy: false });
                      setErrorBanner(res?.error || tr(lang, 'Ошибка git commit.'));
                    }
                  } catch (err: any) {
                    setCommitModal({ ...commitModal, busy: false });
                    setErrorBanner(err?.message || tr(lang, 'Ошибка git commit.'));
                  }
                }}
              >
                {commitModal.busy ? tr(lang, 'Выполняю…') : tr(lang, 'Закоммитить')}
              </button>
            </div>
          </div>
        </div>
      )}

      {fileDiffPreview && (
        <div className="devx-modal-backdrop" onClick={() => setFileDiffPreview(null)}>
          <div className="devx-modal" style={{ maxWidth: 820, width: '92vw' }} onClick={(e) => e.stopPropagation()}>
            <div className="devx-modal-head">
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <FileTypeIcon name={fileDiffPreview.title} size={15} strokeWidth={1.9} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {fileDiffPreview.title}
                </span>
              </h3>
              <button type="button" className="devx-icon-btn" onClick={() => setFileDiffPreview(null)}>
                <IconX size={16} />
              </button>
            </div>
            <div style={{ padding: '12px 18px', maxHeight: '70vh', overflowY: 'auto' }}>
              <DiffBlock text={fileDiffPreview.diff} />
            </div>
            <div className="devx-modal-foot">
              <button type="button" className="devx-btn" onClick={() => setFileDiffPreview(null)}>
                {tr(lang, 'Закрыть')}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmRewindTurn && (
        <div className="devx-modal-backdrop" onClick={() => setConfirmRewindTurn(null)}>
          <div className="devx-modal" style={{ maxWidth: 480, width: '92vw' }} onClick={(e) => e.stopPropagation()}>
            <div className="devx-modal-head">
              <h3>{tr(lang, 'Откатить к этому шагу?')}</h3>
              <button type="button" className="devx-icon-btn" onClick={() => setConfirmRewindTurn(null)}>
                <IconX size={16} />
              </button>
            </div>
            <div style={{ padding: '12px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, opacity: 0.85, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {confirmRewindTurn.label}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={rewindRestoreFiles}
                  onChange={(e) => setRewindRestoreFiles(e.target.checked)}
                />
                {tr(lang, 'Восстановить файлы из checkpoint (если доступен)')}
              </label>
            </div>
            <div className="devx-modal-foot" style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="devx-btn" onClick={() => setConfirmRewindTurn(null)}>
                {tr(lang, 'Отмена')}
              </button>
              <button
                type="button"
                className="devx-btn"
                onClick={async () => {
                  const target = confirmRewindTurn;
                  setConfirmRewindTurn(null);
                  await handleRevertTurnFiles(target.turnIndex, `turn-${target.turnIndex}`);
                }}
              >
                {tr(lang, 'Только файлы')}
              </button>
              <button
                type="button"
                className="devx-btn primary"
                onClick={async () => {
                  const target = confirmRewindTurn;
                  setConfirmRewindTurn(null);
                  const res = await client.call<{ ok?: boolean; draft?: string; text?: string }>(
                    'session.rewindTo',
                    { s: activeSessionId, turnIndex: target.turnIndex, restoreFiles: rewindRestoreFiles },
                  );
                  if (res?.ok) {
                    if (res.draft) setDraftRestore({ key: Date.now(), text: res.draft });
                    if (res.text) appendSystemNotice(res.text);
                  } else {
                    setErrorBanner(res?.text || tr(lang, 'Не удалось выполнить откат.'));
                  }
                }}
              >
                {tr(lang, 'Откатить шаг')}
              </button>
            </div>
          </div>
        </div>
      )}

      {rewindModal && (
        <div className="devx-modal-backdrop" onClick={() => setRewindModal(null)}>
          <div className="devx-modal" style={{ maxWidth: 640, width: '92vw' }} onClick={(e) => e.stopPropagation()}>
            <div className="devx-modal-head">
              <h3>{tr(lang, 'Откат диалога (/rewind)')}</h3>
              <button type="button" className="devx-icon-btn" onClick={() => setRewindModal(null)}>
                <IconX size={16} />
              </button>
            </div>
            <div style={{ padding: '12px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={rewindRestoreFiles}
                  onChange={(e) => setRewindRestoreFiles(e.target.checked)}
                />
                {tr(lang, 'Восстановить файлы из checkpoint (если доступен)')}
              </label>
              <div style={{ maxHeight: '52vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {[...rewindModal].reverse().map((entry) => (
                  <button
                    key={entry.turnIndex}
                    type="button"
                    className="devx-btn"
                    style={{
                      justifyContent: 'space-between',
                      textAlign: 'left',
                      padding: '10px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                    }}
                    onClick={async () => {
                      const res = await client.call<{ ok?: boolean; draft?: string; text?: string }>(
                        'session.rewindTo',
                        { s: activeSessionId, turnIndex: entry.turnIndex, restoreFiles: rewindRestoreFiles },
                      );
                      setRewindModal(null);
                      if (res?.ok) {
                        if (res.draft) setDraftRestore({ key: Date.now(), text: res.draft });
                        if (res.text) appendSystemNotice(res.text);
                      } else {
                        setErrorBanner(res?.text || tr(lang, 'Не удалось выполнить откат.'));
                      }
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {entry.label}
                    </span>
                    <span style={{ fontSize: 11, opacity: 0.65, flexShrink: 0 }}>
                      {entry.hasCheckpoint ? 'checkpoint · ' : ''}
                      {entry.timeAgo}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="devx-modal-foot">
              <button type="button" className="devx-btn" onClick={() => setRewindModal(null)}>
                {tr(lang, 'Отмена')}
              </button>
            </div>
          </div>
        </div>
      )}

      {lightboxImg && (
        <div
          className="devx-lightbox-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImg.name}
          onClick={() => setLightboxImg(null)}
        >
          <div className="devx-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="devx-lightbox-bar">
              <span className="devx-lightbox-title">{lightboxImg.name}</span>
              <div className="devx-lightbox-actions">
                <button
                  type="button"
                  onClick={() => void saveDataUrlWithDialog(lightboxImg.url, lightboxImg.name || 'image.png')}
                  className="devx-icon-btn"
                  title={tr(lang, 'Скачать')}
                  aria-label={tr(lang, 'Скачать')}
                >
                  <IconDownload size={16} />
                </button>
                <button
                  type="button"
                  className="devx-icon-btn"
                  onClick={() => setLightboxImg(null)}
                  title={tr(lang, 'Закрыть')}
                  aria-label={tr(lang, 'Закрыть')}
                >
                  <IconX size={16} />
                </button>
              </div>
            </div>
            <div className="devx-lightbox-body">
              <img src={lightboxImg.url} alt={lightboxImg.name} />
            </div>
          </div>
        </div>
      )}
      <AgentBrowserPanel
        open={browserOpen}
        client={client}
        state={browserState}
        frame={browserFrame}
        lastAction={browserAction}
        onStateChange={setBrowserState}
        onClose={() => setBrowserOpen(false)}
      />
      <RepoExplorer
        open={repoExplorerOpen}
        initialTab={repoExplorerTab}
        client={client}
        cwd={sessionState.cwd}
        repos={repos}
        selectedRepoPath={selectedRepoPath}
        onSelectRepo={setSelectedRepoPath}
        onReposChanged={setRepos}
        targetFile={repoTargetFile}
        onClose={closeRepoExplorer}
      />
    </div>
  );
}
