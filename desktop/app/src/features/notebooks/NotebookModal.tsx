import { useState } from 'react';
import { IconBook, IconBulb, IconCheck, IconTrash } from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { NotebookKind, NotebookRecord } from '../../stores/notebookStore';
import { SPACE_COLORS, SPACE_ICONS, SpaceGlyph, hexToTint } from '../../components/SpaceLook';
import { AndroidModal, DevxField, PillButton } from '../settings/SettingsPrimitives';
import { tr, useAppLang } from '../../i18n';

interface NotebookModalProps {
  client: DesktopCoreClient;
  notebook?: NotebookRecord | null;
  onClose: () => void;
  onSaved: (notebook: NotebookRecord) => void;
  onDeleted?: (notebookId: string) => void;
}

export function NotebookModal({
  client,
  notebook,
  onClose,
  onSaved,
  onDeleted,
}: NotebookModalProps) {
  const lang = useAppLang();
  const [kind, setKind] = useState<NotebookKind>(notebook?.kind ?? 'study');
  const [name, setName] = useState(notebook?.name ?? '');
  const [description, setDescription] = useState(notebook?.description ?? '');
  const [goal, setGoal] = useState(notebook?.goal ?? '');
  const [instructions, setInstructions] = useState(notebook?.instructions ?? '');
  const [color, setColor] = useState(notebook?.look?.color ?? SPACE_COLORS[0]);
  const [icon, setIcon] = useState(notebook?.look?.icon ?? (kind === 'ideas' ? 'bulb' : 'book'));
  const [busy, setBusy] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setErr(tr(lang, 'Укажите название блокнота'));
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
          look: { icon, color },
        });
        onSaved(res.notebook);
      } else {
        const res = await client.call<{ notebook: NotebookRecord }>('notebook.create', {
          kind,
          name: trimmed,
          description: description.trim(),
          goal: goal.trim(),
          instructions,
          look: { icon, color },
        });
        onSaved(res.notebook);
      }
      onClose();
    } catch (error: any) {
      setErr(error?.message || tr(lang, 'Не удалось сохранить блокнот'));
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
      setErr(error?.message || tr(lang, 'Не удалось удалить блокнот'));
      setBusy(false);
    }
  };

  return (
    <AndroidModal
      open
      title={notebook ? tr(lang, 'Оформление и описание') : tr(lang, 'Новый блокнот')}
      onClose={onClose}
      width={540}
    >
      <form className="devx-space-modal-form" onSubmit={(e) => void submit(e)}>
        <div className="devx-space-look-preview" style={{ background: hexToTint(color, 0.12), borderColor: hexToTint(color, 0.35) }}>
          <span className="devx-space-look-icon" style={{ background: hexToTint(color, 0.2), color }}>
            <SpaceGlyph icon={icon} size={20} color={color} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--devx-text)' }}>
              {name.trim() || tr(lang, 'Новый блокнот')}
            </div>
            <div style={{ fontSize: 12, color: 'var(--devx-muted)' }}>
              {kind === 'study' ? tr(lang, 'Учёба и подготовка') : tr(lang, 'Идеи и исследования')}
            </div>
          </div>
          <div className="devx-nb-kind-row">
            <button
              type="button"
              className={`devx-chip-toggle ${kind === 'study' ? 'active' : ''}`}
              onClick={() => {
                setKind('study');
                if (!notebook && icon === 'bulb') setIcon('book');
              }}
            >
              <IconBook size={14} />
              <span>{tr(lang, 'Учёба')}</span>
            </button>
            <button
              type="button"
              className={`devx-chip-toggle ${kind === 'ideas' ? 'active' : ''}`}
              onClick={() => {
                setKind('ideas');
                if (!notebook && icon === 'book') setIcon('bulb');
              }}
            >
              <IconBulb size={14} />
              <span>{tr(lang, 'Идеи')}</span>
            </button>
          </div>
        </div>

        <DevxField
          label={tr(lang, 'Название')}
          value={name}
          onChange={setName}
          placeholder={tr(lang, 'Например: Алгоритмы, Английский C1, Стартап-идеи…')}
          autoFocus
        />

        <DevxField
          label={tr(lang, 'Цель')}
          value={goal}
          onChange={setGoal}
          placeholder={tr(lang, 'Например: Сдать экзамен в июне / Собрать заметки по теме')}
        />

        <DevxField
          label={tr(lang, 'Описание')}
          value={description}
          onChange={setDescription}
          placeholder={tr(lang, 'Кратко о содержании (необязательно)')}
        />

        <DevxField
          label={tr(lang, 'Системные инструкции ИИ')}
          value={instructions}
          onChange={setInstructions}
          multiline
          rows={3}
          placeholder={tr(lang, 'Как ИИ должен объяснять материал и отвечать на вопросы по этому блокноту…')}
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
          {notebook && onDeleted ? (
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
              <span>{notebook ? tr(lang, 'Сохранить') : tr(lang, 'Создать')}</span>
            </PillButton>
          </div>
        </div>
      </form>

      <AndroidModal
        open={confirmDeleteOpen && Boolean(notebook)}
        onClose={() => {
          if (!busy) setConfirmDeleteOpen(false);
        }}
        title={tr(lang, 'Удалить блокнот?')}
        width={420}
      >
        {notebook && (
          <div className="devx-sp-modal-col">
            <div style={{ fontSize: 14, color: 'var(--devx-text-secondary)', lineHeight: 1.5 }}>
              <b>{notebook.name}</b> — {tr(lang, 'будет перемещено в корзину (чаты останутся доступными).')}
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
