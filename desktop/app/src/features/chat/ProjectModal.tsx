import { useState } from 'react';
import { IconCheck, IconFolder, IconTrash, IconX } from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { ProjectRecord } from '../../stores/chatStore';

interface ProjectModalProps {
  client: DesktopCoreClient;
  project?: ProjectRecord | null;
  onClose: () => void;
  onSaved: (project: ProjectRecord) => void;
  onDeleted?: (projectId: string) => void;
}

const ACCENT_COLORS = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#ef4444',
  '#06b6d4',
];

export function ProjectModal({
  client,
  project,
  onClose,
  onSaved,
  onDeleted,
}: ProjectModalProps) {
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [instructions, setInstructions] = useState(project?.instructions ?? '');
  const [color, setColor] = useState(project?.look?.color ?? ACCENT_COLORS[0]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setErr('Укажите название проекта');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      if (project) {
        const res = await client.call<{ project: ProjectRecord }>('project.update', {
          projectId: project.id,
          name: trimmed,
          description: description.trim(),
          instructions,
          look: { icon: project.look?.icon || 'folder', color },
        });
        onSaved(res.project);
      } else {
        const res = await client.call<{ project: ProjectRecord }>('project.create', {
          name: trimmed,
          description: description.trim(),
          instructions,
          look: { icon: 'folder', color },
        });
        onSaved(res.project);
      }
      onClose();
    } catch (error: any) {
      setErr(error?.message || 'Не удалось сохранить проект');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!project || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await client.call('project.delete', { projectId: project.id });
      onDeleted?.(project.id);
      onClose();
    } catch (error: any) {
      setErr(error?.message || 'Не удалось удалить проект');
      setBusy(false);
    }
  };

  return (
    <div className="devx-modal-backdrop" onClick={onClose}>
      <form
        className="devx-modal devx-project-modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <div className="devx-modal-head">
          <div className="devx-project-modal-title">
            <span className="devx-project-dot" style={{ background: color }} />
            <IconFolder size={17} />
            <span>{project ? 'Редактировать проект' : 'Новый проект'}</span>
          </div>
          <button type="button" className="devx-icon-btn" onClick={onClose}>
            <IconX size={18} />
          </button>
        </div>

        <div className="devx-project-form-body">
          <label className="devx-field-label">
            <span>Название</span>
            <input
              type="text"
              className="devx-input"
              placeholder="Например: Диплом, Работа, Учёба…"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </label>

          <label className="devx-field-label">
            <span>Описание</span>
            <input
              type="text"
              className="devx-input"
              placeholder="Кратко о теме проекта (необязательно)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>

          <label className="devx-field-label">
            <span>Системные инструкции</span>
            <textarea
              className="devx-input devx-project-instructions"
              rows={4}
              placeholder="Правила, стиль ответов или контекст, который будет передаваться модели во всех чатах проекта…"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </label>

          <div className="devx-field-label">
            <span>Цвет</span>
            <div className="devx-color-row">
              {ACCENT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`devx-color-swatch ${color === c ? 'active' : ''}`}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                  title={c}
                >
                  {color === c && <IconCheck size={13} color="#fff" stroke={2.6} />}
                </button>
              ))}
            </div>
          </div>

          {err && <div className="devx-inline-error">{err}</div>}
        </div>

        <div className="devx-modal-foot">
          {project ? (
            <button
              type="button"
              className="devx-ghost-pill devx-danger-btn"
              disabled={busy}
              onClick={() => void remove()}
            >
              <IconTrash size={14} />
              <span>Удалить</span>
            </button>
          ) : (
            <span />
          )}

          <div className="devx-modal-foot-right">
            <button type="button" className="devx-ghost-pill" onClick={onClose}>
              Отмена
            </button>
            <button type="submit" className="devx-btn-primary" disabled={busy}>
              <span>{project ? 'Сохранить' : 'Создать'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
