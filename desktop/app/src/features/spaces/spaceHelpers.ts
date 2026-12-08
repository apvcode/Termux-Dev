import type { DesktopCoreClient } from '../../api/coreClient';
import { trStatic } from '../../i18n';
import type { ChatListItem, ModelRef, ProjectRecord } from '../../stores/chatStore';
import type {
  ConceptLink,
  ConceptNode,
  FlashcardRecord,
  NotebookKind,
  NotebookRecord,
  SourceRecord,
  SpaceMemoryNote,
  StudyExamRecord,
  StudyLesson,
} from '../../stores/notebookStore';
import { filesToDraftAttachments, uploadBlobChunked } from '../chat/attachments';

export type SpaceKind = NotebookKind | 'project';

export interface UnifiedSpace {
  isNotebook: boolean;
  id: string;
  kind: SpaceKind;
  name: string;
  description: string;
  instructions: string;
  goal: string;
  look: { icon: string; color: string };
  useNotes: boolean;
  defaultModel: ModelRef | null;
  reasoningEffort: string;
  cheatsheet: string;
  summary: string;
  summaryAt: number;
  deadline: string;
  lessons: StudyLesson[];
  studyLog: Record<string, number>;
  lastExam: StudyExamRecord | null;
  pinned: boolean;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  sources: SourceRecord[];
  cards: FlashcardRecord[];
  dueCount: number;
  concepts: ConceptNode[];
  links: ConceptLink[];
  memoryNotes: SpaceMemoryNote[];
}

export function normalizeSpaceFromNotebook(
  nb: NotebookRecord,
  sources: SourceRecord[],
  cards: FlashcardRecord[],
  dueCount: number,
  concepts: ConceptNode[],
  links: ConceptLink[],
  memoryNotes: SpaceMemoryNote[],
): UnifiedSpace {
  return {
    isNotebook: true,
    id: nb.id,
    kind: nb.kind,
    name: nb.name,
    description: nb.description || '',
    instructions: nb.instructions || '',
    goal: nb.goal || '',
    look: {
      icon: nb.look?.icon || (nb.kind === 'ideas' ? 'bulb' : 'book'),
      color: nb.look?.color || (nb.kind === 'ideas' ? '#e8a05c' : '#6c9be8'),
    },
    useNotes: nb.useNotes !== false,
    defaultModel: nb.defaultModel ?? null,
    reasoningEffort: nb.reasoningEffort || '',
    cheatsheet: nb.cheatsheet || '',
    summary: nb.summary || '',
    summaryAt: nb.summaryAt || 0,
    deadline: nb.deadline || '',
    lessons: nb.lessons || [],
    studyLog: nb.studyLog || {},
    lastExam: nb.lastExam ?? null,
    pinned: Boolean(nb.pinned),
    archived: Boolean(nb.archived),
    createdAt: nb.createdAt || 0,
    updatedAt: nb.updatedAt || 0,
    sources,
    cards,
    dueCount,
    concepts,
    links,
    memoryNotes,
  };
}

export function normalizeSpaceFromProject(
  proj: ProjectRecord,
  sources: SourceRecord[],
  memoryNotes: SpaceMemoryNote[],
): UnifiedSpace {
  return {
    isNotebook: false,
    id: proj.id,
    kind: 'project',
    name: proj.name,
    description: proj.description || '',
    instructions: proj.instructions || '',
    goal: '',
    look: {
      icon: proj.look?.icon || 'folder',
      color: proj.look?.color || '#3b82f6',
    },
    useNotes: proj.useNotes !== false,
    defaultModel: proj.defaultModel ?? null,
    reasoningEffort: proj.reasoningEffort || '',
    cheatsheet: proj.cheatsheet || '',
    summary: proj.summary || '',
    summaryAt: proj.summaryAt || 0,
    deadline: '',
    lessons: [],
    studyLog: {},
    lastExam: null,
    pinned: Boolean(proj.pinned),
    archived: Boolean(proj.archived),
    createdAt: proj.createdAt || 0,
    updatedAt: proj.updatedAt || 0,
    sources,
    cards: [],
    dueCount: 0,
    concepts: [],
    links: [],
    memoryNotes,
  };
}

export function resolveTintColor(rawColor: string | undefined, fallback = '#6c9be8'): string {
  const c = (rawColor || '').trim().toLowerCase();
  if (!c || c === '#e6e6e6' || c === '#ffffff') return '#8fa3d9';
  return rawColor || fallback;
}

export function todayKey(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function dayShortLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(y, m - 1, d);
  return (
    [trStatic('Вс'), trStatic('Пн'), trStatic('Вт'), trStatic('Ср'), trStatic('Чт'), trStatic('Пт'), trStatic('Сб')][
      dt.getDay()
    ] || ''
  );
}

export function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function calcStreak(studyLog: Record<string, number> | undefined): number {
  if (!studyLog) return 0;
  let streak = 0;
  const startOffset = (studyLog[todayKey(0)] || 0) > 0 ? 0 : 1;
  for (let i = startOffset; i < 60; i++) {
    if ((studyLog[todayKey(i)] || 0) > 0) streak += 1;
    else break;
  }
  return streak;
}

export function calcHeatmap28(studyLog: Record<string, number> | undefined): Array<{ key: string; minutes: number }> {
  const out: Array<{ key: string; minutes: number }> = [];
  for (let i = 27; i >= 0; i--) {
    const key = todayKey(i);
    out.push({ key, minutes: Number(studyLog?.[key] || 0) });
  }
  return out;
}

export function calcPace(
  deadline: string,
  remainingLessons: number,
): { daysLeft: number; overdue: boolean; perDay: number } | null {
  if (!deadline || !deadline.trim()) return null;
  const ts = Date.parse(`${deadline.trim()}T23:59:59`);
  if (!Number.isFinite(ts)) return null;
  const now = Date.now();
  const diffDays = Math.ceil((ts - now) / 86_400_000);
  if (diffDays < 0) return { daysLeft: diffDays, overdue: true, perDay: remainingLessons };
  const divisor = Math.max(1, diffDays + 1);
  return {
    daysLeft: diffDays,
    overdue: false,
    perDay: remainingLessons > 0 ? remainingLessons / divisor : 0,
  };
}

export function formatRelativeAge(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return trStatic('сейчас');
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return trStatic('{0} м', mins);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return trStatic('{0} ч', hours);
  const days = Math.floor(hours / 24);
  if (days < 30) return trStatic('{0} д', days);
  return new Date(ts).toLocaleDateString();
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function filterAndSortSpaceChats(chats: ChatListItem[], spaceId: string, query: string): ChatListItem[] {
  const q = query.trim().toLowerCase();
  return chats
    .filter((c) => c.spaceId === spaceId)
    .filter((c) => !q || (c.title || '').toLowerCase().includes(q) || (c.preview || '').toLowerCase().includes(q))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
}

export async function uploadFilesToSpaceSources(
  client: DesktopCoreClient,
  spaceId: string,
  files: FileList | File[],
): Promise<number> {
  const arr = Array.from(files);
  let count = 0;
  for (const file of arr) {
    if (file.size > 8 * 1024 * 1024) {
      const saved = await uploadBlobChunked(client, file);
      await client.call('notebook.source.add', {
        notebookId: spaceId,
        kind: 'file',
        title: file.name || 'file',
        mime: file.type || 'application/octet-stream',
        blobHash: saved.hash,
        summarize: true,
      });
      count += 1;
    } else {
      const drafts = await filesToDraftAttachments([file]);
      for (const d of drafts) {
        await client.call('notebook.source.add', {
          notebookId: spaceId,
          kind: 'file',
          title: d.name,
          mime: d.mime,
          dataBase64: d.dataBase64,
          summarize: true,
        });
        count += 1;
      }
    }
  }
  return count;
}
