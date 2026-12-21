import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it, afterEach } from 'vitest';
import { SubagentManager } from '../src/core/orchestrator.js';
import type { LLMProvider } from '../src/core/types.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-sub-surv-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

function makeSlowPartialProvider(opts: {
  partialText: string;
  finalText: string;
  onSecondTurn?: (messages: any[]) => void;
}): LLMProvider {
  let call = 0;
  return {
    id: 'mock',
    async chat(req) {
      call++;
      opts.onSecondTurn?.(req.messages);
      return { content: opts.finalText };
    },
    async *chatStream(req) {
      call++;
      if (call === 1) {
        yield { type: 'reasoning_delta', delta: 'Inspecting project structure' };
        yield { type: 'content_delta', delta: opts.partialText };
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 10_000);
          req.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            resolve();
          }, { once: true });
        });
        return { content: opts.partialText };
      }
      opts.onSecondTurn?.(req.messages);
      yield { type: 'content_delta', delta: opts.finalText };
      yield { type: 'done', response: { content: opts.finalText } };
      return { content: opts.finalText };
    },
  };
}

describe('SubagentManager survival & persistence', () => {
  it('preserves partial progress on stop() and resumes with preserved history via send()', async () => {
    const persistDir = makeTempDir();
    let seenSecondMessages: any[] = [];
    const sharedProvider = makeSlowPartialProvider({
      partialText: 'Found 3 wind SFX ideas so far',
      finalText: 'Completed all 5 wind SFX ideas.',
      onSecondTurn: (msgs) => { seenSecondMessages = msgs; },
    });
    const manager = new SubagentManager({
      sessionId: 'sess-stop-test',
      persist: true,
      persistDir,
      getCwd: () => persistDir,
      getConfig: () => ({ provider: 'mock', model: 'mock-1', apiKey: 'x', baseUrl: '' }),
      getGuard: () => ({ check: () => false, askUser: async () => true }),
      getWorkerTools: () => [],
      providerFactory: () => sharedProvider,
    });

    const sub = manager.spawn({ role: 'SFX Researcher', prompt: 'Find wind SFX ideas' });
    // Wait until partial text arrives
    for (let i = 0; i < 40; i++) {
      const cur = manager.inspect(sub.id);
      if (cur?.liveSnippet.includes('Found 3 wind')) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    const res = manager.stop(sub.id);
    expect(res.stopped).toEqual([sub.id]);

    const afterStop = manager.inspect(sub.id)!;
    expect(afterStop.status).toBe('stopped');
    expect(afterStop.summary).toContain('Interrupted — partial progress preserved');
    expect(afterStop.summary).toContain('Found 3 wind SFX ideas so far');

    // Resume via send()
    await manager.send(sub.id, 'Please finish the remaining 2 ideas');
    const waited = await manager.wait([sub.id], 'all');
    expect(waited[0].status).toBe('completed');
    expect(waited[0].summary).toContain('Completed all 5 wind SFX ideas.');
    expect(seenSecondMessages.some((m) => String(m.content).includes('Find wind SFX ideas'))).toBe(true);
    expect(seenSecondMessages.some((m) => String(m.content).includes('Please finish the remaining 2 ideas'))).toBe(true);
  });

  it('persists across shutdown() and restores interrupted subagents as resumable, then clear() deletes file', async () => {
    const persistDir = makeTempDir();
    const sessionId = 'sess-restart-test';

    const m1 = new SubagentManager({
      sessionId,
      persist: true,
      persistDir,
      getCwd: () => persistDir,
      getConfig: () => ({ provider: 'mock', model: 'mock-1', apiKey: 'x', baseUrl: '' }),
      getGuard: () => ({ check: () => false, askUser: async () => true }),
      getWorkerTools: () => [],
      providerFactory: () =>
        makeSlowPartialProvider({
          partialText: 'Halfway done with animation plan',
          finalText: 'Done!',
        }),
    });

    const sub = m1.spawn({ role: 'Animator', prompt: 'Design animation plan' });
    for (let i = 0; i < 40; i++) {
      const cur = m1.inspect(sub.id);
      if (cur?.liveSnippet.includes('Halfway done')) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    m1.shutdown();
    const persistFile = path.join(persistDir, `${sessionId}.json`);
    expect(fs.existsSync(persistFile)).toBe(true);

    const m2 = new SubagentManager({
      sessionId,
      persist: true,
      persistDir,
      getCwd: () => persistDir,
      getConfig: () => ({ provider: 'mock', model: 'mock-1', apiKey: 'x', baseUrl: '' }),
      getGuard: () => ({ check: () => false, askUser: async () => true }),
      getWorkerTools: () => [],
    });

    const restored = m2.inspect(sub.id)!;
    expect(restored).toBeTruthy();
    expect(restored.status).toBe('stopped');
    expect(restored.summary).toContain('Halfway done with animation plan');
    expect(restored.currentAction).toBe('Interrupted (resumable)');

    // New subagent IDs must not collide with restored IDs
    const next = m2.spawn({ role: 'Reviewer', prompt: 'Review plan' });
    expect(next.id).not.toBe(sub.id);

    await m2.clear();
    expect(fs.existsSync(persistFile)).toBe(false);
  });
});
