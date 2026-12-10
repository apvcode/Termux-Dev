import { memo, ReactNode, RefObject, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconBolt,
  IconBook2,
  IconCheck,
  IconChevronDown,
  IconFlame,
  IconFolder,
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

function getEffortMeaning(lang: ReturnType<typeof useAppLang>, lvl: string): string {
  switch (lvl) {
    case 'off':
      return tr(lang, 'без рассуждений');
    case 'low':
      return tr(lang, 'лёгкие рассуждения');
    case 'normal':
      return tr(lang, 'сбалансированно');
    case 'high':
      return tr(lang, 'глубокие рассуждения');
    case 'xhigh':
      return tr(lang, 'очень глубокие рассуждения');
    case 'max':
      return tr(lang, 'максимальные рассуждения');
    default:
      return lvl;
  }
}

/** Right-aligned upward popover for selecting model (grouped by provider) and reasoning effort, styled like DevX Android. */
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
  const [refreshing, setRefreshing] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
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
    const t = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
      setQuery('');
    }, 170);
    return () => window.clearTimeout(t);
  }, [open, rendered]);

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
          if (Array.isArray(item.models) && (item.models.length > 0 || !nextMap[item.id])) {
            nextMap[item.id] = item.models;
          }
        }
        setModelsByProvider(nextMap);
        if (currentProvider && Array.isArray(nextMap[currentProvider])) {
          onModelsLoaded(nextMap[currentProvider]);
        }
        return;
      }
    } catch {
      // Fallback to single-provider list if models.listAll is unavailable on an older host.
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
    const hasAnyCached =
      Object.values(modelsByProvider).some((arr) => arr.length > 0) || models.length > 0;
    if (!hasAnyCached) {
      void fetchAllModels(false);
    }
  }, [open]);

  const providerGroups = useMemo(() => {
    const groups: Array<{ providerId: string; providerName: string; models: ModelInfo[] }> = [];
    const seenProviders = new Set<string>();
    const q = query.trim().toLowerCase();

    const pushGroup = (providerId: string, providerName: string, list: ModelInfo[]) => {
      if (seenProviders.has(providerId)) return;
      seenProviders.add(providerId);
      const withCurrent =
        currentModel &&
        (providerId === currentProvider || (!currentProvider && groups.length === 0)) &&
        !list.some((m) => m.id === currentModel)
          ? [{ id: currentModel, name: currentModel, context: null }, ...list]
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

    for (const p of providers) {
      const cached = modelsByProvider[p.id];
      const fallback = p.id === currentProvider ? models : [];
      const list = cached && cached.length > 0 ? cached : fallback;
      if (list.length > 0 || p.id === currentProvider) {
        pushGroup(p.id, p.name, list);
      }
    }

    if (groups.length === 0 && (models.length > 0 || currentModel)) {
      pushGroup(currentProvider || '', currentProvider || tr(lang, 'Модели'), models);
    }

    return groups;
  }, [providers, modelsByProvider, models, currentProvider, currentModel, query, lang]);

  const activeChoice = useMemo(() => {
    const provList = currentProvider ? modelsByProvider[currentProvider] : undefined;
    const fromProv = provList?.find((m) => m.id === currentModel);
    if (fromProv) return fromProv;
    return models.find((m) => m.id === currentModel);
  }, [modelsByProvider, models, currentProvider, currentModel]);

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

  return (
    <div className="devx-popover-anchor" ref={rootRef}>
      <button
        type="button"
        className="devx-model-trigger"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={currentModel || tr(lang, 'Выбрать модель')}
      >
        <span className="devx-model-trigger-name">{triggerLabel}</span>
        {effortTag && (
          <span className="devx-model-trigger-sep" aria-hidden="true" />
        )}
        {effortTag && (
          <span
            key={effortAnimSeq}
            className={`devx-model-trigger-effort level-${effortLevelKey ?? 'auto'}${effortAnimSeq > 0 ? ' animating' : ''}`}
          >
            {effortTag}
          </span>
        )}
        <IconChevronDown size={13} className={`devx-caret ${open ? 'rot' : ''}`} />
      </button>

      {rendered && (
        <div
          className={`devx-popover-menu devx-model-popover ${closing ? 'closing' : 'opening'}`}
          role="dialog"
          aria-label={tr(lang, 'Выбор модели')}
        >
          {effort && (effort.supported || effort.alwaysOn) && onSelectEffort && (
            <div className="devx-effort-section devx-effort-footer">
              {!effort.supported ? (
                <div className="devx-effort-always-on">
                  <IconSparkles size={13} />
                  <span>{tr(lang, 'Эта модель всегда рассуждает, настройки у неё нет.')}</span>
                </div>
              ) : (
                <>
                  <div className="devx-effort-header">
                    <span className="devx-effort-label">{tr(lang, 'Уровень рассуждений')}</span>
                  </div>
                  <div className="devx-effort-pills">
                    <button
                      type="button"
                      className={`devx-effort-pill ${!effort.level ? 'active' : ''}`}
                      onClick={() => void onSelectEffort(null)}
                    >
                      {tr(lang, 'Авто')}
                    </button>
                    {effort.levels.map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        className={`devx-effort-pill ${effort.level === lvl ? 'active' : ''}`}
                        onClick={() => void onSelectEffort(lvl)}
                      >
                        {getEffortLabel(lang, lvl)}
                      </button>
                    ))}
                  </div>
                  <div className={`devx-effort-meaning-wrap ${effort.level ? 'shown' : ''}`}>
                    <div className="devx-effort-meaning-inner">
                      {effort.level && (
                        <span key={effort.level} className="devx-effort-meaning">
                          {getEffortMeaning(lang, effort.level)}
                        </span>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="devx-model-search">
            <IconSearch size={14} className="devx-model-search-icon" />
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
                <IconX size={13} />
              </button>
            )}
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

          <div className="devx-model-list">
            {refreshing && providerGroups.length === 0 ? (
              <div className="devx-model-empty">{tr(lang, 'Загрузка моделей…')}</div>
            ) : providerGroups.length === 0 ? (
              <div className="devx-model-empty">{tr(lang, 'Модели не найдены')}</div>
            ) : (
              providerGroups.map((group) => (
                <div key={group.providerId || '__default'} className="devx-model-group">
                  {group.providerName && (
                    <div className="devx-model-group-title">{group.providerName}</div>
                  )}
                  {group.models.map((m) => {
                    const active =
                      m.id === currentModel &&
                      (!currentProvider || !group.providerId || group.providerId === currentProvider);
                    const ctxStr = formatContextSize(m.context);
                    return (
                      <button
                        key={`${group.providerId}:${m.id}`}
                        type="button"
                        className={`devx-popover-item compact devx-model-row ${active ? 'active' : ''}`}
                        onClick={() => {
                          setOpen(false);
                          void onSelectModel(m.id, group.providerId || currentProvider);
                        }}
                      >
                        <span className="devx-popover-item-body">
                          <span className="devx-popover-item-title">{m.name || m.id}</span>
                          {m.name && m.name !== m.id && (
                            <span className="devx-popover-item-desc">{m.id}</span>
                          )}
                        </span>
                        {m.viaAnthropic && (
                          <span className="devx-model-badge">Anthropic</span>
                        )}
                        {ctxStr && <span className="devx-model-ctx">{ctxStr}</span>}
                        <span className="devx-popover-item-check">
                          {active && <IconCheck size={14} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
});

/** Compact workspace folder dropdown placed above the home composer in Agent mode. */
export const WorkspaceFolderDropdown = memo(function WorkspaceFolderDropdown({
  currentCwd,
  recentDirs,
  disabled,
  onSelectCwd,
  onOpenFolderPicker,
}: {
  currentCwd: string | null;
  recentDirs: string[];
  disabled?: boolean;
  onSelectCwd: (cwd: string) => void;
  onOpenFolderPicker: () => void;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useDismissiblePopover(open, () => setOpen(false), rootRef);

  const uniqueDirs = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    if (currentCwd) {
      seen.add(currentCwd);
      out.push(currentCwd);
    }
    for (const d of recentDirs) {
      if (d && !seen.has(d)) {
        seen.add(d);
        out.push(d);
      }
    }
    return out.slice(0, 6);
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
        <span>{currentCwd ? folderBaseName(currentCwd) : tr(lang, 'Выбрать папку')}</span>
        <IconChevronDown size={13} className={`devx-caret ${open ? 'rot' : ''}`} />
      </button>

      {open && (
        <div className="devx-popover-menu devx-ws-popover" role="menu">
          {uniqueDirs.map((dir) => {
            const active = dir === currentCwd;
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
                  <span className="devx-popover-item-title">{folderBaseName(dir)}</span>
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

export interface SpaceMentionCandidate {
  id: string;
  name: string;
  kind: 'study' | 'ideas' | 'project';
  color?: string;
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
  items,
  selectedIdx,
  onPick,
}: {
  open: boolean;
  items: SpaceMentionCandidate[];
  selectedIdx: number;
  onPick: (item: SpaceMentionCandidate) => void;
}) {
  const lang = useAppLang();
  if (!open || items.length === 0) return null;

  return (
    <div
      className="devx-slash-popup"
      role="listbox"
      onMouseDown={(e) => {
        e.preventDefault();
      }}
    >
      {items.map((item, idx) => (
        <button
          key={`${item.kind}:${item.id}`}
          type="button"
          className={`devx-slash-item ${idx === selectedIdx ? 'active' : ''}`}
          onClick={() => onPick(item)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span
              className="devx-project-dot"
              style={{
                background: item.color || 'var(--devx-accent)',
                width: 8,
                height: 8,
                borderRadius: 999,
                flexShrink: 0,
              }}
            />
            {item.kind === 'project' ? <IconFolder size={15} /> : <IconBook2 size={15} />}
            <span className="devx-slash-cmd">@{item.name}</span>
          </span>
          <span className="devx-slash-desc">
            {item.kind === 'study'
              ? tr(lang, 'Учебный блокнот')
              : item.kind === 'ideas'
                ? tr(lang, 'Блокнот')
                : tr(lang, 'Проект')}
          </span>
        </button>
      ))}
    </div>
  );
});
