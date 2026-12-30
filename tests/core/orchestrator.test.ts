import { describe, expect, it } from 'vitest';
import { SubagentManager, resolveSubagentConfig } from '../../src/core/orchestrator.js';
import { CostLedger } from '../../src/core/cost.js';
import { AgentConfig, LLMProvider, SubagentMode } from '../../src/core/types.js';
import { createSubagentTools } from '../../src/tools/subagent.js';
import { getSubagentWorkerTools } from '../../src/tools/index.js';

function makeConfig(overrides: Partial<AgentConfig> = {}): AgentConfig & Record<string, any> {
  return {
    provider: 'google',
    model: 'gemini-neon',
    apiKey: 'lead-key',
    baseUrl: 'https://lead.example/v1',
    maxContextTokens: 200_000,
    maxIterations: 10,
    apiKeys: {
      google: 'lead-key',
      deepseek: 'worker-key',
    },
    baseUrls: {
      google: 'https://lead.example/v1',
      deepseek: 'https://api.deepseek.com/v1',
    },
    orchestra: {
      enabled: true,
      workerProvider: 'deepseek',
      workerModel: 'deepseek-v4-flash',
      maxConcurrent: 3,
      maxTotalPerRun: 100,
      isolation: 'shared',
    },
    ...overrides,
  };
}

describe('SubagentManager & Orchestra tools', () => {
  it('resolves worker model vs inherit model and honors /swarm force-inherit', () => {
    const cfg = makeConfig();

    const workerCfg = resolveSubagentConfig(cfg, 'worker');
    expect(workerCfg.provider).toBe('deepseek');
    expect(workerCfg.model).toBe('deepseek-v4-flash');
    expect(workerCfg.apiKey).toBe('worker-key');
    expect(workerCfg.baseUrl).toBe('https://api.deepseek.com/v1');

    const inheritCfg = resolveSubagentConfig(cfg, 'inherit');
    expect(inheritCfg.provider).toBe('google');
    expect(inheritCfg.model).toBe('gemini-neon');
    expect(inheritCfg.apiKey).toBe('lead-key');

    const swarmCfg = resolveSubagentConfig(cfg, 'worker', undefined, true);
    expect(swarmCfg.provider).toBe('google');
    expect(swarmCfg.model).toBe('gemini-neon');

    const inheritEffortCfg = resolveSubagentConfig(
      makeConfig({
        effortOverride: 'high',
        orchestra: {
          enabled: true,
          workerModel: undefined,
          workerEffort: 'low',
        },
      }),
      'worker',
    );
    expect(inheritEffortCfg.model).toBe('gemini-neon');
    expect(inheritEffortCfg.effortOverride).toBe('low');

    const inheritAutoEffortCfg = resolveSubagentConfig(
      makeConfig({
        effortOverride: 'high',
        orchestra: {
          enabled: true,
          workerModel: undefined,
          workerEffort: null,
        },
      }),
      'worker',
    );
    expect(inheritAutoEffortCfg.effortOverride).toBe('high');
  });

  it('queues up to 100 subagents and enforces maxConcurrent pool limit', async () => {
    const cfg = makeConfig({
      orchestra: {
        enabled: true,
        workerProvider: 'deepseek',
        workerModel: 'deepseek-v4-flash',
        maxConcurrent: 4,
        maxTotalPerRun: 100,
      },
    });
    const cost = new CostLedger();
    let activeNow = 0;
    let peakActive = 0;

    const manager = new SubagentManager({
      sessionId: 'test_pool',
      getCwd: () => process.cwd(),
      getConfig: () => cfg,
      getGuard: () => ({ check: () => false, askUser: async () => true }),
      getWorkerTools: (mode: SubagentMode) => getSubagentWorkerTools(mode),
      onUsage: (u) => cost.add(u),
      providerFactory: (wCfg) => ({
        id: wCfg.model || 'fake',
        chat: async () => {
          activeNow++;
          peakActive = Math.max(peakActive, activeNow);
          await new Promise((r) => setTimeout(r, 8));
          activeNow--;
          return {
            content: `Done by ${wCfg.model}`,
            usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, cost: 0.001, costSource: 'reported' },
          };
        },
      }),
    });

    const specs = Array.from({ length: 25 }, (_, i) => ({
      role: `Worker ${i + 1}`,
      prompt: `Analyze module ${i + 1}`,
      mode: 'read_only' as const,
    }));

    const spawned = manager.spawnBatch(specs);
    expect(spawned).toHaveLength(25);
    expect(peakActive).toBeLessThanOrEqual(4);

    const done = await manager.wait();
    expect(done).toHaveLength(25);
    expect(done.every((s) => s.status === 'completed')).toBe(true);
    expect(peakActive).toBeLessThanOrEqual(4);
    expect(peakActive).toBeGreaterThan(1);
    expect(cost.total).toBeCloseTo(0.025, 5);
  });

  it('rejects more than 100 active/queued subagents per run', () => {
    const cfg = makeConfig({
      orchestra: {
        enabled: true,
        workerModel: 'deepseek-v4-flash',
        maxConcurrent: 1,
        maxTotalPerRun: 100,
      },
    });
    const manager = new SubagentManager({
      sessionId: 'test_cap',
      persist: false,
      getCwd: () => process.cwd(),
      getConfig: () => cfg,
      getGuard: () => ({ check: () => false, askUser: async () => true }),
      getWorkerTools: () => [],
      providerFactory: () => ({
        id: 'slow',
        chat: ({ signal }) =>
          new Promise((_, reject) => {
            signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          }),
      }),
    });

    const batch = Array.from({ length: 100 }, (_, i) => ({
      role: `Task ${i + 1}`,
      prompt: `Work ${i + 1}`,
    }));
    expect(() => manager.spawnBatch(batch)).not.toThrow();
    expect(() => manager.spawn({ role: 'Overflow', prompt: 'Extra' })).toThrow(/limit reached/i);

    manager.stop('all');
  });

  it('supports follow-up messages via send() and keeps worker tools recursion-free', async () => {
    const cfg = makeConfig();
    const seenUserMessages: string[][] = [];

    const manager = new SubagentManager({
      sessionId: 'test_followup',
      getCwd: () => process.cwd(),
      getConfig: () => cfg,
      getGuard: () => ({ check: () => false, askUser: async () => true }),
      getWorkerTools: (mode) => getSubagentWorkerTools(mode),
      providerFactory: () => ({
        id: 'mock',
        chat: async (req) => {
          seenUserMessages.push(req.messages.filter((m) => m.role === 'user').map((m) => m.content));
          return { content: `Turn ${seenUserMessages.length} reply` };
        },
      }),
    });

    // Subagent worker tools must never include recursive spawn tools.
    for (const mode of ['read_only', 'full'] as const) {
      const names = getSubagentWorkerTools(mode).map((t) => t.name);
      expect(names).not.toContain('spawn_subagent');
      expect(names).not.toContain('spawn_swarm');
    }

    const tools = createSubagentTools(manager);
    const spawnTool = tools.find((t) => t.name === 'spawn_subagent')!;
    const waitTool = tools.find((t) => t.name === 'wait_subagents')!;
    const sendTool = tools.find((t) => t.name === 'send_to_subagent')!;
    const manageTool = tools.find((t) => t.name === 'manage_subagents')!;

    const spawnedJson = JSON.parse(await spawnTool.execute({ role: 'Reviewer', prompt: 'Check auth.ts' }));
    const subId = spawnedJson.id;
    expect(subId).toMatch(/^sub_\d+$/);

    const firstWait = await waitTool.execute({ ids: [subId] });
    expect(firstWait).toContain('Turn 1 reply');

    await sendTool.execute({ id: subId, message: 'Also check jwt expiry' });
    const secondWait = await waitTool.execute({ ids: [subId] });
    expect(secondWait).toContain('Turn 2 reply');
    expect(seenUserMessages[1]).toEqual(['Check auth.ts', 'Also check jwt expiry']);

    const inspected = await manageTool.execute({ action: 'inspect', id: subId });
    expect(inspected).toContain('Reviewer');
  });
});
