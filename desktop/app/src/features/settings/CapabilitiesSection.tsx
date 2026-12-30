import { useEffect, useRef, useState } from 'react';
import { IconChevronRight, IconPlus, IconRefresh, IconServer, IconTrash } from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import type { ProviderInfo } from '../../stores/agentStore';
import { tr, useAppLang } from '../../i18n';
import { splitCliArgs } from '../../utils/cliArgs';
import { useWorkspaceThemeStore } from '../../stores/workspaceThemeStore';
import { CouncilSettingsCard } from './CouncilSettingsCard';
import { HelpTooltip } from '../../components/HelpTooltip';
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

type ImageLocalBackend = 'auto' | 'sdwebui' | 'comfyui' | 'openai';

interface ImageModelCandidate {
  id: string;
  label?: string;
  backend?: string;
  supportsEdit?: boolean;
}

function getImageLocalBackends(lang: ReturnType<typeof useAppLang>): Array<{ id: ImageLocalBackend; label: string }> {
  return [
    { id: 'auto', label: tr(lang, 'Автоопределение') },
    { id: 'sdwebui', label: 'Stable Diffusion WebUI / Forge' },
    { id: 'comfyui', label: 'ComfyUI' },
    { id: 'openai', label: tr(lang, 'OpenAI-совместимый API') },
  ];
}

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
  configuredProviders = [],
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
  configuredProviders?: ProviderInfo[];
  onMcpReload: () => Promise<void>;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}) {
  const lang = useAppLang();
  const [workTools, setWorkTools] = useState(() => readPrefBool('devx.cap.workTools', true));
  const [uiCustomize, setUiCustomize] = useState(() => readPrefBool('devx.cap.uiCustomize', true));
  const [cuEnabled, setCuEnabled] = useState(() => readPrefBool('devx.cap.computerUse.enabled', false));
  const [cuChatVision, setCuChatVision] = useState(() => readPrefBool('devx.cap.computerUse.chatVision', true));
  const [cuStatus, setCuStatus] = useState<{
    connected?: boolean;
    capabilities?: {
      os?: string;
      displayServer?: string;
      screenshotBackend?: string;
      inputBackend?: string;
      canScreenshot?: boolean;
      canControlInput?: boolean;
      missingTools?: string[];
    };
  } | null>(null);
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

  // Image Generation settings (persisted in Core settings & synced)
  const [imgEnabled, setImgEnabled] = useState(false);
  const [imgProvider, setImgProvider] = useState('');
  const [imgModel, setImgModel] = useState('');
  const [imgUrl, setImgUrl] = useState('');
  const [imgLocalBackend, setImgLocalBackend] = useState<ImageLocalBackend>('auto');
  const [imgHasKey, setImgHasKey] = useState(false);

  const [imgProviderChoiceOpen, setImgProviderChoiceOpen] = useState(false);
  const [imgBackendChoiceOpen, setImgBackendChoiceOpen] = useState(false);
  const [imgUrlModalOpen, setImgUrlModalOpen] = useState(false);
  const [imgUrlDraft, setImgUrlDraft] = useState('');
  const [imgKeyModalOpen, setImgKeyModalOpen] = useState(false);
  const [imgKeyDraft, setImgKeyDraft] = useState('');
  const [imgModelsModalOpen, setImgModelsModalOpen] = useState(false);
  const [imgModelsLoading, setImgModelsLoading] = useState(false);
  const [imgModels, setImgModels] = useState<ImageModelCandidate[]>([]);
  const [imgDetectedBackend, setImgDetectedBackend] = useState('');
  const [imgModelDraft, setImgModelDraft] = useState('');
  const [imgModelsError, setImgModelsError] = useState<string | null>(null);

  useEffect(() => {
    if (!client || !connected) return;
    let cancelled = false;
    void client
      .call<{
        settings?: {
          imageGen?: {
            enabled?: boolean;
            provider?: string;
            model?: string;
            url?: string;
            localBackend?: string;
            hasKey?: boolean;
          };
        };
      }>('settings.get')
      .then((res) => {
        if (cancelled) return;
        const s: any = res?.settings;
        if (s && typeof s.uiCustomize === 'boolean') {
          setUiCustomize(s.uiCustomize);
          writePref('devx.cap.uiCustomize', s.uiCustomize ? '1' : '0');
        }
        if (s?.computerUse && typeof s.computerUse === 'object') {
          const en = Boolean(s.computerUse.enabled);
          const cv = s.computerUse.chatVisionEnabled !== false;
          setCuEnabled(en);
          setCuChatVision(cv);
          writePref('devx.cap.computerUse.enabled', en ? '1' : '0');
          writePref('devx.cap.computerUse.chatVision', cv ? '1' : '0');
        }
        if (!s?.imageGen) return;
        const ig = s.imageGen;
        setImgEnabled(Boolean(ig.enabled));
        setImgProvider(ig.provider || '');
        setImgModel(ig.model || '');
        setImgUrl(ig.url || '');
        const lb = (ig.localBackend || 'auto') as ImageLocalBackend;
        setImgLocalBackend(
          lb === 'sdwebui' || lb === 'comfyui' || lb === 'openai' ? lb : 'auto',
        );
        setImgHasKey(Boolean(ig.hasKey));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [client, connected]);

  const patchImageGen = async (patch: {
    enabled?: boolean;
    provider?: string;
    model?: string;
    url?: string;
    localBackend?: ImageLocalBackend;
    imageGenKey?: string;
  }) => {
    if (!client || !connected) return;
    try {
      const body: Record<string, any> = {};
      const nested: Record<string, any> = {};
      if (patch.enabled !== undefined) nested.enabled = patch.enabled;
      if (patch.provider !== undefined) nested.provider = patch.provider;
      if (patch.model !== undefined) nested.model = patch.model;
      if (patch.url !== undefined) nested.url = patch.url;
      if (patch.localBackend !== undefined) nested.localBackend = patch.localBackend;
      if (Object.keys(nested).length > 0) body.imageGen = nested;
      if (patch.imageGenKey !== undefined) body.imageGenKey = patch.imageGenKey;

      const res = await client.call<{
        settings?: {
          imageGen?: {
            enabled?: boolean;
            provider?: string;
            model?: string;
            url?: string;
            localBackend?: string;
            hasKey?: boolean;
          };
        };
      }>('settings.patch', { patch: body });
      const ig = res?.settings?.imageGen;
      if (ig) {
        setImgEnabled(Boolean(ig.enabled));
        setImgProvider(ig.provider || '');
        setImgModel(ig.model || '');
        setImgUrl(ig.url || '');
        setImgHasKey(Boolean(ig.hasKey));
      }
    } catch (e: any) {
      onError(e?.message || tr(lang, 'Не удалось сохранить настройки генерации изображений.'));
    }
  };

  const fetchImageModels = async (overrideProvider?: string, overrideUrl?: string) => {
    if (!client || !connected) return;
    const prov = overrideProvider ?? imgProvider;
    const urlVal = overrideUrl ?? imgUrl;
    if (!prov) {
      onError(tr(lang, 'Сначала выберите провайдера генерации изображений.'));
      return;
    }
    setImgModelsLoading(true);
    setImgModelsError(null);
    try {
      const res = await client.call<{
        models?: ImageModelCandidate[];
        detectedBackend?: string;
      }>('imageGen.models', {
        provider: prov,
        url: urlVal || undefined,
        localBackend: imgLocalBackend,
      });
      setImgModels(Array.isArray(res?.models) ? res.models : []);
      setImgDetectedBackend(res?.detectedBackend || '');
    } catch (e: any) {
      setImgModelsError(e?.message || tr(lang, 'Не удалось получить список моделей.'));
    } finally {
      setImgModelsLoading(false);
    }
  };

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
    const payload =
      mcpMode === 'stdio'
        ? {
            name: mcpName.trim(),
            command: mcpCmd.trim(),
            args: splitCliArgs(mcpArgs.trim()).filter(Boolean),
          }
        : { name: mcpName.trim(), url: mcpUrl.trim() };
    try {
      await client.call('mcp.add', payload);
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

  const cuEnabledSeqRef = useRef(0);
  const cuChatVisionSeqRef = useRef(0);
  const uiCustomizeSeqRef = useRef(0);

  useEffect(() => {
    if (!client || !connected) {
      setCuStatus(null);
      return;
    }
    let cancelled = false;
    void client
      .call<{
        connected?: boolean;
        enabled?: boolean;
        chatVisionEnabled?: boolean;
        capabilities?: any;
      }>('desktop.computerUse.status')
      .then((res) => {
        if (cancelled) return;
        setCuStatus({ connected: res?.connected, capabilities: res?.capabilities });
        if (typeof res?.enabled === 'boolean') {
          setCuEnabled(res.enabled);
          writePref('devx.cap.computerUse.enabled', res.enabled ? '1' : '0');
        }
        if (typeof res?.chatVisionEnabled === 'boolean') {
          setCuChatVision(res.chatVisionEnabled);
          writePref('devx.cap.computerUse.chatVision', res.chatVisionEnabled ? '1' : '0');
        }
      })
      .catch(() => {});
    const unsubscribe = client.addGlobalListener((ev: any) => {
      if (ev?.e === 'desktop.computerUse.updated') {
        setCuStatus({ connected: Boolean(ev.connected), capabilities: ev.capabilities });
        if (typeof ev.enabled === 'boolean') {
          setCuEnabled(ev.enabled);
          writePref('devx.cap.computerUse.enabled', ev.enabled ? '1' : '0');
        }
        if (typeof ev.chatVisionEnabled === 'boolean') {
          setCuChatVision(ev.chatVisionEnabled);
          writePref('devx.cap.computerUse.chatVision', ev.chatVisionEnabled ? '1' : '0');
        }
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [client, connected]);

  const patchComputerUse = (next: { enabled?: boolean; chatVisionEnabled?: boolean }) => {
    if (!client || !connected) {
      onError(tr(lang, 'Нет подключения к ядру DevX.'));
      return;
    }
    const prevEnabled = cuEnabled;
    const prevChatVision = cuChatVision;
    const patchBody: { enabled?: boolean; chatVisionEnabled?: boolean } = {};
    let enabledSeq: number | null = null;
    let chatVisionSeq: number | null = null;

    if (next.enabled !== undefined) {
      enabledSeq = ++cuEnabledSeqRef.current;
      patchBody.enabled = next.enabled;
      setCuEnabled(next.enabled);
      writePref('devx.cap.computerUse.enabled', next.enabled ? '1' : '0');
    }
    if (next.chatVisionEnabled !== undefined) {
      chatVisionSeq = ++cuChatVisionSeqRef.current;
      patchBody.chatVisionEnabled = next.chatVisionEnabled;
      setCuChatVision(next.chatVisionEnabled);
      writePref('devx.cap.computerUse.chatVision', next.chatVisionEnabled ? '1' : '0');
    }

    if (Object.keys(patchBody).length === 0) return;
    void client
      .call('settings.patch', { patch: { computerUse: patchBody } })
      .catch((err: any) => {
        if (enabledSeq !== null && cuEnabledSeqRef.current === enabledSeq) {
          setCuEnabled(prevEnabled);
          writePref('devx.cap.computerUse.enabled', prevEnabled ? '1' : '0');
        }
        if (chatVisionSeq !== null && cuChatVisionSeqRef.current === chatVisionSeq) {
          setCuChatVision(prevChatVision);
          writePref('devx.cap.computerUse.chatVision', prevChatVision ? '1' : '0');
        }
        onError(err?.message || tr(lang, 'Не удалось сохранить настройку.'));
      });
  };

  const patchUiCustomize = (next: boolean) => {
    if (!client || !connected) {
      onError(tr(lang, 'Нет подключения к ядру DevX.'));
      return;
    }
    const prev = uiCustomize;
    const seq = ++uiCustomizeSeqRef.current;
    setUiCustomize(next);
    writePref('devx.cap.uiCustomize', next ? '1' : '0');
    useWorkspaceThemeStore.setState({ uiCustomizeEnabled: next });
    void client.call('settings.patch', { patch: { uiCustomize: next } }).catch((err: any) => {
      if (uiCustomizeSeqRef.current === seq) {
        setUiCustomize(prev);
        writePref('devx.cap.uiCustomize', prev ? '1' : '0');
        useWorkspaceThemeStore.setState({ uiCustomizeEnabled: prev });
      }
      onError(err?.message || tr(lang, 'Не удалось сохранить настройку.'));
    });
  };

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

        {/* 1b. Кастомизация рабочей области (Workspace Studio) */}
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => patchUiCustomize(!uiCustomize)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              patchUiCustomize(!uiCustomize);
            }
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title devx-title-with-tip">
              <span>{tr(lang, 'Кастомизация рабочей области')}</span>
              <HelpTooltip
                title={tr(lang, 'Кастомизация рабочей области')}
                text={tr(lang, 'Даёт ассистенту инструменты Workspace Studio: смена темы, цветов, обоев, шрифтов, стилей ввода и добавление интерактивных виджетов прямо в интерфейсе. Все изменения можно откатить.')}
              />
            </div>
            <div className="devx-session-meta">
              {tr(lang, 'Разрешить ИИ менять тему, цвета, обои, шрифты, строку ввода и виджеты в реальном времени (в чате и агенте). По умолчанию включено.')}
            </div>
          </div>
          <AndroidSwitch
            checked={uiCustomize}
            onChange={patchUiCustomize}
            label={tr(lang, 'Кастомизация рабочей области')}
          />
        </div>

        <div className="devx-android-divider" />

        {/* Computer Use: Просмотр экрана в чате */}
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => patchComputerUse({ chatVisionEnabled: !cuChatVision })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              patchComputerUse({ chatVisionEnabled: !cuChatVision });
            }
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title devx-title-with-tip">
              <span>{tr(lang, 'Просмотр экрана в чате (только чтение)')}</span>
              <HelpTooltip
                title={tr(lang, 'Просмотр экрана')}
                text={tr(lang, 'Модель видит скриншоты экрана, может приближать нужные области (zoom) и читать список окон. Мышь и клавиатуру она при этом НЕ трогает.')}
              />
            </div>
            <div className="devx-session-meta">
              {tr(lang, 'Разрешает модели делать скриншоты, приближать область (zoom) и смотреть список окон в обычном чате без управления мышью и клавиатурой.')}
            </div>
          </div>
          <AndroidSwitch
            checked={cuChatVision}
            onChange={(next) => patchComputerUse({ chatVisionEnabled: next })}
            label={tr(lang, 'Просмотр экрана в чате (только чтение)')}
          />
        </div>

        <div className="devx-android-divider" />

        {/* Computer Use: Управление ПК в режиме Агента */}
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => patchComputerUse({ enabled: !cuEnabled })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              patchComputerUse({ enabled: !cuEnabled });
            }
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title devx-title-with-tip">
              <span>{tr(lang, 'Computer Use — управление ПК (только Агент)')}</span>
              <HelpTooltip
                title="Computer Use"
                text={tr(lang, 'Полное управление рабочим столом в режиме Агента: клики, ввод текста, горячие клавиши, прокрутка и перетаскивание. При любом движении физической мыши агент автоматически встаёт на паузу.')}
              />
            </div>
            <div className="devx-session-meta">
              {tr(lang, 'Клики, ввод текста (Unicode), хоткеи, скролл, перетаскивание и плавное рисование траекториями. Автопауза при движении физической мыши.')}
              {cuStatus?.capabilities ? (
                <div style={{ marginTop: 4, opacity: 0.85 }}>
                  {`${cuStatus.connected ? tr(lang, '● Подключено') : tr(lang, '○ Не подключено')} · ${cuStatus.capabilities.os || ''} / ${cuStatus.capabilities.displayServer || ''} · ${cuStatus.capabilities.screenshotBackend || 'none'} / ${cuStatus.capabilities.inputBackend || 'none'}`}
                  {Array.isArray(cuStatus.capabilities.missingTools) && cuStatus.capabilities.missingTools.length > 0
                    ? ` · не хватает: ${cuStatus.capabilities.missingTools.join(', ')}`
                    : ''}
                </div>
              ) : null}
            </div>
          </div>
          <AndroidSwitch
            checked={cuEnabled}
            onChange={(next) => patchComputerUse({ enabled: next })}
            label={tr(lang, 'Computer Use — управление ПК (только Агент)')}
          />
        </div>

        <div className="devx-android-divider" />

        {/* 1.5 Консилиум */}
        <CouncilSettingsCard
          client={client}
          connected={connected}
          configuredProviders={configuredProviders}
          onError={onError}
          onNotice={onNotice}
        />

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
            <div className="devx-android-row-title devx-title-with-tip">
              <span>{tr(lang, 'Свечение при размышлении')}</span>
              <HelpTooltip
                title={tr(lang, 'Свечение при размышлении')}
                text={tr(lang, 'Во время генерации ответа или рассуждений сверху окна появляется мягкая цветная подсветка в тон активной темы.')}
              />
            </div>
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
            <div className="devx-android-row-title devx-title-with-tip">
              <span>{tr(lang, 'Поисковый сервис')}</span>
              <HelpTooltip
                title={tr(lang, 'Поисковый сервис')}
                text={tr(lang, 'Бесплатный режим работает без ключей через прямое чтение страниц поиска. Brave, Tavily, Serper, DeepSeek и Exa дают более стабильную выдачу при наличии API-ключа.')}
              />
            </div>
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

      {/* Image Generation */}
      <div className="devx-android-sec-label">{tr(lang, 'Генерация изображений')}</div>
      <div className="devx-android-group">
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => {
            const next = !imgEnabled;
            setImgEnabled(next);
            void patchImageGen({ enabled: next });
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Генерация и редактирование фото')}</div>
            <div className="devx-session-meta">
              {tr(
                lang,
                'Встроенный навык и инструмент создания изображений по API или на локальном сервере. Работает в чатах и блокнотах, сохраняет оригиналы без сжатия для редактирования.',
              )}
            </div>
          </div>
          <AndroidSwitch
            checked={imgEnabled}
            onChange={(next) => {
              setImgEnabled(next);
              void patchImageGen({ enabled: next });
            }}
            label={tr(lang, 'Генерация изображений')}
          />
        </div>

        <div className="devx-android-divider" />

        <button
          type="button"
          className="devx-android-row"
          disabled={!connected}
          onClick={() => setImgProviderChoiceOpen(true)}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Провайдер изображений')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Подключённый API-провайдер или локальный сервер (SD WebUI, ComfyUI).')}
            </div>
          </div>
          <span className="devx-android-row-right">
            <span className="devx-android-row-val">
              {imgProvider === 'local'
                ? tr(lang, 'Локальный / Свой сервер')
                : configuredProviders.find((p) => p.id === imgProvider)?.name ||
                  imgProvider ||
                  tr(lang, 'Не выбран')}
            </span>
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>

        {imgProvider === 'local' && (
          <>
            <div className="devx-android-divider" />
            <button
              type="button"
              className="devx-android-row"
              disabled={!connected}
              onClick={() => setImgBackendChoiceOpen(true)}
            >
              <span className="devx-android-row-title devx-title-with-tip">
                <span>{tr(lang, 'Локальный движок')}</span>
                <HelpTooltip
                  title={tr(lang, 'Локальный движок')}
                  text={tr(lang, 'Формат API вашего локального сервера генерации картинок: SD WebUI / Forge, ComfyUI, OpenAI-совместимый API или автоопределение.')}
                />
              </span>
              <span className="devx-android-row-right">
                <span className="devx-android-row-val">
                  {getImageLocalBackends(lang).find((b) => b.id === imgLocalBackend)?.label ||
                    tr(lang, 'Автоопределение')}
                </span>
                <IconChevronRight size={19} stroke={1.8} />
              </span>
            </button>

            <div className="devx-android-divider" />
            <button
              type="button"
              className="devx-android-row"
              disabled={!connected}
              onClick={() => {
                setImgUrlDraft(imgUrl);
                setImgUrlModalOpen(true);
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="devx-android-row-title">{tr(lang, 'Адрес сервера генерации')}</div>
                <div className="devx-session-meta">
                  {imgUrl || tr(lang, 'По умолчанию http://127.0.0.1:7860 (WebUI) или :8188 (ComfyUI)')}
                </div>
              </div>
              <span className="devx-android-row-right">
                <span className="devx-android-row-val">{imgUrl ? tr(lang, 'Задан') : tr(lang, 'Авто')}</span>
                <IconChevronRight size={19} stroke={1.8} />
              </span>
            </button>
          </>
        )}

        <div className="devx-android-divider" />
        <button
          type="button"
          className="devx-android-row"
          disabled={!connected}
          onClick={() => {
            setImgKeyDraft('');
            setImgKeyModalOpen(true);
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Отдельный API-ключ (необязательно)')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Если пусто — используется ключ выбранного провайдера.')}
            </div>
          </div>
          <span className="devx-android-row-right">
            <span className="devx-android-row-val">
              {imgHasKey ? tr(lang, 'Задан') : tr(lang, 'Общий')}
            </span>
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>

        <div className="devx-android-divider" />
        <button
          type="button"
          className="devx-android-row"
          disabled={!connected}
          onClick={() => {
            setImgModelDraft(imgModel);
            setImgModelsModalOpen(true);
            void fetchImageModels();
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">{tr(lang, 'Модель изображений')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Поддерживает text-to-image и редактирование фото по списку API.')}
            </div>
          </div>
          <span className="devx-android-row-right">
            <span className="devx-android-row-val">{imgModel || tr(lang, 'Не выбрана')}</span>
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>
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
          <PillButton
            variant="primary"
            disabled={!connected || !mcpName.trim() || (mcpMode === 'stdio' ? !mcpCmd.trim() : !mcpUrl.trim())}
            onClick={() => void addMcp()}
          >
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

      {/* Image Gen Provider Choice */}
      <ChoiceModal<string>
        open={imgProviderChoiceOpen}
        title={tr(lang, 'Провайдер генерации изображений')}
        options={[
          ...configuredProviders.map((p) => ({
            id: p.id,
            label: `${p.name || p.id} (${p.id})`,
          })),
          {
            id: 'local',
            label: tr(lang, 'Локальный / Свой сервер'),
          },
        ]}
        selected={imgProvider}
        onSelect={(val) => {
          setImgProvider(val);
          void patchImageGen({ provider: val });
          onNotice(tr(lang, 'Провайдер изображений обновлён.'));
        }}
        onClose={() => setImgProviderChoiceOpen(false)}
      />

      {/* Image Gen Local Backend Choice */}
      <ChoiceModal<ImageLocalBackend>
        open={imgBackendChoiceOpen}
        title={tr(lang, 'Локальный движок')}
        options={getImageLocalBackends(lang).map((b) => ({
          id: b.id,
          label: b.label,
        }))}
        selected={imgLocalBackend}
        onSelect={(val) => {
          setImgLocalBackend(val);
          void patchImageGen({ localBackend: val });
        }}
        onClose={() => setImgBackendChoiceOpen(false)}
      />

      {/* Image Gen Custom URL Modal */}
      <AndroidModal
        open={imgUrlModalOpen}
        title={tr(lang, 'Адрес сервера генерации')}
        onClose={() => setImgUrlModalOpen(false)}
        width={440}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          {tr(lang, 'Укажите URL локального движка (SD WebUI :7860, ComfyUI :8188) или OpenAI-совместимого API.')}
        </div>
        <DevxField
          label={tr(lang, 'URL сервера')}
          placeholder="http://127.0.0.1:7860"
          autoFocus
          value={imgUrlDraft}
          onChange={setImgUrlDraft}
        />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {['http://127.0.0.1:7860', 'http://127.0.0.1:8188', 'https://api.openai.com/v1'].map((preset) => (
            <button
              key={preset}
              type="button"
              className="devx-pill-btn outline sm"
              onClick={() => setImgUrlDraft(preset)}
            >
              {preset.replace(/^https?:\/\//, '')}
            </button>
          ))}
        </div>
        <PillButton
          variant="primary"
          fullWidth
          onClick={() => {
            const v = imgUrlDraft.trim();
            setImgUrl(v);
            void patchImageGen({ url: v });
            setImgUrlModalOpen(false);
            onNotice(tr(lang, 'Адрес сохранён.'));
          }}
        >
          {tr(lang, 'Сохранить')}
        </PillButton>
      </AndroidModal>

      {/* Image Gen Optional API Key Modal */}
      <AndroidModal
        open={imgKeyModalOpen}
        title={tr(lang, 'API-ключ генерации изображений')}
        onClose={() => setImgKeyModalOpen(false)}
        width={420}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          {tr(lang, 'Необязательно: укажите отдельный ключ для генерации картинок или оставьте общим для провайдера.')}
        </div>
        <DevxField
          label={tr(lang, 'API-ключ')}
          type="password"
          placeholder="sk-… / AIza…"
          autoFocus
          value={imgKeyDraft}
          onChange={setImgKeyDraft}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <PillButton
            variant="primary"
            fullWidth
            disabled={!imgKeyDraft.trim()}
            onClick={() => {
              void patchImageGen({ imageGenKey: imgKeyDraft.trim() });
              setImgKeyModalOpen(false);
              onNotice(tr(lang, 'API-ключ сохранён.'));
            }}
          >
            {tr(lang, 'Сохранить')}
          </PillButton>
          {imgHasKey && (
            <PillButton
              variant="outline"
              fullWidth
              onClick={() => {
                void patchImageGen({ imageGenKey: '' });
                setImgKeyModalOpen(false);
                onNotice(tr(lang, 'Отдельный ключ удалён.'));
              }}
            >
              {tr(lang, 'Использовать ключ провайдера')}
            </PillButton>
          )}
        </div>
      </AndroidModal>

      {/* Image Gen Models Modal */}
      <AndroidModal
        open={imgModelsModalOpen}
        title={tr(lang, 'Выбор модели изображений')}
        onClose={() => setImgModelsModalOpen(false)}
        width={480}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span className="devx-session-meta">
            {imgDetectedBackend
              ? tr(lang, 'Бэкенд: {0}', imgDetectedBackend)
              : tr(lang, 'Список моделей с API или ручной ввод')}
          </span>
          <button
            type="button"
            className="devx-pill-btn outline sm"
            onClick={() => void fetchImageModels()}
            disabled={imgModelsLoading || !imgProvider}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <IconRefresh size={14} stroke={1.8} className={imgModelsLoading ? 'devx-spin' : ''} />
            <span>{tr(lang, 'Обновить')}</span>
          </button>
        </div>

        <DevxField
          label={tr(lang, 'ID модели')}
          placeholder="gpt-image-1 / gemini-2.5-flash-image / …"
          value={imgModelDraft}
          onChange={setImgModelDraft}
        />

        {imgModelsError && (
          <div className="devx-hint-caption" style={{ color: 'var(--devx-danger)', padding: 0 }}>
            {imgModelsError}
          </div>
        )}

        <div
          className="devx-android-group"
          style={{
            maxHeight: 240,
            overflowY: 'auto',
          }}
        >
          {imgModelsLoading && (
            <div className="devx-android-static-row">
              <span className="devx-session-meta">{tr(lang, 'Загрузка моделей…')}</span>
            </div>
          )}
          {!imgModelsLoading && imgModels.length === 0 && !imgModelsError && (
            <div className="devx-android-static-row">
              <span className="devx-session-meta">
                {tr(lang, 'Модели не найдены автоматически — введите ID вручную выше.')}
              </span>
            </div>
          )}
          {imgModels.map((m, idx) => {
            const active = (imgModelDraft || imgModel) === m.id;
            return (
              <div key={m.id}>
                {idx > 0 && <div className="devx-android-divider" />}
                <button
                  type="button"
                  className="devx-android-row"
                  style={active ? { background: 'rgba(255,255,255,0.06)' } : undefined}
                  onClick={() => {
                    setImgModel(m.id);
                    setImgModelDraft(m.id);
                    void patchImageGen({ model: m.id });
                    setImgModelsModalOpen(false);
                    onNotice(tr(lang, 'Модель изображений выбрана.'));
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                    <div className="devx-android-row-title">{m.label || m.id}</div>
                    <div className="devx-session-meta">{m.id}</div>
                  </div>
                  <span className="devx-android-row-right">
                    {m.supportsEdit && (
                      <span className="devx-android-row-val">T2I · I2I</span>
                    )}
                    {active && <span className="devx-android-row-val">✓</span>}
                  </span>
                </button>
              </div>
            );
          })}
        </div>

        <PillButton
          variant="primary"
          fullWidth
          disabled={!imgModelDraft.trim()}
          onClick={() => {
            const v = imgModelDraft.trim();
            setImgModel(v);
            void patchImageGen({ model: v });
            setImgModelsModalOpen(false);
            onNotice(tr(lang, 'Модель изображений выбрана.'));
          }}
        >
          {tr(lang, 'Выбрать введённую модель')}
        </PillButton>
      </AndroidModal>
    </div>
  );
}
