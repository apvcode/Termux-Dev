import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { LLMProvider, LLMRequest } from '../../src/core/types.js';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-nb-test-'));
process.env.DEVX_SESSIONS_DIR = path.join(work, 'sessions');
process.env.DEVX_CONFIG_PATH = path.join(work, 'config.json');
process.env.DEVX_MCP_PATH = path.join(work, 'mcp.json');

import { RemoteStore } from '../../src/remote/store.js';
import { CoreClient } from '../../src/serve/client.js';
import { applySm2Review, createInitialSrs } from '../../src/serve/notebook-store.js';
import { CoreServer } from '../../src/serve/server.js';

const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
});

beforeAll(() => {
  fs.writeFileSync(
    process.env.DEVX_CONFIG_PATH!,
    JSON.stringify({
      provider: 'fake',
      model: 'm1',
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: 'k',
      maxContextTokens: 50000,
    }),
  );
});

const until = async (check: () => boolean, ms = 3000) => {
  for (let i = 0; i < ms / 20 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
};

function makeDevxDir() {
  const dir = fs.mkdtempSync(path.join(work, 'devx-'));
  fs.chmodSync(dir, 0o700);
  return dir;
}

describe('CoreServer Stage 5b Notebooks, Sources, Flashcards SM-2 & Concept Map', () => {
  it('computes SM-2 SRS intervals for good, easy, hard, again', () => {
    const t0 = 1_700_000_000_000;
    const s0 = createInitialSrs(t0);

    // good: 1 -> 6 -> round(6 * 2.5) = 15
    const g1 = applySm2Review(s0, 'good', t0);
    expect(g1.reps).toBe(1);
    expect(g1.intervalDays).toBe(1);
    expect(g1.dueAt).toBe(t0 + 86_400_000);

    const g2 = applySm2Review(g1, 'good', t0);
    expect(g2.reps).toBe(2);
    expect(g2.intervalDays).toBe(6);

    const g3 = applySm2Review(g2, 'good', t0);
    expect(g3.reps).toBe(3);
    expect(g3.intervalDays).toBe(15);

    // easy on first review -> 4 days and higher easeFactor
    const e1 = applySm2Review(s0, 'easy', t0);
    expect(e1.intervalDays).toBe(4);
    expect(e1.easeFactor).toBeGreaterThan(2.5);

    // hard -> interval 1 day, lower easeFactor
    const h1 = applySm2Review(s0, 'hard', t0);
    expect(h1.intervalDays).toBe(1);
    expect(h1.easeFactor).toBeLessThan(2.5);

    // again -> resets reps, increments lapses, interval 0 (10m)
    const a1 = applySm2Review(g2, 'again', t0);
    expect(a1.reps).toBe(0);
    expect(a1.lapses).toBe(1);
    expect(a1.intervalDays).toBe(0);
    expect(a1.dueAt).toBe(t0 + 10 * 60 * 1000);
  });

  it('handles notebook CRUD, sources, SM-2 card reviews, AI generation, and chat source isolation', async () => {
    const capturedChatReqs: LLMRequest[] = [];
    const mockProvider: LLMProvider = {
      id: 'nb-mock',
      async chat(req) {
        const sys = req.messages.find((m) => m.role === 'system')?.content || '';
        if (!sys) {
          return { content: 'BFS Discussion' };
        }
        if (sys.includes('You create concise study flashcards')) {
          return {
            content:
              '```json\n[{"front":"What is BFS?","back":"Breadth-first search using a queue","topic":"Graphs"},{"front":"What is DFS?","back":"Depth-first search using a stack/recursion","topic":"Graphs"}]\n```',
          };
        }
        if (sys.includes('You extract a concept map')) {
          return {
            content: JSON.stringify({
              concepts: [
                { id: 'c1', name: 'Graph', note: 'Vertices and edges' },
                { id: 'c2', name: 'BFS', note: 'Shortest path in unweighted graph' },
              ],
              links: [{ fromId: 'c1', toId: 'c2', label: 'traversed by' }],
            }),
          };
        }
        capturedChatReqs.push(req);
        return { content: 'Notebook chat answer' };
      },
    };

    const devxDir = makeDevxDir();
    const server = new CoreServer({
      devxDir,
      store: new RemoteStore(path.join(devxDir, 'remote')),
      port: 0,
      withControl: false,
      chatProviderFactory: () => mockProvider,
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const events: any[] = [];
    const client = await CoreClient.connect({ info, clientType: 'desktop', name: 'TestUI' });
    client.onGlobal = (ev) => events.push(ev);
    closers.push(() => client.close());

    // Create notebook
    const { notebook } = await client.call<{ notebook: any }>('notebook.create', {
      kind: 'study',
      name: 'Algorithms',
      goal: 'Pass exam',
      instructions: 'Be concise and Socratic.',
      look: { color: '#8b5cf6' },
    });
    const nbId = notebook.id;

    // Add text source and file source
    const src1Res = await client.call<{ source: any }>('notebook.source.add', {
      notebookId: nbId,
      kind: 'text',
      title: 'BFS Notes',
      text: 'BFS explores neighbors layer by layer using a FIFO queue.',
    });
    const src2Res = await client.call<{ source: any }>('notebook.source.add', {
      notebookId: nbId,
      kind: 'file',
      title: 'secret-disabled.txt',
      mime: 'text/plain',
      dataBase64: Buffer.from('DISABLED_SOURCE_MARKER').toString('base64'),
    });

    // Read source text back
    const readRes = await client.call<{ text: string }>('notebook.source.read', {
      notebookId: nbId,
      sourceId: src1Res.source.id,
    });
    expect(readRes.text).toContain('FIFO queue');

    // Disable second source
    await client.call('notebook.source.toggle', {
      notebookId: nbId,
      sourceId: src2Res.source.id,
      enabled: false,
    });

    // AI generate flashcards + review one card
    const genCardsRes = await client.call<{ cards: any[] }>('notebook.cards.generate', {
      notebookId: nbId,
      count: 2,
    });
    expect(genCardsRes.cards).toHaveLength(2);
    expect(genCardsRes.cards[0].front).toBe('What is BFS?');

    const reviewed = await client.call<{ card: any }>('notebook.cards.review', {
      notebookId: nbId,
      cardId: genCardsRes.cards[0].id,
      rating: 'good',
    });
    expect(reviewed.card.srs.reps).toBe(1);
    expect(reviewed.card.srs.intervalDays).toBe(1);

    // AI generate concept map
    const mapRes = await client.call<{ conceptMap: any }>('notebook.map.generate', {
      notebookId: nbId,
    });
    expect(mapRes.conceptMap.concepts).toHaveLength(2);
    expect(mapRes.conceptMap.links).toHaveLength(1);
    expect(mapRes.conceptMap.links[0].label).toBe('traversed by');

    // Start chat linked to notebook -> verifies only enabled source is injected
    const chatRes = await client.call<{ chat: any }>('chat.create', { notebookId: nbId });
    expect(chatRes.chat.spaceKind).toBe('study');
    expect(chatRes.chat.spaceId).toBe(nbId);

    await client.call('chat.send', { chatId: chatRes.chat.id, text: 'Explain BFS' });
    await until(() =>
      events.some((e) => e.e === 'chat.stream' && e.chatId === chatRes.chat.id && e.kind === 'done'),
    );

    expect(capturedChatReqs).toHaveLength(1);
    const sysPrompt = capturedChatReqs[0].messages.find((m) => m.role === 'system')?.content || '';
    expect(sysPrompt).toContain('Be concise and Socratic.');
    expect(sysPrompt).toContain('BFS explores neighbors layer by layer');
    expect(sysPrompt).not.toContain('DISABLED_SOURCE_MARKER');

    // Project workspace parity: project.get returns sources & space memory notes and injects enabled sources into chat
    const { project } = await client.call<{ project: any }>('project.create', {
      name: 'Backend Rewrite',
      description: 'Unified space UI & API',
      instructions: 'Prefer modular TypeScript.',
    });
    const projSrc = await client.call<{ source: any }>('notebook.source.add', {
      notebookId: project.id,
      kind: 'text',
      title: 'Architecture Spec',
      text: 'All spaces share the UnifiedSpacePage layout and 2 GiB chunked source uploads.',
    });
    const { note } = await client.call<{ note: any }>('memory.create', {
      scope: 'project',
      spaceId: project.id,
      text: 'Primary API server listens over Unix socket.',
    });
    const projFull = await client.call<{ project: any; sources: any[]; memoryNotes: any[] }>('project.get', {
      projectId: project.id,
    });
    expect(projFull.project.id).toBe(project.id);
    expect(projFull.sources).toHaveLength(1);
    expect(projFull.sources[0].id).toBe(projSrc.source.id);
    expect(projFull.memoryNotes).toHaveLength(1);
    expect(projFull.memoryNotes[0].id).toBe(note.id);

    const projChat = await client.call<{ chat: any }>('chat.create', { projectId: project.id });
    await client.call('chat.send', { chatId: projChat.chat.id, text: 'Summarize the spec' });
    await until(() =>
      events.some((e) => e.e === 'chat.stream' && e.chatId === projChat.chat.id && e.kind === 'done'),
    );
    expect(capturedChatReqs).toHaveLength(2);
    const projSys = capturedChatReqs[1].messages.find((m) => m.role === 'system')?.content || '';
    expect(projSys).toContain('Prefer modular TypeScript.');
    expect(projSys).toContain('UnifiedSpacePage layout');
  });
});
