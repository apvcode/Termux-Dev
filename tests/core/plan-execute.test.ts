import { describe, expect, it } from 'vitest';
import { Agent } from '../../src/core/loop.js';
import { History } from '../../src/core/history.js';
import { resolveSubagentConfig, SubagentManager } from '../../src/core/orchestrator.js';
import { PlanExecuteSession } from '../../src/core/plan-execute.js';
import { getTools, getSubagentWorkerTools } from '../../src/tools/index.js';
import { buildSystemPrompt } from '../../src/prompts/builder.js';
import type { AgentConfig, LLMProvider, PermissionGuard } from '../../src/core/types.js';

const allowAllGuard: PermissionGuard = {
  check: () => false,
  askUser: async () => true,
};

function makeScriptedProvider(
  steps: Array<{ content?: string; toolCalls?: Array<{ id: string; name: string; arguments: any }> }>,
): LLMProvider & { calls: any[] } {
  let idx = 0;
  const calls: any[] = [];
  return {
    calls,
    async chat(req) {
      calls.push(req);
      const step = steps[idx++] ?? { content: 'done' };
      return { content: step.content ?? '', toolCalls: step.toolCalls };
    },
  };
}

function makeManager() {
  return new SubagentManager({
    persist: false,
    getCwd: () => process.cwd(),
    getConfig: () => ({ maxContextTokens: 100_000, maxIterations: 5, model: 'lead-model', provider: 'google' }),
    getGuard: () => allowAllGuard,
    getWorkerTools: getSubagentWorkerTools,
  });
}

describe('Always-available subagents & Antigravity Plan→Execute orchestrator', () => {
  it('exposes subagent tools even when orchestrator is disabled', () => {
    const manager = makeManager();
    const tools = getTools(false, {
      subagentManager: manager,
      isOrchestraActive: () => false,
    });
    const names = tools.map((t) => t.name);
    expect(names).toContain('spawn_subagent');
    expect(names).toContain('spawn_swarm');
    expect(names).toContain('wait_subagents');
    expect(names).toContain('send_to_subagent');
    expect(names).toContain('manage_subagents');
    manager.shutdown();
  });

  it('inherits the active parent model when orchestra.enabled is false', () => {
    const cfg: AgentConfig & Record<string, any> = {
      provider: 'google',
      model: 'gemini-neon',
      apiKey: 'lead-key',
      baseUrl: 'https://lead.example/v1',
      maxContextTokens: 200_000,
      maxIterations: 10,
      apiKeys: { google: 'lead-key', deepseek: 'worker-key' },
      baseUrls: { google: 'https://lead.example/v1', deepseek: 'https://api.deepseek.com/v1' },
      orchestra: {
        enabled: false,
        workerProvider: 'deepseek',
        workerModel: 'deepseek-v4-flash',
        workerEffort: 'low',
      },
    };
    const resolved = resolveSubagentConfig(cfg, 'worker');
    expect(resolved.provider).toBe('google');
    expect(resolved.model).toBe('gemini-neon');
    expect(resolved.effortOverride).toBeUndefined();
  });

  it('hides write/edit tools during orchestrator plan phase and exposes them in execute phase', () => {
    const manager = makeManager();
    let phase: 'plan' | 'execute' = 'plan';
    const planTools = getTools(false, {
      subagentManager: manager,
      orchestratorPhase: () => phase,
    }).map((t) => t.name);
    expect(planTools).not.toContain('write_file');
    expect(planTools).not.toContain('edit_file');
    expect(planTools).not.toContain('plan_ready');
    expect(planTools).toContain('read_file');
    expect(planTools).toContain('manage_subagents');

    phase = 'execute';
    const execTools = getTools(false, {
      subagentManager: manager,
      orchestratorPhase: () => phase,
    }).map((t) => t.name);
    expect(execTools).toContain('write_file');
    expect(execTools).toContain('edit_file');
    expect(execTools).not.toContain('plan_ready');
    expect(execTools).toContain('manage_subagents');
    manager.shutdown();
  });

  it('runs full Plan → Execute → Plan Review → Execute handoff inside one Agent turn', async () => {
    const planner = makeScriptedProvider([
      { toolCalls: [{ id: 'p1', name: 'exit_plan_mode', arguments: { plan: 'Step 1: edit a.ts' } }] },
      { toolCalls: [{ id: 'p2', name: 'exit_plan_mode', arguments: { plan: 'Step 2: edit b.ts instead' } }] },
    ]);
    const executor = makeScriptedProvider([
      { toolCalls: [{ id: 'e1', name: 'enter_plan_mode', arguments: { report: 'a.ts does not exist' } }] },
      { content: 'Done editing b.ts and verified.' },
    ]);

    const promptsSeen: string[] = [];
    const session = new PlanExecuteSession({
      plannerProvider: planner,
      plannerMaxContext: 100_000,
      plannerModelLabel: 'planner-model',
      executorProvider: executor,
      executorMaxContext: 64_000,
      executorModelLabel: 'exec-model',
      buildPromptForPhase: async (p) => {
        promptsSeen.push(p);
        return `SYSTEM:${p}`;
      },
    });

    const history = new History();
    history.updateSystemPrompt('SYSTEM:plan');
    history.addMessage({ role: 'user', content: 'Implement feature' });

    const agent = new Agent(
      { maxContextTokens: 100_000, maxIterations: 10 },
      planner,
      { current: () => session.getTools() },
      history,
      allowAllGuard,
    );

    const events: any[] = [];
    for await (const ev of agent.run(undefined, { phaseController: session })) {
      events.push(ev);
    }

    expect(planner.calls.length).toBe(2);
    expect(executor.calls.length).toBe(2);
    expect(promptsSeen).toEqual(['execute', 'plan', 'execute']);
    expect(events.some((e) => e.type === 'system' && String(e.message).includes('Orchestrator → Execute'))).toBe(true);
    expect(events.some((e) => e.type === 'system' && String(e.message).includes('Orchestrator → Plan review'))).toBe(true);
    expect(events.some((e) => e.type === 'text' && e.content.includes('Done editing b.ts'))).toBe(true);
  });

  it('answers pure questions directly on planner without invoking executor', async () => {
    const planner = makeScriptedProvider([{ content: 'Here is the explanation.' }]);
    const executor = makeScriptedProvider([]);
    const session = new PlanExecuteSession({
      plannerProvider: planner,
      plannerMaxContext: 100_000,
      plannerModelLabel: 'planner-model',
      executorProvider: executor,
      executorMaxContext: 64_000,
      executorModelLabel: 'exec-model',
      buildPromptForPhase: async (p) => `SYSTEM:${p}`,
    });

    const history = new History();
    history.updateSystemPrompt('SYSTEM:plan');
    history.addMessage({ role: 'user', content: 'Explain how X works' });

    const agent = new Agent(
      { maxContextTokens: 100_000, maxIterations: 10 },
      planner,
      { current: () => session.getTools() },
      history,
      allowAllGuard,
    );

    const events: any[] = [];
    for await (const ev of agent.run(undefined, { phaseController: session })) {
      events.push(ev);
    }

    expect(planner.calls.length).toBe(1);
    expect(executor.calls.length).toBe(0);
    expect(events.some((e) => e.type === 'text' && e.content === 'Here is the explanation.')).toBe(true);
  });

  it('keeps prompt prefix stable before trailing orchestrator block and tightens subagent rules', async () => {
    const planPrompt = await buildSystemPrompt(
      false,
      undefined,
      'main',
      { enabled: true, workerModel: 'fast', phase: 'plan' },
      { repoMapOverride: 'STABLE_MAP', skillsCatalogOverride: 'STABLE_SKILLS' },
    );
    const execPrompt = await buildSystemPrompt(
      false,
      undefined,
      'main',
      { enabled: true, workerModel: 'fast', phase: 'execute' },
      { repoMapOverride: 'STABLE_MAP', skillsCatalogOverride: 'STABLE_SKILLS' },
    );

    const planIdx = planPrompt.indexOf('\n\nORCHESTRATOR — PLAN PHASE');
    const execIdx = execPrompt.indexOf('\n\nORCHESTRATOR — EXECUTE PHASE');
    expect(planIdx).toBeGreaterThan(0);
    expect(execIdx).toBeGreaterThan(0);
    expect(planPrompt.slice(0, planIdx)).toContain('STABLE_MAP');
    expect(planPrompt.slice(0, planIdx)).toContain('STABLE_SKILLS');
    expect(planPrompt.slice(0, planIdx)).toContain('send_to_subagent');
    expect(planPrompt.slice(0, planIdx)).not.toContain("use 'mcp_manage'");
    expect(execPrompt.slice(0, execIdx)).toContain("use 'mcp_manage'");

    // Everything before the MCP line is byte-identical across plan and execute phases.
    const mcpAnchor = '\nMCP (external tools)\n';
    expect(planPrompt.split(mcpAnchor)[0]).toBe(execPrompt.split(mcpAnchor)[0]);

    const readOnlySub = await buildSystemPrompt(false, undefined, 'subagent', undefined, {
      subagent: { id: 'sub_1', role: 'Auditor', mode: 'read_only', cwd: process.cwd() },
    });
    expect(readOnlySub).toContain('never guess uninspected code');

    const fullSub = await buildSystemPrompt(false, undefined, 'subagent', undefined, {
      subagent: { id: 'sub_2', role: 'Coder', mode: 'full', cwd: process.cwd() },
    });
    expect(fullSub).toContain('after 2 failed attempts instead of looping');
  });
});
