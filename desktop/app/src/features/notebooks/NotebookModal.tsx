import { useState } from 'react';
import { IconBook, IconBulb, IconCheck, IconTrash, IconX } from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { NotebookKind, NotebookRecord } from '../../stores/notebookStore';

interface NotebookModalProps {
  client: DesktopCoreClient;
  notebook?: NotebookRecord | null;
  onClose: () => void;
  onSaved: (notebook: NotebookRecord) => void;
  onDeleted?: (notebookId: string) => void;
}

const COLORS = ['#8b5cf6', '#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#ef4444'];

export function NotebookModal({
  client,
  notebook,
  onClose,
  onSaved,
  onDeleted,
}: NotebookModalProps) {
  const [kind, setKind] = useState<NotebookKind>(notebook?.kind ?? 'study');
  const [name, setName] = useState(notebook?.name ?? '');
  const [description, setDescription] = useState(notebook?.description ?? '');
  const [goal, setGoal] = useState(notebook?.goal ?? '');
  const [instructions, setInstructions] = useState(notebook?.instructions ?? '');
  const [color, setColor] = useState(notebook?.look?.color ?? COLORS[0]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setErr('Укажите название блокнота');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      if (notebook) {
        const res = await client.call<{ notebook: NotebookRecord }>('notebook.update', {
          notebookId: notebook.id,
          kind,
          name: trimmed,
          description: description.trim(),
          goal: goal.trim(),
          instructions,
          look: { icon: kind === 'ideas' ? 'bulb' : 'book', color },
        });
        onSaved(res.notebook);
      } else {
        const res = await client.call<{ notebook: NotebookRecord }>('notebook.create', {
          kind,
          name: trimmed,
          description: description.trim(),
          goal: goal.trim(),
          instructions,
          look: { icon: kind === 'ideas' ? 'bulb' : 'book', color },
        });
        onSaved(res.notebook);
      }
      onClose();
    } catch (error: any) {
      setErr(error?.message || 'Не удалось сохранить блокнот');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!notebook || busy) return;
    setBusy(true);
    try {
      await client.call('notebook.delete', { notebookId: notebook.id });
      onDeleted?.(notebook.id);
      onClose();
    } catch (error: any) {
      setErr(error?.message || 'Не удалось удалить блокнот');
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
            {kind === 'ideas' ? <IconBulb size={17} /> : <IconBook size={17} />}
            <span>{notebook ? 'Настройки блокнота' : 'Новый блокнот'}</span>
          </div>
          <button type="button" className="devx-icon-btn" onClick={onClose}>
            <IconX size={18} />
          </button>
        </div>

        <div className="devx-project-form-body">
          <div className="devx-field-label">
            <span>Тип блокнота</span>
            <div className="devx-nb-kind-row">
              <button
                type="button"
                className={`devx-chip-toggle ${kind === 'study' ? 'active' : ''}`}
                onClick={() => setKind('study')}
              >
                <IconBook size={14} />
                <span>Учёба</span>
              </button>
              <button
                type="button"
                className={`devx-chip-toggle ${kind === 'ideas' ? 'active' : ''}`}
                onClick={() => setKind('ideas')}
              >
                <IconBulb size={14} />
                <span>Идеи</span>
              </button>
            </div>
          </div>

          <label className="devx-field-label">
            <span>Название</span>
            <input
              type="text"
              className="devx-input"
              placeholder="Например: Алгоритмы, Английский C1, Стартап-идеи…"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </label>

          <label className="devx-field-label">
            <span>Цель</span>
            <input
              type="text"
              className="devx-input"
              placeholder="Например: Сдать экзамен в июне / Собрать заметки по теме"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
            />
          </label>

          <label className="devx-field-label">
            <span>Описание</span>
            <input
              type="text"
              className="devx-input"
              placeholder="Кратко о содержании (необязательно)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>

          <label className="devx-field-label">
            <span>Системные инструкции ИИ</span>
            <textarea
              className="devx-input devx-project-instructions"
              rows={3}
              placeholder="Как ИИ должен объяснять материал и отвечать на вопросы по этому блокноту…"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </label>

          <div className="devx-field-label">
            <span>Цвет</span>
            <div className="devx-color-row">
              {COLORS.map((c) => (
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

          {err && <div className="devx-inline-error">{err}</div>}
        </div>

        <div className="devx-modal-foot">
          {notebook ? (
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
              <span>{notebook ? 'Сохранить' : 'Создать'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
