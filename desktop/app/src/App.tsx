import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconFolderPlus,
  IconMessageCircle,
  IconPalette,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconTerminal2,
} from '@tabler/icons-react';
import {
  DesktopCoreClient,
  ServeStatus,
  SessionListItem,
} from './api/coreClient';
import { AgentWorkspace } from './features/agent/AgentWorkspace';
import { FolderPickerModal } from './features/agent/FolderPickerModal';
import { SettingsModal } from './features/settings/SettingsModal';
import { getSavedLang, LangId, normalizeLang, saveLang, stringsFor } from './i18n';
import { useAgentStore } from './stores/agentStore';
import { applyTheme, getSavedTheme, PALETTES, THEME_LIST, ThemeId } from './styles/themes';

type WorkspaceMode = 'chat' | 'agent';

export function App() {
  const [theme, setTheme] = useState<ThemeId>(() => getSavedTheme());
  const [lang, setLang] = useState<LangId>(() => getSavedLang());
  const [mode, setMode] = useState<WorkspaceMode>('agent');
  const [connState, setConnState] = useState<'connecting' | 'connected' | 'detached' | 'error'>('connecting');
  const [connDetail, setConnDetail] = useState<string>('');
  const [status, setStatus] = useState<ServeStatus | null>(null);
  const [search, setSearch] = useState('');
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const s = stringsFor(lang);

  const clientRef = useRef<DesktopCoreClient | null>(null);
  const pendingCwdRef = useRef<string | null>(null);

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

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mq?.addEventListener('change', onChange);
    return () => mq?.removeEventListener('change', onChange);
  }, [theme]);

  const refreshListAndStatus = useCallback(
    async (client: DesktopCoreClient, q = search) => {
      try {
        const [st, list] = await Promise.all([
          client.call<ServeStatus>('serve.status'),
          client.call<{ sessions: SessionListItem[] }>('sessions.list', q.trim() ? { q: q.trim(), limit: 40 } : { limit: 60 }),
        ]);
        setStatus(st);
        setSessions(list.sessions ?? []);
      } catch {}
    },
    [search, setSessions],
  );

  const openSession = useCallback(
    async (opts: { id?: string; cwd?: string }) => {
      const client = clientRef.current;
      if (!client || connState !== 'connected') return;
      const prevId = useAgentStore.getState().activeSessionId;
      if (prevId && prevId === opts.id) return;

      setLoadingSession(true);
      setErrorBanner(null);
      try {
        if (prevId) {
          await client.call('session.detach', { s: prevId }).catch(() => {});
        }
        const snap = await client.call<any>('session.open', opts, 120_000);
        const sid = String(snap.s);
        loadSnapshot(sid, snap, Number(snap.seq ?? 0));
        setMode('agent');

        const [cmds, provs] = await Promise.all([
          client.call<any[]>('commands.list', { s: sid }).catch(() => []),
          client.call<{ providers: any[] }>('providers.list').catch(() => ({ providers: [] })),
        ]);
        setCommands(Array.isArray(cmds) ? cmds : []);
        setProviders(Array.isArray(provs?.providers) ? provs.providers : []);
        void refreshListAndStatus(client);
      } catch (err: any) {
        setLoadingSession(false);
        setErrorBanner(err?.message ?? 'Не удалось открыть сессию');
      }
    },
    [connState, loadSnapshot, refreshListAndStatus, setCommands, setErrorBanner, setLoadingSession, setProviders],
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
    client.onEvent = (s, n, e) => applyEvent(s, n, e);
    client.onGlobal = (e) => {
      if (e?.e === 'sessions') void refreshListAndStatus(client);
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
      if (clientRef.current) void refreshListAndStatus(clientRef.current, search);
    }, 180);
    return () => window.clearTimeout(t);
  }, [search, connState, refreshListAndStatus]);

  const statusLabel =
    connState === 'connected'
      ? `${s.coreConnected} · ${status?.port ?? '…'}`
      : connState === 'connecting'
        ? s.coreConnecting
        : connState === 'detached'
          ? s.coreDetached
          : s.coreDisconnected;

  const statusDotClass = (s: SessionListItem) => {
    if (s.running) return 'running';
    if (s.status === 'ask') return 'ask';
    if (s.status === 'error') return 'error';
    if (s.status === 'unread') return 'unread';
    return '';
  };

  return (
    <div className="devx-shell">
      <aside className="devx-drawer">
        <div className="devx-mode-switch" role="tablist" aria-label="Режим работы">
          <button
            type="button"
            className={`devx-mode-btn ${mode === 'chat' ? 'active' : ''}`}
            onClick={() => setMode('chat')}
          >
            <IconMessageCircle size={16} stroke={1.8} />
            {s.chatMode}
          </button>
          <button
            type="button"
            className={`devx-mode-btn ${mode === 'agent' ? 'active' : ''}`}
            onClick={() => setMode('agent')}
          >
            <IconTerminal2 size={16} stroke={1.8} />
            {s.agentMode}
          </button>
        </div>

        <button
          type="button"
          className="devx-new-btn"
          disabled={connState !== 'connected'}
          onClick={() => {
            if (mode === 'agent') setFolderPickerOpen(true);
            else if (clientRef.current) void refreshListAndStatus(clientRef.current);
          }}
        >
          <IconPlus size={16} stroke={1.8} />
          {mode === 'chat' ? s.newChat : s.newAgentSession}
        </button>

        <div className="devx-search-box">
          <IconSearch size={14} color="var(--devx-text-secondary)" />
          <input
            type="text"
            placeholder={s.searchSessions}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="devx-section-label">
          {mode === 'chat' ? s.recentChats : s.agentSessions}
        </div>

        <div className="devx-session-list">
          {sessions.length === 0 ? (
            <div className="devx-session-meta" style={{ padding: '8px 6px' }}>
              {connState === 'connected' ? 'Пока нет сохранённых сессий' : 'Появятся после подключения к ядру'}
            </div>
          ) : (
            sessions.map((item) => {
              const dot = statusDotClass(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`devx-session-item ${activeSessionId === item.id ? 'active' : ''}`}
                  onClick={() => void openSession({ id: item.id })}
                >
                  <span className="devx-session-row">
                    {dot && <span className={`devx-sess-dot ${dot}`} />}
                    <span className="devx-session-title">{item.title || 'Без названия'}</span>
                  </span>
                  <span className="devx-session-meta">
                    {item.terminal ? 'терминал · ' : ''}
                    {item.cwd || 'без папки'}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <button
          type="button"
          className="devx-drawer-footer-btn"
          onClick={() => setSettingsOpen(true)}
        >
          <IconSettings size={16} stroke={1.8} />
          <span>{s.settings}</span>
        </button>
      </aside>

      <main className="devx-main">
        <header className="devx-topbar">
          <div className="devx-brand">
            <span>DevX Desktop</span>
            <span className="devx-status-pill" title={connDetail || statusLabel}>
              <span
                className={`devx-dot ${
                  connState === 'connected' ? 'connected' : connState === 'error' ? 'error' : ''
                }`}
              />
              {statusLabel}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {connState === 'connected' && (
              <button
                type="button"
                className="devx-theme-select"
                onClick={() => clientRef.current && void refreshListAndStatus(clientRef.current)}
                title="Обновить статус"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <IconRefresh size={15} stroke={1.8} />
              </button>
            )}
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconPalette size={16} stroke={1.8} color="var(--devx-text-secondary)" />
              <select
                aria-label="Тема оформления"
                className="devx-theme-select"
                value={theme}
                onChange={(e) => setTheme(e.target.value as ThemeId)}
              >
                {THEME_LIST.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </header>

        {mode === 'agent' && activeSessionId && clientRef.current ? (
          <AgentWorkspace
            client={clientRef.current}
            onDeleted={() => {
              clearSession();
              if (clientRef.current) void refreshListAndStatus(clientRef.current);
            }}
          />
        ) : (
          <section className="devx-stage">
            <div className="devx-hero">
              <h1 className="devx-greeting">
                {mode === 'chat' ? 'Чем займёмся сегодня?' : 'Рабочее пространство агента'}
              </h1>
              <p className="devx-reply-sample">
                {mode === 'chat'
                  ? 'Интерфейс и палитры синхронизированы с мобильным приложением DevX Android (Inter + Source Serif 4). На этапе 5 здесь появятся ветвящиеся чаты, проекты и блокноты.'
                  : 'Выберите существующую сессию слева или откройте папку проекта, чтобы начать работу с автономным агентом.'}
              </p>

              {mode === 'agent' && connState === 'connected' && (
                <div>
                  <button
                    type="button"
                    className="devx-btn primary"
                    onClick={() => setFolderPickerOpen(true)}
                  >
                    <IconFolderPlus size={16} />
                    {s.chooseFolder}
                  </button>
                </div>
              )}

              <div className="devx-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 500 }}>Состояние ядра devx serve</span>
                  <span className="devx-session-meta">
                    {status ? `${status.managedBy} · v${status.version}` : connDetail || 'ожидание'}
                  </span>
                </div>
                <div className="devx-card-grid">
                  <div className="devx-stat">
                    <div className="devx-stat-label">PID / Порт</div>
                    <div className="devx-stat-value">{status ? `${status.pid} / ${status.port}` : '—'}</div>
                  </div>
                  <div className="devx-stat">
                    <div className="devx-stat-label">Клиенты</div>
                    <div className="devx-stat-value">{status ? status.clients.length : 0}</div>
                  </div>
                  <div className="devx-stat">
                    <div className="devx-stat-label">Сессии</div>
                    <div className="devx-stat-value">{sessions.length}</div>
                  </div>
                  <div className="devx-stat">
                    <div className="devx-stat-label">Remote</div>
                    <div className="devx-stat-value">{status?.remote?.running ? 'Включён' : 'Выкл'}</div>
                  </div>
                </div>
              </div>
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
            void openSession({ cwd });
          }}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          client={clientRef.current}
          connected={connState === 'connected'}
          theme={theme}
          lang={lang}
          onThemeChange={setTheme}
          onLangChange={(next) => {
            setLang(next);
            saveLang(next);
          }}
          onProvidersChanged={setProviders}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
