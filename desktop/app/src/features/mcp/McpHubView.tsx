import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react';
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconEdit,
  IconExternalLink,
  IconPlug,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconTrash,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { SmoothCollapse } from '../../components/SmoothCollapse';
import { tr, useAppLang } from '../../i18n';
import {
  AndroidModal,
  AndroidSwitch,
  DevxField,
  PillButton,
  SettingsToast,
} from '../settings/SettingsPrimitives';
import { McpBrandIcon } from './McpBrandIcon';
import { splitCliArgs, formatCliArgs } from '../../utils/cliArgs';

interface LiveMcpServer {
  name: string;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  hasEnv?: boolean;
  envKeys?: string[];
  headerKeys?: string[];
  disabled?: boolean;
  lazy?: boolean;
  status: 'connected' | 'connecting' | 'failed' | 'disabled' | 'idle';
  toolsCount: number;
  tools: string[];
  error?: string;
  scope?: string;
  source?: string;
}

interface CatalogField {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  required?: boolean;
  prefix?: string;
}

interface CatalogItem {
  id: string;
  name: string;
  description: string;
  category: 'oauth' | 'gamedev' | 'dev' | 'local' | 'data';
  authType: 'oauth' | 'token' | 'local';
  requiresBin?: 'npx' | 'uvx' | 'node' | 'docker';
  config: {
    command?: string;
    args?: string[];
    url?: string;
    env?: Record<string, string>;
    headers?: Record<string, string>;
  };
  envFields?: CatalogField[];
  headerFields?: CatalogField[];
  argField?: {
    label: string;
    placeholder: string;
    required?: boolean;
    defaultValue?: string;
  };
  agentSetupPrompt?: string;
  docsUrl?: string;
}

type HubTab = 'installed' | 'catalog' | 'custom';
type CatFilter = 'all' | 'oauth' | 'gamedev' | 'dev' | 'local' | 'data';

interface KvRow {
  key: string;
  value: string;
}

function kvToObject(rows: KvRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const k = row.key.trim();
    if (k) out[k] = row.value;
  }
  return out;
}

function objectToKv(obj?: Record<string, string>): KvRow[] {
  if (!obj) return [];
  return Object.entries(obj).map(([key, value]) => ({ key, value: String(value ?? '') }));
}

function statusLabel(status: LiveMcpServer['status'], lang: ReturnType<typeof useAppLang>): string {
  switch (status) {
    case 'connected':
      return tr(lang, 'Подключён');
    case 'connecting':
      return tr(lang, 'Подключение…');
    case 'failed':
      return tr(lang, 'Ошибка');
    case 'disabled':
      return tr(lang, 'Выключен');
    default:
      return tr(lang, 'Ожидает');
  }
}

export function McpHubView({
  client,
  connected,
  onAskAgent,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
  onAskAgent: (prompt: string) => void;
}) {
  const lang = useAppLang();
  const [tab, setTab] = useState<HubTab>('catalog');
  const [servers, setServers] = useState<LiveMcpServer[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [runtimes, setRuntimes] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [busyServer, setBusyServer] = useState<string | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<CatFilter>('all');
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [toast, setToast] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);

  // Connect modal (catalog item requiring token/arg)
  const [connectItem, setConnectItem] = useState<CatalogItem | null>(null);
  const [connectArg, setConnectArg] = useState('');
  const [connectEnv, setConnectEnv] = useState<Record<string, string>>({});
  const [connectHeaders, setConnectHeaders] = useState<Record<string, string>>({});

  // Edit modal
  const [editServer, setEditServer] = useState<LiveMcpServer | null>(null);
  const [editArgs, setEditArgs] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editLazy, setEditLazy] = useState(false);
  const [editKv, setEditKv] = useState<KvRow[]>([]);

  // Custom form
  const [customMode, setCustomMode] = useState<'stdio' | 'http'>('stdio');
  const [customName, setCustomName] = useState('');
  const [customCmd, setCustomCmd] = useState('');
  const [customArgs, setCustomArgs] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customLazy, setCustomLazy] = useState(false);
  const [customKv, setCustomKv] = useState<KvRow[]>([{ key: '', value: '' }]);

  const loadAll = useCallback(
    async (live = true) => {
      if (!client || !connected) return;
      setLoading(true);
      try {
        const [listRes, catRes] = await Promise.all([
          client.call<{ servers?: LiveMcpServer[] }>('mcp.list', { live }),
          client.call<{ items?: CatalogItem[]; runtimes?: Record<string, boolean> }>('mcp.catalog', {}),
        ]);
        const nextServers = Array.isArray(listRes?.servers) ? listRes.servers : [];
        setServers(nextServers);
        if (Array.isArray(catRes?.items)) setCatalog(catRes.items);
        if (catRes?.runtimes) setRuntimes(catRes.runtimes);
      } catch (err: any) {
        setToast({ kind: 'error', text: err?.message || tr(lang, 'Не удалось загрузить список MCP.') });
      } finally {
        setLoading(false);
      }
    },
    [client, connected, lang],
  );

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  useEffect(() => {
    if (!client) return;
    return client.addGlobalListener((ev) => {
      if (ev?.e === 'mcp.updated') {
        void loadAll(false);
      }
    });
  }, [client, loadAll]);

  const installedNames = useMemo(() => new Set(servers.map((s) => s.name)), [servers]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((item) => {
      if (catFilter !== 'all' && item.category !== catFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [catalog, catFilter, search]);

  const handleToggle = async (srv: LiveMcpServer, nextEnabled: boolean) => {
    if (!client) return;
    setBusyServer(srv.name);
    try {
      await client.call('mcp.toggle', { name: srv.name, disabled: !nextEnabled });
      await loadAll(false);
    } catch (err: any) {
      setToast({ kind: 'error', text: err?.message || tr(lang, 'Не удалось переключить сервер.') });
    } finally {
      setBusyServer(null);
    }
  };

  const handleReconnect = async (name: string) => {
    if (!client) return;
    setBusyServer(name);
    try {
      await client.call('mcp.reconnect', { name });
      await loadAll(false);
    } catch (err: any) {
      setToast({ kind: 'error', text: err?.message || tr(lang, 'Ошибка переподключения.') });
    } finally {
      setBusyServer(null);
    }
  };

  const handleRemove = async (name: string) => {
    if (!client) return;
    setBusyServer(name);
    try {
      await client.call('mcp.remove', { name });
      await loadAll(false);
      setToast({ kind: 'notice', text: tr(lang, 'Сервер удалён: {0}', name) });
    } catch (err: any) {
      setToast({ kind: 'error', text: err?.message || tr(lang, 'Не удалось удалить сервер.') });
    } finally {
      setBusyServer(null);
    }
  };

  const handleImport = async (source: 'antigravity' | 'claude' | 'opencode') => {
    setImportMenuOpen(false);
    if (!client) return;
    setLoading(true);
    try {
      const res = await client.call<{ imported?: string[]; total?: number }>('mcp.import', { source });
      const count = res?.imported?.length ?? 0;
      const total = res?.total ?? 0;
      await loadAll(false);
      if (count > 0) {
        setTab('installed');
        setToast({
          kind: 'notice',
          text: tr(lang, 'Импортировано серверов: {0}', String(count)),
        });
      } else if (total > 0) {
        setToast({
          kind: 'notice',
          text: tr(lang, 'Все найденные серверы уже добавлены.'),
        });
      } else {
        setToast({
          kind: 'notice',
          text: tr(lang, 'В этом источнике MCP-серверы не найдены.'),
        });
      }
    } catch (err: any) {
      setToast({ kind: 'error', text: err?.message || tr(lang, 'Ошибка импорта.') });
    } finally {
      setLoading(false);
    }
  };

  const installCatalogItem = async (
    item: CatalogItem,
    extra?: { arg?: string; env?: Record<string, string>; headers?: Record<string, string> },
  ) => {
    if (!client) return;
    if (item.argField?.required && !(extra?.arg ?? '').trim()) {
      setToast({ kind: 'error', text: tr(lang, 'Заполните обязательное поле: {0}', item.argField.label) });
      return;
    }
    for (const f of item.envFields ?? []) {
      if (f.required && !(extra?.env?.[f.key] ?? '').trim()) {
        setToast({ kind: 'error', text: tr(lang, 'Заполните обязательное поле: {0}', f.label) });
        return;
      }
    }
    for (const f of item.headerFields ?? []) {
      if (f.required && !(extra?.headers?.[f.key] ?? '').trim()) {
        setToast({ kind: 'error', text: tr(lang, 'Заполните обязательное поле: {0}', f.label) });
        return;
      }
    }
    setBusyServer(item.id);
    try {
      const config: Record<string, any> = {};
      if (item.config.url) {
        config.url = item.config.url;
        if (extra?.headers && Object.keys(extra.headers).length > 0) {
          config.headers = extra.headers;
        }
      } else {
        config.command = item.config.command;
        const baseArgs = Array.isArray(item.config.args) ? [...item.config.args] : [];
        if (extra?.arg?.trim()) baseArgs.push(extra.arg.trim());
        if (baseArgs.length > 0) config.args = baseArgs;
        if (extra?.env && Object.keys(extra.env).length > 0) {
          config.env = extra.env;
        }
      }
      await client.call('mcp.add', { name: item.id, config });
      setConnectItem(null);
      setTab('installed');
      if (item.authType === 'oauth') {
        setToast({
          kind: 'notice',
          text: tr(lang, '{0} добавлен. При первом запуске откроется окно OAuth в браузере.', item.name),
        });
      } else {
        setToast({ kind: 'notice', text: tr(lang, '{0} добавлен и запускается.', item.name) });
      }
      await loadAll(false);
    } catch (err: any) {
      setToast({ kind: 'error', text: err?.message || tr(lang, 'Не удалось добавить сервер.') });
    } finally {
      setBusyServer(null);
    }
  };

  const handleConnectClick = (item: CatalogItem) => {
    const needsModal =
      Boolean(item.argField) ||
      Boolean(item.envFields?.length) ||
      Boolean(item.headerFields?.length);
    if (needsModal) {
      setConnectItem(item);
      setConnectArg(item.argField?.defaultValue ?? '');
      setConnectEnv({});
      setConnectHeaders({});
      return;
    }
    void installCatalogItem(item);
  };

  const openEditModal = (srv: LiveMcpServer) => {
    setEditServer(srv);
    setEditArgs(formatCliArgs(srv.args ?? []));
    setEditUrl(srv.url ?? '');
    setEditLazy(Boolean(srv.lazy));
    const kv = srv.url ? objectToKv(srv.headers) : objectToKv(srv.env);
    setEditKv(kv.length > 0 ? kv : [{ key: '', value: '' }]);
  };

  const saveEdit = async () => {
    if (!client || !editServer) return;
    setBusyServer(editServer.name);
    try {
      const config: Record<string, any> = { lazy: editLazy };
      if (editServer.url || (!editServer.command && editUrl.trim())) {
        config.url = editUrl.trim();
        const headers = kvToObject(editKv);
        if (Object.keys(headers).length > 0) config.headers = headers;
      } else {
        config.command = editServer.command;
        const args = editArgs.trim() ? splitCliArgs(editArgs.trim()) : [];
        if (args.length > 0) config.args = args;
        const env = kvToObject(editKv);
        if (Object.keys(env).length > 0) config.env = env;
      }
      await client.call('mcp.add', { name: editServer.name, config });
      setEditServer(null);
      await loadAll(false);
      setToast({ kind: 'notice', text: tr(lang, 'Изменения сохранены.') });
    } catch (err: any) {
      setToast({ kind: 'error', text: err?.message || tr(lang, 'Не удалось сохранить.') });
    } finally {
      setBusyServer(null);
    }
  };

  const handleAddCustom = async () => {
    if (!client) return;
    const name = customName.trim();
    if (!name) return;
    setBusyServer(name);
    try {
      const config: Record<string, any> = { lazy: customLazy };
      if (customMode === 'stdio') {
        config.command = customCmd.trim();
        const args = customArgs.trim() ? splitCliArgs(customArgs.trim()) : [];
        if (args.length > 0) config.args = args;
        const env = kvToObject(customKv);
        if (Object.keys(env).length > 0) config.env = env;
      } else {
        config.url = customUrl.trim();
        const headers = kvToObject(customKv);
        if (Object.keys(headers).length > 0) config.headers = headers;
      }
      await client.call('mcp.add', { name, config });
      setCustomName('');
      setCustomCmd('');
      setCustomArgs('');
      setCustomUrl('');
      setCustomLazy(false);
      setCustomKv([{ key: '', value: '' }]);
      setTab('installed');
      await loadAll(false);
      setToast({ kind: 'notice', text: tr(lang, '{0} добавлен и запускается.', name) });
    } catch (err: any) {
      setToast({ kind: 'error', text: err?.message || tr(lang, 'Не удалось добавить сервер.') });
    } finally {
      setBusyServer(null);
    }
  };

  const renderKvEditor = (rows: KvRow[], setRows: (next: KvRow[]) => void, title: string) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="devx-mcp-field-label">{title}</div>
      {rows.map((row, i) => (
        <div key={i} className="devx-mcp-kv-row">
          <DevxField
            placeholder="KEY"
            value={row.key}
            onChange={(val) => {
              const next = [...rows];
              next[i] = { ...next[i], key: val };
              setRows(next);
            }}
          />
          <DevxField
            placeholder="value"
            value={row.value}
            onChange={(val) => {
              const next = [...rows];
              next[i] = { ...next[i], value: val };
              setRows(next);
            }}
          />
          <button
            type="button"
            className="devx-icon-btn"
            onClick={() => {
              const next = rows.filter((_, idx) => idx !== i);
              setRows(next.length > 0 ? next : [{ key: '', value: '' }]);
            }}
            title={tr(lang, 'Удалить')}
          >
            <IconTrash size={15} stroke={1.7} />
          </button>
        </div>
      ))}
      <div>
        <button
          type="button"
          className="devx-pill-btn outline sm"
          onClick={() => setRows([...rows, { key: '', value: '' }])}
        >
          <IconPlus size={14} stroke={1.8} />
          <span>{tr(lang, 'Добавить поле')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="devx-mcp-page">
      <div className="devx-mcp-header">
        <div className="devx-mcp-header-left">
          <div className="devx-mcp-title">
            <IconPlug size={20} stroke={1.7} />
            <span>{tr(lang, 'MCP-серверы')}</span>
          </div>
          <div className="devx-mcp-subtitle">
            {tr(lang, 'Подключайте Notion, GitHub, Blender, Playwright и свои серверы к агенту.')}
          </div>
        </div>
        <div className="devx-mcp-header-actions">
          <div className="devx-mcp-import-wrap">
            <PillButton
              variant="outline"
              disabled={!connected || loading}
              onClick={() => setImportMenuOpen((v) => !v)}
            >
              <IconDownload size={15} stroke={1.7} />
              <span>{tr(lang, 'Импорт')}</span>
            </PillButton>
            {importMenuOpen && (
              <div className="devx-mcp-import-menu" onMouseLeave={() => setImportMenuOpen(false)}>
                <button
                  type="button"
                  className="devx-pop-menu-item"
                  onClick={() => void handleImport('antigravity')}
                >
                  <span>{tr(lang, 'Из Antigravity (agy)')}</span>
                </button>
                <button
                  type="button"
                  className="devx-pop-menu-item"
                  onClick={() => void handleImport('claude')}
                >
                  <span>{tr(lang, 'Из Claude Code')}</span>
                </button>
                <button
                  type="button"
                  className="devx-pop-menu-item"
                  onClick={() => void handleImport('opencode')}
                >
                  <span>{tr(lang, 'Из OpenCode')}</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="devx-icon-btn"
            disabled={!connected || loading}
            onClick={() => void loadAll(true)}
            title={tr(lang, 'Обновить')}
          >
            <IconRefresh size={16} stroke={1.7} className={loading ? 'devx-spin' : ''} />
          </button>
        </div>
      </div>

      <div className="devx-mcp-tabs">
        <button
          type="button"
          className={`devx-mcp-tab${tab === 'catalog' ? ' active' : ''}`}
          onClick={() => setTab('catalog')}
        >
          {tr(lang, 'Каталог')}
        </button>
        <button
          type="button"
          className={`devx-mcp-tab${tab === 'installed' ? ' active' : ''}`}
          onClick={() => setTab('installed')}
        >
          {tr(lang, 'Подключённые')} ({servers.length})
        </button>
        <button
          type="button"
          className={`devx-mcp-tab${tab === 'custom' ? ' active' : ''}`}
          onClick={() => setTab('custom')}
        >
          {tr(lang, 'Свой сервер')}
        </button>
      </div>

      <div className="devx-mcp-body">
        {tab === 'catalog' && (
          <div key="catalog" className="devx-mcp-stage">
            <div className="devx-mcp-filter-bar">
              <div className="devx-mcp-search">
                <IconSearch size={15} stroke={1.7} />
                <input
                  type="text"
                  placeholder={tr(lang, 'Поиск MCP…')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="devx-mcp-pills">
                {(
                  [
                    ['all', tr(lang, 'Все')],
                    ['oauth', 'OAuth'],
                    ['gamedev', tr(lang, 'Игры и 3D')],
                    ['dev', tr(lang, 'Разработка')],
                    ['local', tr(lang, 'Локальные')],
                    ['data', tr(lang, 'Данные')],
                  ] as Array<[CatFilter, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`devx-mcp-pill${catFilter === id ? ' active' : ''}`}
                    onClick={() => setCatFilter(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div key={`${catFilter}:${search.trim() ? 's' : 'a'}`} className="devx-mcp-grid">
              {filteredCatalog.map((item, idx) => {
                const isInstalled = installedNames.has(item.id);
                const missingBin = item.requiresBin && runtimes[item.requiresBin] === false;
                return (
                  <div
                    key={item.id}
                    className="devx-mcp-card"
                    style={{ '--card-i': idx } as CSSProperties}
                  >
                    <div className="devx-mcp-card-head">
                      <div className="devx-mcp-card-title-group">
                        <div className="devx-mcp-card-icon">
                          <McpBrandIcon id={item.id} size={19} />
                        </div>
                        <div className="devx-mcp-card-title">{item.name}</div>
                      </div>
                      <span className="devx-mcp-meta-count">
                        {item.authType === 'oauth'
                          ? 'OAuth'
                          : item.authType === 'token'
                            ? 'API Key'
                            : 'Local'}
                      </span>
                    </div>
                    <div className="devx-mcp-card-desc">{item.description}</div>
                    {missingBin && (
                      <div className="devx-mcp-warn">
                        {tr(lang, 'Не найден {0} в PATH', item.requiresBin ?? '')}
                      </div>
                    )}
                    <div className="devx-mcp-card-foot">
                      <div className="devx-mcp-card-actions">
                        <button
                          type="button"
                          className={`devx-pill-btn ${isInstalled ? 'outline' : 'primary'} sm devx-mcp-btn`}
                          disabled={!connected || busyServer === item.id || isInstalled}
                          onClick={() => handleConnectClick(item)}
                        >
                          {isInstalled ? (
                            <>
                              <IconCheck size={14} stroke={2} />
                              <span>{tr(lang, 'Подключён')}</span>
                            </>
                          ) : (
                            <span>{tr(lang, 'Подключить')}</span>
                          )}
                        </button>
                        {item.agentSetupPrompt && (
                          <button
                            type="button"
                            className="devx-pill-btn outline sm devx-mcp-btn"
                            onClick={() => onAskAgent(item.agentSetupPrompt!)}
                            title={tr(lang, 'Настроить через агента')}
                          >
                            <IconSparkles size={13} stroke={1.7} />
                            <span>{tr(lang, 'Через агента')}</span>
                          </button>
                        )}
                      </div>
                      {item.docsUrl && (
                        <a
                          className="devx-mcp-doc-link"
                          href={item.docsUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={tr(lang, 'Документация')}
                        >
                          <IconExternalLink size={14} stroke={1.7} />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'installed' && (
          <div key="installed" className="devx-mcp-list devx-mcp-stage">
            {servers.length === 0 ? (
              <div className="devx-mcp-empty">
                <div className="devx-mcp-empty-title">{tr(lang, 'MCP-серверы не подключены')}</div>
                <div className="devx-mcp-empty-sub">
                  {tr(lang, 'Выберите готовый сервер в каталоге или импортируйте из Antigravity / Claude Code.')}
                </div>
                <PillButton variant="primary" onClick={() => setTab('catalog')}>
                  {tr(lang, 'Открыть каталог')}
                </PillButton>
              </div>
            ) : (
              servers.map((srv, idx) => {
                const isOpen = Boolean(expandedTools[srv.name]);
                const enabled = srv.status !== 'disabled' && !srv.disabled;
                return (
                  <div
                    key={srv.name}
                    className="devx-mcp-server-card"
                    style={{ '--card-i': idx } as CSSProperties}
                  >
                    <div className="devx-mcp-server-row">
                      <div className="devx-mcp-server-icon">
                        <McpBrandIcon id={srv.name} size={18} />
                      </div>
                      <div className="devx-mcp-server-main">
                        <div className="devx-mcp-server-title-row">
                          <span className={`devx-mcp-dot ${srv.status}`} aria-hidden="true" />
                          <span className="devx-mcp-server-name">{srv.name}</span>
                          <span className="devx-mcp-meta-count">
                            {[
                              statusLabel(srv.status, lang),
                              srv.toolsCount > 0 ? `${srv.toolsCount} tools` : null,
                              srv.lazy ? 'lazy' : null,
                            ].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                        <div className="devx-mcp-server-cmd">
                          {srv.command
                            ? `${srv.command} ${(srv.args ?? []).join(' ')}`.trim()
                            : srv.url}
                        </div>
                        {srv.error && <div className="devx-mcp-error">{srv.error}</div>}
                      </div>
                      <div className="devx-mcp-server-controls">
                        <AndroidSwitch
                          checked={enabled}
                          disabled={!connected || busyServer === srv.name}
                          onChange={(next) => void handleToggle(srv, next)}
                        />
                        <button
                          type="button"
                          className="devx-icon-btn"
                          disabled={!connected || busyServer === srv.name}
                          onClick={() => void handleReconnect(srv.name)}
                          title={tr(lang, 'Переподключить')}
                        >
                          <IconRefresh
                            size={15}
                            stroke={1.7}
                            className={busyServer === srv.name ? 'devx-spin' : ''}
                          />
                        </button>
                        <button
                          type="button"
                          className="devx-icon-btn"
                          disabled={!connected}
                          onClick={() => openEditModal(srv)}
                          title={tr(lang, 'Изменить')}
                        >
                          <IconEdit size={15} stroke={1.7} />
                        </button>
                        <button
                          type="button"
                          className="devx-icon-btn danger"
                          disabled={!connected || busyServer === srv.name}
                          onClick={() => void handleRemove(srv.name)}
                          title={tr(lang, 'Удалить')}
                        >
                          <IconTrash size={15} stroke={1.7} />
                        </button>
                      </div>
                    </div>

                    {srv.tools.length > 0 && (
                      <div className="devx-mcp-tools-wrap">
                        <button
                          type="button"
                          className="devx-mcp-tools-toggle"
                          onClick={() =>
                            setExpandedTools((prev) => ({ ...prev, [srv.name]: !prev[srv.name] }))
                          }
                        >
                          {isOpen ? (
                            <IconChevronDown size={14} stroke={1.7} />
                          ) : (
                            <IconChevronRight size={14} stroke={1.7} />
                          )}
                          <span>
                            {tr(lang, 'Инструменты ({0})', String(srv.tools.length))}
                          </span>
                        </button>
                        <SmoothCollapse open={isOpen}>
                          <div className="devx-mcp-tools-grid">
                            {srv.tools.map((t) => (
                              <span key={t} className="devx-mcp-tool-chip">
                                {t}
                              </span>
                            ))}
                          </div>
                        </SmoothCollapse>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === 'custom' && (
          <div key="custom" className="devx-mcp-custom-card devx-mcp-stage">
            <div className="devx-seg2">
              <div
                className="devx-seg2-thumb"
                style={{ transform: `translateX(${customMode === 'stdio' ? '0%' : '100%'})` }}
              />
              <button
                type="button"
                className={`devx-seg3-btn${customMode === 'stdio' ? ' active' : ''}`}
                onClick={() => setCustomMode('stdio')}
              >
                {tr(lang, 'Команда (stdio)')}
              </button>
              <button
                type="button"
                className={`devx-seg3-btn${customMode === 'http' ? ' active' : ''}`}
                onClick={() => setCustomMode('http')}
              >
                HTTP URL
              </button>
            </div>

            <DevxField
              label={tr(lang, 'Имя сервера')}
              placeholder="my-server"
              value={customName}
              onChange={setCustomName}
            />

            {customMode === 'stdio' ? (
              <div style={{ display: 'flex', gap: 10 }}>
                <DevxField
                  label={tr(lang, 'Команда')}
                  placeholder="npx"
                  value={customCmd}
                  onChange={setCustomCmd}
                />
                <DevxField
                  label={tr(lang, 'Аргументы')}
                  placeholder="-y @modelcontextprotocol/server-memory"
                  value={customArgs}
                  onChange={setCustomArgs}
                />
              </div>
            ) : (
              <DevxField
                label="HTTP URL"
                placeholder="http://127.0.0.1:8080/mcp"
                value={customUrl}
                onChange={setCustomUrl}
              />
            )}

            {renderKvEditor(
              customKv,
              setCustomKv,
              customMode === 'stdio' ? tr(lang, 'Переменные окружения (env)') : tr(lang, 'Заголовки HTTP (headers)'),
            )}

            <label className="devx-mcp-check-row">
              <input
                type="checkbox"
                checked={customLazy}
                onChange={(e) => setCustomLazy(e.target.checked)}
              />
              <span>{tr(lang, 'Lazy-загрузка инструментов (экономит контекст)')}</span>
            </label>

            <div>
              <PillButton
                variant="primary"
                disabled={
                  !connected ||
                  !customName.trim() ||
                  (customMode === 'stdio' ? !customCmd.trim() : !customUrl.trim())
                }
                onClick={() => void handleAddCustom()}
              >
                <IconPlus size={16} stroke={2} />
                <span>{tr(lang, 'Добавить сервер')}</span>
              </PillButton>
            </div>
          </div>
        )}
      </div>

      {/* Connect Catalog Modal */}
      <AndroidModal
        open={Boolean(connectItem)}
        title={connectItem ? tr(lang, 'Подключить {0}', connectItem.name) : ''}
        onClose={() => setConnectItem(null)}
        width={460}
      >
        {connectItem && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="devx-hint-caption" style={{ padding: 0 }}>
              {connectItem.description}
            </div>
            {connectItem.argField && (
              <DevxField
                label={connectItem.argField.label}
                placeholder={connectItem.argField.placeholder}
                autoFocus
                value={connectArg}
                onChange={setConnectArg}
              />
            )}
            {(connectItem.envFields ?? []).map((f) => (
              <DevxField
                key={f.key}
                label={f.label}
                type={f.secret ? 'password' : 'text'}
                placeholder={f.placeholder}
                value={connectEnv[f.key] ?? ''}
                onChange={(val) => setConnectEnv((prev) => ({ ...prev, [f.key]: val }))}
              />
            ))}
            {(connectItem.headerFields ?? []).map((f) => (
              <DevxField
                key={f.key}
                label={f.label}
                type={f.secret ? 'password' : 'text'}
                placeholder={f.placeholder}
                value={connectHeaders[f.key] ?? ''}
                onChange={(val) => setConnectHeaders((prev) => ({ ...prev, [f.key]: val }))}
              />
            ))}
            <PillButton
              variant="primary"
              fullWidth
              disabled={busyServer === connectItem.id}
              onClick={() =>
                void installCatalogItem(connectItem, {
                  arg: connectArg,
                  env: connectEnv,
                  headers: connectHeaders,
                })
              }
            >
              {tr(lang, 'Подключить')}
            </PillButton>
          </div>
        )}
      </AndroidModal>

      {/* Edit Server Modal */}
      <AndroidModal
        open={Boolean(editServer)}
        title={editServer ? editServer.name : ''}
        onClose={() => setEditServer(null)}
        width={480}
      >
        {editServer && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {editServer.url ? (
              <DevxField label="HTTP URL" value={editUrl} onChange={setEditUrl} />
            ) : (
              <DevxField label={tr(lang, 'Аргументы')} value={editArgs} onChange={setEditArgs} />
            )}
            {renderKvEditor(
              editKv,
              setEditKv,
              editServer.url ? tr(lang, 'Заголовки HTTP (headers)') : tr(lang, 'Переменные окружения (env)'),
            )}
            <label className="devx-mcp-check-row">
              <input
                type="checkbox"
                checked={editLazy}
                onChange={(e) => setEditLazy(e.target.checked)}
              />
              <span>{tr(lang, 'Lazy-загрузка инструментов')}</span>
            </label>
            <PillButton variant="primary" fullWidth onClick={() => void saveEdit()}>
              {tr(lang, 'Сохранить')}
            </PillButton>
          </div>
        )}
      </AndroidModal>

      <SettingsToast
        message={toast?.text ?? null}
        kind={toast?.kind === 'error' ? 'error' : 'info'}
        onClear={() => setToast(null)}
      />
    </div>
  );
}
