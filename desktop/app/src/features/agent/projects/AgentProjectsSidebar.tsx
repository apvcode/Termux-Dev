import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  IconChevronRight,
  IconCopy,
  IconEdit,
  IconEye,
  IconEyeOff,
  IconFolder,
  IconFolderOpen,
  IconListCheck,
  IconMessageOff,
  IconPin,
  IconPinnedOff,
  IconPlus,
  IconSettings,
} from '@tabler/icons-react';
import type { SessionListItem } from '../../../api/coreClient';
import { isTauriRuntime } from '../../../api/coreClient';
import { SmoothCollapse } from '../../../components/SmoothCollapse';
import { type LangId, tr } from '../../../i18n';
import { useAgentProjectsStore } from '../../../stores/agentProjectsStore';
import { PlanStepDots } from '../ComposerPlanDock';
import { NO_PROJECT_KEY, type ProjectGroup } from './groupSessions';

interface AgentProjectsSidebarProps {
  groups: ProjectGroup[];
  hiddenCount: number;
  activeSessionId: string | null;
  renderSessionRow: (item: SessionListItem) => ReactNode;
  onNewChat: (path: string | null) => void;
  onOpenProject: (path: string) => void;
  onOpenFolder: (path: string) => void;
  onSelectGroupSessions: (sessionIds: string[]) => void;
  onDeleteGroupSessions: (groupName: string, sessionIds: string[]) => void;
  lang: LangId;
}

interface MenuState {
  group: ProjectGroup;
  x: number;
  y: number;
}

export function AgentProjectsSidebar({
  groups,
  hiddenCount,
  activeSessionId,
  renderSessionRow,
  onNewChat,
  onOpenProject,
  onOpenFolder,
  onSelectGroupSessions,
  onDeleteGroupSessions,
  lang,
}: AgentProjectsSidebarProps) {
  const collapsed = useAgentProjectsStore((s) => s.collapsed);
  const toggleCollapsed = useAgentProjectsStore((s) => s.toggleCollapsed);
  const setCollapsed = useAgentProjectsStore((s) => s.setCollapsed);
  const setAlias = useAgentProjectsStore((s) => s.setAlias);
  const togglePin = useAgentProjectsStore((s) => s.togglePin);
  const toggleHidden = useAgentProjectsStore((s) => s.toggleHidden);
  const showHidden = useAgentProjectsStore((s) => s.showHidden);
  const setShowHidden = useAgentProjectsStore((s) => s.setShowHidden);

  const [menu, setMenu] = useState<MenuState | null>(null);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const canOpenFolder = isTauriRuntime();

  // Auto-expand the group containing the active session only when switching to a different session.
  const lastAutoExpandedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeSessionId) {
      lastAutoExpandedRef.current = null;
      return;
    }
    if (activeSessionId === lastAutoExpandedRef.current) return;
    const owner = groups.find((g) => g.sessions.some((s) => s.id === activeSessionId));
    if (!owner) return;
    lastAutoExpandedRef.current = activeSessionId;
    if (useAgentProjectsStore.getState().collapsed[owner.key]) {
      setCollapsed(owner.key, false);
    }
  }, [activeSessionId, groups, setCollapsed]);

  // Focus inline rename input when opened.
  useEffect(() => {
    if (renamingKey) {
      const raf = window.requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
      return () => window.cancelAnimationFrame(raf);
    }
    return undefined;
  }, [renamingKey]);

  // Dismiss context menu on outside click / escape / scroll.
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    const onScroll = () => setMenu(null);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [menu]);

  const openMenuAt = (group: ProjectGroup, x: number, y: number) => {
    const maxW = window.innerWidth - 220;
    const maxH = window.innerHeight - 280;
    setMenu({
      group,
      x: Math.max(8, Math.min(x, maxW)),
      y: Math.max(8, Math.min(y, maxH)),
    });
  };

  const commitRename = (group: ProjectGroup) => {
    setAlias(group.key, renameDraft);
    setRenamingKey(null);
  };

  return (
    <div className="devx-proj-sidebar">
      {groups.map((group) => {
        const isNone = group.key === NO_PROJECT_KEY;
        const isOpen = !collapsed[group.key];
        const isRenaming = renamingKey === group.key;
        const displayName = isNone && group.name === 'Без проекта' ? tr(lang, 'Без проекта') : group.name;

        return (
          <div
            key={group.key}
            className={`devx-proj-group${group.hidden ? ' is-hidden' : ''}${menu?.group.key === group.key ? ' menu-open' : ''}`}
          >
            <div
              className="devx-proj-group-head"
              role="button"
              tabIndex={0}
              onClick={() => {
                if (!isRenaming) toggleCollapsed(group.key);
              }}
              onKeyDown={(e) => {
                if (isRenaming) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggleCollapsed(group.key);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                openMenuAt(group, e.clientX, e.clientY);
              }}
              title={group.path || displayName}
            >
              <span className={`devx-proj-chevron${isOpen ? ' open' : ''}`}>
                <IconChevronRight size={13} stroke={2} />
              </span>
              <span className="devx-proj-folder-ico">
                {isOpen ? <IconFolderOpen size={14} stroke={1.8} /> : <IconFolder size={14} stroke={1.8} />}
              </span>
              {isRenaming ? (
                <input
                  ref={renameInputRef}
                  type="text"
                  className="devx-proj-rename-input"
                  value={renameDraft}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') commitRename(group);
                    else if (e.key === 'Escape') setRenamingKey(null);
                  }}
                  onBlur={() => commitRename(group)}
                />
              ) : (
                <span className="devx-proj-group-name">{displayName}</span>
              )}
              {!isRenaming && (
                <>
                  {group.pinned && <IconPin size={11} className="devx-proj-pin-ico" />}
                  {group.running && <PlanStepDots size={12} className="devx-sess-running-dots" />}
                  <span className="devx-proj-group-count">{group.sessions.length}</span>
                </>
              )}
              {!isRenaming && (
                <div className="devx-proj-group-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="devx-proj-act-btn"
                    title={tr(lang, 'Новый чат в этом проекте')}
                    aria-label={tr(lang, 'Новый чат в этом проекте')}
                    onClick={() => onNewChat(group.path)}
                  >
                    <IconPlus size={13} stroke={2} />
                  </button>
                </div>
              )}
            </div>

            <SmoothCollapse open={isOpen} exitMs={220}>
              <div className="devx-proj-group-body">
                {group.sessions.map((item) => renderSessionRow(item))}
              </div>
            </SmoothCollapse>
          </div>
        );
      })}

      {hiddenCount > 0 && (
        <button
          type="button"
          className="devx-proj-hidden-toggle"
          onClick={() => setShowHidden(!showHidden)}
        >
          {showHidden ? <IconEyeOff size={13} /> : <IconEye size={13} />}
          <span>
            {showHidden
              ? tr(lang, 'Скрыть скрытые проекты')
              : `${tr(lang, 'Показать скрытые')} (${hiddenCount})`}
          </span>
        </button>
      )}

      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="devx-chat-menu-popup"
            style={{ left: menu.x, top: menu.y, zIndex: 1000 }}
          >
            {menu.group.path && (
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => {
                  const p = menu.group.path!;
                  setMenu(null);
                  onOpenProject(p);
                }}
              >
                <IconSettings size={17} stroke={1.8} />
                <span>{tr(lang, 'Открыть проект')}</span>
              </button>
            )}
            <button
              type="button"
              className="devx-pop-menu-item"
              onClick={() => {
                const p = menu.group.path;
                setMenu(null);
                onNewChat(p);
              }}
            >
              <IconPlus size={17} stroke={1.8} />
              <span>{tr(lang, 'Новый чат')}</span>
            </button>
            {menu.group.sessions.length > 0 && (
              <button
                type="button"
                className="devx-pop-menu-item"
                onClick={() => {
                  const ids = menu.group.sessions.map((s) => s.id);
                  setMenu(null);
                  onSelectGroupSessions(ids);
                }}
              >
                <IconListCheck size={17} stroke={1.8} />
                <span>{tr(lang, 'Выбрать чаты')}</span>
              </button>
            )}
            {menu.group.path && (
              <>
                <button
                  type="button"
                  className="devx-pop-menu-item"
                  onClick={() => {
                    togglePin(menu.group.key);
                    setMenu(null);
                  }}
                >
                  {menu.group.pinned ? <IconPinnedOff size={17} stroke={1.8} /> : <IconPin size={17} stroke={1.8} />}
                  <span>{menu.group.pinned ? tr(lang, 'Открепить') : tr(lang, 'Закрепить')}</span>
                </button>
                <button
                  type="button"
                  className="devx-pop-menu-item"
                  onClick={() => {
                    const g = menu.group;
                    setMenu(null);
                    setRenameDraft(g.name);
                    setRenamingKey(g.key);
                  }}
                >
                  <IconEdit size={17} stroke={1.8} />
                  <span>{tr(lang, 'Переименовать')}</span>
                </button>
                <button
                  type="button"
                  className="devx-pop-menu-item"
                  onClick={() => {
                    toggleHidden(menu.group.key);
                    setMenu(null);
                  }}
                >
                  {menu.group.hidden ? <IconEye size={17} stroke={1.8} /> : <IconEyeOff size={17} stroke={1.8} />}
                  <span>{menu.group.hidden ? tr(lang, 'Показать') : tr(lang, 'Скрыть')}</span>
                </button>
                {canOpenFolder && (
                  <button
                    type="button"
                    className="devx-pop-menu-item"
                    onClick={() => {
                      const p = menu.group.path!;
                      setMenu(null);
                      onOpenFolder(p);
                    }}
                  >
                    <IconFolderOpen size={17} stroke={1.8} />
                    <span>{tr(lang, 'Открыть папку')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="devx-pop-menu-item"
                  onClick={() => {
                    const p = menu.group.path!;
                    void navigator.clipboard?.writeText(p).catch(() => {});
                    setMenu(null);
                  }}
                >
                  <IconCopy size={17} stroke={1.8} />
                  <span>{tr(lang, 'Скопировать путь')}</span>
                </button>
              </>
            )}
            {menu.group.sessions.length > 0 && (
              <button
                type="button"
                className="devx-pop-menu-item"
                style={{ color: 'var(--devx-danger)' }}
                onClick={() => {
                  const name =
                    menu.group.key === NO_PROJECT_KEY && menu.group.name === 'Без проекта'
                      ? tr(lang, 'Без проекта')
                      : menu.group.name;
                  const ids = menu.group.sessions.map((s) => s.id);
                  setMenu(null);
                  onDeleteGroupSessions(name, ids);
                }}
              >
                <IconMessageOff size={17} stroke={1.8} />
                <span>{tr(lang, 'Удалить все чаты')}</span>
              </button>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
