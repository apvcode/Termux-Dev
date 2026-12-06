import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconArchive,
  IconArrowLeft,
  IconBook,
  IconBolt,
  IconBulb,
  IconCalendar,
  IconCards,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconClipboardList,
  IconCopy,
  IconDotsVertical,
  IconDownload,
  IconEdit,
  IconFile,
  IconFileExport,
  IconFileImport,
  IconFlame,
  IconLink,
  IconListCheck,
  IconMessagePlus,
  IconMicrophone,
  IconNetwork,
  IconNote,
  IconPin,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerStop,
  IconPlus,
  IconRefresh,
  IconSettings,
  IconSparkles,
  IconTarget,
  IconTrash,
  IconUpload,
  IconWorldSearch,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { MarkdownView } from '../../components/MarkdownView';
import { hexToTint, SpaceGlyph } from '../../components/SpaceLook';
import { ChatListItem } from '../../stores/chatStore';
import {
  ConceptLink,
  ConceptNode,
  FlashcardRecord,
  NotebookFullData,
  NotebookKind,
  NotebookRecord,
  SrsRating,
  StudyLesson,
  useNotebookStore,
} from '../../stores/notebookStore';
import { filesToDraftAttachments } from '../chat/attachments';
import {
  AndroidModal,
  AndroidSwitch,
  DevxField,
  PillButton,
  SettingsToast,
} from '../settings/SettingsPrimitives';
import { ConceptMapCanvas } from './ConceptMapCanvas';
import { NotebookModal } from './NotebookModal';

interface NotebooksViewProps {
  client: DesktopCoreClient | null;
  connected: boolean;
  chats: ChatListItem[];
  onRefreshList: () => void;
  onStartNotebookChat: (notebookId: string, initialPrompt?: string) => void;
  onOpenChat: (chatId: string) => void;
}

type NbTab = 'sources' | 'cards' | 'map' | 'chats';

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
    color: '#8b5cf6',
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
    color: '#3b82f6',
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
    icon: 'writing',
    color: '#10b981',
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
    icon: 'science',
    color: '#f59e0b',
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
    color: '#06b6d4',
  },
];

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function todayKey(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dayShortLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(y, m - 1, d);
  return ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'][dt.getDay()] || '';
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function calcStreak(studyLog: Record<string, number> | undefined): number {
  if (!studyLog) return 0;
  let streak = 0;
  // Count consecutive days ending today or yesterday
  const startOffset = (studyLog[todayKey(0)] || 0) > 0 ? 0 : 1;
  for (let i = startOffset; i < 60; i++) {
    if ((studyLog[todayKey(i)] || 0) > 0) streak += 1;
    else break;
  }
  return streak;
}

export function NotebooksView({
  client,
  connected,
  chats,
  onRefreshList,
  onStartNotebookChat,
  onOpenChat,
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

  const [tab, setTab] = useState<NbTab>('sources');
  const [showArchivedList, setShowArchivedList] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingNotebook, setEditingNotebook] = useState<NotebookRecord | null>(null);
  const [cardMenuId, setCardMenuId] = useState<string | null>(null);
  const [heroMenuOpen, setHeroMenuOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; kind?: 'info' | 'error' } | null>(null);

  // Study Settings modal
  const [studySettingsOpen, setStudySettingsOpen] = useState(false);
  const [settingsGoal, setSettingsGoal] = useState('');
  const [settingsInstructions, setSettingsInstructions] = useState('');
  const [settingsUseNotes, setSettingsUseNotes] = useState(true);
  const [settingsReasoning, setSettingsReasoning] = useState('');
  const [settingsDeadline, setSettingsDeadline] = useState('');

  // Sources state
  const [sourceMode, setSourceMode] = useState<'none' | 'text' | 'web'>('none');
  const [srcTitle, setSrcTitle] = useState('');
  const [srcText, setSrcText] = useState('');
  const [srcUrl, setSrcUrl] = useState('');
  const [srcBusy, setSrcBusy] = useState(false);
  const [viewingSource, setViewingSource] = useState<{ title: string; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importPkgInputRef = useRef<HTMLInputElement>(null);

  // Flashcards state
  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');
  const [cardTopic, setCardTopic] = useState('');
  const [editingCard, setEditingCard] = useState<FlashcardRecord | null>(null);
  const [cardsGenerating, setCardsGenerating] = useState(false);
  const [reviewMode, setReviewMode] = useState(false);
  const [reviewFlipped, setReviewFlipped] = useState(false);
  const [importCardsOpen, setImportCardsOpen] = useState(false);
  const [importCardsText, setImportCardsText] = useState('');

  // Concept map
  const [mapGenerating, setMapGenerating] = useState(false);

  // Cheatsheet & Mistakes modals
  const [cheatsheetOpen, setCheatsheetOpen] = useState(false);
  const [cheatsheetDraft, setCheatsheetDraft] = useState('');
  const [cheatsheetPreview, setCheatsheetPreview] = useState(true);
  const [mistakesOpen, setMistakesOpen] = useState(false);

  // Lessons
  const [lessonsExpanded, setLessonsExpanded] = useState(false);
  const [newLessonTitle, setNewLessonTitle] = useState('');
  const [newLessonNotes, setNewLessonNotes] = useState('');

  // Goal quick-edit modal
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');

  // Pomodoro focus timer
  const [pomoMinutes, setPomoMinutes] = useState<15 | 25 | 45>(25);
  const [pomoLeftSec, setPomoLeftSec] = useState(25 * 60);
  const [pomoRunning, setPomoRunning] = useState(false);

  const showToast = useCallback((msg: string, kind: 'info' | 'error' = 'info') => {
    setToast({ msg, kind });
  }, []);

  const reloadNotebook = useCallback(
    async (id: string) => {
      if (!client) return;
      try {
        const data = await client.call<NotebookFullData>('notebook.get', { notebookId: id });
        setActiveData(data);
        setCheatsheetDraft(data.notebook.cheatsheet || '');
      } catch (err: any) {
        setError(err?.message || 'Не удалось загрузить блокнот');
      }
    },
    [client, setActiveData, setError],
  );

  const openNotebook = useCallback(
    async (id: string) => {
      if (!client) return;
      setLoading(true);
      setError(null);
      setTab('sources');
      setReviewMode(false);
      setReviewFlipped(false);
      setSourceMode('none');
      setHeroMenuOpen(false);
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
        setHeroMenuOpen(false);
        setCardMenuId(null);
      }
    };
    window.addEventListener('mousedown', closeMenus);
    return () => window.removeEventListener('mousedown', closeMenus);
  }, []);

  // Pomodoro tick
  useEffect(() => {
    if (!pomoRunning) return;
    const t = window.setInterval(() => {
      setPomoLeftSec((prev) => {
        if (prev <= 1) {
          setPomoRunning(false);
          if (client && activeNotebookId) {
            void client
              .call('notebook.studyLog.add', { notebookId: activeNotebookId, minutes: pomoMinutes })
              .then(() => reloadNotebook(activeNotebookId))
              .catch(() => {});
          }
          showToast(`Сессия ${pomoMinutes} мин записана в прогресс`);
          return pomoMinutes * 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [activeNotebookId, client, pomoMinutes, pomoRunning, reloadNotebook, showToast]);

  const selectPomodoroDuration = (m: 15 | 25 | 45) => {
    setPomoRunning(false);
    setPomoMinutes(m);
    setPomoLeftSec(m * 60);
  };

  const logPomodoroNow = async () => {
    if (!client || !activeNotebookId) return;
    const elapsedMin = Math.max(1, Math.round((pomoMinutes * 60 - pomoLeftSec) / 60) || pomoMinutes);
    setPomoRunning(false);
    setPomoLeftSec(pomoMinutes * 60);
    try {
      await client.call('notebook.studyLog.add', {
        notebookId: activeNotebookId,
        minutes: elapsedMin,
      });
      await reloadNotebook(activeNotebookId);
      showToast(`Записано ${elapsedMin} мин обучения`);
    } catch {
      showToast('Не удалось записать время', 'error');
    }
  };

  // Keyboard shortcuts during SRS card review
  const dueCards = useMemo(() => {
    if (!activeData) return [];
    const now = Date.now();
    return (activeData.cards || []).filter((c) => (c.srs?.dueAt ?? 0) <= now);
  }, [activeData]);

  const currentReviewCard = reviewMode ? dueCards[0] ?? null : null;

  const reviewCurrentCard = useCallback(
    async (cardId: string, rating: SrsRating) => {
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
    },
    [activeNotebookId, client, onRefreshList, reloadNotebook],
  );

  useEffect(() => {
    if (!reviewMode || !currentReviewCard) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setReviewFlipped((v) => !v);
      } else if (reviewFlipped) {
        if (e.key === '1') void reviewCurrentCard(currentReviewCard.id, 'again');
        if (e.key === '2') void reviewCurrentCard(currentReviewCard.id, 'hard');
        if (e.key === '3') void reviewCurrentCard(currentReviewCard.id, 'good');
        if (e.key === '4') void reviewCurrentCard(currentReviewCard.id, 'easy');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentReviewCard, reviewCurrentCard, reviewFlipped, reviewMode]);

  const createFromTemplate = async (tpl: NotebookTemplate) => {
    if (!client || !connected) return;
    try {
      const res = await client.call<{ notebook: NotebookRecord }>('notebook.create', {
        kind: tpl.kind,
        name: tpl.name,
        goal: tpl.goal,
        description: tpl.description,
        instructions: tpl.instructions,
        look: { icon: tpl.icon, color: tpl.color },
      });
      onRefreshList();
      await openNotebook(res.notebook.id);
    } catch (err: any) {
      showToast(err?.message || 'Не удалось создать блокнот', 'error');
    }
  };

  const handleImportPackageFile = async (file: File) => {
    if (!client) return;
    try {
      const raw = await file.text();
      const pkg = JSON.parse(raw);
      const res = await client.call<{ notebook: NotebookRecord }>('notebook.import', { pkg });
      onRefreshList();
      showToast(`Блокнот «${res.notebook.name}» импортирован`);
      await openNotebook(res.notebook.id);
    } catch (err: any) {
      showToast(err?.message || 'Неверный файл .devxbook', 'error');
    }
  };

  const handleExport = async (notebookId: string, format: 'md' | 'devxbook' | 'anki' | 'csv') => {
    if (!client) return;
    setHeroMenuOpen(false);
    try {
      const res = await client.call<{ filename: string; content: string }>('notebook.export', {
        notebookId,
        format,
      });
      downloadTextFile(
        res.filename,
        res.content,
        format === 'devxbook' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8',
      );
      showToast(`Экспортировано: ${res.filename}`);
    } catch (err: any) {
      showToast(err?.message || 'Ошибка экспорта', 'error');
    }
  };

  const togglePinNotebook = async (nbId: string, pinned: boolean) => {
    if (!client) return;
    setHeroMenuOpen(false);
    setCardMenuId(null);
    try {
      await client.call('notebook.update', { notebookId: nbId, pinned: !pinned });
      onRefreshList();
      if (activeNotebookId === nbId) await reloadNotebook(nbId);
      showToast(!pinned ? 'Блокнот закреплён' : 'Откреплено');
    } catch {}
  };

  const toggleArchiveNotebook = async (nbId: string, archived: boolean) => {
    if (!client) return;
    setHeroMenuOpen(false);
    try {
      await client.call('notebook.update', { notebookId: nbId, archived: !archived });
      onRefreshList();
      if (activeNotebookId === nbId) await reloadNotebook(nbId);
      showToast(!archived ? 'Перемещено в архив' : 'Восстановлено из архива');
    } catch {}
  };

  const duplicateNotebook = async (nbId: string) => {
    if (!client) return;
    setHeroMenuOpen(false);
    setCardMenuId(null);
    try {
      const res = await client.call<{ notebook: NotebookRecord }>('notebook.duplicate', {
        notebookId: nbId,
      });
      onRefreshList();
      showToast(`Создана копия «${res.notebook.name}»`);
    } catch (err: any) {
      showToast(err?.message || 'Не удалось дублировать', 'error');
    }
  };

  const deleteNotebookById = async (nbId: string) => {
    if (!client) return;
    setHeroMenuOpen(false);
    setCardMenuId(null);
    try {
      await client.call('notebook.delete', { notebookId: nbId });
      if (activeNotebookId === nbId) {
        clearActiveNotebook();
      }
      onRefreshList();
      showToast('Блокнот удалён');
    } catch (err: any) {
      showToast(err?.message || 'Не удалось удалить', 'error');
    }
  };

  // Sources actions
  const addTextSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !activeNotebookId || !srcText.trim()) return;
    setSrcBusy(true);
    setError(null);
    try {
      await client.call('notebook.source.add', {
        notebookId: activeNotebookId,
        kind: 'text',
        title: srcTitle.trim() || 'Заметка',
        text: srcText.trim(),
      });
      setSrcTitle('');
      setSrcText('');
      setSourceMode('none');
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch (err: any) {
      setError(err?.message || 'Не удалось добавить заметку');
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
      showToast(`Добавлено файлов: ${drafts.length}`);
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

  // Cards actions
  const submitCardForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !activeNotebookId || !cardFront.trim() || !cardBack.trim()) return;
    setError(null);
    try {
      if (editingCard) {
        await client.call('notebook.cards.update', {
          notebookId: activeNotebookId,
          cardId: editingCard.id,
          front: cardFront.trim(),
          back: cardBack.trim(),
          topic: cardTopic.trim(),
        });
        setEditingCard(null);
        showToast('Карточка обновлена');
      } else {
        await client.call('notebook.cards.create', {
          notebookId: activeNotebookId,
          front: cardFront.trim(),
          back: cardBack.trim(),
          topic: cardTopic.trim(),
        });
      }
      setCardFront('');
      setCardBack('');
      setCardTopic('');
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch (err: any) {
      setError(err?.message || 'Не удалось сохранить карточку');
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
      showToast('Карточки созданы');
    } catch (err: any) {
      setError(err?.message || 'Не удалось сгенерировать карточки');
    } finally {
      setCardsGenerating(false);
    }
  };

  const importCardsBulk = async () => {
    if (!client || !activeNotebookId || !importCardsText.trim()) return;
    try {
      const res = await client.call<{ added: number }>('notebook.cards.import', {
        notebookId: activeNotebookId,
        text: importCardsText,
      });
      setImportCardsOpen(false);
      setImportCardsText('');
      await reloadNotebook(activeNotebookId);
      onRefreshList();
      showToast(`Импортировано карточек: ${res.added}`);
    } catch (err: any) {
      showToast(err?.message || 'Не удалось импортировать карточки', 'error');
    }
  };

  const deleteCard = async (cardId: string) => {
    if (!client || !activeNotebookId) return;
    try {
      await client.call('notebook.cards.delete', { notebookId: activeNotebookId, cardId });
      await reloadNotebook(activeNotebookId);
      onRefreshList();
    } catch {}
  };

  // Map actions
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

  // Cheatsheet & Study controls
  const saveCheatsheet = async () => {
    if (!client || !activeNotebookId) return;
    try {
      await client.call('notebook.update', {
        notebookId: activeNotebookId,
        cheatsheet: cheatsheetDraft,
      });
      await reloadNotebook(activeNotebookId);
      showToast('Шпаргалка сохранена');
    } catch (err: any) {
      setError(err?.message || 'Не удалось сохранить шпаргалку');
    }
  };

  const saveLessons = async (lessons: StudyLesson[]) => {
    if (!client || !activeNotebookId) return;
    try {
      await client.call('notebook.update', { notebookId: activeNotebookId, lessons });
      await reloadNotebook(activeNotebookId);
    } catch {}
  };

  const addLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeData || !newLessonTitle.trim()) return;
    const current = activeData.notebook.lessons || [];
    const next: StudyLesson[] = [
      ...current,
      {
        id: `lesson_${Date.now().toString(36)}`,
        title: newLessonTitle.trim(),
        note: newLessonNotes.trim() || undefined,
        status: 'todo',
      },
    ];
    setNewLessonTitle('');
    setNewLessonNotes('');
    await saveLessons(next);
  };

  const toggleLessonDone = async (lessonId: string) => {
    if (!activeData) return;
    const next: StudyLesson[] = (activeData.notebook.lessons || []).map((l) =>
      l.id === lessonId ? { ...l, status: l.status === 'done' ? 'todo' : 'done' } : l,
    );
    await saveLessons(next);
  };

  const deleteLesson = async (lessonId: string) => {
    if (!activeData) return;
    const next = (activeData.notebook.lessons || []).filter((l) => l.id !== lessonId);
    await saveLessons(next);
  };

  const openStudySettings = () => {
    if (!activeData) return;
    const nb = activeData.notebook;
    setSettingsGoal(nb.goal || '');
    setSettingsInstructions(nb.instructions || '');
    setSettingsUseNotes(nb.useNotes !== false);
    setSettingsReasoning(nb.reasoningEffort || '');
    setSettingsDeadline(nb.deadline || '');
    setHeroMenuOpen(false);
    setStudySettingsOpen(true);
  };

  const saveStudySettings = async () => {
    if (!client || !activeNotebookId) return;
    try {
      await client.call('notebook.update', {
        notebookId: activeNotebookId,
        goal: settingsGoal.trim(),
        instructions: settingsInstructions,
        useNotes: settingsUseNotes,
        reasoningEffort: settingsReasoning || undefined,
        deadline: settingsDeadline.trim(),
      });
      setStudySettingsOpen(false);
      await reloadNotebook(activeNotebookId);
      onRefreshList();
      showToast('Настройки блокнота сохранены');
    } catch (err: any) {
      showToast(err?.message || 'Не удалось сохранить настройки', 'error');
    }
  };

  const visibleNotebooks = useMemo(() => {
    const filtered = notebooks.filter((n) => (showArchivedList ? n.archived : !n.archived));
    return [...filtered].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [notebooks, showArchivedList]);

  const activeNbId = activeData?.notebook?.id || '';
  const activeLessons = activeData?.notebook?.lessons || [];
  const activeStudyLog = activeData?.notebook?.studyLog;
  const activeCards = activeData?.cards || [];
  const activeSources = activeData?.sources || [];
  const activeConcepts = activeData?.conceptMap?.concepts || [];
  const activeLinks = activeData?.conceptMap?.links || [];
  const doneLessonsCount = activeLessons.filter((l) => l.status === 'done').length;
  const masteredCardsCount = activeCards.filter((c) => (c.srs?.reps ?? 0) >= 2 && (c.srs?.intervalDays ?? 0) >= 6).length;

  const nbChats = useMemo(
    () =>
      activeNbId
        ? chats
            .filter((c) => c.spaceId === activeNbId)
            .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
        : [],
    [activeNbId, chats],
  );

  // Overall Study Readiness Ring %
  const studyPercent = useMemo(() => {
    const parts: number[] = [];
    if (activeLessons.length > 0) parts.push((doneLessonsCount / activeLessons.length) * 100);
    if (activeCards.length > 0) parts.push((masteredCardsCount / activeCards.length) * 100);
    const weekMin = Object.values(activeStudyLog || {}).reduce((acc, v) => acc + (Number(v) || 0), 0);
    if (weekMin > 0) parts.push(Math.min(100, (weekMin / 120) * 100));
    if (parts.length === 0) return 0;
    return Math.round(parts.reduce((a, b) => a + b, 0) / parts.length);
  }, [activeCards.length, activeLessons.length, activeStudyLog, doneLessonsCount, masteredCardsCount]);

  const weekDays = useMemo(() => {
    const arr: Array<{ key: string; label: string; minutes: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const k = todayKey(i);
      arr.push({ key: k, label: dayShortLabel(k), minutes: activeStudyLog?.[k] || 0 });
    }
    return arr;
  }, [activeStudyLog]);

  // ===========================================================================
  // LIST VIEW
  // ===========================================================================
  if (!activeNotebookId || !activeData) {
    return (
      <section className="devx-projects-stage devx-nb-stage">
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

        <div className="devx-projects-header">
          <div>
            <h1 className="devx-projects-title">Блокноты</h1>
            <p className="devx-projects-sub">
              Источники, учёба с SM-2 карточками, карта понятий, шпаргалка и чаты с ИИ по теме.
            </p>
          </div>
          <div className="devx-nb-header-btns">
            <PillButton
              variant="outline"
              disabled={!connected}
              onClick={() => importPkgInputRef.current?.click()}
            >
              <IconFileImport size={15} />
              <span>Импорт .devxbook</span>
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
              <span>Создать блокнот</span>
            </PillButton>
          </div>
        </div>

        {/* Quick-create Android templates */}
        <div className="devx-nb-templates-bar">
          <span className="devx-nb-templates-label">Шаблоны:</span>
          {NB_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              className="devx-nb-template-pill"
              disabled={!connected}
              onClick={() => void createFromTemplate(tpl)}
            >
              <SpaceGlyph icon={tpl.icon} size={14} color={tpl.color} />
              <span>{tpl.label}</span>
            </button>
          ))}
          <button
            type="button"
            className={`devx-nb-template-pill ${showArchivedList ? 'active' : ''}`}
            onClick={() => setShowArchivedList((v) => !v)}
            style={{ marginLeft: 'auto' }}
          >
            <IconArchive size={14} />
            <span>{showArchivedList ? 'Активные' : 'Архив'}</span>
          </button>
        </div>

        {loading ? (
          <div className="devx-projects-empty">Загрузка блокнота…</div>
        ) : visibleNotebooks.length === 0 ? (
          <div className="devx-projects-empty">
            {showArchivedList
              ? 'В архиве пока нет блокнотов.'
              : 'Блокнотов пока нет. Выберите шаблон выше или создайте свой блокнот.'}
          </div>
        ) : (
          <div className="devx-projects-grid">
            {visibleNotebooks.map((nb) => {
              const color = nb.look?.color || '#8b5cf6';
              const lessons = nb.lessons || [];
              const doneLessons = lessons.filter((l) => l.status === 'done').length;
              return (
                <div key={nb.id} className="devx-project-card devx-nb-card">
                  <div className="devx-project-card-top">
                    <button
                      type="button"
                      className="devx-project-card-main"
                      onClick={() => void openNotebook(nb.id)}
                    >
                      <span
                        className="devx-nb-card-icon"
                        style={{ background: hexToTint(color, 0.16), color }}
                      >
                        <SpaceGlyph icon={nb.look?.icon || (nb.kind === 'ideas' ? 'bulb' : 'book')} size={18} color={color} />
                      </span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="devx-project-card-name" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {nb.pinned && <IconPin size={13} color={color} />}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {nb.name}
                          </span>
                        </div>
                      </div>
                    </button>
                    <div className="devx-nb-overflow-wrap" style={{ position: 'relative' }}>
                      <button
                        type="button"
                        className="devx-icon-btn"
                        onClick={() => setCardMenuId((cur) => (cur === nb.id ? null : nb.id))}
                        title="Действия"
                      >
                        <IconDotsVertical size={15} />
                      </button>
                      {cardMenuId === nb.id && (
                        <div className="devx-nb-menu-popover">
                          <button
                            type="button"
                            className="devx-nb-menu-item"
                            onClick={() => void togglePinNotebook(nb.id, nb.pinned)}
                          >
                            <IconPin size={14} />
                            <span>{nb.pinned ? 'Открепить' : 'Закрепить'}</span>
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
                            <span>Настроить</span>
                          </button>
                          <button
                            type="button"
                            className="devx-nb-menu-item"
                            onClick={() => void duplicateNotebook(nb.id)}
                          >
                            <IconCopy size={14} />
                            <span>Дублировать</span>
                          </button>
                          <button
                            type="button"
                            className="devx-nb-menu-item danger"
                            onClick={() => void deleteNotebookById(nb.id)}
                          >
                            <IconTrash size={14} />
                            <span>Удалить</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  {(nb.goal || nb.description) && (
                    <div className="devx-project-card-desc">{nb.goal || nb.description}</div>
                  )}
                  <div className="devx-nb-card-stats">
                    <span>{nb.kind === 'ideas' ? 'Идеи' : 'Учёба'}</span>
                    <span>•</span>
                    <span>Ист.: {nb.sourceCount}</span>
                    <span>•</span>
                    <span>Карт.: {nb.cardCount}</span>
                    {lessons.length > 0 && (
                      <>
                        <span>•</span>
                        <span>Уроки: {doneLessons}/{lessons.length}</span>
                      </>
                    )}
                    {nb.dueCount > 0 && <span className="devx-nb-due-badge">Повтор: {nb.dueCount}</span>}
                  </div>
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
      </section>
    );
  }

  // ===========================================================================
  // WORKSPACE VIEW (1:1 Android Unified Notebook Page)
  // ===========================================================================
  const nb = activeData.notebook;
  const isStudy = nb.kind === 'study';
  const color = nb.look?.color || '#8b5cf6';
  const iconId = nb.look?.icon || (isStudy ? 'book' : 'bulb');
  const lessons = activeLessons;

  const maxWeekMin = Math.max(25, ...weekDays.map((d) => d.minutes));
  const totalMinutes = weekDays.reduce((s, d) => s + d.minutes, 0);
  const streak = calcStreak(nb.studyLog);
  const weakConcepts = activeConcepts.filter((c) => (c as any).mastery !== undefined && (c as any).mastery < 0.5);
  const lapsedCards = activeCards.filter((c) => (c.srs?.lapses ?? 0) > 0);

  const ringRadius = 28;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (studyPercent / 100) * ringCircumference;

  return (
    <section
      className="devx-nb-workspace"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        if (e.dataTransfer.files?.length) {
          e.preventDefault();
          void uploadSourceFiles(e.dataTransfer.files);
        }
      }}
    >
      <SettingsToast message={toast?.msg ?? null} kind={toast?.kind} onClear={() => setToast(null)} />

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

      {/* Top back bar */}
      <div className="devx-nb-topbar">
        <button
          type="button"
          className="devx-ghost-pill"
          onClick={() => {
            clearActiveNotebook();
          }}
        >
          <IconArrowLeft size={15} />
          <span>Все блокноты</span>
        </button>

        <div className="devx-nb-topbar-actions">
          <PillButton variant="primary" onClick={() => onStartNotebookChat(nb.id)}>
            <IconMessagePlus size={15} />
            <span>Чат с блокнотом</span>
          </PillButton>
        </div>
      </div>

      {/* Hero Card (1:1 Android tinted surface + overflow menu) */}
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
              <h1 className="devx-nb-hero-title">{nb.name}</h1>
              <span className="devx-nb-kind-badge" style={{ background: hexToTint(color, 0.18), color }}>
                {isStudy ? 'Учёба' : 'Идеи'}
              </span>
              {nb.pinned && <IconPin size={14} color={color} />}
              {nb.archived && <span className="devx-nb-kind-badge">Архив</span>}
            </div>
            {(nb.goal || nb.description) && (
              <p className="devx-nb-hero-sub">{nb.goal || nb.description}</p>
            )}
          </div>

          <div className="devx-nb-overflow-wrap" style={{ position: 'relative' }}>
            <button
              type="button"
              className="devx-round-action"
              onClick={() => setHeroMenuOpen((v) => !v)}
              title="Меню блокнота"
            >
              <IconDotsVertical size={18} />
            </button>
            {heroMenuOpen && (
              <div className="devx-nb-menu-popover">
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => void togglePinNotebook(nb.id, nb.pinned)}
                >
                  <IconPin size={14} />
                  <span>{nb.pinned ? 'Открепить' : 'Закрепить'}</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => {
                    setHeroMenuOpen(false);
                    onStartNotebookChat(nb.id);
                  }}
                >
                  <IconMessagePlus size={14} />
                  <span>Новый чат</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => {
                    setHeroMenuOpen(false);
                    setEditingNotebook(nb);
                    setModalOpen(true);
                  }}
                >
                  <IconEdit size={14} />
                  <span>Название и иконка</span>
                </button>
                <button type="button" className="devx-nb-menu-item" onClick={openStudySettings}>
                  <IconSettings size={14} />
                  <span>Настройки блокнота</span>
                </button>
                <div className="devx-nb-menu-sep" />
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => void handleExport(nb.id, 'md')}
                >
                  <IconFileExport size={14} />
                  <span>Экспорт .md</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => void handleExport(nb.id, 'devxbook')}
                >
                  <IconDownload size={14} />
                  <span>Экспорт .devxbook</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => {
                    setHeroMenuOpen(false);
                    importPkgInputRef.current?.click();
                  }}
                >
                  <IconFileImport size={14} />
                  <span>Импорт .devxbook</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => {
                    setHeroMenuOpen(false);
                    setImportCardsOpen(true);
                  }}
                >
                  <IconCards size={14} />
                  <span>Импорт карточек</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => void handleExport(nb.id, 'anki')}
                >
                  <IconFileExport size={14} />
                  <span>Экспорт Anki .txt</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => void handleExport(nb.id, 'csv')}
                >
                  <IconFileExport size={14} />
                  <span>Экспорт CSV .csv</span>
                </button>
                <div className="devx-nb-menu-sep" />
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => void toggleArchiveNotebook(nb.id, nb.archived)}
                >
                  <IconArchive size={14} />
                  <span>{nb.archived ? 'Из архива' : 'В архив'}</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => void duplicateNotebook(nb.id)}
                >
                  <IconCopy size={14} />
                  <span>Дублировать</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item danger"
                  onClick={() => void deleteNotebookById(nb.id)}
                >
                  <IconTrash size={14} />
                  <span>Удалить</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Stats Chips */}
        <div className="devx-nb-stats-chips">
          <span className="devx-nb-stat-chip">
            <IconBook size={13} />
            <span>Источники: {activeSources.length}</span>
          </span>
          <span className="devx-nb-stat-chip">
            <IconMessagePlus size={13} />
            <span>Чаты: {nbChats.length}</span>
          </span>
          <span className="devx-nb-stat-chip">
            <IconCards size={13} />
            <span>
              Карточки: {activeCards.length}
              {(activeData.dueCount ?? 0) > 0 ? ` (${activeData.dueCount} к повтору)` : ''}
            </span>
          </span>
          {lessons.length > 0 && (
            <span className="devx-nb-stat-chip">
              <IconListCheck size={13} />
              <span>Уроки: {doneLessonsCount}/{lessons.length}</span>
            </span>
          )}
        </div>

        {/* Action Pills Row */}
        <div className="devx-nb-action-pills">
          <PillButton variant="outline" onClick={() => setTab('sources')}>
            <IconPlus size={14} />
            <span>Источники</span>
          </PillButton>
          <PillButton
            variant="outline"
            onClick={() =>
              onStartNotebookChat(
                nb.id,
                `Найди в интернете актуальные и авторитетные источники по теме «${nb.name}»${nb.goal ? ` (цель: ${nb.goal})` : ''}. Предложи список URL с кратким описанием и сохрани лучшие в источники блокнота.`,
              )
            }
          >
            <IconWorldSearch size={14} />
            <span>Найти источники</span>
          </PillButton>
          <PillButton
            variant="outline"
            onClick={() =>
              onStartNotebookChat(
                nb.id,
                `Подготовь живой «Аудиообзор» (сценарий подкаста на двоих ведущих или развёрнутый устный разбор) по ключевым источникам и идеям блокнота «${nb.name}».`,
              )
            }
          >
            <IconMicrophone size={14} />
            <span>Аудиообзор</span>
          </PillButton>
        </div>
      </div>

      {/* Study Progress & Modes Card (shown for Study notebooks, 1:1 Android parity) */}
      {isStudy && (
        <div className="devx-nb-study-card">
          <div className="devx-nb-study-top">
            <div className="devx-nb-ring-wrap">
              <svg width="72" height="72" viewBox="0 0 72 72">
                <circle
                  cx="36"
                  cy="36"
                  r={ringRadius}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="6"
                />
                <circle
                  cx="36"
                  cy="36"
                  r={ringRadius}
                  fill="none"
                  stroke={color}
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  transform="rotate(-90 36 36)"
                />
              </svg>
              <span className="devx-nb-ring-val">{studyPercent}%</span>
            </div>

            <div className="devx-nb-study-summary">
              <div className="devx-nb-study-head-row">
                <span className="devx-nb-study-title">Прогресс обучения</span>
                <button
                  type="button"
                  className="devx-link-btn"
                  style={{ fontSize: 12 }}
                  onClick={() => {
                    setGoalDraft(nb.goal || '');
                    setGoalModalOpen(true);
                  }}
                >
                  <IconTarget size={13} />
                  <span>{nb.goal ? 'Изменить цель' : 'Задать цель'}</span>
                </button>
              </div>
              <div className="devx-nb-study-metrics">
                <span>
                  <IconFlame size={14} color="#f59e0b" /> Серия: <b>{streak} дн.</b>
                </span>
                <span>
                  За неделю: <b>{totalMinutes} мин</b>
                </span>
                {nb.deadline && (
                  <span>
                    <IconCalendar size={13} /> Дедлайн: <b>{nb.deadline}</b>
                  </span>
                )}
              </div>
            </div>

            {/* 7-day bar chart */}
            <div className="devx-nb-week-chart" title="Минуты за последние 7 дней">
              {weekDays.map((d) => {
                const h = Math.max(4, Math.round((d.minutes / maxWeekMin) * 40));
                return (
                  <div key={d.key} className="devx-nb-week-col" title={`${d.key}: ${d.minutes} мин`}>
                    <div
                      className="devx-nb-week-bar"
                      style={{
                        height: `${h}px`,
                        background: d.minutes > 0 ? color : 'rgba(255,255,255,0.1)',
                      }}
                    />
                    <span className="devx-nb-week-lbl">{d.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Pomodoro Focus Timer + Deadline */}
          <div className="devx-nb-pomodoro-row">
            <div className="devx-nb-pomo-left">
              <span className="devx-nb-pomo-clock">{formatClock(pomoLeftSec)}</span>
              <div className="devx-nb-pomo-presets">
                {([15, 25, 45] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`devx-chip-toggle ${pomoMinutes === m ? 'active' : ''}`}
                    onClick={() => selectPomodoroDuration(m)}
                  >
                    {m}м
                  </button>
                ))}
              </div>
              <PillButton
                variant={pomoRunning ? 'outline' : 'primary'}
                onClick={() => setPomoRunning((v) => !v)}
              >
                {pomoRunning ? <IconPlayerPause size={14} /> : <IconPlayerPlay size={14} />}
                <span>{pomoRunning ? 'Пауза' : 'Фокус'}</span>
              </PillButton>
              <button
                type="button"
                className="devx-icon-btn"
                title="Зафиксировать и сбросить"
                onClick={() => void logPomodoroNow()}
              >
                <IconPlayerStop size={15} />
              </button>
            </div>

            <label className="devx-nb-deadline-label">
              <IconCalendar size={14} />
              <span>Дедлайн:</span>
              <input
                type="date"
                className="devx-nb-date-input"
                value={nb.deadline || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  if (client && activeNotebookId) {
                    void client
                      .call('notebook.update', { notebookId: activeNotebookId, deadline: val })
                      .then(() => reloadNotebook(activeNotebookId));
                  }
                }}
              />
            </label>
          </div>

          {/* Study Modes Grid */}
          <div className="devx-nb-study-modes">
            <button
              type="button"
              className="devx-nb-mode-btn"
              onClick={() =>
                onStartNotebookChat(
                  nb.id,
                  'Определи мой следующий логический урок по текущему прогрессу и источникам, объясни тему понятно и дай небольшое практическое задание.',
                )
              }
            >
              <IconPlayerPlay size={15} color={color} />
              <span>Следующий урок</span>
            </button>
            <button
              type="button"
              className="devx-nb-mode-btn"
              onClick={() =>
                onStartNotebookChat(
                  nb.id,
                  'Проведи интерактивный квиз из 5 вопросов по источникам этого блокнота: задавай по одному вопросу, жди мой ответ и разбирай его.',
                )
              }
            >
              <IconBolt size={15} color={color} />
              <span>Квиз</span>
            </button>
            <button
              type="button"
              className="devx-nb-mode-btn"
              onClick={() =>
                onStartNotebookChat(
                  nb.id,
                  'Запусти режим экзамена: задай серию строгих вопросов без подсказок, затем оцени ответы, выстави балл и запиши допущенные ошибки.',
                )
              }
            >
              <IconClipboardList size={15} color={color} />
              <span>Экзамен</span>
            </button>
            <button
              type="button"
              className="devx-nb-mode-btn"
              onClick={() =>
                onStartNotebookChat(
                  nb.id,
                  'Режим Фейнмана: попроси меня объяснить ключевую тему простыми словами, а затем найди пробелы и неточности в моём объяснении.',
                )
              }
            >
              <IconBulb size={15} color={color} />
              <span>Фейнман</span>
            </button>
            <button
              type="button"
              className="devx-nb-mode-btn"
              onClick={() =>
                onStartNotebookChat(
                  nb.id,
                  'Вызови study_today и составь мой оптимальный план повторения и изучения на сегодня: просроченные карточки, незавершённые уроки и слабые понятия.',
                )
              }
            >
              <IconCalendar size={15} color={color} />
              <span>На сегодня</span>
            </button>
            <button
              type="button"
              className="devx-nb-mode-btn"
              onClick={() =>
                onStartNotebookChat(
                  nb.id,
                  'Проанализируй мои слабые места по карточкам, карте понятий и ошибкам экзамена, и проведи прицельную тренировку.',
                )
              }
            >
              <IconTarget size={15} color={color} />
              <span>Слабые места</span>
            </button>
            <button
              type="button"
              className="devx-nb-mode-btn"
              onClick={() =>
                onStartNotebookChat(
                  nb.id,
                  `Составь краткий план-напоминание до дедлайна${nb.deadline ? ` (${nb.deadline})` : ''}: что повторять каждый день и как распределить нагрузку.`,
                )
              }
            >
              <IconListCheck size={15} color={color} />
              <span>План / напоминание</span>
            </button>
          </div>

          {/* Expandable Lessons Checklist */}
          <div className="devx-nb-lessons-box">
            <button
              type="button"
              className="devx-nb-lessons-toggle"
              onClick={() => setLessonsExpanded((v) => !v)}
            >
              <span>
                План уроков ({doneLessonsCount}/{lessons.length})
              </span>
              {lessonsExpanded ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
            </button>

            {lessonsExpanded && (
              <div className="devx-nb-lessons-body">
                {lessons.length === 0 ? (
                  <div className="devx-projects-empty" style={{ padding: 12 }}>
                    Уроков пока нет. Добавьте темы ниже или попросите ИИ составить учебный план через чат.
                  </div>
                ) : (
                  <div className="devx-nb-lessons-list">
                    {lessons.map((l) => {
                      const isDone = l.status === 'done';
                      return (
                      <div key={l.id} className={`devx-nb-lesson-row ${isDone ? 'done' : ''}`}>
                        <button
                          type="button"
                          className={`devx-nb-lesson-check ${isDone ? 'checked' : ''}`}
                          onClick={() => void toggleLessonDone(l.id)}
                          style={isDone ? { background: color, borderColor: color } : undefined}
                        >
                          {isDone && <IconCheck size={12} color="#fff" stroke={3} />}
                        </button>
                        <div className="devx-nb-lesson-text">
                          <div className="devx-nb-lesson-title">{l.title}</div>
                          {l.note && <div className="devx-nb-lesson-notes">{l.note}</div>}
                        </div>
                        <button
                          type="button"
                          className="devx-icon-btn"
                          title="Изучить с ИИ"
                          onClick={() =>
                            onStartNotebookChat(nb.id, `Разбери подробно урок «${l.title}» по источникам блокнота.`)
                          }
                        >
                          <IconMessagePlus size={14} />
                        </button>
                        <button
                          type="button"
                          className="devx-icon-btn danger"
                          title="Удалить урок"
                          onClick={() => void deleteLesson(l.id)}
                        >
                          <IconTrash size={14} />
                        </button>
                      </div>
                      );
                    })}
                  </div>
                )}

                <form className="devx-nb-lesson-add" onSubmit={(e) => void addLesson(e)}>
                  <input
                    type="text"
                    className="devx-input"
                    placeholder="Название урока или темы…"
                    value={newLessonTitle}
                    onChange={(e) => setNewLessonTitle(e.target.value)}
                  />
                  <input
                    type="text"
                    className="devx-input"
                    placeholder="Заметка (опц.)"
                    value={newLessonNotes}
                    onChange={(e) => setNewLessonNotes(e.target.value)}
                  />
                  <PillButton type="submit" variant="outline" disabled={!newLessonTitle.trim()}>
                    <IconPlus size={14} />
                    <span>Добавить</span>
                  </PillButton>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tools Row: Cheatsheet & Mistakes Journal */}
      <div className="devx-nb-tools-row">
        <button type="button" className="devx-nb-tool-tile" onClick={() => setCheatsheetOpen(true)}>
          <span className="devx-nb-tool-icon" style={{ background: hexToTint(color, 0.16), color }}>
            <IconNote size={18} />
          </span>
          <div className="devx-nb-tool-text">
            <div className="devx-nb-tool-title">Шпаргалка</div>
            <div className="devx-nb-tool-sub">
              {nb.cheatsheet?.trim()
                ? `${nb.cheatsheet.trim().split('\n').length} строк`
                : 'Пусто — добавьте формулы и тезисы'}
            </div>
          </div>
        </button>

        <button type="button" className="devx-nb-tool-tile" onClick={() => setMistakesOpen(true)}>
          <span className="devx-nb-tool-icon" style={{ background: 'rgba(239,68,68,0.14)', color: '#ef4444' }}>
            <IconClipboardList size={18} />
          </span>
          <div className="devx-nb-tool-text">
            <div className="devx-nb-tool-title">Журнал ошибок</div>
            <div className="devx-nb-tool-sub">
              {lapsedCards.length + weakConcepts.length > 0
                ? `${lapsedCards.length} сложных карт • ${weakConcepts.length} слабых понятий`
                : 'Пока без зафиксированных ошибок'}
            </div>
          </div>
        </button>
      </div>

      {/* Main Content Tabs */}
      <div className="devx-nb-tabs">
        <button
          type="button"
          className={`devx-nb-tab ${tab === 'sources' ? 'active' : ''}`}
          onClick={() => setTab('sources')}
        >
          <IconBook size={15} />
          <span>Источники ({activeSources.length})</span>
        </button>
        <button
          type="button"
          className={`devx-nb-tab ${tab === 'cards' ? 'active' : ''}`}
          onClick={() => setTab('cards')}
        >
          <IconCards size={15} />
          <span>Карточки ({activeCards.length})</span>
          {(activeData.dueCount ?? 0) > 0 && <span className="devx-nb-tab-pill">{activeData.dueCount}</span>}
        </button>
        <button
          type="button"
          className={`devx-nb-tab ${tab === 'map' ? 'active' : ''}`}
          onClick={() => setTab('map')}
        >
          <IconNetwork size={15} />
          <span>Карта понятий ({activeConcepts.length})</span>
        </button>
        <button
          type="button"
          className={`devx-nb-tab ${tab === 'chats' ? 'active' : ''}`}
          onClick={() => setTab('chats')}
        >
          <IconMessagePlus size={15} />
          <span>Чаты ({nbChats.length})</span>
        </button>
      </div>

      {error && <div className="devx-error-banner">{error}</div>}

      {/* Tab Body */}
      <div className="devx-nb-body">
        {tab === 'sources' && (
          <div className="devx-nb-section">
            <div className="devx-nb-actions-row">
              <PillButton
                variant="outline"
                disabled={srcBusy}
                onClick={() => fileInputRef.current?.click()}
              >
                <IconUpload size={14} />
                <span>Загрузить файл / фото</span>
              </PillButton>
              <PillButton
                variant={sourceMode === 'text' ? 'primary' : 'outline'}
                onClick={() => setSourceMode(sourceMode === 'text' ? 'none' : 'text')}
              >
                <IconPlus size={14} />
                <span>Текстовая заметка</span>
              </PillButton>
              <PillButton
                variant={sourceMode === 'web' ? 'primary' : 'outline'}
                onClick={() => setSourceMode(sourceMode === 'web' ? 'none' : 'web')}
              >
                <IconLink size={14} />
                <span>Веб-страница</span>
              </PillButton>
            </div>

            {sourceMode === 'text' && (
              <form className="devx-nb-box-form" onSubmit={(e) => void addTextSource(e)}>
                <DevxField label="Заголовок заметки" value={srcTitle} onChange={setSrcTitle} placeholder="Название темы…" />
                <DevxField
                  label="Текст"
                  value={srcText}
                  onChange={setSrcText}
                  multiline
                  rows={5}
                  placeholder="Вставьте конспект, выдержку или заметки…"
                />
                <div className="devx-nb-form-foot">
                  <PillButton variant="ghost" onClick={() => setSourceMode('none')}>
                    Отмена
                  </PillButton>
                  <PillButton type="submit" variant="primary" disabled={srcBusy}>
                    <span>{srcBusy ? 'Сохранение…' : 'Добавить заметку'}</span>
                  </PillButton>
                </div>
              </form>
            )}

            {sourceMode === 'web' && (
              <form className="devx-nb-box-form" onSubmit={(e) => void addWebSource(e)}>
                <DevxField label="URL" value={srcUrl} onChange={setSrcUrl} placeholder="https://…" type="text" />
                <DevxField label="Название (опц.)" value={srcTitle} onChange={setSrcTitle} placeholder="Необязательно" />
                <div className="devx-nb-form-foot">
                  <PillButton variant="ghost" onClick={() => setSourceMode('none')}>
                    Отмена
                  </PillButton>
                  <PillButton type="submit" variant="primary" disabled={srcBusy}>
                    <span>{srcBusy ? 'Загрузка…' : 'Сохранить ссылку'}</span>
                  </PillButton>
                </div>
              </form>
            )}

            {activeSources.length === 0 ? (
              <div className="devx-projects-empty">
                Источников пока нет. Перетащите файлы сюда или добавьте заметку / URL — они будут использоваться в ответах ИИ, карточках и карте понятий.
              </div>
            ) : (
              <div className="devx-nb-sources-list">
                {activeSources.map((src) => (
                  <div key={src.id} className={`devx-nb-source-row ${src.enabled ? '' : 'disabled'}`}>
                    <button
                      type="button"
                      className="devx-nb-source-info"
                      onClick={() => void openSourcePreview(src.id)}
                    >
                      <span className="devx-nb-source-title">
                        {src.kind === 'web' ? <IconLink size={14} /> : <IconFile size={14} />}
                        <span>{src.title}</span>
                      </span>
                      <span className="devx-nb-source-meta">
                        {src.kind} • {Math.max(1, Math.round((src.size || 0) / 1024))} KB
                        {src.summary ? ` • ${src.summary.slice(0, 110)}` : ''}
                      </span>
                    </button>
                    <div className="devx-nb-source-actions">
                      <AndroidSwitch
                        checked={src.enabled}
                        onChange={() => void toggleSource(src.id, src.enabled)}
                        label={src.enabled ? 'Включён' : 'Выключен'}
                      />
                      <button
                        type="button"
                        className="devx-icon-btn danger"
                        onClick={() => void deleteSource(src.id)}
                        title="Удалить источник"
                      >
                        <IconTrash size={14} />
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
              <PillButton
                variant={reviewMode ? 'primary' : 'outline'}
                disabled={dueCards.length === 0}
                onClick={() => {
                  setReviewMode((v) => !v);
                  setReviewFlipped(false);
                }}
              >
                <IconRefresh size={14} />
                <span>{reviewMode ? 'Закрыть повторение' : `Учить сейчас (${dueCards.length})`}</span>
              </PillButton>
              <PillButton variant="outline" disabled={cardsGenerating} onClick={() => void generateCards()}>
                <IconSparkles size={14} />
                <span>{cardsGenerating ? 'Генерация…' : 'Сгенерировать ИИ'}</span>
              </PillButton>
              <PillButton variant="outline" onClick={() => setImportCardsOpen(true)}>
                <IconFileImport size={14} />
                <span>Импорт</span>
              </PillButton>
            </div>

            {reviewMode && currentReviewCard ? (
              <div className="devx-srs-stage">
                <div className="devx-srs-meta">
                  <span>Осталось: {dueCards.length}</span>
                  {currentReviewCard.topic && <span className="devx-srs-topic">{currentReviewCard.topic}</span>}
                </div>
                <button
                  type="button"
                  className={`devx-srs-card ${reviewFlipped ? 'flipped' : ''}`}
                  onClick={() => setReviewFlipped((v) => !v)}
                >
                  <div className="devx-srs-side-label">{reviewFlipped ? 'Ответ' : 'Вопрос'}</div>
                  <div className="devx-srs-side-body">
                    {reviewFlipped ? currentReviewCard.back : currentReviewCard.front}
                  </div>
                  {!reviewFlipped && (
                    <div className="devx-srs-hint">Нажмите карточку или Space, чтобы показать ответ</div>
                  )}
                </button>
                {reviewFlipped && (
                  <div className="devx-srs-ratings">
                    <button
                      type="button"
                      className="devx-srs-btn again"
                      onClick={() => void reviewCurrentCard(currentReviewCard.id, 'again')}
                    >
                      1 • Снова
                    </button>
                    <button
                      type="button"
                      className="devx-srs-btn hard"
                      onClick={() => void reviewCurrentCard(currentReviewCard.id, 'hard')}
                    >
                      2 • Трудно
                    </button>
                    <button
                      type="button"
                      className="devx-srs-btn good"
                      onClick={() => void reviewCurrentCard(currentReviewCard.id, 'good')}
                    >
                      3 • Хорошо
                    </button>
                    <button
                      type="button"
                      className="devx-srs-btn easy"
                      onClick={() => void reviewCurrentCard(currentReviewCard.id, 'easy')}
                    >
                      4 • Легко
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <form className="devx-nb-box-form" onSubmit={(e) => void submitCardForm(e)}>
                  <div className="devx-nb-card-inputs">
                    <input
                      type="text"
                      className="devx-input"
                      placeholder="Вопрос (лицевая сторона)"
                      value={cardFront}
                      onChange={(e) => setCardFront(e.target.value)}
                    />
                    <input
                      type="text"
                      className="devx-input"
                      placeholder="Ответ (обратная сторона)"
                      value={cardBack}
                      onChange={(e) => setCardBack(e.target.value)}
                    />
                    <input
                      type="text"
                      className="devx-input"
                      placeholder="Тема (опц.)"
                      value={cardTopic}
                      onChange={(e) => setCardTopic(e.target.value)}
                    />
                    <PillButton type="submit" variant="primary" disabled={!cardFront.trim() || !cardBack.trim()}>
                      <IconPlus size={14} />
                      <span>{editingCard ? 'Сохранить' : 'Добавить'}</span>
                    </PillButton>
                    {editingCard && (
                      <PillButton
                        variant="ghost"
                        onClick={() => {
                          setEditingCard(null);
                          setCardFront('');
                          setCardBack('');
                          setCardTopic('');
                        }}
                      >
                        Отмена
                      </PillButton>
                    )}
                  </div>
                </form>

                {activeCards.length === 0 ? (
                  <div className="devx-projects-empty">
                    Карточек пока нет. Создайте вручную, импортируйте из TSV/CSV или нажмите «Сгенерировать ИИ».
                  </div>
                ) : (
                  <div className="devx-nb-cards-list">
                    {activeCards.map((card) => (
                      <div key={card.id} className="devx-nb-card-row">
                        <div className="devx-nb-card-row-body">
                          <div className="devx-nb-card-row-front">{card.front}</div>
                          <div className="devx-nb-card-row-back">{card.back}</div>
                          <div className="devx-nb-card-row-meta">
                            {card.topic && <span>{card.topic} • </span>}
                            <span>Интервал: {card.srs?.intervalDays ?? 0} дн.</span>
                            {(card.srs?.dueAt ?? 0) <= Date.now() && (
                              <span className="devx-nb-due-badge">пора повторить</span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="devx-icon-btn"
                          title="Редактировать"
                          onClick={() => {
                            setEditingCard(card);
                            setCardFront(card.front);
                            setCardBack(card.back);
                            setCardTopic(card.topic || '');
                          }}
                        >
                          <IconEdit size={14} />
                        </button>
                        <button
                          type="button"
                          className="devx-icon-btn danger"
                          title="Удалить карточку"
                          onClick={() => void deleteCard(card.id)}
                        >
                          <IconTrash size={14} />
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
            concepts={activeConcepts}
            links={activeLinks}
            cards={activeCards}
            isStudy={isStudy}
            generating={mapGenerating}
            onGenerate={() => void generateMap()}
            onAskAi={(prompt) => onStartNotebookChat(nb.id, prompt)}
            onSave={saveMap}
          />
        )}

        {tab === 'chats' && (
          <div className="devx-nb-section">
            <div className="devx-nb-actions-row">
              <PillButton variant="primary" onClick={() => onStartNotebookChat(nb.id)}>
                <IconMessagePlus size={14} />
                <span>Новый чат в этом блокноте</span>
              </PillButton>
            </div>
            {nbChats.length === 0 ? (
              <div className="devx-projects-empty">
                В этом блокноте пока нет чатов. Нажмите «Новый чат», чтобы обсудить источники с ИИ.
              </div>
            ) : (
              <div className="devx-nb-sources-list">
                {nbChats.map((c) => (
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
        )}
      </div>

      {/* Modals */}
      {modalOpen && client && (
        <NotebookModal
          client={client}
          notebook={editingNotebook}
          onClose={() => setModalOpen(false)}
          onSaved={async () => {
            onRefreshList();
            if (activeNotebookId) await reloadNotebook(activeNotebookId);
          }}
          onDeleted={() => {
            clearActiveNotebook();
            onRefreshList();
          }}
        />
      )}

      <AndroidModal
        open={Boolean(viewingSource)}
        title={viewingSource?.title || 'Источник'}
        onClose={() => setViewingSource(null)}
        width={680}
      >
        <div className="devx-source-viewer">
          <pre>{viewingSource?.text || '(Пусто)'}</pre>
        </div>
      </AndroidModal>

      <AndroidModal
        open={studySettingsOpen}
        title="Настройки блокнота"
        onClose={() => setStudySettingsOpen(false)}
        width={520}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <DevxField label="Цель обучения" value={settingsGoal} onChange={setSettingsGoal} placeholder="Например: Сдать экзамен в июне" />
          <DevxField
            label="Системные инструкции ИИ"
            value={settingsInstructions}
            onChange={setSettingsInstructions}
            multiline
            rows={4}
            placeholder="Правила и стиль работы ИИ по этому блокноту…"
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 0' }}>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 500 }}>Использовать заметки и память</div>
              <div style={{ fontSize: 12, color: 'var(--devx-muted)' }}>Подмешивать источники и шпаргалку в чаты блокнота</div>
            </div>
            <AndroidSwitch checked={settingsUseNotes} onChange={setSettingsUseNotes} />
          </div>
          <DevxField label="Дедлайн (YYYY-MM-DD)" value={settingsDeadline} onChange={setSettingsDeadline} placeholder="2026-06-20" />
          <div className="devx-field-label">
            <span>Уровень рассуждений</span>
            <div className="devx-nb-kind-row">
              {[
                { id: '', label: 'Авто' },
                { id: 'low', label: 'Быстро' },
                { id: 'medium', label: 'Баланс' },
                { id: 'high', label: 'Глубоко' },
              ].map((opt) => (
                <button
                  key={opt.id || 'auto'}
                  type="button"
                  className={`devx-chip-toggle ${settingsReasoning === opt.id ? 'active' : ''}`}
                  onClick={() => setSettingsReasoning(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PillButton variant="ghost" onClick={() => setStudySettingsOpen(false)}>
              Отмена
            </PillButton>
            <PillButton variant="primary" onClick={() => void saveStudySettings()}>
              Сохранить
            </PillButton>
          </div>
        </div>
      </AndroidModal>

      <AndroidModal open={goalModalOpen} title="Цель обучения" onClose={() => setGoalModalOpen(false)} width={440}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <DevxField label="Цель" value={goalDraft} onChange={setGoalDraft} placeholder="Например: Разобрать 12 тем за 2 недели" autoFocus />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PillButton variant="ghost" onClick={() => setGoalModalOpen(false)}>
              Отмена
            </PillButton>
            <PillButton
              variant="primary"
              onClick={async () => {
                if (!client || !activeNotebookId) return;
                await client.call('notebook.update', { notebookId: activeNotebookId, goal: goalDraft.trim() });
                setGoalModalOpen(false);
                await reloadNotebook(activeNotebookId);
                onRefreshList();
                showToast('Цель обновлена');
              }}
            >
              Сохранить
            </PillButton>
          </div>
        </div>
      </AndroidModal>

      <AndroidModal
        open={cheatsheetOpen}
        title="Шпаргалка блокнота"
        onClose={() => setCheatsheetOpen(false)}
        width={680}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 6 }}>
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
            <div style={{ display: 'flex', gap: 8 }}>
              <PillButton
                variant="outline"
                onClick={() => {
                  setCheatsheetOpen(false);
                  onStartNotebookChat(
                    nb.id,
                    'Собери или обнови шпаргалку блокнота по ключевым источникам и сохрани её с помощью cheatsheet_update.',
                  );
                }}
              >
                <IconSparkles size={14} />
                <span>Обновить через ИИ</span>
              </PillButton>
              <PillButton variant="primary" onClick={() => void saveCheatsheet()}>
                <IconCheck size={14} />
                <span>Сохранить</span>
              </PillButton>
            </div>
          </div>

          {cheatsheetPreview ? (
            <div className="devx-cheatsheet-preview">
              <MarkdownView text={cheatsheetDraft || '*Шпаргалка пока пуста. Переключитесь в Редактор или нажмите «Обновить через ИИ».*'} />
            </div>
          ) : (
            <textarea
              className="devx-input devx-cheatsheet-area"
              rows={14}
              placeholder="Ключевые формулы, определения, команды и правила в Markdown…"
              value={cheatsheetDraft}
              onChange={(e) => setCheatsheetDraft(e.target.value)}
            />
          )}
        </div>
      </AndroidModal>

      <AndroidModal
        open={mistakesOpen}
        title="Журнал ошибок и слабые места"
        onClose={() => setMistakesOpen(false)}
        width={560}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {nb.lastExam && (
            <div className="devx-nb-exam-summary">
              Последний экзамен ({nb.lastExam.title || 'Проверка'}):{' '}
              <b>{Math.round((nb.lastExam.correct / Math.max(1, nb.lastExam.total)) * 100)}%</b> ({nb.lastExam.correct}/{nb.lastExam.total})
            </div>
          )}
          {lapsedCards.length === 0 && weakConcepts.length === 0 ? (
            <div className="devx-projects-empty">
              Ошибок и слабых понятий пока не зафиксировано. Пройдите квиз, экзамен или отметьте сложные понятия на карте.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflow: 'auto' }}>
              {lapsedCards.map((c) => (
                <div key={c.id} className="devx-nb-mistake-row">
                  <div className="devx-nb-mistake-q">{c.front}</div>
                  <div className="devx-nb-mistake-a">Повторов: {c.srs?.reps ?? 0} • Ошибок: {c.srs?.lapses ?? 0}</div>
                  <div className="devx-nb-mistake-ok">Ответ: {c.back}</div>
                </div>
              ))}
              {weakConcepts.map((c) => (
                <div key={c.id} className="devx-nb-mistake-row">
                  <div className="devx-nb-mistake-q">Слабое понятие: {c.name}</div>
                  {c.note && <div className="devx-nb-mistake-a">{c.note}</div>}
                </div>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PillButton
              variant="primary"
              onClick={() => {
                setMistakesOpen(false);
                onStartNotebookChat(
                  nb.id,
                  'Разбери подробно мои допущенные ошибки и слабые понятия из журнала, объясни почему так, и задай 3 контрольных вопроса.',
                );
              }}
            >
              <IconSparkles size={14} />
              <span>Разобрать ошибки с ИИ</span>
            </PillButton>
          </div>
        </div>
      </AndroidModal>

      <AndroidModal
        open={importCardsOpen}
        title="Импорт флеш-карточек"
        onClose={() => setImportCardsOpen(false)}
        width={520}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <DevxField
            label="Вставьте строки формата «Вопрос [TAB или ; или |] Ответ»"
            value={importCardsText}
            onChange={setImportCardsText}
            multiline
            rows={8}
            placeholder={'Термин 1\tОпределение 1\nВопрос 2; Ответ 2'}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PillButton variant="ghost" onClick={() => setImportCardsOpen(false)}>
              Отмена
            </PillButton>
            <PillButton variant="primary" disabled={!importCardsText.trim()} onClick={() => void importCardsBulk()}>
              Импортировать
            </PillButton>
          </div>
        </div>
      </AndroidModal>
    </section>
  );
}
