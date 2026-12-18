import fs from 'fs';
import os from 'os';
import path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { LLMProvider, LLMRequest, LLMResponse, LLMStreamChunk } from '../src/core/types.js';
import { SessionManager } from '../src/core/session.js';
import { searchSessionHistoryTool } from '../src/tools/compacted-history.js';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-compact-'));
process.env.DEVX_SESSIONS_DIR = path.join(work, 'sessions');
process.env.DEVX_CONFIG_PATH = path.join(work, 'config.json');
process.env.DEVX_REMOTE_DIR = path.join(work, 'remote');

const usage = { promptTokens: 100, completionTokens: 20, totalTokens: 120, cost: 0.001 };

function scripted(steps: Array<(req: LLMRequest) => LLMResponse | Promise<LLMResponse>>): LLMProvider {
  let i = 0;
  return {
    id: 'fake',
    async chat(req) {
      return steps[Math.min(i++, steps.length - 1)](req);
    },
    async *chatStream(req): AsyncGenerator<LLMStreamChunk, LLMResponse, unknown> {
      const res = await steps[Math.min(i++, steps.length - 1)](req);
      if (res.content) {
        for (const part of res.content.match(/.{1,8}/g) ?? []) {
          if (req.signal?.aborted) break;
          yield { type: 'content_delta', delta: part };
        }
      }
      yield { type: 'done', response: res };
      return res;
    },
  };
}

beforeAll(() => {
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(
    process.env.DEVX_CONFIG_PATH!,
    JSON.stringify({
      provider: 'fake',
      model: 'fake-model',
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: 'k',
      maxContextTokens: 50000,
    }),
  );
});

describe('search_session_history tool', () => {
  it('searches across multiple compactions including user, assistant, and tool actions', async () => {
    SessionManager.activeId = 'sess_test_multi';
    SessionManager.activeArchive = [
      {
        at: 1000,
        summary: 'First compaction summary about auth parser',
        before: 12000,
        after: 800,
        count: 3,
        seconds: 2,
        messages: [
          { role: 'user', content: 'Fix the JWT parser in auth.ts' },
          {
            role: 'assistant',
            content: 'Checking auth.ts now.',
            tool_calls: [{ id: 'tc1', name: 'read_file', arguments: { path: 'src/auth.ts' } }],
          },
          { role: 'tool', tool_call_id: 'tc1', name: 'read_file', content: 'export function parseJwt() { return null; }' },
          { role: 'assistant', content: 'Fixed parseJwt to decode base64url.' },
        ],
      },
      {
        at: 2000,
        summary: 'Second compaction summary about sqlite migration',
        before: 15000,
        after: 900,
        count: 2,
        seconds: 3,
        messages: [
          { role: 'user', content: 'Now add column compaction_id to sqlite schema' },
          { role: 'assistant', content: 'Added compaction_id column in db/schema.sql.' },
        ],
      },
    ];

    const overview = await searchSessionHistoryTool.execute({});
    expect(overview).toContain('Compaction #1');
    expect(overview).toContain('Compaction #2');

    const jwtHit = await searchSessionHistoryTool.execute({ query: 'parseJwt' });
    expect(jwtHit).toContain('[compaction #1]');
    expect(jwtHit).toContain('parseJwt');

    const sqlHit = await searchSessionHistoryTool.execute({ query: 'compaction_id' });
    expect(sqlHit).toContain('[compaction #2]');
    expect(sqlHit).toContain('db/schema.sql');

    const range = await searchSessionHistoryTool.execute({ from: 2, count: 4 });
    expect(range).toContain('Compaction #1');
    expect(range).toContain('Compaction #2');
    expect(range).toContain('#2 [compaction #1] tool(read_file)');
    expect(range).toContain('#4 [compaction #2] user');
  });
});

describe('SessionRuntime streaming compaction, archive, and cancel', () => {
  it('streams compaction events, archives pre-compaction messages, and avoids duplicating compact cards in snapshot', async () => {
    const { SessionRuntime } = await import('../src/remote/runtime.js');
    const events: any[] = [];
    const cwd = fs.mkdtempSync(path.join(work, 'proj-'));

    const provider = scripted([
      () => ({ content: 'First answer about alpha.', usage }),
      () => ({ content: 'Summary of alpha conversation.', usage }),
    ]);

    const rt = new SessionRuntime({
      cwd,
      emit: (e) => events.push(e),
      rpc: async () => 'none',
      providerFactory: () => provider,
    });
    await rt.init();

    await rt.send('Tell me about alpha');
    const waitTurn = async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 4000) {
        if (events.some((e) => e.e === 'turn_end')) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error('timeout waiting for turn_end');
    };
    await waitTurn();

    const res = await rt.compact();
    expect(res.ok).toBe(true);

    expect(events.some((e) => e.e === 'compact_start')).toBe(true);
    expect(events.some((e) => e.e === 'compact_delta')).toBe(true);
    const compactEv = events.find((e) => e.e === 'compact');
    expect(compactEv).toBeDefined();
    expect(compactEv.summary).toBe('Summary of alpha conversation.');
    expect(compactEv.before).toBeGreaterThan(0);
    expect(compactEv.after).toBeGreaterThan(0);
    expect(compactEv.originals.length).toBeGreaterThanOrEqual(2);

    const snap = rt.snapshot();
    const compactCards = snap.items.filter((it: any) => it.k === 'compact');
    expect(compactCards).toHaveLength(1);
    expect(compactCards[0].text).toBe('Summary of alpha conversation.');
    expect(snap.items.some((it: any) => it.k === 'user' && it.archived && it.text === 'Tell me about alpha')).toBe(true);
    expect(snap.items.some((it: any) => it.k === 'assistant' && it.archived && it.text === 'First answer about alpha.')).toBe(true);
  });

  it('cancels an in-flight compaction cleanly via cancelCompact', async () => {
    const { SessionRuntime } = await import('../src/remote/runtime.js');
    const events: any[] = [];
    const cwd = fs.mkdtempSync(path.join(work, 'proj-cancel-'));

    const provider = scripted([
      () => ({ content: 'Initial reply.', usage }),
      async (req) => {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 2000);
          req.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve();
          });
        });
        return { content: 'Should not finish', usage };
      },
    ]);

    const rt = new SessionRuntime({
      cwd,
      emit: (e) => events.push(e),
      rpc: async () => 'none',
      providerFactory: () => provider,
    });
    await rt.init();
    await rt.send('Hello');
    const t0 = Date.now();
    while (!events.some((e) => e.e === 'turn_end') && Date.now() - t0 < 4000) {
      await new Promise((r) => setTimeout(r, 10));
    }

    const compactPromise = rt.compact();
    while (!events.some((e) => e.e === 'compact_start') && Date.now() - t0 < 4000) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const cancelled = rt.cancelCompact();
    expect(cancelled.ok).toBe(true);
    const res = await compactPromise;
    expect(res.ok).toBe(false);
    expect(res.cancelled).toBe(true);
    expect(events.some((e) => e.e === 'compact_cancelled')).toBe(true);
  });
});
