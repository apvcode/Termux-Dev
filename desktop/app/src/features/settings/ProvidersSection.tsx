import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconPlus,
  IconRefresh,
  IconSearch,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, trStatic, useAppLang } from '../../i18n';
import { type ProviderInfo, useAgentStore } from '../../stores/agentStore';
import {
  formatQuotaReset,
  formatQuotaWindowLabel,
  quotaBarColor,
  type SubscriptionUsageData,
} from '../../utils/subscriptionUsage';
import {
  AndroidModal,
  ChoiceModal,
  DevxField,
  PillButton,
  SubScreenHeader,
} from './SettingsPrimitives';

export interface AvailableProvider {
  id: string;
  name: string;
  baseUrl: string;
}

interface ModelItem {
  id: string;
  name?: string;
  context: number | null;
  viaAnthropic?: boolean;
}

interface ModelOverride {
  id?: string;
  name?: string;
  context?: number | null;
  maxTokens?: number | null;
  temperature?: number | null;
  format?: 'openai' | 'anthropic' | null;
}

interface ProviderOverridesEntry {
  customModels: ModelOverride[];
  overrides: Record<string, ModelOverride>;
}

const QUICK_PRESETS: Array<{ label: string; name: string; baseUrl: string }> = [
  { label: 'OpenAI', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { label: 'Anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com' },
  { label: 'OpenRouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { label: 'DeepSeek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  { label: 'Groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  { label: 'Ollama', name: 'Ollama', baseUrl: 'http://localhost:11434/v1' },
];

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function formatTokens(n?: number | null): string {
  if (!n || n <= 0) return trStatic('авто');
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

function inferContextByName(modelId: string): number {
  const s = modelId.toLowerCase();
  if (s.includes('gemini')) return 1_000_000;
  if (s.includes('claude')) return 200_000;
  if (s.includes('gpt-4o') || s.includes('gpt-4.1') || s.includes('gpt-5') || s.includes('o1') || s.includes('o3') || s.includes('o4')) return 128_000;
  if (s.includes('deepseek')) return 128_000;
  if (s.includes('qwen')) return 128_000;
  return 128_000;
}

export function ProvidersSection({
  client,
  connected,
  configured,
  available,
  onReload,
  onError,
  onNotice,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
  configured: ProviderInfo[];
  available: AvailableProvider[];
  onReload: () => Promise<void>;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}) {
  // 'list' | { mode: 'new', preset?: AvailableProvider } | { mode: 'edit', provider: ProviderInfo }
  const lang = useAppLang();
  const [sub, setSub] = useState<
    { kind: 'list' } | { kind: 'new'; preset?: AvailableProvider } | { kind: 'edit'; providerId: string }
  >({ kind: 'list' });

  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogDate, setCatalogDate] = useState<string | null>(null);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [catalogStatus, setCatalogStatus] = useState<string | null>(null);
  const [subscriptions, setSubscriptions] = useState<Array<{
    id: string;
    name: string;
    protocol: string;
    command: string;
    binaryPath: string | null;
    installed: boolean;
    loginHint: string;
    installHint: string;
  }>>([]);
  const [refreshingSubs, setRefreshingSubs] = useState(false);
  const [subUsage, setSubUsage] = useState<Record<string, SubscriptionUsageData>>({});

  const loadSubscriptions = useCallback(async (force = false) => {
    if (!client || !connected) return;
    if (force) setRefreshingSubs(true);
    try {
      const [listRes, usageRes] = await Promise.all([
        client.call<{ subscriptions?: typeof subscriptions }>('subscriptions.list', force ? { force: true } : {}),
        client.call<{ usage?: Record<string, SubscriptionUsageData> }>('subscriptions.usage', { force: true }).catch(() => null),
      ]);
      if (Array.isArray(listRes?.subscriptions)) {
        setSubscriptions(listRes.subscriptions);
      }
      if (usageRes?.usage) {
        setSubUsage(usageRes.usage);
      }
    } catch {
      // Older server without subscriptions.list
    } finally {
      if (force) setRefreshingSubs(false);
    }
  }, [client, connected]);

  useEffect(() => {
    void loadSubscriptions(false);
  }, [loadSubscriptions]);

  useEffect(() => {
    if (!client || !connected) return;
    client
      .call<{ generated?: string }>('catalog.info')
      .then((res) => {
        if (res?.generated) setCatalogDate(res.generated);
      })
      .catch(() => {});
  }, [client, connected]);

  const handleRefreshCatalog = useCallback(async () => {
    if (!client || !connected || refreshingCatalog) return;
    setRefreshingCatalog(true);
    setCatalogStatus(null);
    try {
      const res = await client.call<{ models: number; priced: number; generated: string }>('catalog.refresh');
      if (res?.generated) setCatalogDate(res.generated);
      setCatalogStatus(
        tr(lang, 'Обновлено: {0} моделей, {1} цен ({2})', res.models, res.priced, res.generated),
      );
    } catch (err: any) {
      setCatalogStatus(err?.message ?? tr(lang, 'Не удалось обновить каталог'));
    } finally {
      setRefreshingCatalog(false);
    }
  }, [client, connected, refreshingCatalog, lang]);

  // Form fields for new/edit provider
  const [nameDraft, setNameDraft] = useState('');
  const [urlDraft, setUrlDraft] = useState('https://api.openai.com/v1');
  const [keyDraft, setKeyDraft] = useState('');
  const [savingProv, setSavingProv] = useState(false);

  // Models & overrides
  const [modelsByProv, setModelsByProv] = useState<Record<string, ModelItem[]>>({});
  const [refreshingProv, setRefreshingProv] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [allOverrides, setAllOverrides] = useState<Record<string, ProviderOverridesEntry>>({});

  // CustomModelDialog state
  const [modelDialogOpen, setModelDialogOpen] = useState(false);
  const [editingListedModelId, setEditingListedModelId] = useState<string | null>(null);
  const [editingCustomIndex, setEditingCustomIndex] = useState<number | null>(null);
  const [mName, setMName] = useState('');
  const [mId, setMId] = useState('');
  const [mContext, setMContext] = useState('');
  const [mMaxTokens, setMMaxTokens] = useState('');
  const [mTemp, setMTemp] = useState('');
  const [mFormat, setMFormat] = useState<'auto' | 'openai' | 'anthropic'>('auto');
  const [formatPickerOpen, setFormatPickerOpen] = useState(false);

  const loadOverrides = useCallback(async () => {
    if (!client || !connected) return;
    try {
      const res = await client.call<{ overrides: Record<string, ProviderOverridesEntry> }>(
        'providers.overrides.get',
      );
      setAllOverrides(res.overrides ?? {});
    } catch {}
  }, [client, connected]);

  const fetchModels = useCallback(
    async (providerId: string) => {
      if (!client || !connected) return;
      setRefreshingProv(providerId);
      setModelError(null);
      try {
        const res = await client.call<{ models: ModelItem[] }>('models.list', { provider: providerId });
        const list = res.models ?? [];
        setModelsByProv((prev) => ({ ...prev, [providerId]: list }));
        useAgentStore.getState().setProviderModels(
          providerId,
          list.map((m) => ({
            id: m.id,
            name: m.name || m.id,
            context: m.context ?? null,
            viaAnthropic: m.viaAnthropic,
          })),
        );
      } catch (err: any) {
        setModelError(err?.message ?? tr(lang, 'Не удалось загрузить модели'));
      } finally {
        setRefreshingProv((cur) => (cur === providerId ? null : cur));
      }
    },
    [client, connected],
  );

  useEffect(() => {
    void loadOverrides();
  }, [loadOverrides]);

  const openNewProvider = (preset?: AvailableProvider) => {
    setNameDraft(preset?.name ?? '');
    setUrlDraft(preset?.baseUrl ?? 'https://api.openai.com/v1');
    setKeyDraft('');
    setSub({ kind: 'new', preset });
  };

  const openEditProvider = (p: ProviderInfo) => {
    setNameDraft(p.name);
    setUrlDraft(p.baseUrl || '');
    setKeyDraft('');
    setModelError(null);
    setSub({ kind: 'edit', providerId: p.id });
    if (!modelsByProv[p.id]) void fetchModels(p.id);
  };

  const saveProvider = async () => {
    if (!client || !connected || savingProv) return;
    const baseUrl = urlDraft.trim();
    if (!baseUrl) return;
    setSavingProv(true);
    try {
      if (sub.kind === 'new') {
        if (sub.preset && keyDraft.trim()) {
          await client.call('provider.key', { id: sub.preset.id, apiKey: keyDraft.trim() });
        } else {
          const finalName = nameDraft.trim() || hostOf(baseUrl);
          await client.call('provider.add', {
            name: finalName,
            baseUrl,
            apiKey: keyDraft.trim() || undefined,
          });
        }
      } else if (sub.kind === 'edit') {
        if (keyDraft.trim()) {
          await client.call('provider.key', { id: sub.providerId, apiKey: keyDraft.trim() });
        }
      }
      await onReload();
      if (sub.kind === 'edit') {
        void fetchModels(sub.providerId);
      }
      onNotice(tr(lang, 'Провайдер сохранён.'));
      setSub({ kind: 'list' });
    } catch (err: any) {
      onError(err?.message ?? tr(lang, 'Не удалось сохранить провайдера'));
    } finally {
      setSavingProv(false);
    }
  };

  const setActiveProvider = async (id: string) => {
    if (!client || !connected) return;
    try {
      await client.call('settings.patch', { patch: { provider: id } });
      await onReload();
      onNotice(tr(lang, 'Провайдер выбран.'));
    } catch (err: any) {
      onError(err?.message ?? tr(lang, 'Не удалось выбрать провайдера'));
    }
  };

  const removeProvider = async (id: string) => {
    if (!client || !connected) return;
    try {
      await client.call('provider.remove', { id });
      await onReload();
      onNotice(tr(lang, 'Провайдер удалён.'));
      setSub({ kind: 'list' });
    } catch (err: any) {
      onError(err?.message ?? tr(lang, 'Не удалось удалить провайдера'));
    }
  };

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return available.filter(
      (p) => !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q) || p.baseUrl.toLowerCase().includes(q),
    );
  }, [available, catalogQuery]);

  // ── Sub-screen: Add / Edit Provider
  if (sub.kind !== 'list') {
    const existing = sub.kind === 'edit' ? configured.find((p) => p.id === sub.providerId) ?? null : null;
    const isNew = sub.kind === 'new';
    const listedModels = existing ? modelsByProv[existing.id] ?? [] : [];
    const provEntry: ProviderOverridesEntry = (existing && allOverrides[existing.id]) || {
      customModels: [],
      overrides: {},
    };

    const openCustomModelDialog = (opts: {
      isListed: boolean;
      listedModel?: ModelItem;
      customIdx?: number;
      customModel?: ModelOverride;
    }) => {
      if (opts.isListed && opts.listedModel) {
        const ov = provEntry.overrides[opts.listedModel.id] ?? {};
        setEditingListedModelId(opts.listedModel.id);
        setEditingCustomIndex(null);
        setMName(ov.name ?? '');
        setMId(opts.listedModel.id);
        setMContext(ov.context ? String(ov.context) : '');
        setMMaxTokens(ov.maxTokens ? String(ov.maxTokens) : '');
        setMTemp(ov.temperature !== null && ov.temperature !== undefined ? String(ov.temperature) : '');
        setMFormat(ov.format ?? 'auto');
      } else if (opts.customModel !== undefined && opts.customIdx !== undefined) {
        setEditingListedModelId(null);
        setEditingCustomIndex(opts.customIdx);
        setMName(opts.customModel.name ?? '');
        setMId(opts.customModel.id ?? '');
        setMContext(opts.customModel.context ? String(opts.customModel.context) : '');
        setMMaxTokens(opts.customModel.maxTokens ? String(opts.customModel.maxTokens) : '');
        setMTemp(
          opts.customModel.temperature !== null && opts.customModel.temperature !== undefined
            ? String(opts.customModel.temperature)
            : '',
        );
        setMFormat(opts.customModel.format ?? 'auto');
      } else {
        setEditingListedModelId(null);
        setEditingCustomIndex(null);
        setMName('');
        setMId('');
        setMContext('');
        setMMaxTokens('');
        setMTemp('');
        setMFormat('auto');
      }
      setModelDialogOpen(true);
    };

    const parsedCtx = mContext.trim() ? Number(mContext.trim()) : null;
    const parsedMax = mMaxTokens.trim() ? Number(mMaxTokens.trim()) : null;
    const parsedTemp = mTemp.trim() ? Number(mTemp.trim().replace(',', '.')) : null;
    const modelValid =
      Boolean(mId.trim()) &&
      (parsedCtx === null || (Number.isInteger(parsedCtx) && parsedCtx > 0)) &&
      (parsedMax === null || (Number.isInteger(parsedMax) && parsedMax > 0)) &&
      (parsedTemp === null || (!Number.isNaN(parsedTemp) && parsedTemp >= 0 && parsedTemp <= 2));

    const saveModelConfig = async () => {
      if (!client || !connected || !existing || !modelValid) return;
      const cfg: ModelOverride = {
        id: mId.trim(),
        name: mName.trim() || undefined,
        context: parsedCtx,
        maxTokens: parsedMax,
        temperature: parsedTemp,
        format: mFormat === 'auto' ? null : mFormat,
      };
      const nextEntry: ProviderOverridesEntry = {
        customModels: [...provEntry.customModels],
        overrides: { ...provEntry.overrides },
      };
      if (editingListedModelId) {
        nextEntry.overrides[editingListedModelId] = cfg;
      } else if (editingCustomIndex !== null) {
        nextEntry.customModels[editingCustomIndex] = cfg;
      } else {
        nextEntry.customModels.push(cfg);
      }
      try {
        const res = await client.call<{ overrides: Record<string, ProviderOverridesEntry> }>(
          'providers.overrides.set',
          { providerId: existing.id, ...nextEntry },
        );
        setAllOverrides(res.overrides);
        setModelDialogOpen(false);
        onNotice(tr(lang, 'Настройки модели сохранены.'));
      } catch (err: any) {
        onError(err?.message ?? tr(lang, 'Не удалось сохранить модель'));
      }
    };

    const deleteModelConfig = async () => {
      if (!client || !connected || !existing) return;
      const nextEntry: ProviderOverridesEntry = {
        customModels: [...provEntry.customModels],
        overrides: { ...provEntry.overrides },
      };
      if (editingListedModelId) {
        delete nextEntry.overrides[editingListedModelId];
      } else if (editingCustomIndex !== null) {
        nextEntry.customModels.splice(editingCustomIndex, 1);
      }
      try {
        const res = await client.call<{ overrides: Record<string, ProviderOverridesEntry> }>(
          'providers.overrides.set',
          { providerId: existing.id, ...nextEntry },
        );
        setAllOverrides(res.overrides);
        setModelDialogOpen(false);
        onNotice(editingListedModelId ? tr(lang, 'Настройки сброшены.') : tr(lang, 'Модель удалена.'));
      } catch (err: any) {
        onError(err?.message ?? tr(lang, 'Не удалось обновить модель'));
      }
    };

    const hasOverrideDelete = Boolean(editingListedModelId || editingCustomIndex !== null);

    return (
      <div className="devx-subscreen-enter">
        <SubScreenHeader
          title={isNew ? tr(lang, 'Новый провайдер') : existing?.name || tr(lang, 'Провайдер')}
          onBack={() => setSub({ kind: 'list' })}
          right={
            existing && !existing.current ? (
              <PillButton variant="outline" onClick={() => void setActiveProvider(existing.id)}>
                {tr(lang, 'Выбрать текущим')} </PillButton>
            ) : existing?.current ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--devx-text-secondary)' }}>
                <IconCheck size={14} stroke={2} />
                {tr(lang, 'Текущий')}
              </span>
            ) : undefined
          }
        />

        {isNew && !sub.preset && (
          <>
            <div className="devx-android-sec-label">{tr(lang, 'Быстрое заполнение')}</div>
            <div className="devx-tip-chips">
              {QUICK_PRESETS.map((qp) => (
                <button
                  key={qp.label}
                  type="button"
                  className="devx-tip-chip"
                  style={{ padding: '0 16px' }}
                  onClick={() => {
                    setNameDraft(qp.name);
                    setUrlDraft(qp.baseUrl);
                  }}
                >
                  {qp.label}
                </button>
              ))}
            </div>
          </>
        )}

        <DevxField
          label={tr(lang, 'Название')}
          placeholder={tr(lang, 'Например: OpenRouter')}
          value={nameDraft}
          readOnly={!isNew && Boolean(existing && !existing.custom)}
          onChange={setNameDraft}
        />

        <DevxField
          label={tr(lang, 'Адрес')}
          placeholder="https://api.openai.com/v1"
          value={urlDraft}
          readOnly={!isNew}
          onChange={setUrlDraft}
        />
        <div className="devx-hint-caption" style={{ paddingLeft: 6 }}>
          {tr(lang, 'Формат определяется сам: OpenAI или Anthropic по адресу, а шлюз, который обслуживает оба, опрашивается в обоих форматах при загрузке моделей.')} </div>

        <DevxField
          label={tr(lang, 'Ключ API')}
          type="password"
          placeholder={existing?.hasKey ? tr(lang, 'Сохранён. Введите новый, чтобы заменить.') : 'sk-…'}
          value={keyDraft}
          onChange={setKeyDraft}
        />
        <div className="devx-hint-caption" style={{ paddingLeft: 6 }}>
          {tr(lang, 'Ключ хранится только на этом устройстве, локально, и уходит только этому провайдеру.')} </div>

        <PillButton
          variant="primary"
          fullWidth
          disabled={!urlDraft.trim() || savingProv}
          onClick={() => void saveProvider()}
        >
          {savingProv ? tr(lang, 'Сохраняю…') : tr(lang, 'Сохранить')}
        </PillButton>

        {existing && (
          <>
            <div className="devx-android-sec-label">{tr(lang, 'Модели')}</div>
            <div className="devx-android-group">
              <button
                type="button"
                className="devx-android-row"
                onClick={() => void fetchModels(existing.id)}
              >
                <span className="devx-android-row-left">
                  {refreshingProv !== existing.id && (
                    <span className="devx-android-row-icon">
                      <IconRefresh size={19} stroke={1.85} />
                    </span>
                  )}
                  <div>
                    <div className="devx-android-row-title">
                      {refreshingProv === existing.id ? tr(lang, 'Обновляю…') : tr(lang, 'Обновить список моделей')}
                    </div>
                    {modelError && (
                      <div className="devx-session-meta" style={{ color: 'var(--devx-danger)' }}>
                        {modelError}
                      </div>
                    )}
                  </div>
                </span>
                {refreshingProv === existing.id && (
                  <IconRefresh size={18} stroke={1.9} className="devx-spin" />
                )}
              </button>
              <div className="devx-android-divider" />
              <div className="devx-android-static-row">
                <span className="devx-android-row-title">{tr(lang, 'Модели')}</span>
                <span className="devx-android-row-val">
                  {listedModels.length + provEntry.customModels.length}
                </span>
              </div>
              <div className="devx-android-divider" />
              <button
                type="button"
                className="devx-android-row"
                onClick={() => openCustomModelDialog({ isListed: false })}
              >
                <span className="devx-android-row-left">
                  <span className="devx-android-row-icon">
                    <IconPlus size={19} stroke={1.9} />
                  </span>
                  <span className="devx-android-row-title">{tr(lang, 'Добавить модель')}</span>
                </span>
              </button>
            </div>

            {provEntry.customModels.length > 0 && (
              <>
                <div className="devx-android-sec-label">{tr(lang, 'Добавленные вручную')}</div>
                <div className="devx-android-group">
                  {provEntry.customModels.map((cm, idx) => {
                    const parts: string[] = [cm.id || ''];
                    if (cm.context) parts.push(tr(lang, 'контекст {0}', formatTokens(cm.context)));
                    if (cm.maxTokens) parts.push(`max ${formatTokens(cm.maxTokens)}`);
                    if (cm.temperature !== null && cm.temperature !== undefined) parts.push(`t=${cm.temperature}`);
                    if (cm.format) parts.push(tr(lang, 'формат {0}', cm.format === 'anthropic' ? 'Anthropic' : 'OpenAI'));
                    return (
                      <div key={`${cm.id}-${idx}`}>
                        {idx > 0 && <div className="devx-android-divider" />}
                        <button
                          type="button"
                          className="devx-android-row"
                          onClick={() =>
                            openCustomModelDialog({ isListed: false, customIdx: idx, customModel: cm })
                          }
                        >
                          <div style={{ minWidth: 0 }}>
                            <div className="devx-android-row-title">{cm.name || cm.id}</div>
                            <div className="devx-session-meta">{parts.join(' · ')}</div>
                          </div>
                          <IconChevronRight size={18} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {listedModels.length === 0 && provEntry.customModels.length === 0 ? (
              <div className="devx-empty-note" style={{ padding: '24px 12px' }}>
                {tr(lang, 'Модели ещё не загружены')} </div>
            ) : listedModels.length > 0 ? (
              <div className="devx-android-group">
                {listedModels.map((m, idx) => {
                  const ov = provEntry.overrides[m.id];
                  const ctxVal = ov?.context || m.context || inferContextByName(m.id);
                  const approx = !ov?.context && !m.context ? '~' : '';
                  const parts: string[] = [];
                  if (ov?.name) parts.push(m.id);
                  parts.push(tr(lang, 'контекст {0}{1}', approx, formatTokens(ctxVal)));
                  if (ov?.maxTokens) parts.push(`max ${formatTokens(ov.maxTokens)}`);
                  if (ov?.temperature !== null && ov?.temperature !== undefined) parts.push(`t=${ov.temperature}`);
                  if (ov?.format) parts.push(tr(lang, 'формат {0}', ov.format === 'anthropic' ? 'Anthropic' : 'OpenAI'));
                  else if (m.viaAnthropic) parts.push(tr(lang, 'формат Anthropic'));

                  return (
                    <div key={m.id}>
                      {idx > 0 && <div className="devx-android-divider" />}
                      <button
                        type="button"
                        className="devx-android-row"
                        onClick={() => openCustomModelDialog({ isListed: true, listedModel: m })}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="devx-android-row-title">{ov?.name || m.name || m.id}</div>
                          <div className="devx-session-meta">{parts.join(' · ')}</div>
                        </div>
                        <IconChevronRight size={18} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {existing.custom && (
              <div className="devx-android-group">
                <button
                  type="button"
                  className="devx-android-row"
                  onClick={() => void removeProvider(existing.id)}
                >
                  <span className="devx-android-row-title" style={{ color: 'var(--devx-danger)' }}>
                    {tr(lang, 'Удалить провайдера')} </span>
                </button>
              </div>
            )}
          </>
        )}

        <AndroidModal
          open={modelDialogOpen}
          title={hasOverrideDelete ? tr(lang, 'Модель, добавленная вручную') : tr(lang, 'Добавить модель')}
          onClose={() => setModelDialogOpen(false)}
          width={450}
        >
          <DevxField
            label={tr(lang, 'Название')}
            placeholder={tr(lang, 'Например: DeepSeek Flash')}
            value={mName}
            onChange={setMName}
          />
          <DevxField
            label={tr(lang, 'ID модели')}
            placeholder={tr(lang, 'Например: deepseek-flash')}
            value={mId}
            readOnly={Boolean(editingListedModelId)}
            onChange={setMId}
          />
          <div className="devx-hint-caption" style={{ padding: 0 }}>
            {tr(lang, 'ID — это то, что запрашивается у провайдера. Он есть в документации провайдера или в списке его моделей.')} </div>
          <DevxField
            label={tr(lang, 'Контекстное окно (токены)')}
            placeholder={tr(lang, 'Оставьте пустым, чтобы определить по имени модели')}
            value={mContext}
            onChange={(v) => setMContext(v.replace(/\D+/g, ''))}
          />
          <DevxField
            label={tr(lang, 'Максимум токенов ответа')}
            placeholder={tr(lang, 'Оставьте пустым для значения по умолчанию')}
            value={mMaxTokens}
            onChange={(v) => setMMaxTokens(v.replace(/\D+/g, ''))}
          />
          <DevxField
            label={tr(lang, 'Температура (0–2)')}
            placeholder={tr(lang, 'Оставьте пустым для значения по умолчанию')}
            value={mTemp}
            onChange={setMTemp}
          />
          <div className="devx-android-group">
            <button
              type="button"
              className="devx-android-row"
              onClick={() => setFormatPickerOpen(true)}
            >
              <span className="devx-android-row-title">{tr(lang, 'Формат')}</span>
              <span className="devx-android-row-right">
                <span className="devx-android-row-val">
                  {mFormat === 'auto'
                    ? tr(lang, 'Определяется автоматически')
                    : mFormat === 'anthropic'
                      ? tr(lang, 'формат Anthropic')
                      : tr(lang, 'формат OpenAI')}
                </span>
                <IconChevronRight size={18} stroke={1.8} />
              </span>
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
            <PillButton variant="primary" fullWidth disabled={!modelValid} onClick={() => void saveModelConfig()}>
              {tr(lang, 'Сохранить')} </PillButton>
            {hasOverrideDelete && (
              <PillButton variant="outline" fullWidth onClick={() => void deleteModelConfig()}>
                {editingListedModelId ? tr(lang, 'Сбросить настройки') : tr(lang, 'Удалить эту модель')}
              </PillButton>
            )}
          </div>
        </AndroidModal>

        <ChoiceModal<'auto' | 'openai' | 'anthropic'>
          open={formatPickerOpen}
          title={tr(lang, 'Формат')}
          selected={mFormat}
          options={[
            { id: 'auto', label: tr(lang, 'Определяется автоматически') },
            { id: 'openai', label: tr(lang, 'формат OpenAI') },
            { id: 'anthropic', label: tr(lang, 'формат Anthropic') },
          ]}
          onSelect={setMFormat}
          onClose={() => setFormatPickerOpen(false)}
        />
      </div>
    );
  }

  // ── Root Providers Screen (1:1 ProviderScreens.kt)
  const apiConfigured = configured.filter((p) => !p.subscription);
  return (
    <div className="devx-settings-stack" style={{ gap: 14 }}>
      <h2 className="devx-settings-page-title">{tr(lang, 'Провайдеры')}</h2>

      {subscriptions.length > 0 && (
        <div className="devx-settings-stack" style={{ gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
            <span className="devx-session-meta" style={{ fontWeight: 600, letterSpacing: '0.02em' }}>
              {tr(lang, 'Подписки через CLI (ACP)')}
            </span>
            <button
              type="button"
              className="devx-icon-btn"
              title={tr(lang, 'Пересканировать CLI')}
              disabled={refreshingSubs}
              onClick={() => {
                void loadSubscriptions(true);
                void onReload();
              }}
              style={{ width: 26, height: 26 }}
            >
              <IconRefresh size={14} className={refreshingSubs ? 'devx-spin' : undefined} />
            </button>
          </div>
          <div className="devx-android-group">
            {subscriptions.map((sub, idx) => {
              const matched = configured.find((p) => p.id === sub.id);
              const loadedModels = modelsByProv[sub.id];
              return (
                <div key={sub.id}>
                  {idx > 0 && <div className="devx-android-divider" />}
                  <div className="devx-android-row" style={{ cursor: 'default' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: '50%',
                            background: sub.installed ? '#34d399' : 'var(--devx-text-tertiary, rgba(255,255,255,0.28))',
                            flexShrink: 0,
                          }}
                        />
                        <span className="devx-android-row-title">{sub.name}</span>
                        {(matched?.current || sub.installed) && (
                          <span style={{ fontSize: 12, color: 'var(--devx-text-secondary)' }}>
                            {[
                              matched?.current ? tr(lang, 'Текущий') : null,
                              sub.installed ? tr(lang, 'Подключён ({0})', sub.command) : null,
                            ].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>
                      <div className="devx-session-meta" style={{ marginTop: 2 }}>
                        {sub.installed
                          ? `${sub.protocol} · ${tr(lang, 'Вход: {0}', sub.loginHint)}${loadedModels ? ` · ${tr(lang, 'Моделей: {0}', loadedModels.length)}` : ''}`
                          : `${tr(lang, 'Не найден')} · ${sub.installHint}`}
                      </div>
                      {sub.installed && subUsage[sub.id]?.groups?.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                          {subUsage[sub.id].groups.map((g) => (
                            <div key={g.name} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                              <div style={{ fontSize: 11, color: 'var(--devx-text-secondary)' }}>{g.name}</div>
                              {g.buckets.map((b) => {
                                const reset = formatQuotaReset(b.resetTime, lang);
                                return (
                                  <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
                                    <span style={{ width: 52, color: 'var(--devx-text-secondary)', flexShrink: 0 }}>
                                      {formatQuotaWindowLabel(b.window, b.label, lang)}
                                    </span>
                                    <div
                                      style={{
                                        flex: 1,
                                        height: 4,
                                        borderRadius: 99,
                                        background: 'color-mix(in srgb, var(--devx-outline) 55%, transparent)',
                                        overflow: 'hidden',
                                        maxWidth: 160,
                                      }}
                                    >
                                      <div
                                        style={{
                                          width: `${b.remainingPercent}%`,
                                          height: '100%',
                                          borderRadius: 99,
                                          background: quotaBarColor(b.remainingPercent),
                                        }}
                                      />
                                    </div>
                                    <span style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--devx-text)', width: 34, textAlign: 'right' }}>
                                      {b.remainingPercent}%
                                    </span>
                                    {reset && (
                                      <span style={{ fontSize: 10, color: 'var(--devx-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                                        {reset}
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {apiConfigured.length === 0 ? (
        <div className="devx-empty-note">
          {tr(lang, 'Пока нет API-провайдеров. Добавьте первого, чтобы начать общение.')} </div>
      ) : (
        <div className="devx-android-group">
          {apiConfigured.map((p, idx) => {
            const loadedModels = modelsByProv[p.id];
            const customCount = allOverrides[p.id]?.customModels?.length ?? 0;
            const totalCount = (loadedModels?.length ?? 0) + customCount;
            const host = hostOf(p.baseUrl || '');
            return (
              <div key={p.id}>
                {idx > 0 && <div className="devx-android-divider" />}
                <button
                  type="button"
                  className="devx-android-row"
                  onClick={() => openEditProvider(p)}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="devx-android-row-title">{p.name}</span>
                      {p.current && (
                        <span style={{ fontSize: 12, color: 'var(--devx-text-secondary)' }}>
                          · {tr(lang, 'Текущий')}
                        </span>
                      )}
                    </div>
                    <div className="devx-session-meta" style={{ marginTop: 2 }}>
                      {loadedModels || customCount > 0 ? tr(lang, '{0} · Моделей: {1}', host, totalCount) : host}
                    </div>
                  </div>
                  <IconChevronRight size={19} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="devx-android-group">
        <button type="button" className="devx-android-row" onClick={() => openNewProvider()}>
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconPlus size={20} stroke={1.9} />
            </span>
            <span className="devx-android-row-title">{tr(lang, 'Добавить провайдера')}</span>
          </span>
          <IconChevronRight size={19} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
        </button>
      </div>

      {/* Collapsible 170+ catalog */}
      <div className="devx-group-card">
        <button
          type="button"
          className="devx-group-card-head"
          onClick={() => setCatalogOpen((o) => !o)}
        >
          <IconSearch size={18} stroke={1.85} />
          <span>{tr(lang, 'Каталог провайдеров ({0})', available.length)}</span>
          <IconChevronDown
            size={18}
            stroke={1.9}
            className={`devx-group-card-chev${catalogOpen ? ' open' : ''}`}
          />
        </button>
        <div className={`devx-collapse-grid${catalogOpen ? ' open' : ''}`}>
          <div className="devx-collapse-inner">
            <div className="devx-android-divider" />
            <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <DevxField
                placeholder={tr(lang, 'Поиск провайдера…')}
                value={catalogQuery}
                onChange={setCatalogQuery}
              />
              <div style={{ maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
                {filteredCatalog.slice(0, 60).map((ap) => (
                  <button
                    key={ap.id}
                    type="button"
                    className="devx-android-row"
                    onClick={() => openNewProvider(ap)}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div className="devx-android-row-title">{ap.name}</div>
                      <div className="devx-session-meta">{ap.baseUrl}</div>
                    </div>
                    <IconChevronRight size={18} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
      {/* Refresh model limits & pricing catalog */}
      <div className="devx-group-card">
        <button
          type="button"
          className="devx-android-row"
          disabled={refreshingCatalog || !connected}
          onClick={handleRefreshCatalog}
        >
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconRefresh size={20} stroke={1.9} />
            </span>
            <span style={{ minWidth: 0 }}>
              <div className="devx-android-row-title">{tr(lang, 'Обновить каталог моделей')}</div>
              <div className="devx-session-meta">
                {refreshingCatalog
                  ? tr(lang, 'Обновление…')
                  : catalogStatus
                    ? catalogStatus
                    : tr(lang, 'Лимиты, цены и возможности моделей · {0}', catalogDate || '—')}
              </div>
            </span>
          </span>
          <IconChevronRight size={19} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
        </button>
      </div>
    </div>
  );
}
