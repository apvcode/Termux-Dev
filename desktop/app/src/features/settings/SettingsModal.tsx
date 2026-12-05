import { useEffect, useMemo, useState } from 'react';
import {
  IconCheck,
  IconKey,
  IconLanguage,
  IconPalette,
  IconPlug,
  IconPlus,
  IconServer,
  IconSettings,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { LANGUAGES, LangId, stringsFor } from '../../i18n';
import { PALETTES, ThemeId } from '../../styles/themes';
import type { ProviderInfo } from '../../stores/agentStore';

type Tab = 'appearance' | 'providers' | 'mcp' | 'general';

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

export function SettingsModal({
  client,
  connected,
  theme,
  lang,
  onThemeChange,
  onLangChange,
  onProvidersChanged,
  onClose,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
  theme: ThemeId;
  lang: LangId;
  onThemeChange: (t: ThemeId) => void;
  onLangChange: (l: LangId) => void;
  onProvidersChanged: (providers: ProviderInfo[]) => void;
  onClose: () => void;
}) {
  const s = stringsFor(lang);
  const [tab, setTab] = useState<Tab>('appearance');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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

  // General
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
    void loadAll();
  }, [connected]);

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

  const saveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setError(null);
    try {
      await client.call('settings.patch', {
        patch: {
          maxIterations: Number(maxIterDraft) || 50,
          maxContextTokens: Number(maxCtxDraft) || 0,
          remote: pcNameDraft.trim() ? { name: pcNameDraft.trim() } : undefined,
        },
      });
      setNotice('Настройки сохранены.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message ?? 'Ошибка сохранения настроек');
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
      setNotice('Devx Remote запущен.');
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

  return (
    <div className="devx-modal-backdrop" onClick={onClose}>
      <div className="devx-modal devx-settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="devx-modal-head">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500, fontSize: 17 }}>
            <IconSettings size={19} />
            {s.settingsTitle}
          </span>
          <button type="button" className="devx-icon-btn" onClick={onClose} aria-label={s.close}>
            <IconX size={18} />
          </button>
        </div>

        <div className="devx-settings-tabs" role="tablist">
          <button
            type="button"
            className={`devx-tab-btn ${tab === 'appearance' ? 'active' : ''}`}
            onClick={() => setTab('appearance')}
          >
            <IconPalette size={15} />
            {s.tabAppearance}
          </button>
          <button
            type="button"
            className={`devx-tab-btn ${tab === 'providers' ? 'active' : ''}`}
            onClick={() => setTab('providers')}
          >
            <IconKey size={15} />
            {s.tabProviders}
          </button>
          <button
            type="button"
            className={`devx-tab-btn ${tab === 'mcp' ? 'active' : ''}`}
            onClick={() => setTab('mcp')}
          >
            <IconPlug size={15} />
            {s.tabMcp}
          </button>
          <button
            type="button"
            className={`devx-tab-btn ${tab === 'general' ? 'active' : ''}`}
            onClick={() => setTab('general')}
          >
            <IconLanguage size={15} />
            {s.tabGeneral}
          </button>
        </div>

        {error && <div className="devx-inline-error">{error}</div>}
        {notice && <div className="devx-feed-notice">{notice}</div>}

        <div className="devx-settings-body">
          {tab === 'appearance' && (
            <div className="devx-settings-stack">
              <div className="devx-tool-label">{s.quickThemes}</div>
              <div className="devx-theme-grid">{QUICK_THEMES.map(renderThemeTile)}</div>

              <div className="devx-tool-label" style={{ marginTop: 8 }}>
                {s.otherThemes}
              </div>
              <div className="devx-theme-grid">{OTHER_THEMES.map(renderThemeTile)}</div>
            </div>
          )}

          {tab === 'providers' && (
            <div className="devx-settings-stack">
              {!connected ? (
                <div className="devx-feed-notice">Подключитесь к ядру devx serve, чтобы управлять провайдерами.</div>
              ) : (
                <>
                  <div className="devx-tool-label">{s.configuredProviders}</div>
                  {configured.map((p) => (
                    <div key={p.id} className="devx-settings-row-card">
                      <div className="devx-settings-row-top">
                        <div>
                          <div style={{ fontWeight: 500 }}>
                            {p.name}{' '}
                            {p.current && <span className="devx-badge">{s.currentBadge}</span>}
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

                  <div className="devx-tool-label" style={{ marginTop: 10 }}>
                    {s.addCustomProvider}
                  </div>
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

                  <div className="devx-tool-label" style={{ marginTop: 10 }}>
                    {s.availableProviders}
                  </div>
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

          {tab === 'mcp' && (
            <div className="devx-settings-stack">
              {!connected ? (
                <div className="devx-feed-notice">Подключитесь к ядру devx serve, чтобы управлять MCP-серверами.</div>
              ) : (
                <>
                  <div className="devx-tool-label">{s.mcpServers}</div>
                  {mcpServers.length === 0 ? (
                    <div className="devx-feed-notice">Пользовательские MCP-серверы не добавлены.</div>
                  ) : (
                    mcpServers.map((m) => (
                      <div key={m.name} className="devx-settings-row-card">
                        <div className="devx-settings-row-top">
                          <div>
                            <div style={{ fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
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
                    ))
                  )}

                  <div className="devx-tool-label" style={{ marginTop: 10 }}>
                    {s.addMcpServer}
                  </div>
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

          {tab === 'general' && (
            <div className="devx-settings-stack">
              <div className="devx-settings-row-card">
                <div className="devx-tool-label">{s.languageLabel}</div>
                <div className="devx-lang-grid">
                  {LANGUAGES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`devx-opt-chip ${lang === item.id ? 'selected' : ''}`}
                      onClick={() => void selectLanguage(item.id)}
                    >
                      {item.name}
                    </button>
                  ))}
                </div>
              </div>

              {connected && coreSettings && (
                <>
                  <form className="devx-settings-row-card" onSubmit={(e) => void saveGeneral(e)}>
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
                    <div className="devx-tool-label">{s.computerNameLabel}</div>
                    <input
                      type="text"
                      className="devx-input"
                      value={pcNameDraft}
                      onChange={(e) => setPcNameDraft(e.target.value)}
                    />
                    <div>
                      <button type="submit" className="devx-btn primary">
                        {s.save}
                      </button>
                    </div>
                  </form>

                  <div className="devx-settings-row-card">
                    <div className="devx-settings-row-top">
                      <div>
                        <div style={{ fontWeight: 500 }}>{s.autostartLabel}</div>
                        <div className="devx-session-meta">
                          {autostartSupported ? (autostartEnabled ? 'Включён' : 'Выключен') : 'Не поддерживается на этой ОС'}
                        </div>
                      </div>
                      {autostartSupported && (
                        <button type="button" className="devx-btn" onClick={() => void toggleAutostart()}>
                          {autostartEnabled ? 'Выключить' : 'Включить'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="devx-settings-row-card">
                    <div className="devx-settings-row-top">
                      <div>
                        <div style={{ fontWeight: 500 }}>{s.remoteLabel}</div>
                        <div className="devx-session-meta">
                          {coreSettings.remote.enabled
                            ? `Активен (порт ${coreSettings.remote.port || '—'})`
                            : 'Выключен'}
                        </div>
                      </div>
                      {!coreSettings.remote.enabled && (
                        <button type="button" className="devx-btn primary" onClick={() => void enableRemoteNow()}>
                          {s.enableRemote}
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
