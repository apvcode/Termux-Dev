import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  IconArchive,
  IconCopy,
  IconDotsVertical,
  IconEdit,
  IconMessagePlus,
  IconPin,
  IconPlus,
  IconSearch,
  IconTrash,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { hexToTint, SpaceGlyph } from '../../components/SpaceLook';
import { tr, useAppLang } from '../../i18n';
import type { ChatListItem, ProjectRecord } from '../../stores/chatStore';
import type { SourceRecord, SpaceMemoryNote } from '../../stores/notebookStore';
import { AndroidModal, PillButton, SettingsToast } from '../settings/SettingsPrimitives';
import { normalizeSpaceFromProject, resolveTintColor } from '../spaces/spaceHelpers';
import { UnifiedSpacePage } from '../spaces/UnifiedSpacePage';

interface ProjectFullPayload {
  project: ProjectRecord;
  sources: SourceRecord[];
  memoryNotes: SpaceMemoryNote[];
}

interface ProjectsViewProps {
  client: DesktopCoreClient | null;
  connected: boolean;
  projects: ProjectRecord[];
  chats: ChatListItem[];
  onRefreshList: () => void;
  onOpenChat: (chatId: string) => void;
  onStartProjectChat: (projectId: string, initialPrompt?: string) => void;
  onEditProject: (project: ProjectRecord) => void;
  onCreateProject: () => void;
  requestedProjectId?: string | null;
  onRequestedProjectHandled?: () => void;
}

export function ProjectsView({
  client,
  connected,
  projects,
  chats,
  onRefreshList,
  onOpenChat,
  onStartProjectChat,
  onEditProject,
  onCreateProject,
  requestedProjectId,
  onRequestedProjectHandled,
}: ProjectsViewProps) {
  const lang = useAppLang();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [projectDetail, setProjectDetail] = useState<ProjectFullPayload | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectRecord | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind?: 'info' | 'error' } | null>(null);

  const loadProjectDetail = useCallback(
    async (id: string) => {
      if (!client) return;
      try {
        const res = await client.call<ProjectFullPayload>('project.get', { projectId: id });
        setProjectDetail(res);
      } catch {
        // Fallback to list record if project.get fails
        const p = projects.find((x) => x.id === id);
        if (p) setProjectDetail({ project: p, sources: [], memoryNotes: [] });
      }
    },
    [client, projects],
  );

  const openProject = useCallback(
    async (id: string) => {
      setMenuId(null);
      setSelectedId(id);
      setLoadingDetail(true);
      try {
        await loadProjectDetail(id);
      } finally {
        setLoadingDetail(false);
      }
    },
    [loadProjectDetail],
  );

  useEffect(() => {
    if (requestedProjectId && client) {
      void openProject(requestedProjectId);
      onRequestedProjectHandled?.();
    }
  }, [requestedProjectId, client, openProject, onRequestedProjectHandled]);

  // Sync projectDetail when list updates (e.g., after ProjectModal save or backend event)
  useEffect(() => {
    if (!selectedId) {
      setProjectDetail(null);
      return;
    }
    const found = projects.find((p) => p.id === selectedId);
    if (!found) {
      setSelectedId(null);
      setProjectDetail(null);
      return;
    }
    setProjectDetail((prev) =>
      prev && prev.project.id === found.id ? { ...prev, project: found } : prev,
    );
  }, [projects, selectedId]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest('.devx-nb-overflow-wrap')) {
        setMenuId(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  const togglePinProject = async (proj: ProjectRecord) => {
    if (!client) return;
    setMenuId(null);
    try {
      await client.call('project.update', { projectId: proj.id, pinned: !proj.pinned });
      onRefreshList();
      if (selectedId === proj.id) await loadProjectDetail(proj.id);
      setToast({ msg: !proj.pinned ? tr(lang, 'Проект закреплён') : tr(lang, 'Откреплено') });
    } catch {}
  };

  const duplicateProject = async (projId: string) => {
    if (!client) return;
    setMenuId(null);
    try {
      const res = await client.call<{ project: ProjectRecord }>('project.duplicate', {
        projectId: projId,
      });
      onRefreshList();
      setToast({ msg: tr(lang, 'Создана копия «{0}»', res.project.name) });
    } catch (err: any) {
      setToast({ msg: err?.message || tr(lang, 'Не удалось дублировать проект'), kind: 'error' });
    }
  };

  const deleteProject = async (projId: string) => {
    if (!client) return;
    setMenuId(null);
    try {
      await client.call('project.delete', { projectId: projId });
      if (selectedId === projId) {
        setSelectedId(null);
        setProjectDetail(null);
      }
      onRefreshList();
      setToast({ msg: tr(lang, 'Проект удалён') });
    } catch (err: any) {
      setToast({ msg: err?.message || tr(lang, 'Не удалось удалить проект'), kind: 'error' });
    }
  };

  const visibleProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects
      .filter((p) => (showArchived ? p.archived : !p.archived))
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          (p.description || '').toLowerCase().includes(q),
      )
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [projects, search, showArchived]);

  // Unified Full-Screen Project Page (1:1 Android parity)
  if (selectedId && client) {
    const fallbackProj = projects.find((p) => p.id === selectedId);
    const activeDetail =
      projectDetail ??
      (fallbackProj ? { project: fallbackProj, sources: [], memoryNotes: [] } : null);

    if (loadingDetail && !activeDetail) {
      return (
        <section className="devx-projects-stage devx-sp-list-stage">
          <div className="devx-projects-empty">{tr(lang, 'Загрузка проекта…')}</div>
        </section>
      );
    }

    if (activeDetail) {
      const unified = normalizeSpaceFromProject(
        activeDetail.project,
        activeDetail.sources || [],
        activeDetail.memoryNotes || [],
      );

      return (
        <UnifiedSpacePage
          client={client}
          space={unified}
          chats={chats}
          onBack={() => {
            setSelectedId(null);
            setProjectDetail(null);
          }}
          onRefreshSpace={() => loadProjectDetail(activeDetail.project.id)}
          onRefreshLists={onRefreshList}
          onEditLook={() => onEditProject(activeDetail.project)}
          onStartChat={(initialPrompt) => onStartProjectChat(activeDetail.project.id, initialPrompt)}
          onOpenChat={onOpenChat}
          onDeleted={() => {
            setSelectedId(null);
            setProjectDetail(null);
            onRefreshList();
          }}
        />
      );
    }
  }

  return (
    <section className="devx-projects-stage devx-sp-list-stage">
      <SettingsToast message={toast?.msg ?? null} kind={toast?.kind} onClear={() => setToast(null)} />

      <div className="devx-projects-header devx-sp-list-header">
        <div>
          <h1 className="devx-projects-title devx-sp-list-title">{tr(lang, 'Проекты')}</h1>
          <p className="devx-projects-sub">
            {tr(lang, 'Группируйте чаты, источники, базу знаний и общие системные инструкции для модели.')}
          </p>
        </div>
        <div className="devx-nb-header-btns">
          {projects.length >= 4 && (
            <div className="devx-sp-pill-search compact">
              <IconSearch size={15} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tr(lang, 'Поиск…')}
              />
            </div>
          )}
          <button
            type="button"
            className={`devx-nb-template-pill ${showArchived ? 'active' : ''}`}
            onClick={() => setShowArchived((v) => !v)}
          >
            <IconArchive size={14} />
            <span>{showArchived ? tr(lang, 'Активные') : tr(lang, 'Архив')}</span>
          </button>
          <PillButton variant="primary" disabled={!connected} onClick={onCreateProject}>
            <IconPlus size={15} />
            <span>{tr(lang, 'Создать проект')}</span>
          </PillButton>
        </div>
      </div>

      {visibleProjects.length === 0 ? (
        <div className="devx-projects-empty">
          {showArchived
            ? tr(lang, 'В архиве пока нет проектов.')
            : tr(lang, 'Проектов пока нет. Создайте первый проект, чтобы задать инструкции и объединить чаты.')}
        </div>
      ) : (
        <div className="devx-projects-grid devx-sp-cards-grid">
          {visibleProjects.map((proj, idx) => {
            const color = resolveTintColor(proj.look?.color, '#3b82f6');
            const count = chats.filter((c) => c.spaceId === proj.id).length;

            return (
              <div
                key={proj.id}
                className="devx-sp-space-card"
                style={{ '--card-idx': Math.min(idx, 12), '--space-tint': color } as any}
              >
                <div
                  className="devx-sp-space-card-glow"
                  style={{ background: `radial-gradient(circle at top left, ${hexToTint(color, 0.14)}, transparent 65%)` }}
                />

                <div className="devx-sp-space-card-head">
                  <button
                    type="button"
                    className="devx-sp-space-card-click"
                    onClick={() => void openProject(proj.id)}
                  >
                    <span
                      className="devx-sp-space-card-badge"
                      style={{ background: hexToTint(color, 0.16) }}
                    >
                      <SpaceGlyph icon={proj.look?.icon || 'folder'} size={24} color={color} />
                    </span>

                    <div className="devx-sp-space-card-titles">
                      <div className="devx-sp-space-card-eyebrow" style={{ color }}>
                        <span>{tr(lang, 'ПРОЕКТ')}</span>
                        {proj.pinned && <IconPin size={12} />}
                      </div>
                      <div className="devx-sp-space-card-name">{proj.name}</div>
                    </div>
                  </button>

                  <div className="devx-nb-overflow-wrap" style={{ position: 'relative' }}>
                    <button
                      type="button"
                      className="devx-icon-btn"
                      onClick={() => setMenuId((cur) => (cur === proj.id ? null : proj.id))}
                      title={tr(lang, 'Действия')}
                    >
                      <IconDotsVertical size={16} />
                    </button>
                    {menuId === proj.id && (
                      <div className="devx-nb-menu-popover">
                        <button
                          type="button"
                          className="devx-nb-menu-item"
                          onClick={() => void togglePinProject(proj)}
                        >
                          <IconPin size={14} />
                          <span>{proj.pinned ? tr(lang, 'Открепить') : tr(lang, 'Закрепить')}</span>
                        </button>
                        <button
                          type="button"
                          className="devx-nb-menu-item"
                          onClick={() => {
                            setMenuId(null);
                            onStartProjectChat(proj.id);
                          }}
                        >
                          <IconMessagePlus size={14} />
                          <span>{tr(lang, 'Новый чат')}</span>
                        </button>
                        <button
                          type="button"
                          className="devx-nb-menu-item"
                          onClick={() => {
                            setMenuId(null);
                            onEditProject(proj);
                          }}
                        >
                          <IconEdit size={14} />
                          <span>{tr(lang, 'Редактировать')}</span>
                        </button>
                        <button
                          type="button"
                          className="devx-nb-menu-item"
                          onClick={() => void duplicateProject(proj.id)}
                        >
                          <IconCopy size={14} />
                          <span>{tr(lang, 'Дублировать')}</span>
                        </button>
                        <button
                          type="button"
                          className="devx-nb-menu-item danger"
                          onClick={() => {
                            setMenuId(null);
                            setDeleteTarget(proj);
                          }}
                        >
                          <IconTrash size={14} />
                          <span>{tr(lang, 'Удалить')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  className="devx-sp-space-card-body-btn"
                  onClick={() => void openProject(proj.id)}
                >
                  {proj.description && <div className="devx-sp-space-card-desc">{proj.description}</div>}
                  {proj.instructions && <div className="devx-sp-space-card-inst">{proj.instructions}</div>}
                  <div className="devx-sp-space-card-chips">
                    <span className="devx-sp-mini-stat">{tr(lang, 'Чатов: {0}', count)}</span>
                    {proj.instructions && (
                      <span className="devx-sp-mini-stat">{tr(lang, 'Инструкции заданы')}</span>
                    )}
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      <AndroidModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={tr(lang, 'Удалить проект?')}
        width={420}
      >
        {deleteTarget && (
          <div className="devx-sp-modal-col">
            <div style={{ fontSize: 14, color: 'var(--devx-text-secondary)', lineHeight: 1.5 }}>
              <b>{deleteTarget.name}</b> — {tr(lang, 'будет перемещено в корзину (чаты останутся доступными).')}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <PillButton variant="ghost" onClick={() => setDeleteTarget(null)}>
                {tr(lang, 'Отмена')}
              </PillButton>
              <PillButton
                variant="danger"
                onClick={() => {
                  const id = deleteTarget.id;
                  setDeleteTarget(null);
                  void deleteProject(id);
                }}
              >
                <IconTrash size={14} />
                <span>{tr(lang, 'Удалить')}</span>
              </PillButton>
            </div>
          </div>
        )}
      </AndroidModal>
    </section>
  );
}
