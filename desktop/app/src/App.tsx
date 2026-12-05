import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconArrowUp,
  IconBolt,
  IconBook,
  IconBooks,
  IconCheck,
  IconEdit,
  IconFile,
  IconFolder,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconMessageCircle,
  IconPinnedFilled,
  IconPlayerStop,
  IconPlus,
  IconSearch,
  IconSettings,
  IconTerminal2,
  IconWorld,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient, ServeStatus, SessionListItem } from './api/coreClient';
import { AgentWorkspace } from './features/agent/AgentWorkspace';
import { FolderPickerModal } from './features/agent/FolderPickerModal';
import { DraftAttachment, filesToDraftAttachments } from './features/chat/attachments';
import { ChatWorkspace } from './features/chat/ChatWorkspace';
import { ProjectModal } from './features/chat/ProjectModal';
import { NotebooksView } from './features/notebooks/NotebooksView';
import { SettingsSectionId, SettingsView } from './features/settings/SettingsView';
import { getSavedLang, LangId, normalizeLang, saveLang, stringsFor } from './i18n';
import { useAgentStore } from './stores/agentStore';
import {
  ChatFullPayload,
  ChatListItem,
  ProjectRecord,
  useChatStore,
} from './stores/chatStore';
import {
  NotebookFullData,
  NotebookListItem,
  useNotebookStore,
} from './stores/notebookStore';
import { applyTheme, getSavedTheme, PALETTES, ThemeId } from './styles/themes';

type WorkspaceMode = 'chat' | 'agent';
type ActiveScreen = 'workspace' | 'settings' | 'projects' | 'notebooks' | 'library';

export function App() {
  const [theme, setTheme] = useState<ThemeId>(() => getSavedTheme());
  const [lang, setLang] = useState<LangId>(() => getSavedLang());
  const [mode, setMode] = useState<WorkspaceMode>('chat');
  const [screen, setScreen] = useState<ActiveScreen>('workspace');
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('appearance');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const [connState, setConnState] = useState<'connecting' | 'connected' | 'detached' | 'error'>('connecting');
  const [connDetail, setConnDetail] = useState<string>('');
  const [status, setStatus] = useState<ServeStatus | null>(null);
  const [search, setSearch] = useState('');
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectRecord | null>(null);

  // Home screen composer state
  const [homePrompt, setHomePrompt] = useState('');
  const [homeAttachments, setHomeAttachments] = useState<DraftAttachment[]>([]);
  const [homeCwd, setHomeCwd] = useState<string | null>(null);
  const [recentDirs, setRecentDirs] = useState<string[]>([]);
  const [agentSubMode, setAgentSubMode] = useState<'agent' | 'plan' | 'yolo'>('agent');
  const [sendingHome, setSendingHome] = useState(false);

  const clientRef = useRef<DesktopCoreClient | null>(null);
  const pendingCwdRef = useRef<string | null>(null);
  const homeFileInputRef = useRef<HTMLInputElement | null>(null);

  const sessions = useAgentStore((s) => s.sessions);
  const activeSessionId = useAgentStore((s) => s.activeSessionId);
  const setSessions = useAgentStore((s) => s.setSessions);
  const setLoadingSession = useAgentStore((s) => s.setLoadingSession);
  const setErrorBanner = useAgentStore((s) => s.setErrorBanner);
  const setCommands = useAgentStore((s) => s.setCommands);
  const setProviders = useAgentStore((s) => s.setProviders);
  const loadSnapshot = useAgentStore((s) => s.loadSnapshot);
  const applyEvent = useAgentStore((s) => s.applyEvent);
  const clearSession = useAgentStore((s) => s.clearSession);

  const chats = useChatStore((st) => st.chats);
  const projects = useChatStore((st) => st.projects);
  const activeChatId = useChatStore((st) => st.activeChatId);
  const activeProjectId = useChatStore((st) => st.activeProjectId);
  const webSearchEnabled = useChatStore((st) => st.webSearchEnabled);
  const setChats = useChatStore((st) => st.setChats);
  const setProjects = useChatStore((st) => st.setProjects);
  const setActiveProjectId = useChatStore((st) => st.setActiveProjectId);
  const setWebSearchEnabled = useChatStore((st) => st.setWebSearchEnabled);
  const setLoadingChat = useChatStore((st) => st.setLoadingChat);
  const setChatErrorBanner = useChatStore((st) => st.setErrorBanner);
  const loadChatPayload = useChatStore((st) => st.loadChatPayload);
  const clearActiveChat = useChatStore((st) => st.clearActiveChat);
  const applyChatEvent = useChatStore((st) => st.applyChatEvent);

  const setNotebooks = useNotebookStore((st) => st.setNotebooks);
  const setActiveNotebookData = useNotebookStore((st) => st.setActiveData);

  const s = stringsFor(lang);

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mq?.addEventListener('change', onChange);
    return () => mq?.removeEventListener('change', onChange);
  }, [theme]);

  const refreshChatLists = useCallback(
    async (client: DesktopCoreClient, q = search, projId = activeProjectId) => {
      try {
        const [chatRes, projRes, nbRes] = await Promise.all([
          client.call<{ chats: ChatListItem[] }>('chat.list', {
            ...(q.trim() ? { search: q.trim() } : {}),
            ...(projId !== null ? { projectId: projId } : {}),
          }),
          client.call<{ projects: ProjectRecord[] }>('project.list', {}),
          client.call<{ notebooks: NotebookListItem[] }>('notebook.list', {}).catch(() => ({ notebooks: [] })),
        ]);
        setChats(chatRes.chats ?? []);
        setProjects(projRes.projects ?? []);
        setNotebooks(nbRes.notebooks ?? []);
      } catch {}
    },
    [activeProjectId, search, setChats, setNotebooks, setProjects],
  );

  const startNotebookChat = useCallback(
    async (notebookId: string) => {
      const client = clientRef.current;
      if (!client) return;
      try {
        const res = await client.call<{ chat: { id: string } }>('chat.create', { notebookId });
        const payload = await client.call<ChatFullPayload>('chat.get', { chatId: res.chat.id });
        loadChatPayload(payload);
        setMode('chat');
        setScreen('workspace');
        void refreshChatLists(client);
      } catch (err: any) {
        setChatErrorBanner(err?.message || 'Не удалось создать чат с источниками');
      }
    },
    [loadChatPayload, refreshChatLists, setChatErrorBanner],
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
        setMode('chat');
        setScreen('workspace');
      } catch (err: any) {
        setLoadingChat(false);
        setChatErrorBanner(err?.message ?? 'Не удалось открыть чат');
      }
    },
    [loadChatPayload, setChatErrorBanner, setLoadingChat],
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
        if (!homeCwd && (dirs?.recent?.[0] || dirs?.home)) {
          setHomeCwd(dirs?.recent?.[0] ?? dirs?.home ?? null);
        }
      } catch {}
      void refreshChatLists(client, q, useChatStore.getState().activeProjectId);
    },
    [homeCwd, refreshChatLists, search, setSessions],
  );

  const openSession = useCallback(
    async (opts: { id?: string; cwd?: string; plan?: boolean; initialPrompt?: string }) => {
      const client = clientRef.current;
      if (!client) return;
      const prevId = useAgentStore.getState().activeSessionId;
      if (prevId && prevId === opts.id && !opts.initialPrompt) {
        setScreen('workspace');
        setMode('agent');
        return;
      }

      setLoadingSession(true);
      setErrorBanner(null);
      try {
        if (prevId) {
          await client.call('session.detach', { s: prevId }).catch(() => {});
        }
        const snap = await client.call<any>(
          'session.open',
          { id: opts.id, cwd: opts.cwd, plan: opts.plan },
          120_000,
        );
        const sid = String(snap.s);
        loadSnapshot(sid, snap, Number(snap.seq ?? 0));
        setMode('agent');
        setScreen('workspace');

        if (opts.cwd) setHomeCwd(opts.cwd);

        const [cmds, provs] = await Promise.all([
          client.call<any[]>('commands.list', { s: sid }).catch(() => []),
          client.call<{ providers: any[] }>('providers.list').catch(() => ({ providers: [] })),
        ]);
        setCommands(Array.isArray(cmds) ? cmds : []);
        setProviders(Array.isArray(provs?.providers) ? provs.providers : []);

        if (agentSubMode === 'yolo') {
          await client.call('session.mode', { s: sid, plan: false, yolo: true }).catch(() => {});
        }
        if (opts.initialPrompt) {
          await client.call('session.send', { s: sid, text: opts.initialPrompt });
        }
        void refreshListAndStatus(client);
      } catch (err: any) {
        setLoadingSession(false);
        setErrorBanner(err?.message ?? 'Не удалось открыть сессию');
      }
    },
    [agentSubMode, loadSnapshot, refreshListAndStatus, setCommands, setErrorBanner, setLoadingSession, setProviders],
  );

  useEffect(() => {
    const client = new DesktopCoreClient();
    clientRef.current = client;
    client.onStateChange = (state, detail) => {
      setConnState(state);
      setConnDetail(detail ?? '');
      if (state === 'connected') {
        void refreshListAndStatus(client, '');
        void client
          .call<{ settings: { language?: string; theme?: string } }>('settings.get')
          .then((res) => {
            if (res?.settings?.language) {
              const l = normalizeLang(res.settings.language);
              setLang(l);
              saveLang(l);
            }
            const t = res?.settings?.theme as ThemeId | undefined;
            if (t && (t === 'system' || t in PALETTES)) setTheme(t);
          })
          .catch(() => {});
        if (pendingCwdRef.current) {
          const cwd = pendingCwdRef.current;
          pendingCwdRef.current = null;
          window.setTimeout(() => void openSession({ cwd }), 50);
        }
      }
    };
    client.onEvent = (sId, n, e) => applyEvent(sId, n, e);
    client.onGlobal = (e) => {
      if (e?.e === 'sessions') void refreshListAndStatus(client);
      if (e?.e === 'chat.stream') applyChatEvent(e);
      if (e?.e === 'chat.updated' && e.chatId && useChatStore.getState().activeChatId === e.chatId) {
        void client
          .call<ChatFullPayload>('chat.get', { chatId: e.chatId })
          .then((payload) => loadChatPayload(payload))
          .catch(() => {});
      }
      if (e?.e === 'chat.list.updated' || e?.e === 'project.list.updated' || e?.e === 'notebook.list.updated') {
        void refreshChatLists(client);
      }
      if (e?.e === 'notebook.updated' && e.notebookId && useNotebookStore.getState().activeNotebookId === e.notebookId) {
        void client
          .call<NotebookFullData>('notebook.get', { notebookId: e.notebookId })
          .then((data) => setActiveNotebookData(data))
          .catch(() => {});
      }
      if (e?.e === 'settings.updated' && e.settings) {
        if (e.settings.language) {
          const l = normalizeLang(e.settings.language);
          setLang(l);
          saveLang(l);
        }
        const t = e.settings.theme as ThemeId | undefined;
        if (t && (t === 'system' || t in PALETTES)) setTheme(t);
      }
    };
    void client.connect();

    let unlistenCwd: (() => void) | undefined;
    if ('__TAURI_INTERNALS__' in window) {
      void import('@tauri-apps/api/event').then(async ({ listen }) => {
        unlistenCwd = await listen<string>('desktop://open-cwd', (ev) => {
          setMode('agent');
          setScreen('workspace');
          if (clientRef.current && ev.payload) {
            void openSession({ cwd: ev.payload }).catch(() => {
              pendingCwdRef.current = ev.payload;
            });
          } else if (ev.payload) {
            pendingCwdRef.current = ev.payload;
          }
        });
      });
    }

    return () => {
      unlistenCwd?.();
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
    setScreen('workspace');
  };

  const addHomeFiles = async (files: FileList | File[]) => {
    const added = await filesToDraftAttachments(files);
    if (added.length > 0) setHomeAttachments((prev) => [...prev, ...added]);
  };

  const submitHomeComposer = async () => {
    const text = homePrompt.trim();
    if ((!text && homeAttachments.length === 0) || sendingHome) return;
    if (connState !== 'connected' || !clientRef.current) return;

    setSendingHome(true);
    try {
      if (mode === 'chat') {
        const atts = [...homeAttachments];
        setHomePrompt('');
        setHomeAttachments([]);
        const created = await clientRef.current.call<{ chat: { id: string } }>('chat.create', {
          projectId: activeProjectId,
        });
        const chatId = created.chat.id;
        await clientRef.current.call('chat.send', {
          chatId,
          text,
          webSearch: webSearchEnabled,
          attachments: atts.map((a) => ({
            name: a.name,
            mime: a.mime,
            dataBase64: a.dataBase64,
          })),
        });
        await openChat(chatId);
        void refreshChatLists(clientRef.current);
      } else {
        setHomePrompt('');
        await openSession({
          cwd: homeCwd || undefined,
          plan: agentSubMode === 'plan',
          initialPrompt: text,
        });
      }
    } catch (err: any) {
      if (mode === 'chat') setChatErrorBanner(err?.message || 'Не удалось создать чат');
      else setErrorBanner(err?.message || 'Не удалось запустить агента');
    } finally {
      setSendingHome(false);
    }
  };

  const openSettingsAt = (sec: SettingsSectionId = 'appearance') => {
    setSettingsSection(sec);
    setScreen('settings');
  };

  if (screen === 'settings') {
    return (
      <SettingsView
        client={clientRef.current}
        connected={connState === 'connected'}
        serveStatus={status}
        theme={theme}
        lang={lang}
        initialSection={settingsSection}
        onThemeChange={setTheme}
        onLangChange={(next) => {
          setLang(next);
          saveLang(next);
        }}
        onProvidersChanged={setProviders}
        onBack={() => setScreen('workspace')}
      />
    );
  }

  const projectById = new Map<string, ProjectRecord>(projects.map((p) => [p.id, p]));
  const selectedProject = activeProjectId ? projectById.get(activeProjectId) ?? null : null;

  const statusDotClass = (item: SessionListItem) => {
    if (item.running) return 'running';
    if (item.status === 'ask') return 'ask';
    if (item.status === 'error') return 'error';
    return '';
  };

  const nickname = (() => {
    try { return localStorage.getItem('devx.nickname') || 'Профиль'; } catch { return 'Профиль'; }
  })();

  return (
    <div className="devx-shell">
      <aside className={`devx-sidebar ${sidebarCollapsed ? 'collapsed' : ''}`}>
        <div className="devx-sidebar-top">
          {!sidebarCollapsed && <span className="devx-logo-word">DevX</span>}
          <button
            type="button"
            className="devx-icon-btn"
            onClick={() => setSidebarCollapsed((v) => !v)}
            title={sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель'}
          >
            {sidebarCollapsed ? (
              <IconLayoutSidebarLeftExpand size={19} stroke={1.65} />
            ) : (
              <IconLayoutSidebarLeftCollapse size={19} stroke={1.65} />
            )}
          </button>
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
            onClick={() => void startNewHome()}
            title={mode === 'chat' ? s.newChat : 'Новая сессия'}
          >
            <IconEdit size={18} stroke={1.65} />
            {!sidebarCollapsed && <span>{mode === 'chat' ? s.newChat : 'Новая сессия'}</span>}
          </button>

          <button
            type="button"
            className={`devx-nav-row ${searchOpen ? 'active' : ''}`}
            onClick={() => {
              if (sidebarCollapsed) setSidebarCollapsed(false);
              setSearchOpen((v) => !v);
            }}
            title="Поиск"
          >
            <IconSearch size={18} stroke={1.65} />
            {!sidebarCollapsed && <span>Поиск</span>}
          </button>

          <button
            type="button"
            className={`devx-nav-row ${screen === 'projects' ? 'active' : ''}`}
            onClick={() => setScreen('projects')}
            title="Проекты"
          >
            <IconFolder size={18} stroke={1.65} />
            {!sidebarCollapsed && <span>Проекты</span>}
          </button>

          <button
            type="button"
            className={`devx-nav-row ${screen === 'notebooks' ? 'active' : ''}`}
            onClick={() => setScreen('notebooks')}
            title="Блокноты"
          >
            <IconBook size={18} stroke={1.65} />
            {!sidebarCollapsed && <span>Блокноты</span>}
          </button>

          <button
            type="button"
            className={`devx-nav-row ${screen === 'library' ? 'active' : ''}`}
            onClick={() => setScreen('library')}
            title="Библиотека"
          >
            <IconBooks size={18} stroke={1.65} />
            {!sidebarCollapsed && <span>Библиотека</span>}
          </button>

          <button
            type="button"
            className="devx-nav-row"
            onClick={() => openSettingsAt('skills')}
            title="Навыки"
          >
            <IconBolt size={18} stroke={1.65} />
            {!sidebarCollapsed && <span>Навыки</span>}
          </button>
        </nav>

        {!sidebarCollapsed && searchOpen && (
          <div className="devx-sidebar-search">
            <IconSearch size={14} color="var(--devx-text-secondary)" />
            <input
              type="text"
              autoFocus
              placeholder={s.searchSessions}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        )}

        {!sidebarCollapsed && (
          <>
            {mode === 'chat' ? (
              <>
                <div className="devx-sidebar-section-row">
                  <span className="devx-sidebar-section">Проекты</span>
                  <button
                    type="button"
                    className="devx-sidebar-mini-add"
                    onClick={() => {
                      setEditingProject(null);
                      setProjectModalOpen(true);
                    }}
                    title="Новый проект"
                  >
                    <IconPlus size={13} />
                  </button>
                </div>
                {projects.length > 0 && (
                  <div className="devx-sidebar-projects">
                    {projects.map((proj) => (
                      <div key={proj.id} className="devx-sidebar-proj-wrap">
                        <button
                          type="button"
                          className={`devx-chat-row ${activeProjectId === proj.id ? 'active' : ''}`}
                          onClick={() => {
                            setActiveProjectId(activeProjectId === proj.id ? null : proj.id);
                            setScreen('workspace');
                          }}
                          title={proj.description || proj.name}
                        >
                          <span
                            className="devx-project-dot"
                            style={{ background: proj.look?.color || '#3b82f6' }}
                          />
                          <span className="devx-chat-row-title">{proj.name}</span>
                        </button>
                        <button
                          type="button"
                          className="devx-proj-edit-btn"
                          onClick={() => {
                            setEditingProject(proj);
                            setProjectModalOpen(true);
                          }}
                          title="Настроить проект"
                        >
                          <IconEdit size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="devx-sidebar-section">
                  {selectedProject ? `Чаты · ${selectedProject.name}` : 'Чаты'}
                </div>
                <div className="devx-session-list">
                  {chats.length === 0 ? (
                    <div className="devx-session-empty">
                      {connState === 'connected' ? 'Чатов пока нет' : 'Ожидание подключения…'}
                    </div>
                  ) : (
                    chats.map((item) => {
                      const proj = item.spaceId ? projectById.get(item.spaceId) : null;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`devx-chat-row ${activeChatId === item.id && screen === 'workspace' ? 'active' : ''}`}
                          onClick={() => void openChat(item.id)}
                        >
                          {item.pinned ? (
                            <IconPinnedFilled size={13} className="devx-chat-pin-icon" />
                          ) : proj ? (
                            <span
                              className="devx-project-dot"
                              style={{ background: proj.look?.color || '#3b82f6' }}
                            />
                          ) : null}
                          <span className="devx-chat-row-title">{item.title || 'Новый чат'}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="devx-sidebar-section">Недавние</div>
                <div className="devx-session-list">
                  {sessions.length === 0 ? (
                    <div className="devx-session-empty">
                      {connState === 'connected' ? 'Диалогов пока нет' : 'Ожидание подключения…'}
                    </div>
                  ) : (
                    sessions.map((item) => {
                      const dot = statusDotClass(item);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`devx-chat-row ${activeSessionId === item.id && screen === 'workspace' ? 'active' : ''}`}
                          onClick={() => void openSession({ id: item.id })}
                        >
                          {dot && <span className={`devx-sess-dot ${dot}`} />}
                          <span className="devx-chat-row-title">{item.title || 'Без названия'}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </>
        )}

        <div className="devx-sidebar-bottom">
          <button
            type="button"
            className="devx-nav-row"
            onClick={() => openSettingsAt('appearance')}
            title={s.settings}
          >
            <IconSettings size={18} stroke={1.65} />
            {!sidebarCollapsed && (
              <span className="devx-sidebar-user">
                <span>{s.settings}</span>
                {nickname !== 'Профиль' && <span className="devx-sidebar-sub">{nickname}</span>}
              </span>
            )}
          </button>
        </div>
      </aside>

      <main className="devx-main">
        {connState === 'error' && (
          <div className="devx-conn-strip">
            <span>Ядро не подключено ({connDetail || 'проверка…'})</span>
            <button
              type="button"
              className="devx-link-btn"
              onClick={() => void clientRef.current?.connect()}
            >
              Переподключить
            </button>
          </div>
        )}

        <header className="devx-minimal-topbar">
          <div className="devx-mode-pills" role="tablist">
            <button
              type="button"
              className={`devx-top-pill ${mode === 'chat' ? 'active' : ''}`}
              onClick={() => {
                setMode('chat');
                setScreen('workspace');
              }}
            >
              <IconMessageCircle size={15} stroke={1.75} />
              <span>{s.chatMode}</span>
            </button>
            <button
              type="button"
              className={`devx-top-pill ${mode === 'agent' ? 'active' : ''}`}
              onClick={() => {
                setMode('agent');
                setScreen('workspace');
              }}
            >
              <IconTerminal2 size={15} stroke={1.75} />
              <span>{s.agentMode}</span>
            </button>
          </div>

          <div className="devx-topbar-actions">
            {mode === 'agent' && !activeSessionId && (
              <button
                type="button"
                className="devx-ghost-pill"
                disabled={connState !== 'connected'}
                onClick={() => setFolderPickerOpen(true)}
              >
                <IconFolder size={15} stroke={1.7} />
                <span>{homeCwd ? homeCwd.split(/[\\/]/).pop() || homeCwd : s.chooseFolder}</span>
              </button>
            )}
          </div>
        </header>

        {screen === 'projects' ? (
          <section className="devx-projects-stage">
            <div className="devx-projects-header">
              <div>
                <h1 className="devx-projects-title">Проекты</h1>
                <p className="devx-projects-sub">
                  Группируйте чаты и задавайте общие системные инструкции для модели.
                </p>
              </div>
              <button
                type="button"
                className="devx-btn-primary"
                disabled={connState !== 'connected'}
                onClick={() => {
                  setEditingProject(null);
                  setProjectModalOpen(true);
                }}
              >
                <IconPlus size={15} />
                <span>Создать проект</span>
              </button>
            </div>

            {projects.length === 0 ? (
              <div className="devx-projects-empty">
                Проектов пока нет. Создайте первый проект, чтобы задать инструкции и объединить чаты.
              </div>
            ) : (
              <div className="devx-projects-grid">
                {projects.map((proj) => (
                  <div key={proj.id} className="devx-project-card">
                    <div className="devx-project-card-top">
                      <button
                        type="button"
                        className="devx-project-card-main"
                        onClick={() => {
                          setActiveProjectId(proj.id);
                          setMode('chat');
                          clearActiveChat();
                          setScreen('workspace');
                        }}
                      >
                        <span
                          className="devx-project-dot lg"
                          style={{ background: proj.look?.color || '#3b82f6' }}
                        />
                        <span className="devx-project-card-name">{proj.name}</span>
                      </button>
                      <button
                        type="button"
                        className="devx-icon-btn"
                        onClick={() => {
                          setEditingProject(proj);
                          setProjectModalOpen(true);
                        }}
                        title="Редактировать"
                      >
                        <IconEdit size={15} />
                      </button>
                    </div>
                    {proj.description && (
                      <div className="devx-project-card-desc">{proj.description}</div>
                    )}
                    {proj.instructions && (
                      <div className="devx-project-card-inst">{proj.instructions}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : screen === 'notebooks' ? (
          <NotebooksView
            client={clientRef.current}
            connected={connState === 'connected'}
            onRefreshList={() => {
              if (clientRef.current) void refreshChatLists(clientRef.current);
            }}
            onStartNotebookChat={(notebookId) => void startNotebookChat(notebookId)}
          />
        ) : screen === 'library' ? (
          <section className="devx-home-stage">
            <div className="devx-home-center">
              <h1 className="devx-home-greeting">Библиотека</h1>
              <p className="devx-home-sub">
                Общая библиотека файлов, память, навыки и характер появятся на Этапе 5c.
              </p>
              <button type="button" className="devx-ghost-pill" onClick={() => setScreen('workspace')}>
                Вернуться к диалогу
              </button>
            </div>
          </section>
        ) : mode === 'chat' && activeChatId && clientRef.current ? (
          <ChatWorkspace
            client={clientRef.current}
            onRefreshLists={() => {
              if (clientRef.current) void refreshChatLists(clientRef.current);
            }}
            onDeleted={() => {
              clearActiveChat();
              if (clientRef.current) void refreshChatLists(clientRef.current);
            }}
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
            onDragOver={(e) => {
              if (mode === 'chat') e.preventDefault();
            }}
            onDrop={(e) => {
              if (mode === 'chat' && e.dataTransfer.files?.length) {
                e.preventDefault();
                void addHomeFiles(e.dataTransfer.files);
              }
            }}
          >
            <div className="devx-home-center">
              <h1 className="devx-home-greeting">
                {mode === 'chat' ? 'Чем займёмся сегодня?' : 'С чего начнём?'}
              </h1>

              {mode === 'chat' && selectedProject && (
                <div className="devx-home-proj-badge">
                  <span
                    className="devx-project-dot"
                    style={{ background: selectedProject.look?.color || '#3b82f6' }}
                  />
                  <span>Проект: {selectedProject.name}</span>
                  <button
                    type="button"
                    className="devx-proj-clear-btn"
                    onClick={() => setActiveProjectId(null)}
                    title="Убрать фильтр проекта"
                  >
                    <IconX size={13} />
                  </button>
                </div>
              )}

              <div className="devx-pill-composer">
                {mode === 'chat' && homeAttachments.length > 0 && (
                  <div className="devx-draft-att-list">
                    {homeAttachments.map((f) => (
                      <div key={f.id} className="devx-draft-att-item">
                        {f.isImage && f.previewUrl ? (
                          <img src={f.previewUrl} alt={f.name} className="devx-draft-att-img" />
                        ) : (
                          <IconFile size={14} />
                        )}
                        <span className="devx-draft-att-name">{f.name}</span>
                        <button
                          type="button"
                          className="devx-draft-att-rm"
                          onClick={() =>
                            setHomeAttachments((prev) => prev.filter((x) => x.id !== f.id))
                          }
                        >
                          <IconX size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <textarea
                  className="devx-home-textarea"
                  rows={1}
                  placeholder={mode === 'chat' ? 'Спросить DevX…' : 'Опишите задачу агенту…'}
                  value={homePrompt}
                  onChange={(e) => setHomePrompt(e.target.value)}
                  onPaste={(e) => {
                    if (mode === 'chat' && e.clipboardData?.files?.length) {
                      void addHomeFiles(e.clipboardData.files);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void submitHomeComposer();
                    }
                  }}
                />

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
                      className="devx-circle-icon"
                      title={mode === 'agent' ? 'Выбрать папку проекта' : 'Прикрепить файлы или изображения'}
                      onClick={() => {
                        if (mode === 'agent' && connState === 'connected') setFolderPickerOpen(true);
                        else if (mode === 'chat') homeFileInputRef.current?.click();
                      }}
                    >
                      <IconPlus size={18} stroke={1.8} />
                    </button>

                    {mode === 'agent' ? (
                      <>
                        {(['agent', 'plan', 'yolo'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            className={`devx-chip-toggle ${agentSubMode === m ? 'active' : ''}`}
                            onClick={() => setAgentSubMode(m)}
                          >
                            {agentSubMode === m && <IconCheck size={13} />}
                            <span>{m === 'agent' ? 'Agent' : m === 'plan' ? 'Plan' : 'YOLO'}</span>
                          </button>
                        ))}
                      </>
                    ) : (
                      <button
                        type="button"
                        className={`devx-chip-toggle ${webSearchEnabled ? 'active' : ''}`}
                        onClick={() => setWebSearchEnabled(!webSearchEnabled)}
                        title="Веб-поиск в интернете"
                      >
                        <IconWorld size={14} />
                        <span>Поиск</span>
                      </button>
                    )}
                  </div>

                  {sendingHome ? (
                    <button type="button" className="devx-circle-send stop" disabled>
                      <IconPlayerStop size={16} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="devx-circle-send"
                      disabled={
                        (!homePrompt.trim() && (mode !== 'chat' || homeAttachments.length === 0)) ||
                        connState !== 'connected'
                      }
                      onClick={() => void submitHomeComposer()}
                      title="Отправить"
                    >
                      <IconArrowUp size={18} stroke={2.2} />
                    </button>
                  )}
                </div>
              </div>

              {mode === 'agent' && recentDirs.length > 0 && (
                <div className="devx-quick-folders">
                  {recentDirs.slice(0, 4).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      className="devx-ghost-pill"
                      onClick={() => void openSession({ cwd: dir, plan: agentSubMode === 'plan' })}
                      title={dir}
                    >
                      <IconFolder size={14} stroke={1.7} />
                      <span>{dir.split(/[\\/]/).pop() || dir}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {folderPickerOpen && clientRef.current && (
        <FolderPickerModal
          client={clientRef.current}
          onClose={() => setFolderPickerOpen(false)}
          onSelect={(cwd) => {
            setFolderPickerOpen(false);
            void openSession({ cwd, plan: agentSubMode === 'plan' });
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
  );
}
