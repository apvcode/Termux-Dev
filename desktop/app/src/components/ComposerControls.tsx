import { memo, ReactNode, RefObject, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconBolt,
  IconBook2,
  IconCheck,
  IconChevronDown,
  IconFlame,
  IconFolder,
  IconPlus,
  IconSearch,
  IconShieldCheck,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../api/coreClient';
import { tr, useAppLang } from '../i18n';
import type { ModelInfo, ProviderInfo, SessionState } from '../stores/agentStore';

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
  const rootRef = useRef<HTMLDivElement | null>(null);
  useDismissiblePopover(open, () => setOpen(false), rootRef);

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
        {renderExecModeIcon(value, 14)}
        <span>{activeMeta.label}</span>
        <IconChevronDown size={13} className={`devx-caret ${open ? 'rot' : ''}`} />
      </button>

      {open && (
        <div className="devx-popover-menu devx-mode-popover" role="menu">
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

/** Right-aligned upward popover for selecting provider, model, and optional reasoning effort. */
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

  const [selectedProvider, setSelectedProvider] = useState<string>(currentProvider || '');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useDismissiblePopover(open, () => setOpen(false), rootRef);

  useEffect(() => {
    if (currentProvider) setSelectedProvider(currentProvider);
  }, [currentProvider]);

  const fetchModels = async (providerId?: string) => {
    if (!client) return;
    setLoading(true);
    try {
      const res = await client.call<{ models: ModelInfo[] }>(
        'models.list',
        providerId ? { provider: providerId } : {},
      );
      onModelsLoaded(Array.isArray(res?.models) ? res.models : []);
    } catch {
      // Keep current model fallback visible even if endpoint is unreachable.
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    if (models.length === 0 && client) {
      void fetchModels(selectedProvider || currentProvider);
    }
  }, [open]);

  const modelChoices = useMemo(() => {
    const base =
      currentModel && !models.some((m) => m.id === currentModel)
        ? [{ id: currentModel, name: currentModel, context: null }, ...models]
        : models;
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (m) => m.id.toLowerCase().includes(q) || (m.name && m.name.toLowerCase().includes(q)),
    );
  }, [models, currentModel, query]);

  const activeChoice = modelChoices.find((m) => m.id === currentModel);
  const triggerLabel = activeChoice?.name || currentModel || tr(lang, 'Выбрать модель');
  const effortTag = effort?.supported ? effort.level || 'auto' : null;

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
        {effortTag && <span className="devx-model-trigger-effort">{effortTag}</span>}
        <IconChevronDown size={13} className={`devx-caret ${open ? 'rot' : ''}`} />
      </button>

      {open && (
        <div className="devx-popover-menu devx-model-popover" role="dialog" aria-label={tr(lang, 'Выбор модели')}>
          {providers.length > 0 && (
            <div className="devx-model-providers">
              {providers.map((p) => {
                const active = (selectedProvider || currentProvider) === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`devx-provider-pill ${active ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedProvider(p.id);
                      void fetchModels(p.id);
                    }}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          )}

          {models.length > 6 && (
            <div className="devx-model-search">
              <IconSearch size={13} />
              <input
                type="text"
                autoFocus
                placeholder={tr(lang, 'Поиск модели…')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          )}

          <div className="devx-model-list">
            {loading && modelChoices.length === 0 ? (
              <div className="devx-model-empty">{tr(lang, 'Загрузка моделей…')}</div>
            ) : modelChoices.length === 0 ? (
              <div className="devx-model-empty">{tr(lang, 'Модели не найдены')}</div>
            ) : (
              modelChoices.map((m) => {
                const active = m.id === currentModel;
                const ctxStr = formatContextSize(m.context);
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`devx-popover-item compact ${active ? 'active' : ''}`}
                    onClick={() => {
                      setOpen(false);
                      void onSelectModel(m.id, selectedProvider || currentProvider);
                    }}
                  >
                    <span className="devx-popover-item-body">
                      <span className="devx-popover-item-title">{m.name || m.id}</span>
                      {m.name && m.name !== m.id && (
                        <span className="devx-popover-item-desc">{m.id}</span>
                      )}
                    </span>
                    {ctxStr && <span className="devx-model-ctx">{ctxStr}</span>}
                    <span className="devx-popover-item-check">
                      {active && <IconCheck size={14} />}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {effort?.supported && onSelectEffort && (
            <div className="devx-effort-footer">
              <span className="devx-effort-label">{tr(lang, 'Рассуждение')}</span>
              <div className="devx-effort-pills">
                <button
                  type="button"
                  className={`devx-effort-pill ${!effort.level ? 'active' : ''}`}
                  onClick={() => void onSelectEffort(null)}
                >
                  auto
                </button>
                {effort.levels.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    className={`devx-effort-pill ${effort.level === lvl ? 'active' : ''}`}
                    onClick={() => void onSelectEffort(lvl)}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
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
