import { useEffect, useMemo, useState } from 'react';
import {
  IconAdjustments,
  IconArrowLeft,
  IconBell,
  IconBolt,
  IconCheck,
  IconChevronRight,
  IconCloud,
  IconDevices,
  IconInfoCircle,
  IconLanguage,
  IconLock,
  IconMoodSmile,
  IconNotes,
  IconPalette,
  IconPlug,
  IconPlus,
  IconServer,
  IconTrash,
  IconUser,
} from '@tabler/icons-react';
import type { DesktopCoreClient, ServeStatus } from '../../api/coreClient';
import { LANGUAGES, LangId, stringsFor } from '../../i18n';
import { PALETTES, ThemeId } from '../../styles/themes';
import type { ProviderInfo } from '../../stores/agentStore';

export type SettingsSectionId =
  | 'profile'
  | 'persona'
  | 'memory'
  | 'skills'
  | 'providers'
  | 'mcp'
  | 'limits'
  | 'appearance'
  | 'language'
  | 'notifications'
  | 'data'
  | 'remote'
  | 'about';

interface AvailableProvider {
  id: string;
  name: string;
  baseUrl: string;
}

interface McpServerItem {
  name: string;
  command?: string;
  args?: string[];
  url?: string;
  hasEnv?: boolean;
}

interface CoreSettings {
  language: string;
  theme: string;
  provider: string;
  model: string;
  maxIterations: number;
  maxContextTokens: number;
  remote: { enabled: boolean; name: string; port: number; relay: boolean };
  autostart: boolean;
}

const QUICK_THEMES: ThemeId[] = ['system', 'black', 'light'];
const OTHER_THEMES: Array<Exclude<ThemeId, 'system'>> = [
  'gray',
  'midnight',
  'forest',
  'dusk',
  'ember',
  'ocean',
  'paper',
  'sakura',
  'mint',
];

export function SettingsView({
  client,
  connected,
  serveStatus,
  theme,
  lang,
  initialSection = 'appearance',
  onThemeChange,
  onLangChange,
  onProvidersChanged,
  onBack,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
  serveStatus: ServeStatus | null;
  theme: ThemeId;
  lang: LangId;
  initialSection?: SettingsSectionId;
  onThemeChange: (t: ThemeId) => void;
  onLangChange: (l: LangId) => void;
  onProvidersChanged: (providers: ProviderInfo[]) => void;
  onBack: () => void;
}) {
  const s = stringsFor(lang);
  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Local profile/appearance flags
  const [nickname, setNickname] = useState<string>(() => {
    try { return localStorage.getItem('devx.nickname') || ''; } catch { return ''; }
  });
  const [blurGlass, setBlurGlass] = useState<boolean>(() => {
    try { return localStorage.getItem('devx.blur') !== '0'; } catch { return true; }
  });
  const [notifyDone, setNotifyDone] = useState<boolean>(() => {
    try { return localStorage.getItem('devx.notify') !== '0'; } catch { return true; }
  });

  // Providers
  const [configured, setConfigured] = useState<ProviderInfo[]>([]);
  const [available, setAvailable] = useState<AvailableProvider[]>([]);
  const [provQuery, setProvQuery] = useState('');
  const [editingKeyFor, setEditingKeyFor] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customKey, setCustomKey] = useState('');

  // MCP
  const [mcpServers, setMcpServers] = useState<McpServerItem[]>([]);
  const [mcpName, setMcpName] = useState('');
  const [mcpMode, setMcpMode] = useState<'stdio' | 'http'>('stdio');
  const [mcpCmd, setMcpCmd] = useState('');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');

  // General / Limits / Remote
  const [coreSettings, setCoreSettings] = useState<CoreSettings | null>(null);
  const [autostartSupported, setAutostartSupported] = useState(false);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [maxIterDraft, setMaxIterDraft] = useState('50');
  const [maxCtxDraft, setMaxCtxDraft] = useState('0');
  const [pcNameDraft, setPcNameDraft] = useState('');

  const loadAll = async () => {
    if (!client || !connected) return;
    setError(null);
    try {
      const [provRes, mcpRes, setRes, autoRes] = await Promise.all([
        client.call<{ providers: ProviderInfo[]; available: AvailableProvider[] }>('providers.list'),
        client.call<{ servers: McpServerItem[] }>('mcp.list'),
        client.call<{ settings: CoreSettings }>('settings.get'),
        client.call<{ supported: boolean; enabled: boolean }>('settings.autostart.get'),
      ]);
      setConfigured(provRes.providers ?? []);
      setAvailable(provRes.available ?? []);
      onProvidersChanged(provRes.providers ?? []);
      setMcpServers(mcpRes.servers ?? []);
      setCoreSettings(setRes.settings);
      setMaxIterDraft(String(setRes.settings.maxIterations ?? 50));
      setMaxCtxDraft(String(setRes.settings.maxContextTokens ?? 0));
      setPcNameDraft(setRes.settings.remote?.name ?? '');
      setAutostartSupported(Boolean(autoRes.supported));
      setAutostartEnabled(Boolean(autoRes.enabled));
    } catch (err: any) {
      setError(err?.message ?? 'Не удалось загрузить настройки');
    }
  };

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    void loadAll();
  }, [connected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  const filteredAvailable = useMemo(() => {
    const q = provQuery.trim().toLowerCase();
    const list = q
      ? available.filter((p) => p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q))
      : available;
    return list.slice(0, 60);
  }, [available, provQuery]);

  const selectTheme = async (next: ThemeId) => {
    onThemeChange(next);
    if (client && connected) {
      await client.call('settings.patch', { patch: { theme: next } }).catch(() => {});
    }
  };

  const selectLanguage = async (next: LangId) => {
    onLangChange(next);
    if (client && connected) {
      await client.call('settings.patch', { patch: { language: next } }).catch(() => {});
    }
  };

  const saveKey = async (id: string) => {
    if (!client || !keyDraft.trim()) return;
    setError(null);
    try {
      await client.call('provider.key', { id, apiKey: keyDraft.trim() });
      setEditingKeyFor(null);
      setKeyDraft('');
      setNotice(`Ключ для ${id} сохранён.`);
      await loadAll();
    } catch (err: any) {
      setError(err?.message ?? 'Ошибка сохранения ключа');
    }
  };

  const setCurrentProvider = async (id: string) => {
    if (!client) return;
    setError(null);
    try {
      await client.call('settings.patch', { patch: { provider: id } });
      setNotice(`Провайдер ${id} выбран по умолчанию.`);
      await loadAll();
    } catch (err: any) {
      setError(err?.message ?? 'Не удалось переключить провайдера');
    }
  };

  const addCustomProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setError(null);
    try {
      await client.call('provider.add', {
        name: customName.trim(),
        baseUrl: customUrl.trim(),
        apiKey: customKey.trim() || undefined,
      });
      setCustomName('');
      setCustomUrl('');
      setCustomKey('');
      setNotice('Провайдер добавлен.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message ?? 'Не удалось добавить провайдера');
    }
  };

  const removeCustomProvider = async (id: string) => {
    if (!client) return;
    setError(null);
    try {
      await client.call('provider.remove', { id });
      await loadAll();
    } catch (err: any) {
      setError(err?.message ?? 'Не удалось удалить провайдера');
    }
  };

  const addMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setError(null);
    try {
      if (mcpMode === 'http') {
        await client.call('mcp.add', { name: mcpName.trim(), url: mcpUrl.trim() });
      } else {
        await client.call('mcp.add', {
          name: mcpName.trim(),
          command: mcpCmd.trim(),
          args: mcpArgs.trim() ? mcpArgs.trim().split(/\s+/) : [],
        });
      }
      setMcpName('');
      setMcpCmd('');
      setMcpArgs('');
      setMcpUrl('');
      setNotice('MCP-сервер добавлен.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message ?? 'Не удалось добавить MCP-сервер');
    }
  };

  const removeMcp = async (name: string) => {
    if (!client) return;
    setError(null);
    try {
      await client.call('mcp.remove', { name });
      await loadAll();
    } catch (err: any) {
      setError(err?.message ?? 'Не удалось удалить MCP-сервер');
    }
  };

  const saveLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setError(null);
    try {
      await client.call('settings.patch', {
        patch: {
          maxIterations: Number(maxIterDraft) || 50,
          maxContextTokens: Number(maxCtxDraft) || 0,
        },
      });
      setNotice('Параметры агента сохранены.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message ?? 'Ошибка сохранения');
    }
  };

  const savePcName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !pcNameDraft.trim()) return;
    setError(null);
    try {
      await client.call('settings.patch', { patch: { remote: { name: pcNameDraft.trim() } } });
      setNotice('Имя компьютера обновлено.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message ?? 'Ошибка сохранения имени');
    }
  };

  const toggleAutostart = async () => {
    if (!client) return;
    setError(null);
    try {
      const res = await client.call<{ enabled: boolean }>('settings.autostart.set', { enabled: !autostartEnabled });
      setAutostartEnabled(Boolean(res.enabled));
    } catch (err: any) {
      setError(err?.message ?? 'Не удалось изменить автозапуск');
    }
  };

  const enableRemoteNow = async () => {
    if (!client) return;
    setError(null);
    try {
      await client.call('remote.enable');
      setNotice('Devx Remote включён.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message ?? 'Не удалось включить Remote');
    }
  };

  const renderThemeTile = (id: ThemeId) => {
    const p = id === 'system' ? PALETTES.black : PALETTES[id];
    const label = id === 'system' ? 'Системная' : p.label;
    const active = theme === id;
    return (
      <button
        key={id}
        type="button"
        className={`devx-theme-tile ${active ? 'active' : ''}`}
        onClick={() => void selectTheme(id)}
      >
        <div className="devx-theme-swatch" style={{ background: p.bg, borderColor: p.outline }}>
          <span className="devx-swatch-bar" style={{ background: p.drawer }} />
          <span className="devx-swatch-dot" style={{ background: p.accent }} />
        </div>
        <div className="devx-theme-tile-foot">
          <span>{label}</span>
          {active && <IconCheck size={14} />}
        </div>
      </button>
    );
  };

  const groups: Array<{
    label?: string;
    items: Array<{ id: SettingsSectionId; title: string; icon: React.ReactNode; value?: string }>;
  }> = [
    {
      items: [{ id: 'profile', title: 'Имя', icon: <IconUser size={18} stroke={1.65} />, value: nickname || undefined }],
    },
    {
      label: 'Личное',
      items: [
        { id: 'persona', title: 'Характер', icon: <IconMoodSmile size={18} stroke={1.65} /> },
        { id: 'memory', title: 'Память', icon: <IconNotes size={18} stroke={1.65} /> },
        { id: 'skills', title: 'Навыки', icon: <IconBolt size={18} stroke={1.65} /> },
      ],
    },
    {
      label: 'Ассистент',
      items: [
        { id: 'providers', title: s.tabProviders, icon: <IconCloud size={18} stroke={1.65} /> },
        { id: 'mcp', title: 'Возможности и MCP', icon: <IconPlug size={18} stroke={1.65} /> },
        { id: 'limits', title: 'Лимиты агента', icon: <IconAdjustments size={18} stroke={1.65} /> },
      ],
    },
    {
      label: 'Общие',
      items: [
        { id: 'appearance', title: s.tabAppearance, icon: <IconPalette size={18} stroke={1.65} />, value: theme === 'system' ? 'Системная' : PALETTES[theme].label },
        { id: 'language', title: 'Язык', icon: <IconLanguage size={18} stroke={1.65} />, value: LANGUAGES.find((l) => l.id === lang)?.name },
        { id: 'notifications', title: 'Уведомления', icon: <IconBell size={18} stroke={1.65} /> },
      ],
    },
    {
      label: 'Данные и устройства',
      items: [
        { id: 'data', title: 'Данные и защита', icon: <IconLock size={18} stroke={1.65} /> },
        { id: 'remote', title: 'Синхронизация и Remote', icon: <IconDevices size={18} stroke={1.65} /> },
        { id: 'about', title: 'О приложении', icon: <IconInfoCircle size={18} stroke={1.65} /> },
      ],
    },
  ];

  const activeTitle =
    groups.flatMap((g) => g.items).find((i) => i.id === section)?.title ?? s.settingsTitle;

  return (
    <div className="devx-settings-screen">
      <aside className="devx-settings-nav">
        <div className="devx-settings-nav-head">
          <button type="button" className="devx-back-btn" onClick={onBack}>
            <IconArrowLeft size={18} stroke={1.8} />
            <span>Назад</span>
          </button>
          <h1 className="devx-settings-heading">{s.settingsTitle}</h1>
        </div>

        <div className="devx-settings-nav-scroll">
          {groups.map((grp, gi) => (
            <div key={gi} className="devx-settings-nav-group">
              {grp.label && <div className="devx-android-sec-label">{grp.label}</div>}
              <div className="devx-android-group">
                {grp.items.map((item, idx) => (
                  <div key={item.id}>
                    {idx > 0 && <div className="devx-android-divider" />}
                    <button
                      type="button"
                      className={`devx-android-row ${section === item.id ? 'active' : ''}`}
                      onClick={() => {
                        setSection(item.id);
                        setError(null);
                        setNotice(null);
                      }}
                    >
                      <span className="devx-android-row-left">
                        <span className="devx-android-row-icon">{item.icon}</span>
                        <span className="devx-android-row-title">{item.title}</span>
                      </span>
                      <span className="devx-android-row-right">
                        {item.value && <span className="devx-android-row-val">{item.value}</span>}
                        <IconChevronRight size={16} stroke={1.6} />
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </aside>

      <main className="devx-settings-content">
        <div className="devx-settings-content-inner">
          <h2 className="devx-settings-page-title">{activeTitle}</h2>

          {error && <div className="devx-inline-error">{error}</div>}
          {notice && <div className="devx-feed-notice">{notice}</div>}

          {section === 'appearance' && (
            <div className="devx-settings-stack">
              <div className="devx-android-sec-label">{s.quickThemes}</div>
              <div className="devx-theme-grid">{QUICK_THEMES.map(renderThemeTile)}</div>

              <div className="devx-android-sec-label">{s.otherThemes}</div>
              <div className="devx-theme-grid">{OTHER_THEMES.map(renderThemeTile)}</div>

              <div className="devx-android-sec-label">Эффекты</div>
              <div className="devx-android-group">
                <div className="devx-android-static-row">
                  <div>
                    <div className="devx-android-row-title">Размытое стекло</div>
                    <div className="devx-session-meta">Полупрозрачные поверхности карточек и меню</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={blurGlass}
                    className={`devx-switch ${blurGlass ? 'on' : ''}`}
                    onClick={() => {
                      const next = !blurGlass;
                      setBlurGlass(next);
                      try { localStorage.setItem('devx.blur', next ? '1' : '0'); } catch {}
                    }}
                  >
                    <span className="devx-switch-thumb" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {section === 'providers' && (
            <div className="devx-settings-stack">
              {!connected ? (
                <div className="devx-feed-notice">Ядро не подключено. Запустите или переподключите ядро, чтобы управлять провайдерами.</div>
              ) : (
                <>
                  <div className="devx-android-sec-label">{s.configuredProviders}</div>
                  {configured.map((p) => (
                    <div key={p.id} className="devx-settings-row-card">
                      <div className="devx-settings-row-top">
                        <div>
                          <div style={{ fontWeight: 500 }}>
                            {p.name} {p.current && <span className="devx-badge">{s.currentBadge}</span>}
                          </div>
                          <div className="devx-session-meta">{p.baseUrl}</div>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {!p.current && (
                            <button type="button" className="devx-btn" onClick={() => void setCurrentProvider(p.id)}>
                              {s.setCurrent}
                            </button>
                          )}
                          <button
                            type="button"
                            className="devx-btn"
                            onClick={() => {
                              setEditingKeyFor(editingKeyFor === p.id ? null : p.id);
                              setKeyDraft('');
                            }}
                          >
                            {s.setKey}
                          </button>
                          {p.custom && (
                            <button
                              type="button"
                              className="devx-icon-btn danger"
                              onClick={() => void removeCustomProvider(p.id)}
                              title={s.remove}
                            >
                              <IconTrash size={15} />
                            </button>
                          )}
                        </div>
                      </div>
                      {editingKeyFor === p.id && (
                        <div className="devx-inline-form">
                          <input
                            type="password"
                            className="devx-input"
                            placeholder="Введите API-ключ…"
                            value={keyDraft}
                            onChange={(e) => setKeyDraft(e.target.value)}
                          />
                          <button type="button" className="devx-btn primary" onClick={() => void saveKey(p.id)}>
                            {s.saveKey}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}

                  <div className="devx-android-sec-label">{s.addCustomProvider}</div>
                  <form className="devx-settings-row-card" onSubmit={(e) => void addCustomProvider(e)}>
                    <div className="devx-inline-form">
                      <input
                        type="text"
                        className="devx-input"
                        placeholder="Название (напр. Local Ollama)"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        required
                      />
                      <input
                        type="text"
                        className="devx-input"
                        placeholder="https://.../v1"
                        value={customUrl}
                        onChange={(e) => setCustomUrl(e.target.value)}
                        required
                      />
                    </div>
                    <div className="devx-inline-form">
                      <input
                        type="password"
                        className="devx-input"
                        placeholder="API-ключ (необязательно)"
                        value={customKey}
                        onChange={(e) => setCustomKey(e.target.value)}
                      />
                      <button type="submit" className="devx-btn primary">
                        <IconPlus size={14} />
                        {s.add}
                      </button>
                    </div>
                  </form>

                  <div className="devx-android-sec-label">{s.availableProviders}</div>
                  <input
                    type="text"
                    className="devx-input"
                    placeholder={s.searchProviders}
                    value={provQuery}
                    onChange={(e) => setProvQuery(e.target.value)}
                  />
                  <div className="devx-avail-list">
                    {filteredAvailable.map((p) => (
                      <div key={p.id} className="devx-settings-row-card">
                        <div className="devx-settings-row-top">
                          <div>
                            <div style={{ fontWeight: 500 }}>{p.name}</div>
                            <div className="devx-session-meta">{p.baseUrl}</div>
                          </div>
                          <button
                            type="button"
                            className="devx-btn"
                            onClick={() => {
                              setEditingKeyFor(editingKeyFor === p.id ? null : p.id);
                              setKeyDraft('');
                            }}
                          >
                            {s.setKey}
                          </button>
                        </div>
                        {editingKeyFor === p.id && (
                          <div className="devx-inline-form">
                            <input
                              type="password"
                              className="devx-input"
                              placeholder="Введите API-ключ…"
                              value={keyDraft}
                              onChange={(e) => setKeyDraft(e.target.value)}
                            />
                            <button type="button" className="devx-btn primary" onClick={() => void saveKey(p.id)}>
                              {s.saveKey}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {section === 'mcp' && (
            <div className="devx-settings-stack">
              {!connected ? (
                <div className="devx-feed-notice">Ядро не подключено.</div>
              ) : (
                <>
                  <div className="devx-android-sec-label">{s.mcpServers}</div>
                  {mcpServers.length === 0 ? (
                    <div className="devx-feed-notice">Пользовательские MCP-серверы не добавлены.</div>
                  ) : (
                    <div className="devx-android-group">
                      {mcpServers.map((m, i) => (
                        <div key={m.name}>
                          {i > 0 && <div className="devx-android-divider" />}
                          <div className="devx-android-static-row">
                            <div>
                              <div className="devx-android-row-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <IconServer size={15} />
                                {m.name}
                              </div>
                              <div className="devx-session-meta" style={{ fontFamily: 'var(--font-mono)' }}>
                                {m.url || [m.command, ...(m.args ?? [])].join(' ')}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="devx-icon-btn danger"
                              onClick={() => void removeMcp(m.name)}
                              title={s.remove}
                            >
                              <IconTrash size={15} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="devx-android-sec-label">{s.addMcpServer}</div>
                  <form className="devx-settings-row-card" onSubmit={(e) => void addMcp(e)}>
                    <div className="devx-seg" style={{ alignSelf: 'flex-start' }}>
                      <button
                        type="button"
                        className={`devx-seg-btn ${mcpMode === 'stdio' ? 'active' : ''}`}
                        onClick={() => setMcpMode('stdio')}
                      >
                        Команда (stdio)
                      </button>
                      <button
                        type="button"
                        className={`devx-seg-btn ${mcpMode === 'http' ? 'active' : ''}`}
                        onClick={() => setMcpMode('http')}
                      >
                        HTTP URL
                      </button>
                    </div>
                    <input
                      type="text"
                      className="devx-input"
                      placeholder="Имя сервера (напр. github)"
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      required
                    />
                    {mcpMode === 'http' ? (
                      <input
                        type="text"
                        className="devx-input"
                        placeholder="https://..."
                        value={mcpUrl}
                        onChange={(e) => setMcpUrl(e.target.value)}
                        required
                      />
                    ) : (
                      <div className="devx-inline-form">
                        <input
                          type="text"
                          className="devx-input"
                          placeholder="Команда (напр. npx)"
                          value={mcpCmd}
                          onChange={(e) => setMcpCmd(e.target.value)}
                          required
                        />
                        <input
                          type="text"
                          className="devx-input"
                          placeholder="Аргументы через пробел"
                          value={mcpArgs}
                          onChange={(e) => setMcpArgs(e.target.value)}
                        />
                      </div>
                    )}
                    <div>
                      <button type="submit" className="devx-btn primary">
                        <IconPlus size={14} />
                        {s.add}
                      </button>
                    </div>
                  </form>
                </>
              )}
            </div>
          )}

          {section === 'limits' && (
            <div className="devx-settings-stack">
              {!connected || !coreSettings ? (
                <div className="devx-feed-notice">Ядро не подключено.</div>
              ) : (
                <>
                  <form className="devx-settings-row-card" onSubmit={(e) => void saveLimits(e)}>
                    <div className="devx-tool-label">{s.maxIterationsLabel}</div>
                    <input
                      type="number"
                      min={1}
                      className="devx-input"
                      value={maxIterDraft}
                      onChange={(e) => setMaxIterDraft(e.target.value)}
                    />
                    <div className="devx-tool-label">{s.maxContextLabel}</div>
                    <input
                      type="number"
                      min={0}
                      className="devx-input"
                      value={maxCtxDraft}
                      onChange={(e) => setMaxCtxDraft(e.target.value)}
                    />
                    <div>
                      <button type="submit" className="devx-btn primary">
                        {s.save}
                      </button>
                    </div>
                  </form>

                  <div className="devx-android-group">
                    <div className="devx-android-static-row">
                      <div>
                        <div className="devx-android-row-title">{s.autostartLabel}</div>
                        <div className="devx-session-meta">
                          {autostartSupported ? (autostartEnabled ? 'Включён' : 'Выключен') : 'Не поддерживается'}
                        </div>
                      </div>
                      {autostartSupported && (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={autostartEnabled}
                          className={`devx-switch ${autostartEnabled ? 'on' : ''}`}
                          onClick={() => void toggleAutostart()}
                        >
                          <span className="devx-switch-thumb" />
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {section === 'language' && (
            <div className="devx-android-group">
              {LANGUAGES.map((item, idx) => (
                <div key={item.id}>
                  {idx > 0 && <div className="devx-android-divider" />}
                  <button
                    type="button"
                    className="devx-android-row"
                    onClick={() => void selectLanguage(item.id)}
                  >
                    <span className="devx-android-row-title">{item.name}</span>
                    {lang === item.id && <IconCheck size={16} />}
                  </button>
                </div>
              ))}
            </div>
          )}

          {section === 'remote' && (
            <div className="devx-settings-stack">
              <div className="devx-android-sec-label">Ядро devx serve</div>
              <div className="devx-android-group">
                <div className="devx-android-static-row">
                  <span className="devx-android-row-title">Состояние</span>
                  <span className="devx-android-row-val">
                    {connected && serveStatus
                      ? `Работает · PID ${serveStatus.pid} · порт ${serveStatus.port}`
                      : 'Не подключено'}
                  </span>
                </div>
                <div className="devx-android-divider" />
                <div className="devx-android-static-row">
                  <span className="devx-android-row-title">Подключённые клиенты</span>
                  <span className="devx-android-row-val">{serveStatus ? serveStatus.clients.length : 0}</span>
                </div>
                <div className="devx-android-divider" />
                <div className="devx-android-static-row">
                  <span className="devx-android-row-title">Devx Remote (доступ с телефона)</span>
                  <span className="devx-android-row-right">
                    <span className="devx-android-row-val">
                      {coreSettings?.remote?.enabled ? `порт ${coreSettings.remote.port || '—'}` : 'Выкл'}
                    </span>
                    {connected && coreSettings && !coreSettings.remote.enabled && (
                      <button type="button" className="devx-btn primary" onClick={() => void enableRemoteNow()}>
                        {s.enableRemote}
                      </button>
                    )}
                  </span>
                </div>
              </div>

              {connected && coreSettings && (
                <form className="devx-settings-row-card" onSubmit={(e) => void savePcName(e)}>
                  <div className="devx-tool-label">{s.computerNameLabel}</div>
                  <div className="devx-inline-form">
                    <input
                      type="text"
                      className="devx-input"
                      value={pcNameDraft}
                      onChange={(e) => setPcNameDraft(e.target.value)}
                    />
                    <button type="submit" className="devx-btn primary">
                      {s.save}
                    </button>
                  </div>
                </form>
              )}

              <div className="devx-feed-notice">
                Синхронизация чатов, блокнотов и памяти с телефоном (QR + 6-значный код, WebDAV / папка) появится на Этапе 6.
              </div>
            </div>
          )}

          {section === 'profile' && (
            <div className="devx-settings-stack">
              <div className="devx-settings-row-card">
                <div className="devx-tool-label">Как ассистент может обращаться к вам</div>
                <div className="devx-inline-form">
                  <input
                    type="text"
                    className="devx-input"
                    placeholder="Ваше имя…"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                  />
                  <button
                    type="button"
                    className="devx-btn primary"
                    onClick={() => {
                      try { localStorage.setItem('devx.nickname', nickname.trim()); } catch {}
                      setNotice('Имя сохранено.');
                    }}
                  >
                    {s.save}
                  </button>
                </div>
              </div>
            </div>
          )}

          {section === 'notifications' && (
            <div className="devx-android-group">
              <div className="devx-android-static-row">
                <div>
                  <div className="devx-android-row-title">Уведомлять о завершении ответа</div>
                  <div className="devx-session-meta">Когда окно свёрнуто в трей или не в фокусе</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={notifyDone}
                  className={`devx-switch ${notifyDone ? 'on' : ''}`}
                  onClick={() => {
                    const next = !notifyDone;
                    setNotifyDone(next);
                    try { localStorage.setItem('devx.notify', next ? '1' : '0'); } catch {}
                  }}
                >
                  <span className="devx-switch-thumb" />
                </button>
              </div>
            </div>
          )}

          {(section === 'persona' || section === 'memory' || section === 'skills') && (
            <div className="devx-android-group">
              <div className="devx-android-static-row">
                <div>
                  <div className="devx-android-row-title">{activeTitle}</div>
                  <div className="devx-session-meta">
                    Полное управление (13 шкал характера, заметки памяти, навыки и блокноты как в Android) подключается на Этапе 5.
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'data' && (
            <div className="devx-android-group">
              <div className="devx-android-static-row">
                <div>
                  <div className="devx-android-row-title">Локальное хранилище</div>
                  <div className="devx-session-meta">
                    Все чаты, сессии и конфигурация хранятся локально в ~/.devx и ~/.devxrc.json. Внешний сервер не используется.
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'about' && (
            <div className="devx-android-group">
              <div className="devx-android-static-row">
                <span className="devx-android-row-title">DevX Desktop</span>
                <span className="devx-android-row-val">v0.1.0</span>
              </div>
              <div className="devx-android-divider" />
              <div className="devx-android-static-row">
                <span className="devx-android-row-title">Ядро devx</span>
                <span className="devx-android-row-val">{serveStatus ? `v${serveStatus.version}` : 'не подключено'}</span>
              </div>
              <div className="devx-android-divider" />
              <div className="devx-android-static-row">
                <span className="devx-android-row-title">Лицензия</span>
                <span className="devx-android-row-val">MIT · SIL OFL (Inter, Source Serif 4)</span>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
