import { describe, expect, it } from 'vitest';
import { renderLiveSubagentsDock, renderSwarmSummaryRows } from '../../src/cli/subagents-ui.js';
import { buildPromptFrame } from '../../src/cli/ui.js';
import { SubagentSummary } from '../../src/core/types.js';

function makeSub(id: string, status: SubagentSummary['status'], role: string): SubagentSummary {
  return {
    id,
    role,
    mode: 'read_only',
    modelSource: 'worker',
    provider: 'deepseek',
    model: 'deepseek-v4-flash',
    status,
    isolation: 'shared',
    currentAction: `→ Working on ${role}`,
    liveSnippet: `Inspecting ${role} module`,
    createdAt: Date.now() - 10_000,
    startedAt: status === 'queued' ? undefined : Date.now() - 5_000,
    endedAt: status === 'completed' ? Date.now() - 1_000 : undefined,
    toolsCount: 2,
    tokensIn: 100,
    tokensOut: 40,
    cost: 0.0002,
    filesTouched: [],
  };
}

describe('CLI Orchestra & Subagents UI', () => {
  it('renders live subagents dock with animated rows and overflow summary', () => {
    const subs: SubagentSummary[] = [
      makeSub('sub_1', 'running', 'API Auth'),
      makeSub('sub_2', 'running', 'DB Schema'),
      makeSub('sub_3', 'queued', 'Unit Tests'),
      makeSub('sub_4', 'queued', 'Docs Audit'),
      makeSub('sub_5', 'queued', 'Lint Check'),
      makeSub('sub_6', 'queued', 'Security Scan'),
      makeSub('sub_7', 'completed', 'Router Map'),
    ];

    const rows = renderLiveSubagentsDock(subs, 110, 3);
    const plain = rows.join('\n').replace(/\x1b\[[0-9;]*m/g, '');
    expect(plain).toContain('Agent(research: API Auth)');
    expect(plain).toContain('deepseek-v4-flash');
    expect(plain).toContain('Orchestra: 2 active');
    expect(plain).toContain('4 queued');
    expect(plain).toContain('1 done');
    expect(plain).toContain('ctrl+o to inspect');
  });

  it('renders collapsed and expanded swarm summary cards for transcript', () => {
    const subs = [
      makeSub('sub_1', 'completed', 'Auth Reviewer'),
      makeSub('sub_2', 'completed', 'UI Reviewer'),
    ];

    const collapsed = renderSwarmSummaryRows(subs, 100, false).join('\n').replace(/\x1b\[[0-9;]*m/g, '');
    expect(collapsed).toContain('Swarm: 2 subagent(s)');
    expect(collapsed).toContain('ctrl+o to inspect');

    const expanded = renderSwarmSummaryRows(subs, 100, true).join('\n').replace(/\x1b\[[0-9;]*m/g, '');
    expect(expanded).toContain('Auth Reviewer');
    expect(expanded).toContain('UI Reviewer');
  });

  it('renders Orchestra badge and Lead -> Worker label in prompt frame', () => {
    const frame = buildPromptFrame({
      cols: 100,
      mode: 'agent',
      model: 'gemini-neon',
      orchestra: { enabled: true, workerModel: 'deepseek-v4-flash' },
      subagents: { running: 2, queued: 3, total: 5 },
      cwd: '/tmp/project',
      contextPercent: 18,
      cost: 0.0123,
      input: '',
      cursorPos: 0,
      placeholder: 'Ask devx...',
    });
    const plain = frame.lines.join('\n').replace(/\x1b\[[0-9;]*m/g, '');
    expect(plain).toContain('orchestra');
    expect(plain).toContain('gemini-neon → deepseek-v4-flash');
    expect(plain).toContain('2+3 sub');
  });
});
