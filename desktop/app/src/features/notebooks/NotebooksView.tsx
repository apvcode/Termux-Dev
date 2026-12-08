import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconArchive,
  IconCopy,
  IconDotsVertical,
  IconEdit,
  IconFileImport,
  IconPin,
  IconPlus,
  IconSearch,
  IconTrash,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { hexToTint, SpaceGlyph } from '../../components/SpaceLook';
import { tr, useAppLang } from '../../i18n';
import type { ChatListItem } from '../../stores/chatStore';
import {
  NotebookFullData,
  NotebookKind,
  NotebookRecord,
  useNotebookStore,
} from '../../stores/notebookStore';
import { AndroidModal, PillButton, SettingsToast } from '../settings/SettingsPrimitives';
import { normalizeSpaceFromNotebook, resolveTintColor } from '../spaces/spaceHelpers';
import { UnifiedSpacePage } from '../spaces/UnifiedSpacePage';
import { NotebookModal } from './NotebookModal';

interface NotebooksViewProps {
  client: DesktopCoreClient | null;
  connected: boolean;
  chats: ChatListItem[];
  onRefreshList: () => void;
  onStartNotebookChat: (notebookId: string, initialPrompt?: string) => void;
  onOpenChat: (chatId: string) => void;
}

interface NotebookTemplate {
  id: string;
  label: string;
  kind: NotebookKind;
  name: string;
  goal: string;
  description: string;
  instructions: string;
  icon: string;
  color: string;
}

const NB_TEMPLATES: NotebookTemplate[] = [
  {
    id: 'exam',
    label: 'Экзамен',
    kind: 'study',
    name: 'Подготовка к экзамену',
    goal: 'Сдать экзамен на высокий балл',
    description: 'Билеты, термины, тренировочные вопросы и разбор ошибок.',
    instructions:
      'Помогай готовиться к экзамену по материалам блокнота: проверяй понимание, задавай вопросы по билетам и указывай на слабые места.',
    icon: 'school',
    color: '#6c9be8',
  },
  {
    id: 'lang',
    label: 'Язык',
    kind: 'study',
    name: 'Изучение языка',
    goal: 'Уверенная грамматика и словарь',
    description: 'Новые слова, грамматические правила и практика диалогов.',
    instructions:
      'Выступай как тьютор по языку: объясняй нюансы, мягко исправляй ошибки, давай примеры в контексте и повторяй лексику.',
    icon: 'language',
    color: '#6fbf8e',
  },
  {
    id: 'notes',
    label: 'Конспект',
    kind: 'study',
    name: 'Учебный конспект',
    goal: 'Структурировать лекции и тезисы',
    description: 'Главные идеи, определения, формулы и связи между темами.',
    instructions:
      'Обобщай материалы чётко и структурно: выделяй ключевые понятия, зависимости и короткие выводы.',
    icon: 'book',
    color: '#a48be0',
  },
  {
    id: 'research',
    label: 'Исследование',
    kind: 'ideas',
    name: 'Исследование темы',
    goal: 'Собрать факты, гипотезы и источники',
    description: 'Веб-статьи, заметки, сравнения и синтез выводов.',
    instructions:
      'Анализируй источники критически, сопоставляй аргументы, указывай пробелы и предлагай направления для проверки.',
    icon: 'bulb',
    color: '#e8a05c',
  },
  {
    id: 'code',
    label: 'Код',
    kind: 'ideas',
    name: 'Архитектура и код',
    goal: 'Проектирование, паттерны и отладка',
    description: 'Документация, спецификации, сниппеты и архитектурные решения.',
    instructions:
      'Опирайся на документацию и заметки проекта: предлагай чистые решения, разбирай edge cases и компромиссы.',
    icon: 'code',
    color: '#5fb3c4',
  },
];

export function NotebooksView({
  client,
  connected,
  chats,
  onRefreshList,
  onStartNotebookChat,
  onOpenChat,
}: NotebooksViewProps) {
  const lang = useAppLang();
  const notebooks = useNotebookStore((s) => s.notebooks);
  const activeNotebookId = useNotebookStore((s) => s.activeNotebookId);
  const activeData = useNotebookStore((s) => s.activeData);
  const loading = useNotebookStore((s) => s.loading);
  const setActiveData = useNotebookStore((s) => s.setActiveData);
  const clearActiveNotebook = useNotebookStore((s) => s.clearActiveNotebook);
  const setLoading = useNotebookStore((s) => s.setLoading);
  const setError = useNotebookStore((s) => s.setError);

  const [search, setSearch] = useState('');
  const [showArchivedList, setShowArchivedList] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingNotebook, setEditingNotebook] = useState<NotebookRecord | null>(null);
  const [cardMenuId, setCardMenuId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<NotebookRecord | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind?: 'info' | 'error' } | null>(null);
  const importPkgInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string, kind: 'info' | 'error' = 'info') => {
    setToast({ msg, kind });
  }, []);

  const reloadNotebook = useCallback(
    async (id: string) => {
      if (!client) return;
      try {
        const data = await client.call<NotebookFullData>('notebook.get', { notebookId: id });
        setActiveData(data);
      } catch (err: any) {
        setError(err?.message || tr(lang, 'Не удалось загрузить блокнот'));
      }
    },
    [client, lang, setActiveData, setError],
  );

  const openNotebook = useCallback(
    async (id: string) => {
      if (!client) return;
      setLoading(true);
      setError(null);
      setCardMenuId(null);
      try {
        await reloadNotebook(id);
      } finally {
        setLoading(false);
      }
    },
    [client, reloadNotebook, setError, setLoading],
  );

  useEffect(() => {
    const closeMenus = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.devx-nb-overflow-wrap')) {
        setCardMenuId(null);
      }
    };
    window.addEventListener('mousedown', closeMenus);
    return () => window.removeEventListener('mousedown', closeMenus);
  }, []);

  const createFromTemplate = async (tpl: NotebookTemplate) => {
    if (!client || !connected) return;
    try {
      const res = await client.call<{ notebook: NotebookRecord }>('notebook.create', {
        kind: tpl.kind,
        name: tr(lang, tpl.name),
        goal: tr(lang, tpl.goal),
        description: tr(lang, tpl.description),
        instructions: tr(lang, tpl.instructions),
        look: { icon: tpl.icon, color: tpl.color },
      });
      onRefreshList();
      await openNotebook(res.notebook.id);
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Не удалось создать блокнот'), 'error');
    }
  };

  const handleImportPackageFile = async (file: File) => {
    if (!client) return;
    try {
      const raw = await file.text();
      const pkg = JSON.parse(raw);
      const res = await client.call<{ notebook: NotebookRecord }>('notebook.import', { pkg });
      onRefreshList();
      showToast(tr(lang, 'Блокнот «{0}» импортирован', res.notebook.name));
      await openNotebook(res.notebook.id);
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Неверный файл .devxbook'), 'error');
    }
  };

  const togglePinNotebook = async (nbId: string, pinned: boolean) => {
    if (!client) return;
    setCardMenuId(null);
    try {
      await client.call('notebook.update', { notebookId: nbId, pinned: !pinned });
      onRefreshList();
      if (activeNotebookId === nbId) await reloadNotebook(nbId);
      showToast(!pinned ? tr(lang, 'Блокнот закреплён') : tr(lang, 'Откреплено'));
    } catch {}
  };

  const duplicateNotebook = async (nbId: string) => {
    if (!client) return;
    setCardMenuId(null);
    try {
      const res = await client.call<{ notebook: NotebookRecord }>('notebook.duplicate', {
        notebookId: nbId,
      });
      onRefreshList();
      showToast(tr(lang, 'Создана копия «{0}»', res.notebook.name));
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Не удалось дублировать'), 'error');
    }
  };

  const deleteNotebookById = async (nbId: string) => {
    if (!client) return;
    setCardMenuId(null);
    try {
      await client.call('notebook.delete', { notebookId: nbId });
      if (activeNotebookId === nbId) clearActiveNotebook();
      onRefreshList();
      showToast(tr(lang, 'Блокнот удалён'));
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Не удалось удалить'), 'error');
    }
  };

  const visibleNotebooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = notebooks
      .filter((n) => (showArchivedList ? n.archived : !n.archived))
      .filter(
        (n) =>
          !q ||
          n.name.toLowerCase().includes(q) ||
          (n.goal || '').toLowerCase().includes(q) ||
          (n.description || '').toLowerCase().includes(q),
      );
    return [...filtered].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [notebooks, search, showArchivedList]);

  // Unified Full-Screen Notebook Page (1:1 Android parity)
  if (activeNotebookId && activeData && client) {
    const unified = normalizeSpaceFromNotebook(
      activeData.notebook,
      activeData.sources || [],
      activeData.cards || [],
      activeData.dueCount ?? 0,
      activeData.conceptMap?.concepts || [],
      activeData.conceptMap?.links || [],
      activeData.memoryNotes || [],
    );

    return (
      <>
        <UnifiedSpacePage
          client={client}
          space={unified}
          chats={chats}
          onBack={() => clearActiveNotebook()}
          onRefreshSpace={() => reloadNotebook(activeNotebookId)}
          onRefreshLists={onRefreshList}
          onEditLook={() => {
            setEditingNotebook(activeData.notebook);
            setModalOpen(true);
          }}
          onStartChat={(initialPrompt) => onStartNotebookChat(activeData.notebook.id, initialPrompt)}
          onOpenChat={onOpenChat}
          onDeleted={() => {
            clearActiveNotebook();
            onRefreshList();
          }}
        />
        {modalOpen && (
          <NotebookModal
            client={client}
            notebook={editingNotebook}
            onClose={() => setModalOpen(false)}
            onSaved={async () => {
              onRefreshList();
              await reloadNotebook(activeNotebookId);
            }}
            onDeleted={() => {
              clearActiveNotebook();
              onRefreshList();
            }}
          />
        )}
      </>
    );
  }

  return (
    <section className="devx-projects-stage devx-nb-stage devx-sp-list-stage">
      <SettingsToast message={toast?.msg ?? null} kind={toast?.kind} onClear={() => setToast(null)} />

      <input
        ref={importPkgInputRef}
        type="file"
        accept=".devxbook,.json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportPackageFile(f);
          e.target.value = '';
        }}
      />

      <div className="devx-projects-header devx-sp-list-header">
        <div>
          <h1 className="devx-projects-title devx-sp-list-title">{tr(lang, 'Блокноты')}</h1>
          <p className="devx-projects-sub">
            {tr(lang, 'Источники, учёба с SM-2 карточками, карта понятий, шпаргалка и чаты с ИИ по теме.')}
          </p>
        </div>
        <div className="devx-nb-header-btns">
          <PillButton
            variant="outline"
            disabled={!connected}
            onClick={() => importPkgInputRef.current?.click()}
          >
            <IconFileImport size={15} />
            <span>{tr(lang, 'Импорт .devxbook')}</span>
          </PillButton>
          <PillButton
            variant="primary"
            disabled={!connected}
            onClick={() => {
              setEditingNotebook(null);
              setModalOpen(true);
            }}
          >
            <IconPlus size={15} />
            <span>{tr(lang, 'Создать блокнот')}</span>
          </PillButton>
        </div>
      </div>

      {/* Templates & Archive Bar */}
      <div className="devx-nb-templates-bar">
        <span className="devx-nb-templates-label">{tr(lang, 'Шаблоны:')}</span>
        {NB_TEMPLATES.map((tpl) => (
          <button
            key={tpl.id}
            type="button"
            className="devx-nb-template-pill"
            disabled={!connected}
            onClick={() => void createFromTemplate(tpl)}
          >
            <SpaceGlyph icon={tpl.icon} size={14} color={tpl.color} />
            <span>{tr(lang, tpl.label)}</span>
          </button>
        ))}

        <div className="devx-sp-list-tools">
          {notebooks.length >= 4 && (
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
            className={`devx-nb-template-pill ${showArchivedList ? 'active' : ''}`}
            onClick={() => setShowArchivedList((v) => !v)}
          >
            <IconArchive size={14} />
            <span>{showArchivedList ? tr(lang, 'Активные') : tr(lang, 'Архив')}</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="devx-projects-empty">{tr(lang, 'Загрузка блокнота…')}</div>
      ) : visibleNotebooks.length === 0 ? (
        <div className="devx-projects-empty">
          {showArchivedList
            ? tr(lang, 'В архиве пока нет блокнотов.')
            : tr(lang, 'Блокнотов пока нет. Выберите шаблон выше или создайте свой блокнот.')}
        </div>
      ) : (
        <div className="devx-projects-grid devx-sp-cards-grid">
          {visibleNotebooks.map((nb, idx) => {
            const color = resolveTintColor(nb.look?.color, nb.kind === 'ideas' ? '#e8a05c' : '#6c9be8');
            const lessons = nb.lessons || [];
            const doneLessons = lessons.filter((l) => l.status === 'done').length;
            const nbChatCount = chats.filter((c) => c.spaceId === nb.id).length;

            return (
              <div
                key={nb.id}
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
                    onClick={() => void openNotebook(nb.id)}
                  >
                    <span
                      className="devx-sp-space-card-badge"
                      style={{ background: hexToTint(color, 0.16) }}
                    >
                      <SpaceGlyph icon={nb.look?.icon || (nb.kind === 'ideas' ? 'bulb' : 'book')} size={24} color={color} />
                    </span>

                    <div className="devx-sp-space-card-titles">
                      <div className="devx-sp-space-card-eyebrow" style={{ color }}>
                        <span>{nb.kind === 'study' ? tr(lang, 'УЧЕБНЫЙ БЛОКНОТ') : tr(lang, 'БЛОКНОТ ИДЕЙ')}</span>
                        {nb.pinned && <IconPin size={12} />}
                      </div>
                      <div className="devx-sp-space-card-name">{nb.name}</div>
                    </div>
                  </button>

                  <div className="devx-nb-overflow-wrap" style={{ position: 'relative' }}>
                    <button
                      type="button"
                      className="devx-icon-btn"
                      onClick={() => setCardMenuId((cur) => (cur === nb.id ? null : nb.id))}
                      title={tr(lang, 'Действия')}
                    >
                      <IconDotsVertical size={16} />
                    </button>
                    {cardMenuId === nb.id && (
                      <div className="devx-nb-menu-popover">
                        <button
                          type="button"
                          className="devx-nb-menu-item"
                          onClick={() => void togglePinNotebook(nb.id, nb.pinned)}
                        >
                          <IconPin size={14} />
                          <span>{nb.pinned ? tr(lang, 'Открепить') : tr(lang, 'Закрепить')}</span>
                        </button>
                        <button
                          type="button"
                          className="devx-nb-menu-item"
                          onClick={() => {
                            setCardMenuId(null);
                            setEditingNotebook(nb);
                            setModalOpen(true);
                          }}
                        >
                          <IconEdit size={14} />
                          <span>{tr(lang, 'Настроить')}</span>
                        </button>
                        <button
                          type="button"
                          className="devx-nb-menu-item"
                          onClick={() => void duplicateNotebook(nb.id)}
                        >
                          <IconCopy size={14} />
                          <span>{tr(lang, 'Дублировать')}</span>
                        </button>
                        <button
                          type="button"
                          className="devx-nb-menu-item danger"
                          onClick={() => {
                            setCardMenuId(null);
                            setDeleteTarget(nb);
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
                  onClick={() => void openNotebook(nb.id)}
                >
                  {(nb.goal || nb.description) && (
                    <div className="devx-sp-space-card-desc">{nb.goal || nb.description}</div>
                  )}

                  <div className="devx-sp-space-card-chips">
                    <span className="devx-sp-mini-stat">{tr(lang, 'Ист.: {0}', nb.sourceCount)}</span>
                    <span className="devx-sp-mini-stat">{tr(lang, 'Чаты: {0}', nbChatCount)}</span>
                    <span className="devx-sp-mini-stat">{tr(lang, 'Карт.: {0}', nb.cardCount)}</span>
                    {lessons.length > 0 && (
                      <span className="devx-sp-mini-stat">{tr(lang, 'Уроки: {0}/{1}', doneLessons, lessons.length)}</span>
                    )}
                    {nb.dueCount > 0 && (
                      <span className="devx-sp-mini-stat due" style={{ color, borderColor: hexToTint(color, 0.35) }}>
                        {tr(lang, 'Повтор: {0}', nb.dueCount)}
                      </span>
                    )}
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && client && (
        <NotebookModal
          client={client}
          notebook={editingNotebook}
          onClose={() => setModalOpen(false)}
          onSaved={(saved) => {
            onRefreshList();
            if (!editingNotebook) {
              void openNotebook(saved.id);
            }
          }}
          onDeleted={() => onRefreshList()}
        />
      )}

      <AndroidModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={tr(lang, 'Удалить блокнот?')}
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
                  void deleteNotebookById(id);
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
