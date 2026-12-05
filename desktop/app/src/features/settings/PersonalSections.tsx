import { useCallback, useEffect, useState } from 'react';
import {
  IconBolt,
  IconBrain,
  IconCheck,
  IconEdit,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';

type TraitLevel = 0 | 1 | 2;

interface PersonaTraits {
  length: TraitLevel;
  approach: TraitLevel;
  expertise: TraitLevel;
  examples: TraitLevel;
  structure: TraitLevel;
  warmth: TraitLevel;
  enthusiasm: TraitLevel;
  formality: TraitLevel;
  humor: TraitLevel;
  emoji: TraitLevel;
  directness: TraitLevel;
  opinions: TraitLevel;
  questions: TraitLevel;
}

interface PersonaData {
  assistantName: string;
  stylePreset: string | null;
  traits: PersonaTraits;
  customInstructions: string;
}

interface MemoryItem {
  id: string;
  shortId: string;
  scope: 'person' | 'project' | 'notebook';
  spaceId: string | null;
  text: string;
  expiresAt: number | null;
  updatedAt: number;
}

interface SkillItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  slashCommand: string | null;
  builtin: boolean;
  enabled: boolean;
  scope: 'builtin' | 'user' | 'project';
  instructionsMarkdown: string;
}

const STYLE_PRESETS: Array<{ id: string; label: string }> = [
  { id: 'default', label: 'По умолчанию' },
  { id: 'concise', label: 'Краткий' },
  { id: 'detailed', label: 'Подробный' },
  { id: 'friendly', label: 'Дружелюбный' },
  { id: 'pro', label: 'Профи' },
  { id: 'blunt', label: 'Прямолинейный' },
  { id: 'mentor', label: 'Наставник' },
  { id: 'expert', label: 'Эксперт' },
  { id: 'playful', label: 'Игривый' },
  { id: 'custom', label: 'Свой' },
];

const TRAIT_GROUPS: Array<{
  title: string;
  items: Array<{
    key: keyof PersonaTraits;
    label: string;
    levels: [string, string, string];
  }>;
}> = [
  {
    title: 'Ответы',
    items: [
      { key: 'length', label: 'Длина ответа', levels: ['Кратко', 'Средне', 'Подробно'] },
      { key: 'approach', label: 'Подход', levels: ['Практика', 'Баланс', 'Теория'] },
      { key: 'expertise', label: 'Сложность', levels: ['Просто', 'Обычно', 'Глубоко'] },
      { key: 'examples', label: 'Примеры', levels: ['Меньше', 'Баланс', 'Больше'] },
      { key: 'structure', label: 'Структура', levels: ['Сплошной текст', 'Баланс', 'Списки'] },
    ],
  },
  {
    title: 'Тон',
    items: [
      { key: 'warmth', label: 'Теплота', levels: ['Сдержанно', 'Обычно', 'Тепло'] },
      { key: 'enthusiasm', label: 'Энтузиазм', levels: ['Спокойно', 'Умеренно', 'Бодро'] },
      { key: 'formality', label: 'Формальность', levels: ['На «ты»', 'Нейтрально', 'Официально'] },
      { key: 'humor', label: 'Юмор', levels: ['Без шуток', 'Редко', 'Больше'] },
      { key: 'emoji', label: 'Эмодзи', levels: ['Без них', 'Редко', 'Чаще'] },
    ],
  },
  {
    title: 'Манера',
    items: [
      { key: 'directness', label: 'Прямота', levels: ['Мягко', 'Баланс', 'В лоб'] },
      { key: 'opinions', label: 'Мнение', levels: ['Нейтрально', 'Баланс', 'Твёрдо'] },
      { key: 'questions', label: 'Уточнения', levels: ['Без вопросов', 'Иногда', 'Спрашивать'] },
    ],
  },
];

const DEFAULT_TRAITS: PersonaTraits = {
  length: 1,
  approach: 1,
  expertise: 1,
  examples: 1,
  structure: 1,
  warmth: 1,
  enthusiasm: 1,
  formality: 1,
  humor: 1,
  emoji: 1,
  directness: 1,
  opinions: 1,
  questions: 1,
};

export function PersonaSection({
  client,
  connected,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
}) {
  const [data, setData] = useState<PersonaData>({
    assistantName: 'DevX',
    stylePreset: 'default',
    traits: { ...DEFAULT_TRAITS },
    customInstructions: '',
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!client || !connected) return;
    void client
      .call<{ persona: PersonaData }>('persona.get')
      .then((res) => {
        if (res?.persona) setData(res.persona);
      })
      .catch(() => {});
  }, [client, connected]);

  const save = async (next: PersonaData) => {
    if (!client || !connected) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await client.call<{ persona: PersonaData }>('persona.update', next);
      if (res?.persona) setData(res.persona);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1500);
    } catch (error: any) {
      setErr(error?.message || 'Не удалось сохранить характер');
    } finally {
      setSaving(false);
    }
  };

  const resetTraits = () => {
    const next: PersonaData = {
      ...data,
      stylePreset: 'default',
      traits: { ...DEFAULT_TRAITS },
    };
    setData(next);
    void save(next);
  };

  return (
    <div className="devx-personal-stack">
      <div className="devx-android-group">
        <div className="devx-android-static-row devx-persona-top-row">
          <div className="devx-persona-field">
            <label className="devx-field-label">
              <span>Имя ассистента</span>
              <input
                type="text"
                className="devx-input"
                value={data.assistantName}
                onChange={(e) => setData((p) => ({ ...p, assistantName: e.target.value }))}
                placeholder="DevX"
              />
            </label>
          </div>
          <button
            type="button"
            className="devx-ghost-pill"
            onClick={resetTraits}
            disabled={!connected || saving}
            title="Сбросить все 13 шкал к средним"
          >
            <IconRefresh size={14} />
            <span>Сбросить шкалы</span>
          </button>
        </div>

        <div className="devx-android-divider" />

        <div className="devx-android-static-row">
          <div className="devx-persona-field">
            <div className="devx-android-row-title">Пресет стиля</div>
            <div className="devx-preset-chips">
              {STYLE_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`devx-chip-toggle ${(data.stylePreset || 'default') === p.id ? 'active' : ''}`}
                  onClick={() => setData((prev) => ({ ...prev, stylePreset: p.id }))}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {TRAIT_GROUPS.map((grp) => (
        <div key={grp.title}>
          <div className="devx-android-section-label">{grp.title}</div>
          <div className="devx-android-group">
            {grp.items.map((item, idx) => {
              const val = data.traits[item.key] ?? 1;
              return (
                <div key={item.key}>
                  {idx > 0 && <div className="devx-android-divider" />}
                  <div className="devx-android-static-row devx-trait-row">
                    <span className="devx-android-row-title">{item.label}</span>
                    <div className="devx-trait-segment">
                      {([0, 1, 2] as TraitLevel[]).map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          className={`devx-trait-btn ${val === lvl ? 'active' : ''}`}
                          onClick={() =>
                            setData((prev) => ({
                              ...prev,
                              stylePreset: prev.stylePreset === 'default' ? 'custom' : prev.stylePreset,
                              traits: { ...prev.traits, [item.key]: lvl },
                            }))
                          }
                        >
                          {item.levels[lvl]}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <div className="devx-android-group">
        <div className="devx-android-static-row">
          <div className="devx-persona-field">
            <div className="devx-android-row-title">Свои инструкции</div>
            <textarea
              className="devx-input devx-project-instructions"
              rows={4}
              placeholder="Дополнительные пожелания к стилю, языку или формату ответов (до 1500 символов)…"
              value={data.customInstructions}
              onChange={(e) => setData((p) => ({ ...p, customInstructions: e.target.value }))}
            />
          </div>
        </div>
      </div>

      {err && <div className="devx-inline-error">{err}</div>}

      <div className="devx-personal-actions">
        <button
          type="button"
          className="devx-btn-primary"
          disabled={!connected || saving}
          onClick={() => void save(data)}
        >
          {saved ? <IconCheck size={15} /> : null}
          <span>{saved ? 'Сохранено' : saving ? 'Сохранение…' : 'Сохранить характер'}</span>
        </button>
      </div>
    </div>
  );
}

export function MemorySection({
  client,
  connected,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
}) {
  const [notes, setNotes] = useState<MemoryItem[]>([]);
  const [search, setSearch] = useState('');
  const [newText, setNewText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client || !connected) return;
    try {
      const res = await client.call<{ notes: MemoryItem[] }>('memory.list', {
        search: search.trim() || undefined,
      });
      setNotes(res.notes ?? []);
    } catch (error: any) {
      setErr(error?.message || 'Не удалось загрузить память');
    }
  }, [client, connected, search]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 120);
    return () => window.clearTimeout(t);
  }, [load]);

  const addNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !connected || !newText.trim()) return;
    setErr(null);
    try {
      await client.call('memory.create', { text: newText.trim(), scope: 'person' });
      setNewText('');
      await load();
    } catch (error: any) {
      setErr(error?.message || 'Не удалось добавить заметку');
    }
  };

  const saveEdit = async (id: string) => {
    if (!client || !editDraft.trim()) return;
    try {
      await client.call('memory.update', { id, text: editDraft.trim() });
      setEditingId(null);
      await load();
    } catch (error: any) {
      setErr(error?.message || 'Не удалось обновить заметку');
    }
  };

  const removeNote = async (id: string) => {
    if (!client) return;
    try {
      await client.call('memory.delete', { id });
      await load();
    } catch {}
  };

  return (
    <div className="devx-personal-stack">
      <div className="devx-android-group">
        <form className="devx-android-static-row devx-memory-add-form" onSubmit={(e) => void addNote(e)}>
          <input
            type="text"
            className="devx-input"
            placeholder="Запомнить факт о вас или ваших предпочтениях…"
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
          />
          <button type="submit" className="devx-btn-primary" disabled={!connected || !newText.trim()}>
            <IconPlus size={15} />
            <span>Добавить</span>
          </button>
        </form>
        <div className="devx-android-divider" />
        <div className="devx-android-static-row">
          <div className="devx-sidebar-search devx-lib-search">
            <IconSearch size={14} color="var(--devx-text-secondary)" />
            <input
              type="text"
              placeholder="Поиск по памяти…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
      </div>

      {err && <div className="devx-inline-error">{err}</div>}

      <div className="devx-android-group">
        {notes.length === 0 ? (
          <div className="devx-android-static-row">
            <div className="devx-session-meta">
              Заметок памяти пока нет. Добавьте факты, чтобы ассистент учитывал их в каждом чате.
            </div>
          </div>
        ) : (
          notes.map((n, idx) => (
            <div key={n.id}>
              {idx > 0 && <div className="devx-android-divider" />}
              <div className="devx-android-static-row devx-memory-row">
                {editingId === n.id ? (
                  <div className="devx-memory-edit-row">
                    <input
                      type="text"
                      className="devx-input"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      autoFocus
                    />
                    <button type="button" className="devx-icon-btn" onClick={() => void saveEdit(n.id)}>
                      <IconCheck size={16} />
                    </button>
                    <button type="button" className="devx-icon-btn" onClick={() => setEditingId(null)}>
                      <IconX size={16} />
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="devx-memory-body">
                      <div className="devx-android-row-title">{n.text}</div>
                      <div className="devx-session-meta">
                        <IconBrain size={12} /> #{n.shortId} · {n.scope}
                      </div>
                    </div>
                    <div className="devx-nb-source-actions">
                      <button
                        type="button"
                        className="devx-icon-btn"
                        onClick={() => {
                          setEditingId(n.id);
                          setEditDraft(n.text);
                        }}
                        title="Редактировать"
                      >
                        <IconEdit size={15} />
                      </button>
                      <button
                        type="button"
                        className="devx-icon-btn devx-danger-text"
                        onClick={() => void removeNote(n.id)}
                        title="Удалить"
                      >
                        <IconTrash size={15} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function SkillsSection({
  client,
  connected,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
}) {
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [slashCommand, setSlashCommand] = useState('');
  const [instructions, setInstructions] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client || !connected) return;
    try {
      const res = await client.call<{ skills: SkillItem[] }>('skills.list');
      setSkills(res.skills ?? []);
    } catch (error: any) {
      setErr(error?.message || 'Не удалось загрузить навыки');
    }
  }, [client, connected]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !connected || !name.trim()) return;
    setErr(null);
    try {
      await client.call('skills.create', {
        name: name.trim(),
        description: description.trim() || name.trim(),
        slashCommand: slashCommand.trim() || null,
        instructionsMarkdown: instructions,
      });
      setName('');
      setDescription('');
      setSlashCommand('');
      setInstructions('');
      setCreating(false);
      await load();
    } catch (error: any) {
      setErr(error?.message || 'Не удалось создать навык');
    }
  };

  const toggle = async (skill: SkillItem) => {
    if (!client) return;
    try {
      await client.call('skills.toggle', { id: skill.id, enabled: !skill.enabled });
      await load();
    } catch {}
  };

  const remove = async (id: string) => {
    if (!client) return;
    try {
      await client.call('skills.delete', { id });
      await load();
    } catch (error: any) {
      setErr(error?.message || 'Не удалось удалить навык');
    }
  };

  return (
    <div className="devx-personal-stack">
      <div className="devx-personal-actions">
        <button
          type="button"
          className="devx-btn-primary"
          disabled={!connected}
          onClick={() => setCreating((v) => !v)}
        >
          <IconPlus size={15} />
          <span>{creating ? 'Скрыть форму' : 'Создать навык'}</span>
        </button>
      </div>

      {creating && (
        <form className="devx-android-group devx-skill-form" onSubmit={(e) => void create(e)}>
          <div className="devx-nb-card-inputs">
            <input
              type="text"
              className="devx-input"
              placeholder="Название навыка"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              type="text"
              className="devx-input"
              placeholder="Команда (напр. /summary)"
              value={slashCommand}
              onChange={(e) => setSlashCommand(e.target.value)}
            />
          </div>
          <input
            type="text"
            className="devx-input"
            placeholder="Краткое описание"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <textarea
            className="devx-input devx-project-instructions"
            rows={4}
            placeholder="Инструкции (Markdown), которые получит модель при активации навыка…"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
          <div className="devx-nb-form-foot">
            <button type="button" className="devx-ghost-pill" onClick={() => setCreating(false)}>
              Отмена
            </button>
            <button type="submit" className="devx-btn-primary" disabled={!name.trim()}>
              Создать
            </button>
          </div>
        </form>
      )}

      {err && <div className="devx-inline-error">{err}</div>}

      <div className="devx-android-group">
        {skills.map((skill, idx) => (
          <div key={skill.id}>
            {idx > 0 && <div className="devx-android-divider" />}
            <div className="devx-android-static-row devx-memory-row">
              <div className="devx-memory-body">
                <div className="devx-skill-title-line">
                  <IconBolt size={14} />
                  <span className="devx-android-row-title">{skill.name}</span>
                  {skill.slashCommand && <span className="devx-badge">{skill.slashCommand}</span>}
                  {skill.builtin && <span className="devx-badge">Встроенный</span>}
                </div>
                <div className="devx-session-meta">{skill.description}</div>
              </div>

              <div className="devx-nb-source-actions">
                <label className="devx-nb-switch">
                  <input
                    type="checkbox"
                    checked={skill.enabled}
                    onChange={() => void toggle(skill)}
                  />
                  <span>{skill.enabled ? 'Вкл' : 'Выкл'}</span>
                </label>
                {!skill.builtin && (
                  <button
                    type="button"
                    className="devx-icon-btn devx-danger-text"
                    onClick={() => void remove(skill.id)}
                    title="Удалить навык"
                  >
                    <IconTrash size={15} />
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
