import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatEngine } from '../../src/serve/chat-engine.js';
import { ChatStore } from '../../src/serve/chat-store.js';
import { executeChatTool } from '../../src/serve/chat-tools.js';
import { NotebookStore } from '../../src/serve/notebook-store.js';
import { PersonalStore } from '../../src/serve/personal-store.js';
import {
  buildMentionsPrompt,
  buildNotebookPrompt,
  buildProjectPrompt,
  buildStudyTodayText,
  NOTEBOOK_STUDY_RULES,
} from '../../src/serve/system-prompt.js';

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

function makeStores() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-parity-'));
  tmpDirs.push(dir);
  const chatStore = new ChatStore(dir);
  const notebookStore = new NotebookStore(dir, chatStore);
  const personalStore = new PersonalStore(dir, chatStore, notebookStore);
  const engine = new ChatEngine({
    store: chatStore,
    notebookStore,
    personalStore,
    broadcast: () => {},
  });
  return { dir, chatStore, notebookStore, personalStore, engine };
}

describe('Prompt parity with devx-android', () => {
  it('buildNotebookPrompt includes sources summary, concept map, other chats, study rules, and Today', () => {
    const text = buildNotebookPrompt({
      name: 'Algorithms',
      study: true,
      goal: 'Master graph algorithms',
      sources: [
        { title: 'BFS.md', kind: 'text', summary: 'Breadth-first search notes' },
      ],
      chats: [{ title: 'Intro chat', snippet: 'Discussed queues and adjacency lists' }],
      useNotes: true,
      lessons: [
        { title: 'Graphs 101', status: 'done', note: 'Solid' },
        { title: 'BFS & DFS', status: 'doing' },
      ],
      concepts: [
        { id: 'c1', name: 'Graph', note: 'Vertices and edges' },
        { id: 'c2', name: 'BFS', note: 'Level-order traversal' },
      ],
      links: [{ fromId: 'c1', toId: 'c2', label: 'uses' }],
      deadline: '2026-12-20',
      cards: [
        {
          topic: 'BFS',
          srs: { dueAt: Date.now() - 1000, intervalDays: 1, easeFactor: 2.5, reps: 1, lapses: 2 },
        },
      ],
      studyLog: {},
      lastExam: { title: 'Midterm', correct: 8, total: 10, at: Date.now() },
      cheatsheet: 'O(V + E)',
    });

    expect(text).toContain('## This conversation is in the study notebook "Algorithms"');
    expect(text).toContain('The goal of the person: Master graph algorithms');
    expect(text).toContain('1. BFS.md (text): Breadth-first search notes');
    expect(text).toContain('source_edit');
    expect(text).toContain('source_remove');
    expect(text).toContain('library_use');
    expect(text).toContain('On the map now (2 concepts): Graph (Vertices and edges); BFS (Level-order traversal)');
    expect(text).toContain('Links: Graph -uses-> BFS');
    expect(text).toContain('### Other chats in this study notebook');
    expect(text).toContain('- Intro chat: Discussed queues and adjacency lists');
    expect(text).toContain('### The plan now (1 of 2 done)');
    expect(text).toContain('### Today');
    expect(text).toContain('Cards due now: 1 of 1.');
    expect(text).toContain('Weak spots: BFS (5).');
    expect(text).toContain('Last exam: Midterm, 8 of 10 (80%).');
    expect(NOTEBOOK_STUDY_RULES).toContain('Exam mode');
    expect(NOTEBOOK_STUDY_RULES).toContain('Weak spots');
    expect(NOTEBOOK_STUDY_RULES).toContain('A study sheet');
  });

  it('buildProjectPrompt & buildMentionsPrompt match Android structure', () => {
    const proj = buildProjectPrompt({
      name: 'Backend',
      description: 'API server',
      instructions: 'Use TypeScript',
      notes: '- [m1] Uses Vitest',
      summary: 'Overview text',
    });
    expect(proj).toContain('## Project: Backend');
    expect(proj).toContain('### Project knowledge base');
    expect(proj).toContain('- [m1] Uses Vitest');
    expect(proj).toContain('Searching past chats here looks at this project\'s chats first');

    const mentions = buildMentionsPrompt([
      {
        name: 'Physics',
        notebook: true,
        study: true,
        description: 'Mechanics',
        instructions: '',
        goal: 'Pass exam',
        sources: [{ title: 'Newton.pdf', kind: 'pdf', summary: 'Three laws' }],
        chats: [],
      },
    ]);
    expect(mentions).toContain('## Mentioned with @');
    expect(mentions).toContain('1. Newton.pdf (pdf): Three laws');
  });

  it('buildStudyTodayText formats overdue deadlines and zero-streak cleanly', () => {
    const now = Date.UTC(2026, 11, 8, 12, 0, 0);
    const out = buildStudyTodayText({
      lessons: [{ title: 'L1', status: 'todo' }],
      deadline: '2026-12-05',
      cards: [],
      studyLog: {},
      lastExam: null,
      now,
    });
    expect(out).toContain('passed 3 day(s) ago; 1 lesson(s) are left.');
    expect(out).toContain('Days in a row: 0 (nothing yet today).');
    expect(out).toContain('No exam has been given yet.');
  });

  it('buildLlmMessages strips devx-file blocks and limits older images to last 6 user turns', () => {
    const { chatStore, engine } = makeStores();
    const chat = chatStore.createChat({ title: 'Images test' });
    const imgBuf = Buffer.from('png');
    const { hash, size } = chatStore.saveBlob(imgBuf);

    const payload = (chatStore as any).readChatFile(chat.id);
    let parentId: string | null = null;
    let lastUserId = '';
    const now = Date.now();
    for (let i = 1; i <= 7; i++) {
      const attId = `att-${i}`;
      payload.attachments.push({
        schemaVersion: 1,
        type: 'Attachment',
        id: attId,
        kind: 'image',
        name: `img${i}.png`,
        mime: 'image/png',
        size,
        blobHash: hash,
        ownerKind: 'message',
        ownerId: `u-${i}`,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      });
      const uId = `u-${i}`;
      payload.messages.push({
        schemaVersion: 1,
        type: 'Message',
        id: uId,
        chatId: chat.id,
        parentId,
        role: 'user',
        content: `Turn ${i}\n\`\`\`devx-file\n{"name":"skip.txt"}\n\`\`\``,
        attachmentIds: [attId],
        status: 'complete',
        createdAt: now + i * 2,
        updatedAt: now + i * 2,
        deletedAt: null,
      });
      lastUserId = uId;
      const aId = `a-${i}`;
      payload.messages.push({
        schemaVersion: 1,
        type: 'Message',
        id: aId,
        chatId: chat.id,
        parentId: uId,
        role: 'assistant',
        content: `Reply ${i}`,
        attachmentIds: [],
        status: 'complete',
        createdAt: now + i * 2 + 1,
        updatedAt: now + i * 2 + 1,
        deletedAt: null,
      });
      parentId = aId;
    }
    (chatStore as any).writeChatFile(payload);

    const full = chatStore.getChatData(chat.id)!;
    const msgs = (engine as any).buildLlmMessages(full, lastUserId, 'SYS');
    const userMsgs = msgs.filter((m: any) => m.role === 'user');
    expect(userMsgs).toHaveLength(7);
    // First user message is outside last 6 -> image skipped and devx-file stripped
    expect(userMsgs[0].images).toBeUndefined();
    expect(userMsgs[0].content).toContain('[Attached earlier and not sent again: img1.png]');
    expect(userMsgs[0].content).not.toContain('devx-file');
    // Last 6 user messages keep their images
    expect(userMsgs[1].images).toHaveLength(1);
    expect(userMsgs[6].images).toHaveLength(1);
  });

  it('executeChatTool supports source_edit, source_remove, study_exam, study_today, library_use, and space_create', async () => {
    const { chatStore, notebookStore, personalStore } = makeStores();
    const chat = chatStore.createChat({ title: 'Free chat' });
    const broadcasts: any[] = [];

    const createRes = await executeChatTool(
      'space_create',
      { kind: 'study', name: 'Rust Study', goal: 'Learn ownership' },
      {
        chatId: chat.id,
        spaceId: null,
        spaceKind: null,
        terminalEnabled: false,
        chatStore,
        notebookStore,
        personalStore,
        broadcast: (e) => broadcasts.push(e),
      },
    );
    expect(createRes).toContain('Created study notebook "Rust Study"');
    const updatedChat = chatStore.getChatData(chat.id)!.chat;
    const nbId = updatedChat.spaceId!;
    expect(updatedChat.spaceKind).toBe('study');

    const nbCtx = {
      chatId: chat.id,
      spaceId: nbId,
      spaceKind: 'study',
      terminalEnabled: false,
      chatStore,
      notebookStore,
      personalStore,
      broadcast: (e: any) => broadcasts.push(e),
    };

    await executeChatTool('source_add_text', { title: 'Note A', text: 'Borrow checker' }, nbCtx);
    const editRes = await executeChatTool('source_edit', { name: '1', title: 'Note B', text: 'Lifetimes' }, nbCtx);
    expect(editRes).toBe('Updated source "Note B".');
    expect(notebookStore.listSources(nbId)[0].title).toBe('Note B');

    const examRes = await executeChatTool(
      'study_exam',
      {
        title: 'Quiz 1',
        correct: 4,
        total: 5,
        mistakes: [{ question: 'What is &mut T?', answer: 'Exclusive mutable ref', topic: 'Borrowing' }],
      },
      nbCtx,
    );
    expect(examRes).toContain('Recorded exam "Quiz 1": 4 of 5 (80%). Created 1 review card(s) from mistakes.');

    const todayRes = await executeChatTool('study_today', {}, nbCtx);
    expect(todayRes).toContain('Cards due now: 1 of 1.');
    expect(todayRes).toContain('Last exam: Quiz 1, 4 of 5 (80%).');

    const libFile = personalStore.uploadLibraryFile({
      name: 'cheatsheet.txt',
      mime: 'text/plain',
      dataBase64: Buffer.from('let x = 1;').toString('base64'),
    });
    const useRes = await executeChatTool('library_use', { id: libFile.id }, nbCtx);
    expect(useRes).toBe('Added "cheatsheet.txt" from the library to this notebook.');
    expect(notebookStore.listSources(nbId).some((s) => s.title === 'cheatsheet.txt')).toBe(true);

    const rmRes = await executeChatTool('source_remove', { name: 'Note B' }, nbCtx);
    expect(rmRes).toBe('Removed source "Note B".');
    expect(notebookStore.listSources(nbId).some((s) => s.title === 'Note B')).toBe(false);
  });
});
