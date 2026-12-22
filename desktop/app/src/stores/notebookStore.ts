import { create } from 'zustand';
import type { ModelRef } from './chatStore';

export type NotebookKind = 'study' | 'ideas';
export type SrsRating = 'again' | 'hard' | 'good' | 'easy';

export interface StudyLesson {
  id: string;
  title: string;
  status: 'todo' | 'doing' | 'done';
  note?: string;
}

export interface StudyExamRecord {
  title: string;
  correct: number;
  total: number;
  at: number;
}

export interface NotebookRecord {
  id: string;
  kind: NotebookKind;
  name: string;
  description: string;
  instructions: string;
  goal: string;
  look: { icon: string; color: string };
  useNotes?: boolean;
  defaultModel: ModelRef | null;
  reasoningEffort?: string | null;
  cheatsheet: string;
  summary?: string;
  summaryAt?: number;
  deadline?: string | null;
  lessons?: StudyLesson[];
  studyLog?: Record<string, number>;
  lastExam?: StudyExamRecord | null;
  pinned: boolean;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface NotebookListItem extends NotebookRecord {
  sourceCount: number;
  cardCount: number;
  dueCount: number;
}

export interface SourceRecord {
  id: string;
  spaceKind: NotebookKind | 'project';
  spaceId: string;
  kind: 'text' | 'web' | 'file' | 'image' | 'pdf' | 'video';
  title: string;
  mime: string;
  size: number;
  url: string | null;
  blobHash: string | null;
  enabled: boolean;
  summary: string;
  createdAt: number;
  updatedAt: number;
}

export interface SpaceMemoryNote {
  id: string;
  shortId: string;
  scope: 'person' | 'project' | 'notebook';
  spaceId: string | null;
  text: string;
  expiresAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface FlashcardSrs {
  algorithm: 'sm2';
  dueAt: number;
  intervalDays: number;
  easeFactor: number;
  reps: number;
  lapses: number;
  lastReviewedAt: number | null;
  lastRating: SrsRating | null;
}

export interface FlashcardRecord {
  id: string;
  notebookId: string;
  front: string;
  back: string;
  topic: string;
  blobHash?: string | null;
  imageMime?: string | null;
  srs: FlashcardSrs;
  createdAt: number;
  updatedAt: number;
}

export interface ConceptNode {
  id: string;
  name: string;
  note: string;
}

export interface ConceptLink {
  fromId: string;
  toId: string;
  label: string;
}

export interface ConceptMapRecord {
  id: string;
  notebookId: string;
  concepts: ConceptNode[];
  links: ConceptLink[];
  updatedAt: number;
}

export interface NotebookFullData {
  notebook: NotebookRecord;
  sources: SourceRecord[];
  cards: FlashcardRecord[];
  conceptMap: ConceptMapRecord;
  dueCount: number;
  memoryNotes?: SpaceMemoryNote[];
}

interface NotebookStoreState {
  notebooks: NotebookListItem[];
  activeNotebookId: string | null;
  activeData: NotebookFullData | null;
  loading: boolean;
  error: string | null;

  setNotebooks: (notebooks: NotebookListItem[]) => void;
  setActiveData: (data: NotebookFullData | null) => void;
  clearActiveNotebook: () => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
}

export const useNotebookStore = create<NotebookStoreState>((set) => ({
  notebooks: [],
  activeNotebookId: null,
  activeData: null,
  loading: false,
  error: null,

  setNotebooks: (notebooks) => set({ notebooks }),
  setActiveData: (activeData) =>
    set({
      activeData,
      activeNotebookId: activeData ? activeData.notebook.id : null,
      loading: false,
      error: null,
    }),
  clearActiveNotebook: () =>
    set({ activeNotebookId: null, activeData: null, loading: false, error: null }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),
}));
