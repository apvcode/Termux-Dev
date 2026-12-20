import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  IconArchive,
  IconArrowLeft,
  IconArrowUp,
  IconBook,
  IconCalendar,
  IconCards,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconChevronUp,
  IconClipboardList,
  IconCopy,
  IconDotsVertical,
  IconDownload,
  IconEdit,
  IconExclamationCircle,
  IconFileExport,
  IconFileImport,
  IconLink,
  IconMessageDots,
  IconMessageOff,
  IconMessagePlus,
  IconNetwork,
  IconPaperclip,
  IconPin,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerStop,
  IconPlus,
  IconQuestionMark,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSparkles,
  IconTarget,
  IconTrash,
  IconUpload,
  IconVolume,
  IconWorldSearch,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { hexToTint, SpaceGlyph } from '../../components/SpaceLook';
import { tr, useAppLang } from '../../i18n';
import type { ChatListItem } from '../../stores/chatStore';
import type {
  ConceptLink,
  ConceptNode,
  SourceRecord,
  StudyLesson,
} from '../../stores/notebookStore';
import { AndroidModal, DevxField, PillButton, SettingsToast } from '../settings/SettingsPrimitives';
import {
  calcHeatmap28,
  calcPace,
  calcStreak,
  dayShortLabel,
  filterAndSortSpaceChats,
  formatClock,
  formatRelativeAge,
  resolveTintColor,
  todayKey,
  UnifiedSpace,
  uploadFilesToSpaceSources,
} from './spaceHelpers';
import {
  CheatsheetModal,
  ConceptMapModal,
  FlashcardsModal,
  MistakesModal,
  SourcesManagerModal,
  SourceViewerModal,
  SpaceKnowledgeModal,
  SpaceSettingsModal,
  SpaceSourceThumb,
  SpaceSummaryModal,
} from './SpaceModals';

interface UnifiedSpacePageProps {
  client: DesktopCoreClient;
  space: UnifiedSpace;
  chats: ChatListItem[];
  onBack: () => void;
  onRefreshSpace: () => Promise<void>;
  onRefreshLists: () => void;
  onEditLook: () => void;
  onStartChat: (initialPrompt?: string) => void;
  onOpenChat: (chatId: string) => void;
  onDeleted: () => void;
}

/* Smooth count-up hook matching Android StatChip animateIntAsState */
function useCountUp(target: number, durationMs = 620): number {
  const [val, setVal] = useState(0);
  const prevRef = useRef(0);

  useEffect(() => {
    const startVal = prevRef.current;
    if (startVal === target) {
      setVal(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      const cur = Math.round(startVal + (target - startVal) * eased);
      setVal(cur);
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        prevRef.current = target;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);

  return val;
}

function CountUpNumber({ value }: { value: number }) {
  const shown = useCountUp(value);
  return <>{shown}</>;
}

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

export function UnifiedSpacePage({
  client,
  space,
  chats,
  onBack,
  onRefreshSpace,
  onRefreshLists,
  onEditLook,
  onStartChat,
  onOpenChat,
  onDeleted,
}: UnifiedSpacePageProps) {
  const lang = useAppLang();
  const tint = useMemo(
    () => resolveTintColor(space.look?.color, space.isNotebook ? '#6c9be8' : '#3b82f6'),
    [space.isNotebook, space.look?.color],
  );
  const isStudy = space.isNotebook && space.kind === 'study';

  const [toast, setToast] = useState<{ msg: string; kind?: 'info' | 'error' } | null>(null);
  const showToast = useCallback((msg: string, kind: 'info' | 'error' = 'info') => {
    setToast({ msg, kind });
  }, []);

  // Menus & popups
  const [heroMenuOpen, setHeroMenuOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [chatMenu, setChatMenu] = useState<{ chat: ChatListItem; x: number; y: number } | null>(null);
  const [chatToDelete, setChatToDelete] = useState<ChatListItem | null>(null);
  const [chatToRename, setChatToRename] = useState<{ chat: ChatListItem; draft: string } | null>(null);

  useEffect(() => {
    if (!chatMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest('.devx-chat-menu-popup')) {
        setChatMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChatMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [chatMenu]);

  // Modals
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [viewingSource, setViewingSource] = useState<SourceRecord | null>(null);
  const [cardsOpen, setCardsOpen] = useState(false);
  const [importCardsOpen, setImportCardsOpen] = useState(false);
  const [importCardsText, setImportCardsText] = useState('');
  const [mapOpen, setMapOpen] = useState(false);
  const [mapGenerating, setMapGenerating] = useState(false);
  const [cheatsheetOpen, setCheatsheetOpen] = useState(false);
  const [mistakesOpen, setMistakesOpen] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [goalDraft, setGoalDraft] = useState(space.goal);
  const [deadlineOpen, setDeadlineOpen] = useState(false);
  const [deadlineDraft, setDeadlineDraft] = useState(space.deadline);

  // Lessons
  const [lessonsExpanded, setLessonsExpanded] = useState(false);
  const [addingLesson, setAddingLesson] = useState(false);
  const [newLessonTitle, setNewLessonTitle] = useState('');
  const [newLessonNote, setNewLessonNote] = useState('');

  // Chat search & Bottom Composer
  const [chatSearch, setChatSearch] = useState('');
  const [askText, setAskText] = useState('');

  // Pomodoro timer
  const [pomoMinutes, setPomoMinutes] = useState<15 | 25 | 45>(25);
  const [pomoLeftSec, setPomoLeftSec] = useState(25 * 60);
  const [pomoRunning, setPomoRunning] = useState(false);

  // Thumbnails cache for source cards
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  // File pickers
  const quickFileInputRef = useRef<HTMLInputElement>(null);
  const importPkgInputRef = useRef<HTMLInputElement>(null);
  const chatsSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setGoalDraft(space.goal);
    setDeadlineDraft(space.deadline);
  }, [space.deadline, space.goal, space.id]);

  // Close menus on outside click
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el?.closest('.devx-sp-menu-anchor')) {
        setHeroMenuOpen(false);
        setAttachMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  // Fetch source thumbnails (PDF page-1 cover / image / video frame)
  useEffect(() => {
    let cancelled = false;
    const candidates = space.sources.filter(
      (s) =>
        s.blobHash &&
        !thumbs[s.id] &&
        (s.kind === 'image' ||
          s.kind === 'pdf' ||
          s.kind === 'video' ||
          s.mime?.startsWith('image/') ||
          s.mime?.startsWith('video/') ||
          s.mime === 'application/pdf' ||
          s.title.toLowerCase().endsWith('.pdf')),
    );
    if (candidates.length === 0) return;

    const queue = [...candidates];
    const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
      while (!cancelled && queue.length > 0) {
        const src = queue.shift();
        if (!src || !src.blobHash) break;
        try {
          const res = await client.call<{ dataUrl: string | null }>('library.thumb', {
            blobHash: src.blobHash,
            mime: src.mime,
            kind: src.kind,
            name: src.title,
          });
          if (!cancelled && res.dataUrl) {
            setThumbs((cur) => ({ ...cur, [src.id]: res.dataUrl! }));
          }
        } catch {}
      }
    });
    void Promise.all(workers);
    return () => {
      cancelled = true;
    };
  }, [client, space.sources, thumbs]);

  // Pomodoro tick
  useEffect(() => {
    if (!pomoRunning) return;
    const id = window.setInterval(() => {
      setPomoLeftSec((prev) => {
        if (prev <= 1) {
          setPomoRunning(false);
          if (space.isNotebook) {
            void client
              .call('notebook.studyLog.add', { notebookId: space.id, minutes: pomoMinutes })
              .then(() => onRefreshSpace())
              .catch(() => {});
          }
          showToast(tr(lang, '+{0} мин записано', pomoMinutes));
          return pomoMinutes * 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [client, lang, onRefreshSpace, pomoMinutes, pomoRunning, showToast, space.id, space.isNotebook]);

  const stopAndLogPomodoro = async () => {
    const elapsedMin = Math.floor((pomoMinutes * 60 - pomoLeftSec) / 60);
    setPomoRunning(false);
    setPomoLeftSec(pomoMinutes * 60);
    if (elapsedMin >= 1 && space.isNotebook) {
      try {
        await client.call('notebook.studyLog.add', { notebookId: space.id, minutes: elapsedMin });
        await onRefreshSpace();
        showToast(tr(lang, '+{0} мин записано', elapsedMin));
      } catch {}
    }
  };

  // Computed metrics
  const allSpaceChats = useMemo(
    () => filterAndSortSpaceChats(chats, space.id, ''),
    [chats, space.id],
  );
  const filteredChats = useMemo(
    () => filterAndSortSpaceChats(chats, space.id, chatSearch),
    [chats, chatSearch, space.id],
  );

  const activeSources = useMemo(() => space.sources.filter((s) => s.enabled), [space.sources]);
  const disabledSourcesCount = space.sources.length - activeSources.length;

  const doneLessons = useMemo(
    () => space.lessons.filter((l) => l.status === 'done').length,
    [space.lessons],
  );
  const nextLesson = useMemo(
    () => space.lessons.find((l) => l.status === 'doing') ?? space.lessons.find((l) => l.status !== 'done') ?? null,
    [space.lessons],
  );

  const lessonsFraction = useMemo(() => {
    if (space.lessons.length > 0) return doneLessons / space.lessons.length;
    const mastered = space.cards.filter((c) => (c.srs?.reps ?? 0) >= 2 && (c.srs?.intervalDays ?? 0) >= 6).length;
    if (space.cards.length > 0) return mastered / space.cards.length;
    return 0;
  }, [doneLessons, space.cards, space.lessons.length]);

  const progressPct = Math.round(lessonsFraction * 100);
  const ringRadius = 35;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - lessonsFraction);

  const streak = useMemo(() => calcStreak(space.studyLog), [space.studyLog]);
  const weekDays = useMemo(() => {
    const out: Array<{ key: string; label: string; minutes: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const k = todayKey(i);
      out.push({ key: k, label: dayShortLabel(k), minutes: Number(space.studyLog?.[k] || 0) });
    }
    return out;
  }, [space.studyLog]);
  const heatmap28 = useMemo(() => calcHeatmap28(space.studyLog), [space.studyLog]);
  const maxWeekMin = useMemo(() => Math.max(1, ...weekDays.map((d) => d.minutes)), [weekDays]);
  const maxMonthMin = useMemo(() => Math.max(1, ...heatmap28.map((d) => d.minutes)), [heatmap28]);
  const monthTotalMin = useMemo(
    () => heatmap28.reduce((acc, d) => acc + d.minutes, 0),
    [heatmap28],
  );

  const dueCount = useMemo(() => {
    const now = Date.now();
    return space.cards.filter((c) => (c.srs?.dueAt ?? 0) <= now).length;
  }, [space.cards]);

  const lapsedCards = useMemo(() => space.cards.filter((c) => (c.srs?.lapses ?? 0) > 0), [space.cards]);
  const pace = useMemo(
    () => calcPace(space.deadline, Math.max(0, space.lessons.length - doneLessons)),
    [doneLessons, space.deadline, space.lessons.length],
  );

  // Weak topics derived from cards with lapses or low mastery concepts
  const weakTopics = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of space.cards) {
      if ((c.srs?.lapses ?? 0) > 0 && c.topic.trim()) {
        counts.set(c.topic.trim(), (counts.get(c.topic.trim()) ?? 0) + (c.srs?.lapses ?? 1));
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([topic]) => topic);
  }, [space.cards]);

  // Contextual quick-start chips ("С чего начать") matching Android 1:1
  const contextChips = useMemo(() => {
    const chips: Array<{ label: string; action: () => void }> = [];
    if (isStudy) {
      if (dueCount > 0) {
        chips.push({
          label: tr(lang, 'Повторить {0} карт.', dueCount),
          action: () => setCardsOpen(true),
        });
      }
      if (nextLesson) {
        chips.push({
          label: tr(lang, 'Урок: {0}', nextLesson.title.slice(0, 26)),
          action: () =>
            onStartChat(tr(lang, 'Проведи со мной урок «{0}» по шагам и с практикой.', nextLesson.title)),
        });
      }
      if (weakTopics[0]) {
        chips.push({
          label: tr(lang, 'Слабая тема: {0}', weakTopics[0]),
          action: () =>
            onStartChat(tr(lang, 'Разбери со мной слабую тему «{0}» и задай контрольные вопросы.', weakTopics[0])),
        });
      }
    }
    const latestSource = activeSources[activeSources.length - 1];
    if (latestSource) {
      chips.push({
        label: tr(lang, 'Разобрать {0}', latestSource.title.slice(0, 22)),
        action: () =>
          onStartChat(
            tr(lang, 'Выдели главные мысли из источника «{0}» и предложи, что разобрать дальше.', latestSource.title),
          ),
      });
    }
    const fallbacks = !space.isNotebook
      ? [
          tr(lang, 'Где мы сейчас?'),
          tr(lang, 'Какие следующие шаги?'),
          tr(lang, 'Составь чек-лист'),
          tr(lang, 'Найди риски и пробелы'),
        ]
      : isStudy
        ? [
            tr(lang, 'Объясни основы простыми словами'),
            tr(lang, 'Дай задачу на практику'),
            tr(lang, 'Сделай карточки для повторения'),
            tr(lang, 'Что мне учить дальше?'),
          ]
        : [
            tr(lang, 'Сделай обзор всех источников'),
            tr(lang, 'Выдели главные идеи'),
            tr(lang, 'Чего здесь не хватает?'),
            tr(lang, 'Составь план действий'),
          ];
    for (const fb of fallbacks) {
      if (chips.length >= 4) break;
      if (!chips.some((c) => c.label === fb)) {
        chips.push({ label: fb, action: () => onStartChat(fb) });
      }
    }
    return chips;
  }, [activeSources, dueCount, isStudy, lang, nextLesson, onStartChat, space.isNotebook, weakTopics]);

  // Actions
  const handleTogglePin = async () => {
    setHeroMenuOpen(false);
    try {
      await client.call(space.isNotebook ? 'notebook.update' : 'project.update', {
        ...(space.isNotebook ? { notebookId: space.id } : { projectId: space.id }),
        pinned: !space.pinned,
      });
      await onRefreshSpace();
      onRefreshLists();
      showToast(!space.pinned ? tr(lang, 'Закреплено') : tr(lang, 'Откреплено'));
    } catch {}
  };

  const handleToggleArchive = async () => {
    setHeroMenuOpen(false);
    try {
      await client.call(space.isNotebook ? 'notebook.update' : 'project.update', {
        ...(space.isNotebook ? { notebookId: space.id } : { projectId: space.id }),
        archived: !space.archived,
      });
      await onRefreshSpace();
      onRefreshLists();
      showToast(!space.archived ? tr(lang, 'Перемещено в архив') : tr(lang, 'Восстановлено из архива'));
    } catch {}
  };

  const handleDuplicate = async () => {
    setHeroMenuOpen(false);
    try {
      const method = space.isNotebook ? 'notebook.duplicate' : 'project.duplicate';
      const params = space.isNotebook ? { notebookId: space.id } : { projectId: space.id };
      await client.call(method, params);
      onRefreshLists();
      showToast(tr(lang, 'Копия создана'));
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Не удалось дублировать'), 'error');
    }
  };

  const handleDeleteConfirm = async () => {
    setDeleteConfirmOpen(false);
    try {
      await client.call(space.isNotebook ? 'notebook.delete' : 'project.delete', {
        ...(space.isNotebook ? { notebookId: space.id } : { projectId: space.id }),
      });
      onRefreshLists();
      onDeleted();
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Не удалось удалить'), 'error');
    }
  };

  const handleExportPdfCheatsheet = async () => {
    setHeroMenuOpen(false);
    try {
      const res = await client.call<{ filename: string; mime: string; base64: string }>(
        'notebook.cheatsheet.pdf',
        { notebookId: space.id },
        30_000,
      );
      const bin = atob(res.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: res.mime || 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename || 'cheatsheet.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(tr(lang, 'PDF-шпаргалка сохранена: {0}', res.filename));
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Ошибка экспорта'), 'error');
    }
  };

  const handleExport = async (format: 'md' | 'devxbook' | 'anki' | 'csv') => {
    setHeroMenuOpen(false);
    try {
      const res = await client.call<{ filename: string; content: string }>('notebook.export', {
        notebookId: space.id,
        format,
      });
      downloadTextFile(
        res.filename,
        res.content,
        format === 'devxbook' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8',
      );
      showToast(tr(lang, 'Экспортировано: {0}', res.filename));
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Ошибка экспорта'), 'error');
    }
  };

  const handleImportPackage = async (file: File) => {
    try {
      const raw = await file.text();
      const pkg = JSON.parse(raw);
      const res = await client.call<{ notebook: { name: string } }>('notebook.import', { pkg });
      onRefreshLists();
      showToast(tr(lang, 'Блокнот «{0}» импортирован', res.notebook.name));
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Неверный файл .devxbook'), 'error');
    }
  };

  const handleUploadFiles = async (files: FileList) => {
    if (!files.length) return;
    try {
      const n = await uploadFilesToSpaceSources(client, space.id, files);
      await onRefreshSpace();
      onRefreshLists();
      showToast(tr(lang, 'Добавлено источников: {0}', n));
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Не удалось загрузить файл'), 'error');
    }
  };

  const toggleLessonStatus = async (lesson: StudyLesson) => {
    const nextStatus: StudyLesson['status'] = lesson.status === 'done' ? 'todo' : 'done';
    const nextLessons = space.lessons.map((l) => (l.id === lesson.id ? { ...l, status: nextStatus } : l));
    try {
      await client.call('notebook.update', { notebookId: space.id, lessons: nextLessons });
      await onRefreshSpace();
      onRefreshLists();
    } catch {}
  };

  const addLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLessonTitle.trim()) return;
    const nextLessons: StudyLesson[] = [
      ...space.lessons,
      {
        id: `lesson_${Date.now().toString(36)}`,
        title: newLessonTitle.trim(),
        note: newLessonNote.trim() || undefined,
        status: 'todo',
      },
    ];
    setNewLessonTitle('');
    setNewLessonNote('');
    setAddingLesson(false);
    try {
      await client.call('notebook.update', { notebookId: space.id, lessons: nextLessons });
      await onRefreshSpace();
      onRefreshLists();
    } catch {}
  };

  const handleGenerateMap = async () => {
    if (mapGenerating) return;
    setMapGenerating(true);
    try {
      await client.call('notebook.map.generate', { notebookId: space.id }, 60_000);
      await onRefreshSpace();
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Не удалось построить карту понятий'), 'error');
    } finally {
      setMapGenerating(false);
    }
  };

  const handleSaveMap = async (concepts: ConceptNode[], links: ConceptLink[]) => {
    await client.call('notebook.map.save', { notebookId: space.id, concepts, links });
    await onRefreshSpace();
  };

  const handleImportCardsBulk = async () => {
    if (!importCardsText.trim()) return;
    try {
      const res = await client.call<{ cards: any[] }>('notebook.cards.import', {
        notebookId: space.id,
        text: importCardsText,
      });
      setImportCardsOpen(false);
      setImportCardsText('');
      await onRefreshSpace();
      onRefreshLists();
      showToast(tr(lang, 'Импортировано карточек: {0}', res.cards?.length ?? 0));
    } catch (err: any) {
      showToast(err?.message || tr(lang, 'Не удалось импортировать карточки'), 'error');
    }
  };

  const submitAsk = () => {
    const trimmed = askText.trim();
    if (!trimmed) return;
    setAskText('');
    onStartChat(trimmed);
  };

  const eyebrowText = !space.isNotebook
    ? tr(lang, 'ПРОЕКТ')
    : isStudy
      ? tr(lang, 'УЧЕБНЫЙ БЛОКНОТ')
      : tr(lang, 'БЛОКНОТ ИДЕЙ');

  const subtitleText = isStudy && space.goal.trim() ? space.goal.trim() : space.description.trim();
  const visibleLessons = lessonsExpanded ? space.lessons : space.lessons.slice(0, 4);
  const hasDue = dueCount > 0;
  const shownStreakLabel =
    streak > 0
      ? tr(lang, 'Серия: {0} дн.', streak)
      : tr(lang, 'Позанимайся сегодня, чтобы начать серию');
  const focusLabel =
    monthTotalMin > 0
      ? tr(lang, 'Фокус за 30 дн.: {0} мин', monthTotalMin)
      : tr(lang, 'Последние 7 дней');

  const nextBtnLabel =
    space.lessons.length === 0
      ? tr(lang, 'Начать первый урок')
      : nextLesson?.status === 'doing'
        ? tr(lang, 'Продолжить урок')
        : nextLesson
          ? tr(lang, 'Следующий урок')
          : tr(lang, 'Повторить всё');

  const nextLessonPrompt =
    space.lessons.length === 0
      ? tr(
          lang,
          'Помоги мне начать обучение по цели «{0}»: предложи план из 5–10 уроков и проведи первый урок.',
          space.goal || space.name,
        )
      : nextLesson
        ? tr(lang, 'Проведи урок «{0}» по источникам блокнота.', nextLesson.title)
        : tr(lang, 'Проведи обзорное повторение всех изученных тем.');

  const startedPomodoro = pomoRunning || pomoLeftSec !== pomoMinutes * 60;
  const summaryPreview = useMemo(
    () =>
      space.summary
        .split('\n')
        .map((l) => l.trim().replace(/^#+\s*/, ''))
        .filter(Boolean)
        .join(' ')
        .slice(0, 260),
    [space.summary],
  );

  return (
    <section
      className="devx-sp-viewport"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        if (e.dataTransfer.files?.length) {
          e.preventDefault();
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      <SettingsToast message={toast?.msg ?? null} kind={toast?.kind} onClear={() => setToast(null)} />

      <input
        ref={quickFileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void handleUploadFiles(e.target.files);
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
          if (f) void handleImportPackage(f);
          e.target.value = '';
        }}
      />

      {/* Floating Glass Header Bar (matches Android 46dp frosted glass circles) */}
      <div className="devx-sp-floating-header">
        <button
          type="button"
          className="devx-sp-glass-circle"
          onClick={onBack}
          title={tr(lang, 'Назад')}
        >
          <IconArrowLeft size={20} />
        </button>

        <div className="devx-sp-floating-right">
          <div className="devx-sp-menu-anchor" style={{ position: 'relative' }}>
            <button
              type="button"
              className="devx-sp-glass-circle"
              onClick={() => setHeroMenuOpen((v) => !v)}
              title={tr(lang, 'Ещё')}
            >
              <IconDotsVertical size={20} />
            </button>

            {heroMenuOpen && (
              <div className="devx-nb-menu-popover devx-sp-popover">
                {!space.archived && (
                  <button type="button" className="devx-nb-menu-item" onClick={() => void handleTogglePin()}>
                    <IconPin size={15} />
                    <span>{space.pinned ? tr(lang, 'Открепить') : tr(lang, 'Закрепить')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => {
                    setHeroMenuOpen(false);
                    onStartChat();
                  }}
                >
                  <IconMessagePlus size={15} />
                  <span>{tr(lang, 'Новый чат')}</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => {
                    setHeroMenuOpen(false);
                    onEditLook();
                  }}
                >
                  <IconEdit size={15} />
                  <span>{tr(lang, 'Редактировать')}</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => {
                    setHeroMenuOpen(false);
                    setSettingsOpen(true);
                  }}
                >
                  <IconSettings size={15} />
                  <span>{space.isNotebook ? tr(lang, 'Настройки блокнота') : tr(lang, 'Настройки проекта')}</span>
                </button>
                {space.isNotebook && (
                  <>
                    <div className="devx-nb-menu-sep" />
                    <button type="button" className="devx-nb-menu-item" onClick={() => void handleExport('md')}>
                      <IconFileExport size={15} />
                      <span>{tr(lang, 'Экспорт в Markdown')}</span>
                    </button>
                    <button type="button" className="devx-nb-menu-item" onClick={() => void handleExport('devxbook')}>
                      <IconDownload size={15} />
                      <span>{tr(lang, 'Экспорт .devxbook')}</span>
                    </button>
                    <button
                      type="button"
                      className="devx-nb-menu-item"
                      onClick={() => {
                        setHeroMenuOpen(false);
                        importPkgInputRef.current?.click();
                      }}
                    >
                      <IconFileImport size={15} />
                      <span>{tr(lang, 'Импорт .devxbook')}</span>
                    </button>
                    {isStudy && (
                      <>
                        <button
                          type="button"
                          className="devx-nb-menu-item"
                          onClick={() => {
                            setHeroMenuOpen(false);
                            setImportCardsOpen(true);
                          }}
                        >
                          <IconCards size={15} />
                          <span>{tr(lang, 'Импорт карточек')}</span>
                        </button>
                        <button type="button" className="devx-nb-menu-item" onClick={() => void handleExport('anki')}>
                          <IconFileExport size={15} />
                          <span>{tr(lang, 'Экспорт Anki .txt')}</span>
                        </button>
                        <button type="button" className="devx-nb-menu-item" onClick={() => void handleExport('csv')}>
                          <IconFileExport size={15} />
                          <span>{tr(lang, 'Экспорт CSV')}</span>
                        </button>
                        <button type="button" className="devx-nb-menu-item" onClick={() => void handleExportPdfCheatsheet()}>
                          <IconFileExport size={15} />
                          <span>{tr(lang, 'Шпаргалка (PDF)')}</span>
                        </button>
                      </>
                    )}
                  </>
                )}
                <div className="devx-nb-menu-sep" />
                <button type="button" className="devx-nb-menu-item" onClick={() => void handleToggleArchive()}>
                  <IconArchive size={15} />
                  <span>{space.archived ? tr(lang, 'Из архива') : tr(lang, 'В архив')}</span>
                </button>
                <button type="button" className="devx-nb-menu-item" onClick={() => void handleDuplicate()}>
                  <IconCopy size={15} />
                  <span>{tr(lang, 'Дублировать')}</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item danger"
                  onClick={() => {
                    setHeroMenuOpen(false);
                    setDeleteConfirmOpen(true);
                  }}
                >
                  <IconTrash size={15} />
                  <span>{tr(lang, 'Удалить')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Scrollable Content (full-width edge-to-edge hero, spacious inner flow) */}
      <div className="devx-sp-scroll">
        {/* Section 0: Full-bleed Hero Glow + Floating Badge */}
        <div className="devx-sp-hero devx-sp-appear" style={{ '--appear-idx': 0 } as any}>
          <div
            className="devx-sp-hero-glow"
            style={{
              background: `linear-gradient(180deg, ${hexToTint(tint, 0.25)} 0%, ${hexToTint(tint, 0.09)} 52%, transparent 100%)`,
            }}
          />
          <div className="devx-sp-container devx-sp-hero-inner">
            <div
              className="devx-sp-badge-float"
              style={{ background: hexToTint(tint, 0.16) }}
            >
              <SpaceGlyph icon={space.look.icon} size={36} color={tint} />
            </div>

            <div className="devx-sp-eyebrow" style={{ color: tint }}>
              <span>{eyebrowText}</span>
              {space.pinned && !space.archived && <IconPin size={13} />}
              {space.archived && <span className="devx-sp-arch-tag">{tr(lang, 'Архив')}</span>}
            </div>

            <h1 className="devx-sp-title">{space.name}</h1>

            {subtitleText && <p className="devx-sp-subtitle">{subtitleText}</p>}
          </div>
        </div>

        <div className="devx-sp-container devx-sp-body">
          {/* Section 1: Count-Up Stat Chips & Pill Action Buttons */}
          <div className="devx-sp-block devx-sp-appear" style={{ '--appear-idx': 1 } as any}>
            <div className="devx-sp-stats-row">
              <button type="button" className="devx-sp-stat-chip" onClick={() => setSourcesOpen(true)}>
                <div className="devx-sp-stat-val">
                  <CountUpNumber value={activeSources.length} />
                  {disabledSourcesCount > 0 && <span className="devx-sp-stat-sfx">/{space.sources.length}</span>}
                </div>
                <div className="devx-sp-stat-lbl">{tr(lang, 'Источники')}</div>
              </button>

              <button
                type="button"
                className="devx-sp-stat-chip"
                onClick={() => chatsSectionRef.current?.scrollIntoView({ behavior: 'smooth' })}
              >
                <div className="devx-sp-stat-val">
                  <CountUpNumber value={allSpaceChats.length} />
                </div>
                <div className="devx-sp-stat-lbl">{tr(lang, 'Чаты')}</div>
              </button>

              <button type="button" className="devx-sp-stat-chip" onClick={() => setKnowledgeOpen(true)}>
                <div className="devx-sp-stat-val">
                  <CountUpNumber value={space.memoryNotes.length} />
                </div>
                <div className="devx-sp-stat-lbl">{tr(lang, 'База знаний')}</div>
              </button>

              {isStudy && space.lessons.length > 0 && (
                <div className="devx-sp-stat-chip static">
                  <div className="devx-sp-stat-val">
                    <CountUpNumber value={doneLessons} />
                    <span className="devx-sp-stat-sfx">/{space.lessons.length}</span>
                  </div>
                  <div className="devx-sp-stat-lbl">{tr(lang, 'Уроки')}</div>
                </div>
              )}

              {space.isNotebook && (
                <button type="button" className="devx-sp-stat-chip" onClick={() => setCardsOpen(true)}>
                  <div className="devx-sp-stat-val">
                    <CountUpNumber value={space.cards.length} />
                    {dueCount > 0 && <span className="devx-sp-stat-due"> ({dueCount})</span>}
                  </div>
                  <div className="devx-sp-stat-lbl">{tr(lang, 'Карточки')}</div>
                </button>
              )}
            </div>

            <div className="devx-sp-action-pills">
              {space.isNotebook ? (
                <>
                  <button
                    type="button"
                    className="devx-sp-pill-btn filled"
                    style={{ background: tint, color: '#000' }}
                    onClick={() => setSourcesOpen(true)}
                  >
                    <IconPlus size={19} stroke={2.1} />
                    <span>{tr(lang, 'Источники')}</span>
                  </button>
                  <button
                    type="button"
                    className="devx-sp-pill-btn outlined"
                    style={{ borderColor: hexToTint(tint, 0.6) }}
                    onClick={() =>
                      onStartChat(
                        tr(
                          lang,
                          'Найди хорошие источники в интернете для блокнота «{0}»{1}. Предложи список URL с кратким описанием и сохрани лучшие в источники блокнота.',
                          space.name,
                          space.goal ? ` (${space.goal})` : '',
                        ),
                      )
                    }
                  >
                    <IconWorldSearch size={19} style={{ color: tint }} />
                    <span>{tr(lang, 'Найти источники')}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="devx-sp-pill-btn filled"
                    style={{ background: tint, color: '#000' }}
                    onClick={() => onStartChat()}
                  >
                    <IconPlus size={19} stroke={2.1} />
                    <span>{tr(lang, 'Новый чат')}</span>
                  </button>
                  <button
                    type="button"
                    className="devx-sp-pill-btn outlined"
                    style={{ borderColor: hexToTint(tint, 0.6) }}
                    onClick={() => setSourcesOpen(true)}
                  >
                    <IconPaperclip size={19} style={{ color: tint }} />
                    <span>{tr(lang, 'Источники')}</span>
                  </button>
                </>
              )}

              {activeSources.length > 0 && (
                <button
                  type="button"
                  className="devx-sp-pill-btn outlined audio"
                  style={{ borderColor: hexToTint(tint, 0.6) }}
                  onClick={() =>
                    onStartChat(
                      tr(
                        lang,
                        'Сделай аудио-обзор источников «{0}», чтобы его слушать: спокойный и понятный рассказ примерно на 300 слов простыми предложениями, без списков, заголовков, разметки и ссылок. Скажи, о чём источники, какие в них главные мысли и что стоит запомнить.',
                        space.name,
                      ),
                    )
                  }
                >
                  <IconVolume size={19} style={{ color: tint }} />
                  <span>{tr(lang, 'Аудио-обзор')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Section 2: Study Progress Card OR Ideas Concept Map Row */}
          {isStudy && (
            <div className="devx-sp-block devx-sp-appear" style={{ '--appear-idx': 2 } as any}>
              <div className="devx-sp-sec-head">
                <h2>{tr(lang, 'Прогресс')}</h2>
              </div>

              {!space.goal.trim() ? (
                <div
                  className="devx-sp-goal-empty"
                  style={{
                    background: `linear-gradient(135deg, ${hexToTint(tint, 0.2)} 0%, var(--devx-card) 100%)`,
                  }}
                >
                  <div className="devx-sp-goal-empty-title">{tr(lang, 'Подготовьте блокнот для учёбы')}</div>
                  <div className="devx-sp-goal-empty-sub">{tr(lang, 'Чтобы завершить настройку, задайте цель занятий.')}</div>
                  <button
                    type="button"
                    className="devx-sp-goal-cta"
                    style={{ background: tint, color: '#000' }}
                    onClick={() => {
                      setGoalDraft('');
                      setGoalOpen(true);
                    }}
                  >
                    {tr(lang, 'Поставить цель')}
                  </button>
                </div>
              ) : (
                <div className="devx-sp-progress-card">
                  {/* Top Goal + Ring */}
                  <div className="devx-sp-prog-top">
                    <div className="devx-sp-ring">
                      <svg width="86" height="86" viewBox="0 0 86 86">
                        <circle
                          cx="43"
                          cy="43"
                          r={ringRadius}
                          fill="none"
                          stroke="var(--devx-outline)"
                          strokeWidth="8.5"
                        />
                        <circle
                          cx="43"
                          cy="43"
                          r={ringRadius}
                          fill="none"
                          stroke={tint}
                          strokeWidth="8.5"
                          strokeLinecap="round"
                          strokeDasharray={ringCircumference}
                          strokeDashoffset={ringOffset}
                          transform="rotate(-90 43 43)"
                          className="devx-sp-ring-arc"
                        />
                      </svg>
                      <span className="devx-sp-ring-pct">{progressPct}%</span>
                    </div>

                    <div className="devx-sp-prog-goal">
                      <div className="devx-sp-cap">{tr(lang, 'Цель')}</div>
                      <div className="devx-sp-goal-text">{space.goal}</div>
                      <button
                        type="button"
                        className="devx-sp-link-btn"
                        style={{ color: tint }}
                        onClick={() => {
                          setGoalDraft(space.goal);
                          setGoalOpen(true);
                        }}
                      >
                        {tr(lang, 'Изменить цель')}
                      </button>
                    </div>
                  </div>

                  {/* Responsive Wide Analytics + Timer + Deadline Grid */}
                  <div className="devx-sp-prog-widgets">
                    {/* Streak + 7-day bars + 28-day heatmap */}
                    <div
                      className="devx-sp-tint-box devx-sp-stats-box"
                      style={{ background: hexToTint(tint, 0.08) }}
                    >
                      <div className="devx-sp-stats-box-top">
                        <div>
                          <div
                            className="devx-sp-streak-title"
                            style={{ color: streak > 0 ? tint : 'var(--devx-text-secondary)' }}
                          >
                            {shownStreakLabel}
                          </div>
                          <div className="devx-sp-cap">{focusLabel}</div>
                        </div>
                        <div className="devx-sp-bars-7">
                          {weekDays.map((d, i) => {
                            const hPct = d.minutes <= 0 ? 12 : Math.round((0.3 + (0.7 * d.minutes) / maxWeekMin) * 100);
                            return (
                              <div
                                key={d.key}
                                className="devx-sp-bar-col"
                                title={`${d.label} (${d.key}): ${d.minutes} мин`}
                              >
                                <div
                                  className="devx-sp-bar-fill"
                                  style={{
                                    height: `${hPct}%`,
                                    background:
                                      d.minutes <= 0
                                        ? 'var(--devx-outline)'
                                        : hexToTint(tint, i === weekDays.length - 1 ? 1 : 0.6),
                                  }}
                                />
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* 28-day Heatmap (2 rows x 14 days) */}
                      <div className="devx-sp-heatmap-28">
                        {heatmap28.map((cell) => {
                          const alpha =
                            cell.minutes <= 0
                              ? 0
                              : cell.minutes * 3 <= maxMonthMin
                                ? 0.34
                                : cell.minutes * 2 <= maxMonthMin
                                  ? 0.64
                                  : 0.95;
                          return (
                            <div
                              key={cell.key}
                              className="devx-sp-heat-cell"
                              title={`${cell.key}: ${cell.minutes} мин`}
                              style={{
                                background:
                                  cell.minutes <= 0
                                    ? 'color-mix(in srgb, var(--devx-outline) 45%, transparent)'
                                    : hexToTint(tint, alpha),
                              }}
                            />
                          );
                        })}
                      </div>
                    </div>

                    <div className="devx-sp-prog-right-stack">
                      {/* Pomodoro Focus Timer Row */}
                      <div className="devx-sp-tint-box devx-sp-pomo" style={{ background: hexToTint(tint, 0.08) }}>
                        <IconTarget size={20} style={{ color: tint, flexShrink: 0 }} />
                        <div className="devx-sp-pomo-mid">
                          <div className="devx-sp-cap">{tr(lang, 'Таймер фокуса')}</div>
                          <div className="devx-sp-pomo-row">
                            <span className="devx-sp-pomo-time">{formatClock(pomoLeftSec)}</span>
                            {!startedPomodoro && (
                              <div className="devx-sp-pomo-presets">
                                {([15, 25, 45] as const).map((m) => {
                                  const active = pomoMinutes === m;
                                  return (
                                    <button
                                      key={m}
                                      type="button"
                                      className={`devx-sp-pomo-preset ${active ? 'active' : ''}`}
                                      style={
                                        active
                                          ? { background: hexToTint(tint, 0.18), color: tint }
                                          : undefined
                                      }
                                      onClick={() => {
                                        setPomoMinutes(m);
                                        setPomoLeftSec(m * 60);
                                      }}
                                    >
                                      {m}m
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="devx-sp-pomo-circle"
                          style={{ background: hexToTint(tint, 0.18), color: tint }}
                          onClick={() => setPomoRunning((v) => !v)}
                          title={pomoRunning ? tr(lang, 'Пауза') : tr(lang, 'Старт')}
                        >
                          {pomoRunning ? <IconPlayerPause size={18} /> : <IconPlayerPlay size={18} />}
                        </button>
                        {startedPomodoro && (
                          <button
                            type="button"
                            className="devx-sp-pomo-circle muted"
                            onClick={() => void stopAndLogPomodoro()}
                            title={tr(lang, 'Остановить и записать')}
                          >
                            <IconPlayerStop size={18} />
                          </button>
                        )}
                      </div>

                      {/* Deadline Row */}
                      <button
                        type="button"
                        className="devx-sp-tint-box devx-sp-deadline-row"
                        style={{
                          background: pace?.overdue && space.lessons.length - doneLessons > 0
                            ? 'rgba(240,82,79,0.12)'
                            : hexToTint(tint, 0.08),
                        }}
                        onClick={() => {
                          setDeadlineDraft(space.deadline || '');
                          setDeadlineOpen(true);
                        }}
                      >
                        <IconCalendar
                          size={21}
                          style={{
                            color:
                              pace?.overdue && space.lessons.length - doneLessons > 0
                                ? 'var(--devx-danger)'
                                : tint,
                            flexShrink: 0,
                          }}
                        />
                        <div className="devx-sp-deadline-txt">
                          <div
                            className="devx-sp-deadline-main"
                            style={{
                              color: pace ? 'var(--devx-text)' : 'var(--devx-text-secondary)',
                            }}
                          >
                            {!pace
                              ? tr(lang, 'Назначить срок')
                              : pace.overdue
                                ? tr(lang, 'Срок прошёл')
                                : pace.daysLeft === 0
                                  ? tr(lang, 'Срок сегодня')
                                  : tr(lang, 'Срок через {0} дн.', pace.daysLeft)}
                          </div>
                          {pace && !pace.overdue && space.lessons.length - doneLessons > 0 && (
                            <div className="devx-sp-cap">
                              {tr(lang, 'Уроков в день: {0}', pace.perDay.toFixed(1).replace(/\.0$/, ''))}
                            </div>
                          )}
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Next Lesson + Continue/Quiz Pill Buttons */}
                  {nextLesson && <div className="devx-sp-next-title">{nextLesson.title}</div>}

                  <div className="devx-sp-prog-cta-row">
                    <button
                      type="button"
                      className="devx-sp-pill-btn filled"
                      style={{ background: tint, color: '#000' }}
                      onClick={() => onStartChat(nextLessonPrompt)}
                    >
                      <span>{nextBtnLabel}</span>
                    </button>
                    {space.lessons.length > 0 && (
                      <button
                        type="button"
                        className="devx-sp-pill-btn outlined"
                        onClick={() =>
                          onStartChat(
                            tr(
                              lang,
                              'Проверь меня квизом по пройденным урокам и источникам блокнота: задавай вопросы по одному.',
                            ),
                          )
                        }
                      >
                        <span>{tr(lang, 'Проверь меня')}</span>
                      </button>
                    )}
                  </div>

                  {/* Flashcards Due Row */}
                  {space.cards.length > 0 && (
                    <button
                      type="button"
                      className="devx-sp-tint-box devx-sp-cards-row"
                      style={{ background: hexToTint(tint, hasDue ? 0.16 : 0.06) }}
                      onClick={() => setCardsOpen(true)}
                    >
                      <IconRefresh
                        size={21}
                        style={{ color: hasDue ? tint : 'var(--devx-text-secondary)', flexShrink: 0 }}
                      />
                      <div className="devx-sp-cards-row-txt">
                        <div
                          className="devx-sp-cards-row-title"
                          style={{ color: hasDue ? 'var(--devx-text)' : 'var(--devx-text-secondary)' }}
                        >
                          {hasDue
                            ? tr(lang, 'К повтору: {0} карт.', dueCount)
                            : tr(lang, 'Сейчас повторять нечего')}
                        </div>
                        <div className="devx-sp-cap">{tr(lang, '{0} карточек всего', space.cards.length)}</div>
                      </div>
                      <IconChevronRight size={17} style={{ color: 'var(--devx-text-secondary)' }} />
                    </button>
                  )}

                  {/* Study Mode Pills + Weak Topics */}
                  {(space.lessons.length > 0 || space.cards.length > 0) && (
                    <div className="devx-sp-modes-wrap">
                      {[
                        {
                          icon: <IconQuestionMark size={16} style={{ color: tint }} />,
                          label: tr(lang, 'Экзамен'),
                          prompt: tr(
                            lang,
                            'Запусти режим экзамена: задай серию строгих вопросов без подсказок, затем оцени ответы и разбери ошибки.',
                          ),
                        },
                        {
                          icon: <IconMessageDots size={16} style={{ color: tint }} />,
                          label: tr(lang, 'Объясни своими словами'),
                          prompt: tr(
                            lang,
                            'Режим Фейнмана: попроси меня объяснить ключевую тему простыми словами, а затем найди пробелы.',
                          ),
                        },
                        {
                          icon: <IconCalendar size={16} style={{ color: tint }} />,
                          label: tr(lang, 'План на сегодня'),
                          prompt: tr(
                            lang,
                            'Составь мой оптимальный план повторения и изучения на сегодня по карточкам, урокам и слабым местам.',
                          ),
                        },
                        {
                          icon: <IconTarget size={16} style={{ color: tint }} />,
                          label: tr(lang, 'Слабые места'),
                          prompt: tr(
                            lang,
                            'Проанализируй мои слабые места и ошибки и проведи прицельную тренировку.',
                          ),
                        },
                        {
                          icon: <IconClipboardList size={16} style={{ color: tint }} />,
                          label: tr(lang, 'Конспект'),
                          prompt: tr(
                            lang,
                            'Собери структурированный конспект по пройденному материалу и источникам блокнота.',
                          ),
                        },
                        {
                          icon: <IconSparkles size={16} style={{ color: tint }} />,
                          label: tr(lang, 'Мини-задачи'),
                          prompt: tr(
                            lang,
                            'Дай мне по одной практической мини-задаче по теме блокнота и проверяй решение по шагам: если я ошибусь, дай подсказку именно на этом шаге, а не сразу готовый ответ.',
                          ),
                        },
                      ].map((mode, idx) => (
                        <button
                          key={mode.label}
                          type="button"
                          className="devx-sp-mode-chip"
                          style={{ animationDelay: `${idx * 42}ms` }}
                          onClick={() => onStartChat(mode.prompt)}
                        >
                          {mode.icon}
                          <span>{mode.label}</span>
                        </button>
                      ))}

                      {weakTopics.map((topic) => (
                        <button
                          key={`weak-${topic}`}
                          type="button"
                          className="devx-sp-mode-chip weak"
                          style={{ background: hexToTint(tint, 0.16), borderColor: 'transparent' }}
                          onClick={() =>
                            onStartChat(tr(lang, 'Проведи тренировку по слабой теме «{0}».', topic))
                          }
                        >
                          <span>{topic}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Concept Map Row */}
                  <button
                    type="button"
                    className="devx-sp-tint-box devx-sp-graph-row"
                    style={{ background: hexToTint(tint, 0.08) }}
                    onClick={() => setMapOpen(true)}
                  >
                    <IconNetwork size={21} style={{ color: tint, flexShrink: 0 }} />
                    <div className="devx-sp-cards-row-txt">
                      <div className="devx-sp-cards-row-title">{tr(lang, 'Карта понятий')}</div>
                      <div className="devx-sp-cap">
                        {space.concepts.length === 0
                          ? tr(lang, 'Пока пусто: ассистент строит её по ходу занятий')
                          : tr(lang, 'Понятий: {0}, связей: {1}', space.concepts.length, space.links.length)}
                      </div>
                    </div>
                    <IconChevronRight size={17} style={{ color: 'var(--devx-text-secondary)' }} />
                  </button>

                  {/* Vertical Lesson Path Timeline (PathStep 1:1 Android) */}
                  <div className="devx-sp-lessons-section">
                    <div className="devx-sp-lessons-top">
                      <button
                        type="button"
                        className="devx-sp-link-btn"
                        style={{ color: tint }}
                        onClick={() =>
                          onStartChat(
                            tr(lang, 'Составь или обнови план уроков до дедлайна и напомни, что учить дальше.'),
                          )
                        }
                      >
                        {tr(lang, 'Напоминать об уроках')}
                      </button>

                      <button
                        type="button"
                        className="devx-sp-link-btn"
                        style={{ color: 'var(--devx-text-secondary)' }}
                        onClick={() => setAddingLesson((v) => !v)}
                      >
                        {addingLesson ? tr(lang, 'Скрыть форму') : tr(lang, '+ Добавить урок')}
                      </button>
                    </div>

                    {visibleLessons.length > 0 && (
                      <div className="devx-sp-timeline">
                        {visibleLessons.map((lesson, idx) => {
                          const done = lesson.status === 'done';
                          const doing = lesson.status === 'doing';
                          const last = idx === visibleLessons.length - 1;
                          return (
                            <div key={lesson.id} className="devx-sp-step-row">
                              <div className="devx-sp-step-rail">
                                <button
                                  type="button"
                                  className={`devx-sp-step-node ${done ? 'done' : doing ? 'doing' : 'todo'}`}
                                  style={
                                    done
                                      ? { background: tint, borderColor: 'transparent', color: '#000' }
                                      : doing
                                        ? { borderColor: tint }
                                        : undefined
                                  }
                                  onClick={() => void toggleLessonStatus(lesson)}
                                  title={done ? tr(lang, 'Отметить невыполненным') : tr(lang, 'Отметить завершённым')}
                                >
                                  {done ? (
                                    <IconCheck size={14} stroke={2.8} />
                                  ) : doing ? (
                                    <span className="devx-sp-step-dot" style={{ background: tint }} />
                                  ) : (
                                    <span>{idx + 1}</span>
                                  )}
                                </button>
                                {!last && (
                                  <div
                                    className="devx-sp-step-line"
                                    style={{ background: done ? hexToTint(tint, 0.55) : 'var(--devx-outline)' }}
                                  />
                                )}
                              </div>

                              <button
                                type="button"
                                className="devx-sp-step-content"
                                onClick={() => void toggleLessonStatus(lesson)}
                              >
                                <div className={`devx-sp-step-title ${done ? 'done' : ''}`}>{lesson.title}</div>
                                {lesson.note && <div className="devx-sp-step-note">{lesson.note}</div>}
                              </button>

                              <button
                                type="button"
                                className="devx-icon-btn devx-sp-step-ask"
                                title={tr(lang, 'Разобрать урок с ИИ')}
                                onClick={() =>
                                  onStartChat(tr(lang, 'Разбери подробно урок «{0}» по источникам блокнота.', lesson.title))
                                }
                              >
                                <IconMessagePlus size={15} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {space.lessons.length > 4 && (
                      <button
                        type="button"
                        className="devx-sp-link-btn"
                        style={{ color: 'var(--devx-text-secondary)', marginTop: 4 }}
                        onClick={() => setLessonsExpanded((v) => !v)}
                      >
                        {lessonsExpanded ? (
                          <>
                            <span>{tr(lang, 'Свернуть уроки')}</span>
                            <IconChevronUp size={14} />
                          </>
                        ) : (
                          <>
                            <span>{tr(lang, 'Показать все уроки ({0})', space.lessons.length)}</span>
                            <IconChevronDown size={14} />
                          </>
                        )}
                      </button>
                    )}

                    {addingLesson && (
                      <form className="devx-nb-lesson-add" style={{ marginTop: 10 }} onSubmit={(e) => void addLesson(e)}>
                        <input
                          type="text"
                          className="devx-input"
                          placeholder={tr(lang, 'Название урока или темы…')}
                          value={newLessonTitle}
                          onChange={(e) => setNewLessonTitle(e.target.value)}
                        />
                        <input
                          type="text"
                          className="devx-input"
                          placeholder={tr(lang, 'Короткое описание (опц.)')}
                          value={newLessonNote}
                          onChange={(e) => setNewLessonNote(e.target.value)}
                        />
                        <PillButton type="submit" variant="primary" disabled={!newLessonTitle.trim()}>
                          <IconPlus size={14} />
                          <span>{tr(lang, 'Добавить')}</span>
                        </PillButton>
                      </form>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Ideas Notebook Concept Map Row */}
          {space.isNotebook && !isStudy && (
            <div className="devx-sp-block devx-sp-appear" style={{ '--appear-idx': 2 } as any}>
              <button
                type="button"
                className="devx-sp-tint-box devx-sp-graph-row"
                style={{ background: hexToTint(tint, 0.08) }}
                onClick={() => setMapOpen(true)}
              >
                <IconNetwork size={22} style={{ color: tint, flexShrink: 0 }} />
                <div className="devx-sp-cards-row-txt">
                  <div className="devx-sp-cards-row-title">{tr(lang, 'Карта понятий')}</div>
                  <div className="devx-sp-cap">
                    {space.concepts.length === 0
                      ? tr(lang, 'Пока не построена: ассистент сделает её по вашим источникам')
                      : tr(lang, 'Понятий: {0}, связей: {1}', space.concepts.length, space.links.length)}
                  </div>
                </div>
                <IconChevronRight size={17} style={{ color: 'var(--devx-text-secondary)' }} />
              </button>
            </div>
          )}

          {/* Section 2b: Cheatsheet + Mistakes Journal / Settings 2-Col Tiles */}
          <div className="devx-sp-block devx-sp-appear" style={{ '--appear-idx': 2 } as any}>
            <div className="devx-sp-two-tiles">
              <button type="button" className="devx-sp-tile" onClick={() => setCheatsheetOpen(true)}>
                <IconBook size={20} className="devx-sp-tile-ico" />
                <div className="devx-sp-tile-lbl">{tr(lang, 'Шпаргалка')}</div>
                <div className="devx-sp-tile-val">
                  {space.cheatsheet.trim()
                    ? tr(lang, '{0} строк', space.cheatsheet.split('\n').length)
                    : tr(lang, 'Создать')}
                </div>
              </button>

              {isStudy ? (
                <button type="button" className="devx-sp-tile" onClick={() => setMistakesOpen(true)}>
                  <IconExclamationCircle size={20} className="devx-sp-tile-ico" />
                  <div className="devx-sp-tile-lbl">{tr(lang, 'Журнал ошибок')}</div>
                  <div className="devx-sp-tile-val">
                    {lapsedCards.length === 0 ? tr(lang, 'Чисто') : `${lapsedCards.length}`}
                  </div>
                </button>
              ) : (
                <button type="button" className="devx-sp-tile" onClick={() => setSettingsOpen(true)}>
                  <IconSettings size={20} className="devx-sp-tile-ico" />
                  <div className="devx-sp-tile-lbl">
                    {space.isNotebook ? tr(lang, 'Настройки блокнота') : tr(lang, 'Настройки проекта')}
                  </div>
                  <div className="devx-sp-tile-val">
                    {space.instructions.trim() ? tr(lang, 'Заданы') : tr(lang, 'Добавить')}
                  </div>
                </button>
              )}
            </div>
          </div>

          {/* Section 3: "С чего начать" Quick Action Chips */}
          <div className="devx-sp-block devx-sp-appear" style={{ '--appear-idx': 3 } as any}>
            <div className="devx-sp-sec-head">
              <h2>{tr(lang, 'С чего начать')}</h2>
            </div>
            <div className="devx-sp-ideas-wrap">
              {contextChips.map((chip) => (
                <button key={chip.label} type="button" className="devx-sp-idea-chip" onClick={chip.action}>
                  <IconSparkles size={16} style={{ color: tint, flexShrink: 0 }} />
                  <span>{chip.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Section 4: Sources Horizontal Cards Strip ("Источники" + "Все") */}
          <div className="devx-sp-block devx-sp-appear" style={{ '--appear-idx': 4 } as any}>
            <div className="devx-sp-sec-head">
              <h2>{tr(lang, 'Источники')}</h2>
              {space.sources.length > 0 && (
                <button type="button" className="devx-sp-sec-action" onClick={() => setSourcesOpen(true)}>
                  {tr(lang, 'Все')}
                </button>
              )}
            </div>

            {space.sources.length === 0 ? (
              <button type="button" className="devx-sp-sources-empty" onClick={() => setSourcesOpen(true)}>
                <IconPaperclip size={24} style={{ color: tint }} />
                <span>
                  {tr(
                    lang,
                    'Добавьте файлы, фото или сайты, чтобы ответы были точнее. Ассистент прочитает каждый и запишет, о чём он.',
                  )}
                </span>
              </button>
            ) : (
              <div className="devx-sp-sources-strip">
                {[...space.sources].reverse().map((src) => (
                  <button
                    key={src.id}
                    type="button"
                    className={`devx-sp-source-card ${src.enabled ? '' : 'disabled'}`}
                    onClick={() => setViewingSource(src)}
                  >
                    <div className="devx-sp-source-card-top">
                      <SpaceSourceThumb src={src} thumbUrl={thumbs[src.id]} size={40} />
                      <div className="devx-sp-source-card-title">{src.title}</div>
                    </div>
                    {!src.enabled ? (
                      <div className="devx-sp-source-disabled">{tr(lang, 'Выключен (не подаётся ИИ)')}</div>
                    ) : src.summary ? (
                      <div className="devx-sp-source-card-sum">{src.summary}</div>
                    ) : (
                      <div className="devx-sp-shimmer">
                        <div className="devx-sp-shimmer-bar" style={{ width: '92%' }} />
                        <div className="devx-sp-shimmer-bar" style={{ width: '62%' }} />
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Section 5: Memory ("Память блокнота" / "Память проекта") */}
          <div className="devx-sp-block devx-sp-appear" style={{ '--appear-idx': 5 } as any}>
            <div className="devx-sp-sec-head">
              <h2>{space.isNotebook ? tr(lang, 'Память блокнота') : tr(lang, 'Память проекта')}</h2>
            </div>

            <div className="devx-sp-two-tiles">
              <button type="button" className="devx-sp-tile" onClick={() => setKnowledgeOpen(true)}>
                <IconBook size={20} className="devx-sp-tile-ico" />
                <div className="devx-sp-tile-lbl">{tr(lang, 'База знаний')}</div>
                <div className="devx-sp-tile-val">
                  {space.memoryNotes.length === 0 ? tr(lang, 'Пусто') : `${space.memoryNotes.length}`}
                </div>
              </button>

              <button type="button" className="devx-sp-tile" onClick={() => setSettingsOpen(true)}>
                <IconSettings size={20} className="devx-sp-tile-ico" />
                <div className="devx-sp-tile-lbl">{tr(lang, 'Инструкции')}</div>
                <div className="devx-sp-tile-val">
                  {space.instructions.trim() ? tr(lang, 'Заданы') : tr(lang, 'Добавить')}
                </div>
              </button>
            </div>

            <button type="button" className="devx-sp-summary-card" onClick={() => setSummaryOpen(true)}>
              <div className="devx-sp-summary-top">
                <span className="devx-sp-cap">
                  {space.isNotebook ? tr(lang, 'Сводка блокнота') : tr(lang, 'Сводка проекта')}
                </span>
                <IconChevronRight size={17} style={{ color: 'var(--devx-text-secondary)' }} />
              </div>
              <div className={`devx-sp-summary-body ${summaryPreview ? '' : 'empty'}`}>
                {summaryPreview ||
                  (space.isNotebook
                    ? tr(lang, 'Сводка появится здесь после первых чатов или нажатия «Обновить с ИИ».')
                    : tr(lang, 'Сводка появится здесь после первых чатов в проекте или нажатия «Обновить с ИИ».'))}
              </div>
            </button>
          </div>

          {/* Section 6: Past Chats ("Прошлые чаты") */}
          <div
            ref={chatsSectionRef}
            className="devx-sp-block devx-sp-appear"
            style={{ '--appear-idx': 6 } as any}
          >
            <div className="devx-sp-sec-head">
              <h2>{tr(lang, 'Прошлые чаты')}</h2>
            </div>

            {allSpaceChats.length >= 3 && (
              <div className="devx-sp-pill-search">
                <IconSearch size={16} />
                <input
                  type="text"
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  placeholder={tr(lang, 'Поиск по чатам…')}
                />
              </div>
            )}

            {allSpaceChats.length === 0 ? (
              <div className="devx-sp-chats-empty">
                {space.isNotebook
                  ? tr(lang, 'Здесь появятся ваши чаты в этом блокноте.')
                  : tr(lang, 'Чаты этого проекта появятся здесь.')}
              </div>
            ) : filteredChats.length === 0 ? (
              <div className="devx-sp-chats-empty">{tr(lang, 'Ничего не найдено')}</div>
            ) : (
              <div className="devx-sp-chats-grid">
                {filteredChats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`devx-sp-chat-card${chatMenu?.chat.id === c.id ? ' menu-open' : ''}`}
                    onClick={() => onOpenChat(c.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      const menuW = 244;
                      const menuH = 190;
                      const x = Math.min(Math.max(8, e.clientX), Math.max(8, window.innerWidth - menuW - 8));
                      const y = Math.min(Math.max(8, e.clientY), Math.max(8, window.innerHeight - menuH - 8));
                      setChatMenu({ chat: c, x, y });
                    }}
                  >
                    <div className="devx-sp-chat-top">
                      <span className="devx-sp-chat-title">
                        {c.pinned && <IconPin size={13} style={{ color: tint, marginRight: 5 }} />}
                        {c.title || tr(lang, 'Новый чат')}
                      </span>
                      <span className="devx-sp-chat-age">{formatRelativeAge(c.updatedAt)}</span>
                    </div>
                    {c.preview && <div className="devx-sp-chat-preview">{c.preview}</div>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Floating Frosted Glass Composer (1:1 Android) */}
      <div className="devx-sp-bottom-dock">
        <div className="devx-sp-composer-pill">
          <div className="devx-sp-menu-anchor" style={{ position: 'relative' }}>
            <button
              type="button"
              className="devx-sp-composer-plus"
              onClick={() => setAttachMenuOpen((v) => !v)}
              title={tr(lang, 'Добавить источник')}
            >
              <IconPlus size={20} />
            </button>

            {attachMenuOpen && (
              <div className="devx-nb-menu-popover devx-sp-attach-popover">
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => {
                    setAttachMenuOpen(false);
                    quickFileInputRef.current?.click();
                  }}
                >
                  <IconUpload size={15} />
                  <span>{tr(lang, 'Загрузить файл / фото')}</span>
                </button>
                <button
                  type="button"
                  className="devx-nb-menu-item"
                  onClick={() => {
                    setAttachMenuOpen(false);
                    setSourcesOpen(true);
                  }}
                >
                  <IconLink size={15} />
                  <span>{tr(lang, 'Заметка или ссылка')}</span>
                </button>
              </div>
            )}
          </div>

          <input
            type="text"
            className="devx-sp-composer-input"
            value={askText}
            onChange={(e) => setAskText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitAsk();
              }
            }}
            placeholder={space.isNotebook ? tr(lang, 'Спросить в блокноте') : tr(lang, 'Спросить в проекте')}
          />

          <button
            type="button"
            className={`devx-sp-composer-send ${askText.trim() ? 'ready' : ''}`}
            disabled={!askText.trim()}
            onClick={submitAsk}
            title={tr(lang, 'Отправить')}
          >
            <IconArrowUp size={20} stroke={2.2} />
          </button>
        </div>
      </div>

      {/* All Sub-Modals */}
      <SourcesManagerModal
        open={sourcesOpen}
        onClose={() => setSourcesOpen(false)}
        client={client}
        space={space}
        thumbs={thumbs}
        onOpenSource={(s) => {
          setSourcesOpen(false);
          setViewingSource(s);
        }}
        onChanged={async () => {
          await onRefreshSpace();
          onRefreshLists();
        }}
        onToast={showToast}
      />

      <SourceViewerModal
        source={viewingSource}
        spaceId={space.id}
        client={client}
        onClose={() => setViewingSource(null)}
        onChanged={async () => {
          await onRefreshSpace();
          onRefreshLists();
        }}
        onToast={showToast}
        onAskAi={(p) => onStartChat(p)}
      />

      {space.isNotebook && (
        <>
          <FlashcardsModal
            open={cardsOpen}
            onClose={() => setCardsOpen(false)}
            client={client}
            space={space}
            tint={tint}
            onChanged={async () => {
              await onRefreshSpace();
              onRefreshLists();
            }}
            onToast={showToast}
            onOpenImport={() => setImportCardsOpen(true)}
          />

          <ConceptMapModal
            open={mapOpen}
            onClose={() => setMapOpen(false)}
            space={space}
            generating={mapGenerating}
            onGenerate={() => void handleGenerateMap()}
            onAskAi={(p) => onStartChat(p)}
            onSave={handleSaveMap}
          />
        </>
      )}

      <CheatsheetModal
        open={cheatsheetOpen}
        onClose={() => setCheatsheetOpen(false)}
        client={client}
        space={space}
        onChanged={async () => {
          await onRefreshSpace();
        }}
        onAskAi={(p) => onStartChat(p)}
        onToast={showToast}
      />

      <MistakesModal
        open={mistakesOpen}
        onClose={() => setMistakesOpen(false)}
        space={space}
        tint={tint}
        onDrill={() =>
          onStartChat(
            tr(lang, 'Посмотри мои слабые темы и ошибки и позадавай вопросы по одному от простого к сложному.'),
          )
        }
      />

      <SpaceKnowledgeModal
        open={knowledgeOpen}
        onClose={() => setKnowledgeOpen(false)}
        client={client}
        space={space}
        onChanged={async () => {
          await onRefreshSpace();
        }}
        onToast={showToast}
      />

      <SpaceSummaryModal
        open={summaryOpen}
        onClose={() => setSummaryOpen(false)}
        client={client}
        space={space}
        onChanged={async () => {
          await onRefreshSpace();
        }}
        onToast={showToast}
      />

      <SpaceSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        client={client}
        space={space}
        onChanged={async () => {
          await onRefreshSpace();
          onRefreshLists();
        }}
        onToast={showToast}
        onOpenSources={() => setSourcesOpen(true)}
      />

      {/* Goal Dialog */}
      <AndroidModal
        open={goalOpen}
        onClose={() => setGoalOpen(false)}
        title={tr(lang, 'Чего вы хотите достичь?')}
        width={480}
      >
        <div className="devx-sp-modal-col">
          <DevxField
            label={tr(lang, 'Цель')}
            value={goalDraft}
            onChange={setGoalDraft}
            multiline
            rows={3}
            placeholder={tr(lang, 'Например: сдать экзамен в июне')}
            autoFocus
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PillButton variant="ghost" onClick={() => setGoalOpen(false)}>
              {tr(lang, 'Отмена')}
            </PillButton>
            <PillButton
              variant="primary"
              disabled={!goalDraft.trim()}
              onClick={async () => {
                await client.call('notebook.update', { notebookId: space.id, goal: goalDraft.trim() });
                setGoalOpen(false);
                await onRefreshSpace();
                onRefreshLists();
                showToast(tr(lang, 'Цель обновлена'));
              }}
            >
              {tr(lang, 'Сохранить')}
            </PillButton>
          </div>
        </div>
      </AndroidModal>

      {/* Deadline Dialog */}
      <AndroidModal
        open={deadlineOpen}
        onClose={() => setDeadlineOpen(false)}
        title={tr(lang, 'Срок обучения')}
        width={420}
      >
        <div className="devx-sp-modal-col">
          <label className="devx-field-label">
            <span>{tr(lang, 'Дата цели')}</span>
            <input
              type="date"
              className="devx-input"
              value={deadlineDraft}
              onChange={(e) => setDeadlineDraft(e.target.value)}
            />
          </label>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            {space.deadline ? (
              <PillButton
                variant="danger"
                onClick={async () => {
                  await client.call('notebook.update', { notebookId: space.id, deadline: null });
                  setDeadlineOpen(false);
                  await onRefreshSpace();
                }}
              >
                {tr(lang, 'Убрать срок')}
              </PillButton>
            ) : (
              <span />
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <PillButton variant="ghost" onClick={() => setDeadlineOpen(false)}>
                {tr(lang, 'Отмена')}
              </PillButton>
              <PillButton
                variant="primary"
                onClick={async () => {
                  await client.call('notebook.update', {
                    notebookId: space.id,
                    deadline: deadlineDraft.trim() || null,
                  });
                  setDeadlineOpen(false);
                  await onRefreshSpace();
                }}
              >
                {tr(lang, 'Сохранить')}
              </PillButton>
            </div>
          </div>
        </div>
      </AndroidModal>

      {/* Cards Bulk Import Dialog */}
      <AndroidModal
        open={importCardsOpen}
        onClose={() => setImportCardsOpen(false)}
        title={tr(lang, 'Импорт флеш-карточек')}
        width={540}
      >
        <div className="devx-sp-modal-col">
          <DevxField
            label={tr(lang, 'Вставьте строки формата «Вопрос [TAB или ; или |] Ответ»')}
            value={importCardsText}
            onChange={setImportCardsText}
            multiline
            rows={8}
            placeholder={tr(lang, 'Термин 1\tОпределение 1\nВопрос 2; Ответ 2')}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PillButton variant="ghost" onClick={() => setImportCardsOpen(false)}>
              {tr(lang, 'Отмена')}
            </PillButton>
            <PillButton
              variant="primary"
              disabled={!importCardsText.trim()}
              onClick={() => void handleImportCardsBulk()}
            >
              {tr(lang, 'Импортировать')}
            </PillButton>
          </div>
        </div>
      </AndroidModal>

      {/* Delete Confirmation Dialog */}
      <AndroidModal
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        title={space.isNotebook ? tr(lang, 'Удалить блокнот?') : tr(lang, 'Удалить проект?')}
        width={420}
      >
        <div className="devx-sp-modal-col">
          <div style={{ fontSize: 14, color: 'var(--devx-text-secondary)', lineHeight: 1.5 }}>
            <b>{space.name}</b> — {tr(lang, 'будет перемещено в корзину (чаты останутся доступными).')}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PillButton variant="ghost" onClick={() => setDeleteConfirmOpen(false)}>
              {tr(lang, 'Отмена')}
            </PillButton>
            <PillButton variant="danger" onClick={() => void handleDeleteConfirm()}>
              <IconTrash size={14} />
              <span>{tr(lang, 'Удалить')}</span>
            </PillButton>
          </div>
        </div>
      </AndroidModal>

      {/* Past chat context menu (matches sidebar right-click menu) */}
      {chatMenu &&
        createPortal(
          <div className="devx-chat-menu-popup" style={{ left: chatMenu.x, top: chatMenu.y }}>
            <button
              type="button"
              className="devx-pop-menu-item"
              onClick={async () => {
                const target = chatMenu.chat;
                setChatMenu(null);
                try {
                  await client.call('chat.update', { chatId: target.id, pinned: !target.pinned });
                  onRefreshLists();
                  await onRefreshSpace();
                } catch (err: any) {
                  showToast(err?.message || tr(lang, 'Не удалось обновить чат'), 'error');
                }
              }}
            >
              <IconPin size={17} stroke={1.8} />
              <span>{chatMenu.chat.pinned ? tr(lang, 'Открепить') : tr(lang, 'Закрепить')}</span>
            </button>
            <button
              type="button"
              className="devx-pop-menu-item"
              onClick={() => {
                const target = chatMenu.chat;
                setChatMenu(null);
                setChatToRename({ chat: target, draft: target.title || '' });
              }}
            >
              <IconEdit size={17} stroke={1.8} />
              <span>{tr(lang, 'Переименовать')}</span>
            </button>
            <button
              type="button"
              className="devx-pop-menu-item"
              onClick={async () => {
                const target = chatMenu.chat;
                setChatMenu(null);
                try {
                  await client.call('chat.update', { chatId: target.id, archived: true });
                  onRefreshLists();
                  await onRefreshSpace();
                  showToast(tr(lang, 'Чат перемещён в архив'));
                } catch (err: any) {
                  showToast(err?.message || tr(lang, 'Не удалось архивировать чат'), 'error');
                }
              }}
            >
              <IconArchive size={17} stroke={1.8} />
              <span>{tr(lang, 'В архив')}</span>
            </button>
            <button
              type="button"
              className="devx-pop-menu-item"
              style={{ color: 'var(--devx-danger)' }}
              onClick={() => {
                const target = chatMenu.chat;
                setChatMenu(null);
                setChatToDelete(target);
              }}
            >
              <IconMessageOff size={17} stroke={1.8} />
              <span>{tr(lang, 'Удалить')}</span>
            </button>
          </div>,
          document.body,
        )}

      {/* Rename past chat modal */}
      <AndroidModal
        open={Boolean(chatToRename)}
        onClose={() => setChatToRename(null)}
        title={tr(lang, 'Переименовать')}
        width={420}
      >
        {chatToRename && (
          <div className="devx-sp-modal-col">
            <input
              type="text"
              autoFocus
              className="devx-input"
              value={chatToRename.draft}
              onChange={(e) => setChatToRename({ ...chatToRename, draft: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && chatToRename.draft.trim()) {
                  const target = chatToRename.chat;
                  const title = chatToRename.draft.trim();
                  setChatToRename(null);
                  void client
                    .call('chat.update', { chatId: target.id, title })
                    .then(() => {
                      onRefreshLists();
                      return onRefreshSpace();
                    })
                    .catch((err: any) => showToast(err?.message || tr(lang, 'Не удалось переименовать чат'), 'error'));
                }
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <PillButton variant="ghost" onClick={() => setChatToRename(null)}>
                {tr(lang, 'Отмена')}
              </PillButton>
              <PillButton
                variant="primary"
                disabled={!chatToRename.draft.trim()}
                onClick={async () => {
                  const target = chatToRename.chat;
                  const title = chatToRename.draft.trim();
                  setChatToRename(null);
                  try {
                    await client.call('chat.update', { chatId: target.id, title });
                    onRefreshLists();
                    await onRefreshSpace();
                  } catch (err: any) {
                    showToast(err?.message || tr(lang, 'Не удалось переименовать чат'), 'error');
                  }
                }}
              >
                {tr(lang, 'Сохранить')}
              </PillButton>
            </div>
          </div>
        )}
      </AndroidModal>

      {/* Delete past chat confirmation */}
      <AndroidModal
        open={Boolean(chatToDelete)}
        onClose={() => setChatToDelete(null)}
        title={tr(lang, 'Удалить чат?')}
        width={420}
      >
        {chatToDelete && (
          <div className="devx-sp-modal-col">
            <div style={{ fontSize: 14, color: 'var(--devx-text-secondary)', lineHeight: 1.5 }}>
              <b>{chatToDelete.title || tr(lang, 'Новый чат')}</b> — {tr(lang, 'чат будет перемещён в корзину.')}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <PillButton variant="ghost" onClick={() => setChatToDelete(null)}>
                {tr(lang, 'Отмена')}
              </PillButton>
              <PillButton
                variant="danger"
                onClick={async () => {
                  const target = chatToDelete;
                  setChatToDelete(null);
                  try {
                    await client.call('chat.delete', { chatId: target.id });
                    onRefreshLists();
                    await onRefreshSpace();
                    showToast(tr(lang, 'Чат удалён'));
                  } catch (err: any) {
                    showToast(err?.message || tr(lang, 'Не удалось удалить чат'), 'error');
                  }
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
