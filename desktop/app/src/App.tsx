import { CSSProperties, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime, openExternalUrl } from './api/saveFile';
import { AnimatedChatTitle } from './components/AnimatedChatTitle';
import { AnimatedSidebarChatList } from './components/AnimatedSidebarChatList';
import { ComposerDecorLayer } from './components/ComposerDecorLayer';
import {
  ComposerResizeHandles,
  LayoutEditBar,
  StandaloneWidgetsLayer,
} from './components/StandaloneWidgetsLayer';
import { ConfirmDeleteModal, ConfirmDeleteTarget } from './components/ConfirmDeleteModal';
import {
  IconArchive,
  IconArrowLeft,
  IconArrowUp,
  IconBolt,
  IconBook2,
  IconCheck,
  IconChevronRight,
  IconCpu,
  IconEdit,
  IconFile,
  IconFolder,
  IconFolderPlus,
  IconFolders,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconList,
  IconListCheck,
  IconMessageCircle,
  IconMessageOff,
  IconMessagePlus,
  IconMessageSearch,
  IconPalette,
  IconPaperclip,
  IconPin,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerStop,
  IconPlug,
  IconPlus,
  IconSettings2,
  IconTerminal2,
  IconVocabulary,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient, ServeStatus, SessionListItem } from './api/coreClient';
import {
  type ComputerUseLiveState,
  dismissComputerUseOverlay,
  endComputerUseOverlay,
  getComputerBridgeInfo,
  pauseComputerUse,
  resumeComputerUse,
  setComputerUseOverlayPinned,
  stopComputerUse,
} from './api/computerUse';
import { checkAppUpdate } from './api/appUpdate';
import { parseDeepLink } from './utils/deepLink';
import { initNotificationAudioUnlock, pushInAppNotification, setActiveNotifyContext } from './utils/notify';
import { InAppNotificationHost } from './components/InAppNotificationHost';
import { useWorkspaceThemeStore } from './stores/workspaceThemeStore';
import { useStandaloneWidgetStore, type WidgetViewContext } from './stores/standaloneWidgetStore';
import { preloadArtifactImage } from './components/blocks/RichAnswerBlocks';
import { ComposerAttachmentBar, DropZoneOverlay } from './components/ComposerAttachmentBar';
import {
  ComposerActionCluster,
  useVoiceDictation,
  VoiceComposerOverlay,
} from './components/VoiceInputButton';
import {
  AGENT_EXEC_MODE_EVENT,
  AgentExecMode,
  AgentModeDropdown,
  CommandPlusPopover,
  CommandPopoverSection,
  execModeFromSession,
  execModeToSessionFlags,
  extractAtMentionQuery,
  filterMentionItems,
  type MentionKind,
  ModelPickerDropdown,
  type OrchestraPrefs,
  readRememberedAgentExecMode,
  readRememberedOrchestraPrefs,
  saveRememberedAgentExecMode,
  saveRememberedOrchestraPrefs,
  SpaceMentionCandidate,
  SpaceMentionPopover,
  WorkspaceFolderDropdown,
} from './components/ComposerControls';
import { useFileDrop, useWindowPasteFiles } from './hooks/useFileDropAndPaste';
import { AgentWorkspace } from './features/agent/AgentWorkspace';
import { PlanStepDots } from './features/agent/ComposerPlanDock';
import { McpHubView } from './features/mcp/McpHubView';
import { FolderPickerModal } from './features/agent/FolderPickerModal';
import { uploadFilesToCore } from './features/agent/uploadAgentFiles';
import {
  type DiskFileRef,
  diskFileToDraftAttachment,
  DraftAttachment,
  extractClipboardFiles,
  filesToDraftAttachments,
} from './features/chat/attachments';
import { ChatWorkspace } from './features/chat/ChatWorkspace';
import { ChatContextPopover } from './features/chat/ChatContextPopover';
import { markComposerGlide, markSendFlight } from './features/chat/composerFlight';
import { ProjectModal } from './features/chat/ProjectModal';
import { NotebooksView } from './features/notebooks/NotebooksView';
import { LibraryView } from './features/library/LibraryView';
import { ProjectsView } from './features/projects/ProjectsView';
import { SearchScreen } from './features/search/SearchScreen';
import { AndroidModal, DevxField, PillButton } from './features/settings/SettingsPrimitives';
import { SettingsSectionId, SettingsView } from './features/settings/SettingsView';
import { getSavedLang, LangId, normalizeLang, saveLang, stringsFor, tr, trStatic, useAppLang} from './i18n';
import { useAgentStore } from './stores/agentStore';
import {
  ChatFullPayload,
  ChatListItem,
  ChatRecord,
  MessageRecord,
  ProjectRecord,
  useChatStore,
} from './stores/chatStore';
import {
  NotebookFullData,
  NotebookListItem,
  useNotebookStore,
} from './stores/notebookStore';
import { applyWorkspaceTheme, getSavedTheme, PALETTES, ThemeId } from './styles/themes';
import { WorkspaceBackdrop } from './components/WorkspaceBackdrop';
import { WorkspaceHudLayer } from './components/WorkspaceHudLayer';
import {
  ChatAuroraGlow,
  RotatingGreeting,
  SplashOverlay,
  WelcomeCeremonyOverlay,
} from './components/Ceremony';
import {
  IDLE_COSMOS_TIMEOUT_MS,
  IdleCosmosCanvas,
  useIdleDetector,
} from './components/IdleCosmosCanvas';

import { AgentProjectsSidebar } from './features/agent/projects/AgentProjectsSidebar';
import { AgentProjectPage } from './features/agent/projects/AgentProjectPage';
import { groupSessionsByProject, isTempProjectPath, NO_PROJECT_KEY, normalizeProjectPath, projectPathKey } from './features/agent/projects/groupSessions';
import { useAgentProjectsStore } from './stores/agentProjectsStore';

type WorkspaceMode = 'chat' | 'agent';
type ActiveScreen = 'workspace' | 'projects' | 'notebooks' | 'library' | 'agentProject' | 'mcp';

interface HomeComposerProps {
  lang: LangId;
  mode: 'agent' | 'chat';
  client: DesktopCoreClient | null;
  connected: boolean;
  sendingHome: boolean;
  agentExecMode: AgentExecMode;
  agentPlanMode: boolean;
  orchestraPrefs: OrchestraPrefs;
  homeCwd: string | null;
  recentDirs: string[];
  folderAliases?: Record<string, string>;
  defaultProvider: string;
  defaultModel: string;
  defaultEffort: string | null;
  onSetAgentExecMode: (mode: AgentExecMode) => void;
  onUpdateOrchestraPrefs: (patch: Partial<OrchestraPrefs>) => void;
  onToggleAgentPlanMode: () => void;
  onSelectHomeCwd: (cwd: string) => void;
  onOpenFolderPicker: () => void;
  onSelectDefaultModel: (model: string, provider?: string) => void | Promise<void>;
  onSelectDefaultEffort: (level: string | null) => void | Promise<void>;
  onSubmit: (prompt: string, attachments: DraftAttachment[]) => Promise<void>;
  registerAddFiles: (fn: ((files: FileList | File[]) => Promise<void>) | null) => void;
  registerAddDiskFiles: (fn: ((files: DiskFileRef[]) => void) | null) => void;
}

const HomeComposer = memo(function HomeComposer({
  lang,
  mode,
  client,
  connected,
  sendingHome,
  agentExecMode,
  agentPlanMode,
  orchestraPrefs,
  homeCwd,
  recentDirs,
  folderAliases,
  defaultProvider,
  defaultModel,
  defaultEffort,
  onSetAgentExecMode,
  onUpdateOrchestraPrefs,
  onToggleAgentPlanMode,
  onSelectHomeCwd,
  onOpenFolderPicker,
  onSelectDefaultModel,
  onSelectDefaultEffort,
  onSubmit,
  registerAddFiles,
  registerAddDiskFiles,
}: HomeComposerProps) {
  const providers = useAgentStore((s) => s.providers);
  const visibleProviders = useMemo(
    () =>
      mode === 'agent'
        ? providers
        : providers.filter((p) => !p.subscription && !p.id.startsWith('acp:')),
    [mode, providers],
  );
  const models = useAgentStore((s) => s.models);
  const modelsByProvider = useAgentStore((s) => s.modelsByProvider);
  const setModels = useAgentStore((s) => s.setModels);
  const [fallbackCaps, setFallbackCaps] = useState<{ supported: boolean; levels: string[]; alwaysOn: boolean } | null>(null);

  const cachedModelEffort = useMemo(() => {
    const provModels = defaultProvider ? modelsByProvider[defaultProvider] : undefined;
    const hit = provModels?.find((m) => m.id === defaultModel) ?? models.find((m) => m.id === defaultModel);
    return hit?.effort ?? null;
  }, [defaultModel, defaultProvider, models, modelsByProvider]);

  useEffect(() => {
    if (cachedModelEffort || !client || !connected || !defaultModel) {
      setFallbackCaps(null);
      return;
    }
    let cancelled = false;
    void client
      .call<{ supported: boolean; levels: string[]; alwaysOn: boolean }>('reasoning.caps', {
        model: defaultModel,
        ...(defaultProvider ? { provider: defaultProvider } : {}),
      })
      .then((res) => {
        if (!cancelled && res) setFallbackCaps(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cachedModelEffort, client, connected, defaultModel, defaultProvider]);

  const effectiveCaps = cachedModelEffort ?? fallbackCaps;
  const homeEffortState = useMemo(() => {
    if (!effectiveCaps) return null;
    return {
      supported: effectiveCaps.supported,
      levels: effectiveCaps.levels,
      level: defaultEffort && effectiveCaps.levels.includes(defaultEffort) ? defaultEffort : null,
      alwaysOn: effectiveCaps.alwaysOn,
    };
  }, [defaultEffort, effectiveCaps]);

  const projects = useChatStore((s) => s.projects);
  const notebooks = useNotebookStore((s) => s.notebooks);

  const [homePrompt, setHomePrompt] = useState('');
  const voice = useVoiceDictation({
    value: homePrompt,
    onChange: setHomePrompt,
  });
  const [homeCaretPos, setHomeCaretPos] = useState(0);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionKind, setMentionKind] = useState<MentionKind | null>(null);
  const [homeAttachments, setHomeAttachments] = useState<DraftAttachment[]>([]);
  const [plusOpen, setPlusOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [sendPulse, setSendPulse] = useState(false);
  const homeFileInputRef = useRef<HTMLInputElement | null>(null);
  const homeTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = homeTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 28), 200)}px`;
  }, [homePrompt]);

  const addHomeFiles = useCallback(async (files: FileList | File[]) => {
    const added = await filesToDraftAttachments(files);
    if (added.length > 0) setHomeAttachments((prev) => [...prev, ...added]);
  }, []);

  const addHomeDiskFiles = useCallback((files: DiskFileRef[]) => {
    const added = files.map(diskFileToDraftAttachment);
    if (added.length > 0) setHomeAttachments((prev) => [...prev, ...added]);
  }, []);

  useEffect(() => {
    registerAddFiles(addHomeFiles);
    return () => registerAddFiles(null);
  }, [addHomeFiles, registerAddFiles]);

  useEffect(() => {
    registerAddDiskFiles(addHomeDiskFiles);
    return () => registerAddDiskFiles(null);
  }, [addHomeDiskFiles, registerAddDiskFiles]);

  useWindowPasteFiles(true, addHomeFiles, addHomeDiskFiles);

  const handleSubmit = () => {
    const text = homePrompt.trim();
    const atts = homeAttachments;
    if ((!text && atts.length === 0) || sendingHome || !connected) return;
    markComposerGlide();
    if (homeTextareaRef.current) {
      const rect = homeTextareaRef.current.getBoundingClientRect();
      markSendFlight({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        fromHome: true,
      });
    }
    setSendPulse(true);
    window.setTimeout(() => setSendPulse(false), 380);
    setHomePrompt('');
    setHomeAttachments([]);
    void onSubmit(text, atts);
  };

  const activeMention = useMemo(
    () => (mode === 'chat' ? extractAtMentionQuery(homePrompt, homeCaretPos) : null),
    [mode, homePrompt, homeCaretPos],
  );

  const mentionCandidates = useMemo<SpaceMentionCandidate[]>(() => {
    if (!activeMention) return [];
    return [
      ...notebooks
        .filter((nb) => !nb.archived)
        .map((nb) => ({
          id: nb.id,
          name: nb.name,
          kind: nb.kind,
          color: nb.look?.color,
          icon: nb.look?.icon,
          subtitle: nb.goal || nb.description,
        })),
      ...projects
        .filter((p) => !p.archived)
        .map((p) => ({
          id: p.id,
          name: p.name,
          kind: 'project' as const,
          color: p.look?.color,
          icon: p.look?.icon,
          subtitle: p.description,
        })),
    ];
  }, [activeMention, notebooks, projects]);

  const mentionActionList = useMemo<
    Array<{ type: 'kind'; kind: MentionKind } | { type: 'item'; item: SpaceMentionCandidate }>
  >(() => {
    if (!activeMention) return [];
    if (mentionKind) {
      const scoped = mentionCandidates.filter((it) =>
        mentionKind === 'project' ? it.kind === 'project' : it.kind !== 'project',
      );
      return filterMentionItems(scoped, activeMention.query).map((item) => ({ type: 'item', item }));
    }
    const q = activeMention.query.trim();
    if (q) {
      return filterMentionItems(mentionCandidates, q)
        .slice(0, 12)
        .map((item) => ({ type: 'item', item }));
    }
    const out: Array<{ type: 'kind'; kind: MentionKind }> = [];
    if (mentionCandidates.some((it) => it.kind !== 'project')) out.push({ type: 'kind', kind: 'notebook' });
    if (mentionCandidates.some((it) => it.kind === 'project')) out.push({ type: 'kind', kind: 'project' });
    return out;
  }, [activeMention, mentionCandidates, mentionKind]);

  const pickMention = useCallback(
    (item: SpaceMentionCandidate) => {
      if (!activeMention) return;
      const inserted = `@${item.name} `;
      const nextText =
        homePrompt.slice(0, activeMention.start) + inserted + homePrompt.slice(activeMention.end);
      const nextCaret = activeMention.start + inserted.length;
      setHomePrompt(nextText);
      setHomeCaretPos(nextCaret);
      setMentionIdx(0);
      window.requestAnimationFrame(() => {
        const el = homeTextareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(nextCaret, nextCaret);
        }
      });
    },
    [activeMention, homePrompt],
  );

  const plusSections: CommandPopoverSection[] = useMemo(() => {
    if (mode === 'agent') {
      return [
        {
          title: tr(lang, 'Добавить'),
          items: [
            {
              id: 'file',
              label: tr(lang, 'Файл'),
              desc: tr(lang, 'Прикрепить файл или изображение'),
              icon: <IconPaperclip size={15} />,
              onSelect: () => homeFileInputRef.current?.click(),
            },
            {
              id: 'plan',
              label: tr(lang, 'План'),
              desc: agentPlanMode
                ? tr(lang, 'Отключить режим планирования')
                : tr(lang, 'Начать задачу с планирования'),
              icon: <IconListCheck size={15} />,
              active: agentPlanMode,
              onSelect: onToggleAgentPlanMode,
            },
          ],
        },
        {
          title: tr(lang, 'Настройки запуска'),
          items: [
            {
              id: 'folder',
              label: tr(lang, 'Папка проекта'),
              desc: homeCwd || tr(lang, 'Выбрать рабочую папку'),
              icon: <IconFolder size={15} />,
              onSelect: onOpenFolderPicker,
            },
            {
              id: 'model',
              label: tr(lang, 'Модель'),
              desc: tr(lang, 'Выбрать модель для запуска'),
              icon: <IconCpu size={15} />,
              onSelect: () => setModelPickerOpen(true),
            },
          ],
        },
      ];
    }

    return [
      {
        title: tr(lang, 'Добавить'),
        items: [
          {
            id: 'file',
            label: tr(lang, 'Файл'),
            desc: tr(lang, 'Прикрепить файл или изображение'),
            icon: <IconPaperclip size={15} />,
            onSelect: () => homeFileInputRef.current?.click(),
          },
          ...(notebooks.length + projects.length > 0
            ? [
                {
                  id: 'mention',
                  label: tr(lang, 'Упомянуть (@)'),
                  desc: tr(lang, 'Подключить блокнот или проект через @'),
                  icon: <IconBook2 size={15} />,
                  onSelect: () => {
                    const el = homeTextareaRef.current;
                    const pos = el?.selectionStart ?? homePrompt.length;
                    const prefix = pos > 0 && !/\s$/.test(homePrompt.slice(0, pos)) ? ' @' : '@';
                    const nextText = homePrompt.slice(0, pos) + prefix + homePrompt.slice(pos);
                    const nextPos = pos + prefix.length;
                    setHomePrompt(nextText);
                    setHomeCaretPos(nextPos);
                    setMentionIdx(0);
                    window.requestAnimationFrame(() => {
                      if (el) {
                        el.focus();
                        el.setSelectionRange(nextPos, nextPos);
                      }
                    });
                  },
                },
              ]
            : []),
        ],
      },
      {
        title: tr(lang, 'Настройки'),
        items: [
          {
            id: 'model',
            label: tr(lang, 'Модель'),
            desc: tr(lang, 'Выбрать модель по умолчанию'),
            icon: <IconCpu size={15} />,
            onSelect: () => setModelPickerOpen(true),
          },
        ],
      },
    ];
  }, [
    lang,
    mode,
    agentPlanMode,
    homeCwd,
    onToggleAgentPlanMode,
    onOpenFolderPicker,
  ]);

  return (
    <div className={`devx-composer-shell home${mode === 'agent' ? ' has-topbar' : ''}`}>
      <div className={`devx-composer-topbar-slot${mode === 'agent' ? ' active' : ''}`} aria-hidden={mode !== 'agent'}>
        <div className="devx-composer-topbar">
          <WorkspaceFolderDropdown
            currentCwd={homeCwd}
            recentDirs={recentDirs}
            aliases={folderAliases}
            disabled={!connected}
            onSelectCwd={onSelectHomeCwd}
            onOpenFolderPicker={onOpenFolderPicker}
          />
          {agentPlanMode && (
            <button
              type="button"
              className="devx-plan-pill"
              onClick={onToggleAgentPlanMode}
              title={tr(lang, 'Отключить режим планирования')}
            >
              <span>Plan</span>
              <IconX size={12} />
            </button>
          )}
        </div>
      </div>

      <CommandPlusPopover
        open={plusOpen}
        onClose={() => setPlusOpen(false)}
        sections={plusSections}
      />

      <SpaceMentionPopover
        open={!plusOpen && Boolean(activeMention)}
        query={activeMention?.query ?? ''}
        items={mentionCandidates}
        selectedIdx={mentionIdx >= mentionActionList.length ? 0 : mentionIdx}
        kind={mentionKind}
        onKindChange={(k) => {
          setMentionKind(k);
          setMentionIdx(0);
        }}
        onPick={pickMention}
      />

      <div className={`devx-pill-composer ${sendingHome ? 'generating' : ''}${sendPulse ? ' send-pulse' : ''}${voice.listening || voice.finishing || voice.settling ? ' voice-stage-open' : ''}`}>
        <ComposerDecorLayer />
        <StandaloneWidgetsLayer anchor="home-composer" viewContext={mode === 'agent' ? 'agent' : 'home'} />
        <ComposerResizeHandles isHome />
        <ComposerAttachmentBar
          items={homeAttachments}
          onRemove={(id) => setHomeAttachments((prev) => prev.filter((x) => x.id !== id))}
        />
        <VoiceComposerOverlay voice={voice} />

        <div className="devx-composer-input-wrap">
          <span className={`devx-composer-placeholder${homePrompt ? ' hidden' : ''}`}>
            {mode === 'chat'
              ? tr(lang, 'Спросить DevX…')
              : tr(lang, 'Напишите задачу агенту, / команды…')}
          </span>
          <textarea
            ref={homeTextareaRef}
            className="devx-home-textarea"
            rows={1}
            value={homePrompt}
            onChange={(e) => {
              setHomePrompt(e.target.value);
              setHomeCaretPos(e.target.selectionStart ?? e.target.value.length);
              setMentionIdx(0);
            }}
            onClick={(e) => setHomeCaretPos(e.currentTarget.selectionStart ?? homePrompt.length)}
            onKeyUp={(e) => setHomeCaretPos(e.currentTarget.selectionStart ?? homePrompt.length)}
            onPaste={(e) => {
              const files = extractClipboardFiles(e.clipboardData);
              if (files.length > 0) {
                e.preventDefault();
                void addHomeFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (plusOpen) return;
              if (activeMention) {
                if (e.key === 'Escape' && mentionKind) {
                  e.preventDefault();
                  setMentionKind(null);
                  setMentionIdx(0);
                  return;
                }
                if (mentionActionList.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setMentionIdx((i) => (i + 1) % mentionActionList.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setMentionIdx((i) => (i - 1 + mentionActionList.length) % mentionActionList.length);
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    const chosen = mentionActionList[mentionIdx] || mentionActionList[0];
                    if (chosen.type === 'kind') {
                      setMentionKind(chosen.kind);
                      setMentionIdx(0);
                    } else {
                      pickMention(chosen.item);
                    }
                    return;
                  }
                }
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
          />
        </div>

        <input
          ref={homeFileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void addHomeFiles(e.target.files);
            e.target.value = '';
          }}
        />

        <div className="devx-pill-footer">
          <div className="devx-pill-tools">
            <button
              type="button"
              data-plus-trigger="true"
              className={`devx-circle-icon ${plusOpen ? 'active' : ''}`}
              title={tr(lang, 'Команды и вложения (+)')}
              aria-expanded={plusOpen}
              onClick={() => setPlusOpen((v) => !v)}
            >
              <IconPlus size={18} stroke={1.8} />
            </button>

            <div
              className={`devx-mode-control-slot${mode === 'agent' ? ' active' : ''}`}
              aria-hidden={mode !== 'agent'}
            >
              <div className="devx-mode-control-inner">
                <AgentModeDropdown
                  value={agentExecMode}
                  disabled={!connected || mode !== 'agent'}
                  onChange={onSetAgentExecMode}
                />
              </div>
            </div>
          </div>

          <div className="devx-pill-actions">
            <ModelPickerDropdown
              client={client}
              currentModel={defaultModel}
              currentProvider={defaultProvider}
              providers={visibleProviders}
              excludeSubscriptions={mode !== 'agent'}
              models={models}
              onModelsLoaded={setModels}
              effort={homeEffortState}
              onSelectEffort={onSelectDefaultEffort}
              open={modelPickerOpen}
              onOpenChange={setModelPickerOpen}
              disabled={!connected}
              orchestra={
                mode === 'agent'
                  ? {
                      prefs: orchestraPrefs,
                      disabled: !connected || agentPlanMode,
                      onChange: onUpdateOrchestraPrefs,
                    }
                  : undefined
              }
              onSelectModel={onSelectDefaultModel}
            />

            <ComposerActionCluster
              voice={voice}
              hasContent={Boolean(homePrompt.trim() || homeAttachments.length > 0)}
              running={sendingHome}
              disabled={!connected}
              sendPulse={sendPulse}
              onSend={handleSubmit}
              stopDisabled
            />
          </div>
        </div>
      </div>
    </div>
  );
});

function ComputerUseStatusPill({
  state,
  lang,
  onPause,
  onResume,
  onStop,
  onPin,
  onHide,
}: {
  state: ComputerUseLiveState;
  lang: LangId;
  onPause: () => Promise<void> | void;
  onResume: () => Promise<void> | void;
  onStop: () => Promise<void> | void;
  onPin?: () => Promise<void> | void;
  onHide: () => void;
}) {
  const pillRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
    moved: boolean;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hovered, setHovered] = useState<'pause' | 'stop' | 'pin' | 'close' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(() => {
    try {
      const raw = localStorage.getItem('devx.computerUsePillPos');
      if (raw) {
        const p = JSON.parse(raw);
        if (typeof p?.left === 'number' && typeof p?.top === 'number') {
          return { left: p.left, top: p.top };
        }
      }
    } catch {}
    return null;
  });

  const clampAndSnap = useCallback(
    (rawLeft: number, rawTop: number, snap: boolean, persist: boolean, size?: { w: number; h: number }) => {
      const el = pillRef.current;
      const w = size?.w ?? el?.offsetWidth ?? 260;
      const h = size?.h ?? el?.offsetHeight ?? 36;
      const margin = 12;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = Math.max(margin, Math.min(vw - w - margin, rawLeft));
      let top = Math.max(margin, Math.min(vh - h - margin, rawTop));

      if (snap) {
        const dLeft = left - margin;
        const dRight = vw - w - margin - left;
        const dTop = top - margin;
        const dBottom = vh - h - margin - top;
        const min = Math.min(dLeft, dRight, dTop, dBottom);
        if (min === dLeft) left = margin;
        else if (min === dRight) left = Math.max(margin, vw - w - margin);
        else if (min === dTop) top = margin;
        else top = Math.max(margin, vh - h - margin);
        if (persist) {
          try {
            localStorage.setItem('devx.computerUsePillPos', JSON.stringify({ left, top }));
          } catch {}
        }
      }

      return { left, top };
    },
    [],
  );

  // Clamp saved localStorage position on initial mount, pill resize, and window resize (without force-snapping on resize).
  useEffect(() => {
    setPos((prev) => (prev ? clampAndSnap(prev.left, prev.top, true, false) : prev));
    const onResize = () => {
      setPos((prev) => (prev ? clampAndSnap(prev.left, prev.top, false, false) : prev));
    };
    window.addEventListener('resize', onResize);

    let observer: ResizeObserver | null = null;
    const el = pillRef.current;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        const size = rect ? { w: rect.width, h: rect.height } : undefined;
        setPos((prev) => (prev ? clampAndSnap(prev.left, prev.top, false, false, size) : prev));
      });
      observer.observe(el);
    }

    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [clampAndSnap]);

  const handlePauseClick = async () => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await onPause();
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.warn('[computer-use] pause failed:', err);
      setActionError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleResumeClick = async () => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await onResume();
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.warn('[computer-use] resume failed:', err);
      setActionError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleStopClick = async () => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await onStop();
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.warn('[computer-use] stop failed:', err);
      setActionError(msg);
    } finally {
      setBusy(false);
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement)?.closest('button')) return;
    const el = pillRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      moved: false,
    };
    el.setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.moved) {
      const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
      if (dist < 4) return;
      d.moved = true;
      setDragging(true);
    }
    setPos(
      clampAndSnap(e.clientX - d.offsetX, e.clientY - d.offsetY, false, false, {
        w: d.width,
        h: d.height,
      }),
    );
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      pillRef.current?.releasePointerCapture(e.pointerId);
    } catch {}
    if (!d.moved) return;
    setDragging(false);
    setPos(
      clampAndSnap(e.clientX - d.offsetX, e.clientY - d.offsetY, true, true, {
        w: d.width,
        h: d.height,
      }),
    );
  };

  return (
    <div
      ref={pillRef}
      role="region"
      aria-label="Computer Use"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      style={{
        position: 'fixed',
        top: pos ? pos.top : 12,
        left: pos ? pos.left : '50%',
        transform: pos ? 'none' : 'translateX(-50%)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '6px 12px',
        borderRadius: 999,
        background: '#141416',
        border: '1px solid rgba(255, 255, 255, 0.10)',
        color: '#e4e4e7',
        fontSize: 12,
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.55)',
        cursor: dragging ? 'grabbing' : 'grab',
        userSelect: 'none',
        touchAction: 'none',
        transition: dragging
          ? 'none'
          : 'left 220ms cubic-bezier(0.22, 1, 0.36, 1), top 220ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
      <span
        role="status"
        aria-live="polite"
        title={actionError ?? undefined}
        style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
      >
        {actionError
          ? `${tr(lang, 'Computer Use')}: ${actionError}`
          : state.paused
            ? tr(lang, 'Computer Use: пауза')
            : `${tr(lang, 'Computer Use')}: ${
                state.detail && !/^0x[0-9a-f]+$/i.test(state.detail.trim())
                  ? state.detail
                  : state.action && state.action !== 'idle'
                    ? state.action
                    : tr(lang, 'Активен')
              }`}
      </span>
      {state.paused ? (
        <button
          type="button"
          disabled={busy}
          onMouseEnter={() => setHovered('pause')}
          onMouseLeave={() => setHovered((h) => (h === 'pause' ? null : h))}
          onClick={() => void handleResumeClick()}
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
            boxShadow: 'none',
            outline: 'none',
            margin: 0,
            border: '1px solid rgba(255, 255, 255, 0.10)',
            background: hovered === 'pause' ? 'rgba(255, 255, 255, 0.13)' : 'rgba(255, 255, 255, 0.06)',
            color: '#e4e4e7',
            borderRadius: 7,
            padding: '3px 9px',
            fontSize: 11.5,
            fontWeight: 500,
            cursor: busy ? 'wait' : 'pointer',
            opacity: busy ? 0.6 : 1,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <IconPlayerPlay size={12} />
          {tr(lang, 'Продолжить')}
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onMouseEnter={() => setHovered('pause')}
          onMouseLeave={() => setHovered((h) => (h === 'pause' ? null : h))}
          onClick={() => void handlePauseClick()}
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
            boxShadow: 'none',
            outline: 'none',
            margin: 0,
            border: '1px solid rgba(255, 255, 255, 0.10)',
            background: hovered === 'pause' ? 'rgba(255, 255, 255, 0.13)' : 'rgba(255, 255, 255, 0.06)',
            color: '#e4e4e7',
            borderRadius: 7,
            padding: '3px 9px',
            fontSize: 11.5,
            fontWeight: 500,
            cursor: busy ? 'wait' : 'pointer',
            opacity: busy ? 0.6 : 1,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <IconPlayerPause size={12} />
          {tr(lang, 'Пауза')}
        </button>
      )}
      <button
        type="button"
        disabled={busy}
        onMouseEnter={() => setHovered('stop')}
        onMouseLeave={() => setHovered((h) => (h === 'stop' ? null : h))}
        onClick={() => void handleStopClick()}
        style={{
          appearance: 'none',
          WebkitAppearance: 'none',
          boxShadow: 'none',
          outline: 'none',
          margin: 0,
          border: '1px solid rgba(255, 255, 255, 0.15)',
          background: hovered === 'stop' ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.13)',
          color: '#ffffff',
          borderRadius: 7,
          padding: '3px 9px',
          fontSize: 11.5,
          fontWeight: 500,
          cursor: busy ? 'wait' : 'pointer',
          opacity: busy ? 0.6 : 1,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
        }}
      >
        <IconPlayerStop size={12} />
        {tr(lang, 'Стоп')}
      </button>
      {onPin && (
        <button
          type="button"
          disabled={busy}
          onMouseEnter={() => setHovered('pin')}
          onMouseLeave={() => setHovered((h) => (h === 'pin' ? null : h))}
          onClick={() => void onPin()}
          aria-label={tr(lang, 'Закрепить поверх всех столов')}
          title={tr(lang, 'Закрепить поверх всех столов')}
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
            boxShadow: 'none',
            outline: 'none',
            margin: 0,
            border: 'none',
            borderRadius: 7,
            background: hovered === 'pin' ? 'rgba(255, 255, 255, 0.10)' : 'transparent',
            color: hovered === 'pin' ? '#e4e4e7' : '#a1a1aa',
            cursor: busy ? 'wait' : 'pointer',
            width: 24,
            height: 24,
            padding: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <IconPin size={13} />
        </button>
      )}
      <button
        type="button"
        onMouseEnter={() => setHovered('close')}
        onMouseLeave={() => setHovered((h) => (h === 'close' ? null : h))}
        onClick={onHide}
        aria-label={tr(lang, 'Скрыть')}
        style={{
          appearance: 'none',
          WebkitAppearance: 'none',
          boxShadow: 'none',
          outline: 'none',
          margin: 0,
          border: 'none',
          borderRadius: 7,
          background: hovered === 'close' ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
          color: hovered === 'close' ? '#e4e4e7' : '#71717a',
          cursor: 'pointer',
          width: 24,
          height: 24,
          padding: 0,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <IconX size={13} />
      </button>
    </div>
  );
}

export function App() {
  const [theme, setTheme] = useState<ThemeId>(() => getSavedTheme());
  const [lang, setLang] = useState<LangId>(() => getSavedLang());
  const [mode, setMode] = useState<WorkspaceMode>('chat');
  const [modeDir, setModeDir] = useState<'to-agent' | 'to-chat'>('to-agent');
  const modeRef = useRef<WorkspaceMode>(mode);
  modeRef.current = mode;
  const switchWorkspaceMode = useCallback((next: WorkspaceMode) => {
    if (modeRef.current !== next) {
      setModeDir(next === 'agent' ? 'to-agent' : 'to-chat');
      modeRef.current = next;
      setMode(next);
      setSelectMode(false);
      setSelectedChatIds(new Set());
      setSelectedSessionIds(new Set());
      setChatMenu(null);
      if (next === 'agent') {
        setScreen((prev) => (prev === 'projects' || prev === 'notebooks' ? 'workspace' : prev));
      }
    }
  }, []);
  const [screen, setScreen] = useState<ActiveScreen>('workspace');
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>(() => {
    try {
      return (localStorage.getItem('devx.settingsSection') as SettingsSectionId) || 'profile';
    } catch {
      return 'profile';
    }
  });
  const lastSettingsSectionRef = useRef<SettingsSectionId>(settingsSection);
  const [settingsPhase, setSettingsPhase] = useState<'closed' | 'open' | 'leaving'>('closed');
  const settingsCloseTimerRef = useRef<number | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarMotion, setSidebarMotion] = useState<'idle' | 'collapsing' | 'expanding'>('idle');
  const sidebarMotionTimerRef = useRef<number | null>(null);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      setSidebarMotion(next ? 'collapsing' : 'expanding');
      document.documentElement.dataset.sidebarAnimating = '1';
      if (sidebarMotionTimerRef.current !== null) {
        window.clearTimeout(sidebarMotionTimerRef.current);
      }
      sidebarMotionTimerRef.current = window.setTimeout(() => {
        sidebarMotionTimerRef.current = null;
        setSidebarMotion('idle');
        delete document.documentElement.dataset.sidebarAnimating;
        window.dispatchEvent(new Event('devx:sidebar-settled'));
      }, 460);
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (sidebarMotionTimerRef.current !== null) {
        window.clearTimeout(sidebarMotionTimerRef.current);
      }
      delete document.documentElement.dataset.sidebarAnimating;
    };
  }, []);
  const [searchOpen, setSearchOpen] = useState(false);
  const [requestedProjectId, setRequestedProjectId] = useState<string | null>(null);

  const [connState, setConnState] = useState<'connecting' | 'connected' | 'detached' | 'error'>('connecting');
  const [connDetail, setConnDetail] = useState<string>('');
  const [status, setStatus] = useState<ServeStatus | null>(null);
  const [search, setSearch] = useState('');
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectRecord | null>(null);

  // Chat context menu & multi-select
  const [selectMode, setSelectMode] = useState(false);
  const [selectedChatIds, setSelectedChatIds] = useState<Set<string>>(() => new Set());
  const [selectedSessionIds, setSelectedSessionIds] = useState<Set<string>>(() => new Set());
  const [exitingChatIds, setExitingChatIds] = useState<Set<string>>(() => new Set());
  const [chatListLoaded, setChatListLoaded] = useState(false);
  const [chatMenu, setChatMenu] = useState<
    | {
        kind: 'chat';
        chat: ChatListItem;
        x: number;
        y: number;
        page: 'main' | 'projects' | 'notebooks';
      }
    | {
        kind: 'session';
        session: SessionListItem;
        x: number;
        y: number;
      }
    | null
  >(null);
  const [renameTarget, setRenameTarget] = useState<{ kind: 'chat' | 'session'; id: string; title: string } | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState<ConfirmDeleteTarget | null>(null);
  const [deleteConfirmKind, setDeleteConfirmKind] = useState<'chat' | 'session'>('chat');

  // Ceremony, preferences & chat glow state
  const [nickname, setNickname] = useState<string>(() => {
    try {
      return localStorage.getItem('devx.nickname') || '';
    } catch {
      return '';
    }
  });
  const [idleCosmosEnabled, setIdleCosmosEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('devx.idleCosmos') !== '0';
    } catch {
      return true;
    }
  });
  const [splashPhase, setSplashPhase] = useState<'show' | 'leaving' | 'done'>('show');
  const [welcomeShown, setWelcomeShown] = useState<boolean>(() => {
    try {
      return localStorage.getItem('devx.onboarded') !== '1';
    } catch {
      return false;
    }
  });
  const [irisOpening, setIrisOpening] = useState(false);
  const [welcomeGlow, setWelcomeGlow] = useState(false);

  // Home screen composer options
  const [homeCwd, setHomeCwd] = useState<string | null>(null);
  const [homeDir, setHomeDir] = useState<string | null>(null);
  const [recentDirs, setRecentDirs] = useState<string[]>([]);
  const [activeAgentProject, setActiveAgentProject] = useState<string | null>(null);

  const agentProjectAliases = useAgentProjectsStore((st) => st.aliases);
  const agentProjectPinned = useAgentProjectsStore((st) => st.pinned);
  const agentProjectHidden = useAgentProjectsStore((st) => st.hidden);
  const agentGroupMode = useAgentProjectsStore((st) => st.groupMode);
  const setAgentGroupMode = useAgentProjectsStore((st) => st.setGroupMode);
  const agentShowHidden = useAgentProjectsStore((st) => st.showHidden);
  const [agentExecMode, setAgentExecMode] = useState<AgentExecMode>(() => readRememberedAgentExecMode());
  const handleSetAgentExecMode = useCallback((nextMode: AgentExecMode) => {
    setAgentExecMode(nextMode);
    saveRememberedAgentExecMode(nextMode);
  }, []);

  useEffect(() => {
    const onModeChanged = (ev: Event) => {
      const next = (ev as CustomEvent<AgentExecMode>).detail;
      if (next === 'agent' || next === 'yolo' || next === 'extra') {
        setAgentExecMode(next);
      }
    };
    window.addEventListener(AGENT_EXEC_MODE_EVENT, onModeChanged);
    return () => window.removeEventListener(AGENT_EXEC_MODE_EVENT, onModeChanged);
  }, []);
  const [agentPlanMode, setAgentPlanMode] = useState(false);
  const [orchestraPrefs, setOrchestraPrefs] = useState<OrchestraPrefs>(() => readRememberedOrchestraPrefs());
  const handleUpdateOrchestraPrefs = useCallback((patch: Partial<OrchestraPrefs>) => {
    setOrchestraPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveRememberedOrchestraPrefs(next);
      return next;
    });
  }, []);
  const [defaultProvider, setDefaultProvider] = useState<string>('');
  const [defaultModel, setDefaultModel] = useState<string>('');
  const [agentDefaultProvider, setAgentDefaultProvider] = useState<string>(() => {
    try {
      return localStorage.getItem('devx.agentDefaultProvider') || '';
    } catch {
      return '';
    }
  });
  const [agentDefaultModel, setAgentDefaultModel] = useState<string>(() => {
    try {
      return localStorage.getItem('devx.agentDefaultModel') || '';
    } catch {
      return '';
    }
  });
  const [defaultEffort, setDefaultEffort] = useState<string | null>(() => {
    try {
      return localStorage.getItem('devx.chatEffort') || null;
    } catch {
      return null;
    }
  });
  const [sendingHome, setSendingHome] = useState(false);
  const [computerUseLive, setComputerUseLive] = useState<ComputerUseLiveState | null>(null);
  const [computerUseDismissed, setComputerUseDismissed] = useState(false);

  const clientRef = useRef<DesktopCoreClient | null>(null);
  const openSessionSeqRef = useRef<number>(0);
  const pendingCwdRef = useRef<string | null>(null);
  const addHomeFilesRef = useRef<((files: FileList | File[]) => Promise<void>) | null>(null);
  const addHomeDiskFilesRef = useRef<((files: DiskFileRef[]) => void) | null>(null);
  const splashStartedAtRef = useRef<number>(performance.now());
  const splashExitedRef = useRef<boolean>(false);

  const sessions = useAgentStore((s) => s.sessions);
  const activeSessionId = useAgentStore((s) => s.activeSessionId);
  const hasAgentContent = useAgentStore((s) =>
    Boolean(
      s.activeSessionId &&
        (s.items.length > 0 || s.liveText || s.liveReasoning || s.sessionState?.running),
    ),
  );
  const isAgentStreamAwaiting = useAgentStore((s) =>
    Boolean(s.activeSessionId && s.sessionState?.running && !s.liveText && !s.liveReasoning),
  );
  const isAgentRunning = useAgentStore((s) => Boolean(s.sessionState?.running));
  const wasAgentRunningRef = useRef(false);
  useEffect(() => {
    const prev = wasAgentRunningRef.current;
    wasAgentRunningRef.current = isAgentRunning;
    if (prev && !isAgentRunning) {
      setComputerUseLive((cur) => {
        if (cur?.paused) return cur;
        return null;
      });
      setComputerUseDismissed(false);
      void endComputerUseOverlay().catch(() => {});
    }
  }, [isAgentRunning]);
  const setSessions = useAgentStore((s) => s.setSessions);
  const setLoadingSession = useAgentStore((s) => s.setLoadingSession);
  const setErrorBanner = useAgentStore((s) => s.setErrorBanner);
  const setCommands = useAgentStore((s) => s.setCommands);
  const setProviders = useAgentStore((s) => s.setProviders);
  const providers = useAgentStore((s) => s.providers);
  const setModels = useAgentStore((s) => s.setModels);
  const modelsByProvider = useAgentStore((s) => s.modelsByProvider);
  const allModels = useAgentStore((s) => s.models);
  const { chatDefaultProvider, chatDefaultModel } = useMemo(() => {
    const isSub = (id: string) =>
      id.startsWith('acp:') || Boolean(providers.find((p) => p.id === id)?.subscription);
    if (!defaultProvider || !isSub(defaultProvider)) {
      return { chatDefaultProvider: defaultProvider, chatDefaultModel: defaultModel };
    }
    const nonSub = providers.filter((p) => !p.subscription && !p.id.startsWith('acp:'));
    const fallback = nonSub.find((p) => p.hasKey) ?? nonSub[0];
    if (!fallback) {
      return { chatDefaultProvider: '', chatDefaultModel: '' };
    }
    return {
      chatDefaultProvider: fallback.id,
      chatDefaultModel: modelsByProvider[fallback.id]?.[0]?.id ?? '',
    };
  }, [defaultModel, defaultProvider, modelsByProvider, providers]);
  const loadSnapshot = useAgentStore((s) => s.loadSnapshot);
  const applyEvent = useAgentStore((s) => s.applyEvent);
  const clearSession = useAgentStore((s) => s.clearSession);

  useEffect(() => {
    initNotificationAudioUnlock();
  }, []);

  const lastAiThemeChange = useWorkspaceThemeStore((s) => s.lastAiChange);
  const wsBaseTheme = useWorkspaceThemeStore((s) => s.config.baseTheme);
  const wsGreetingText = useWorkspaceThemeStore((s) => s.config.layout?.greetingText);
  const wsGreetingSubtext = useWorkspaceThemeStore((s) => s.config.layout?.greetingSubtext);
  const wsGreetingStyle = useWorkspaceThemeStore((s) => s.config.layout?.greetingStyle ?? 'auto');
  const wsHasHomeWp = useWorkspaceThemeStore((s) =>
    Boolean(s.config.wallpapers?.home?.asset || s.config.wallpapers?.home?.gradient),
  );
  const [toastSaveOpen, setToastSaveOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    id: number;
    kind: string;
    title: string;
    lines: string[];
    from?: string;
  } | null>(null);
  const [activePhoneCall, setActivePhoneCall] = useState<{
    callId: string;
    state: string;
    phoneName?: string;
    summary?: string;
    reason?: string;
  } | null>(null);
  useEffect(() => {
    if (!pendingConfirm) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        const id = pendingConfirm.id;
        setPendingConfirm(null);
        void clientRef.current?.call('confirm.decision', { qid: id, ok: false }).catch(() => {});
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingConfirm]);
  const [toastSaveName, setToastSaveName] = useState('');
  const [renderedToast, setRenderedToast] = useState(lastAiThemeChange);
  const [toastClosing, setToastClosing] = useState(false);
  useEffect(() => {
    setToastSaveOpen(false);
    setToastSaveName(lastAiThemeChange?.label?.slice(0, 40) || '');
    if (lastAiThemeChange) {
      setRenderedToast(lastAiThemeChange);
      setToastClosing(false);
      return;
    }
    if (!renderedToast) return;
    setToastClosing(true);
    const t = window.setTimeout(() => {
      setRenderedToast(null);
      setToastClosing(false);
    }, 240);
    return () => window.clearTimeout(t);
  }, [lastAiThemeChange]);
  useEffect(() => {
    if (!clientRef.current || connState !== 'connected') return;
    const unsubTheme = useWorkspaceThemeStore.getState().init(clientRef.current);
    const unsubWidgets = useStandaloneWidgetStore.getState().init(clientRef.current);
    return () => {
      unsubTheme();
      unsubWidgets();
    };
  }, [connState]);
  useEffect(() => {
    if (wsBaseTheme && (wsBaseTheme === 'system' || wsBaseTheme in PALETTES) && wsBaseTheme !== theme) {
      setTheme(wsBaseTheme as ThemeId);
    }
  }, [wsBaseTheme]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === '0' || e.code === 'Digit0')) {
        e.preventDefault();
        void useWorkspaceThemeStore.getState().reset();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === 'KeyE' || e.key.toLowerCase() === 'e')) {
        e.preventDefault();
        useStandaloneWidgetStore.getState().toggleEditMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const onDocClick = (e: MouseEvent) => {
      if (!isTauriRuntime() || e.defaultPrevented || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute('href') || '';
      if (anchor.target === '_blank') {
        if (/^https?:\/\//i.test(href)) {
          e.preventDefault();
          openExternalUrl(href);
        } else {
          e.preventDefault();
        }
      }
    };
    document.addEventListener('click', onDocClick);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', onDocClick);
    };
  }, []);

  const chats = useChatStore((st) => st.chats);
  const projects = useChatStore((st) => st.projects);
  const activeChatId = useChatStore((st) => st.activeChatId);
  useEffect(() => {
    const t = window.setTimeout(() => {
      void checkAppUpdate({ silent: true }).then((res) => {
        if (res?.available && res.version) {
          pushInAppNotification({
            mode: 'update',
            title: trStatic('Доступно обновление v{0}', res.version),
            body: trStatic('Нажмите, чтобы открыть настройки и установить'),
            targetId: 'about',
          });
        }
      });
    }, 3500);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const notifyMode = settingsPhase === 'open' || screen !== 'workspace' ? 'other' : mode;
    setActiveNotifyContext({ mode: notifyMode, chatId: activeChatId, sessionId: activeSessionId });
  }, [mode, screen, settingsPhase, activeChatId, activeSessionId]);
  const isHomeDropEnabled =
    screen === 'workspace' &&
    !(mode === 'chat' && Boolean(activeChatId)) &&
    !(mode === 'agent' && Boolean(activeSessionId));
  const { dragActive: homeDragActive, dropProps: homeDropProps } = useFileDrop(
    (files) => {
      void addHomeFilesRef.current?.(files);
    },
    isHomeDropEnabled,
    (diskFiles) => {
      addHomeDiskFilesRef.current?.(diskFiles);
    },
  );
  const activeChat = useChatStore((st) => st.activeChat);
  const activePath = useChatStore((st) => st.activePath);
  const activeAttachmentsById = useChatStore((st) => st.attachmentsById);
  const hasChatMessages = useChatStore((st) => Boolean(st.activeChatId && st.activePath.length > 0));
  const isChatStreamAwaiting = useChatStore((st) =>
    Boolean(
      st.activeChatId &&
        st.streaming &&
        st.streaming.chatId === st.activeChatId &&
        !st.streaming.content &&
        !st.streaming.reasoning,
    ),
  );
  const activeProjectId = useChatStore((st) => st.activeProjectId);
  const webSearchEnabled = useChatStore((st) => st.webSearchEnabled);
  const setChats = useChatStore((st) => st.setChats);
  const setProjects = useChatStore((st) => st.setProjects);
  const setActiveProjectId = useChatStore((st) => st.setActiveProjectId);
  const setLoadingChat = useChatStore((st) => st.setLoadingChat);
  const setChatErrorBanner = useChatStore((st) => st.setErrorBanner);
  const beginStreaming = useChatStore((st) => st.beginStreaming);
  const loadChatPayload = useChatStore((st) => st.loadChatPayload);
  const removeChatsByIds = useChatStore((st) => st.removeChatsByIds);
  const clearActiveChat = useChatStore((st) => st.clearActiveChat);
  const applyChatEvent = useChatStore((st) => st.applyChatEvent);

  const notebooks = useNotebookStore((st) => st.notebooks);
  const setNotebooks = useNotebookStore((st) => st.setNotebooks);
  const setActiveNotebookData = useNotebookStore((st) => st.setActiveData);

  const s = stringsFor(lang);

  useEffect(() => {
    applyWorkspaceTheme(useWorkspaceThemeStore.getState().config, theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => applyWorkspaceTheme(useWorkspaceThemeStore.getState().config, 'system');
    mq?.addEventListener('change', onChange);
    return () => mq?.removeEventListener('change', onChange);
  }, [theme]);

  // Sync blur / glow / nickname preferences and listen for changes from Settings
  useEffect(() => {
    const syncPrefs = () => {
      try {
        const rawBlur = localStorage.getItem('devx.blur');
        document.documentElement.dataset.blur =
          rawBlur === '0' ? '0' : rawBlur === 'liquid' ? 'liquid' : '1';
        document.documentElement.dataset.glow = localStorage.getItem('devx.glow') === '1' ? '1' : '0';
        setIdleCosmosEnabled(localStorage.getItem('devx.idleCosmos') !== '0');
        setNickname(localStorage.getItem('devx.nickname') || '');
      } catch {}
    };
    const onReplay = () => {
      splashStartedAtRef.current = performance.now();
      splashExitedRef.current = false;
      setSplashPhase('show');
      setScreen('workspace');
      setIrisOpening(false);
      setWelcomeShown(true);
      window.setTimeout(() => {
        if (!splashExitedRef.current) {
          splashExitedRef.current = true;
          setSplashPhase('leaving');
          window.setTimeout(() => setSplashPhase('done'), 480);
        }
      }, 1280);
    };
    syncPrefs();
    window.addEventListener('devx:prefs-changed', syncPrefs);
    window.addEventListener('devx:replay-welcome', onReplay);
    return () => {
      window.removeEventListener('devx:prefs-changed', syncPrefs);
      window.removeEventListener('devx:replay-welcome', onReplay);
    };
  }, []);

  const [splashMinReady, setSplashMinReady] = useState(false);

  // Start minimum splash timer from actual first painted frame so the devx animation never gets cut off
  useEffect(() => {
    if (splashPhase !== 'show') {
      setSplashMinReady(false);
      return;
    }
    let raf1 = 0;
    let raf2 = 0;
    let timer = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        timer = window.setTimeout(() => setSplashMinReady(true), 1450);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(timer);
    };
  }, [splashPhase]);

  // Complete splash leaving -> done in its own effect so connState changes cannot cancel the timer.
  useEffect(() => {
    if (splashPhase !== 'leaving') return;
    const leaveTimer = window.setTimeout(() => setSplashPhase('done'), 480);
    return () => window.clearTimeout(leaveTimer);
  }, [splashPhase]);

  // Wake-up splash exit: waits for both full animation (splashMinReady) and connection (or max 2.6s fallback)
  useEffect(() => {
    if (splashExitedRef.current || !splashMinReady) return;

    const triggerSplashExit = () => {
      if (splashExitedRef.current) return;
      splashExitedRef.current = true;
      setSplashPhase('leaving');
    };

    const ready = connState === 'connected' || connState === 'detached' || connState === 'error';
    const doneTimer = window.setTimeout(triggerSplashExit, ready ? 0 : 950);

    return () => {
      window.clearTimeout(doneTimer);
    };
  }, [connState, welcomeShown, splashMinReady]);

  // First-launch Welcome completion -> Save name BEFORE overlay fades out to reveal chat + glow
  const handleBeginIris = useCallback((enteredName: string) => {
    try {
      localStorage.setItem('devx.nickname', enteredName);
      localStorage.setItem('devx.onboarded', '1');
    } catch {}
    setNickname(enteredName);
    window.dispatchEvent(new Event('devx:prefs-changed'));
    setWelcomeGlow(true);
    setIrisOpening(true);
    window.setTimeout(() => setWelcomeGlow(false), 3200);
  }, []);

  const handleWelcomeFinished = useCallback(() => {
    setWelcomeShown(false);
    setIrisOpening(false);
  }, []);

  const refreshSeqRef = useRef(0);
  const refreshChatLists = useCallback(
    async (client: DesktopCoreClient, q = search, projId = activeProjectId) => {
      const seq = ++refreshSeqRef.current;
      try {
        const [chatRes, projRes, nbRes] = await Promise.all([
          client.call<{ chats: ChatListItem[] }>('chat.list', {
            ...(q.trim() ? { search: q.trim() } : {}),
            ...(projId !== null ? { projectId: projId } : {}),
          }),
          client.call<{ projects: ProjectRecord[] }>('project.list', {}),
          client.call<{ notebooks: NotebookListItem[] }>('notebook.list', {}).catch(() => ({ notebooks: [] })),
        ]);
        if (seq !== refreshSeqRef.current) return;
        setChats(chatRes.chats ?? []);
        setProjects(projRes.projects ?? []);
        setNotebooks(nbRes.notebooks ?? []);
        setChatListLoaded(true);
      } catch {}
    },
    [activeProjectId, search, setChats, setNotebooks, setProjects],
  );
  const refreshListsLatestRef = useRef(refreshChatLists);
  refreshListsLatestRef.current = refreshChatLists;

  const startSpaceChat = useCallback(
    async (kind: 'notebook' | 'project', spaceId: string, initialPrompt?: string) => {
      const client = clientRef.current;
      if (!client) return;
      if (kind === 'project' && !initialPrompt?.trim()) {
        setActiveProjectId(spaceId);
        switchWorkspaceMode('chat');
        clearActiveChat();
        setScreen('workspace');
        return;
      }
      try {
        const res = await client.call<{ chat: { id: string } }>(
          'chat.create',
          kind === 'notebook' ? { notebookId: spaceId } : { projectId: spaceId },
        );
        const chatId = res.chat.id;
        const payload = await client.call<ChatFullPayload>('chat.get', { chatId });
        loadChatPayload(payload);
        switchWorkspaceMode('chat');
        setScreen('workspace');
        void refreshChatLists(client);
        const trimmed = initialPrompt?.trim();
        if (trimmed) {
          const { tempUserId, tempAssistantId } = useChatStore
            .getState()
            .enqueueOptimisticTurn(chatId, trimmed);
          try {
            const sent = await client.call<{
              userMessage?: MessageRecord;
              assistantMessage?: MessageRecord;
            }>('chat.send', {
              chatId,
              text: trimmed,
              webSearch: webSearchEnabled,
              tools: true,
              terminal: localStorage.getItem('devx.cap.terminal') !== '0',
              userName: nickname.trim(),
            });
            useChatStore
              .getState()
              .reconcileSentTurn(
                chatId,
                tempUserId,
                tempAssistantId,
                sent?.userMessage,
                sent?.assistantMessage,
              );
          } catch (sendErr) {
            useChatStore.getState().rollbackOptimisticTurn(chatId, tempUserId, tempAssistantId);
            throw sendErr;
          }
          void refreshChatLists(client);
        }
      } catch (err: any) {
        setChatErrorBanner(err?.message || tr(lang, 'Не удалось создать чат'));
      }
    },
    [
      clearActiveChat,
      lang,
      loadChatPayload,
      nickname,
      refreshChatLists,
      setActiveProjectId,
      setChatErrorBanner,
      switchWorkspaceMode,
      webSearchEnabled,
    ],
  );

  const startNotebookChat = useCallback(
    async (notebookId: string, initialPrompt?: string) => {
      await startSpaceChat('notebook', notebookId, initialPrompt);
    },
    [startSpaceChat],
  );

  const startProjectChat = useCallback(
    async (projectId: string, initialPrompt?: string) => {
      await startSpaceChat('project', projectId, initialPrompt);
    },
    [startSpaceChat],
  );

  const openChat = useCallback(
    async (chatId: string) => {
      const client = clientRef.current;
      if (!client) return;
      setLoadingChat(true);
      setChatErrorBanner(null);
      try {
        const payload = await client.call<ChatFullPayload>('chat.get', { chatId });
        loadChatPayload(payload);
        switchWorkspaceMode('chat');
        setScreen('workspace');
      } catch (err: any) {
        setLoadingChat(false);
        setChatErrorBanner(err?.message ?? tr(lang, 'Не удалось открыть чат'));
      }
    },
    [loadChatPayload, setChatErrorBanner, setLoadingChat, switchWorkspaceMode],
  );

  const refreshListAndStatus = useCallback(
    async (client: DesktopCoreClient, q = search) => {
      try {
        const [st, list, dirs] = await Promise.all([
          client.call<ServeStatus>('serve.status'),
          client.call<{ sessions: SessionListItem[] }>(
            'sessions.list',
            q.trim() ? { q: q.trim(), limit: 40 } : { limit: 60 },
          ),
          client.call<{ recent?: string[]; home?: string }>('dirs.list', {}).catch(() => null),
        ]);
        setStatus(st);
        setSessions(list.sessions ?? []);
        if (dirs?.recent) setRecentDirs(dirs.recent);
        if (dirs?.home) setHomeDir(dirs.home);
        if (!homeCwd && (dirs?.recent?.[0] || dirs?.home)) {
          setHomeCwd(dirs?.recent?.[0] ?? dirs?.home ?? null);
        }
      } catch {}
      void refreshChatLists(client, q, useChatStore.getState().activeProjectId);
    },
    [homeCwd, refreshChatLists, search, setSessions],
  );

  const openSession = useCallback(
    async (opts: {
      id?: string;
      cwd?: string;
      plan?: boolean;
      initialPrompt?: string;
      initialFiles?: DraftAttachment[];
    }) => {
      const client = clientRef.current;
      if (!client) return;
      const prevId = useAgentStore.getState().activeSessionId;
      if (prevId && prevId === opts.id && !opts.initialPrompt && !opts.initialFiles?.length) {
        setScreen('workspace');
        switchWorkspaceMode('agent');
        return;
      }

      const isNew = !opts.id;
      const usePlan = isNew ? (opts.plan ?? agentPlanMode) : opts.plan;
      const execFlags = execModeToSessionFlags(agentExecMode);
      const reqId = ++openSessionSeqRef.current;

      setLoadingSession(true);
      setErrorBanner(null);
      if (opts.id) {
        useAgentStore.setState({
          activeSessionId: opts.id,
          items: [],
          moreCount: 0,
          liveText: '',
          liveReasoning: '',
          liveTools: [],
          pendingPerm: null,
          pendingAsk: null,
          pendingPlan: null,
          bgTasks: [],
          loadingSession: true,
        });
        switchWorkspaceMode('agent');
        setScreen('workspace');
      }
      try {
        if (prevId) {
          await client.call('session.detach', { s: prevId }).catch(() => {});
        }
        if (openSessionSeqRef.current !== reqId) return;
        const snap = await client.call<any>(
          'session.open',
          {
            id: opts.id,
            cwd: opts.cwd,
            ...(usePlan !== undefined ? { plan: usePlan } : {}),
            ...(isNew ? { yolo: execFlags.yolo, extra: execFlags.extra, orchestra: orchestraPrefs } : {}),
          },
          120_000,
        );
        if (openSessionSeqRef.current !== reqId) return;
        const sid = String(snap.s);
        loadSnapshot(sid, snap, Number(snap.seq ?? 0));
        switchWorkspaceMode('agent');
        setScreen('workspace');

        if (!opts.id) {
          const targetAgentModel = agentDefaultModel || defaultModel;
          const targetAgentProvider = agentDefaultProvider || defaultProvider;
          if (
            targetAgentModel &&
            (snap?.state?.model !== targetAgentModel ||
              (targetAgentProvider && snap?.state?.provider !== targetAgentProvider))
          ) {
            await client
              .call('session.model', {
                s: sid,
                model: targetAgentModel,
                ...(targetAgentProvider ? { provider: targetAgentProvider } : {}),
              })
              .catch(() => {});
          }
          const desiredEffort = defaultEffort ?? null;
          if (
            snap?.state?.effort?.supported &&
            (snap?.state?.effort?.level ?? null) !== desiredEffort
          ) {
            useAgentStore.setState((st) =>
              st.sessionState
                ? {
                    sessionState: {
                      ...st.sessionState,
                      effort: st.sessionState.effort
                        ? { ...st.sessionState.effort, level: desiredEffort }
                        : st.sessionState.effort,
                    },
                  }
                : st,
            );
            await client
              .call('session.effort', { s: sid, level: desiredEffort })
              .catch(() => {});
          }
        }

        if (opts.cwd) setHomeCwd(opts.cwd);

        const [cmds, provs] = await Promise.all([
          client.call<any[]>('commands.list', { s: sid }).catch(() => []),
          client.call<{ providers: any[] }>('providers.list').catch(() => ({ providers: [] })),
        ]);
        if (openSessionSeqRef.current !== reqId) return;
        setCommands(Array.isArray(cmds) ? cmds : []);
        setProviders(Array.isArray(provs?.providers) ? provs.providers : []);

        if (isNew && execModeFromSession(snap?.state) !== agentExecMode) {
          await client
            .call('session.mode', {
              s: sid,
              plan: usePlan,
              yolo: execFlags.yolo,
              extra: execFlags.extra,
            })
            .catch(() => {});
          if (openSessionSeqRef.current !== reqId) return;
        }
        if (opts.initialPrompt || (opts.initialFiles && opts.initialFiles.length > 0)) {
          const fileUids =
            opts.initialFiles && opts.initialFiles.length > 0
              ? await uploadFilesToCore(client, opts.initialFiles)
              : [];
          if (openSessionSeqRef.current !== reqId) return;
          await client.call('session.send', {
            s: sid,
            text: opts.initialPrompt ?? '',
            ...(fileUids.length > 0 ? { files: fileUids } : {}),
          });
        }
        void refreshListAndStatus(client);
      } catch (err: any) {
        if (openSessionSeqRef.current !== reqId) return;
        setLoadingSession(false);
        setErrorBanner(err?.message ?? tr(lang, 'Не удалось открыть сессию'));
      }
    },
    [
      agentDefaultModel,
      agentDefaultProvider,
      agentExecMode,
      agentPlanMode,
      defaultEffort,
      defaultModel,
      defaultProvider,
      loadSnapshot,
      refreshListAndStatus,
      setCommands,
      setErrorBanner,
      setLoadingSession,
      setProviders,
      switchWorkspaceMode,
    ],
  );

  useEffect(() => {
    let disposed = false;
    let bridgeGen = 0;
    const client = new DesktopCoreClient();
    clientRef.current = client;
    client.onStateChange = (state, detail) => {
      setConnState(state);
      setConnDetail(detail ?? '');
      if (state === 'connected') {
        const gen = ++bridgeGen;
        void refreshListAndStatus(client, '');
        const registerBridge = async () => {
          for (let attempt = 0; attempt < 4; attempt += 1) {
            if (disposed || gen !== bridgeGen) return;
            try {
              const info = await getComputerBridgeInfo();
              if (disposed || gen !== bridgeGen) return;
              if (!info || !info.url || !info.token) {
                if (attempt === 3) return;
              } else {
                await client.call('desktop.computerUse.register', info);
                return;
              }
            } catch (err) {
              if (attempt === 3) {
                console.warn('[computer-use] bridge register failed:', err);
                return;
              }
            }
            await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
          }
        };
        void registerBridge();
        const currentActiveId = useAgentStore.getState().activeSessionId;
        if (currentActiveId) {
          void client
            .call<any>('session.open', { id: currentActiveId }, 120_000)
            .then((snap) => {
              if (snap?.s && useAgentStore.getState().activeSessionId === currentActiveId) {
                loadSnapshot(String(snap.s), snap, Number(snap.seq ?? 0));
              }
            })
            .catch(() => {});
        }
        void Promise.all([
          client.call<{
            settings: { language?: string; theme?: string; provider?: string; model?: string };
          }>('settings.get'),
          client.call<{ providers: any[] }>('providers.list').catch(() => ({ providers: [] })),
        ])
          .then(([res, provRes]) => {
            if (res?.settings?.language) {
              const l = normalizeLang(res.settings.language);
              setLang(l);
              saveLang(l);
            }
            const list = Array.isArray(provRes?.providers) ? provRes.providers : [];
            if (list.length > 0) setProviders(list);
            const currentProv = list.find((p: any) => p.current)?.id || res?.settings?.provider || '';
            if (currentProv) setDefaultProvider(String(currentProv));
            if (res?.settings?.model) setDefaultModel(String(res.settings.model));
            // Preload all configured providers' models in the background so the picker opens instantaneously.
            void client
              .call<{ providers: Array<{ id: string; models: any[] }> }>('models.listAll')
              .then((allRes) => {
                if (!Array.isArray(allRes?.providers)) return;
                const prevMap = useAgentStore.getState().modelsByProvider;
                const nextMap: Record<string, any[]> = { ...prevMap };
                for (const item of allRes.providers) {
                  if (Array.isArray(item.models) && item.models.length > 0) {
                    nextMap[item.id] = item.models;
                  } else if (!nextMap[item.id]) {
                    nextMap[item.id] = [];
                  }
                }
                useAgentStore.getState().setModelsByProvider(nextMap);
                const activeProv = String(currentProv || '');
                if (activeProv && Array.isArray(nextMap[activeProv])) {
                  setModels(nextMap[activeProv]);
                }
              })
              .catch(() => {});
          })
          .catch(() => {});
        if (pendingCwdRef.current) {
          const cwd = pendingCwdRef.current;
          pendingCwdRef.current = null;
          window.setTimeout(() => void openSession({ cwd }), 50);
        }
      } else {
        bridgeGen += 1;
      }
    };
    type PendingDelta = {
      e: 'chat.stream';
      chatId: string;
      messageId: string;
      kind: 'delta' | 'reasoning';
      delta: string;
    };
    let deltaRaf = 0;
    let pendingDeltas: PendingDelta[] = [];
    const flushPendingDeltas = () => {
      deltaRaf = 0;
      if (pendingDeltas.length === 0) return;
      const batch = pendingDeltas;
      pendingDeltas = [];
      let merged: PendingDelta | null = null;
      for (const item of batch) {
        if (
          merged !== null &&
          merged.chatId === item.chatId &&
          merged.messageId === item.messageId &&
          merged.kind === item.kind
        ) {
          merged.delta += item.delta;
        } else {
          if (merged !== null) applyChatEvent(merged);
          merged = { ...item };
        }
      }
      if (merged !== null) applyChatEvent(merged);
    };

    type PendingAgentDelta = {
      sId: string;
      n: number;
      kind: 'text' | 'reasoning' | 'compact_delta';
      d: string;
    };
    let agentDeltaRaf = 0;
    let pendingAgentDeltas: PendingAgentDelta[] = [];
    const flushPendingAgentDeltas = () => {
      agentDeltaRaf = 0;
      if (pendingAgentDeltas.length === 0) return;
      const batch = pendingAgentDeltas;
      pendingAgentDeltas = [];
      let merged: PendingAgentDelta | null = null;
      for (const item of batch) {
        if (merged !== null && merged.sId === item.sId && merged.kind === item.kind) {
          merged.d += item.d;
          if (item.n > merged.n) merged.n = item.n;
        } else {
          if (merged !== null) {
            applyEvent(merged.sId, merged.n, merged.kind === 'compact_delta' ? { e: merged.kind, delta: merged.d } : { e: merged.kind, d: merged.d });
          }
          merged = { ...item };
        }
      }
      if (merged !== null) {
        applyEvent(merged.sId, merged.n, merged.kind === 'compact_delta' ? { e: merged.kind, delta: merged.d } : { e: merged.kind, d: merged.d });
      }
    };

    client.onEvent = (sId, n, e) => {
      const ek = e?.e;
      if ((ek === 'text' || ek === 'reasoning') && typeof e.d === 'string') {
        pendingAgentDeltas.push({ sId, n, kind: ek, d: e.d });
        if (!agentDeltaRaf) {
          agentDeltaRaf = window.requestAnimationFrame(flushPendingAgentDeltas);
        }
        return;
      }
      if (ek === 'compact_delta' && typeof e.delta === 'string') {
        pendingAgentDeltas.push({ sId, n, kind: 'compact_delta', d: e.delta });
        if (!agentDeltaRaf) {
          agentDeltaRaf = window.requestAnimationFrame(flushPendingAgentDeltas);
        }
        return;
      }
      if (agentDeltaRaf) {
        window.cancelAnimationFrame(agentDeltaRaf);
        flushPendingAgentDeltas();
      }
      if (ek === 'reload') {
        const curId = useAgentStore.getState().activeSessionId;
        if (curId && curId === sId) {
          void client
            .call<any>('session.open', { id: curId }, 120_000)
            .then((snap) => {
              if (useAgentStore.getState().activeSessionId === curId && snap) {
                useAgentStore.getState().loadSnapshot(String(snap.s ?? curId), snap, Number(snap.seq ?? 0));
              }
            })
            .catch(() => {});
        }
        return;
      }
      applyEvent(sId, n, e);
    };
    client.onGlobal = (e) => {
      if (e?.e === 'sessions') void refreshListAndStatus(client);
      if (e?.e === 'chat.stream') {
        if ((e.kind === 'delta' || e.kind === 'reasoning') && typeof e.delta === 'string') {
          pendingDeltas.push({
            e: 'chat.stream',
            chatId: String(e.chatId),
            messageId: String(e.messageId),
            kind: e.kind,
            delta: e.delta,
          });
          if (!deltaRaf) {
            deltaRaf = window.requestAnimationFrame(flushPendingDeltas);
          }
        } else {
          if (deltaRaf) {
            window.cancelAnimationFrame(deltaRaf);
            flushPendingDeltas();
          }
          applyChatEvent(e);
        }
      }
      if (e?.e === 'chat.compact') {
        applyChatEvent(e);
      }
      if (e?.e === 'confirm-request' && typeof e.id === 'number') {
        setPendingConfirm({
          id: e.id,
          kind: String(e.kind ?? 'confirm'),
          title: String(e.title ?? 'Confirm action'),
          lines: Array.isArray(e.lines) ? e.lines.map(String) : [],
          from: typeof e.from === 'string' ? e.from : undefined,
        });
      }
      if (e?.e === 'confirm-done' && typeof e.id === 'number') {
        setPendingConfirm((cur) => (cur && cur.id === e.id ? null : cur));
      }
      if (e?.e === 'image.gen') {
        useChatStore.getState().applyImageGenEvent(e);
        if (
          e.status === 'done' &&
          typeof e.artifactId === 'string' &&
          e.artifactId &&
          typeof e.blobHash === 'string' &&
          e.blobHash
        ) {
          preloadArtifactImage(e.artifactId, e.blobHash, typeof e.mime === 'string' ? e.mime : undefined);
        }
      }
      if (e?.e === 'chat.updated' && e.chatId && useChatStore.getState().activeChatId === e.chatId) {
        const curSt = useChatStore.getState();
        if (!(e.inflight && curSt.streaming && curSt.streaming.chatId === e.chatId)) {
          void client
            .call<ChatFullPayload>('chat.get', { chatId: e.chatId })
            .then((payload) => loadChatPayload(payload))
            .catch(() => {});
        }
      }
      if (
        e?.e === 'chat.list.updated' ||
        e?.e === 'project.list.updated' ||
        e?.e === 'notebook.list.updated' ||
        e?.e === 'sync.updated'
      ) {
        void refreshListsLatestRef.current(client);
      }
      if (e?.e === 'notebook.updated' && e.notebookId && useNotebookStore.getState().activeNotebookId === e.notebookId) {
        void client
          .call<NotebookFullData>('notebook.get', { notebookId: e.notebookId })
          .then((data) => setActiveNotebookData(data))
          .catch(() => {});
      }
      if (e?.e === 'call.state' && e.callId) {
        if (e.state === 'ended') {
          setActivePhoneCall((prev) => (prev?.callId === e.callId ? null : prev));
        } else {
          setActivePhoneCall({
            callId: String(e.callId),
            state: String(e.state || ''),
            phoneName: typeof e.phoneName === 'string' ? e.phoneName : undefined,
            summary: typeof e.summary === 'string' ? e.summary : undefined,
            reason: typeof e.reason === 'string' ? e.reason : undefined,
          });
        }
      }
      if (e?.e === 'settings.updated' && e.settings) {
        if (e.settings.language) {
          const l = normalizeLang(e.settings.language);
          setLang(l);
          saveLang(l);
        }
        if (typeof e.settings.provider === 'string') setDefaultProvider(e.settings.provider);
        if (typeof e.settings.model === 'string') setDefaultModel(e.settings.model);
      }
    };
    void client.connect();

    let unlistenCwd: (() => void) | undefined;
    let unlistenDeepLink: (() => void) | undefined;
    let unlistenCu: (() => void) | undefined;
    const handleDeepLink = (rawUrl: string) => {
      const parsed = parseDeepLink(rawUrl);
      if (!parsed) return;
      if (parsed.kind === 'open-cwd') {
        switchWorkspaceMode('agent');
        setScreen('workspace');
        if (clientRef.current) {
          void openSession({ cwd: parsed.cwd }).catch(() => {
            pendingCwdRef.current = parsed.cwd;
          });
        } else {
          pendingCwdRef.current = parsed.cwd;
        }
      } else if (parsed.kind === 'screen') {
        if (settingsCloseTimerRef.current !== null) {
          window.clearTimeout(settingsCloseTimerRef.current);
          settingsCloseTimerRef.current = null;
        }
        setSettingsPhase('open');
      } else if (parsed.kind === 'mode') {
        switchWorkspaceMode(parsed.mode);
        setScreen('workspace');
      }
    };
    if ('__TAURI_INTERNALS__' in window) {
      void import('@tauri-apps/api/event')
        .then(async ({ listen }) => {
          const u1 = await listen<string>('desktop://open-cwd', (ev) => {
            switchWorkspaceMode('agent');
            setScreen('workspace');
            if (clientRef.current && ev.payload) {
              void openSession({ cwd: ev.payload }).catch(() => {
                pendingCwdRef.current = ev.payload;
              });
            } else if (ev.payload) {
              pendingCwdRef.current = ev.payload;
            }
          });
          if (disposed) {
            u1();
            return;
          }
          unlistenCwd = u1;

          const uDeepLink = await listen<string>('desktop://deep-link', (ev) => {
            if (ev.payload) handleDeepLink(ev.payload);
          });
          if (disposed) {
            uDeepLink();
            return;
          }
          unlistenDeepLink = uDeepLink;

          void import('@tauri-apps/api/core')
            .then(({ invoke }) =>
              invoke<{ openCwds?: string[]; deepLinks?: string[] }>('take_pending_launch_args'),
            )
            .then((pending) => {
              if (disposed || !pending) return;
              if (pending.openCwds?.length) {
                const cwd = pending.openCwds[pending.openCwds.length - 1];
                if (cwd) {
                  switchWorkspaceMode('agent');
                  setScreen('workspace');
                  if (clientRef.current) {
                    void openSession({ cwd }).catch(() => {
                      pendingCwdRef.current = cwd;
                    });
                  } else {
                    pendingCwdRef.current = cwd;
                  }
                }
              }
              if (pending.deepLinks?.length) {
                const lastLink = pending.deepLinks[pending.deepLinks.length - 1];
                if (lastLink) handleDeepLink(lastLink);
              }
            })
            .catch(() => {});

          const u2 = await listen<ComputerUseLiveState>('desktop://computer-use-state', (ev) => {
            if (!ev.payload) return;
            if (ev.payload.action === 'stopped') {
              setComputerUseLive(null);
              setComputerUseDismissed(false);
              const agentState = useAgentStore.getState();
              const sid = agentState.activeSessionId;
              if (sid && agentState.sessionState?.running && clientRef.current) {
                void clientRef.current.call('session.stop', { s: sid }).catch(() => {});
              }
              return;
            }
            if (ev.payload.action === 'idle') {
              // Keep the pill visible between individual actions during a Computer Use run.
              setComputerUseLive((prev) =>
                prev ? { ...prev, active: false, detail: ev.payload.detail || prev.detail } : prev,
              );
              return;
            }
            if (!ev.payload.active && !ev.payload.paused && ev.payload.action !== 'resumed') {
              return;
            }
            setComputerUseLive((prev) => {
              const becamePaused = ev.payload.paused && !prev?.paused;
              const becameStarted = !prev && ev.payload.active;
              if (becamePaused || becameStarted) setComputerUseDismissed(false);
              return ev.payload;
            });
          });
          if (disposed) {
            u2();
            return;
          }
          unlistenCu = u2;
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      bridgeGen += 1;
      if (deltaRaf) {
        window.cancelAnimationFrame(deltaRaf);
        pendingDeltas = [];
      }
      unlistenCwd?.();
      unlistenDeepLink?.();
      unlistenCu?.();
      client.close();
    };
  }, []);

  useEffect(() => {
    if (connState !== 'connected' || !clientRef.current) return;
    const t = window.setTimeout(() => {
      if (clientRef.current) {
        void refreshListAndStatus(clientRef.current, search);
      }
    }, 180);
    return () => window.clearTimeout(t);
  }, [search, activeProjectId, connState, refreshListAndStatus]);

  const startNewHome = async () => {
    if (mode === 'chat') {
      clearActiveChat();
      setScreen('workspace');
      return;
    }
    if (activeSessionId && clientRef.current) {
      await clientRef.current.call('session.detach', { s: activeSessionId }).catch(() => {});
    }
    clearSession();
    try {
      setDefaultEffort(localStorage.getItem('devx.chatEffort') || null);
    } catch {}
    setScreen('workspace');
  };

  const registerHomeAddFiles = useCallback(
    (fn: ((files: FileList | File[]) => Promise<void>) | null) => {
      addHomeFilesRef.current = fn;
    },
    [],
  );

  const registerHomeAddDiskFiles = useCallback((fn: ((files: DiskFileRef[]) => void) | null) => {
    addHomeDiskFilesRef.current = fn;
  }, []);

  const submitHomeComposer = async (rawText: string, atts: DraftAttachment[]) => {
    const text = rawText.trim();
    if ((!text && atts.length === 0) || sendingHome) return;
    if (connState !== 'connected' || !clientRef.current) return;

    if (mode === 'chat' && atts.some((a) => a.diskPath)) {
      setChatErrorBanner(
        tr(
          lang,
          'Файлы больше 64 МБ нельзя отправить напрямую в чат — используйте режим Агента или загрузите файл в Библиотеку / Пространство.',
        ),
      );
      return;
    }

    setSendingHome(true);
    try {
      if (mode === 'chat') {
        const created = await clientRef.current.call<{ chat: ChatRecord }>('chat.create', {
          projectId: activeProjectId,
          ...(defaultEffort ? { reasoningEffort: defaultEffort } : {}),
        });
        const chatId = created.chat.id;
        loadChatPayload({
          chat: created.chat,
          messages: [],
          attachments: [],
          activePath: [],
          siblingsMap: {},
        });
        switchWorkspaceMode('chat');
        setScreen('workspace');
        const { tempUserId, tempAssistantId } = useChatStore
          .getState()
          .enqueueOptimisticTurn(chatId, text);
        try {
          const sent = await clientRef.current.call<{
            userMessage?: MessageRecord;
            assistantMessage?: MessageRecord;
          }>('chat.send', {
            chatId,
            text,
            webSearch: webSearchEnabled,
            tools: true,
            terminal: localStorage.getItem('devx.cap.terminal') !== '0',
            attachments: atts.map((a) => ({
              name: a.name,
              mime: a.mime,
              dataBase64: a.dataBase64,
            })),
            userName: nickname.trim(),
          });
          useChatStore
            .getState()
            .reconcileSentTurn(
              chatId,
              tempUserId,
              tempAssistantId,
              sent?.userMessage,
              sent?.assistantMessage,
            );
          if (atts.length > 0) {
            void clientRef.current
              .call<ChatFullPayload>('chat.get', { chatId })
              .then((payload) => loadChatPayload(payload))
              .catch(() => {});
          }
          void refreshChatLists(clientRef.current);
        } catch (sendErr) {
          useChatStore.getState().rollbackOptimisticTurn(chatId, tempUserId, tempAssistantId);
          throw sendErr;
        }
      } else {
        await openSession({
          cwd: homeCwd || undefined,
          plan: agentPlanMode,
          initialPrompt: text,
          initialFiles: atts,
        });
      }
    } catch (err: any) {
      if (mode === 'chat') setChatErrorBanner(err?.message || tr(lang, 'Не удалось создать чат'));
      else setErrorBanner(err?.message || tr(lang, 'Не удалось запустить агента'));
    } finally {
      setSendingHome(false);
    }
  };

  const updateDefaultEffort = useCallback((level: string | null) => {
    setDefaultEffort(level);
    try {
      if (level) localStorage.setItem('devx.chatEffort', level);
      else localStorage.removeItem('devx.chatEffort');
    } catch {}
  }, []);

  const updateDefaultModel = useCallback(
    async (model: string, provider?: string) => {
      const client = clientRef.current;
      if (!client || !model) return;
      const patch: Record<string, string> = { model };
      if (provider) patch.provider = provider;
      try {
        await client.call('settings.patch', { patch });
        setDefaultModel(model);
        if (provider) {
          setDefaultProvider(provider);
          const provRes = await client.call<{ providers: any[] }>('providers.list').catch(() => null);
          if (Array.isArray(provRes?.providers)) setProviders(provRes.providers);
        }
      } catch (err: any) {
        setErrorBanner(err?.message ?? tr(lang, 'Не удалось сохранить выбранную модель'));
      }
    },
    [setErrorBanner, setProviders],
  );

  const updateAgentDefaultModel = useCallback((model: string, provider?: string) => {
    if (!model) return;
    setAgentDefaultModel(model);
    try {
      localStorage.setItem('devx.agentDefaultModel', model);
      if (provider) {
        setAgentDefaultProvider(provider);
        localStorage.setItem('devx.agentDefaultProvider', provider);
      }
    } catch {}
  }, []);

  const openSettingsAt = useCallback((sec?: SettingsSectionId) => {
    if (settingsCloseTimerRef.current !== null) {
      window.clearTimeout(settingsCloseTimerRef.current);
      settingsCloseTimerRef.current = null;
    }
    const target = sec ?? lastSettingsSectionRef.current;
    lastSettingsSectionRef.current = target;
    setSettingsSection(target);
    try {
      localStorage.setItem('devx.settingsSection', target);
    } catch {}
    setSettingsPhase('open');
  }, []);

  const closeSettings = useCallback(() => {
    if (settingsPhase !== 'open') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setSettingsPhase('closed');
      return;
    }
    setSettingsPhase('leaving');
    if (settingsCloseTimerRef.current !== null) {
      window.clearTimeout(settingsCloseTimerRef.current);
    }
    settingsCloseTimerRef.current = window.setTimeout(() => {
      settingsCloseTimerRef.current = null;
      setSettingsPhase('closed');
    }, 220);
  }, [settingsPhase]);

  useEffect(() => {
    if (!chatMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest('.devx-chat-menu-popup')) {
        setChatMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChatMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [chatMenu]);

  const toggleSelectChat = (id: string) => {
    setSelectedChatIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectSession = (id: string) => {
    setSelectedSessionIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const animateAndRemoveChats = useCallback(
    async (ids: string[], action: 'archive' | 'delete') => {
      const client = clientRef.current;
      if (!client || ids.length === 0) return;
      setExitingChatIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.add(id);
        return next;
      });
      await new Promise<void>((resolve) => window.setTimeout(resolve, 210));
      const succeededIds: string[] = [];
      let firstErr: string | null = null;
      for (const id of ids) {
        try {
          if (action === 'archive') {
            await client.call('chat.update', { chatId: id, archived: true });
          } else {
            await client.call('chat.delete', { chatId: id });
          }
          succeededIds.push(id);
        } catch (err: any) {
          if (!firstErr) firstErr = err?.message ? String(err.message) : null;
        }
      }
      if (succeededIds.length > 0) {
        removeChatsByIds(succeededIds);
      }
      setExitingChatIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      if (succeededIds.length < ids.length) {
        setChatErrorBanner(
          firstErr ||
            (action === 'delete' ? tr(lang, 'Не удалось удалить чат') : tr(lang, 'Не удалось переместить в архив')),
        );
      }
      await refreshListsLatestRef.current(client);
    },
    [lang, removeChatsByIds, setChatErrorBanner],
  );

  const animateAndRemoveSessions = useCallback(
    async (ids: string[]) => {
      const client = clientRef.current;
      if (!client || ids.length === 0) return;
      const currentActive = useAgentStore.getState().activeSessionId;
      for (const id of ids) {
        try {
          await client.call('session.delete', { id });
        } catch {}
      }
      if (currentActive && ids.includes(currentActive)) {
        useAgentStore.getState().clearSession();
      }
      await refreshListAndStatus(client);
    },
    [refreshListAndStatus],
  );

  const batchArchiveSelected = async () => {
    const ids = Array.from(selectedChatIds);
    if (ids.length === 0) return;
    setSelectMode(false);
    setSelectedChatIds(new Set());
    await animateAndRemoveChats(ids, 'archive');
  };

  const batchDeleteSelected = () => {
    if (mode === 'agent') {
      const ids = Array.from(selectedSessionIds);
      if (ids.length === 0) return;
      const single = ids.length === 1 ? sessions.find((s) => s.id === ids[0]) : undefined;
      setDeleteConfirmKind('session');
      setDeleteConfirm({
        ids,
        title: single?.title || undefined,
        permanent: true,
      });
      return;
    }
    const ids = Array.from(selectedChatIds);
    if (ids.length === 0) return;
    const single = ids.length === 1 ? sidebarChats.find((c) => c.id === ids[0]) : undefined;
    setDeleteConfirmKind('chat');
    setDeleteConfirm({
      ids,
      title: single?.title || undefined,
    });
  };

  const confirmDeleteChats = useCallback(
    (ids: string[]) => {
      setDeleteConfirm(null);
      setSelectMode(false);
      if (deleteConfirmKind === 'session') {
        setSelectedSessionIds(new Set());
        void animateAndRemoveSessions(ids);
      } else {
        setSelectedChatIds(new Set());
        void animateAndRemoveChats(ids, 'delete');
      }
    },
    [animateAndRemoveChats, animateAndRemoveSessions, deleteConfirmKind],
  );

  const submitRenameChat = async () => {
    const client = clientRef.current;
    if (!client || !renameTarget || !renameDraft.trim()) return;
    const title = renameDraft.trim();
    if (renameTarget.kind === 'session') {
      await client.call('session.rename', { id: renameTarget.id, title }).catch(() => {});
      setRenameTarget(null);
      void refreshListAndStatus(client);
      return;
    }
    await client.call('chat.update', { chatId: renameTarget.id, title }).catch(() => {});
    setRenameTarget(null);
    void refreshChatLists(client);
  };

  const openChatMenuAt = (chat: ChatListItem, x: number, y: number) => {
    const clampedX = Math.min(x, window.innerWidth - 256);
    const clampedY = Math.min(y, window.innerHeight - 310);
    setChatMenu({ kind: 'chat', chat, x: Math.max(8, clampedX), y: Math.max(8, clampedY), page: 'main' });
  };

  const openSessionMenuAt = (session: SessionListItem, x: number, y: number) => {
    const clampedX = Math.min(x, window.innerWidth - 256);
    const clampedY = Math.min(y, window.innerHeight - 210);
    setChatMenu({ kind: 'session', session, x: Math.max(8, clampedX), y: Math.max(8, clampedY) });
  };

  useEffect(() => {
    if (settingsPhase !== 'open') return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (document.querySelector('.devx-modal-backdrop')) return;
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      ev.preventDefault();
      closeSettings();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsPhase, closeSettings]);

  const projectById = useMemo(
    () => new Map<string, ProjectRecord>(projects.map((p) => [p.id, p])),
    [projects],
  );
  const notebookById = useMemo(
    () => new Map<string, NotebookListItem>(notebooks.map((nb) => [nb.id, nb])),
    [notebooks],
  );
  const selectedProject = useMemo(
    () => (activeProjectId ? projectById.get(activeProjectId) ?? null : null),
    [activeProjectId, projectById],
  );
  const sidebarChats = useMemo(
    () =>
      selectedProject
        ? chats.filter((c) => c.spaceId === selectedProject.id)
        : chats.filter(
            (c) => !c.spaceId || (!projectById.has(c.spaceId) && !notebookById.has(c.spaceId)),
          ),
    [chats, selectedProject, projectById, notebookById],
  );

  const statusDotClass = (item: SessionListItem) => {
    if (item.running) return 'running';
    if (item.status === 'ask') return 'ask';
    if (item.status === 'error') return 'error';
    if (item.status === 'unread') return 'unread';
    return '';
  };

  const displayNickname = nickname.trim() || tr(lang, 'Профиль');
  const isChatAwaiting = mode === 'chat' && screen === 'workspace' && (sendingHome || isChatStreamAwaiting);
  const isAgentAwaiting = mode === 'agent' && screen === 'workspace' && (sendingHome || isAgentStreamAwaiting);
  const isHomeAmbient =
    screen === 'workspace' &&
    ((mode === 'chat' && !hasChatMessages) || (mode === 'agent' && !activeSessionId));
  const isIdleCosmos = useIdleDetector(
    IDLE_COSMOS_TIMEOUT_MS,
    idleCosmosEnabled && screen === 'workspace' && !welcomeShown && settingsPhase !== 'open' && !projectModalOpen,
  );

  const isBackdropHome =
    screen !== 'workspace'
      ? false
      : mode === 'chat'
        ? !activeChatId || !hasChatMessages
        : !activeSessionId || !hasAgentContent;

  const widgetViewContext: WidgetViewContext =
    settingsPhase === 'open'
      ? 'settings'
      : mode === 'agent'
        ? 'agent'
        : !activeChatId || !hasChatMessages
          ? 'home'
          : 'chat';

  useEffect(() => {
    useStandaloneWidgetStore.getState().setActiveContext(widgetViewContext);
  }, [widgetViewContext]);

  const mainContent = (
    <div className="devx-app-layers">
      <div
        className={`devx-shell ${settingsPhase === 'open' ? 'settings-behind' : ''}${isIdleCosmos ? ' is-idle-cosmos' : ''}`}
        aria-hidden={settingsPhase === 'open'}
      >
      <aside
        className={`devx-sidebar${sidebarCollapsed ? ' collapsed' : ''}${sidebarMotion !== 'idle' ? ` is-${sidebarMotion}` : ''}`}
      >
        <div className="devx-sidebar-inner">
          <div className="devx-sidebar-top">
            <span className="devx-logo-word" aria-hidden={sidebarCollapsed}>DevX</span>
            <div className="devx-sidebar-toggle-slot">
              <button
                type="button"
                className="devx-icon-btn devx-sidebar-toggle"
                onClick={toggleSidebar}
                title={sidebarCollapsed ? tr(lang, 'Развернуть панель') : tr(lang, 'Свернуть панель')}
                aria-label={sidebarCollapsed ? tr(lang, 'Развернуть панель') : tr(lang, 'Свернуть панель')}
                aria-expanded={!sidebarCollapsed}
              >
                <span className="devx-sidebar-toggle-icons" aria-hidden="true">
                  <span className="devx-toggle-ico collapse-ico">
                    <IconLayoutSidebarLeftCollapse size={19} stroke={1.65} />
                  </span>
                  <span className="devx-toggle-ico logo-ico">
                    <svg viewBox="52 40 172 172" width={24} height={24} fill="none">
                      <path
                        d="M141.5,144.5 A38.5,38.5 0 1 1 64.5,144.5 A38.5,38.5 0 1 1 141.5,144.5 Z"
                        stroke="var(--devx-text)"
                        strokeWidth={18}
                        strokeLinejoin="round"
                      />
                      <path
                        d="M141.5,65 L141.5,183"
                        stroke="var(--devx-text)"
                        strokeWidth={18}
                        strokeLinecap="round"
                      />
                      <path
                        d="M170,141 L212,183 M212,141 L170,183"
                        stroke="var(--devx-text-secondary)"
                        strokeWidth={17}
                        strokeLinecap="round"
                      />
                    </svg>
                  </span>
                  <span className="devx-toggle-ico expand-ico">
                    <IconLayoutSidebarLeftExpand size={19} stroke={1.65} />
                  </span>
                </span>
              </button>
            </div>
          </div>

          <nav className="devx-sidebar-nav">
            <button
              type="button"
              className={`devx-nav-row ${
                screen === 'workspace' &&
                (mode === 'chat' ? !activeChatId : !activeSessionId)
                  ? 'active'
                  : ''
              }`}
              style={{ '--nav-i': 0 } as CSSProperties}
              onClick={() => void startNewHome()}
              title={mode === 'chat' ? s.newChat : s.newAgentSession}
            >
              <span className="devx-nav-icon">
                <IconMessagePlus size={18} stroke={1.65} />
              </span>
              <span className="devx-nav-label" aria-hidden={sidebarCollapsed}>
                {mode === 'chat' ? s.newChat : s.newAgentSession}
              </span>
            </button>

            <button
              type="button"
              className={`devx-nav-row ${searchOpen ? 'active' : ''}`}
              style={{ '--nav-i': 1 } as CSSProperties}
              onClick={() => setSearchOpen(true)}
              title={tr(lang, 'Поиск')}
            >
              <span className="devx-nav-icon">
                <IconMessageSearch size={18} stroke={1.65} />
              </span>
              <span className="devx-nav-label" aria-hidden={sidebarCollapsed}>
                {tr(lang, 'Поиск')}
              </span>
            </button>

            <div
              className={`devx-nav-collapsible${mode === 'agent' ? ' collapsed' : ''}`}
              aria-hidden={mode === 'agent'}
            >
              <div className="devx-nav-collapsible-inner">
                <button
                  type="button"
                  className={`devx-nav-row ${screen === 'projects' ? 'active' : ''}`}
                  style={{ '--nav-i': 2 } as CSSProperties}
                  tabIndex={mode === 'agent' ? -1 : 0}
                  onClick={() => setScreen('projects')}
                  title={tr(lang, 'Проекты')}
                >
                  <span className="devx-nav-icon">
                    <IconFolder size={18} stroke={1.65} />
                  </span>
                  <span className="devx-nav-label" aria-hidden={sidebarCollapsed}>
                    {tr(lang, 'Проекты')}
                  </span>
                </button>

                <button
                  type="button"
                  className={`devx-nav-row ${screen === 'notebooks' ? 'active' : ''}`}
                  style={{ '--nav-i': 3 } as CSSProperties}
                  tabIndex={mode === 'agent' ? -1 : 0}
                  onClick={() => setScreen('notebooks')}
                  title={tr(lang, 'Блокноты')}
                >
                  <span className="devx-nav-icon">
                    <IconVocabulary size={18} stroke={1.65} />
                  </span>
                  <span className="devx-nav-label" aria-hidden={sidebarCollapsed}>
                    {tr(lang, 'Блокноты')}
                  </span>
                </button>
              </div>
            </div>

            <button
              type="button"
              className={`devx-nav-row ${screen === 'library' ? 'active' : ''}`}
              style={{ '--nav-i': 4 } as CSSProperties}
              onClick={() => setScreen('library')}
              title={tr(lang, 'Библиотека')}
            >
              <span className="devx-nav-icon">
                <IconBook2 size={18} stroke={1.65} />
              </span>
              <span className="devx-nav-label" aria-hidden={sidebarCollapsed}>
                {tr(lang, 'Библиотека')}
              </span>
            </button>

            <button
              type="button"
              className="devx-nav-row"
              style={{ '--nav-i': 5 } as CSSProperties}
              onClick={() => openSettingsAt('skills')}
              title={tr(lang, 'Навыки')}
            >
              <span className="devx-nav-icon">
                <IconBolt size={18} stroke={1.65} />
              </span>
              <span className="devx-nav-label" aria-hidden={sidebarCollapsed}>
                {tr(lang, 'Навыки')}
              </span>
            </button>

            <button
              type="button"
              className={`devx-nav-row ${screen === 'mcp' ? 'active' : ''}`}
              style={{ '--nav-i': 6 } as CSSProperties}
              onClick={() => setScreen('mcp')}
              title="MCP"
            >
              <span className="devx-nav-icon">
                <IconPlug size={18} stroke={1.65} />
              </span>
              <span className="devx-nav-label" aria-hidden={sidebarCollapsed}>
                MCP
              </span>
            </button>
          </nav>

          <div className="devx-sidebar-rail-divider" aria-hidden="true" />

          <div className="devx-sidebar-stage-wrap">
            <button
              type="button"
              className="devx-sidebar-rail-expand"
              onClick={() => {
                if (sidebarCollapsed) toggleSidebar();
              }}
              title={tr(lang, 'Развернуть панель')}
              aria-label={tr(lang, 'Развернуть панель')}
              aria-hidden={!sidebarCollapsed}
              tabIndex={sidebarCollapsed ? 0 : -1}
            />
            <div className="devx-sidebar-body-stage" aria-hidden={sidebarCollapsed}>
            <div key={mode} className="devx-sidebar-mode-body">
              {mode === 'chat' ? (
                <>
                  <div className="devx-sidebar-section">
                    {selectedProject ? `${tr(lang, 'Чаты')} · ${selectedProject.name}` : tr(lang, 'Чаты')}
                  </div>
                  <div className="devx-session-list">
                    {sidebarChats.length === 0 ? (
                      <div className="devx-session-empty">
                        {connState === 'connected' ? tr(lang, 'Чатов пока нет') : tr(lang, 'Ожидание подключения…')}
                      </div>
                    ) : (
                      <AnimatedSidebarChatList
                        items={sidebarChats}
                        scopeKey={selectedProject?.id ?? '__main__'}
                        listLoaded={chatListLoaded}
                        exitingIds={exitingChatIds}
                        renderItem={(item) => {
                          const proj = item.spaceId ? projectById.get(item.spaceId) : null;
                          const checked = selectedChatIds.has(item.id);
                          const isActive = activeChatId === item.id && screen === 'workspace';
                          const isMenuOpen = chatMenu?.kind === 'chat' && chatMenu.chat.id === item.id;
                          return (
                            <button
                              type="button"
                              className={`devx-chat-row${isActive ? ' active' : ''}${selectMode && checked ? ' selected' : ''}${isMenuOpen ? ' menu-open' : ''}`}
                              tabIndex={sidebarCollapsed ? -1 : 0}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                openChatMenuAt(item, e.clientX, e.clientY);
                              }}
                              onClick={() => {
                                if (selectMode) {
                                  toggleSelectChat(item.id);
                                } else {
                                  void openChat(item.id);
                                }
                              }}
                            >
                              {selectMode && (
                                <span className={`devx-select-dot${checked ? ' checked' : ''}`}>
                                  {checked && <IconCheck size={12} stroke={2.4} />}
                                </span>
                              )}
                              {item.pinned ? (
                                <IconPin size={13} className="devx-chat-pin-icon" />
                              ) : proj ? (
                                <span
                                  className="devx-project-dot"
                                  style={{ background: proj.look?.color || '#3b82f6' }}
                                />
                              ) : null}
                              <AnimatedChatTitle
                                title={item.title || s.newChat}
                                naming={Boolean(item.naming)}
                              />
                            </button>
                          );
                        }}
                      />
                    )}
                  </div>
                </>
              ) : (
                (() => {
                  const renderSessionRow = (item: SessionListItem) => {
                    const dot = statusDotClass(item);
                    const checked = selectedSessionIds.has(item.id);
                    const isActive = activeSessionId === item.id && screen === 'workspace';
                    const isMenuOpen = chatMenu?.kind === 'session' && chatMenu.session.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`devx-chat-row${isActive ? ' active' : ''}${selectMode && checked ? ' selected' : ''}${isMenuOpen ? ' menu-open' : ''}`}
                        tabIndex={sidebarCollapsed ? -1 : 0}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          openSessionMenuAt(item, e.clientX, e.clientY);
                        }}
                        onClick={() => {
                          if (selectMode) {
                            toggleSelectSession(item.id);
                          } else {
                            void openSession({ id: item.id, cwd: item.cwd ?? undefined });
                          }
                        }}
                      >
                        {selectMode && (
                          <span className={`devx-select-dot${checked ? ' checked' : ''}`}>
                            {checked && <IconCheck size={12} stroke={2.4} />}
                          </span>
                        )}
                        {item.pinned && <IconPin size={13} className="devx-chat-pin-icon" />}
                        {dot === 'running' ? (
                          <PlanStepDots size={12} className="devx-sess-running-dots" />
                        ) : dot ? (
                          <span className={`devx-sess-dot ${dot}`} />
                        ) : null}
                        <span className="devx-chat-row-title">{item.title || tr(lang, 'Без названия')}</span>
                      </button>
                    );
                  };

                  const grouped = groupSessionsByProject(
                    sessions,
                    {
                      aliases: agentProjectAliases,
                      pinned: agentProjectPinned,
                      hidden: agentProjectHidden,
                      showHidden: agentShowHidden,
                    },
                    homeDir,
                  );

                  const handleOpenFolder = (folderPath: string) => {
                    if (!isTauriRuntime()) return;
                    void invoke('open_folder_path', { path: folderPath }).catch(() => {});
                  };

                  const handleNewProjectChat = (folderPath: string | null) => {
                    if (folderPath) setHomeCwd(folderPath);
                    void startNewHome();
                    window.requestAnimationFrame(() => {
                      const el = document.querySelector<HTMLTextAreaElement>('.devx-composer-shell.home textarea');
                      el?.focus();
                    });
                  };

                  return (
                    <>
                      <div className="devx-sidebar-section devx-sidebar-section-row">
                        <span>
                          {agentGroupMode === 'projects'
                            ? tr(lang, 'Проекты')
                            : tr(lang, 'Недавние')}
                        </span>
                        <button
                          type="button"
                          className="devx-sidebar-mode-toggle"
                          title={
                            agentGroupMode === 'projects'
                              ? tr(lang, 'Показать списком')
                              : tr(lang, 'Сгруппировать по проектам')
                          }
                          aria-label={
                            agentGroupMode === 'projects'
                              ? tr(lang, 'Показать списком')
                              : tr(lang, 'Сгруппировать по проектам')
                          }
                          onClick={() =>
                            setAgentGroupMode(agentGroupMode === 'projects' ? 'recent' : 'projects')
                          }
                        >
                          {agentGroupMode === 'projects' ? (
                            <IconList size={14} stroke={1.8} />
                          ) : (
                            <IconFolders size={14} stroke={1.8} />
                          )}
                        </button>
                      </div>
                      <div className="devx-session-list">
                        {sessions.length === 0 ? (
                          <div className="devx-session-empty">
                            {connState === 'connected' ? tr(lang, 'Диалогов пока нет') : tr(lang, 'Ожидание подключения…')}
                          </div>
                        ) : agentGroupMode === 'projects' ? (
                          <AgentProjectsSidebar
                            groups={grouped.groups}
                            hiddenCount={grouped.hiddenCount}
                            activeSessionId={activeSessionId}
                            renderSessionRow={renderSessionRow}
                            onNewChat={handleNewProjectChat}
                            onOpenProject={(p) => {
                              setActiveAgentProject(p);
                              setScreen('agentProject');
                            }}
                            onOpenFolder={handleOpenFolder}
                            onSelectGroupSessions={(ids) => {
                              setSelectMode(true);
                              setSelectedSessionIds(new Set(ids));
                            }}
                            onDeleteGroupSessions={(groupName, ids) => {
                              setDeleteConfirmKind('session');
                              setDeleteConfirm({
                                ids,
                                title: `${groupName} (${ids.length})`,
                                permanent: true,
                              });
                            }}
                            lang={lang}
                          />
                        ) : (
                          sessions.map((item) => renderSessionRow(item))
                        )}
                      </div>
                    </>
                  );
                })()
              )}
            </div>
          </div>
          </div>

          <div className="devx-sidebar-bottom">
            <WorkspaceHudLayer
              slot="sidebar-footer"
              metrics={{
                mode,
                modelName: mode === 'agent' ? agentDefaultModel || defaultModel : chatDefaultModel,
                messageCount: mode === 'agent' ? sessions.length : chats.length,
              }}
            />
            {selectMode ? (
              <div className="devx-sidebar-selection-slot" aria-hidden={sidebarCollapsed}>
                <div className="devx-selection-bar">
                  <div className="devx-selection-pill">
                    <span className="devx-selection-count">
                      {(mode === 'agent' ? selectedSessionIds.size : selectedChatIds.size) === 0
                        ? tr(lang, 'Выберите')
                        : tr(lang, 'Выбрано: {0}', mode === 'agent' ? selectedSessionIds.size : selectedChatIds.size)}
                    </span>
                    <button
                      type="button"
                      className="devx-link-btn devx-selection-toggle"
                      tabIndex={sidebarCollapsed ? -1 : 0}
                      onClick={() => {
                        if (mode === 'agent') {
                          if (selectedSessionIds.size === sessions.length && sessions.length > 0) {
                            setSelectedSessionIds(new Set());
                          } else {
                            setSelectedSessionIds(new Set(sessions.map((sess) => sess.id)));
                          }
                        } else if (selectedChatIds.size === sidebarChats.length && sidebarChats.length > 0) {
                          setSelectedChatIds(new Set());
                        } else {
                          setSelectedChatIds(new Set(sidebarChats.map((c) => c.id)));
                        }
                      }}
                    >
                      {(mode === 'agent'
                        ? selectedSessionIds.size === sessions.length && sessions.length > 0
                        : selectedChatIds.size === sidebarChats.length && sidebarChats.length > 0)
                        ? tr(lang, 'Снять')
                        : tr(lang, 'Все')}
                    </button>
                  </div>
                  <div className="devx-selection-actions">
                    <button
                      type="button"
                      className="devx-round-action"
                      title={tr(lang, 'Отмена')}
                      aria-label={tr(lang, 'Отмена')}
                      tabIndex={sidebarCollapsed ? -1 : 0}
                      onClick={() => {
                        setSelectMode(false);
                        setSelectedChatIds(new Set());
                        setSelectedSessionIds(new Set());
                      }}
                    >
                      <IconX size={18} stroke={1.9} />
                    </button>
                    {mode === 'chat' && (
                      <button
                        type="button"
                        className="devx-round-action"
                        disabled={selectedChatIds.size === 0}
                        title={tr(lang, 'В архив')}
                        aria-label={tr(lang, 'В архив')}
                        tabIndex={sidebarCollapsed ? -1 : 0}
                        onClick={() => void batchArchiveSelected()}
                      >
                        <IconArchive size={17} stroke={1.85} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="devx-round-action"
                      disabled={(mode === 'agent' ? selectedSessionIds.size : selectedChatIds.size) === 0}
                      title={tr(lang, 'Удалить')}
                      aria-label={tr(lang, 'Удалить')}
                      tabIndex={sidebarCollapsed ? -1 : 0}
                      style={{
                        color:
                          (mode === 'agent' ? selectedSessionIds.size : selectedChatIds.size) > 0
                            ? 'var(--devx-danger)'
                            : undefined,
                      }}
                      onClick={() => batchDeleteSelected()}
                    >
                      <IconMessageOff size={17} stroke={1.85} />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="devx-sidebar-profile-btn"
                aria-hidden={sidebarCollapsed}
                tabIndex={sidebarCollapsed ? -1 : 0}
                onClick={() => openSettingsAt('profile')}
                title={displayNickname}
              >
                <span>{displayNickname}</span>
              </button>
            )}
            <div className={`devx-sidebar-settings-slot${selectMode && !sidebarCollapsed ? ' hidden-by-select' : ''}`}>
              <button
                type="button"
                className="devx-round-action devx-sidebar-settings-btn"
                onClick={() => openSettingsAt()}
                title={s.settings}
                aria-label={s.settings}
              >
                <IconSettings2 size={20} stroke={1.8} />
              </button>
            </div>
          </div>
        </div>
      </aside>

      <main className="devx-main">
        {screen === 'workspace' && <WorkspaceBackdrop isHome={isBackdropHome} />}
        <StandaloneWidgetsLayer anchor="workspace" viewContext={widgetViewContext} />
        <ChatAuroraGlow
          active={welcomeGlow || isChatAwaiting || isAgentAwaiting}
          ambient={isHomeAmbient}
          mode={mode}
        />
        <IdleCosmosCanvas active={isIdleCosmos} />
        {connState === 'error' && (
          <div className="devx-conn-strip">
            <span>{s.coreDisconnected} ({connDetail || tr(lang, 'проверка…')})</span>
            <button
              type="button"
              className="devx-link-btn"
              onClick={() => void clientRef.current?.connect()}
            >
              {tr(lang, 'Переподключить')}
            </button>
          </div>
        )}

        {(() => {
          const isHomeScreen =
            screen === 'workspace' &&
            (mode === 'chat' ? !activeChatId : !activeSessionId);
          const openActiveChatSpace =
            screen === 'workspace' && mode === 'chat' && activeChat?.spaceId
              ? () => {
                  const sid = activeChat.spaceId!;
                  const kind = String(activeChat.spaceKind ?? '').toLowerCase();
                  const isNotebook =
                    kind === 'notebook' ||
                    kind === 'study' ||
                    notebooks.some((n) => n.id === sid);
                  const isProject =
                    kind === 'project' ||
                    (!isNotebook && projects.some((p) => p.id === sid));
                  if (isNotebook) {
                    setScreen('notebooks');
                    if (clientRef.current) {
                      void clientRef.current
                        .call<NotebookFullData>('notebook.get', { notebookId: sid })
                        .then((data) => setActiveNotebookData(data))
                        .catch(() => {});
                    }
                  } else if (isProject) {
                    setActiveProjectId(sid);
                    setRequestedProjectId(sid);
                    setScreen('projects');
                  }
                }
              : undefined;
          return (
            <header className="devx-minimal-topbar floating">
              <div className="devx-topbar-left">
                {openActiveChatSpace && (
                  <button
                    type="button"
                    className="devx-topbar-back-btn"
                    onClick={openActiveChatSpace}
                    title={tr(lang, 'Назад')}
                    aria-label={tr(lang, 'Назад')}
                  >
                    <IconArrowLeft size={16} stroke={1.85} />
                    <span>{tr(lang, 'Назад')}</span>
                  </button>
                )}
                <div
                  className={`devx-mode-pills${isHomeScreen ? '' : ' hidden'}`}
                  role="tablist"
                  aria-hidden={!isHomeScreen}
                >
                  <span className="devx-mode-pill-thumb" data-mode={mode} aria-hidden="true" />
                  <button
                    type="button"
                    role="tab"
                    tabIndex={isHomeScreen ? 0 : -1}
                    aria-selected={mode === 'chat'}
                    className={`devx-top-pill ${mode === 'chat' ? 'active' : ''}`}
                    onClick={() => {
                      switchWorkspaceMode('chat');
                      setScreen('workspace');
                    }}
                  >
                    <IconMessageCircle size={15} stroke={1.75} />
                    <span>{s.chatMode}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    tabIndex={isHomeScreen ? 0 : -1}
                    aria-selected={mode === 'agent'}
                    className={`devx-top-pill ${mode === 'agent' ? 'active' : ''}`}
                    onClick={() => {
                      switchWorkspaceMode('agent');
                      setScreen('workspace');
                    }}
                  >
                    <IconTerminal2 size={15} stroke={1.75} />
                    <span>{s.agentMode}</span>
                    {sessions.some((x) => x.running) && <PlanStepDots size={12} className="devx-sess-running-dots" />}
                  </button>
                </div>
              </div>

              <div className="devx-topbar-actions">
                {screen === 'workspace' && mode === 'chat' && activeChat?.spaceName && (() => {
                  const mId = activeChat.model?.model || chatDefaultModel;
                  const pId = activeChat.model?.provider || chatDefaultProvider;
                  const pList = pId ? modelsByProvider[pId] : undefined;
                  const hit =
                    pList?.find((m) => m.id === mId) ??
                    allModels.find((m) => m.id === mId) ??
                    Object.values(modelsByProvider).flat().find((m) => m.id === mId);
                  const modelLimit = hit?.context && hit.context > 0 ? hit.context : null;
                  return (
                    <ChatContextPopover
                      spaceName={activeChat.spaceName}
                      chat={activeChat}
                      messages={activePath}
                      attachmentsById={activeAttachmentsById}
                      modelLimit={modelLimit}
                      onOpenSpace={openActiveChatSpace}
                    />
                  );
                })()}
              </div>
            </header>
          );
        })()}

        {(() => {
          const activeId = mode === 'chat' ? activeChatId : activeSessionId;
          const stageKey =
            screen === 'workspace'
              ? activeId
                ? `workspace:${mode}:${activeId}`
                : 'workspace:home'
              : screen;
          return (
            <div key={stageKey} className={`devx-mode-stage ${modeDir}`}>
              {screen === 'projects' ? (
          <ProjectsView
            client={clientRef.current}
            connected={connState === 'connected'}
            projects={projects}
            chats={chats}
            onRefreshList={() => {
              if (clientRef.current) void refreshChatLists(clientRef.current);
            }}
            onOpenChat={(chatId) => void openChat(chatId)}
            onStartProjectChat={(projectId, initialPrompt) =>
              void startProjectChat(projectId, initialPrompt)
            }
            onEditProject={(proj) => {
              setEditingProject(proj);
              setProjectModalOpen(true);
            }}
            onCreateProject={() => {
              setEditingProject(null);
              setProjectModalOpen(true);
            }}
            requestedProjectId={requestedProjectId}
            onRequestedProjectHandled={() => setRequestedProjectId(null)}
          />
        ) : screen === 'notebooks' ? (
          <NotebooksView
            client={clientRef.current}
            connected={connState === 'connected'}
            chats={chats}
            onRefreshList={() => {
              if (clientRef.current) void refreshChatLists(clientRef.current);
            }}
            onStartNotebookChat={(notebookId, initialPrompt) =>
              void startNotebookChat(notebookId, initialPrompt)
            }
            onOpenChat={(chatId) => void openChat(chatId)}
          />
        ) : screen === 'agentProject' && activeAgentProject ? (
          <AgentProjectPage
            client={clientRef.current}
            path={activeAgentProject}
            sessions={sessions.filter((sess) => {
              const norm = projectPathKey(sess.cwd || '');
              const target = projectPathKey(activeAgentProject);
              return norm !== '' && norm === target;
            })}
            onOpenSession={(id, cwd) => {
              setScreen('workspace');
              void openSession({ id, cwd });
            }}
            onStartChat={(projPath, text) => {
              setHomeCwd(projPath);
              setScreen('workspace');
              void openSession({ cwd: projPath, plan: agentPlanMode, initialPrompt: text });
            }}
            onNewChat={(projPath) => {
              setHomeCwd(projPath);
              void startNewHome();
              window.requestAnimationFrame(() => {
                const el = document.querySelector<HTMLTextAreaElement>('.devx-composer-shell.home textarea');
                el?.focus();
              });
            }}
            onOpenFolder={(projPath) => {
              if (!isTauriRuntime()) return;
              void invoke('open_folder_path', { path: projPath }).catch(() => {});
            }}
            lang={lang}
          />
        ) : screen === 'mcp' ? (
          <McpHubView
            client={clientRef.current}
            connected={connState === 'connected'}
            onAskAgent={(prompt) => {
              setMode('agent');
              setScreen('workspace');
              void openSession({ cwd: homeCwd || undefined, plan: false, initialPrompt: prompt });
            }}
          />
        ) : screen === 'library' ? (
          <LibraryView
            client={clientRef.current}
            connected={connState === 'connected'}
            onOpenChat={(chatId) => void openChat(chatId)}
          />
        ) : mode === 'chat' && activeChatId && clientRef.current ? (
          <ChatWorkspace
            client={clientRef.current}
            defaultProvider={chatDefaultProvider}
            defaultModel={chatDefaultModel}
            onRefreshLists={() => {
              if (clientRef.current) void refreshChatLists(clientRef.current);
            }}
            onDeleted={() => {
              clearActiveChat();
              if (clientRef.current) void refreshChatLists(clientRef.current);
            }}
            onOpenSettings={() => openSettingsAt('providers')}
          />
        ) : mode === 'agent' && activeSessionId && clientRef.current ? (
          <AgentWorkspace
            client={clientRef.current}
            onDeleted={() => {
              clearSession();
              if (clientRef.current) void refreshListAndStatus(clientRef.current);
            }}
          />
        ) : (
          <section
            className="devx-home-stage"
            {...homeDropProps}
          >
            <WorkspaceHudLayer
              slot="top-left"
              metrics={{
                mode,
                modelName: mode === 'agent' ? agentDefaultModel || defaultModel : chatDefaultModel,
                messageCount: 0,
              }}
            />
            <WorkspaceHudLayer
              slot="top-center"
              metrics={{
                mode,
                modelName: mode === 'agent' ? agentDefaultModel || defaultModel : chatDefaultModel,
                messageCount: 0,
              }}
            />
            <WorkspaceHudLayer
              slot="top-right"
              metrics={{
                mode,
                modelName: mode === 'agent' ? agentDefaultModel || defaultModel : chatDefaultModel,
                messageCount: 0,
              }}
            />
            <WorkspaceHudLayer
              slot="bottom-left"
              metrics={{
                mode,
                modelName: mode === 'agent' ? agentDefaultModel || defaultModel : chatDefaultModel,
                messageCount: 0,
              }}
            />
            <WorkspaceHudLayer
              slot="bottom-right"
              metrics={{
                mode,
                modelName: mode === 'agent' ? agentDefaultModel || defaultModel : chatDefaultModel,
                messageCount: 0,
              }}
            />
            <DropZoneOverlay active={homeDragActive} />
            <div className="devx-home-center" data-mode={mode}>
              {(() => {
                if (wsGreetingStyle === 'hidden') return null;
                const usePill =
                  wsGreetingStyle === 'pill' ||
                  wsGreetingStyle === 'glass-pill' ||
                  wsGreetingStyle === 'pixel-box' ||
                  (wsGreetingStyle === 'auto' && wsHasHomeWp);
                const pillClass =
                  wsGreetingStyle === 'glass-pill'
                    ? 'devx-home-greeting-pill is-glass'
                    : wsGreetingStyle === 'pixel-box'
                      ? 'devx-home-greeting-pill is-pixel'
                      : usePill
                        ? 'devx-home-greeting-pill'
                        : '';
                const trimmedName = nickname.trim();
                const resolvedText = wsGreetingText
                  ? (trimmedName
                      ? wsGreetingText.replace(/\{name\}/gi, trimmedName)
                      : wsGreetingText
                          .replace(/,\s*\{name\}/gi, '')
                          .replace(/\{name\}\s*,/gi, '')
                          .replace(/\{name\}/gi, '')
                          .replace(/\s{2,}/g, ' ')
                          .replace(/\s+([!?.,])/g, '$1')
                          .trim())
                  : null;
                if (resolvedText) {
                  return (
                    <div className={`devx-home-greeting-wrap${pillClass ? ` ${pillClass}` : ''}`}>
                      <h2 className="devx-greeting">{resolvedText}</h2>
                      {wsGreetingSubtext && (
                        <p className="devx-greeting-subtext">{wsGreetingSubtext}</p>
                      )}
                    </div>
                  );
                }
                return (
                  <div className={`devx-home-greeting-wrap${pillClass ? ` ${pillClass}` : ''}`}>
                    <RotatingGreeting
                      lang={lang}
                      name={nickname}
                      mode={mode}
                      paused={(welcomeShown && !irisOpening) || isIdleCosmos}
                    />
                    {wsGreetingSubtext && (
                      <p className="devx-greeting-subtext">{wsGreetingSubtext}</p>
                    )}
                  </div>
                );
              })()}

              {mode === 'chat' && selectedProject && (
                <div className="devx-home-proj-badge">
                  <span
                    className="devx-project-dot"
                    style={{ background: selectedProject.look?.color || '#3b82f6' }}
                  />
                  <span>{tr(lang, 'Проект: {0}', selectedProject.name)}</span>
                  <button
                    type="button"
                    className="devx-proj-clear-btn"
                    onClick={() => setActiveProjectId(null)}
                    title={tr(lang, 'Убрать фильтр проекта')}
                  >
                    <IconX size={13} />
                  </button>
                </div>
              )}

              <HomeComposer
                lang={lang}
                mode={mode}
                client={clientRef.current}
                connected={connState === 'connected'}
                sendingHome={sendingHome}
                agentExecMode={agentExecMode}
                agentPlanMode={agentPlanMode}
                orchestraPrefs={orchestraPrefs}
                homeCwd={homeCwd}
                recentDirs={(() => {
                  const grouped = groupSessionsByProject(
                    sessions,
                    {
                      aliases: agentProjectAliases,
                      pinned: agentProjectPinned,
                      hidden: agentProjectHidden,
                      showHidden: false,
                    },
                    homeDir,
                  );
                  const out: string[] = [];
                  const seen = new Set<string>();
                  for (const g of grouped.groups) {
                    if (g.key === NO_PROJECT_KEY || !g.path) continue;
                    const norm = normalizeProjectPath(g.path);
                    const key = projectPathKey(norm);
                    if (!norm || seen.has(key)) continue;
                    seen.add(key);
                    out.push(norm);
                  }
                  const homeKey = homeDir ? projectPathKey(homeDir) : '';
                  for (const d of recentDirs) {
                    const norm = normalizeProjectPath(d);
                    const key = projectPathKey(norm);
                    if (!norm || seen.has(key) || (homeKey && key === homeKey)) continue;
                    if (isTempProjectPath(norm)) continue;
                    seen.add(key);
                    out.push(norm);
                  }
                  return out;
                })()}
                folderAliases={agentProjectAliases}
                defaultProvider={mode === 'agent' ? agentDefaultProvider || defaultProvider : chatDefaultProvider}
                defaultModel={mode === 'agent' ? agentDefaultModel || defaultModel : chatDefaultModel}
                defaultEffort={defaultEffort}
                onSetAgentExecMode={handleSetAgentExecMode}
                onUpdateOrchestraPrefs={handleUpdateOrchestraPrefs}
                onToggleAgentPlanMode={() => setAgentPlanMode((v) => !v)}
                onSelectHomeCwd={setHomeCwd}
                onOpenFolderPicker={() => setFolderPickerOpen(true)}
                onSelectDefaultModel={mode === 'agent' ? updateAgentDefaultModel : updateDefaultModel}
                onSelectDefaultEffort={updateDefaultEffort}
                onSubmit={submitHomeComposer}
                registerAddFiles={registerHomeAddFiles}
                registerAddDiskFiles={registerHomeAddDiskFiles}
              />
            </div>
          </section>
        )}
            </div>
          );
        })()}
      </main>

      {folderPickerOpen && clientRef.current && (
        <FolderPickerModal
          client={clientRef.current}
          onClose={() => setFolderPickerOpen(false)}
          onSelect={(cwd) => {
            setFolderPickerOpen(false);
            setHomeCwd(cwd);
            if (activeSessionId) {
              void openSession({ cwd, plan: agentPlanMode });
            }
          }}
        />
      )}

      {projectModalOpen && clientRef.current && (
        <ProjectModal
          client={clientRef.current}
          project={editingProject}
          onClose={() => {
            setProjectModalOpen(false);
            setEditingProject(null);
          }}
          onSaved={(proj) => {
            if (clientRef.current) void refreshChatLists(clientRef.current);
            if (!editingProject) setActiveProjectId(proj.id);
          }}
          onDeleted={(deletedId) => {
            if (activeProjectId === deletedId) setActiveProjectId(null);
            if (clientRef.current) void refreshChatLists(clientRef.current);
          }}
        />
      )}
      </div>

      <SearchScreen
        open={searchOpen}
        mode={mode}
        client={clientRef.current}
        connected={connState === 'connected'}
        chats={chats}
        sessions={sessions}
        projects={projects}
        notebooks={notebooks}
        onSelectChat={(cid) => void openChat(cid)}
        onSelectSession={(sid) => void openSession({ id: sid })}
        onSelectProject={(pid) => {
          setActiveProjectId(pid);
          setRequestedProjectId(pid);
          setScreen('projects');
        }}
        onSelectNotebook={(nid) => {
          setScreen('notebooks');
          if (clientRef.current) {
            void clientRef.current
              .call<NotebookFullData>('notebook.get', { notebookId: nid })
              .then((data) => setActiveNotebookData(data))
              .catch(() => {});
          }
        }}
        onOpenLibrary={() => setScreen('library')}
        onClose={() => setSearchOpen(false)}
      />

      {chatMenu && (
        <div
          className="devx-chat-menu-popup"
          style={{ left: chatMenu.x, top: chatMenu.y }}
        >
          {chatMenu.kind === 'session' ? (
            <>
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => {
                  setSelectMode(true);
                  setSelectedSessionIds(new Set([chatMenu.session.id]));
                  setChatMenu(null);
                }}
              >
                <IconListCheck size={17} stroke={1.8} />
                <span>{tr(lang, 'Выбрать')}</span>
              </button>
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => {
                  const client = clientRef.current;
                  const sess = chatMenu.session;
                  setChatMenu(null);
                  if (!client) return;
                  void client
                    .call('session.pin', { id: sess.id, pinned: !sess.pinned })
                    .then(() => refreshListAndStatus(client));
                }}
              >
                <IconPin size={17} stroke={1.8} />
                <span>{chatMenu.session.pinned ? tr(lang, 'Открепить') : tr(lang, 'Закрепить')}</span>
              </button>
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => {
                  setRenameTarget({
                    kind: 'session',
                    id: chatMenu.session.id,
                    title: chatMenu.session.title || '',
                  });
                  setRenameDraft(chatMenu.session.title || '');
                  setChatMenu(null);
                }}
              >
                <IconEdit size={17} stroke={1.8} />
                <span>{tr(lang, 'Переименовать')}</span>
              </button>
              <button
                type="button"
                className="devx-pop-menu-item"
                style={{ color: 'var(--devx-danger)' }}
                onClick={() => {
                  const sess = chatMenu.session;
                  setChatMenu(null);
                  setDeleteConfirmKind('session');
                  setDeleteConfirm({ ids: [sess.id], title: sess.title || undefined, permanent: true });
                }}
              >
                <IconMessageOff size={17} stroke={1.8} />
                <span>{tr(lang, 'Удалить')}</span>
              </button>
            </>
          ) : chatMenu.page === 'main' ? (
            <>
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => {
                  setSelectMode(true);
                  setSelectedChatIds(new Set([chatMenu.chat.id]));
                  setChatMenu(null);
                }}
              >
                <IconListCheck size={17} stroke={1.8} />
                <span>{tr(lang, 'Выбрать')}</span>
              </button>
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => {
                  const client = clientRef.current;
                  const ch = chatMenu.chat;
                  setChatMenu(null);
                  if (!client) return;
                  void client
                    .call('chat.update', { chatId: ch.id, pinned: !ch.pinned })
                    .then(() => refreshChatLists(client));
                }}
              >
                <IconPin size={17} stroke={1.8} />
                <span>{chatMenu.chat.pinned ? tr(lang, 'Открепить') : tr(lang, 'Закрепить')}</span>
              </button>
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => {
                  setRenameTarget({ kind: 'chat', id: chatMenu.chat.id, title: chatMenu.chat.title || '' });
                  setRenameDraft(chatMenu.chat.title || '');
                  setChatMenu(null);
                }}
              >
                <IconEdit size={17} stroke={1.8} />
                <span>{tr(lang, 'Переименовать')}</span>
              </button>
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => setChatMenu((m) => (m && m.kind === 'chat' ? { ...m, page: 'projects' } : null))}
              >
                <IconFolderPlus size={17} stroke={1.8} />
                <span style={{ flex: 1 }}>{tr(lang, 'Добавить в проект')}</span>
                <IconChevronRight size={15} />
              </button>
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => setChatMenu((m) => (m && m.kind === 'chat' ? { ...m, page: 'notebooks' } : null))}
              >
                <IconVocabulary size={17} stroke={1.8} />
                <span style={{ flex: 1 }}>{tr(lang, 'Добавить в блокнот')}</span>
                <IconChevronRight size={15} />
              </button>
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => {
                  const ch = chatMenu.chat;
                  setChatMenu(null);
                  void animateAndRemoveChats([ch.id], 'archive');
                }}
              >
                <IconArchive size={17} stroke={1.8} />
                <span>{tr(lang, 'В архив')}</span>
              </button>
              <button
                type="button"
                className="devx-pop-menu-item"
                style={{ color: 'var(--devx-danger)' }}
                onClick={() => {
                  const ch = chatMenu.chat;
                  setChatMenu(null);
                  setDeleteConfirmKind('chat');
                  setDeleteConfirm({ ids: [ch.id], title: ch.title || undefined });
                }}
              >
                <IconMessageOff size={17} stroke={1.8} />
                <span>{tr(lang, 'Удалить')}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => setChatMenu((m) => (m && m.kind === 'chat' ? { ...m, page: 'main' } : null))}
              >
                <IconArrowLeft size={16} stroke={1.9} />
                <span>{chatMenu.page === 'projects' ? tr(lang, 'Проекты') : tr(lang, 'Блокноты')}</span>
              </button>
              <div className="devx-android-divider" style={{ marginLeft: 0 }} />
              {chatMenu.page === 'projects' ? (
                <>
                  <button
                    type="button"
                    className="devx-pop-menu-item"
                    onClick={() => {
                      const client = clientRef.current;
                      const ch = chatMenu.chat;
                      setChatMenu(null);
                      if (!client) return;
                      void client
                        .call('chat.update', { chatId: ch.id, spaceId: null, spaceKind: null })
                        .then(() => refreshChatLists(client));
                    }}
                  >
                    <span>{tr(lang, 'Без проекта')}</span>
                  </button>
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="devx-pop-menu-item"
                      onClick={() => {
                        const client = clientRef.current;
                        const ch = chatMenu.chat;
                        setChatMenu(null);
                        if (!client) return;
                        void client
                          .call('chat.update', { chatId: ch.id, spaceId: p.id, spaceKind: 'project' })
                          .then(() => refreshChatLists(client));
                      }}
                    >
                      <span style={{ flex: 1 }}>{p.name}</span>
                      {chatMenu.chat.spaceId === p.id && <IconCheck size={15} />}
                    </button>
                  ))}
                </>
              ) : (
                notebooks.map((nb) => (
                  <button
                    key={nb.id}
                    type="button"
                    className="devx-pop-menu-item"
                    onClick={() => {
                      const client = clientRef.current;
                      const ch = chatMenu.chat;
                      setChatMenu(null);
                      if (!client) return;
                      void client
                        .call('chat.update', { chatId: ch.id, spaceId: nb.id, spaceKind: 'notebook' })
                        .then(() => refreshChatLists(client));
                    }}
                  >
                    <span style={{ flex: 1 }}>{nb.name}</span>
                    {chatMenu.chat.spaceId === nb.id && <IconCheck size={15} />}
                  </button>
                ))
              )}
            </>
          )}
        </div>
      )}

      <AndroidModal
        open={Boolean(renameTarget)}
        title={tr(lang, 'Переименовать чат')}
        onClose={() => setRenameTarget(null)}
        width={400}
      >
        <DevxField
          autoFocus
          value={renameDraft}
          onChange={setRenameDraft}
          placeholder={tr(lang, 'Название чата')}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void submitRenameChat();
            }
          }}
        />
        <div style={{ display: 'flex', gap: 8 }}>
          <PillButton variant="primary" fullWidth onClick={() => void submitRenameChat()}>
            {s.save}
          </PillButton>
          <PillButton variant="outline" fullWidth onClick={() => setRenameTarget(null)}>
            {tr(lang, 'Отмена')}
          </PillButton>
        </div>
      </AndroidModal>

      <ConfirmDeleteModal
        target={deleteConfirm}
        onCancel={() => setDeleteConfirm(null)}
        onConfirm={confirmDeleteChats}
      />

      {settingsPhase !== 'closed' && (
        <div className={`devx-settings-layer ${settingsPhase === 'leaving' ? 'leaving' : 'entering'}`}>
          <SettingsView
            client={clientRef.current}
            connected={connState === 'connected'}
            serveStatus={status}
            theme={theme}
            lang={lang}
            initialSection={settingsSection}
            onSectionChange={(sec) => {
              lastSettingsSectionRef.current = sec;
              try {
                localStorage.setItem('devx.settingsSection', sec);
              } catch {}
            }}
            onThemeChange={setTheme}
            onLangChange={(next) => {
              setLang(next);
              saveLang(next);
            }}
            onProvidersChanged={setProviders}
            onBack={closeSettings}
          />
        </div>
      )}
    </div>
  );

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>
      <div
        className="devx-shell-stage"
        aria-hidden={welcomeShown && !irisOpening}
        style={welcomeShown && !irisOpening ? { display: 'none', pointerEvents: 'none' } : undefined}
      >
        {(!welcomeShown || irisOpening) && mainContent}
      </div>

      {welcomeShown && (
        <WelcomeCeremonyOverlay
          lang={lang}
          active={splashPhase === 'done'}
          initialName={nickname}
          onBeginIris={handleBeginIris}
          onFinished={handleWelcomeFinished}
        />
      )}

      {splashPhase !== 'done' && <SplashOverlay leaving={splashPhase === 'leaving'} />}

      <StandaloneWidgetsLayer anchor="viewport" viewContext={widgetViewContext} />
      <InAppNotificationHost
        onOpen={(item) => {
          if (item.mode === 'update') {
            openSettingsAt('about');
            return;
          }
          if (settingsPhase === 'open') closeSettings();
          setScreen('workspace');
          if (item.mode === 'agent') {
            switchWorkspaceMode('agent');
            if (item.targetId) void openSession({ id: item.targetId });
          } else {
            switchWorkspaceMode('chat');
            if (item.targetId) void openChat(item.targetId);
          }
        }}
      />
      <LayoutEditBar />

      {computerUseLive && !computerUseDismissed && !computerUseLive.pinned && (
        <ComputerUseStatusPill
          state={computerUseLive}
          lang={lang}
          onPause={async () => {
            await pauseComputerUse();
          }}
          onResume={async () => {
            await resumeComputerUse();
          }}
          onStop={async () => {
            await stopComputerUse();
            setComputerUseLive(null);
            setComputerUseDismissed(false);
            const agentState = useAgentStore.getState();
            const sid = agentState.activeSessionId;
            if (sid && agentState.sessionState?.running && clientRef.current) {
              void clientRef.current.call('session.stop', { s: sid }).catch(() => {});
            }
          }}
          onPin={
            typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
              ? async () => {
                  await setComputerUseOverlayPinned(true);
                }
              : undefined
          }
          onHide={() => {
            setComputerUseDismissed(true);
            void dismissComputerUseOverlay().catch(() => {});
          }}
        />
      )}

      {renderedToast && (
        <div
          className={`devx-theme-toast${toastClosing ? ' closing' : ''}`}
          role="status"
          aria-live="polite"
        >
          <span className="devx-theme-toast-icon" aria-hidden="true">
            <IconPalette size={15} stroke={1.9} />
          </span>
          {toastSaveOpen ? (
            <div className="devx-theme-toast-body">
              <input
                type="text"
                className="devx-theme-toast-input"
                value={toastSaveName}
                placeholder={tr(lang, 'Название темы')}
                autoFocus
                onChange={(e) => setToastSaveName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && toastSaveName.trim()) {
                    void useWorkspaceThemeStore.getState().savePreset(toastSaveName.trim());
                    setToastSaveOpen(false);
                    useWorkspaceThemeStore.getState().dismissToast();
                  } else if (e.key === 'Escape') {
                    setToastSaveOpen(false);
                  }
                }}
              />
              <div className="devx-theme-toast-actions">
                <button
                  type="button"
                  className="devx-theme-toast-btn"
                  onClick={() => setToastSaveOpen(false)}
                >
                  {tr(lang, 'Отмена')}
                </button>
                <button
                  type="button"
                  className="devx-theme-toast-btn primary"
                  disabled={!toastSaveName.trim()}
                  onClick={() => {
                    if (!toastSaveName.trim()) return;
                    void useWorkspaceThemeStore.getState().savePreset(toastSaveName.trim());
                    setToastSaveOpen(false);
                    useWorkspaceThemeStore.getState().dismissToast();
                  }}
                >
                  {tr(lang, 'ОК')}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="devx-theme-toast-copy">
                <span className="devx-theme-toast-kicker">{tr(lang, 'Оформление')}</span>
                <span className="devx-theme-toast-text">{renderedToast.label}</span>
              </div>
              <div className="devx-theme-toast-actions">
                {renderedToast.historyId && (
                  <button
                    type="button"
                    className="devx-theme-toast-btn"
                    onClick={() => void useWorkspaceThemeStore.getState().revertTo(renderedToast.historyId!, true)}
                  >
                    {tr(lang, 'Отменить')}
                  </button>
                )}
                <button
                  type="button"
                  className="devx-theme-toast-btn primary"
                  onClick={() => {
                    useWorkspaceThemeStore.getState().pauseToastTimer();
                    setToastSaveOpen(true);
                  }}
                >
                  {tr(lang, 'Сохранить')}
                </button>
              </div>
            </>
          )}
          <button
            type="button"
            className="devx-theme-toast-close"
            aria-label={tr(lang, 'Закрыть')}
            onClick={() => useWorkspaceThemeStore.getState().dismissToast()}
          >
            ×
          </button>
        </div>
      )}
      {pendingConfirm && (
        <div
          className="devx-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={pendingConfirm.title}
          style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.52)', backdropFilter: 'blur(6px)' }}
        >
          <div
            className="devx-modal-card"
            style={{ width: 'min(440px, 92vw)', background: 'var(--devx-card)', border: '1px solid var(--devx-outline)', borderRadius: 16, padding: '18px 20px', boxShadow: '0 20px 60px rgba(0,0,0,0.45)', display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--devx-text)' }}>
              {pendingConfirm.title}
            </div>
            {pendingConfirm.from && (
              <div style={{ fontSize: 12, color: 'var(--devx-text-secondary)' }}>
                {tr(lang, 'Запрос с устройства: {0}', pendingConfirm.from)}
              </div>
            )}
            {pendingConfirm.lines.length > 0 && (
              <div style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--devx-text-secondary)', background: 'color-mix(in srgb, var(--devx-bg) 70%, transparent)', border: '1px solid var(--devx-outline)', borderRadius: 10, padding: '10px 12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                {pendingConfirm.lines.join('\n')}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className="devx-theme-toast-btn"
                onClick={() => {
                  const id = pendingConfirm.id;
                  setPendingConfirm(null);
                  void clientRef.current?.call('confirm.decision', { qid: id, ok: false }).catch(() => {});
                }}
              >
                {tr(lang, 'Отклонить')}
              </button>
              <button
                type="button"
                className="devx-theme-toast-btn primary"
                onClick={() => {
                  const id = pendingConfirm.id;
                  setPendingConfirm(null);
                  void clientRef.current?.call('confirm.decision', { qid: id, ok: true }).catch(() => {});
                }}
              >
                {tr(lang, 'Разрешить')}
              </button>
            </div>
          </div>
        </div>
      )}
      {activePhoneCall && (
        <div
          style={{
            position: 'fixed',
            bottom: 20,
            right: 20,
            zIndex: 9500,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '10px 14px',
            borderRadius: 14,
            background: 'var(--devx-card)',
            border: '1px solid var(--devx-outline)',
            boxShadow: '0 10px 30px rgba(0,0,0,0.35)',
            maxWidth: 360,
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--devx-text)' }}>
              {activePhoneCall.state === 'preparing_audio'
                ? tr(lang, 'Подготовка озвучки…')
                : activePhoneCall.state === 'waking'
                  ? tr(lang, 'Будим телефон…')
                  : activePhoneCall.state === 'ringing'
                    ? tr(lang, 'Звонок на {0}…', activePhoneCall.phoneName || tr(lang, 'телефон'))
                    : activePhoneCall.state === 'listening'
                      ? tr(lang, 'Слушаем ответ…')
                      : activePhoneCall.state === 'thinking'
                        ? tr(lang, 'Обработка ответа…')
                        : tr(lang, 'Идёт звонок на {0}', activePhoneCall.phoneName || tr(lang, 'телефон'))}
            </div>
            {activePhoneCall.summary && (
              <div style={{ fontSize: 11.5, color: 'var(--devx-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {activePhoneCall.summary}
              </div>
            )}
          </div>
          <button
            type="button"
            className="devx-theme-toast-btn"
            style={{ color: '#ff5c5c' }}
            onClick={() => {
              const cid = activePhoneCall.callId;
              setActivePhoneCall(null);
              void clientRef.current?.call('phone.call.end', { callId: cid, reason: 'cancelled_by_pc' }).catch(() => {});
            }}
          >
            {tr(lang, 'Сбросить')}
          </button>
        </div>
      )}
    </div>
  );
}
