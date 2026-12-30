import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconActivity,
  IconArrowBackUp,
  IconArrowDown,
  IconArrowsMinimize,
  IconArrowUp,
  IconCpu,
  IconEraser,
  IconInfoCircle,
  IconPaperclip,
  IconPlayerStop,
  IconPlugConnected,
  IconPlus,
  IconShieldLock,
  IconTerminal2,
} from '@tabler/icons-react';
import { consumeComposerGlide, markSendFlight } from '../chat/composerFlight';
import { useWindowPasteFiles } from '../../hooks/useFileDropAndPaste';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import { ComposerAttachmentBar } from '../../components/ComposerAttachmentBar';
import { ComposerDecorLayer } from '../../components/ComposerDecorLayer';
import { ComposerResizeHandles, StandaloneWidgetsLayer } from '../../components/StandaloneWidgetsLayer';
import { FrostedGlassCanvas } from '../../components/FrostedGlassCanvas';
import { WorkspaceHudLayer, type WorkspaceHudMetrics } from '../../components/WorkspaceHudLayer';
import {
  ComposerActionCluster,
  useVoiceDictation,
  VoiceComposerOverlay,
} from '../../components/VoiceInputButton';
import {
  AgentModeDropdown,
  CommandPlusPopover,
  CommandPopoverSection,
  execModeFromSession,
  execModeToSessionFlags,
  ModelPickerDropdown,
  type OrchestraPrefs,
  saveRememberedAgentExecMode,
  saveRememberedOrchestraPrefs,
} from '../../components/ComposerControls';
import { SubscriptionQuotaRing } from '../../components/SubscriptionQuotaRing';
import { type SlashCommand, useAgentStore } from '../../stores/agentStore';
import { ComposerChangesDock, type PendingTurnChange } from './ComposerChangesDock';
import { type AgentTaskStep, ComposerPlanDock } from './ComposerPlanDock';
import { QueuedMessagesPanel } from './QueuedMessagesPanel';
import {
  type DiskFileRef,
  diskFileToDraftAttachment,
  type DraftAttachment,
  extractClipboardFiles,
  filesToDraftAttachments,
} from '../chat/attachments';

const BUILTIN_COMMANDS: SlashCommand[] = [
  { cmd: '/btw', desc: 'Побочный вопрос по проекту (read-only, не меняет историю)' },
  { cmd: '/rewind', desc: 'Откатиться к любому прошлому сообщению' },
  { cmd: '/diff', desc: 'Показать git diff незакоммиченных изменений' },
  { cmd: '/commit', desc: 'Сгенерировать commit message и сделать git commit' },
  { cmd: '/init', desc: 'Создать AGENTS.md с инструкциями проекта' },
  { cmd: '/permissions', desc: 'Просмотр и сброс авто-разрешений (/permissions clear)' },
  { cmd: '/memory', desc: 'Память проекта (/memory add <факт>, /memory clear)' },
  { cmd: '/doctor', desc: 'Диагностика окружения, провайдера и MCP' },
  { cmd: '/export', desc: 'Экспортировать диалог в Markdown (/export json)' },
  { cmd: '/copy', desc: 'Скопировать последний ответ агента в буфер' },
  { cmd: '/plan', desc: 'Режим планирования: /plan <задача>' },
  { cmd: '/theme', desc: 'Изменить оформление, обои или HUD-виджеты: /theme <описание>' },
  { cmd: '/agent', desc: 'Переключить в режим Agent' },
  { cmd: '/orchestra', desc: 'Включить или выключить режим Оркестр' },
  { cmd: '/swarm', desc: 'Запустить рой субагентов на текущей модели: /swarm <задача>' },
  { cmd: '/subagents', desc: 'Показать активных и завершённых субагентов' },
  { cmd: '/yolo', desc: 'Включить автоподтверждение (YOLO)' },
  { cmd: '/extra', desc: 'Полный доступ без подтверждений (YOLO Extra)' },
  { cmd: '/compact', desc: 'Сжать историю диалога' },
  { cmd: '/undo', desc: 'Откатить последний шаг по checkpoint' },
  { cmd: '/clear', desc: 'Начать чистый диалог в этой папке' },
  { cmd: '/info', desc: 'Контекст, токены и стоимость сессии' },
  { cmd: '/usage', desc: 'Контекст, токены и стоимость сессии' },
  { cmd: '/tasks', desc: 'Проверить запущенные фоновые процессы' },
  { cmd: '/mcp', desc: 'Статус подключённых MCP-серверов' },
  { cmd: '/trust', desc: 'Доверять папке и .devx.json' },
];

const IMMEDIATE_SLASH_COMMANDS = new Set([
  '/rewind',
  '/diff',
  '/commit',
  '/init',
  '/permissions',
  '/memory',
  '/doctor',
  '/export',
  '/copy',
  '/compact',
  '/undo',
  '/clear',
  '/agent',
  '/orchestra',
  '/subagents',
  '/yolo',
  '/extra',
  '/info',
  '/usage',
  '/tasks',
  '/mcp',
  '/trust',
]);

const EMPTY_PLAN_TASKS: AgentTaskStep[] = [];

export const Composer = memo(function Composer({
  client,
  running,
  commands,
  disabled,
  onSend,
  onStop,
  onNotify,
  registerAddFiles,
  registerAddDiskFiles,
  feedRef,
  contentKey,
  showScrollBottom = false,
  onScrollToBottom,
  draftRestore,
  hudMetrics,
  planTasks = EMPTY_PLAN_TASKS,
  pendingChanges = null,
}: {
  client: DesktopCoreClient;
  running: boolean;
  commands: SlashCommand[];
  disabled?: boolean;
  onSend: (text: string, attachments: DraftAttachment[]) => void;
  onStop: () => void;
  onNotify: (msg: string) => void;
  registerAddFiles?: (fn: ((files: FileList | File[]) => Promise<void>) | null) => void;
  registerAddDiskFiles?: (fn: ((files: DiskFileRef[]) => void) | null) => void;
  feedRef?: React.RefObject<HTMLDivElement | null>;
  contentKey?: string | number;
  showScrollBottom?: boolean;
  onScrollToBottom?: () => void;
  draftRestore?: { key: number; text: string } | null;
  hudMetrics?: WorkspaceHudMetrics;
  planTasks?: AgentTaskStep[];
  pendingChanges?: {
    entries: PendingTurnChange[];
    reverting: boolean;
    onAcceptAll: () => void;
    onRejectAll: () => void;
    onOpenFileDiff: (entry: PendingTurnChange) => void;
  } | null;
}) {
  const lang = useAppLang();
  const sessionState = useAgentStore((s) => s.sessionState);
  const providers = useAgentStore((s) => s.providers);
  const models = useAgentStore((s) => s.models);
  const setModels = useAgentStore((s) => s.setModels);
  const subagents = useAgentStore((s) => s.subagents);

  const [text, setText] = useState('');
  const voice = useVoiceDictation({
    value: text,
    onChange: setText,
    onNotify,
  });
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [fileSuggestions, setFileSuggestions] = useState<string[]>([]);
  const [fileSelectedIdx, setFileSelectedIdx] = useState(0);
  const [draftFiles, setDraftFiles] = useState<DraftAttachment[]>([]);
  const [plusOpen, setPlusOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [sendPulse, setSendPulse] = useState(false);
  const [glideIn] = useState(() => consumeComposerGlide());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const scrollBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (draftRestore && draftRestore.text) {
      setText(draftRestore.text);
      window.setTimeout(() => textareaRef.current?.focus(), 20);
    }
  }, [draftRestore]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 28), 200)}px`;
  }, [text]);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const added = await filesToDraftAttachments(files);
    if (added.length > 0) setDraftFiles((prev) => [...prev, ...added]);
  }, []);

  const addDiskFiles = useCallback((files: DiskFileRef[]) => {
    const added = files.map(diskFileToDraftAttachment);
    if (added.length > 0) setDraftFiles((prev) => [...prev, ...added]);
  }, []);

  useEffect(() => {
    registerAddFiles?.(addFiles);
    return () => registerAddFiles?.(null);
  }, [addFiles, registerAddFiles]);

  useEffect(() => {
    registerAddDiskFiles?.(addDiskFiles);
    return () => registerAddDiskFiles?.(null);
  }, [addDiskFiles, registerAddDiskFiles]);

  useWindowPasteFiles(true, addFiles, addDiskFiles);

  const allCommands = useMemo(() => {
    const map = new Map<string, SlashCommand>();
    for (const c of BUILTIN_COMMANDS) map.set(c.cmd, c);
    for (const c of commands) map.set(c.cmd, c);
    return [...map.values()];
  }, [commands]);

  const slashQuery =
    text.startsWith('/') && !text.includes(' ') && !text.includes('\n')
      ? text.toLowerCase()
      : null;
  const suggestions = useMemo(() => {
    if (slashQuery === null) return [];
    return allCommands.filter((c) => c.cmd.toLowerCase().startsWith(slashQuery)).slice(0, 8);
  }, [slashQuery, allCommands]);

  const atMatch = useMemo(() => {
    if (slashQuery !== null) return null;
    const m = /(?:^|\s)@([^\s@]*)$/.exec(text);
    return m ? m[1] : null;
  }, [text, slashQuery]);

  useEffect(() => {
    if (atMatch === null || !sessionState?.id) {
      setFileSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void client
        .call<string[]>('session.files', { s: sessionState.id, query: atMatch })
        .then((list) => {
          if (!cancelled && Array.isArray(list)) {
            setFileSuggestions(list.slice(0, 10));
            setFileSelectedIdx(0);
          }
        })
        .catch(() => {
          if (!cancelled) setFileSuggestions([]);
        });
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [atMatch, client, sessionState?.id]);

  const pickFile = (filePath: string) => {
    const formatted = /\s/.test(filePath) ? `@"${filePath}" ` : `@${filePath} `;
    setText((prev) => prev.replace(/@([^\s@]*)$/, formatted));
    setFileSuggestions([]);
    setFileSelectedIdx(0);
    textareaRef.current?.focus();
  };

  const submit = () => {
    const trimmed = text.trim();
    if ((!trimmed && draftFiles.length === 0) || disabled) return;
    const isDirectCommand = draftFiles.length === 0 && IMMEDIATE_SLASH_COMMANDS.has(trimmed);
    if (!isDirectCommand && textareaRef.current) {
      const rect = textareaRef.current.getBoundingClientRect();
      markSendFlight({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      });
    }
    setSendPulse(true);
    window.setTimeout(() => setSendPulse(false), 380);
    const filesToSend = draftFiles;
    setText('');
    setDraftFiles([]);
    setSelectedIdx(0);
    onSend(trimmed, filesToSend);
  };

  const pickCommand = (cmd: string) => {
    setText(`${cmd} `);
    setSelectedIdx(0);
    textareaRef.current?.focus();
  };

  const runDirectCommand = (cmd: string) => {
    setText('');
    setSelectedIdx(0);
    onSend(cmd, []);
  };

  const plusSections: CommandPopoverSection[] = useMemo(() => {
    if (!sessionState) return [];
    const customCommands = commands.filter(
      (c) => !BUILTIN_COMMANDS.some((b) => b.cmd === c.cmd),
    );
    const sections: CommandPopoverSection[] = [
      {
        title: tr(lang, 'Добавить'),
        items: [
          {
            id: 'file',
            label: tr(lang, 'Файл'),
            desc: tr(lang, 'Прикрепить файл или изображение'),
            icon: <IconPaperclip size={15} />,
            onSelect: () => fileInputRef.current?.click(),
          },
        ],
      },
      {
        title: tr(lang, 'Команды'),
        items: [
          {
            id: 'compact',
            label: tr(lang, 'Сжать контекст'),
            desc: tr(lang, 'Сжать историю диалога (/compact)'),
            icon: <IconArrowsMinimize size={15} />,
            disabled: running,
            onSelect: () => runDirectCommand('/compact'),
          },
          {
            id: 'undo',
            label: tr(lang, 'Откатить шаг'),
            desc: tr(lang, 'Откатить последнее изменение по checkpoint (/undo)'),
            icon: <IconArrowBackUp size={15} />,
            disabled: running,
            onSelect: () => runDirectCommand('/undo'),
          },
          {
            id: 'clear',
            label: tr(lang, 'Очистить диалог'),
            desc: tr(lang, 'Начать чистый диалог в этой папке (/clear)'),
            icon: <IconEraser size={15} />,
            disabled: running,
            onSelect: () => runDirectCommand('/clear'),
          },
          {
            id: 'model',
            label: tr(lang, 'Модель'),
            desc: tr(lang, 'Сменить модель и глубину рассуждений'),
            icon: <IconCpu size={15} />,
            onSelect: () => setModelPickerOpen(true),
          },
          {
            id: 'info',
            label: tr(lang, 'Информация'),
            desc: tr(lang, 'Контекст, токены и стоимость сессии (/info)'),
            icon: <IconInfoCircle size={15} />,
            onSelect: () => runDirectCommand('/info'),
          },
          {
            id: 'tasks',
            label: tr(lang, 'Фоновые задачи'),
            desc: tr(lang, 'Проверить запущенные фоновые процессы (/tasks)'),
            icon: <IconActivity size={15} />,
            onSelect: () => runDirectCommand('/tasks'),
          },
          {
            id: 'mcp',
            label: tr(lang, 'MCP-серверы'),
            desc: tr(lang, 'Статус подключённых MCP-серверов (/mcp)'),
            icon: <IconPlugConnected size={15} />,
            onSelect: () => runDirectCommand('/mcp'),
          },
          ...(!sessionState.trusted && !sessionState.terminal
            ? [
                {
                  id: 'trust',
                  label: tr(lang, 'Доверять папке'),
                  desc: tr(lang, 'Разрешить .devx.json и хуки в этой папке (/trust)'),
                  icon: <IconShieldLock size={15} />,
                  onSelect: () => runDirectCommand('/trust'),
                },
              ]
            : []),
        ],
      },
    ];

    if (customCommands.length > 0) {
      sections.push({
        title: tr(lang, 'Пользовательские'),
        items: customCommands.slice(0, 8).map((c) => ({
          id: `custom-${c.cmd}`,
          label: c.cmd,
          desc: c.desc || tr(lang, 'Пользовательская команда'),
          icon: <IconTerminal2 size={15} />,
          onSelect: () => pickCommand(c.cmd),
        })),
      });
    }

    return sections;
  }, [sessionState, commands, running, lang]);

  const orchPrefs: OrchestraPrefs = useMemo(
    () => ({
      enabled: Boolean(sessionState?.orchestra?.enabled),
      workerProvider: sessionState?.orchestra?.workerProvider ?? null,
      workerModel: sessionState?.orchestra?.workerModel ?? null,
      workerEffort: sessionState?.orchestra?.workerEffort ?? null,
      maxConcurrent: sessionState?.orchestra?.maxConcurrent ?? 6,
      isolation: sessionState?.orchestra?.isolation === 'worktree' ? 'worktree' : 'shared',
      autoApproveWorkers: Boolean(sessionState?.orchestra?.autoApproveWorkers),
    }),
    [
      sessionState?.orchestra?.enabled,
      sessionState?.orchestra?.workerProvider,
      sessionState?.orchestra?.workerModel,
      sessionState?.orchestra?.workerEffort,
      sessionState?.orchestra?.maxConcurrent,
      sessionState?.orchestra?.isolation,
      sessionState?.orchestra?.autoApproveWorkers,
    ],
  );

  const orchSeqRef = useRef(0);

  const updateOrchestra = useCallback(
    (patch: Partial<OrchestraPrefs>) => {
      const curState = useAgentStore.getState().sessionState;
      if (!curState) return;
      const reqSeq = ++orchSeqRef.current;
      const prevOrch = curState.orchestra;
      const basePrefs: OrchestraPrefs = {
        enabled: Boolean(prevOrch?.enabled),
        workerProvider: prevOrch?.workerProvider ?? null,
        workerModel: prevOrch?.workerModel ?? null,
        workerEffort: prevOrch?.workerEffort ?? null,
        maxConcurrent: prevOrch?.maxConcurrent ?? 6,
        isolation: prevOrch?.isolation === 'worktree' ? 'worktree' : 'shared',
        autoApproveWorkers: Boolean(prevOrch?.autoApproveWorkers),
      };
      const next: OrchestraPrefs = { ...basePrefs, ...patch };
      saveRememberedOrchestraPrefs(next);
      useAgentStore.getState().setSessionOrchestra(patch);
      void client
        .call<{ orchestra?: Partial<OrchestraPrefs> }>('session.orchestra', {
          s: curState.id,
          ...patch,
        })
        .then((res) => {
          if (reqSeq !== orchSeqRef.current) return;
          if (res?.orchestra) {
            useAgentStore.getState().setSessionOrchestra(res.orchestra);
          }
        })
        .catch((err: any) => {
          if (reqSeq !== orchSeqRef.current) return;
          if (prevOrch) useAgentStore.getState().setSessionOrchestra(prevOrch);
          onNotify(err?.message ?? tr(lang, 'Не удалось обновить настройки оркестра'));
        });
    },
    [client, lang, onNotify],
  );

  if (!sessionState) return null;

  const execMode = execModeFromSession(sessionState);
  const activeSubagentCount = subagents.filter((s) => s.status === 'running' || s.status === 'queued').length;

  return (
    <div className={`devx-composer-dock${glideIn ? ' devx-composer-glide-in' : ''}`}>
      {hudMetrics && <WorkspaceHudLayer slot="above-composer" metrics={hudMetrics} />}
      <div className="devx-composer-shell">
        <CommandPlusPopover
          open={plusOpen}
          onClose={() => setPlusOpen(false)}
          sections={plusSections}
        />

        {!plusOpen && suggestions.length > 0 && (
          <div className="devx-slash-popup" role="listbox">
            {suggestions.map((c, idx) => (
              <button
                key={c.cmd}
                type="button"
                className={`devx-slash-item ${idx === selectedIdx ? 'active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (IMMEDIATE_SLASH_COMMANDS.has(c.cmd)) runDirectCommand(c.cmd);
                  else pickCommand(c.cmd);
                }}
              >
                <span className="devx-slash-cmd">{c.cmd}</span>
                <span className="devx-slash-desc">{tr(lang, c.desc)}</span>
              </button>
            ))}
          </div>
        )}

        {!plusOpen && suggestions.length === 0 && fileSuggestions.length > 0 && (
          <div className="devx-slash-popup" role="listbox">
            {fileSuggestions.map((filePath, idx) => (
              <button
                key={filePath}
                type="button"
                className={`devx-slash-item ${idx === fileSelectedIdx ? 'active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickFile(filePath);
                }}
              >
                <span className="devx-slash-cmd">@{filePath}</span>
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          ref={scrollBtnRef}
          className={`devx-scroll-bottom-btn${showScrollBottom ? ' visible' : ''}`}
          onClick={onScrollToBottom}
          tabIndex={showScrollBottom ? 0 : -1}
          aria-hidden={!showScrollBottom}
          title={tr(lang, 'Вниз')}
        >
          {feedRef && (
            <FrostedGlassCanvas
              feedRef={feedRef}
              pillRef={scrollBtnRef}
              contentKey={contentKey}
              active={showScrollBottom}
            />
          )}
          <IconArrowDown size={18} stroke={2.1} className="devx-scroll-bottom-icon" />
        </button>

        <QueuedMessagesPanel
          client={client}
          onEditRestore={(restoredText, restoredImages) => {
            setText((prev) => (prev.trim() ? `${prev.trim()}\n${restoredText}` : restoredText));
            if (restoredImages.length > 0) {
              setDraftFiles((prev) => [...prev, ...restoredImages]);
            }
            window.requestAnimationFrame(() => textareaRef.current?.focus());
          }}
        />

        <div
          ref={pillRef}
          className={`devx-pill-composer compact ${running ? 'generating' : ''}${sendPulse ? ' send-pulse' : ''}${voice.listening || voice.finishing || voice.settling ? ' voice-stage-open' : ''}`}
        >
          {feedRef && (
            <FrostedGlassCanvas feedRef={feedRef} pillRef={pillRef} contentKey={contentKey} />
          )}
          <ComposerDecorLayer />
          <StandaloneWidgetsLayer anchor="composer" viewContext="agent" />
          <ComposerResizeHandles />
          {pendingChanges && (
            <ComposerChangesDock
              entries={pendingChanges.entries}
              visible={!running && pendingChanges.entries.length > 0}
              reverting={pendingChanges.reverting}
              sessionKey={sessionState.id}
              onAcceptAll={pendingChanges.onAcceptAll}
              onRejectAll={pendingChanges.onRejectAll}
              onOpenFileDiff={pendingChanges.onOpenFileDiff}
            />
          )}
          <ComposerPlanDock
            tasks={planTasks}
            running={running}
            sessionKey={sessionState.id}
          />
          <ComposerAttachmentBar
            items={draftFiles}
            onRemove={(id) => setDraftFiles((prev) => prev.filter((x) => x.id !== id))}
          />
          <VoiceComposerOverlay voice={voice} />

          <div className="devx-composer-input-wrap">
            <span className={`devx-composer-placeholder${text ? ' hidden' : ''}`}>
              {tr(lang, 'Напишите задачу агенту, / команды…')}
            </span>
            <textarea
              ref={textareaRef}
              className="devx-home-textarea"
              rows={1}
              disabled={disabled}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setSelectedIdx(0);
              }}
              onPaste={(e) => {
                const files = extractClipboardFiles(e.clipboardData);
                if (files.length > 0) {
                  e.preventDefault();
                  void addFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (plusOpen) return;
                if (suggestions.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSelectedIdx((i) => (i + 1) % suggestions.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSelectedIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
                    return;
                  }
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    const hit = suggestions[selectedIdx];
                    if (hit) pickCommand(hit.cmd);
                    return;
                  }
                }
                if (suggestions.length === 0 && fileSuggestions.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setFileSelectedIdx((i) => (i + 1) % fileSuggestions.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setFileSelectedIdx((i) => (i - 1 + fileSuggestions.length) % fileSuggestions.length);
                    return;
                  }
                  if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                    e.preventDefault();
                    const hit = fileSuggestions[fileSelectedIdx];
                    if (hit) pickFile(hit);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setFileSuggestions([]);
                    return;
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (suggestions.length > 0 && text.trim() === slashQuery && suggestions[selectedIdx]) {
                    const chosen = suggestions[selectedIdx].cmd;
                    if (IMMEDIATE_SLASH_COMMANDS.has(chosen)) {
                      runDirectCommand(chosen);
                    } else {
                      pickCommand(chosen);
                    }
                    return;
                  }
                  submit();
                }
              }}
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) void addFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div className="devx-pill-footer">
            <div className="devx-pill-tools">
              <button
                type="button"
                data-plus-trigger="true"
                className={`devx-circle-icon ${plusOpen ? 'active' : ''}`}
                onClick={() => setPlusOpen((v) => !v)}
                title={tr(lang, 'Команды и вложения (+)')}
                aria-expanded={plusOpen}
              >
                <IconPlus size={18} stroke={1.8} />
              </button>

              <AgentModeDropdown
                value={execMode}
                disabled={disabled}
                onChange={(nextMode) => {
                  saveRememberedAgentExecMode(nextMode);
                  const flags = execModeToSessionFlags(nextMode);
                  void client
                    .call('session.mode', {
                      s: sessionState.id,
                      plan: sessionState.plan,
                      yolo: flags.yolo,
                      extra: flags.extra,
                    })
                    .catch((err: any) => onNotify(err?.message ?? tr(lang, 'Не удалось сменить режим')));
                }}
              />
            </div>

            <div className="devx-pill-actions">
              <ModelPickerDropdown
                client={client}
                currentModel={sessionState.model}
                currentProvider={sessionState.provider}
                providers={providers}
                models={models}
                onModelsLoaded={setModels}
                open={modelPickerOpen}
                onOpenChange={setModelPickerOpen}
                orchestra={{
                  prefs: orchPrefs,
                  workerEffortCaps: sessionState?.orchestra?.workerEffortCaps ?? null,
                  activeCount: activeSubagentCount,
                  disabled: disabled || sessionState.plan,
                  onChange: updateOrchestra,
                }}
                onSelectModel={async (model, provider) => {
                  try {
                    await client.call('session.model', {
                      s: sessionState.id,
                      provider: provider || sessionState.provider,
                      model,
                    });
                  } catch (err: any) {
                    onNotify(err?.message ?? tr(lang, 'Не удалось сменить модель'));
                  }
                }}
                effort={sessionState.effort}
                onSelectEffort={async (level) => {
                  try {
                    if (level) localStorage.setItem('devx.chatEffort', level);
                    else localStorage.removeItem('devx.chatEffort');
                  } catch {}
                  try {
                    await client.call('session.effort', { s: sessionState.id, level });
                  } catch (err: any) {
                    onNotify(err?.message ?? tr(lang, 'Не удалось изменить глубину рассуждения'));
                  }
                }}
              />

              <SubscriptionQuotaRing
                client={client}
                providerId={sessionState.provider}
                modelId={sessionState.model}
                providerName={providers.find((p) => p.id === sessionState.provider)?.name}
              />

              <ComposerActionCluster
                voice={voice}
                hasContent={Boolean(text.trim() || draftFiles.length > 0)}
                running={running}
                disabled={disabled}
                sendPulse={sendPulse}
                onSend={submit}
                onStop={onStop}
                stopTitle={tr(lang, 'Остановить')}
              />
            </div>
          </div>
        </div>
      </div>
      {hudMetrics && <WorkspaceHudLayer slot="composer-footer" metrics={hudMetrics} />}
    </div>
  );
});
