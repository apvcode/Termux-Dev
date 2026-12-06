import { useState } from 'react';
import { IconChevronRight, IconPlus, IconServer, IconTrash } from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import {
  AndroidModal,
  AndroidSwitch,
  ChoiceModal,
  DevxField,
  PillButton,
  Stepper,
} from './SettingsPrimitives';

export interface McpServerItem {
  name: string;
  command?: string;
  args?: string[];
  url?: string;
  hasEnv?: boolean;
}

type SearchServiceId = 'auto' | 'brave' | 'tavily' | 'serper' | 'deepseek' | 'exa' | 'custom';

const SEARCH_SERVICES: Array<{
  id: SearchServiceId;
  label: string;
  short: string;
  needsKey: boolean;
  needsUrl?: boolean;
  prefix?: string;
}> = [
  { id: 'auto', label: 'Бесплатный (без ключа)', short: 'Бесплатный', needsKey: false },
  { id: 'brave', label: 'Brave', short: 'Brave', needsKey: true, prefix: 'BSA' },
  { id: 'tavily', label: 'Tavily', short: 'Tavily', needsKey: true, prefix: 'tvly-' },
  { id: 'serper', label: 'Serper', short: 'Serper', needsKey: true },
  { id: 'deepseek', label: 'DeepSeek', short: 'DeepSeek', needsKey: true },
  { id: 'exa', label: 'Exa', short: 'Exa', needsKey: true },
  { id: 'custom', label: 'Свой сервис', short: 'Свой сервис', needsKey: false, needsUrl: true },
];

function readPrefBool(key: string, def: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return def;
    return raw !== '0';
  } catch {
    return def;
  }
}

function readPrefStr(key: string, def = ''): string {
  try {
    return localStorage.getItem(key) ?? def;
  } catch {
    return def;
  }
}

function writePref(key: string, val: string): void {
  try {
    localStorage.setItem(key, val);
  } catch {}
}

export function CapabilitiesSection({
  client,
  connected,
  webSearchEnabled,
  onWebSearchChange,
  thinkingGlow,
  onThinkingGlowChange,
  mcpServers,
  onMcpReload,
  onError,
  onNotice,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
  webSearchEnabled: boolean;
  onWebSearchChange: (next: boolean) => void;
  thinkingGlow: boolean;
  onThinkingGlowChange: (next: boolean) => void;
  mcpServers: McpServerItem[];
  onMcpReload: () => Promise<void>;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}) {
  const lang = useAppLang();
  const [workTools, setWorkTools] = useState(() => readPrefBool('devx.cap.workTools', true));
  const [terminal, setTerminal] = useState(() => readPrefBool('devx.cap.terminal', true));
  const [shopTools, setShopTools] = useState(() => readPrefBool('devx.cap.shopTools', true));
  const [twoGis, setTwoGis] = useState(() => readPrefBool('devx.cap.twoGis', true));
  const [twoGisKey, setTwoGisKey] = useState(() => readPrefStr('devx.cap.twoGisKey'));
  const [searchService, setSearchService] = useState<SearchServiceId>(
    () => (readPrefStr('devx.cap.searchService', 'auto') as SearchServiceId) || 'auto',
  );
  const [customSearchUrl, setCustomSearchUrl] = useState(() => readPrefStr('devx.cap.customSearchUrl'));
  const [searchKeys, setSearchKeys] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem('devx.cap.searchKeys') || '{}');
    } catch {
      return {};
    }
  });
  const [photosLimit, setPhotosLimit] = useState<number>(() => {
    const n = Number(readPrefStr('devx.cap.photosLimit', '10'));
    return Number.isFinite(n) && n >= 1 && n <= 50 ? n : 10;
  });

  // Dialogs
  const [twoGisModalOpen, setTwoGisModalOpen] = useState(false);
  const [twoGisDraft, setTwoGisDraft] = useState('');
  const [serviceChoiceOpen, setServiceChoiceOpen] = useState(false);
  const [urlModalOpen, setUrlModalOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [searchKeyModalOpen, setSearchKeyModalOpen] = useState(false);
  const [searchKeyDraft, setSearchKeyDraft] = useState('');

  // MCP add form
  const [mcpName, setMcpName] = useState('');
  const [mcpMode, setMcpMode] = useState<'stdio' | 'http'>('stdio');
  const [mcpCmd, setMcpCmd] = useState('');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');

  const activeService = SEARCH_SERVICES.find((s) => s.id === searchService) ?? SEARCH_SERVICES[0];
  const activeKey = searchKeys[searchService] || '';
  const customUrlValid =
    customSearchUrl.trim().length >= 12 &&
    (customSearchUrl.trim().startsWith('https://') ||
      customSearchUrl.trim().startsWith('http://localhost') ||
      customSearchUrl.trim().startsWith('http://127.0.0.1'));

  const addMcp = async () => {
    if (!client || !connected || !mcpName.trim()) return;
    const config =
      mcpMode === 'stdio'
        ? {
            command: mcpCmd.trim(),
            args: mcpArgs
              .trim()
              .split(/\s+/)
              .filter(Boolean),
          }
        : { url: mcpUrl.trim() };
    try {
      await client.call('mcp.add', { name: mcpName.trim(), config });
      setMcpName('');
      setMcpCmd('');
      setMcpArgs('');
      setMcpUrl('');
      await onMcpReload();
      onNotice(tr(lang, 'MCP-сервер добавлен.'));
    } catch (err: any) {
      onError(err?.message ?? tr(lang, 'Не удалось добавить MCP-сервер'));
    }
  };

  const removeMcp = async (name: string) => {
    if (!client || !connected) return;
    try {
      await client.call('mcp.remove', { name });
      await onMcpReload();
      onNotice(tr(lang, 'MCP-сервер «{0}» удалён.', name));
    } catch (err: any) {
      onError(err?.message ?? tr(lang, 'Не удалось удалить MCP-сервер'));
    }
  };

  const prefixWarn =
    activeService.prefix && searchKeyDraft.trim() && !searchKeyDraft.trim().startsWith(activeService.prefix);

  return (
    <div className="devx-settings-stack" style={{ gap: 14 }}>
      <h2 className="devx-settings-page-title">{tr(lang, 'Возможности и MCP')}</h2>

      <div className="devx-android-group">
        {/* 1. Поиск в интернете */}
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => onWebSearchChange(!webSearchEnabled)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onWebSearchChange(!webSearchEnabled);
            }
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Поиск в интернете')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Позволяет ассистенту искать информацию и открывать сайты, когда это нужно. По умолчанию включено.')} </div>
          </div>
          <AndroidSwitch checked={webSearchEnabled} onChange={onWebSearchChange} label={tr(lang, 'Поиск в интернете')} />
        </div>

        <div className="devx-android-divider" />

        {/* 2. Файлы и архивы */}
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => {
            const next = !workTools;
            setWorkTools(next);
            writePref('devx.cap.workTools', next ? '1' : '0');
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Файлы и архивы')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Позволяет ассистенту создавать файлы, распаковывать и собирать архивы, редактировать картинки. По умолчанию включено.')} </div>
          </div>
          <AndroidSwitch
            checked={workTools}
            onChange={(next) => {
              setWorkTools(next);
              writePref('devx.cap.workTools', next ? '1' : '0');
            }}
            label={tr(lang, 'Файлы и архивы')}
          />
        </div>

        <div className="devx-android-divider" />

        {/* 3. Терминал и Python */}
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => {
            const next = !terminal;
            setTerminal(next);
            writePref('devx.cap.terminal', next ? '1' : '0');
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Терминал и Python')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Позволяет ассистенту запускать команды оболочки и код на Python внутри приложения, в своей папке. Это много возможностей: выключите, если не доверяете тому, что он читает. По умолчанию включено.')} </div>
          </div>
          <AndroidSwitch
            checked={terminal}
            onChange={(next) => {
              setTerminal(next);
              writePref('devx.cap.terminal', next ? '1' : '0');
            }}
            label={tr(lang, 'Терминал и Python')}
          />
        </div>

        <div className="devx-android-divider" />

        {/* 4. Покупки */}
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => {
            const next = !shopTools;
            setShopTools(next);
            writePref('devx.cap.shopTools', next ? '1' : '0');
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Покупки')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Позволяет ассистенту смотреть интернет-магазины: Wildberries, Ozon, Яндекс Маркет, Avito, AliExpress, Amazon, eBay и Facebook Marketplace. Он ищет товар, читает описание и отзывы и сравнивает цены. Вход в аккаунты не нужен. Если магазин показывает проверку на человека, ассистент пробует другой путь и говорит, какой магазин не ответил. По умолчанию включено.')} </div>
          </div>
          <AndroidSwitch
            checked={shopTools}
            onChange={(next) => {
              setShopTools(next);
              writePref('devx.cap.shopTools', next ? '1' : '0');
            }}
            label={tr(lang, 'Покупки')}
          />
        </div>

        <div className="devx-android-divider" />

        {/* 5. Свечение при размышлении */}
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => onThinkingGlowChange(!thinkingGlow)}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Свечение при размышлении')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Мягкий цветной свет сверху чата, пока ждёте ответ. По умолчанию выключено.')} </div>
          </div>
          <AndroidSwitch
            checked={thinkingGlow}
            onChange={onThinkingGlowChange}
            label={tr(lang, 'Свечение при размышлении')}
          />
        </div>

        <div className="devx-android-divider" />

        {/* 6. Карты 2ГИС */}
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => {
            const next = !twoGis;
            setTwoGis(next);
            writePref('devx.cap.twoGis', next ? '1' : '0');
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Карты 2ГИС')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Необязательно, для детальности. Места и маршруты работают без ключей на бесплатной карте OpenStreetMap; ключ 2ГИС добавляет рейтинги, часы работы и общественный транспорт в России и странах СНГ.')} </div>
          </div>
          <AndroidSwitch
            checked={twoGis}
            onChange={(next) => {
              setTwoGis(next);
              writePref('devx.cap.twoGis', next ? '1' : '0');
            }}
            label={tr(lang, 'Карты 2ГИС')}
          />
        </div>

        <div className="devx-android-divider" />

        {/* 7. Ключ 2ГИС */}
        <button
          type="button"
          className="devx-android-row"
          onClick={() => {
            setTwoGisDraft(twoGisKey);
            setTwoGisModalOpen(true);
          }}
        >
          <span className="devx-android-row-title">{tr(lang, 'Ключ 2ГИС')}</span>
          <span className="devx-android-row-right">
            <span className="devx-android-row-val">{twoGisKey ? tr(lang, 'Задан') : tr(lang, 'Не задан')}</span>
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>

        <div className="devx-android-divider" />

        {/* 8a. Поисковый сервис */}
        <button
          type="button"
          className="devx-android-row"
          onClick={() => setServiceChoiceOpen(true)}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Поисковый сервис')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Кто отвечает на веб-поиск ассистента. Без ключа он сам читает страницы поиска.')} </div>
          </div>
          <span className="devx-android-row-right">
            <span className="devx-android-row-val">{activeService.short}</span>
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>

        {searchService === 'custom' && (
          <>
            <div className="devx-android-divider" />
            <button
              type="button"
              className="devx-android-row"
              onClick={() => {
                setUrlDraft(customSearchUrl);
                setUrlModalOpen(true);
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  className="devx-android-row-title"
                  style={!customSearchUrl.trim() ? { color: 'var(--devx-warning)' } : undefined}
                >
                  {tr(lang, 'Адрес и ключ')} </div>
                <div className="devx-session-meta">
                  {customSearchUrl.trim() || tr(lang, 'Адрес пока не указан.')}
                </div>
              </div>
              <span className="devx-android-row-right">
                <span className="devx-android-row-val">
                  {customSearchUrl.trim() ? tr(lang, 'Сменить') : tr(lang, 'Указать адрес')}
                </span>
                <IconChevronRight size={19} stroke={1.8} />
              </span>
            </button>
          </>
        )}

        {searchService !== 'auto' && (
          <>
            <div className="devx-android-divider" />
            <button
              type="button"
              className="devx-android-row"
              onClick={() => {
                setSearchKeyDraft(activeKey);
                setSearchKeyModalOpen(true);
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  className="devx-android-row-title"
                  style={activeService.needsKey && !activeKey ? { color: 'var(--devx-warning)' } : undefined}
                >
                  {activeService.needsKey ? tr(lang, 'Ключ поиска') : tr(lang, 'Ключ (необязательно)')}
                </div>
                <div className="devx-session-meta">
                  {activeKey
                    ? tr(lang, 'Сохранён. Нажмите, чтобы сменить или удалить.')
                    : activeService.needsKey
                      ? tr(lang, 'Ключа нет: работает бесплатный поиск.')
                      : tr(lang, 'Ключ этому сервису не нужен.')}
                </div>
              </div>
              <span className="devx-android-row-right">
                <span className="devx-android-row-val">{activeKey ? tr(lang, 'Сменить') : tr(lang, 'Добавить ключ')}</span>
                <IconChevronRight size={19} stroke={1.8} />
              </span>
            </button>
          </>
        )}

        <div className="devx-android-divider" />

        {/* 9. Фото в сообщении */}
        <div className="devx-android-static-row">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Фото в сообщении')}</div>
            <div className="devx-session-meta">{tr(lang, 'До 50. Перед отправкой фото уменьшаются.')}</div>
          </div>
          <Stepper
            value={photosLimit}
            min={1}
            max={50}
            onChange={(n) => {
              setPhotosLimit(n);
              writePref('devx.cap.photosLimit', String(n));
            }}
          />
        </div>
      </div>

      {/* MCP Servers */}
      <div className="devx-android-sec-label">{tr(lang, 'MCP-серверы')}</div>
      {mcpServers.length === 0 ? (
        <div className="devx-android-group">
          <div className="devx-android-static-row">
            <span className="devx-session-meta">{tr(lang, 'MCP-серверы не подключены.')}</span>
          </div>
        </div>
      ) : (
        <div className="devx-android-group">
          {mcpServers.map((m, idx) => (
            <div key={m.name}>
              {idx > 0 && <div className="devx-android-divider" />}
              <div className="devx-android-static-row">
                <span className="devx-android-row-left">
                  <span className="devx-android-row-icon">
                    <IconServer size={18} stroke={1.8} />
                  </span>
                  <div>
                    <div className="devx-android-row-title">{m.name}</div>
                    <div className="devx-session-meta">
                      {m.command ? `${m.command} ${(m.args ?? []).join(' ')}` : m.url}
                    </div>
                  </div>
                </span>
                <button
                  type="button"
                  className="devx-icon-btn danger"
                  onClick={() => void removeMcp(m.name)}
                  title={tr(lang, 'Удалить')}
                >
                  <IconTrash size={17} stroke={1.8} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="devx-android-sec-label">{tr(lang, 'Добавить MCP-сервер')}</div>
      <div className="devx-android-group" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="devx-seg2">
          <div
            className="devx-seg2-thumb"
            style={{ transform: `translateX(${mcpMode === 'stdio' ? '0%' : '100%'})` }}
          />
          <button
            type="button"
            className={`devx-seg3-btn${mcpMode === 'stdio' ? ' active' : ''}`}
            onClick={() => setMcpMode('stdio')}
          >
            {tr(lang, 'Команда (stdio)')} </button>
          <button
            type="button"
            className={`devx-seg3-btn${mcpMode === 'http' ? ' active' : ''}`}
            onClick={() => setMcpMode('http')}
          >
            HTTP URL
          </button>
        </div>

        <DevxField
          placeholder={tr(lang, 'Имя сервера (напр. github)')}
          value={mcpName}
          onChange={setMcpName}
        />

        {mcpMode === 'stdio' ? (
          <div style={{ display: 'flex', gap: 10 }}>
            <DevxField placeholder={tr(lang, 'Команда (напр. npx)')} value={mcpCmd} onChange={setMcpCmd} />
            <DevxField placeholder={tr(lang, 'Аргументы через пробел')} value={mcpArgs} onChange={setMcpArgs} />
          </div>
        ) : (
          <DevxField placeholder="https://example.com/mcp" value={mcpUrl} onChange={setMcpUrl} />
        )}

        <div>
          <PillButton variant="primary" disabled={!connected || !mcpName.trim()} onClick={() => void addMcp()}>
            <IconPlus size={16} stroke={2} />
            <span>{tr(lang, 'Добавить')}</span>
          </PillButton>
        </div>
      </div>

      {/* 2GIS Key Modal */}
      <AndroidModal open={twoGisModalOpen} title={tr(lang, 'Ключ 2ГИС')} onClose={() => setTwoGisModalOpen(false)} width={420}>
        <DevxField
          label={tr(lang, 'Ключ с dev.2gis.com (хватит бесплатного демо-ключа)')}
          type="password"
          autoFocus
          value={twoGisDraft}
          onChange={setTwoGisDraft}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <PillButton
            variant="primary"
            fullWidth
            disabled={!twoGisDraft.trim()}
            onClick={() => {
              const v = twoGisDraft.trim();
              setTwoGisKey(v);
              writePref('devx.cap.twoGisKey', v);
              setTwoGisModalOpen(false);
              onNotice(tr(lang, 'Ключ 2ГИС сохранён.'));
            }}
          >
            {tr(lang, 'Сохранить')} </PillButton>
          {twoGisKey && (
            <PillButton
              variant="outline"
              fullWidth
              onClick={() => {
                setTwoGisKey('');
                writePref('devx.cap.twoGisKey', '');
                setTwoGisModalOpen(false);
                onNotice(tr(lang, 'Ключ 2ГИС удалён.'));
              }}
            >
              {tr(lang, 'Удалить')} </PillButton>
          )}
        </div>
      </AndroidModal>

      {/* Search Service Picker Modal */}
      <ChoiceModal<SearchServiceId>
        open={serviceChoiceOpen}
        title={tr(lang, 'Поисковый сервис')}
        selected={searchService}
        options={SEARCH_SERVICES.map((s) => ({ id: s.id, label: tr(lang, s.label) }))}
        onSelect={(next) => {
          setSearchService(next);
          writePref('devx.cap.searchService', next);
          const meta = SEARCH_SERVICES.find((x) => x.id === next);
          if (meta?.needsUrl && !customSearchUrl.trim()) {
            setUrlDraft(customSearchUrl);
            setUrlModalOpen(true);
          } else if (meta?.needsKey && !searchKeys[next]) {
            setSearchKeyDraft('');
            setSearchKeyModalOpen(true);
          }
        }}
        onClose={() => setServiceChoiceOpen(false)}
      />

      {/* Custom Search URL Modal */}
      <AndroidModal open={urlModalOpen} title={tr(lang, 'Адрес сервиса')} onClose={() => setUrlModalOpen(false)} width={440}>
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          {tr(lang, 'Адрес, на который уходит запрос: POST с {query, count} в JSON, ответ читается как у обычных поисковых сервисов.')}
        </div>
        <DevxField label={tr(lang, 'Адрес сервиса')} placeholder="https://…" autoFocus value={urlDraft} onChange={setUrlDraft} />
        {urlDraft.trim() && !customUrlValid && (
          <div className="devx-hint-caption" style={{ color: 'var(--devx-warning)', padding: 0 }}>
            {tr(lang, 'Нужен полный адрес, начинающийся с https://')} </div>
        )}
        <PillButton
          variant="primary"
          fullWidth
          disabled={
            !(
              urlDraft.trim().length >= 12 &&
              (urlDraft.trim().startsWith('https://') ||
                urlDraft.trim().startsWith('http://localhost') ||
                urlDraft.trim().startsWith('http://127.0.0.1'))
            )
          }
          onClick={() => {
            const v = urlDraft.trim();
            setCustomSearchUrl(v);
            writePref('devx.cap.customSearchUrl', v);
            setUrlModalOpen(false);
            onNotice(tr(lang, 'Адрес сохранён.'));
          }}
        >
          {tr(lang, 'Сохранить')} </PillButton>
      </AndroidModal>

      {/* Search Key Modal */}
      <AndroidModal
        open={searchKeyModalOpen}
        title={activeService.short}
        onClose={() => setSearchKeyModalOpen(false)}
        width={420}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          {searchService === 'custom'
            ? tr(lang, 'Ключ вашего сервиса, если он нужен. Отправляется как bearer-токен.')
            : tr(lang, 'Ключ сервиса с его сайта. Он остаётся на этом устройстве. Без ключа работает бесплатный поиск.')}
        </div>
        <DevxField
          label={tr(lang, 'Ключ поиска')}
          type="password"
          placeholder={activeService.prefix ? `${activeService.prefix}…` : ''}
          autoFocus
          value={searchKeyDraft}
          onChange={setSearchKeyDraft}
        />
        {prefixWarn && (
          <div className="devx-hint-caption" style={{ color: 'var(--devx-warning)', padding: 0 }}>
            {tr(lang, 'Не похоже на ключ этого сервиса (обычно начинается с {0})', activeService.prefix ?? '')}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <PillButton
            variant="primary"
            fullWidth
            disabled={!searchKeyDraft.trim()}
            onClick={() => {
              const next = { ...searchKeys, [searchService]: searchKeyDraft.trim() };
              setSearchKeys(next);
              writePref('devx.cap.searchKeys', JSON.stringify(next));
              setSearchKeyModalOpen(false);
              onNotice(tr(lang, 'Ключ поиска сохранён.'));
            }}
          >
            {tr(lang, 'Сохранить')} </PillButton>
          {activeKey && (
            <PillButton
              variant="outline"
              fullWidth
              onClick={() => {
                const next = { ...searchKeys };
                delete next[searchService];
                setSearchKeys(next);
                writePref('devx.cap.searchKeys', JSON.stringify(next));
                setSearchKeyModalOpen(false);
                onNotice(tr(lang, 'Ключ поиска удалён.'));
              }}
            >
              {tr(lang, 'Удалить')} </PillButton>
          )}
        </div>
      </AndroidModal>
    </div>
  );
}
