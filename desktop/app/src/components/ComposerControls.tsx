import { memo, type ReactNode, RefObject, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconAdjustmentsHorizontal,
  IconArrowLeft,
  IconArrowRight,
  IconBolt,
  IconBook2,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconFlame,
  IconFolder,
  IconGitBranch,
  IconHierarchy3,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconShieldCheck,
  IconSparkles,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../api/coreClient';
import { tr, useAppLang } from '../i18n';
import { useAgentStore, type ModelInfo, type ProviderInfo, type SessionState } from '../stores/agentStore';
import { EffortSlider } from './EffortSlider';
import { ModelBrandIcon } from './ModelBrandIcon';
import { hexToTint, SpaceGlyph } from './SpaceLook';

export type AgentExecMode = 'agent' | 'yolo' | 'extra';

export const AGENT_EXEC_MODES: ReadonlyArray<{
  id: AgentExecMode;
  label: string;
  desc: string;
}> = [
  { id: 'agent', label: 'Agent', desc: 'С подтверждением действий' },
  { id: 'yolo', label: 'YOLO', desc: 'Автоподтверждение безопасных действий' },
  { id: 'extra', label: 'YOLO Extra', desc: 'Полный доступ без подтверждений' },
];

export function execModeFromSession(
  state: Pick<SessionState, 'yolo' | 'extra'> | null | undefined,
): AgentExecMode {
  if (!state) return 'agent';
  if (state.extra) return 'extra';
  if (state.yolo) return 'yolo';
  return 'agent';
}

export function execModeToSessionFlags(mode: AgentExecMode): { yolo: boolean; extra: boolean } {
  if (mode === 'extra') return { yolo: true, extra: true };
  if (mode === 'yolo') return { yolo: true, extra: false };
  return { yolo: false, extra: false };
}

export const AGENT_EXEC_MODE_STORAGE_KEY = 'devx.agentExecMode';
export const AGENT_EXEC_MODE_EVENT = 'devx:agent-exec-mode-changed';

export function readRememberedAgentExecMode(): AgentExecMode {
  try {
    const saved = globalThis.localStorage?.getItem(AGENT_EXEC_MODE_STORAGE_KEY);
    if (saved === 'agent' || saved === 'yolo' || saved === 'extra') {
      return saved;
    }
  } catch {}
  return 'agent';
}

export function saveRememberedAgentExecMode(mode: AgentExecMode): void {
  try {
    globalThis.localStorage?.setItem(AGENT_EXEC_MODE_STORAGE_KEY, mode);
  } catch {}
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(AGENT_EXEC_MODE_EVENT, { detail: mode }));
    }
  } catch {}
}

export interface OrchestraPrefs {
  enabled: boolean;
  workerProvider: string | null;
  workerModel: string | null;
  workerEffort?: string | null;
  maxConcurrent: number;
  isolation: 'shared' | 'worktree';
  autoApproveWorkers: boolean;
}

const ORCHESTRA_STORAGE_KEY = 'devx.orchestraPrefs.v1';
const CONCURRENCY_OPTIONS = [3, 6, 10, 15, 20] as const;

export function readRememberedOrchestraPrefs(): OrchestraPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(ORCHESTRA_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        enabled: !!p.enabled,
        workerProvider: typeof p.workerProvider === 'string' ? p.workerProvider : null,
        workerModel: typeof p.workerModel === 'string' ? p.workerModel : null,
        workerEffort: typeof p.workerEffort === 'string' ? p.workerEffort : null,
        maxConcurrent: typeof p.maxConcurrent === 'number' && p.maxConcurrent >= 1 ? Math.min(20, p.maxConcurrent) : 6,
        isolation: p.isolation === 'worktree' ? 'worktree' : 'shared',
        autoApproveWorkers: !!p.autoApproveWorkers,
      };
    }
  } catch {}
  return {
    enabled: false,
    workerProvider: null,
    workerModel: null,
    workerEffort: null,
    maxConcurrent: 6,
    isolation: 'shared',
    autoApproveWorkers: false,
  };
}

export function saveRememberedOrchestraPrefs(prefs: OrchestraPrefs): void {
  try {
    globalThis.localStorage?.setItem(ORCHESTRA_STORAGE_KEY, JSON.stringify(prefs));
  } catch {}
}

function useDismissiblePopover(
  open: boolean,
  onClose: () => void,
  containerRef: RefObject<HTMLElement | null>,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (containerRef.current && target && containerRef.current.contains(target)) return;
      onCloseRef.current();
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, containerRef]);
}

function renderExecModeIcon(mode: AgentExecMode, size = 14) {
  if (mode === 'extra') return <IconFlame size={size} />;
  if (mode === 'yolo') return <IconBolt size={size} />;
  return <IconShieldCheck size={size} />;
}

function folderBaseName(cwd: string): string {
  const parts = cwd.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || cwd;
}

function formatContextSize(context: number | null): string | null {
  if (!context || context <= 0) return null;
  if (context >= 1_000_000) {
    const m = context / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  return `${Math.round(context / 1000)}k`;
}

/** Dropdown to switch Agent / YOLO / YOLO Extra permission presets. */
export const AgentModeDropdown = memo(function AgentModeDropdown({
  value,
  disabled,
  onChange,
}: {
  value: AgentExecMode;
  disabled?: boolean;
  onChange: (mode: AgentExecMode) => void;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [closing, setClosing] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useDismissiblePopover(open, () => setOpen(false), rootRef);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const t = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, 160);
    return () => window.clearTimeout(t);
  }, [open, rendered]);

  const prevValueRef = useRef<AgentExecMode | undefined>(undefined);
  const [modeAnimSeq, setModeAnimSeq] = useState(0);
  useEffect(() => {
    if (prevValueRef.current !== undefined && prevValueRef.current !== value) {
      setModeAnimSeq((n) => n + 1);
    }
    prevValueRef.current = value;
  }, [value]);

  const activeMeta = AGENT_EXEC_MODES.find((m) => m.id === value) ?? AGENT_EXEC_MODES[0];

  return (
    <div className="devx-popover-anchor" ref={rootRef}>
      <button
        type="button"
        className={`devx-mode-trigger ${value !== 'agent' ? value : ''}`}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={tr(lang, activeMeta.desc)}
      >
        <span
          key={modeAnimSeq}
          className={`devx-mode-trigger-content${modeAnimSeq > 0 ? ' animating' : ''}`}
        >
          {renderExecModeIcon(value, 14)}
          <span>{activeMeta.label}</span>
        </span>
        <IconChevronDown size={13} className={`devx-caret ${open ? 'rot' : ''}`} />
      </button>

      {rendered && (
        <div
          className={`devx-popover-menu devx-mode-popover ${closing ? 'closing' : 'opening'}`}
          role="menu"
        >
          {AGENT_EXEC_MODES.map((opt) => {
            const active = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`devx-popover-item ${active ? 'active' : ''} ${opt.id !== 'agent' ? opt.id : ''}`}
                onClick={() => {
                  setOpen(false);
                  if (opt.id !== value) onChange(opt.id);
                }}
              >
                <span className="devx-popover-item-icon">{renderExecModeIcon(opt.id, 15)}</span>
                <span className="devx-popover-item-body">
                  <span className="devx-popover-item-title">{opt.label}</span>
                  <span className="devx-popover-item-desc">{tr(lang, opt.desc)}</span>
                </span>
                <span className="devx-popover-item-check">
                  {active && <IconCheck size={14} />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});

function getEffortLabel(lang: ReturnType<typeof useAppLang>, lvl: string): string {
  switch (lvl) {
    case 'off':
      return tr(lang, 'Выкл.');
    case 'low':
      return tr(lang, 'Низкий');
    case 'normal':
      return tr(lang, 'Средний');
    case 'high':
      return tr(lang, 'Высокий');
    case 'xhigh':
      return tr(lang, 'Очень высокий');
    case 'max':
      return tr(lang, 'Максимум');
    default:
      return lvl;
  }
}

export interface ModelPickerOrchestraProps {
  prefs: OrchestraPrefs;
  workerEffortCaps?: { supported: boolean; levels: string[]; alwaysOn: boolean } | null;
  activeCount?: number;
  disabled?: boolean;
  onChange: (patch: Partial<OrchestraPrefs>) => void | Promise<void>;
}

/** Compact upward popover for selecting model, effort, and cascading Orchestra settings. */
export const ModelPickerDropdown = memo(function ModelPickerDropdown({
  client,
  currentModel,
  currentProvider,
  providers,
  models,
  onModelsLoaded,
  onSelectModel,
  effort,
  onSelectEffort,
  open: controlledOpen,
  onOpenChange,
  disabled,
  orchestra,
  excludeSubscriptions = false,
  triggerClassName,
}: {
  client: DesktopCoreClient | null;
  currentModel: string;
  currentProvider?: string;
  providers: ProviderInfo[];
  models: ModelInfo[];
  onModelsLoaded: (models: ModelInfo[]) => void;
  onSelectModel: (model: string, provider?: string) => void | Promise<void>;
  effort?: SessionState['effort'] | null;
  onSelectEffort?: (level: string | null) => void | Promise<void>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  orchestra?: ModelPickerOrchestraProps;
  excludeSubscriptions?: boolean;
  triggerClassName?: string;
}) {
  const lang = useAppLang();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    if (controlledOpen === undefined) setInternalOpen(next);
  };

  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState('');
  const [workerQuery, setWorkerQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [activeCascade, setActiveCascade] = useState<'none' | 'orchestra'>('none');
  const [cascadeSide, setCascadeSide] = useState<'right' | 'left'>('left');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  useDismissiblePopover(open, () => setOpen(false), rootRef);

  const modelsByProvider = useAgentStore((s) => s.modelsByProvider);
  const setModelsByProvider = useAgentStore((s) => s.setModelsByProvider);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    setActiveCascade('none');
    const t = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
      setQuery('');
      setWorkerQuery('');
    }, 170);
    return () => window.clearTimeout(t);
  }, [open, rendered]);

  const computeCascadeSide = () => {
    const el = menuRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const spaceRight = window.innerWidth - rect.right;
    const spaceLeft = rect.left;
    setCascadeSide(spaceRight >= 280 || spaceRight >= spaceLeft ? 'right' : 'left');
  };

  const openCascade = (kind: 'orchestra') => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    computeCascadeSide();
    setActiveCascade(kind);
  };

  const scheduleCloseCascade = () => {
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setActiveCascade('none');
    }, 180);
  };

  const keepCascadeOpen = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const fetchAllModels = async (force = false) => {
    if (!client) return;
    setRefreshing(true);
    try {
      const allRes = await client.call<{ providers: Array<{ id: string; models: ModelInfo[] }> }>(
        'models.listAll',
        force ? { force: true } : {},
      );
      if (Array.isArray(allRes?.providers)) {
        const prevMap = useAgentStore.getState().modelsByProvider;
        const nextMap: Record<string, ModelInfo[]> = { ...prevMap };
        for (const item of allRes.providers) {
          if (Array.isArray(item.models)) {
            if (item.id.startsWith('acp:') || item.models.length > 0 || !nextMap[item.id]) {
              nextMap[item.id] = item.models;
            }
          }
        }
        setModelsByProvider(nextMap);
        if (currentProvider && Array.isArray(nextMap[currentProvider])) {
          onModelsLoaded(nextMap[currentProvider]);
        }
        return;
      }
    } catch {
      try {
        const res = await client.call<{ models: ModelInfo[] }>(
          'models.list',
          currentProvider ? { provider: currentProvider, ...(force ? { force: true } : {}) } : {},
        );
        const list = Array.isArray(res?.models) ? res.models : [];
        onModelsLoaded(list);
        if (currentProvider) {
          useAgentStore.getState().setProviderModels(currentProvider, list);
        }
      } catch {
        // Keep cached models visible even if endpoint is unreachable.
      }
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!open || !client) return;
    const allCached = Object.values(modelsByProvider).flat();
    const hasAnyCached = allCached.length > 0 || models.length > 0;
    const missingEffortMeta =
      allCached.some((m) => m.effort === undefined) ||
      models.some((m) => m.effort === undefined);
    if (!hasAnyCached || missingEffortMeta) {
      void fetchAllModels(false);
    }
  }, [open]);

  const buildGroups = (searchQ: string, selectedModel: string, selectedProvider?: string) => {
    const groups: Array<{ providerId: string; providerName: string; models: ModelInfo[] }> = [];
    const seenProviders = new Set<string>();
    const q = searchQ.trim().toLowerCase();

    const pushGroup = (providerId: string, providerName: string, list: ModelInfo[]) => {
      if (seenProviders.has(providerId)) return;
      seenProviders.add(providerId);
      const withCurrent =
        selectedModel &&
        (providerId === selectedProvider || (!selectedProvider && groups.length === 0)) &&
        !list.some((m) => m.id === selectedModel)
          ? [{ id: selectedModel, name: selectedModel, context: null }, ...list]
          : list;
      const filtered = !q
        ? withCurrent
        : withCurrent.filter(
            (m) =>
              m.id.toLowerCase().includes(q) ||
              (m.name && m.name.toLowerCase().includes(q)) ||
              providerName.toLowerCase().includes(q),
          );
      if (filtered.length > 0) {
        groups.push({ providerId, providerName, models: filtered });
      }
    };

    const visibleProviders = excludeSubscriptions
      ? providers.filter((p) => !p.subscription && !p.id.startsWith('acp:'))
      : providers;
    const orderedProviders = [
      ...visibleProviders.filter((p) => !p.subscription),
      ...visibleProviders.filter((p) => p.subscription),
    ];
    for (const p of orderedProviders) {
      const cached = modelsByProvider[p.id];
      const fallback = p.id === selectedProvider ? models : [];
      const list = cached && cached.length > 0 ? cached : fallback;
      if (list.length > 0 || p.id === selectedProvider) {
        pushGroup(p.id, p.name, list);
      }
    }

    if (
      groups.length === 0 &&
      (models.length > 0 || selectedModel) &&
      !(excludeSubscriptions && selectedProvider?.startsWith('acp:'))
    ) {
      pushGroup(selectedProvider || '', selectedProvider || tr(lang, 'Модели'), models);
    }

    return groups;
  };

  const providerGroups = useMemo(
    () => buildGroups(query, currentModel, currentProvider),
    [providers, modelsByProvider, models, currentProvider, currentModel, query, lang, excludeSubscriptions],
  );

  const workerProviderGroups = useMemo(
    () =>
      orchestra
        ? buildGroups(
            workerQuery,
            orchestra.prefs.workerModel || currentModel,
            orchestra.prefs.workerProvider || currentProvider,
          )
        : [],
    [orchestra, providers, modelsByProvider, models, currentProvider, currentModel, workerQuery, lang, excludeSubscriptions],
  );

  const findModelInfo = (mId: string, pId?: string): ModelInfo | undefined => {
    const provList = pId ? modelsByProvider[pId] : undefined;
    const fromProv = provList?.find((m) => m.id === mId);
    if (fromProv) return fromProv;
    const fromCurrent = models.find((m) => m.id === mId);
    if (fromCurrent) return fromCurrent;
    for (const arr of Object.values(modelsByProvider)) {
      const hit = arr.find((m) => m.id === mId);
      if (hit) return hit;
    }
    return undefined;
  };

  const activeChoice = useMemo(
    () => findModelInfo(currentModel, currentProvider),
    [modelsByProvider, models, currentProvider, currentModel],
  );

  const triggerLabel = activeChoice?.name || currentModel || tr(lang, 'Выбрать модель');
  const effortLevelKey = effort?.supported ? effort.level || 'auto' : null;
  const effortTag =
    effort?.supported && effort.level && effort.level !== 'off'
      ? getEffortLabel(lang, effort.level)
      : null;

  const prevEffortRef = useRef<string | null | undefined>(undefined);
  const [effortAnimSeq, setEffortAnimSeq] = useState(0);
  useEffect(() => {
    if (prevEffortRef.current !== undefined && prevEffortRef.current !== effortLevelKey) {
      setEffortAnimSeq((n) => n + 1);
    }
    prevEffortRef.current = effortLevelKey;
  }, [effortLevelKey]);

  const prevModelRef = useRef<string>(currentModel);
  const [modelAnimSeq, setModelAnimSeq] = useState(0);
  useEffect(() => {
    if (prevModelRef.current !== currentModel) {
      prevModelRef.current = currentModel;
      setModelAnimSeq((n) => n + 1);
    }
  }, [currentModel]);

  const orchEnabled = Boolean(orchestra?.prefs.enabled);
  const effectiveWorkerModel = orchestra?.prefs.workerModel || currentModel;
  const effectiveWorkerProvider = orchestra?.prefs.workerProvider || currentProvider;
  const workerModelInfo = useMemo(
    () => (orchestra ? findModelInfo(effectiveWorkerModel, effectiveWorkerProvider) : undefined),
    [orchestra, modelsByProvider, models, effectiveWorkerModel, effectiveWorkerProvider],
  );
  const workerDisplayName = orchestra?.prefs.workerModel
    ? (workerModelInfo?.name || orchestra.prefs.workerModel)
    : tr(lang, 'Как основная');

  const workerEffortState = useMemo(() => {
    if (!orchestra) return null;
    const strippedId = effectiveWorkerModel.replace(/[-_]\d{4,8}$/, '');
    const familyModelInfo =
      !workerModelInfo && strippedId && strippedId !== effectiveWorkerModel
        ? findModelInfo(strippedId, effectiveWorkerProvider)
        : undefined;
    const caps =
      workerModelInfo?.effort ??
      familyModelInfo?.effort ??
      orchestra.workerEffortCaps ??
      (!orchestra.prefs.workerModel && effort ? effort : null) ??
      (!workerModelInfo
        ? { supported: true, levels: ['off', 'low', 'medium', 'high', 'max'], alwaysOn: false }
        : null);
    if (!caps) return null;
    const cur = orchestra.prefs.workerEffort ?? null;
    return {
      supported: caps.supported,
      levels: caps.levels,
      level: cur && caps.levels.includes(cur) ? cur : null,
      alwaysOn: caps.alwaysOn,
    };
  }, [orchestra, workerModelInfo, effectiveWorkerModel, effectiveWorkerProvider, effort, modelsByProvider, models]);

  const workerEffortTag =
    workerEffortState?.supported && workerEffortState.level && workerEffortState.level !== 'off'
      ? getEffortLabel(lang, workerEffortState.level)
      : null;

  const hasEffortMenu = Boolean(effort && (effort.supported || effort.alwaysOn) && onSelectEffort);

  return (
    <div className="devx-popover-anchor" ref={rootRef}>
      <button
        type="button"
        className={`devx-model-trigger${orchEnabled ? ' orchestra-on' : ''}${triggerClassName ? ` ${triggerClassName}` : ''}`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={
          orchEnabled && orchestra
            ? `${triggerLabel}${effortTag ? ` · ${effortTag}` : ''} → ${workerDisplayName}`
            : currentModel || tr(lang, 'Выбрать модель')
        }
      >
        {!orchEnabled ? (
          <>
            <span
              key={modelAnimSeq}
              className={modelAnimSeq > 0 ? 'devx-model-trigger-body animating' : 'devx-model-trigger-body'}
            >
              <ModelBrandIcon model={currentModel} provider={currentProvider} size={15} />
              <span className="devx-model-trigger-name">{triggerLabel}</span>
            </span>
            {effortTag && (
              <span
                key={effortAnimSeq}
                className={`devx-model-trigger-effort level-${effortLevelKey ?? 'auto'}${effortAnimSeq > 0 ? ' animating' : ''}`}
              >
                {effortTag}
              </span>
            )}
          </>
        ) : (
          <ModelBrandIcon model={currentModel} provider={currentProvider} size={15} />
        )}
        {orchEnabled && orchestra && (
          <span className="devx-model-trigger-orch">
            <IconArrowRight size={11} stroke={2.1} className="devx-model-trigger-arrow" />
            <ModelBrandIcon model={effectiveWorkerModel} provider={effectiveWorkerProvider} size={15} />
          </span>
        )}
        <IconChevronDown size={13} className={`devx-caret ${open ? 'rot' : ''}`} />
      </button>

      {rendered && (
        <div
          ref={menuRef}
          className={`devx-popover-menu devx-model-popover compact ${closing ? 'closing' : 'opening'}`}
          role="dialog"
          aria-label={tr(lang, 'Выбор модели')}
        >
          <div className="devx-model-head">
            <span className="devx-model-head-title">{tr(lang, 'Модель')}</span>
            {client && (
              <button
                type="button"
                className={`devx-model-search-btn ${refreshing ? 'spinning' : ''}`}
                onClick={() => void fetchAllModels(true)}
                disabled={refreshing}
                title={tr(lang, 'Обновить список моделей')}
              >
                <IconRefresh size={13} />
              </button>
            )}
          </div>

          <div className="devx-model-search compact">
            <IconSearch size={13} className="devx-model-search-icon" />
            <input
              type="text"
              autoFocus
              placeholder={tr(lang, 'Поиск моделей…')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="devx-model-search-btn"
                onClick={() => setQuery('')}
                title={tr(lang, 'Очистить')}
              >
                <IconX size={12} />
              </button>
            )}
          </div>

          {orchestra && !query.trim() && (
            <div
              className={`devx-model-orch-row${orchEnabled ? ' active' : ''}${activeCascade === 'orchestra' ? ' hovered' : ''}`}
              onMouseEnter={() => openCascade('orchestra')}
              onMouseLeave={scheduleCloseCascade}
            >
              <button
                type="button"
                className="devx-model-orch-main"
                disabled={orchestra.disabled}
                onClick={() => {
                  const next = !orchEnabled;
                  void orchestra.onChange({ enabled: next });
                  openCascade('orchestra');
                }}
              >
                <span className="devx-model-orch-ico">
                  <IconHierarchy3 size={15} stroke={1.9} />
                </span>
                <span className="devx-model-orch-label">{tr(lang, 'Оркестр')}</span>
                <span className="devx-model-orch-preview">
                  {orchEnabled ? (
                    <>
                      <ModelBrandIcon model={effectiveWorkerModel} provider={effectiveWorkerProvider} size={13} />
                      <span>
                        {workerDisplayName}
                        {workerEffortTag ? ` · ${workerEffortTag}` : ''}
                      </span>
                    </>
                  ) : (
                    <span>{tr(lang, 'Выкл.')}</span>
                  )}
                </span>
              </button>
              <button
                type="button"
                className="devx-model-orch-chevron"
                onClick={() => openCascade('orchestra')}
                title={tr(lang, 'Настроить оркестр')}
              >
                <IconChevronRight size={14} />
              </button>
            </div>
          )}

          <div className="devx-model-list compact">
            {refreshing && providerGroups.length === 0 ? (
              <div className="devx-model-empty">{tr(lang, 'Загрузка моделей…')}</div>
            ) : providerGroups.length === 0 ? (
              <div className="devx-model-empty">{tr(lang, 'Модели не найдены')}</div>
            ) : (
              providerGroups.map((group) => (
                <div key={group.providerId || '__default'} className="devx-model-group">
                  {providerGroups.length > 1 && group.providerName && (
                    <div className="devx-model-group-title">{group.providerName}</div>
                  )}
                  {group.models.map((m) => {
                    const active =
                      m.id === currentModel &&
                      (!currentProvider || !group.providerId || group.providerId === currentProvider);
                    const ctxStr = formatContextSize(m.context);
                    return (
                      <div
                        key={`${group.providerId}:${m.id}`}
                        className={`devx-model-item-wrap${active ? ' active' : ''}`}
                      >
                        <button
                          type="button"
                          className={`devx-popover-item compact devx-model-row ${active ? 'active' : ''}`}
                          title={m.id}
                          onClick={() => {
                            void onSelectModel(m.id, group.providerId || currentProvider);
                            setOpen(false);
                          }}
                        >
                          <ModelBrandIcon model={m.id} provider={group.providerId} size={14} />
                          <span className="devx-model-row-title">{m.name || m.id}</span>
                          {active && effortTag && (
                            <span className="devx-model-row-meta effort">{effortTag}</span>
                          )}
                          {ctxStr && <span className="devx-model-row-meta">{ctxStr}</span>}
                          <span className="devx-popover-item-check">
                            {active && <IconCheck size={13} />}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          {hasEffortMenu && effort && onSelectEffort && (
            <div className="devx-effort-section devx-effort-footer compact">
              {!effort.supported ? (
                <div className="devx-effort-always-on">
                  <span>{tr(lang, 'Эта модель всегда рассуждает, настройки у неё нет.')}</span>
                </div>
              ) : (
                <EffortSlider
                  levels={effort.levels}
                  value={effort.level ?? null}
                  onChange={onSelectEffort}
                />
              )}
            </div>
          )}

          {activeCascade === 'orchestra' && orchestra && (
            <div
              className={`devx-cascade-submenu side-${cascadeSide} devx-cascade-orchestra`}
              onMouseEnter={keepCascadeOpen}
              onMouseLeave={scheduleCloseCascade}
            >
              <div className="devx-cascade-orch-header">
                <span className="devx-cascade-orch-title">
                  <IconHierarchy3 size={14} stroke={1.9} />
                  <span>{tr(lang, 'Оркестр')}</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={orchEnabled}
                  disabled={orchestra.disabled}
                  className={`devx-orch-switch${orchEnabled ? ' on' : ''}`}
                  onClick={() => void orchestra.onChange({ enabled: !orchEnabled })}
                >
                  <span className="devx-orch-switch-thumb" />
                </button>
              </div>

              <div className="devx-model-search compact">
                <IconSearch size={12} className="devx-model-search-icon" />
                <input
                  type="text"
                  placeholder={tr(lang, 'Модель субагентов…')}
                  value={workerQuery}
                  onChange={(e) => setWorkerQuery(e.target.value)}
                />
                {workerQuery && (
                  <button
                    type="button"
                    className="devx-model-search-btn"
                    onClick={() => setWorkerQuery('')}
                  >
                    <IconX size={12} />
                  </button>
                )}
              </div>

              <div className="devx-model-list compact devx-cascade-models">
                {!workerQuery.trim() && (
                  <button
                    type="button"
                    className={`devx-popover-item compact devx-model-row ${!orchestra.prefs.workerModel ? 'active' : ''}`}
                    onClick={() =>
                      void orchestra.onChange({
                        enabled: true,
                        workerModel: null,
                        workerProvider: null,
                        workerEffort: null,
                      })
                    }
                  >
                    <ModelBrandIcon model={currentModel} provider={currentProvider} size={14} />
                    <span className="devx-model-row-title">{tr(lang, 'Как основная (inherit)')}</span>
                    <span className="devx-popover-item-check">
                      {!orchestra.prefs.workerModel && <IconCheck size={13} />}
                    </span>
                  </button>
                )}

                {workerProviderGroups.map((group) => (
                  <div key={`w-${group.providerId || '__default'}`} className="devx-model-group">
                    {workerProviderGroups.length > 1 && group.providerName && (
                      <div className="devx-model-group-title">{group.providerName}</div>
                    )}
                    {group.models.map((m) => {
                      const active =
                        Boolean(orchestra.prefs.workerModel) &&
                        m.id === orchestra.prefs.workerModel &&
                        (!orchestra.prefs.workerProvider || !group.providerId || group.providerId === orchestra.prefs.workerProvider);
                      const ctxStr = formatContextSize(m.context);
                      return (
                        <button
                          key={`w-${group.providerId}:${m.id}`}
                          type="button"
                          className={`devx-popover-item compact devx-model-row ${active ? 'active' : ''}`}
                          title={m.id}
                          onClick={() =>
                            void orchestra.onChange({
                              enabled: true,
                              workerModel: m.id,
                              workerProvider: group.providerId || currentProvider || null,
                              workerEffort: null,
                            })
                          }
                        >
                          <ModelBrandIcon model={m.id} provider={group.providerId} size={14} />
                          <span className="devx-model-row-title">{m.name || m.id}</span>
                          {ctxStr && <span className="devx-model-row-meta">{ctxStr}</span>}
                          <span className="devx-popover-item-check">
                            {active && <IconCheck size={13} />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>

              <div className="devx-cascade-section devx-cascade-orch-footer">
                <div className="devx-cascade-label">
                  <IconAdjustmentsHorizontal size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                  {tr(lang, 'Параллельность')} · {tr(lang, 'До {0} в очереди', 100)}
                </div>
                <div className="devx-effort-pills compact">
                  {CONCURRENCY_OPTIONS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`devx-effort-pill ${orchestra.prefs.maxConcurrent === n ? 'active' : ''}`}
                      onClick={() => void orchestra.onChange({ maxConcurrent: n })}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <div className="devx-orchestra-toggles">
                  <button
                    type="button"
                    className={`devx-orchestra-chip${orchestra.prefs.isolation === 'worktree' ? ' active' : ''}`}
                    onClick={() =>
                      void orchestra.onChange({
                        isolation: orchestra.prefs.isolation === 'worktree' ? 'shared' : 'worktree',
                      })
                    }
                  >
                    <IconGitBranch size={12} />
                    <span>{tr(lang, 'git worktree')}</span>
                  </button>
                  <button
                    type="button"
                    className={`devx-orchestra-chip${orchestra.prefs.autoApproveWorkers ? ' active' : ''}`}
                    onClick={() =>
                      void orchestra.onChange({ autoApproveWorkers: !orchestra.prefs.autoApproveWorkers })
                    }
                  >
                    <IconShieldCheck size={12} />
                    <span>{tr(lang, 'Авто-разрешение')}</span>
                  </button>
                </div>
              </div>

              {workerEffortState && (workerEffortState.supported || workerEffortState.alwaysOn) && (
                <div className="devx-effort-section devx-effort-footer compact devx-orch-effort-footer">
                  {!workerEffortState.supported ? (
                    <div className="devx-effort-always-on">
                      <IconSparkles size={12} />
                      <span>{tr(lang, 'Эта модель всегда рассуждает, настройки у неё нет.')}</span>
                    </div>
                  ) : (
                    <EffortSlider
                      levels={workerEffortState.levels}
                      value={workerEffortState.level ?? null}
                      caption={tr(lang, 'Уровень рассуждений')}
                      onChange={(lvl) => orchestra.onChange({ workerEffort: lvl })}
                    />
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

/** Compact workspace folder dropdown placed above the home composer in Agent mode. */
export const WorkspaceFolderDropdown = memo(function WorkspaceFolderDropdown({
  currentCwd,
  recentDirs,
  aliases,
  disabled,
  onSelectCwd,
  onOpenFolderPicker,
}: {
  currentCwd: string | null;
  recentDirs: string[];
  aliases?: Record<string, string>;
  disabled?: boolean;
  onSelectCwd: (cwd: string) => void;
  onOpenFolderPicker: () => void;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useDismissiblePopover(open, () => setOpen(false), rootRef);

  const isTempDir = (dir: string) => {
    const norm = dir.replace(/\\/g, '/');
    return norm === '/tmp' || norm.startsWith('/tmp/') || norm.startsWith('/private/tmp/') || norm.includes('devx-media-');
  };

  const labelFor = (dir: string) => {
    const norm = dir.trim().replace(/[\\/]+$/, '');
    return aliases?.[norm] || aliases?.[dir] || folderBaseName(dir);
  };

  const uniqueDirs = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const push = (d: string | null) => {
      if (!d) return;
      const norm = d.trim().replace(/[\\/]+$/, '');
      if (!norm || seen.has(norm) || isTempDir(norm)) return;
      seen.add(norm);
      out.push(norm);
    };
    push(currentCwd);
    for (const d of recentDirs) push(d);
    return out.slice(0, 10);
  }, [currentCwd, recentDirs]);

  return (
    <div className="devx-popover-anchor" ref={rootRef}>
      <button
        type="button"
        className="devx-ws-trigger"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={currentCwd || tr(lang, 'Выбрать рабочую папку')}
      >
        <IconFolder size={14} stroke={1.75} />
        <span>{currentCwd ? labelFor(currentCwd) : tr(lang, 'Выбрать папку')}</span>
        <IconChevronDown size={13} className={`devx-caret ${open ? 'rot' : ''}`} />
      </button>

      {open && (
        <div className="devx-popover-menu devx-ws-popover" role="menu">
          {uniqueDirs.map((dir) => {
            const active = dir === currentCwd?.trim().replace(/[\\/]+$/, '');
            return (
              <button
                key={dir}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`devx-popover-item compact ${active ? 'active' : ''}`}
                onClick={() => {
                  setOpen(false);
                  onSelectCwd(dir);
                }}
                title={dir}
              >
                <span className="devx-popover-item-icon">
                  <IconFolder size={14} />
                </span>
                <span className="devx-popover-item-body">
                  <span className="devx-popover-item-title">{labelFor(dir)}</span>
                  <span className="devx-popover-item-desc">{dir}</span>
                </span>
                <span className="devx-popover-item-check">
                  {active && <IconCheck size={14} />}
                </span>
              </button>
            );
          })}
          {uniqueDirs.length > 0 && <div className="devx-popover-divider" />}
          <button
            type="button"
            role="menuitem"
            className="devx-popover-item compact"
            onClick={() => {
              setOpen(false);
              onOpenFolderPicker();
            }}
          >
            <span className="devx-popover-item-icon">
              <IconPlus size={14} />
            </span>
            <span className="devx-popover-item-body">
              <span className="devx-popover-item-title">{tr(lang, 'Выбрать другую папку…')}</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
});

export interface CommandPopoverItem {
  id: string;
  label: string;
  desc?: string;
  icon: ReactNode;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface CommandPopoverSection {
  title: string;
  items: CommandPopoverItem[];
}

/** Full-width upward command palette triggered by the composer `+` button. */
export const CommandPlusPopover = memo(function CommandPlusPopover({
  open,
  onClose,
  sections,
}: {
  open: boolean;
  onClose: () => void;
  sections: CommandPopoverSection[];
}) {
  const lang = useAppLang();
  const flatItems = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const [activeIdx, setActiveIdx] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setActiveIdx(0);
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (flatItems.length === 0) return;
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        setActiveIdx((i) => (i + 1) % flatItems.length);
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        setActiveIdx((i) => (i - 1 + flatItems.length) % flatItems.length);
      } else if (ev.key === 'Enter') {
        const hit = flatItems[activeIdx];
        if (hit && !hit.disabled) {
          ev.preventDefault();
          onCloseRef.current();
          hit.onSelect();
        }
      }
    };
    const handleMouseDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-plus-trigger="true"]')) return;
      if (rootRef.current && target && rootRef.current.contains(target)) return;
      onCloseRef.current();
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, flatItems, activeIdx]);

  if (!open) return null;

  let cursor = 0;

  return (
    <div
      ref={rootRef}
      className="devx-cmd-popover"
      role="menu"
      aria-label={tr(lang, 'Команды и вложения')}
      onMouseDown={(e) => {
        // Prevent losing composer focus when interacting inside palette.
        e.preventDefault();
      }}
    >
      {sections.map((section) => {
        if (section.items.length === 0) return null;
        return (
          <div key={section.title} className="devx-cmd-section">
            <div className="devx-cmd-section-title">{section.title}</div>
            {section.items.map((item) => {
              const idx = cursor++;
              const highlighted = idx === activeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  className={`devx-cmd-row ${highlighted ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    if (item.disabled) return;
                    onClose();
                    item.onSelect();
                  }}
                >
                  <span className="devx-cmd-row-left">
                    <span className="devx-cmd-row-icon">{item.icon}</span>
                    <span className="devx-cmd-row-label">{item.label}</span>
                    {item.active && <span className="devx-cmd-row-badge">{tr(lang, 'вкл')}</span>}
                  </span>
                  {item.desc && <span className="devx-cmd-row-desc">{item.desc}</span>}
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
});

export type MentionKind = 'notebook' | 'project';

export interface SpaceMentionCandidate {
  id: string;
  name: string;
  kind: 'study' | 'ideas' | 'project';
  color?: string;
  icon?: string;
  subtitle?: string;
}

function getMentionKindMeta(lang: ReturnType<typeof useAppLang>, id: MentionKind): {
  id: MentionKind;
  tint: string;
  word: string;
  hint: string;
} {
  if (id === 'project') {
    return {
      id: 'project',
      tint: '#6C9BE8',
      word: tr(lang, 'Проект'),
      hint: tr(lang, 'Спросить про его инструкции, заметки и чаты'),
    };
  }
  return {
    id: 'notebook',
    tint: '#E8A05C',
    word: tr(lang, 'Блокнот'),
    hint: tr(lang, 'Спросить про его источники, заметки и план'),
  };
}

function candidateMentionKind(kind: SpaceMentionCandidate['kind']): MentionKind {
  return kind === 'project' ? 'project' : 'notebook';
}

export function filterMentionItems(
  items: SpaceMentionCandidate[],
  query: string,
): SpaceMentionCandidate[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items
    .filter((it) => it.name.toLowerCase().includes(q))
    .sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
      return aStarts - bStarts;
    });
}

export function extractAtMentionQuery(
  text: string,
  caret: number,
): { start: number; end: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = before.match(/(?:^|\s)@([^\s@\n]{0,40})$/);
  if (!match) return null;
  const full = match[0];
  const atOffset = full.lastIndexOf('@');
  const start = before.length - full.length + atOffset;
  return { start, end: caret, query: match[1] };
}

export const SpaceMentionPopover = memo(function SpaceMentionPopover({
  open,
  query = '',
  items,
  selectedIdx,
  onPick,
  kind: controlledKind,
  onKindChange,
}: {
  open: boolean;
  query?: string;
  items: SpaceMentionCandidate[];
  selectedIdx: number;
  onPick: (item: SpaceMentionCandidate) => void;
  kind?: MentionKind | null;
  onKindChange?: (kind: MentionKind | null) => void;
}) {
  const lang = useAppLang();
  const [internalKind, setInternalKind] = useState<MentionKind | null>(null);
  const kind = controlledKind !== undefined ? controlledKind : internalKind;
  const setKind = (next: MentionKind | null) => {
    setNavDir(next !== null ? 'deeper' : 'back');
    if (onKindChange) onKindChange(next);
    else setInternalKind(next);
  };

  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const [navDir, setNavDir] = useState<'deeper' | 'back' | null>(null);
  const heldRef = useRef<{ query: string; kind: MentionKind | null; items: SpaceMentionCandidate[] }>({
    query,
    kind,
    items,
  });

  if (open) {
    heldRef.current = { query, kind, items };
  }

  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!mounted) return;
    setClosing(true);
    const t = window.setTimeout(() => {
      setMounted(false);
      setClosing(false);
      setNavDir(null);
      if (onKindChange) onKindChange(null);
      else setInternalKind(null);
    }, 160);
    return () => window.clearTimeout(t);
  }, [open, mounted, onKindChange]);

  if (!mounted) return null;

  const activeQuery = open ? query : heldRef.current.query;
  const activeKind = open ? kind : heldRef.current.kind;
  const activeItems = open ? items : heldRef.current.items;
  const q = activeQuery.trim().toLowerCase();

  const kindMetas = [getMentionKindMeta(lang, 'notebook'), getMentionKindMeta(lang, 'project')];
  const visibleKinds = kindMetas.filter(
    (k) => !q || k.word.toLowerCase().startsWith(q),
  );
  const flatFound = q ? filterMentionItems(activeItems, activeQuery).slice(0, 12) : [];
  const kindMeta = activeKind ? getMentionKindMeta(lang, activeKind) : null;
  const kindItems = activeKind
    ? activeItems.filter((it) => candidateMentionKind(it.kind) === activeKind)
    : [];
  const listingFound = activeKind ? filterMentionItems(kindItems, activeQuery) : [];

  const slideClass =
    navDir === 'deeper'
      ? 'devx-mention-slide-deeper'
      : navDir === 'back'
        ? 'devx-mention-slide-back'
        : '';

  const renderItemRow = (item: SpaceMentionCandidate, riseIdx: number, isActive: boolean) => {
    const kMeta = getMentionKindMeta(lang, candidateMentionKind(item.kind));
    const tint = item.color || kMeta.tint;
    const defaultSub =
      item.kind === 'study'
        ? tr(lang, 'Учебный блокнот')
        : item.kind === 'ideas'
          ? tr(lang, 'Блокнот')
          : tr(lang, 'Проект');
    const sub = (item.subtitle || '').replace(/\n/g, ' ').trim() || defaultSub;

    return (
      <button
        key={`${item.kind}:${item.id}`}
        type="button"
        className={`devx-mention-row devx-mention-rise${isActive ? ' active' : ''}`}
        style={{ animationDelay: `${Math.min(riseIdx * 34, 260)}ms` }}
        onClick={() => onPick(item)}
      >
        <span
          className="devx-mention-badge"
          style={{ background: hexToTint(tint, 0.16), color: tint }}
        >
          <SpaceGlyph icon={item.icon || (item.kind === 'project' ? 'folder' : 'book')} size={22} color={tint} />
        </span>
        <span className="devx-mention-row-text">
          <span className="devx-mention-row-title">{item.name}</span>
          <span className="devx-mention-row-sub">{sub}</span>
        </span>
      </button>
    );
  };

  return (
    <div
      className={`devx-mention-card${closing ? ' closing' : ' opening'}`}
      role="listbox"
      onMouseDown={(e) => {
        e.preventDefault();
      }}
    >
      <div key={activeKind || 'menu'} className={`devx-mention-level ${slideClass}`}>
        {activeKind === null ? (
          <div className="devx-mention-menu">
            {!q && <div className="devx-mention-title">{tr(lang, 'Упомянуть')}</div>}
            <div className="devx-mention-scroll">
              {visibleKinds.map((k, idx) => {
                const count = activeItems.filter((it) => candidateMentionKind(it.kind) === k.id).length;
                const has = count > 0;
                const KindIcon = k.id === 'project' ? IconFolder : IconBook2;
                const isActive = idx === selectedIdx && flatFound.length === 0;
                return (
                  <button
                    key={k.id}
                    type="button"
                    disabled={!has}
                    className={`devx-mention-row devx-mention-rise${!has ? ' disabled' : ''}${isActive ? ' active' : ''}`}
                    style={{ animationDelay: `${Math.min(idx * 34, 260)}ms` }}
                    onClick={() => {
                      if (has) setKind(k.id);
                    }}
                  >
                    <span
                      className="devx-mention-badge"
                      style={{
                        background: hexToTint(k.tint, 0.16),
                        color: k.tint,
                        opacity: has ? 1 : 0.45,
                      }}
                    >
                      <KindIcon size={22} stroke={1.9} />
                    </span>
                    <span className="devx-mention-row-text">
                      <span className={`devx-mention-row-title${!has ? ' muted' : ''}`}>
                        {k.word}
                      </span>
                      <span className="devx-mention-row-sub">
                        {has ? k.hint : tr(lang, 'Пока пусто')}
                      </span>
                    </span>
                    {has && (
                      <span className="devx-mention-kind-right">
                        <span className="devx-mention-count">{count}</span>
                        <IconChevronRight size={20} stroke={1.8} />
                      </span>
                    )}
                  </button>
                );
              })}

              {flatFound.map((item, idx) =>
                renderItemRow(
                  item,
                  visibleKinds.length + idx,
                  idx === selectedIdx,
                ),
              )}

              {visibleKinds.length === 0 && flatFound.length === 0 && (
                <div className="devx-mention-empty">{tr(lang, 'Ничего не найдено')}</div>
              )}
            </div>
          </div>
        ) : (
          <div className="devx-mention-listing">
            <button
              type="button"
              className="devx-mention-back-head"
              onClick={() => setKind(null)}
            >
              <span className="devx-mention-back-circle">
                <IconArrowLeft size={18} stroke={2} />
              </span>
              {kindMeta && (
                <>
                  {kindMeta.id === 'project' ? (
                    <IconFolder size={20} stroke={1.9} style={{ color: kindMeta.tint, flexShrink: 0 }} />
                  ) : (
                    <IconBook2 size={20} stroke={1.9} style={{ color: kindMeta.tint, flexShrink: 0 }} />
                  )}
                  <span className="devx-mention-back-title">{kindMeta.word}</span>
                </>
              )}
              <span className="devx-mention-count">{kindItems.length}</span>
            </button>

            <div className="devx-mention-scroll listing">
              {listingFound.map((item, idx) =>
                renderItemRow(item, idx, idx === selectedIdx),
              )}
              {listingFound.length === 0 && (
                <div className="devx-mention-empty">{tr(lang, 'Ничего не найдено')}</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
