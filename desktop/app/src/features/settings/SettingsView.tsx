import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  IconAdjustments,
  IconArrowLeft,
  IconBell,
  IconBolt,
  IconBrain,
  IconCheck,
  IconChevronRight,
  IconCloud,
  IconDevices,
  IconDownload,
  IconInfoCircle,
  IconMicrophone,
  IconMoodSmile,
  IconPalette,
  IconRotate,
  IconShieldLock,
  IconTrash,
  IconUpload,
  IconUser,
  IconVocabulary,
  IconWorld,
} from '@tabler/icons-react';
import { invoke } from '@tauri-apps/api/core';
import { checkAppUpdate, installAppUpdate, useAppUpdate } from '../../api/appUpdate';
import { isTauriRuntime, type DesktopCoreClient, type ServeStatus } from '../../api/coreClient';
import { LANGUAGES, LangId, stringsFor, tr , useAppLang} from '../../i18n';
import { PALETTES, ThemeId } from '../../styles/themes';
import type { ProviderInfo } from '../../stores/agentStore';
import { useChatStore } from '../../stores/chatStore';
import { CapabilitiesSection, McpServerItem } from './CapabilitiesSection';
import { DataSecuritySection } from './DataSecuritySection';
import { MemorySection, PersonaSection, presetTitleFor, SkillsSection } from './PersonalSections';
import { AvailableProvider, ProvidersSection } from './ProvidersSection';
import { AndroidSwitch, DevxField, PillButton, SettingsToast } from './SettingsPrimitives';
import { ThinkingOrb } from '../../components/ThinkingOrb';
import { HelpTooltip } from '../../components/HelpTooltip';
import { ORB_CATALOG, OrbKind, OrbStyleMode, setOrbPrefs, useOrbPrefs } from '../../lib/orbPrefs';
import {
  DEFAULT_AGENT_TEXT_SIZE_PX,
  DEFAULT_UI_SCALE,
  MAX_TEXT_SIZE_PX,
  MIN_TEXT_SIZE_PX,
  resetDisplayPrefs,
  UI_SCALE_OPTIONS,
  updateDisplayPrefs,
  useDisplayPrefs,
} from '../../utils/displayPrefs';
import {
  getNotifySoundTheme,
  isNotifyEnabled,
  isNotifyOnlyUnfocused,
  isNotifySoundEnabled,
  notifyCompletion,
  playNotificationSound,
  setNotifyEnabled,
  setNotifyOnlyUnfocused,
  setNotifySoundEnabled,
  setNotifySoundTheme,
  SoundTheme,
} from '../../utils/notify';
import { SyncSection } from './SyncSection';
import { VoiceSettingsSection } from './VoiceSettingsSection';
import { useWorkspaceThemeStore } from '../../stores/workspaceThemeStore';
import {
  getWidgetVisibility,
  useStandaloneWidgetStore,
} from '../../stores/standaloneWidgetStore';

export type SettingsSectionId =
  | 'profile'
  | 'persona'
  | 'memory'
  | 'skills'
  | 'providers'
  | 'mcp'
  | 'voice'
  | 'limits'
  | 'appearance'
  | 'language'
  | 'notifications'
  | 'data'
  | 'remote'
  | 'about';

interface CoreSettings {
  language: string;
  theme: string;
  provider: string;
  model: string;
  maxIterations: number;
  maxContextTokens: number;
  remote: {
    enabled: boolean;
    name: string;
    port: number;
    relay: boolean;
    allowPhoneMessages?: boolean;
    allowPhoneCalls?: boolean;
    defaultPhoneDid?: string;
    phoneCooldownSec?: number;
    maxCallDurationSec?: number;
    ttsReady?: boolean;
  };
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
  initialSection = 'profile',
  onSectionChange,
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
  onSectionChange?: (sec: SettingsSectionId) => void;
  onThemeChange: (t: ThemeId) => void;
  onLangChange: (l: LangId) => void;
  onProvidersChanged: (providers: ProviderInfo[]) => void;
  onBack: () => void;
}) {
  const s = stringsFor(lang);
  const orbPrefs = useOrbPrefs();
  const [orbPreviewKind, setOrbPreviewKind] = useState<OrbKind>('thinking');
  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  const [appVersion, setAppVersion] = useState<string>('');
  const appUpdate = useAppUpdate();
  const [toast, setToast] = useState<{ msg: string; kind: 'info' | 'error' } | null>(null);

  useEffect(() => {
    let active = true;
    void import('@tauri-apps/api/app')
      .then(({ getVersion }) => getVersion())
      .then((v) => { if (active && v) setAppVersion(v); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const showError = useCallback((msg: string | null) => {
    if (msg) setToast({ msg, kind: 'error' });
  }, []);
  const showNotice = useCallback((msg: string | null) => {
    if (msg) setToast({ msg, kind: 'info' });
  }, []);

  // Local profile/appearance flags
  const displayPrefs = useDisplayPrefs();
  const [nickname, setNickname] = useState<string>(() => {
    try {
      return localStorage.getItem('devx.nickname') || '';
    } catch {
      return '';
    }
  });
  const [glassMode, setGlassMode] = useState<'off' | 'blur' | 'liquid'>(() => {
    try {
      const raw = localStorage.getItem('devx.blur');
      if (raw === '0') return 'off';
      if (raw === 'liquid') return 'liquid';
      return 'blur';
    } catch {
      return 'blur';
    }
  });
  const applyGlassMode = (next: 'off' | 'blur' | 'liquid') => {
    setGlassMode(next);
    const val = next === 'off' ? '0' : next === 'liquid' ? 'liquid' : '1';
    try {
      localStorage.setItem('devx.blur', val);
    } catch {}
    document.documentElement.dataset.blur = val;
    window.dispatchEvent(new Event('devx:prefs-changed'));
    void useWorkspaceThemeStore.getState().patch({ effects: { glassMode: next } });
  };
  const [thinkingGlow, setThinkingGlow] = useState<boolean>(() => {
    try {
      return localStorage.getItem('devx.glow') === '1';
    } catch {
      return false;
    }
  });
  const [idleCosmos, setIdleCosmos] = useState<boolean>(() => {
    try {
      return localStorage.getItem('devx.idleCosmos') !== '0';
    } catch {
      return true;
    }
  });
  const [notifyDone, setNotifyDone] = useState<boolean>(() => isNotifyEnabled());
  const [notifyOnlyUnfocused, setNotifyOnlyUnfocusedState] = useState<boolean>(() => isNotifyOnlyUnfocused());
  const [notifySound, setNotifySoundState] = useState<boolean>(() => isNotifySoundEnabled());
  const [soundTheme, setSoundThemeState] = useState<SoundTheme>(() => getNotifySoundTheme());
  const webSearchEnabled = useChatStore((st) => st.webSearchEnabled);
  const setWebSearchEnabled = useChatStore((st) => st.setWebSearchEnabled);

  // Sidebar live badges
  const [personaBadge, setPersonaBadge] = useState<string | undefined>(undefined);
  const [memoryEnabledBadge, setMemoryEnabledBadge] = useState<boolean>(true);
  const [skillsCountBadge, setSkillsCountBadge] = useState<number | undefined>(undefined);

  // Providers & MCP
  const [configured, setConfigured] = useState<ProviderInfo[]>([]);
  const [available, setAvailable] = useState<AvailableProvider[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerItem[]>([]);

  // General / Limits / Remote
  const [coreSettings, setCoreSettings] = useState<CoreSettings | null>(null);
  const [autostartSupported, setAutostartSupported] = useState(false);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [maxIterDraft, setMaxIterDraft] = useState('50');
  const [maxCtxDraft, setMaxCtxDraft] = useState('0');
  const [pcNameDraft, setPcNameDraft] = useState('');

  const loadAll = useCallback(async () => {
    if (!client || !connected) return;
    try {
      const [provRes, mcpRes, setRes, autoRes, persRes, memSetRes, skRes] = await Promise.all([
        client.call<{ providers: ProviderInfo[]; available: AvailableProvider[] }>('providers.list'),
        client.call<{ servers: McpServerItem[] }>('mcp.list'),
        client.call<{ settings: CoreSettings }>('settings.get'),
        client.call<{ supported: boolean; enabled: boolean }>('settings.autostart.get'),
        client.call<{ persona: any }>('persona.get').catch(() => null),
        client.call<{ settings: { enabled: boolean } }>('memory.settings.get').catch(() => null),
        client.call<{ skills: Array<{ enabled: boolean }> }>('skills.list').catch(() => null),
      ]);
      setConfigured(provRes.providers ?? []);
      setAvailable(provRes.available ?? []);
      onProvidersChanged(provRes.providers ?? []);
      setMcpServers(mcpRes.servers ?? []);
      setCoreSettings(setRes.settings);
      setMaxIterDraft(String(setRes.settings.maxIterations ?? 50));
      setMaxCtxDraft(String(setRes.settings.maxContextTokens ?? 0));
      setPcNameDraft(setRes.settings.remote?.name ?? '');
  if (isTauriRuntime()) {
    try {
      const enabled = await invoke<boolean>('plugin:autostart|is_enabled');
      setAutostartSupported(true);
      setAutostartEnabled(Boolean(enabled));
    } catch {
      setAutostartSupported(Boolean(autoRes.supported));
      setAutostartEnabled(Boolean(autoRes.enabled));
    }
  } else {
    setAutostartSupported(Boolean(autoRes.supported));
    setAutostartEnabled(Boolean(autoRes.enabled));
  }
      if (persRes?.persona?.traits) {
        setPersonaBadge(presetTitleFor(persRes.persona.traits, lang));
      }
      if (memSetRes?.settings) {
        setMemoryEnabledBadge(memSetRes.settings.enabled !== false);
      }
      if (skRes?.skills) {
        setSkillsCountBadge(skRes.skills.filter((sk) => sk.enabled).length);
      }
    } catch (err: any) {
      showError(err?.message ?? tr(lang, 'Не удалось загрузить настройки'));
    }
  }, [client, connected, onProvidersChanged, showError]);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('.devx-modal-backdrop')) return;
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  const selectTheme = (next: ThemeId) => {
    if (next === theme) return;
    onThemeChange(next);
  };

  const selectLanguage = async (next: LangId) => {
    onLangChange(next);
    if (client && connected) {
      await client.call('settings.patch', { patch: { language: next } }).catch(() => {});
    }
  };

  const saveLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    const nextMaxIter = Math.max(1, Number(maxIterDraft) || 50);
    const nextMaxCtx = Math.max(0, Number(maxCtxDraft) || 0);
    try {
      await client.call('settings.patch', {
        patch: {
          maxIterations: nextMaxIter,
          maxContextTokens: nextMaxCtx,
        },
      });
      showNotice(tr(lang, 'Параметры агента сохранены.'));
      await loadAll();
    } catch (err: any) {
      showError(err?.message ?? tr(lang, 'Ошибка сохранения'));
    }
  };

  const selectMaxIterationsPreset = async (preset: number) => {
    setMaxIterDraft(String(preset));
    if (!client) return;
    try {
      await client.call('settings.patch', { patch: { maxIterations: preset } });
      setCoreSettings((prev) => (prev ? { ...prev, maxIterations: preset } : prev));
      showNotice(tr(lang, 'Параметры агента сохранены.'));
    } catch (err: any) {
      showError(err?.message ?? tr(lang, 'Ошибка сохранения'));
    }
  };

  const savePcName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !pcNameDraft.trim()) return;
    try {
      await client.call('settings.patch', { patch: { remote: { name: pcNameDraft.trim() } } });
      showNotice(tr(lang, 'Имя компьютера обновлено.'));
      await loadAll();
    } catch (err: any) {
      showError(err?.message ?? tr(lang, 'Ошибка сохранения имени'));
    }
  };

  const toggleAutostart = async () => {
    if (!client) return;
    try {
      if (isTauriRuntime()) {
        const next = !autostartEnabled;
        await invoke(next ? 'plugin:autostart|enable' : 'plugin:autostart|disable');
        setAutostartEnabled(next);
        return;
      }
      const res = await client.call<{ enabled: boolean }>('settings.autostart.set', {
        enabled: !autostartEnabled,
      });
      setAutostartEnabled(Boolean(res.enabled));
    } catch (err: any) {
      showError(err?.message ?? tr(lang, 'Не удалось изменить автозапуск'));
    }
  };

  const enableRemoteNow = async () => {
    if (!client) return;
    try {
      await client.call('remote.enable');
      showNotice(tr(lang, 'Devx Remote включён.'));
      await loadAll();
    } catch (err: any) {
      showError(err?.message ?? tr(lang, 'Не удалось включить Remote'));
    }
  };

  const customPresets = useWorkspaceThemeStore((st) => st.presets);
  const standaloneWidgets = useStandaloneWidgetStore((st) => st.widgets);
  const importWidgetRef = useRef<HTMLInputElement | null>(null);
  const activeCustomId = useWorkspaceThemeStore((st) => st.state?.activeCustomId ?? null);
  const hasCustomOverrides = useWorkspaceThemeStore((st) => {
    const c = st.config;
    return Boolean(
      c.colors || c.wallpapers?.home || c.wallpapers?.chat || c.wallpapers?.chatColumn ||
      c.wallpapers?.composerCap || c.wallpapers?.composerSurface ||
      (c.composerDecor && Object.keys(c.composerDecor).length > 0) ||
      (c.customCss && c.customCss.trim()) ||
      c.typography || c.layout || c.effects || (c.widgets && c.widgets.length > 0),
    );
  });
  const importThemeRef = useRef<HTMLInputElement | null>(null);

  const renderThemeTile = (id: ThemeId) => {
    const p = id === 'system' ? PALETTES.black : PALETTES[id];
    const label = id === 'system' ? tr(lang, 'Системная') : tr(lang, p.label);
    const active = !activeCustomId && !hasCustomOverrides && theme === id;
    return (
      <button
        key={id}
        type="button"
        aria-pressed={active}
        className={`devx-theme-tile ${active ? 'active' : ''}`}
        onClick={() => {
          selectTheme(id);
          void useWorkspaceThemeStore.getState().reset(id);
        }}
      >
        <div className="devx-theme-swatch" style={{ background: p.bg, borderColor: p.outline }}>
          <span className="devx-swatch-bar" style={{ background: p.drawer }} />
          <span className="devx-swatch-dot" style={{ background: p.accent }} />
        </div>
        <div className="devx-theme-tile-foot">
          <span>{label}</span>
          {active && <IconCheck size={14} className="devx-theme-check" />}
        </div>
      </button>
    );
  };

  const groups: Array<{
    label?: string;
    items: Array<{ id: SettingsSectionId; title: string; icon: React.ReactNode; value?: string }>;
  }> = [
    {
      items: [
        {
          id: 'profile',
          title: tr(lang, 'Имя'),
          icon: <IconUser size={18} stroke={1.65} />,
          value: nickname || undefined,
        },
      ],
    },
    {
      label: tr(lang, 'Личное'),
      items: [
        {
          id: 'persona',
          title: tr(lang, 'Характер'),
          icon: <IconMoodSmile size={18} stroke={1.65} />,
          value: personaBadge ? tr(lang, personaBadge) : undefined,
        },
        {
          id: 'memory',
          title: tr(lang, 'Память'),
          icon: <IconVocabulary size={18} stroke={1.65} />,
          value: memoryEnabledBadge ? undefined : tr(lang, 'Выкл'),
        },
        {
          id: 'skills',
          title: tr(lang, 'Навыки'),
          icon: <IconBolt size={18} stroke={1.65} />,
          value: skillsCountBadge && skillsCountBadge > 0 ? String(skillsCountBadge) : undefined,
        },
      ],
    },
    {
      label: tr(lang, 'Ассистент'),
      items: [
        { id: 'providers', title: s.tabProviders, icon: <IconCloud size={18} stroke={1.65} /> },
        { id: 'mcp', title: tr(lang, 'Возможности и MCP'), icon: <IconBrain size={18} stroke={1.65} /> },
        {
          id: 'limits',
          title: tr(lang, 'Лимиты агента'),
          icon: <IconAdjustments size={18} stroke={1.65} />,
          value: coreSettings
            ? coreSettings.maxIterations >= 9999
              ? '∞'
              : String(coreSettings.maxIterations)
            : undefined,
        },
      ],
    },
    {
      label: tr(lang, 'Общие'),
      items: [
        {
          id: 'appearance',
          title: s.tabAppearance,
          icon: <IconPalette size={18} stroke={1.65} />,
          value: (() => {
            if (activeCustomId) {
              const found = customPresets.find((p) => p.id === activeCustomId);
              if (found) return found.name;
            }
            if (hasCustomOverrides) return tr(lang, 'Кастомная');
            return theme === 'system' ? tr(lang, 'Системная') : tr(lang, PALETTES[theme].label);
          })(),
        },
        {
          id: 'language',
          title: tr(lang, 'Язык'),
          icon: <IconWorld size={18} stroke={1.65} />,
          value: LANGUAGES.find((l) => l.id === lang)?.name,
        },
        { id: 'voice', title: tr(lang, 'Голос и речь'), icon: <IconMicrophone size={18} stroke={1.65} /> },
        { id: 'notifications', title: tr(lang, 'Уведомления'), icon: <IconBell size={18} stroke={1.65} /> },
      ],
    },
    {
      label: tr(lang, 'Данные и устройства'),
      items: [
        { id: 'data', title: tr(lang, 'Данные и защита'), icon: <IconShieldLock size={18} stroke={1.65} /> },
        { id: 'remote', title: tr(lang, 'Синхронизация и Remote'), icon: <IconDevices size={18} stroke={1.65} /> },
        { id: 'about', title: tr(lang, 'О приложении'), icon: <IconInfoCircle size={18} stroke={1.65} /> },
      ],
    },
  ];

  const handleSelectSection = (next: SettingsSectionId) => {
    setSection(next);
    onSectionChange?.(next);
  };

  return (
    <div className="devx-settings-screen">
      <aside className="devx-settings-nav">
        <div className="devx-settings-nav-head">
          <button type="button" className="devx-back-btn" onClick={onBack}>
            <IconArrowLeft size={18} stroke={1.8} />
            <span>{tr(lang, 'Назад')}</span>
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
                      onClick={() => handleSelectSection(item.id)}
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
          <div key={section} className="devx-settings-pane-enter">
            {section === 'profile' && (
              <div className="devx-settings-stack" style={{ gap: 14 }}>
                <h2 className="devx-settings-page-title">{tr(lang, 'Имя')}</h2>
                <div className="devx-android-group" style={{ padding: 18 }}>
                  <DevxField
                    label={tr(lang, 'Как ассистент может обращаться к вам')}
                    placeholder={tr(lang, 'Ваше имя…')}
                    value={nickname}
                    onChange={setNickname}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        try {
                          localStorage.setItem('devx.nickname', nickname.trim());
                          if (nickname.trim()) localStorage.setItem('devx.onboarded', '1');
                        } catch {}
                        window.dispatchEvent(new Event('devx:prefs-changed'));
                        showNotice(tr(lang, 'Имя сохранено.'));
                      }
                    }}
                    rightAction={
                      <PillButton
                        variant="primary"
                        onClick={() => {
                          try {
                            localStorage.setItem('devx.nickname', nickname.trim());
                            if (nickname.trim()) localStorage.setItem('devx.onboarded', '1');
                          } catch {}
                          window.dispatchEvent(new Event('devx:prefs-changed'));
                          showNotice(tr(lang, 'Имя сохранено.'));
                        }}
                      >
                        {s.save}
                      </PillButton>
                    }
                  />
                </div>
              </div>
            )}

            {section === 'persona' && (
              <PersonaSection
                client={client}
                connected={connected}
                onError={showError}
                onNotice={showNotice}
                onMetaChange={setPersonaBadge}
              />
            )}

            {section === 'memory' && (
              <MemorySection
                client={client}
                connected={connected}
                onError={showError}
                onNotice={showNotice}
                onEnabledChange={setMemoryEnabledBadge}
              />
            )}

            {section === 'skills' && (
              <SkillsSection
                client={client}
                connected={connected}
                onError={showError}
                onNotice={showNotice}
                onCountChange={setSkillsCountBadge}
              />
            )}

            {section === 'providers' && (
              <ProvidersSection
                client={client}
                connected={connected}
                configured={configured}
                available={available}
                onReload={loadAll}
                onError={showError}
                onNotice={showNotice}
              />
            )}

            {section === 'mcp' && (
              <CapabilitiesSection
                client={client}
                connected={connected}
                webSearchEnabled={webSearchEnabled}
                onWebSearchChange={setWebSearchEnabled}
                thinkingGlow={thinkingGlow}
                onThinkingGlowChange={(next) => {
                  setThinkingGlow(next);
                  try {
                    localStorage.setItem('devx.glow', next ? '1' : '0');
                  } catch {}
                  window.dispatchEvent(new Event('devx:prefs-changed'));
                  void useWorkspaceThemeStore.getState().patch({ effects: { thinkingGlow: next } });
                }}
                mcpServers={mcpServers}
                configuredProviders={configured}
                onMcpReload={loadAll}
                onError={showError}
                onNotice={showNotice}
              />
            )}

            {section === 'limits' && (
              <div className="devx-settings-stack" style={{ gap: 14 }}>
                <h2 className="devx-settings-page-title">{tr(lang, 'Лимиты агента')}</h2>
                {!connected || !coreSettings ? (
                  <div className="devx-empty-note">{s.coreDisconnected}</div>
                ) : (
                  <>
                    <form
                      className="devx-android-group"
                      style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}
                      onSubmit={(e) => void saveLimits(e)}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div className="devx-android-row-title devx-title-with-tip">
                          <span>{s.maxIterationsLabel}</span>
                          <HelpTooltip
                            title={s.maxIterationsLabel}
                            text={tr(lang, 'Максимальное число циклов «вызов инструмента → анализ результата» за один запрос. Помогает не уйти в бесконечный цикл и контролировать расход токенов.')}
                          />
                        </div>
                        <div className="devx-session-meta">
                          {tr(
                            lang,
                            'Сколько шагов с инструментами (правки файлов, команды) агент может сделать на один запрос.',
                          )}
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
                          {[10, 20, 30, 50, 100, 200, 500, 9999].map((preset) => {
                            const active = (Number(maxIterDraft) || coreSettings.maxIterations) === preset;
                            return (
                              <PillButton
                                key={preset}
                                variant={active ? 'primary' : 'outline'}
                                onClick={() => void selectMaxIterationsPreset(preset)}
                              >
                                {preset >= 9999 ? tr(lang, 'Без лимита') : String(preset)}
                              </PillButton>
                            );
                          })}
                        </div>
                      </div>
                      <DevxField
                        label={s.maxIterationsLabel}
                        value={maxIterDraft}
                        onChange={(v) => setMaxIterDraft(v.replace(/\D+/g, ''))}
                      />
                      <DevxField
                        label={s.maxContextLabel}
                        value={maxCtxDraft}
                        onChange={(v) => setMaxCtxDraft(v.replace(/\D+/g, ''))}
                      />
                      <div>
                        <PillButton type="submit" variant="primary">
                          {s.save}
                        </PillButton>
                      </div>
                    </form>

                    <div className="devx-android-group">
                      <div
                        className={autostartSupported ? 'devx-android-row' : 'devx-android-static-row'}
                        onClick={() => {
                          if (autostartSupported) void toggleAutostart();
                        }}
                      >
                        <div>
                          <div className="devx-android-row-title">{s.autostartLabel}</div>
                          <div className="devx-session-meta">
                            {autostartSupported
                              ? autostartEnabled
                                ? tr(lang, 'Включён')
                                : tr(lang, 'Выключен')
                              : tr(lang, 'Не поддерживается')}
                          </div>
                        </div>
                        {autostartSupported && (
                          <AndroidSwitch
                            checked={autostartEnabled}
                            onChange={() => void toggleAutostart()}
                            label={s.autostartLabel}
                          />
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {section === 'appearance' && (
              <div className="devx-settings-stack" style={{ gap: 14 }}>
                <h2 className="devx-settings-page-title">{s.tabAppearance}</h2>

                <div className="devx-android-sec-label">{tr(lang, 'Размер интерфейса и текста')}</div>
                <div className="devx-settings-card devx-display-prefs-card">
                  <div className="devx-display-prefs-row">
                    <div className="devx-display-prefs-meta">
                      <span className="devx-display-prefs-title">{tr(lang, 'Размер интерфейса')}</span>
                      <span className="devx-display-prefs-sub">{tr(lang, 'Общий масштаб окон, панелей и кнопок')}</span>
                    </div>
                    <div className="devx-display-scale-group">
                      {UI_SCALE_OPTIONS.map((opt) => {
                        const pct = Math.round(opt * 100);
                        const active = Math.abs(displayPrefs.uiScale - opt) < 0.005;
                        return (
                          <button
                            key={pct}
                            type="button"
                            className={`devx-display-scale-pill${active ? ' active' : ''}`}
                            onClick={() => updateDisplayPrefs({ uiScale: opt })}
                          >
                            {pct}%
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="devx-display-prefs-sep" />
                  <div className="devx-display-prefs-row">
                    <div className="devx-display-prefs-meta">
                      <span className="devx-display-prefs-title">{tr(lang, 'Размер текста')}</span>
                      <span className="devx-display-prefs-sub">{tr(lang, 'Шрифт ответов и сообщений в режиме агента')}</span>
                    </div>
                    <div className="devx-display-text-ctrl">
                      <input
                        type="range"
                        min={MIN_TEXT_SIZE_PX}
                        max={MAX_TEXT_SIZE_PX}
                        step={0.5}
                        value={displayPrefs.textSizePx}
                        onChange={(e) => updateDisplayPrefs({ textSizePx: Number(e.target.value) })}
                        className="devx-display-slider"
                        aria-label={tr(lang, 'Размер текста')}
                      />
                      <span className="devx-display-text-val">{displayPrefs.textSizePx}px</span>
                    </div>
                  </div>
                  <div className="devx-display-presets">
                    {[
                      { val: 13, label: '13px' },
                      { val: 13.5, label: '13.5px' },
                      { val: 15, label: '15px' },
                      { val: 17, label: '17px' },
                    ].map((p) => (
                      <button
                        key={p.val}
                        type="button"
                        className={`devx-display-scale-pill${Math.abs(displayPrefs.textSizePx - p.val) < 0.1 ? ' active' : ''}`}
                        onClick={() => updateDisplayPrefs({ textSizePx: p.val })}
                      >
                        {p.label}
                      </button>
                    ))}
                    {(displayPrefs.uiScale !== DEFAULT_UI_SCALE || displayPrefs.textSizePx !== DEFAULT_AGENT_TEXT_SIZE_PX) && (
                      <button
                        type="button"
                        className="devx-sec-mini-btn"
                        style={{ marginLeft: 'auto' }}
                        onClick={() => resetDisplayPrefs()}
                      >
                        <IconRotate size={12} />
                        <span>{tr(lang, 'Сброс')}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="devx-android-sec-label">{s.quickThemes}</div>
                <div className="devx-theme-grid">{QUICK_THEMES.map(renderThemeTile)}</div>

                <div className="devx-android-sec-label">{s.otherThemes}</div>
                <div className="devx-theme-grid">{OTHER_THEMES.map(renderThemeTile)}</div>

                <div className="devx-sec-header-row">
                  <div className="devx-android-sec-label">{tr(lang, 'Мои темы')}</div>
                  <div className="devx-sec-header-actions">
                    <button
                      type="button"
                      className="devx-sec-mini-btn"
                      onClick={() => importThemeRef.current?.click()}
                      title={tr(lang, 'Импорт темы (.devx-theme.json)')}
                    >
                      <IconUpload size={13} />
                      <span>{tr(lang, 'Импорт')}</span>
                    </button>
                    <input
                      ref={importThemeRef}
                      type="file"
                      accept=".json,application/json"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          void useWorkspaceThemeStore.getState().importPreset(f).then(() => {
                            const err = useWorkspaceThemeStore.getState().error;
                            if (err) showError(err);
                            else showNotice(tr(lang, 'Тема импортирована.'));
                          });
                        }
                        e.target.value = '';
                      }}
                    />
                    {hasCustomOverrides && (
                      <button
                        type="button"
                        className="devx-sec-mini-btn danger"
                        onClick={() => void useWorkspaceThemeStore.getState().reset(theme)}
                        title={tr(lang, 'Сбросить кастомные правки (Ctrl+Shift+0)')}
                      >
                        <IconRotate size={13} />
                        <span>{tr(lang, 'Сброс')}</span>
                      </button>
                    )}
                  </div>
                </div>
                {customPresets.length === 0 ? (
                  <div className="devx-custom-themes-empty">
                    {tr(lang, 'Попросите ассистента изменить оформление в чате или импортируйте .devx-theme.json')}
                  </div>
                ) : (
                  <div className="devx-theme-grid">
                    {customPresets.map((p) => {
                      const active = activeCustomId === p.id;
                      const thumb =
                        (p.config.wallpapers?.home?.asset && p.previewAssets?.[p.config.wallpapers.home.asset]) ||
                        (p.config.wallpapers?.chat?.asset && p.previewAssets?.[p.config.wallpapers.chat.asset]) ||
                        undefined;
                      const basePal =
                        (p.config.baseTheme && p.config.baseTheme in PALETTES
                          ? PALETTES[p.config.baseTheme as Exclude<ThemeId, 'system'>]
                          : null) ?? (p.mode === 'light' ? PALETTES.light : PALETTES.midnight);
                      const bgColor = p.config.colors?.bg || basePal.bg;
                      const drawerColor = p.config.colors?.drawer || basePal.drawer;
                      const accentColor = p.config.colors?.accent || basePal.accent;
                      const outlineColor = p.config.colors?.outline || basePal.outline;
                      const grad =
                        p.config.wallpapers?.home?.gradient || p.config.wallpapers?.chat?.gradient || undefined;
                      return (
                        <div
                          key={p.id}
                          role="button"
                          tabIndex={0}
                          aria-pressed={active}
                          className={`devx-theme-tile devx-custom-theme-tile${active ? ' active' : ''}`}
                          onClick={() => void useWorkspaceThemeStore.getState().applyPreset(p.id)}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void useWorkspaceThemeStore.getState().applyPreset(p.id);
                            }
                          }}
                        >
                          <div
                            className="devx-theme-swatch"
                            style={{
                              backgroundColor: bgColor,
                              backgroundImage: thumb ? `url("${thumb}")` : grad,
                              backgroundSize: 'cover',
                              backgroundPosition: 'center',
                              borderColor: outlineColor,
                            }}
                          >
                            {!thumb && !grad && (
                              <>
                                <span className="devx-swatch-bar" style={{ background: drawerColor }} />
                                <span className="devx-swatch-dot" style={{ background: accentColor }} />
                              </>
                            )}
                            <div
                              className="devx-custom-theme-actions"
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                title={tr(lang, 'Экспорт темы')}
                                onClick={() => {
                                  void useWorkspaceThemeStore.getState().exportPreset(p.id).then(() => {
                                    const err = useWorkspaceThemeStore.getState().error;
                                    if (err) showError(err);
                                    else showNotice(tr(lang, 'Тема экспортирована.'));
                                  });
                                }}
                              >
                                <IconDownload size={12} />
                              </button>
                              <button
                                type="button"
                                className="danger"
                                title={tr(lang, 'Удалить тему')}
                                onClick={() => {
                                  void useWorkspaceThemeStore.getState().deletePreset(p.id).then(() => {
                                    const err = useWorkspaceThemeStore.getState().error;
                                    if (err) showError(err);
                                    else showNotice(tr(lang, 'Тема удалена.'));
                                  });
                                }}
                              >
                                <IconTrash size={12} />
                              </button>
                            </div>
                          </div>
                          <div className="devx-theme-tile-foot">
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {p.name}
                            </span>
                            {active && <IconCheck size={14} className="devx-theme-check" />}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="devx-android-sec-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span>{tr(lang, 'Виджеты (отдельно от тем)')}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="devx-sec-mini-btn"
                      onClick={() => {
                        useStandaloneWidgetStore.getState().setEditMode(true);
                        onBack();
                      }}
                      title={tr(lang, 'Включить режим правки на экране (Ctrl+Shift+E)')}
                    >
                      <span>{tr(lang, 'Править на экране')}</span>
                    </button>
                    <button
                      type="button"
                      className="devx-sec-mini-btn"
                      onClick={() => importWidgetRef.current?.click()}
                      title={tr(lang, 'Импорт виджета (.devx-widget.json)')}
                    >
                      <IconUpload size={13} />
                      <span>{tr(lang, 'Импорт')}</span>
                    </button>
                    <input
                      ref={importWidgetRef}
                      type="file"
                      accept=".json,application/json"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          void useStandaloneWidgetStore.getState().importWidget(f).then((imp) => {
                            const err = useStandaloneWidgetStore.getState().error;
                            if (err) showError(err);
                            else if (imp) showNotice(`${tr(lang, 'Виджет импортирован')}: ${imp.name}`);
                          });
                        }
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>
                {standaloneWidgets.length === 0 ? (
                  <div className="devx-custom-themes-empty">
                    {tr(lang, 'Попросите ассистента создать отдельный виджет (например, снег на панели ввода) или импортируйте .devx-widget.json. Они сохраняются при смене и удалении тем.')}
                  </div>
                ) : (
                  <div className="devx-android-group" style={{ marginBottom: 12 }}>
                    {standaloneWidgets.map((w) => {
                      const vis = getWidgetVisibility(w);
                      const visTags = [
                        vis.home ? tr(lang, 'Новый') : null,
                        vis.chat ? tr(lang, 'Чат') : null,
                        vis.agent ? tr(lang, 'Агент') : null,
                        vis.settings ? tr(lang, 'Настр.') : null,
                      ]
                        .filter(Boolean)
                        .join(', ');
                      const anchorLabel =
                        w.anchor === 'workspace'
                          ? tr(lang, 'Рабочая область')
                          : w.anchor === 'viewport'
                            ? tr(lang, 'Окно')
                            : w.anchor === 'composer'
                              ? tr(lang, 'Панель ввода')
                              : w.anchor === 'home-composer'
                                ? tr(lang, 'Панель (новый чат)')
                                : tr(lang, 'Шапка');
                      return (
                        <div key={w.id} className="devx-android-row" style={{ gap: 10 }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="devx-android-row-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {w.name}
                            </div>
                            <div className="devx-session-meta">
                              {anchorLabel} · {visTags || tr(lang, 'скрыт везде')} · {w.transform.width && w.transform.width > 0 ? `${w.transform.width}px` : '100%'}×{w.transform.height}px
                            </div>
                          </div>
                          <button
                            type="button"
                            className="devx-sec-mini-btn"
                            title={tr(lang, 'Настроить и двигать на экране')}
                            onClick={() => {
                              const st = useStandaloneWidgetStore.getState();
                              st.setEditMode(true);
                              st.select(w.id);
                              st.setInspectorOpen(true);
                              onBack();
                            }}
                          >
                            <span>{tr(lang, 'Править')}</span>
                          </button>
                          <AndroidSwitch
                            checked={w.enabled}
                            label={w.name}
                            onChange={(next) => void useStandaloneWidgetStore.getState().toggle(w.id, next)}
                          />
                          <button
                            type="button"
                            className="devx-sec-mini-btn"
                            title={tr(lang, 'Экспорт виджета (.devx-widget.json)')}
                            onClick={() => {
                              void useStandaloneWidgetStore.getState().exportWidget(w.id).then((ok) => {
                                const err = useStandaloneWidgetStore.getState().error;
                                if (err) showError(err);
                                else if (ok) showNotice(tr(lang, 'Виджет экспортирован.'));
                              });
                            }}
                          >
                            <IconDownload size={13} />
                          </button>
                          <button
                            type="button"
                            className="devx-sec-mini-btn danger"
                            title={tr(lang, 'Удалить виджет')}
                            onClick={() => {
                              void useStandaloneWidgetStore.getState().remove(w.id).then(() => {
                                const err = useStandaloneWidgetStore.getState().error;
                                if (err) showError(err);
                                else showNotice(tr(lang, 'Виджет удалён.'));
                              });
                            }}
                          >
                            <IconTrash size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="devx-android-sec-label">{tr(lang, 'Эффекты')}</div>
                <div className="devx-android-group devx-effects-group">
                  <div className="devx-android-row devx-android-row-glass devx-effects-row" data-effect="glass" data-mode={glassMode}>
                    <div className="devx-effects-copy">
                      <div className="devx-android-row-title devx-title-with-tip">
                        <span>{tr(lang, 'Эффект стекла')}</span>
                        <HelpTooltip
                          title={tr(lang, 'Эффект стекла')}
                          text={tr(lang, 'Нет — обычные непрозрачные панели (минимум нагрузки).\nБлюр — полупрозрачное размытие фона.\nЖидкое — линзовое преломление по краям и блик (выше нагрузка на GPU).')}
                        />
                      </div>
                      <div key={glassMode} className="devx-session-meta devx-glass-meta">
                        {glassMode === 'liquid'
                          ? tr(lang, 'Линзовое преломление по краям и блик, как на видео')
                          : glassMode === 'blur'
                            ? tr(lang, 'Классическое размытие поверх ленты')
                            : tr(lang, 'Непрозрачные поверхности без эффектов')}
                      </div>
                    </div>
                    <GlassModeSegmented
                      value={glassMode}
                      onChange={applyGlassMode}
                      ariaLabel={tr(lang, 'Эффект стекла')}
                      options={[
                        { id: 'off', label: tr(lang, 'Нет') },
                        { id: 'blur', label: tr(lang, 'Блюр') },
                        { id: 'liquid', label: tr(lang, 'Жидкое') },
                      ]}
                    />
                  </div>
                  <div className="devx-android-divider" />
                  <div
                    className="devx-android-row devx-effects-row"
                    data-effect="glow"
                    data-active={thinkingGlow ? '1' : '0'}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      const next = !thinkingGlow;
                      setThinkingGlow(next);
                      try {
                        localStorage.setItem('devx.glow', next ? '1' : '0');
                      } catch {}
                      window.dispatchEvent(new Event('devx:prefs-changed'));
                      void useWorkspaceThemeStore.getState().patch({ effects: { thinkingGlow: next } });
                    }}
                  >
                    <div className="devx-effects-copy">
                      <div className="devx-android-row-title">{tr(lang, 'Свечение чата')}</div>
                      <div className="devx-session-meta">{tr(lang, 'Атмосферное сияние над чатом и полем ввода')}</div>
                    </div>
                    <AndroidSwitch
                      checked={thinkingGlow}
                      onChange={(next) => {
                        setThinkingGlow(next);
                        try {
                          localStorage.setItem('devx.glow', next ? '1' : '0');
                        } catch {}
                        window.dispatchEvent(new Event('devx:prefs-changed'));
                        void useWorkspaceThemeStore.getState().patch({ effects: { thinkingGlow: next } });
                      }}
                      label={tr(lang, 'Свечение чата')}
                    />
                  </div>
                  <div className="devx-android-divider" />
                  <div
                    className="devx-android-row devx-effects-row"
                    data-effect="cosmos"
                    data-active={idleCosmos ? '1' : '0'}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      const next = !idleCosmos;
                      setIdleCosmos(next);
                      try {
                        localStorage.setItem('devx.idleCosmos', next ? '1' : '0');
                      } catch {}
                      window.dispatchEvent(new Event('devx:prefs-changed'));
                      void useWorkspaceThemeStore.getState().patch({ effects: { idleCosmos: next } });
                    }}
                  >
                    <div className="devx-effects-copy">
                      <div className="devx-android-row-title devx-title-with-tip">
                        <span>{tr(lang, 'Космос при бездействии')}</span>
                        <HelpTooltip
                          title={tr(lang, 'Космос при бездействии')}
                          text={tr(lang, 'Если 5 минут не трогать мышь и клавиатуру, поверх окна плавно включается спокойный звёздный скринсейвер. Пропадает при любом действии.')}
                        />
                      </div>
                      <div className="devx-session-meta">{tr(lang, 'Показывает звёздное небо через 5 минут бездействия')}</div>
                    </div>
                    <AndroidSwitch
                      checked={idleCosmos}
                      onChange={(next) => {
                        setIdleCosmos(next);
                        try {
                          localStorage.setItem('devx.idleCosmos', next ? '1' : '0');
                        } catch {}
                        window.dispatchEvent(new Event('devx:prefs-changed'));
                        void useWorkspaceThemeStore.getState().patch({ effects: { idleCosmos: next } });
                      }}
                      label={tr(lang, 'Космос при бездействии')}
                    />
                  </div>
                </div>

                <div className="devx-android-sec-label">{tr(lang, 'Анимация действий ИИ')}</div>
                <div className="devx-android-group devx-orb-settings-group">
                  <div className="devx-orb-preview-area">
                    <div className="devx-orb-preview-pill">
                      <ThinkingOrb
                        kind={orbPrefs.mode === 'single' ? orbPrefs.singleKind : orbPreviewKind}
                        size={38}
                        gravity={orbPrefs.cursorGravity}
                      />
                      <span className={orbPrefs.mode === 'classic' ? 'devx-orb-preview-label' : 'devx-orb-preview-label devx-orb-shimmer-text'}>
                        {(() => {
                          const k = orbPrefs.mode === 'single' ? orbPrefs.singleKind : orbPreviewKind;
                          const entry = ORB_CATALOG.find((e) => e.id === k) || ORB_CATALOG[0];
                          return lang === 'ru' ? entry.actionRu : entry.actionEn;
                        })()}
                      </span>
                    </div>
                    <div className="devx-orb-chips">
                      {ORB_CATALOG.map((entry) => {
                        const active = (orbPrefs.mode === 'single' ? orbPrefs.singleKind : orbPreviewKind) === entry.id;
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            className={`devx-orb-chip${active ? ' active' : ''}`}
                            onClick={() => {
                              setOrbPreviewKind(entry.id);
                              if (orbPrefs.mode === 'single') setOrbPrefs({ singleKind: entry.id });
                            }}
                          >
                            {lang === 'ru' ? entry.labelRu : entry.labelEn}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="devx-android-divider" />
                  <div className="devx-android-row devx-effects-row">
                    <div className="devx-effects-copy">
                      <div className="devx-android-row-title">{tr(lang, 'Стиль индикатора')}</div>
                      <div className="devx-session-meta">
                        {orbPrefs.mode === 'kinetic'
                          ? tr(lang, 'Kinetic Orbs — своя 3D-сфера под каждое действие')
                          : orbPrefs.mode === 'single'
                            ? tr(lang, 'Одна выбранная сфера для всех действий')
                            : tr(lang, 'Классические иконки и точки')}
                      </div>
                    </div>
                    <GlassModeSegmented<OrbStyleMode>
                      value={orbPrefs.mode}
                      onChange={(next) => setOrbPrefs({ mode: next })}
                      ariaLabel={tr(lang, 'Стиль индикатора')}
                      options={[
                        { id: 'kinetic', label: 'Kinetic Orbs' },
                        { id: 'single', label: tr(lang, 'Одна') },
                        { id: 'classic', label: tr(lang, 'Классика') },
                      ]}
                    />
                  </div>
                  {orbPrefs.mode !== 'classic' && (
                    <>
                      <div className="devx-android-divider" />
                      <div
                        className="devx-android-row devx-effects-row"
                        role="button"
                        tabIndex={0}
                        onClick={() => setOrbPrefs({ cursorGravity: !orbPrefs.cursorGravity })}
                      >
                        <div className="devx-effects-copy">
                          <div className="devx-android-row-title devx-title-with-tip">
                            <span>{tr(lang, 'Притяжение к курсору')}</span>
                            <HelpTooltip
                              title={tr(lang, 'Притяжение к курсору')}
                              text={tr(lang, 'Частицы 3D-сферы (Kinetic Orbs) реагируют на положение мыши и мягко смещаются к курсору при наведении.')}
                            />
                          </div>
                          <div className="devx-session-meta">{tr(lang, 'Частицы сферы плавно тянутся к указателю мыши')}</div>
                        </div>
                        <AndroidSwitch
                          checked={orbPrefs.cursorGravity}
                          onChange={(next) => setOrbPrefs({ cursorGravity: next })}
                          label={tr(lang, 'Притяжение к курсору')}
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {section === 'language' && (
              <div className="devx-settings-stack" style={{ gap: 14 }}>
                <h2 className="devx-settings-page-title">{tr(lang, 'Язык')}</h2>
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
              </div>
            )}

            {section === 'notifications' && (
              <div className="devx-settings-stack" style={{ gap: 14 }}>
                <h2 className="devx-settings-page-title">{tr(lang, 'Уведомления')}</h2>
                <div className="devx-android-group">
                  <div
                    className="devx-android-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      const next = !notifyDone;
                      setNotifyDone(next);
                      setNotifyEnabled(next);
                    }}
                  >
                    <div>
                      <div className="devx-android-row-title">{tr(lang, 'Уведомлять о завершении ответа')}</div>
                      <div className="devx-session-meta">{tr(lang, 'В обычном чате и режиме агента: название чата и начало ответа')}</div>
                    </div>
                    <AndroidSwitch
                      checked={notifyDone}
                      onChange={(next) => {
                        setNotifyDone(next);
                        setNotifyEnabled(next);
                      }}
                      label={tr(lang, 'Уведомлять о завершении ответа')}
                    />
                  </div>
                  {notifyDone && (
                    <div
                      className="devx-android-row"
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        const next = !notifyOnlyUnfocused;
                        setNotifyOnlyUnfocusedState(next);
                        setNotifyOnlyUnfocused(next);
                      }}
                    >
                      <div>
                        <div className="devx-android-row-title">{tr(lang, 'Только когда окно не в фокусе')}</div>
                        <div className="devx-session-meta">{tr(lang, 'Не показывать всплывающее уведомление, когда вы уже смотрите на DevX')}</div>
                      </div>
                      <AndroidSwitch
                        checked={notifyOnlyUnfocused}
                        onChange={(next) => {
                          setNotifyOnlyUnfocusedState(next);
                          setNotifyOnlyUnfocused(next);
                        }}
                        label={tr(lang, 'Только когда окно не в фокусе')}
                      />
                    </div>
                  )}
                </div>

                <div className="devx-android-group">
                  <div
                    className="devx-android-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      const next = !notifySound;
                      setNotifySoundState(next);
                      setNotifySoundEnabled(next);
                      if (next) playNotificationSound('chat', soundTheme);
                    }}
                  >
                    <div>
                      <div className="devx-android-row-title">{tr(lang, 'Звуки уведомлений')}</div>
                      <div className="devx-session-meta">{tr(lang, 'Мягкий звуковой сигнал по завершении ответа в чате и агенте')}</div>
                    </div>
                    <AndroidSwitch
                      checked={notifySound}
                      onChange={(next) => {
                        setNotifySoundState(next);
                        setNotifySoundEnabled(next);
                        if (next) playNotificationSound('chat', soundTheme);
                      }}
                      label={tr(lang, 'Звуки уведомлений')}
                    />
                  </div>

                  {notifySound && (
                    <div className="devx-android-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 10 }}>
                      <div className="devx-android-row-title">{tr(lang, 'Мелодия')}</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {(
                          [
                            { id: 'crystal', label: tr(lang, 'Хрусталь') },
                            { id: 'marimba', label: tr(lang, 'Маримба') },
                            { id: 'aurora', label: tr(lang, 'Аврора') },
                          ] as Array<{ id: SoundTheme; label: string }>
                        ).map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            className={`devx-pill-btn ${soundTheme === preset.id ? 'is-primary' : ''}`}
                            onClick={() => {
                              setSoundThemeState(preset.id);
                              setNotifySoundTheme(preset.id);
                              playNotificationSound('chat', preset.id);
                            }}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="devx-android-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                    <div className="devx-session-meta">{tr(lang, 'Проверить звук и уведомление')}</div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <PillButton
                        onClick={() => {
                          playNotificationSound('chat', soundTheme);
                          notifyCompletion({
                            mode: 'chat',
                            title: 'DevX',
                            text: tr(lang, 'Привет! Это тестовое уведомление о завершении ответа.'),
                            forcePopup: true,
                          });
                        }}
                      >
                        {tr(lang, 'Чат')}
                      </PillButton>
                      <PillButton
                        onClick={() => {
                          playNotificationSound('agent', soundTheme);
                          notifyCompletion({
                            mode: 'agent',
                            title: 'DevX Agent · termux-dev',
                            text: tr(lang, 'Готово! Все изменения применены и проверены.'),
                            forcePopup: true,
                          });
                        }}
                      >
                        {tr(lang, 'Агент')}
                      </PillButton>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {section === 'data' && (
              <DataSecuritySection
                client={client}
                connected={connected}
                onError={showError}
                onNotice={showNotice}
              />
            )}

            {section === 'voice' && (
              <VoiceSettingsSection onNotice={showNotice} onError={showError} />
            )}

            {section === 'remote' && (
              <div className="devx-settings-stack devx-sync-page-enter" style={{ gap: 16 }}>
                <div className="devx-sync-page-header">
                  <h2 className="devx-settings-page-title" style={{ margin: 0 }}>
                    {tr(lang, 'Синхронизация и Remote')}
                  </h2>
                  <div className={`devx-sync-core-pill ${connected ? 'online' : 'offline'}`}>
                    <span>
                      {connected && serveStatus
                        ? `${tr(lang, 'Ядро работает')} · PID ${serveStatus.pid} · :${serveStatus.port}`
                        : s.coreDisconnected}
                    </span>
                  </div>
                </div>

                <div className="devx-android-group">
                  <div className="devx-android-static-row">
                    <div>
                      <div className="devx-android-row-title">{tr(lang, 'Подключённые клиенты')}</div>
                      <div className="devx-session-meta">{tr(lang, 'Локальные и удалённые сессии ядра')}</div>
                    </div>
                    <span className="devx-sync-count-badge">{serveStatus ? serveStatus.clients.length : 0}</span>
                  </div>
                  <div className="devx-android-divider" />
                  <div className="devx-android-static-row">
                    <div>
                      <div className="devx-android-row-title devx-title-with-tip">
                        <span>{s.remoteLabel}</span>
                        <HelpTooltip
                          title={s.remoteLabel}
                          text={tr(lang, 'Позволяет подключаться к этому ПК с приложения DevX на Android: смотреть живую работу агента, одобрять действия и отправлять сообщения.')}
                        />
                      </div>
                      <div className="devx-session-meta">
                        {coreSettings?.remote?.enabled
                          ? tr(lang, 'Сервер удалённого доступа активен на порту {0}', coreSettings.remote.port || '—')
                          : tr(lang, 'Прямой доступ к этому ПК и агентским сессиям с телефона')}
                      </div>
                    </div>
                    <span className="devx-android-row-right">
                      {connected && coreSettings && (
                        coreSettings.remote.enabled ? (
                          <span className="devx-sync-remote-on">
                            <span>{tr(lang, 'Порт {0}', coreSettings.remote.port || '—')}</span>
                          </span>
                        ) : (
                          <PillButton variant="primary" onClick={() => void enableRemoteNow()}>
                            {s.enableRemote}
                          </PillButton>
                        )
                      )}
                    </span>
                  </div>
                </div>

                {connected && coreSettings && (
                  <div className="devx-android-group">
                    <div className="devx-android-static-row">
                      <div>
                        <div className="devx-android-row-title devx-title-with-tip">
                          <span>{tr(lang, 'Сообщения от агента на телефон')}</span>
                          <HelpTooltip
                            title={tr(lang, 'Сообщения на телефон')}
                            text={tr(lang, 'Когда агент ждёт подтверждения или завершил долгую задачу, он может прислать уведомление на ваш спаренный телефон с возможностью ответить прямо оттуда.')}
                          />
                        </div>
                        <div className="devx-session-meta">
                          {tr(lang, 'Агент сможет отправлять уведомления с быстрым ответом (нужно включить и на телефоне)')}
                        </div>
                      </div>
                      <AndroidSwitch
                        checked={Boolean(coreSettings.remote.allowPhoneMessages)}
                        onChange={(next) => {
                          setCoreSettings((prev) =>
                            prev ? { ...prev, remote: { ...prev.remote, allowPhoneMessages: next } } : prev,
                          );
                          void client
                            ?.call('settings.patch', { patch: { remote: { allowPhoneMessages: next } } })
                            .catch((err: any) => showError(err?.message ?? tr(lang, 'Ошибка сохранения')));
                        }}
                      />
                    </div>
                    <div className="devx-android-divider" />
                    <div className="devx-android-static-row">
                      <div>
                        <div className="devx-android-row-title devx-title-with-tip">
                          <span>{tr(lang, 'Звонки от агента на телефон')}</span>
                          <HelpTooltip
                            title={tr(lang, 'Звонки на телефон')}
                            text={tr(lang, 'Разрешает агенту инициировать голосовой вызов на подключённый телефон. Если локальная озвучка (Supertonic 3) не установлена, используется текстовый вариант.')}
                          />
                        </div>
                        <div className="devx-session-meta">
                          {coreSettings.remote.ttsReady
                            ? tr(lang, 'Озвучка на ПК готова (Supertonic 3). Агент сможет звонить на подключённый телефон.')
                            : tr(lang, 'Модель озвучки ПК не установлена (раздел «Голос»). Звонки будут с фоллбэком на текст.')}
                        </div>
                      </div>
                      <AndroidSwitch
                        checked={Boolean(coreSettings.remote.allowPhoneCalls)}
                        onChange={(next) => {
                          setCoreSettings((prev) =>
                            prev ? { ...prev, remote: { ...prev.remote, allowPhoneCalls: next } } : prev,
                          );
                          void client
                            ?.call('settings.patch', { patch: { remote: { allowPhoneCalls: next } } })
                            .catch((err: any) => showError(err?.message ?? tr(lang, 'Ошибка сохранения')));
                        }}
                      />
                    </div>
                  </div>
                )}

                {connected && coreSettings && (
                  <form
                    className="devx-android-group"
                    style={{ padding: 18 }}
                    onSubmit={(e) => void savePcName(e)}
                  >
                    <DevxField
                      label={s.computerNameLabel}
                      value={pcNameDraft}
                      onChange={setPcNameDraft}
                      placeholder={tr(lang, 'Например: My-PC')}
                      rightAction={
                        <PillButton type="submit" variant="primary">
                          {s.save}
                        </PillButton>
                      }
                    />
                  </form>
                )}

                <SyncSection client={client} connected={connected} />
              </div>
            )}

            {section === 'about' && (
              <div className="devx-settings-stack" style={{ gap: 14 }}>
                <h2 className="devx-settings-page-title">{tr(lang, 'О приложении')}</h2>
                <div className="devx-android-group">
                  <div className="devx-android-static-row">
                    <span className="devx-android-row-title">DevX Desktop</span>
                    <span className="devx-android-row-val">{appVersion ? `v${appVersion}` : 'v3.0.0'}</span>
                  </div>
                  <div className="devx-android-divider" />
                  <div className="devx-android-static-row">
                    <span className="devx-android-row-title">{tr(lang, 'Ядро devx')}</span>
                    <span className="devx-android-row-val">{serveStatus ? `v${serveStatus.version}` : tr(lang, 'не подключено')}</span>
                  </div>
                  <div className="devx-android-divider" />
                  <div className="devx-android-static-row">
                    <span className="devx-android-row-title">{tr(lang, 'Лицензия')}</span>
                    <span className="devx-android-row-val">MIT · SIL OFL (Inter, Source Serif 4)</span>
                  </div>
                </div>

                <div className="devx-android-group">
                  <div className="devx-android-static-row">
                    <span className="devx-android-row-title">{tr(lang, 'Обновления')}</span>
                    <span className="devx-android-row-val">
                      {appUpdate.status === 'checking'
                        ? tr(lang, 'Проверка…')
                        : appUpdate.status === 'up_to_date'
                          ? tr(lang, 'Установлена последняя версия')
                          : appUpdate.status === 'available'
                            ? tr(lang, 'Доступна v{0}', appUpdate.version || '')
                            : appUpdate.status === 'downloading'
                              ? appUpdate.progressPercent != null
                                ? tr(lang, 'Загрузка… {0}%', appUpdate.progressPercent)
                                : tr(lang, 'Загрузка…')
                              : appUpdate.status === 'installing'
                                ? tr(lang, 'Установка и перезапуск…')
                                : appUpdate.status === 'error'
                                  ? appUpdate.error || tr(lang, 'Не удалось проверить обновления')
                                  : tr(lang, 'Не проверялось')}
                    </span>
                  </div>

                  {appUpdate.status === 'downloading' && (
                    <div style={{ padding: '0 16px 12px' }}>
                      <div
                        style={{
                          height: 4,
                          width: '100%',
                          borderRadius: 999,
                          background: 'var(--devx-outline)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            height: '100%',
                            width: `${appUpdate.progressPercent ?? 15}%`,
                            borderRadius: 999,
                            background: 'var(--devx-text)',
                            transition: 'width 0.18s ease',
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {appUpdate.status === 'available' && appUpdate.notes && (
                    <div
                      style={{
                        padding: '0 16px 12px',
                        fontSize: 12.5,
                        lineHeight: 1.45,
                        color: 'var(--devx-text-secondary)',
                        maxHeight: 92,
                        overflowY: 'auto',
                        whiteSpace: 'pre-wrap',
                      }}
                    >
                      {appUpdate.notes}
                    </div>
                  )}

                  <div className="devx-android-divider" />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '12px 16px' }}>
                    <PillButton
                      disabled={
                        appUpdate.status === 'checking' ||
                        appUpdate.status === 'downloading' ||
                        appUpdate.status === 'installing'
                      }
                      onClick={() => void checkAppUpdate({ silent: false })}
                    >
                      {tr(lang, 'Проверить обновления')}
                    </PillButton>
                    {appUpdate.status === 'available' && (
                      <PillButton
                        variant="primary"
                        onClick={() => void installAppUpdate()}
                      >
                        {appUpdate.canAutoInstall
                          ? tr(lang, 'Скачать и установить')
                          : tr(lang, 'Скачать обновление')}
                      </PillButton>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      <SettingsToast
        message={toast?.msg ?? null}
        kind={toast?.kind ?? 'info'}
        onClear={() => setToast(null)}
      />
    </div>
  );
}

function GlassModeSegmented<T extends string>({
  value,
  onChange,
  ariaLabel,
  options,
}: {
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  options: ReadonlyArray<{ id: T; label: string }>;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [thumb, setThumb] = useState<{ left: number; width: number; ready: boolean }>({
    left: 3,
    width: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const measure = () => {
      const btn = btnRefs.current[value];
      const track = trackRef.current;
      if (!btn || !track) return;
      setThumb((prev) => ({
        left: btn.offsetLeft,
        width: btn.offsetWidth,
        ready: prev.width > 0,
      }));
    };
    measure();
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(track);
    return () => ro.disconnect();
  }, [value, options.map((o) => o.label).join('|')]);

  return (
    <div
      ref={trackRef}
      className="devx-glass-segmented"
      role="radiogroup"
      aria-label={ariaLabel}
      data-mode={value}
    >
      <span
        aria-hidden="true"
        className={`devx-glass-seg-thumb${thumb.ready ? ' ready' : ''}`}
        data-mode={value}
        style={{
          width: thumb.width > 0 ? `${thumb.width}px` : undefined,
          transform: `translate3d(${thumb.left}px, 0, 0)`,
          opacity: thumb.width > 0 ? 1 : 0,
        }}
      />
      {options.map((opt) => (
        <button
          key={opt.id}
          ref={(el) => {
            btnRefs.current[opt.id] = el;
          }}
          type="button"
          role="radio"
          aria-checked={value === opt.id}
          className={`devx-glass-seg-btn${value === opt.id ? ' active' : ''}`}
          onClick={() => onChange(opt.id)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
