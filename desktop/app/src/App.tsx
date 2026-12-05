import { useEffect, useRef, useState } from 'react';
import {
  IconMessageCircle,
  IconPalette,
  IconPlus,
  IconRefresh,
  IconTerminal2,
} from '@tabler/icons-react';
import {
  DesktopCoreClient,
  ServeStatus,
  SessionListItem,
} from './api/coreClient';
import { applyTheme, getSavedTheme, THEME_LIST, ThemeId } from './styles/themes';

type WorkspaceMode = 'chat' | 'agent';

export function App() {
  const [theme, setTheme] = useState<ThemeId>(() => getSavedTheme());
  const [mode, setMode] = useState<WorkspaceMode>('agent');
  const [connState, setConnState] = useState<'connecting' | 'connected' | 'detached' | 'error'>('connecting');
  const [connDetail, setConnDetail] = useState<string>('');
  const [status, setStatus] = useState<ServeStatus | null>(null);
  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [openedCwd, setOpenedCwd] = useState<string | null>(null);
  const clientRef = useRef<DesktopCoreClient | null>(null);

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mq?.addEventListener('change', onChange);
    return () => mq?.removeEventListener('change', onChange);
  }, [theme]);

  const refreshData = async (client: DesktopCoreClient) => {
    try {
      const [st, list] = await Promise.all([
        client.call<ServeStatus>('serve.status'),
        client.call<{ sessions: SessionListItem[] }>('sessions.list', { limit: 40 }),
      ]);
      setStatus(st);
      setSessions(list.sessions ?? []);
    } catch {}
  };

  useEffect(() => {
    const client = new DesktopCoreClient();
    clientRef.current = client;
    client.onStateChange = (state, detail) => {
      setConnState(state);
      setConnDetail(detail ?? '');
      if (state === 'connected') void refreshData(client);
    };
    client.onGlobal = (e) => {
      if (e?.e === 'sessions') void refreshData(client);
    };
    void client.connect();

    let unlistenCwd: (() => void) | undefined;
    if ('__TAURI_INTERNALS__' in window) {
      void import('@tauri-apps/api/event').then(async ({ listen }) => {
        unlistenCwd = await listen<string>('desktop://open-cwd', (ev) => {
          setMode('agent');
          setOpenedCwd(ev.payload);
        });
      });
    }

    return () => {
      unlistenCwd?.();
      client.close();
    };
  }, []);

  const statusLabel =
    connState === 'connected'
      ? `Ядро подключено · порт ${status?.port ?? '…'}`
      : connState === 'connecting'
        ? 'Подключение к ядру…'
        : connState === 'detached'
          ? 'Предпросмотр UI'
          : 'Ядро не подключено';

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
            Чат
          </button>
          <button
            type="button"
            className={`devx-mode-btn ${mode === 'agent' ? 'active' : ''}`}
            onClick={() => setMode('agent')}
          >
            <IconTerminal2 size={16} stroke={1.8} />
            Агент
          </button>
        </div>

        <button
          type="button"
          className="devx-new-btn"
          onClick={() => clientRef.current && void refreshData(clientRef.current)}
        >
          <IconPlus size={16} stroke={1.8} />
          {mode === 'chat' ? 'Новый чат' : 'Новая сессия агента'}
        </button>

        <div className="devx-section-label">
          {mode === 'chat' ? 'Недавние чаты' : 'Сессии агента'}
        </div>

        <div className="devx-session-list">
          {sessions.length === 0 ? (
            <div className="devx-session-meta" style={{ padding: '8px 6px' }}>
              {connState === 'connected' ? 'Пока нет сохранённых сессий' : 'Появятся после подключения к ядру'}
            </div>
          ) : (
            sessions.map((s) => (
              <button key={s.id} type="button" className="devx-session-item">
                <span className="devx-session-title">{s.title || 'Без названия'}</span>
                <span className="devx-session-meta">
                  {s.terminal ? '● терминал · ' : ''}
                  {s.cwd || 'без папки'}
                </span>
              </button>
            ))
          )}
        </div>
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
                onClick={() => clientRef.current && void refreshData(clientRef.current)}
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

        <section className="devx-stage">
          <div className="devx-hero">
            <h1 className="devx-greeting">
              {mode === 'chat' ? 'Чем займёмся сегодня?' : 'Рабочее пространство агента'}
            </h1>
            <p className="devx-reply-sample">
              {mode === 'chat'
                ? 'Интерфейс и палитры синхронизированы с мобильным приложением DevX Android (Inter + Source Serif 4). На следующем этапе здесь появятся ветвящиеся чаты, проекты и блокноты.'
                : 'Подключено единое ядро devx serve — все сессии терминального CLI и DevX Desktop разделяют одно состояние.'}
            </p>

            {openedCwd && (
              <div className="devx-card">
                <div className="devx-stat-label">Открытая рабочая папка</div>
                <div className="devx-stat-value" style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }}>
                  {openedCwd}
                </div>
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
      </main>
    </div>
  );
}
