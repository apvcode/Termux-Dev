import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react';
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconPlus,
  IconSearch,
  IconTrash,
  IconUsersGroup,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { ModelBrandIcon } from '../../components/ModelBrandIcon';
import { HelpTooltip } from '../../components/HelpTooltip';
import { tr, useAppLang, type LangId } from '../../i18n';
import { type ModelInfo, type ProviderInfo, useAgentStore } from '../../stores/agentStore';
import { AndroidModal, AndroidSwitch } from './SettingsPrimitives';

export interface CouncilMemberDraft {
  id: string;
  provider: string;
  model: string;
  role?: string;
}

export interface CouncilSettingsState {
  enabled: boolean;
  rounds: number;
  chairman: 'first' | 'lead';
  members: CouncilMemberDraft[];
}

const DEFAULT_COUNCIL_STATE: CouncilSettingsState = {
  enabled: false,
  rounds: 2,
  chairman: 'first',
  members: [],
};

function shortModel(model: string): string {
  const parts = model.split('/');
  return parts[parts.length - 1] || model;
}

function providerLabel(id: string, configuredProviders: ProviderInfo[]): string {
  if (id === 'acp:antigravity') return 'Anti-Gravity';
  if (id === 'acp:codex') return 'Codex';
  const match = configuredProviders.find((p) => p.id === id);
  return match?.name || id;
}

function makeEmptySlots(): CouncilMemberDraft[] {
  return [
    { id: 'm1', provider: '', model: '' },
    { id: 'm2', provider: '', model: '' },
    { id: 'm3', provider: '', model: '' },
  ];
}

function pluralModels(n: number, lang: LangId): string {
  if (n === 1) return tr(lang, '1 модель');
  if (n >= 2 && n <= 4) return tr(lang, '{0} модели', n);
  return tr(lang, '{0} моделей', n);
}

function pluralRounds(n: number, lang: LangId): string {
  if (n === 1) return tr(lang, '1 раунд');
  if (n >= 2 && n <= 4) return tr(lang, '{0} раунда', n);
  return tr(lang, '{0} раундов', n);
}

export function CouncilSettingsCard({
  client,
  connected,
  configuredProviders,
  onError,
  onNotice,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
  configuredProviders: ProviderInfo[];
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}) {
  const lang = useAppLang();
  const [state, setState] = useState<CouncilSettingsState>(DEFAULT_COUNCIL_STATE);
  const [loaded, setLoaded] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [pickerSlotIdx, setPickerSlotIdx] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [allModels, setAllModels] = useState<Record<string, ModelInfo[]>>({});
  const [loadingModels, setLoadingModels] = useState(false);

  const loadAllModels = useCallback(async () => {
    if (!client || !connected) return;
    setLoadingModels(true);
    try {
      const cached = useAgentStore.getState().modelsByProvider;
      const merged: Record<string, ModelInfo[]> = { ...cached };
      const res = await client.call<{ providers: Array<{ id: string; models: ModelInfo[] }> }>(
        'models.listAll',
        {},
      );
      if (Array.isArray(res?.providers)) {
        for (const item of res.providers) {
          if (item?.id && Array.isArray(item.models)) {
            if (item.id.startsWith('acp:') || item.models.length > 0 || !merged[item.id]) {
              merged[item.id] = item.models;
            }
          }
        }
      }
      setAllModels(merged);
    } catch {
      setAllModels({ ...useAgentStore.getState().modelsByProvider });
    } finally {
      setLoadingModels(false);
    }
  }, [client, connected]);

  useEffect(() => {
    if (!client || !connected) return;
    let cancelled = false;
    void client
      .call<{ settings?: { council?: Partial<CouncilSettingsState> } }>('settings.get', {})
      .then((res) => {
        if (cancelled) return;
        const c = res?.settings?.council;
        if (c && typeof c === 'object') {
          const members = Array.isArray(c.members)
            ? c.members.map((m, i) => ({
                id: m.id || `m${i + 1}`,
                provider: m.provider || '',
                model: m.model || '',
                ...(m.role ? { role: m.role } : {}),
              }))
            : [];
          const next: CouncilSettingsState = {
            enabled: Boolean(c.enabled),
            rounds:
              typeof c.rounds === 'number' && c.rounds >= 1 && c.rounds <= 3
                ? Math.round(c.rounds)
                : 2,
            chairman: c.chairman === 'lead' ? 'lead' : 'first',
            members,
          };
          setState(next);
          // Collapsed by default when already configured.
          setExpanded(false);
        }
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [client, connected]);

  useEffect(() => {
    if (pickerSlotIdx !== null && Object.keys(allModels).length === 0) {
      void loadAllModels();
    }
  }, [pickerSlotIdx, allModels, loadAllModels]);

  const persist = useCallback(
    (next: CouncilSettingsState, toast?: string) => {
      setState(next);
      if (!client || !connected) {
        onError(tr(lang, 'Нет подключения к ядру DevX.'));
        return;
      }
      const cleanedMembers = next.members
        .filter((m) => m.provider.trim() && m.model.trim())
        .map((m, idx) => ({
          id: m.id || `m${idx + 1}`,
          provider: m.provider.trim(),
          model: m.model.trim(),
        }));
      void client
        .call('settings.patch', {
          patch: {
            council: {
              enabled: next.enabled,
              rounds: next.rounds,
              chairman: next.chairman,
              members: cleanedMembers,
            },
          },
        })
        .then(() => {
          if (toast) onNotice(toast);
        })
        .catch((err: any) => {
          onError(err?.message || tr(lang, 'Не удалось сохранить настройки Консилиума.'));
        });
    },
    [client, connected, lang, onError, onNotice],
  );

  const handleToggle = (enabled: boolean) => {
    const validCount = state.members.filter((m) => m.provider && m.model).length;
    const members = state.members.length >= 2 ? state.members : (enabled ? makeEmptySlots() : state.members);
    if (enabled && validCount < 2) {
      setExpanded(true);
      void loadAllModels();
    }
    if (!enabled) {
      setExpanded(false);
    }
    persist(
      { ...state, enabled, members },
      enabled ? tr(lang, 'Консилиум включён') : tr(lang, 'Консилиум выключен'),
    );
  };

  const handleSelectModel = (slotIdx: number, provider: string, model: string) => {
    const members = state.members.map((m, i) =>
      i === slotIdx ? { id: m.id || `m${i + 1}`, provider, model } : m,
    );
    persist({ ...state, members });
    setPickerSlotIdx(null);
    setSearchQuery('');
  };

  const handleAddSlot = () => {
    if (state.members.length >= 5) return;
    const nextIdx = state.members.length;
    setState((prev) => ({
      ...prev,
      members: [...prev.members, { id: `m${Date.now().toString(36)}`, provider: '', model: '' }],
    }));
    setPickerSlotIdx(nextIdx);
    void loadAllModels();
  };

  const handleRemoveSlot = (idx: number) => {
    if (state.members.length <= 2) return;
    const next: CouncilSettingsState = {
      ...state,
      members: state.members.filter((_, i) => i !== idx),
    };
    persist(next);
  };

  const validMembers = useMemo(
    () => state.members.filter((m) => m.provider && m.model),
    [state.members],
  );

  const summaryText = useMemo(() => {
    if (validMembers.length < 2) {
      return tr(lang, 'Выберите минимум 2 модели');
    }
    const fin = state.chairman === 'first' ? tr(lang, 'Председатель') : tr(lang, 'Главный агент');
    return `${pluralModels(validMembers.length, lang)} · ${pluralRounds(state.rounds, lang)} · ${fin}`;
  }, [lang, validMembers.length, state.rounds, state.chairman]);

  const pickerGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const groups: Array<{ id: string; label: string; models: ModelInfo[] }> = [];
    const seen = new Set<string>();

    const entries = Object.entries(allModels).filter(([, list]) => Array.isArray(list) && list.length > 0);
    // Prioritize Anti-Gravity and Codex first, then configured providers.
    entries.sort(([a], [b]) => {
      const rank = (id: string) =>
        id === 'acp:antigravity' ? 0 : id === 'acp:codex' ? 1 : id.startsWith('acp:') ? 2 : 3;
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      return providerLabel(a, configuredProviders).localeCompare(providerLabel(b, configuredProviders));
    });

    for (const [id, list] of entries) {
      if (seen.has(id)) continue;
      seen.add(id);
      const label = providerLabel(id, configuredProviders);
      const filtered = q
        ? list.filter(
            (m) =>
              m.id.toLowerCase().includes(q) ||
              (m.name && m.name.toLowerCase().includes(q)) ||
              label.toLowerCase().includes(q),
          )
        : list;
      if (filtered.length > 0) {
        groups.push({ id, label, models: filtered });
      }
    }
    return groups;
  }, [allModels, configuredProviders, searchQuery]);

  const activeSlot = pickerSlotIdx !== null ? state.members[pickerSlotIdx] : undefined;

  return (
    <>
      <div
        className="devx-android-row"
        role="button"
        tabIndex={0}
        onClick={() => {
          if (loaded) handleToggle(!state.enabled);
        }}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && loaded) {
            e.preventDefault();
            handleToggle(!state.enabled);
          }
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="devx-android-row-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <IconUsersGroup size={16} />
            <span>{tr(lang, 'Консилиум')}</span>
            <HelpTooltip
              title={tr(lang, 'Консилиум')}
              text={tr(lang, 'Для сложных, творческих или спорных задач главный агент сначала пишет свой черновик, а затем выносит его на обсуждение выбранным моделям. Модели разбирают плюсы и минусы и возвращают отточенный итог.')}
            />
          </div>
          <div className="devx-session-meta">
            {tr(lang, 'Несколько моделей обсуждают идею, критикуют друг друга и собирают итоговый вариант.')}
          </div>
        </div>
        <AndroidSwitch
          checked={state.enabled}
          disabled={!loaded}
          onChange={handleToggle}
          label={tr(lang, 'Консилиум')}
        />
      </div>

      {state.enabled && (
        <>
          <div className="devx-android-divider" />
          <div
            className="devx-android-row"
            role="button"
            tabIndex={0}
            aria-expanded={expanded}
            onClick={() => {
              setExpanded((v) => {
                const next = !v;
                if (next && Object.keys(allModels).length === 0) void loadAllModels();
                return next;
              });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setExpanded((v) => !v);
              }
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="devx-android-row-title">{tr(lang, 'Модели и параметры')}</div>
              <div className="devx-session-meta">{summaryText}</div>
            </div>
            <div className="devx-android-row-right">
              {validMembers.length > 0 && (
                <div className="devx-council-stack">
                  {validMembers.slice(0, 5).map((m, i) => (
                    <span
                      key={m.id || i}
                      className="devx-council-stack-icon"
                      style={{ '--i': i } as CSSProperties}
                    >
                      <ModelBrandIcon model={m.model} provider={m.provider} size={13} />
                    </span>
                  ))}
                </div>
              )}
              <IconChevronDown
                size={16}
                className={`devx-council-chev${expanded ? ' open' : ''}`}
              />
            </div>
          </div>

          <div className={`devx-council-collapse${expanded ? ' open' : ''}`}>
            <div className="devx-council-collapse-inner">
              <div className="devx-council-settings-body">
                <div className="devx-council-slots">
                  {state.members.map((member, idx) => {
                    const hasModel = Boolean(member.provider && member.model);
                    return (
                      <div key={member.id || idx} className="devx-council-slot-wrap">
                        <button
                          type="button"
                          className="devx-council-slot-btn"
                          onClick={() => {
                            setPickerSlotIdx(idx);
                            setSearchQuery('');
                          }}
                        >
                          <span className="devx-council-avatar">
                            {hasModel ? (
                              <ModelBrandIcon model={member.model} provider={member.provider} size={15} />
                            ) : (
                              <span className="devx-council-slot-num tabular-nums">{idx + 1}</span>
                            )}
                          </span>
                          <div className="devx-council-slot-titles">
                            <span className={`devx-council-slot-model${hasModel ? '' : ' placeholder'}`}>
                              {hasModel ? shortModel(member.model) : tr(lang, 'Выбрать модель…')}
                            </span>
                            {hasModel && (
                              <span className="devx-council-slot-provider">
                                {providerLabel(member.provider, configuredProviders)}
                              </span>
                            )}
                          </div>
                          <IconChevronRight size={15} className="devx-council-slot-chevron" />
                        </button>
                        <button
                          type="button"
                          className="devx-council-icon-btn"
                          disabled={state.members.length <= 2}
                          onClick={() => handleRemoveSlot(idx)}
                          title={tr(lang, 'Удалить участника')}
                        >
                          <IconTrash size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {state.members.length < 5 && (
                  <button
                    type="button"
                    className="devx-council-add-btn"
                    onClick={handleAddSlot}
                  >
                    <IconPlus size={14} />
                    {tr(lang, 'Добавить модель')}
                  </button>
                )}

                <div className="devx-council-opt-row">
                  <span className="devx-council-opt-label devx-title-with-tip">
                    <span>{tr(lang, 'Раунды')}</span>
                    <HelpTooltip
                      title={tr(lang, 'Раунды обсуждения')}
                      text={tr(lang, '1 — каждая модель даёт независимое мнение (быстрее и дешевле).\n2 — независимые мнения, затем перекрёстная критика и доработка (оптимально).\n3 — дополнительный круг спора и полировки для сложных решений.')}
                    />
                  </span>
                  <div className="devx-council-seg">
                    {[1, 2, 3].map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`devx-council-seg-btn${state.rounds === r ? ' active' : ''}`}
                        onClick={() => persist({ ...state, rounds: r })}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="devx-council-opt-row">
                  <span className="devx-council-opt-label devx-title-with-tip">
                    <span>{tr(lang, 'Финализация')}</span>
                    <HelpTooltip
                      title={tr(lang, 'Финализация')}
                      text={tr(lang, 'Председатель — первая модель из списка собирает единый отточенный итог из всех ответов.\nГлавный агент — получает финальные позиции всех участников и сам принимает решение.')}
                    />
                  </span>
                  <div className="devx-council-seg">
                    <button
                      type="button"
                      className={`devx-council-seg-btn${state.chairman === 'first' ? ' active' : ''}`}
                      onClick={() => persist({ ...state, chairman: 'first' })}
                    >
                      {tr(lang, 'Председатель')}
                    </button>
                    <button
                      type="button"
                      className={`devx-council-seg-btn${state.chairman === 'lead' ? ' active' : ''}`}
                      onClick={() => persist({ ...state, chairman: 'lead' })}
                    >
                      {tr(lang, 'Главный агент')}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      <div className="devx-android-divider" />

      <AndroidModal
        open={pickerSlotIdx !== null}
        title={tr(lang, 'Выбор модели')}
        onClose={() => {
          setPickerSlotIdx(null);
          setSearchQuery('');
        }}
        width={440}
      >
        <div className="devx-council-picker">
          <div className="devx-council-picker-search">
            <IconSearch size={15} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tr(lang, 'Поиск модели…')}
              autoFocus
            />
          </div>
          <div className="devx-council-picker-list">
            {loadingModels && pickerGroups.length === 0 ? (
              <div className="devx-council-picker-empty">{tr(lang, 'Загрузка моделей…')}</div>
            ) : pickerGroups.length === 0 ? (
              <div className="devx-council-picker-empty">{tr(lang, 'Модели не найдены')}</div>
            ) : (
              pickerGroups.map((group) => (
                <div key={group.id} className="devx-council-picker-group">
                  <div className="devx-council-picker-group-label">{group.label}</div>
                  {group.models.map((m) => {
                    const selected =
                      activeSlot?.provider === group.id && activeSlot?.model === m.id;
                    return (
                      <button
                        key={`${group.id}:${m.id}`}
                        type="button"
                        className={`devx-council-picker-item${selected ? ' selected' : ''}`}
                        onClick={() => {
                          if (pickerSlotIdx !== null) {
                            handleSelectModel(pickerSlotIdx, group.id, m.id);
                          }
                        }}
                      >
                        <ModelBrandIcon model={m.id} provider={group.id} size={16} />
                        <span className="devx-council-picker-item-name">
                          {m.name || shortModel(m.id)}
                        </span>
                        {selected && <IconCheck size={15} className="devx-council-picker-check" />}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      </AndroidModal>
    </>
  );
}
