import { useEffect, useMemo, useState } from 'react';
import {
  IconArrowLeft,
  IconCopy,
  IconDotsVertical,
  IconEdit,
  IconMessageCircle,
  IconMessagePlus,
  IconPin,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { hexToTint, SpaceGlyph } from '../../components/SpaceLook';
import { ChatListItem, ProjectRecord } from '../../stores/chatStore';
import { PillButton, SettingsToast } from '../settings/SettingsPrimitives';

interface ProjectsViewProps {
  client: DesktopCoreClient | null;
  connected: boolean;
  projects: ProjectRecord[];
  chats: ChatListItem[];
  onRefreshList: () => void;
  onOpenChat: (chatId: string) => void;
  onStartProjectChat: (projectId: string) => void;
  onEditProject: (project: ProjectRecord) => void;
  onCreateProject: () => void;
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
}: ProjectsViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind?: 'info' | 'error' } | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest('.devx-nb-overflow-wrap')) {
        setMenuId(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  const selectedProject = useMemo(
    () => (selectedId ? projects.find((p) => p.id === selectedId) ?? null : null),
    [projects, selectedId],
  );

  const duplicateProject = async (projId: string) => {
    if (!client) return;
    setMenuId(null);
    try {
      const res = await client.call<{ project: ProjectRecord }>('project.duplicate', {
        projectId: projId,
      });
      onRefreshList();
      setToast({ msg: `Создана копия «${res.project.name}»` });
    } catch (err: any) {
      setToast({ msg: err?.message || 'Не удалось дублировать проект', kind: 'error' });
    }
  };

  const deleteProject = async (projId: string) => {
    if (!client) return;
    setMenuId(null);
    try {
      await client.call('project.delete', { projectId: projId });
      if (selectedId === projId) setSelectedId(null);
      onRefreshList();
      setToast({ msg: 'Проект удалён' });
    } catch (err: any) {
      setToast({ msg: err?.message || 'Не удалось удалить проект', kind: 'error' });
    }
  };

  if (selectedProject) {
    const color = selectedProject.look?.color || '#3b82f6';
    const iconId = selectedProject.look?.icon || 'folder';
    const projectChats = chats
      .filter((c) => c.spaceId === selectedProject.id)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);

    return (
      <section className="devx-nb-workspace">
        <SettingsToast message={toast?.msg ?? null} kind={toast?.kind} onClear={() => setToast(null)} />

        <div className="devx-nb-topbar">
          <button type="button" className="devx-ghost-pill" onClick={() => setSelectedId(null)}>
            <IconArrowLeft size={15} />
            <span>Все проекты</span>
          </button>

          <PillButton variant="primary" onClick={() => onStartProjectChat(selectedProject.id)}>
            <IconMessagePlus size={15} />
            <span>Новый чат в проекте</span>
          </PillButton>
        </div>

        <div
          className="devx-nb-hero"
          style={{ background: hexToTint(color, 0.1), borderColor: hexToTint(color, 0.28) }}
        >
          <div className="devx-nb-hero-head">
            <div className="devx-nb-hero-badge" style={{ background: hexToTint(color, 0.2), color }}>
              <SpaceGlyph icon={iconId} size={24} color={color} />
            </div>
            <div className="devx-nb-hero-info">
              <div className="devx-nb-hero-title-row">
                <h1 className="devx-nb-hero-title">{selectedProject.name}</h1>
                <span className="devx-nb-kind-badge" style={{ background: hexToTint(color, 0.18), color }}>
                  Проект
                </span>
              </div>
              {selectedProject.description && (
                <p className="devx-nb-hero-sub">{selectedProject.description}</p>
              )}
            </div>

            <div className="devx-nb-overflow-wrap" style={{ position: 'relative' }}>
              <button
                type="button"
                className="devx-round-action"
                onClick={() => setMenuId((cur) => (cur === 'hero' ? null : 'hero'))}
                title="Действия с проектом"
              >
                <IconDotsVertical size={18} />
              </button>
              {menuId === 'hero' && (
                <div className="devx-nb-menu-popover">
                  <button
                    type="button"
                    className="devx-nb-menu-item"
                    onClick={() => {
                      setMenuId(null);
                      onStartProjectChat(selectedProject.id);
                    }}
                  >
                    <IconMessagePlus size={14} />
                    <span>Новый чат</span>
                  </button>
                  <button
                    type="button"
                    className="devx-nb-menu-item"
                    onClick={() => {
                      setMenuId(null);
                      onEditProject(selectedProject);
                    }}
                  >
                    <IconEdit size={14} />
                    <span>Редактировать</span>
                  </button>
                  <button
                    type="button"
                    className="devx-nb-menu-item"
                    onClick={() => void duplicateProject(selectedProject.id)}
                  >
                    <IconCopy size={14} />
                    <span>Дублировать</span>
                  </button>
                  <button
                    type="button"
                    className="devx-nb-menu-item danger"
                    onClick={() => void deleteProject(selectedProject.id)}
                  >
                    <IconTrash size={14} />
                    <span>Удалить</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="devx-nb-stats-chips">
            <span className="devx-nb-stat-chip">
              <IconMessageCircle size={13} />
              <span>Чаты: {projectChats.length}</span>
            </span>
          </div>

          {selectedProject.instructions && (
            <div className="devx-project-hero-inst">
              <div className="devx-project-hero-inst-lbl">Системные инструкции ИИ</div>
              <div className="devx-project-hero-inst-body">{selectedProject.instructions}</div>
            </div>
          )}
        </div>

        <div className="devx-nb-body">
          <div className="devx-nb-section">
            <div className="devx-proj-chats-head">
              <h2>Чаты проекта</h2>
              <PillButton variant="outline" onClick={() => onStartProjectChat(selectedProject.id)}>
                <IconPlus size={14} />
                <span>Начать чат</span>
              </PillButton>
            </div>
            {projectChats.length === 0 ? (
              <div className="devx-projects-empty">
                В этом проекте пока нет чатов. Нажмите «Новый чат в проекте», чтобы начать с учётом инструкций проекта.
              </div>
            ) : (
              <div className="devx-nb-sources-list">
                {projectChats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="devx-nb-chat-item"
                    onClick={() => onOpenChat(c.id)}
                  >
                    <div className="devx-nb-chat-item-top">
                      <span className="devx-nb-chat-item-title">
                        {c.pinned && <IconPin size={13} color={color} style={{ marginRight: 5 }} />}
                        {c.title || 'Новый чат'}
                      </span>
                      <span className="devx-nb-chat-item-count">{c.messageCount} сообщ.</span>
                    </div>
                    {c.preview && <div className="devx-nb-chat-item-preview">{c.preview}</div>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="devx-projects-stage">
      <SettingsToast message={toast?.msg ?? null} kind={toast?.kind} onClear={() => setToast(null)} />

      <div className="devx-projects-header">
        <div>
          <h1 className="devx-projects-title">Проекты</h1>
          <p className="devx-projects-sub">
            Группируйте чаты и задавайте общие системные инструкции для модели.
          </p>
        </div>
        <PillButton variant="primary" disabled={!connected} onClick={onCreateProject}>
          <IconPlus size={15} />
          <span>Создать проект</span>
        </PillButton>
      </div>

      {projects.length === 0 ? (
        <div className="devx-projects-empty">
          Проектов пока нет. Создайте первый проект, чтобы задать инструкции и объединить чаты.
        </div>
      ) : (
        <div className="devx-projects-grid">
          {projects.map((proj) => {
            const color = proj.look?.color || '#3b82f6';
            const count = chats.filter((c) => c.spaceId === proj.id).length;
            return (
              <div key={proj.id} className="devx-project-card">
                <div className="devx-project-card-top">
                  <button
                    type="button"
                    className="devx-project-card-main"
                    onClick={() => setSelectedId(proj.id)}
                  >
                    <span
                      className="devx-nb-card-icon"
                      style={{ background: hexToTint(color, 0.16), color }}
                    >
                      <SpaceGlyph icon={proj.look?.icon || 'folder'} size={18} color={color} />
                    </span>
                    <span className="devx-project-card-name">{proj.name}</span>
                  </button>

                  <div className="devx-nb-overflow-wrap" style={{ position: 'relative' }}>
                    <button
                      type="button"
                      className="devx-icon-btn"
                      onClick={() => setMenuId((cur) => (cur === proj.id ? null : proj.id))}
                      title="Действия"
                    >
                      <IconDotsVertical size={15} />
                    </button>
                    {menuId === proj.id && (
                      <div className="devx-nb-menu-popover">
                        <button
                          type="button"
                          className="devx-nb-menu-item"
                          onClick={() => {
                            setMenuId(null);
                            onStartProjectChat(proj.id);
                          }}
                        >
                          <IconMessagePlus size={14} />
                          <span>Новый чат</span>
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
                          <span>Редактировать</span>
                        </button>
                        <button
                          type="button"
                          className="devx-nb-menu-item"
                          onClick={() => void duplicateProject(proj.id)}
                        >
                          <IconCopy size={14} />
                          <span>Дублировать</span>
                        </button>
                        <button
                          type="button"
                          className="devx-nb-menu-item danger"
                          onClick={() => void deleteProject(proj.id)}
                        >
                          <IconTrash size={14} />
                          <span>Удалить</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                {proj.description && <div className="devx-project-card-desc">{proj.description}</div>}
                {proj.instructions && <div className="devx-project-card-inst">{proj.instructions}</div>}
                <div className="devx-nb-card-stats">
                  <span>Чатов: {count}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
