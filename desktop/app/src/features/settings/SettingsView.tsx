import { useCallback, useEffect, useState } from 'react';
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
  IconInfoCircle,
  IconMoodSmile,
  IconPalette,
  IconShieldLock,
  IconUser,
  IconVocabulary,
  IconWorld,
} from '@tabler/icons-react';
import type { DesktopCoreClient, ServeStatus } from '../../api/coreClient';
import { LANGUAGES, LangId, stringsFor } from '../../i18n';
import { PALETTES, ThemeId } from '../../styles/themes';
import type { ProviderInfo } from '../../stores/agentStore';
import { useChatStore } from '../../stores/chatStore';
import { CapabilitiesSection, McpServerItem } from './CapabilitiesSection';
import { DataSecuritySection } from './DataSecuritySection';
import { MemorySection, PersonaSection, presetTitleFor, SkillsSection } from './PersonalSections';
import { AvailableProvider, ProvidersSection } from './ProvidersSection';
import { AndroidSwitch, DevxField, PillButton, SettingsToast } from './SettingsPrimitives';
import { SyncSection } from './SyncSection';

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
  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  const [toast, setToast] = useState<{ msg: string; kind: 'info' | 'error' } | null>(null);

  const showError = useCallback((msg: string | null) => {
    if (msg) setToast({ msg, kind: 'error' });
  }, []);
  const showNotice = useCallback((msg: string | null) => {
    if (msg) setToast({ msg, kind: 'info' });
  }, []);

  // Local profile/appearance flags
  const [nickname, setNickname] = useState<string>(() => {
    try {
      return localStorage.getItem('devx.nickname') || '';
    } catch {
      return '';
    }
  });
  const [blurGlass, setBlurGlass] = useState<boolean>(() => {
    try {
      return localStorage.getItem('devx.blur') !== '0';
    } catch {
      return true;
    }
  });
  const [thinkingGlow, setThinkingGlow] = useState<boolean>(() => {
    try {
      return localStorage.getItem('devx.glow') !== '0';
    } catch {
      return true;
    }
  });
  const [notifyDone, setNotifyDone] = useState<boolean>(() => {
    try {
      return localStorage.getItem('devx.notify') !== '0';
    } catch {
      return true;
    }
  });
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
      setAutostartSupported(Boolean(autoRes.supported));
      setAutostartEnabled(Boolean(autoRes.enabled));
      if (persRes?.persona?.traits) {
        setPersonaBadge(presetTitleFor(persRes.persona.traits));
      }
      if (memSetRes?.settings) {
        setMemoryEnabledBadge(memSetRes.settings.enabled !== false);
      }
      if (skRes?.skills) {
        setSkillsCountBadge(skRes.skills.filter((sk) => sk.enabled).length);
      }
    } catch (err: any) {
      showError(err?.message ?? 'Не удалось загрузить настройки');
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

  const saveLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    try {
      await client.call('settings.patch', {
        patch: {
          maxIterations: Number(maxIterDraft) || 50,
          maxContextTokens: Number(maxCtxDraft) || 0,
        },
      });
      showNotice('Параметры агента сохранены.');
      await loadAll();
    } catch (err: any) {
      showError(err?.message ?? 'Ошибка сохранения');
    }
  };

  const savePcName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !pcNameDraft.trim()) return;
    try {
      await client.call('settings.patch', { patch: { remote: { name: pcNameDraft.trim() } } });
      showNotice('Имя компьютера обновлено.');
      await loadAll();
    } catch (err: any) {
      showError(err?.message ?? 'Ошибка сохранения имени');
    }
  };

  const toggleAutostart = async () => {
    if (!client) return;
    try {
      const res = await client.call<{ enabled: boolean }>('settings.autostart.set', {
        enabled: !autostartEnabled,
      });
      setAutostartEnabled(Boolean(res.enabled));
    } catch (err: any) {
      showError(err?.message ?? 'Не удалось изменить автозапуск');
    }
  };

  const enableRemoteNow = async () => {
    if (!client) return;
    try {
      await client.call('remote.enable');
      showNotice('Devx Remote включён.');
      await loadAll();
    } catch (err: any) {
      showError(err?.message ?? 'Не удалось включить Remote');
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
      items: [
        {
          id: 'profile',
          title: 'Имя',
          icon: <IconUser size={18} stroke={1.65} />,
          value: nickname || undefined,
        },
      ],
    },
    {
      label: 'Личное',
      items: [
        {
          id: 'persona',
          title: 'Характер',
          icon: <IconMoodSmile size={18} stroke={1.65} />,
          value: personaBadge,
        },
        {
          id: 'memory',
          title: 'Память',
          icon: <IconVocabulary size={18} stroke={1.65} />,
          value: memoryEnabledBadge ? undefined : 'Выкл',
        },
        {
          id: 'skills',
          title: 'Навыки',
          icon: <IconBolt size={18} stroke={1.65} />,
          value: skillsCountBadge && skillsCountBadge > 0 ? String(skillsCountBadge) : undefined,
        },
      ],
    },
    {
      label: 'Ассистент',
      items: [
        { id: 'providers', title: s.tabProviders, icon: <IconCloud size={18} stroke={1.65} /> },
        { id: 'mcp', title: 'Возможности и MCP', icon: <IconBrain size={18} stroke={1.65} /> },
        { id: 'limits', title: 'Лимиты агента', icon: <IconAdjustments size={18} stroke={1.65} /> },
      ],
    },
    {
      label: 'Общие',
      items: [
        {
          id: 'appearance',
          title: s.tabAppearance,
          icon: <IconPalette size={18} stroke={1.65} />,
          value: theme === 'system' ? 'Системная' : PALETTES[theme].label,
        },
        {
          id: 'language',
          title: 'Язык',
          icon: <IconWorld size={18} stroke={1.65} />,
          value: LANGUAGES.find((l) => l.id === lang)?.name,
        },
        { id: 'notifications', title: 'Уведомления', icon: <IconBell size={18} stroke={1.65} /> },
      ],
    },
    {
      label: 'Данные и устройства',
      items: [
        { id: 'data', title: 'Данные и защита', icon: <IconShieldLock size={18} stroke={1.65} /> },
        { id: 'remote', title: 'Синхронизация и Remote', icon: <IconDevices size={18} stroke={1.65} /> },
        { id: 'about', title: 'О приложении', icon: <IconInfoCircle size={18} stroke={1.65} /> },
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
                <h2 className="devx-settings-page-title">Имя</h2>
                <div className="devx-android-group" style={{ padding: 18 }}>
                  <DevxField
                    label="Как ассистент может обращаться к вам"
                    placeholder="Ваше имя…"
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
                        showNotice('Имя сохранено.');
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
                          showNotice('Имя сохранено.');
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
                }}
                mcpServers={mcpServers}
                onMcpReload={loadAll}
                onError={showError}
                onNotice={showNotice}
              />
            )}

            {section === 'limits' && (
              <div className="devx-settings-stack" style={{ gap: 14 }}>
                <h2 className="devx-settings-page-title">Лимиты агента</h2>
                {!connected || !coreSettings ? (
                  <div className="devx-empty-note">Ядро не подключено.</div>
                ) : (
                  <>
                    <form
                      className="devx-android-group"
                      style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}
                      onSubmit={(e) => void saveLimits(e)}
                    >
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
                            {autostartSupported ? (autostartEnabled ? 'Включён' : 'Выключен') : 'Не поддерживается'}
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
                <div className="devx-android-sec-label">{s.quickThemes}</div>
                <div className="devx-theme-grid">{QUICK_THEMES.map(renderThemeTile)}</div>

                <div className="devx-android-sec-label">{s.otherThemes}</div>
                <div className="devx-theme-grid">{OTHER_THEMES.map(renderThemeTile)}</div>

                <div className="devx-android-sec-label">Эффекты</div>
                <div className="devx-android-group">
                  <div
                    className="devx-android-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      const next = !blurGlass;
                      setBlurGlass(next);
                      try {
                        localStorage.setItem('devx.blur', next ? '1' : '0');
                      } catch {}
                      window.dispatchEvent(new Event('devx:prefs-changed'));
                    }}
                  >
                    <div>
                      <div className="devx-android-row-title">Размытое стекло</div>
                      <div className="devx-session-meta">Полупрозрачные поверхности карточек и меню</div>
                    </div>
                    <AndroidSwitch
                      checked={blurGlass}
                      onChange={(next) => {
                        setBlurGlass(next);
                        try {
                          localStorage.setItem('devx.blur', next ? '1' : '0');
                        } catch {}
                        window.dispatchEvent(new Event('devx:prefs-changed'));
                      }}
                      label="Размытое стекло"
                    />
                  </div>
                  <div className="devx-android-divider" />
                  <div
                    className="devx-android-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      const next = !thinkingGlow;
                      setThinkingGlow(next);
                      try {
                        localStorage.setItem('devx.glow', next ? '1' : '0');
                      } catch {}
                      window.dispatchEvent(new Event('devx:prefs-changed'));
                    }}
                  >
                    <div>
                      <div className="devx-android-row-title">Свечение чата</div>
                      <div className="devx-session-meta">Атмосферное сияние над чатом и полем ввода</div>
                    </div>
                    <AndroidSwitch
                      checked={thinkingGlow}
                      onChange={(next) => {
                        setThinkingGlow(next);
                        try {
                          localStorage.setItem('devx.glow', next ? '1' : '0');
                        } catch {}
                        window.dispatchEvent(new Event('devx:prefs-changed'));
                      }}
                      label="Свечение чата"
                    />
                  </div>
                </div>
              </div>
            )}

            {section === 'language' && (
              <div className="devx-settings-stack" style={{ gap: 14 }}>
                <h2 className="devx-settings-page-title">Язык</h2>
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
                <h2 className="devx-settings-page-title">Уведомления</h2>
                <div className="devx-android-group">
                  <div
                    className="devx-android-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      const next = !notifyDone;
                      setNotifyDone(next);
                      try {
                        localStorage.setItem('devx.notify', next ? '1' : '0');
                      } catch {}
                    }}
                  >
                    <div>
                      <div className="devx-android-row-title">Уведомлять о завершении ответа</div>
                      <div className="devx-session-meta">Когда окно свёрнуто в трей или не в фокусе</div>
                    </div>
                    <AndroidSwitch
                      checked={notifyDone}
                      onChange={(next) => {
                        setNotifyDone(next);
                        try {
                          localStorage.setItem('devx.notify', next ? '1' : '0');
                        } catch {}
                      }}
                      label="Уведомлять о завершении ответа"
                    />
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

            {section === 'remote' && (
              <div className="devx-settings-stack devx-sync-page-enter" style={{ gap: 16 }}>
                <div className="devx-sync-page-header">
                  <h2 className="devx-settings-page-title" style={{ margin: 0 }}>
                    Синхронизация и Remote
                  </h2>
                  <div className={`devx-sync-core-pill ${connected ? 'online' : 'offline'}`}>
                    <span className="devx-sync-live-dot" />
                    <span>
                      {connected && serveStatus
                        ? `Ядро работает · PID ${serveStatus.pid} · :${serveStatus.port}`
                        : 'Ядро не подключено'}
                    </span>
                  </div>
                </div>

                <div className="devx-android-group">
                  <div className="devx-android-static-row">
                    <div>
                      <div className="devx-android-row-title">Подключённые клиенты</div>
                      <div className="devx-session-meta">Локальные и удалённые сессии ядра</div>
                    </div>
                    <span className="devx-sync-count-badge">{serveStatus ? serveStatus.clients.length : 0}</span>
                  </div>
                  <div className="devx-android-divider" />
                  <div className="devx-android-static-row">
                    <div>
                      <div className="devx-android-row-title">Devx Remote (доступ с телефона)</div>
                      <div className="devx-session-meta">
                        {coreSettings?.remote?.enabled
                          ? `Сервер удалённого доступа активен на порту ${coreSettings.remote.port || '—'}`
                          : 'Прямой доступ к этому ПК и агентским сессиям с телефона'}
                      </div>
                    </div>
                    <span className="devx-android-row-right">
                      {connected && coreSettings && (
                        coreSettings.remote.enabled ? (
                          <span className="devx-sync-remote-on">
                            <span className="devx-sync-live-dot" />
                            <span>Порт {coreSettings.remote.port || '—'}</span>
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
                  <form
                    className="devx-android-group"
                    style={{ padding: 18 }}
                    onSubmit={(e) => void savePcName(e)}
                  >
                    <DevxField
                      label={s.computerNameLabel}
                      value={pcNameDraft}
                      onChange={setPcNameDraft}
                      placeholder="Например: My-PC"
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
                <h2 className="devx-settings-page-title">О приложении</h2>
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
