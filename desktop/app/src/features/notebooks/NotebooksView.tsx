import { useEffect, useRef, useState } from 'react';
import {
  IconArrowLeft,
  IconBook,
  IconBulb,
  IconCards,
  IconEye,
  IconFileText,
  IconGraph,
  IconLink,
  IconMessageCircle,
  IconNotes,
  IconPlus,
  IconSettings,
  IconSparkles,
  IconTrash,
  IconUpload,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { MarkdownView } from '../../components/MarkdownView';
import { filesToDraftAttachments } from '../chat/attachments';
import {
  ConceptLink,
  ConceptNode,
  NotebookFullData,
  NotebookRecord,
  SrsRating,
  useNotebookStore,
} from '../../stores/notebookStore';
import { ConceptMapCanvas } from './ConceptMapCanvas';
import { NotebookModal } from './NotebookModal';

interface NotebooksViewProps {
  client: DesktopCoreClient | null;
  connected: boolean;
  onRefreshList: () => void;
  onStartNotebookChat: (notebookId: string) => void;
}

type NotebookTab = 'sources' | 'cards' | 'map' | 'cheatsheet';

export function NotebooksView({
  client,
  connected,
  onRefreshList,
  onStartNotebookChat,
}: NotebooksViewProps) {
  const notebooks = useNotebookStore((s) => s.notebooks);
  const activeNotebookId = useNotebookStore((s) => s.activeNotebookId);
  const activeData = useNotebookStore((s) => s.activeData);
  const loading = useNotebookStore((s) => s.loading);
  const error = useNotebookStore((s) => s.error);
  const setActiveData = useNotebookStore((s) => s.setActiveData);
  const clearActiveNotebook = useNotebookStore((s) => s.clearActiveNotebook);
  const setLoading = useNotebookStore((s) => s.setLoading);
  const setError = useNotebookStore((s) => s.setError);

  const [tab, setTab] = useState<NotebookTab>('sources');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingNotebook, setEditingNotebook] = useState<NotebookRecord | null>(null);

  // Source creation & viewer state
  const [sourceMode, setSourceMode] = useState<'none' | 'text' | 'web'>('none');
  const [srcTitle, setSrcTitle] = useState('');
  const [srcText, setSrcText] = useState('');
  const [srcUrl, setSrcUrl] = useState('');
  const [srcBusy, setSrcBusy] = useState(false);
  const [viewingSource, setViewingSource] = useState<{ title: string; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Flashcards state
  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');
  const [cardTopic, setCardTopic] = useState('');
  const [cardsGenerating, setCardsGenerating] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewFlipped, setReviewFlipped] = useState(false);

  // Concept map & Cheatsheet state
  const [mapGenerating, setMapGenerating] = useState(false);
  const [cheatsheetDraft, setCheatsheetDraft] = useState('');
  const [cheatsheetPreview, setCheatsheetPreview] = useState(false);
  const [cheatsheetSaved, setCheatsheetSaved] = useState(false);

  useEffect(() => {
    if (activeData) {
      setCheatsheetDraft(activeData.notebook.cheatsheet || '');
    }
  }, [activeData?.notebook.id, activeData?.notebook.cheatsheet]);

  const reloadNotebook = async (id: string) => {
    if (!client) return;
    setLoading(true);
    setError(null);
    try {
      const data = await client.call<NotebookFullData>('notebook.get', { notebookId: id });
      setActiveData(data);
    } catch (err: any) {
      setLoading(false);
      setError(err?.message || 'Не удалось загрузить блокнот');
    }
  };

  const openNotebook = async (id: string) => {
    setTab('sources');
    setReviewing(false);
    setReviewFlipped(false);
    setSourceMode('none');
    await reloadNotebook(id);
  };

  const addTextSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !activeNotebookId || !srcText.trim()) return;
    setSrcBusy(true);
    setError(null);
    try {
      await client.call('notebook.source.add', {
        notebookId: activeNotebookId,
        kind: 'text',
        title: srcTitle.trim() || 'Текстовая заметка',
        text: srcText,
      });
      setSrcTitle('');
      setSrcText('');
      setSourceMode('none');
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch (err: any) {
      setError(err?.message || 'Не удалось добавить источник');
    } finally {
      setSrcBusy(false);
    }
  };

  const addWebSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !activeNotebookId || !srcUrl.trim()) return;
    setSrcBusy(true);
    setError(null);
    try {
      await client.call(
        'notebook.source.add',
        {
          notebookId: activeNotebookId,
          kind: 'web',
          url: srcUrl.trim(),
          title: srcTitle.trim() || undefined,
        },
        30_000,
      );
      setSrcUrl('');
      setSrcTitle('');
      setSourceMode('none');
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch (err: any) {
      setError(err?.message || 'Не удалось загрузить веб-страницу');
    } finally {
      setSrcBusy(false);
    }
  };

  const uploadSourceFiles = async (files: FileList) => {
    if (!client || !activeNotebookId) return;
    setSrcBusy(true);
    setError(null);
    try {
      const drafts = await filesToDraftAttachments(files);
      for (const file of drafts) {
        await client.call('notebook.source.add', {
          notebookId: activeNotebookId,
          kind: 'file',
          title: file.name,
          mime: file.mime,
          dataBase64: file.dataBase64,
        });
      }
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch (err: any) {
      setError(err?.message || 'Не удалось загрузить файл');
    } finally {
      setSrcBusy(false);
    }
  };

  const toggleSource = async (sourceId: string, enabled: boolean) => {
    if (!client || !activeNotebookId) return;
    try {
      await client.call('notebook.source.toggle', {
        notebookId: activeNotebookId,
        sourceId,
        enabled: !enabled,
      });
      await reloadNotebook(activeNotebookId);
    } catch {}
  };

  const deleteSource = async (sourceId: string) => {
    if (!client || !activeNotebookId) return;
    try {
      await client.call('notebook.source.delete', { notebookId: activeNotebookId, sourceId });
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch {}
  };

  const openSourcePreview = async (sourceId: string) => {
    if (!client || !activeNotebookId) return;
    try {
      const res = await client.call<{ source: { title: string }; text: string }>(
        'notebook.source.read',
        { notebookId: activeNotebookId, sourceId },
      );
      setViewingSource({ title: res.source.title, text: res.text });
    } catch {}
  };

  const createCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !activeNotebookId || !cardFront.trim() || !cardBack.trim()) return;
    setError(null);
    try {
      await client.call('notebook.cards.create', {
        notebookId: activeNotebookId,
        front: cardFront.trim(),
        back: cardBack.trim(),
        topic: cardTopic.trim(),
      });
      setCardFront('');
      setCardBack('');
      setCardTopic('');
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch (err: any) {
      setError(err?.message || 'Не удалось создать карточку');
    }
  };

  const generateCards = async () => {
    if (!client || !activeNotebookId || cardsGenerating) return;
    setCardsGenerating(true);
    setError(null);
    try {
      await client.call(
        'notebook.cards.generate',
        { notebookId: activeNotebookId, count: 6 },
        60_000,
      );
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch (err: any) {
      setError(err?.message || 'Не удалось сгенерировать карточки');
    } finally {
      setCardsGenerating(false);
    }
  };

  const reviewCurrentCard = async (cardId: string, rating: SrsRating) => {
    if (!client || !activeNotebookId) return;
    setReviewFlipped(false);
    try {
      await client.call('notebook.cards.review', {
        notebookId: activeNotebookId,
        cardId,
        rating,
      });
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch {}
  };

  const deleteCard = async (cardId: string) => {
    if (!client || !activeNotebookId) return;
    try {
      await client.call('notebook.cards.delete', { notebookId: activeNotebookId, cardId });
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch {}
  };

  const generateMap = async () => {
    if (!client || !activeNotebookId || mapGenerating) return;
    setMapGenerating(true);
    setError(null);
    try {
      await client.call('notebook.map.generate', { notebookId: activeNotebookId }, 60_000);
      await reloadNotebook(activeNotebookId);
    } catch (err: any) {
      setError(err?.message || 'Не удалось построить карту понятий');
    } finally {
      setMapGenerating(false);
    }
  };

  const saveMap = async (concepts: ConceptNode[], links: ConceptLink[]) => {
    if (!client || !activeNotebookId) return;
    await client.call('notebook.map.save', { notebookId: activeNotebookId, concepts, links });
    await reloadNotebook(activeNotebookId);
  };

  const saveCheatsheet = async () => {
    if (!client || !activeNotebookId) return;
    try {
      await client.call('notebook.update', {
        notebookId: activeNotebookId,
        cheatsheet: cheatsheetDraft,
      });
      setCheatsheetSaved(true);
      window.setTimeout(() => setCheatsheetSaved(false), 1500);
      await reloadNotebook(activeNotebookId);
    } catch (err: any) {
      setError(err?.message || 'Не удалось сохранить шпаргалку');
    }
  };

  if (!activeNotebookId || !activeData) {
    return (
      <section className="devx-projects-stage">
        <div className="devx-projects-header">
          <div>
            <h1 className="devx-projects-title">Блокноты</h1>
            <p className="devx-projects-sub">
              Источники, флеш-карточки с интервальным повторением (SM-2), карта понятий и шпаргалка.
            </p>
          </div>
          <button
            type="button"
            className="devx-btn-primary"
            disabled={!connected}
            onClick={() => {
              setEditingNotebook(null);
              setModalOpen(true);
            }}
          >
            <IconPlus size={15} />
            <span>Создать блокнот</span>
          </button>
        </div>

        {loading ? (
          <div className="devx-projects-empty">Загрузка блокнота…</div>
        ) : notebooks.length === 0 ? (
          <div className="devx-projects-empty">
            Блокнотов пока нет. Создайте первый блокнот для учёбы или идей и добавьте источники.
          </div>
        ) : (
          <div className="devx-projects-grid">
            {notebooks.map((nb) => (
              <div key={nb.id} className="devx-project-card devx-nb-card">
                <div className="devx-project-card-top">
                  <button
                    type="button"
                    className="devx-project-card-main"
                    onClick={() => void openNotebook(nb.id)}
                  >
                    <span
                      className="devx-project-dot lg"
                      style={{ background: nb.look?.color || '#8b5cf6' }}
                    />
                    <span className="devx-project-card-name">{nb.name}</span>
                  </button>
                  <span className="devx-badge">
                    {nb.kind === 'ideas' ? 'Идеи' : 'Учёба'}
                  </span>
                </div>
                {nb.goal && <div className="devx-project-card-desc">Цель: {nb.goal}</div>}
                {nb.description && <div className="devx-project-card-desc">{nb.description}</div>}
                <div className="devx-nb-card-stats">
                  <span>Источники: {nb.sourceCount}</span>
                  <span>Карточек: {nb.cardCount}</span>
                  {nb.dueCount > 0 && (
                    <span className="devx-nb-due-badge">К повторению: {nb.dueCount}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {modalOpen && client && (
          <NotebookModal
            client={client}
            notebook={editingNotebook}
            onClose={() => setModalOpen(false)}
            onSaved={(nb) => {
              onRefreshList();
              if (!editingNotebook) void openNotebook(nb.id);
            }}
          />
        )}
      </section>
    );
  }

  const { notebook, sources, cards, conceptMap } = activeData;
  const now = Date.now();
  const dueCards = cards.filter((c) => c.srs.dueAt <= now);
  const currentReviewCard = dueCards[0] ?? null;

  return (
    <div className="devx-nb-workspace">
      <div className="devx-ws-header">
        <div className="devx-ws-title-group">
          <button
            type="button"
            className="devx-icon-btn"
            onClick={() => clearActiveNotebook()}
            title="Ко всем блокнотам"
          >
            <IconArrowLeft size={18} />
          </button>
          <span
            className="devx-project-dot lg"
            style={{ background: notebook.look?.color || '#8b5cf6' }}
          />
          <span className="devx-ws-title">{notebook.name}</span>
          <span className="devx-badge">
            {notebook.kind === 'ideas' ? <IconBulb size={12} /> : <IconBook size={12} />}
            <span>{notebook.kind === 'ideas' ? 'Идеи' : 'Учёба'}</span>
          </span>
        </div>

        <div className="devx-ws-actions">
          <button
            type="button"
            className="devx-btn-primary"
            onClick={() => onStartNotebookChat(notebook.id)}
          >
            <IconMessageCircle size={15} />
            <span>Чат с источниками</span>
          </button>
          <button
            type="button"
            className="devx-icon-btn"
            onClick={() => {
              setEditingNotebook(notebook);
              setModalOpen(true);
            }}
            title="Настроить блокнот"
          >
            <IconSettings size={17} />
          </button>
        </div>
      </div>

      <div className="devx-nb-tabs">
        <button
          type="button"
          className={`devx-nb-tab ${tab === 'sources' ? 'active' : ''}`}
          onClick={() => setTab('sources')}
        >
          <IconFileText size={15} />
          <span>Источники ({sources.length})</span>
        </button>
        <button
          type="button"
          className={`devx-nb-tab ${tab === 'cards' ? 'active' : ''}`}
          onClick={() => setTab('cards')}
        >
          <IconCards size={15} />
          <span>Карточки ({cards.length})</span>
          {dueCards.length > 0 && <span className="devx-nb-tab-pill">{dueCards.length}</span>}
        </button>
        <button
          type="button"
          className={`devx-nb-tab ${tab === 'map' ? 'active' : ''}`}
          onClick={() => setTab('map')}
        >
          <IconGraph size={15} />
          <span>Карта понятий</span>
        </button>
        <button
          type="button"
          className={`devx-nb-tab ${tab === 'cheatsheet' ? 'active' : ''}`}
          onClick={() => setTab('cheatsheet')}
        >
          <IconNotes size={15} />
          <span>Шпаргалка</span>
        </button>
      </div>

      {error && <div className="devx-error-banner">{error}</div>}

      <div className="devx-nb-body">
        {tab === 'sources' && (
          <div className="devx-nb-section">
            <div className="devx-nb-actions-row">
              <button
                type="button"
                className="devx-ghost-pill"
                onClick={() => setSourceMode(sourceMode === 'text' ? 'none' : 'text')}
              >
                <IconPlus size={14} />
                <span>Заметка</span>
              </button>
              <button
                type="button"
                className="devx-ghost-pill"
                onClick={() => setSourceMode(sourceMode === 'web' ? 'none' : 'web')}
              >
                <IconLink size={14} />
                <span>Веб-ссылка</span>
              </button>
              <button
                type="button"
                className="devx-ghost-pill"
                disabled={srcBusy}
                onClick={() => fileInputRef.current?.click()}
              >
                <IconUpload size={14} />
                <span>Файл</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files?.length) void uploadSourceFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>

            {sourceMode === 'text' && (
              <form className="devx-nb-box-form" onSubmit={(e) => void addTextSource(e)}>
                <input
                  type="text"
                  className="devx-input"
                  placeholder="Название заметки"
                  value={srcTitle}
                  onChange={(e) => setSrcTitle(e.target.value)}
                />
                <textarea
                  className="devx-input devx-project-instructions"
                  rows={4}
                  placeholder="Вставьте текст конспекта, статьи или документа…"
                  value={srcText}
                  onChange={(e) => setSrcText(e.target.value)}
                />
                <div className="devx-nb-form-foot">
                  <button type="button" className="devx-ghost-pill" onClick={() => setSourceMode('none')}>
                    Отмена
                  </button>
                  <button type="submit" className="devx-btn-primary" disabled={srcBusy || !srcText.trim()}>
                    Добавить источник
                  </button>
                </div>
              </form>
            )}

            {sourceMode === 'web' && (
              <form className="devx-nb-box-form" onSubmit={(e) => void addWebSource(e)}>
                <input
                  type="url"
                  className="devx-input"
                  placeholder="https://..."
                  value={srcUrl}
                  onChange={(e) => setSrcUrl(e.target.value)}
                />
                <input
                  type="text"
                  className="devx-input"
                  placeholder="Название (необязательно)"
                  value={srcTitle}
                  onChange={(e) => setSrcTitle(e.target.value)}
                />
                <div className="devx-nb-form-foot">
                  <button type="button" className="devx-ghost-pill" onClick={() => setSourceMode('none')}>
                    Отмена
                  </button>
                  <button type="submit" className="devx-btn-primary" disabled={srcBusy || !srcUrl.trim()}>
                    {srcBusy ? 'Загрузка…' : 'Скачать и добавить'}
                  </button>
                </div>
              </form>
            )}

            {sources.length === 0 ? (
              <div className="devx-projects-empty">
                Источников пока нет. Добавьте текст, файл или веб-ссылку — ИИ сможет опираться на них в чате и при создании карточек.
              </div>
            ) : (
              <div className="devx-nb-sources-list">
                {sources.map((src) => (
                  <div key={src.id} className="devx-nb-source-row">
                    <div className="devx-nb-source-info">
                      <div className="devx-nb-source-title">{src.title}</div>
                      <div className="devx-nb-source-meta">
                        {src.kind.toUpperCase()} · {src.size} байт
                        {src.url ? ` · ${src.url}` : ''}
                      </div>
                    </div>

                    <div className="devx-nb-source-actions">
                      <label className="devx-nb-switch" title="Использовать в контексте ИИ">
                        <input
                          type="checkbox"
                          checked={src.enabled}
                          onChange={() => void toggleSource(src.id, src.enabled)}
                        />
                        <span>В контексте ИИ</span>
                      </label>
                      <button
                        type="button"
                        className="devx-icon-btn"
                        onClick={() => void openSourcePreview(src.id)}
                        title="Просмотреть"
                      >
                        <IconEye size={16} />
                      </button>
                      <button
                        type="button"
                        className="devx-icon-btn devx-danger-text"
                        onClick={() => void deleteSource(src.id)}
                        title="Удалить"
                      >
                        <IconTrash size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'cards' && (
          <div className="devx-nb-section">
            <div className="devx-nb-cards-bar">
              <div className="devx-cmap-stats">
                Всего: {cards.length} · К повторению сейчас: {dueCards.length}
              </div>
              <div className="devx-nb-actions-row">
                <button
                  type="button"
                  className="devx-ghost-pill"
                  disabled={dueCards.length === 0}
                  onClick={() => {
                    setReviewing((r) => !r);
                    setReviewFlipped(false);
                  }}
                >
                  <IconCards size={14} />
                  <span>{reviewing ? 'К списку' : `Повторить (${dueCards.length})`}</span>
                </button>
                <button
                  type="button"
                  className="devx-btn-primary"
                  disabled={cardsGenerating}
                  onClick={() => void generateCards()}
                >
                  <IconSparkles size={15} />
                  <span>{cardsGenerating ? 'Генерация…' : 'Сгенерировать ИИ'}</span>
                </button>
              </div>
            </div>

            {reviewing ? (
              currentReviewCard ? (
                <div className="devx-srs-stage">
                  <div className="devx-srs-card" onClick={() => setReviewFlipped((v) => !v)}>
                    {currentReviewCard.topic && (
                      <span className="devx-badge">{currentReviewCard.topic}</span>
                    )}
                    <div className="devx-srs-front">{currentReviewCard.front}</div>
                    {reviewFlipped ? (
                      <div className="devx-srs-back">{currentReviewCard.back}</div>
                    ) : (
                      <div className="devx-srs-hint">Нажмите, чтобы показать ответ</div>
                    )}
                  </div>

                  {reviewFlipped && (
                    <div className="devx-srs-ratings">
                      <button
                        type="button"
                        className="devx-srs-btn again"
                        onClick={() => void reviewCurrentCard(currentReviewCard.id, 'again')}
                      >
                        Снова (10м)
                      </button>
                      <button
                        type="button"
                        className="devx-srs-btn hard"
                        onClick={() => void reviewCurrentCard(currentReviewCard.id, 'hard')}
                      >
                        Трудно
                      </button>
                      <button
                        type="button"
                        className="devx-srs-btn good"
                        onClick={() => void reviewCurrentCard(currentReviewCard.id, 'good')}
                      >
                        Хорошо
                      </button>
                      <button
                        type="button"
                        className="devx-srs-btn easy"
                        onClick={() => void reviewCurrentCard(currentReviewCard.id, 'easy')}
                      >
                        Легко
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="devx-projects-empty">
                  Все карточки на сегодня повторены! Возвращайтесь позже или добавьте новые.
                </div>
              )
            ) : (
              <>
                <form className="devx-nb-box-form" onSubmit={(e) => void createCard(e)}>
                  <div className="devx-nb-card-inputs">
                    <input
                      type="text"
                      className="devx-input"
                      placeholder="Лицевая сторона (вопрос / термин)"
                      value={cardFront}
                      onChange={(e) => setCardFront(e.target.value)}
                    />
                    <input
                      type="text"
                      className="devx-input"
                      placeholder="Тема (необязательно)"
                      value={cardTopic}
                      onChange={(e) => setCardTopic(e.target.value)}
                    />
                  </div>
                  <textarea
                    className="devx-input"
                    rows={2}
                    placeholder="Оборотная сторона (ответ)"
                    value={cardBack}
                    onChange={(e) => setCardBack(e.target.value)}
                  />
                  <div className="devx-nb-form-foot">
                    <button
                      type="submit"
                      className="devx-ghost-pill"
                      disabled={!cardFront.trim() || !cardBack.trim()}
                    >
                      <IconPlus size={14} />
                      <span>Добавить карточку</span>
                    </button>
                  </div>
                </form>

                {cards.length === 0 ? (
                  <div className="devx-projects-empty">
                    Карточек пока нет. Создайте вручную или нажмите «Сгенерировать ИИ».
                  </div>
                ) : (
                  <div className="devx-nb-cards-list">
                    {cards.map((card) => (
                      <div key={card.id} className="devx-nb-card-row">
                        <div className="devx-nb-card-row-body">
                          <div className="devx-nb-card-row-front">{card.front}</div>
                          <div className="devx-nb-card-row-back">{card.back}</div>
                          <div className="devx-nb-card-row-meta">
                            {card.topic && <span>#{card.topic} · </span>}
                            <span>
                              Повторов: {card.srs.reps} · Интервал: {card.srs.intervalDays} дн.
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="devx-icon-btn devx-danger-text"
                          onClick={() => void deleteCard(card.id)}
                          title="Удалить"
                        >
                          <IconTrash size={15} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'map' && (
          <ConceptMapCanvas
            concepts={conceptMap.concepts}
            links={conceptMap.links}
            generating={mapGenerating}
            onGenerate={() => void generateMap()}
            onSave={saveMap}
          />
        )}

        {tab === 'cheatsheet' && (
          <div className="devx-nb-section">
            <div className="devx-nb-cards-bar">
              <div className="devx-nb-actions-row">
                <button
                  type="button"
                  className={`devx-chip-toggle ${!cheatsheetPreview ? 'active' : ''}`}
                  onClick={() => setCheatsheetPreview(false)}
                >
                  Редактор
                </button>
                <button
                  type="button"
                  className={`devx-chip-toggle ${cheatsheetPreview ? 'active' : ''}`}
                  onClick={() => setCheatsheetPreview(true)}
                >
                  Предпросмотр
                </button>
              </div>
              <button type="button" className="devx-btn-primary" onClick={() => void saveCheatsheet()}>
                {cheatsheetSaved ? 'Сохранено' : 'Сохранить'}
              </button>
            </div>

            {cheatsheetPreview ? (
              <div className="devx-cheatsheet-preview">
                {cheatsheetDraft.trim() ? (
                  <MarkdownView text={cheatsheetDraft} serif />
                ) : (
                  <div className="devx-feed-empty">Шпаргалка пока пуста.</div>
                )}
              </div>
            ) : (
              <textarea
                className="devx-input devx-cheatsheet-editor"
                placeholder="# Шпаргалка по блокноту&#10;Записывайте ключевые формулы, определения и схемы (поддерживается Markdown и Mermaid)…"
                value={cheatsheetDraft}
                onChange={(e) => setCheatsheetDraft(e.target.value)}
              />
            )}
          </div>
        )}
      </div>

      {viewingSource && (
        <div className="devx-modal-backdrop" onClick={() => setViewingSource(null)}>
          <div className="devx-modal devx-source-viewer" onClick={(e) => e.stopPropagation()}>
            <div className="devx-modal-head">
              <strong>{viewingSource.title}</strong>
              <button type="button" className="devx-icon-btn" onClick={() => setViewingSource(null)}>
                <IconX size={18} />
              </button>
            </div>
            <pre className="devx-source-viewer-body">{viewingSource.text}</pre>
          </div>
        </div>
      )}

      {modalOpen && client && (
        <NotebookModal
          client={client}
          notebook={editingNotebook}
          onClose={() => setModalOpen(false)}
          onSaved={() => {
            onRefreshList();
            if (activeNotebookId) void reloadNotebook(activeNotebookId);
          }}
          onDeleted={(deletedId) => {
            if (activeNotebookId === deletedId) clearActiveNotebook();
            onRefreshList();
          }}
        />
      )}
    </div>
  );
}
