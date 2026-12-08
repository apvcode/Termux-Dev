import { useState } from 'react';
import { IconCheck, IconTrash } from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { SPACE_COLORS, SPACE_ICONS, SpaceGlyph, hexToTint } from '../../components/SpaceLook';
import { ProjectRecord } from '../../stores/chatStore';
import { AndroidModal, DevxField, PillButton } from '../settings/SettingsPrimitives';
import { tr, useAppLang } from '../../i18n';

interface ProjectModalProps {
  client: DesktopCoreClient;
  project?: ProjectRecord | null;
  onClose: () => void;
  onSaved: (project: ProjectRecord) => void;
  onDeleted?: (projectId: string) => void;
}

export function ProjectModal({
  client,
  project,
  onClose,
  onSaved,
  onDeleted,
}: ProjectModalProps) {
  const lang = useAppLang();
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [instructions, setInstructions] = useState(project?.instructions ?? '');
  const [color, setColor] = useState(project?.look?.color ?? SPACE_COLORS[1]);
  const [icon, setIcon] = useState(project?.look?.icon ?? 'folder');
  const [busy, setBusy] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setErr(tr(lang, 'Укажите название проекта'));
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
          look: { icon, color },
        });
        onSaved(res.project);
      } else {
        const res = await client.call<{ project: ProjectRecord }>('project.create', {
          name: trimmed,
          description: description.trim(),
          instructions,
          look: { icon, color },
        });
        onSaved(res.project);
      }
      onClose();
    } catch (error: any) {
      setErr(error?.message || tr(lang, 'Не удалось сохранить проект'));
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
      setErr(error?.message || tr(lang, 'Не удалось удалить проект'));
      setBusy(false);
    }
  };

  return (
    <AndroidModal
      open
      title={project ? tr(lang, 'Редактировать проект') : tr(lang, 'Новый проект')}
      onClose={onClose}
      width={540}
    >
      <form className="devx-space-modal-form" onSubmit={(e) => void submit(e)}>
        <div
          className="devx-space-look-preview"
          style={{ background: hexToTint(color, 0.12), borderColor: hexToTint(color, 0.35) }}
        >
          <span className="devx-space-look-icon" style={{ background: hexToTint(color, 0.2), color }}>
            <SpaceGlyph icon={icon} size={20} color={color} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--devx-text)' }}>
              {name.trim() || tr(lang, 'Новый проект')}
            </div>
            <div style={{ fontSize: 12, color: 'var(--devx-muted)' }}>
              {tr(lang, 'Общие системные инструкции и чаты проекта')} </div>
          </div>
        </div>

        <DevxField
          label={tr(lang, 'Название')}
          value={name}
          onChange={setName}
          placeholder={tr(lang, 'Например: Backend API')}
          autoFocus
        />

        <DevxField
          label={tr(lang, 'Описание')}
          value={description}
          onChange={setDescription}
          placeholder={tr(lang, 'О чём этот проект (необязательно)')}
        />

        <DevxField
          label={tr(lang, 'Системные инструкции ИИ')}
          value={instructions}
          onChange={setInstructions}
          multiline
          rows={4}
          placeholder={tr(lang, 'Эти правила будут автоматически добавляться к системному промпту всех чатов проекта…')}
        />

        <div className="devx-field-label">
          <span>{tr(lang, 'Цвет')}</span>
          <div className="devx-color-row">
            {SPACE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`devx-color-swatch ${color === c ? 'active' : ''}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
              >
                {color === c && <IconCheck size={13} color="#fff" stroke={2.6} />}
              </button>
            ))}
          </div>
        </div>

        <div className="devx-field-label">
          <span>{tr(lang, 'Иконка')}</span>
          <div className="devx-icon-picker-grid">
            {SPACE_ICONS.map((entry) => {
              const Icon = entry.Icon;
              const active = icon === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  title={tr(lang, entry.label)}
                  className={`devx-icon-pick-btn ${active ? 'active' : ''}`}
                  style={
                    active
                      ? { borderColor: color, background: hexToTint(color, 0.16), color }
                      : undefined
                  }
                  onClick={() => setIcon(entry.id)}
                >
                  <Icon size={17} stroke={1.85} />
                </button>
              );
            })}
          </div>
        </div>

        {err && <div className="devx-inline-error">{err}</div>}

        <div className="devx-modal-foot" style={{ padding: '8px 0 0', borderTop: 'none' }}>
          {project && onDeleted ? (
            <PillButton variant="danger" disabled={busy} onClick={() => setConfirmDeleteOpen(true)}>
              <IconTrash size={14} />
              <span>{tr(lang, 'Удалить')}</span>
            </PillButton>
          ) : (
            <span />
          )}

          <div className="devx-modal-foot-right">
            <PillButton variant="ghost" onClick={onClose}>
              {tr(lang, 'Отмена')} </PillButton>
            <PillButton type="submit" variant="primary" disabled={busy}>
              <span>{project ? tr(lang, 'Сохранить') : tr(lang, 'Создать')}</span>
            </PillButton>
          </div>
        </div>
      </form>

      <AndroidModal
        open={confirmDeleteOpen && Boolean(project)}
        onClose={() => {
          if (!busy) setConfirmDeleteOpen(false);
        }}
        title={tr(lang, 'Удалить проект?')}
        width={420}
      >
        {project && (
          <div className="devx-sp-modal-col">
            <div style={{ fontSize: 14, color: 'var(--devx-text-secondary)', lineHeight: 1.5 }}>
              <b>{project.name}</b> — {tr(lang, 'будет перемещено в корзину (чаты останутся доступными).')}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <PillButton variant="ghost" disabled={busy} onClick={() => setConfirmDeleteOpen(false)}>
                {tr(lang, 'Отмена')}
              </PillButton>
              <PillButton
                variant="danger"
                disabled={busy}
                onClick={() => {
                  setConfirmDeleteOpen(false);
                  void remove();
                }}
              >
                <IconTrash size={14} />
                <span>{tr(lang, 'Удалить')}</span>
              </PillButton>
            </div>
          </div>
        )}
      </AndroidModal>
    </AndroidModal>
  );
}
