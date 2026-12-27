import { Tool } from '../core/types.js';
import type { SpawnSubagentSpec, SubagentManager } from '../core/orchestrator.js';

function formatSummaryLine(s: ReturnType<SubagentManager['list']>[number]): string {
  const files = s.filesTouched.length > 0 ? ` | files: ${s.filesTouched.join(', ')}` : '';
  const body = s.status === 'completed'
    ? `\nSummary:\n${s.summary || '(empty)'}`
    : s.status === 'stopped'
      ? ` [resumable via send_to_subagent]\nPartial progress:\n${s.summary || s.liveSnippet || '(none)'}`
      : s.status === 'failed'
        ? `\nError: ${s.error || 'failed'}`
        : s.currentAction
          ? ` | ${s.currentAction}`
          : '';
  return `- ${s.id} [${s.role}] (${s.status}, ${s.mode}, ${s.model}, tools:${s.toolsCount}${files})${body}`;
}

export function createSubagentTools(manager: SubagentManager, opts?: { readOnlyOnly?: boolean }): Tool[] {
  const spawnSubagentTool: Tool = {
    name: 'spawn_subagent',
    definition: {
      name: 'spawn_subagent',
      description:
        'Spawn a focused subagent worker for an isolated task when parallelism or scope isolation pays off (avoid for trivial 1-2 file edits). Use mode="read_only" for audits/reviews and mode="full" for edits/tests.',
      parameters: {
        type: 'object',
        properties: {
          role: { type: 'string', description: 'Short role title, e.g. "API Coder", "Security Reviewer", "Test Runner"' },
          prompt: { type: 'string', description: 'Self-contained brief: exact target paths, relevant contracts, verification command, and done criteria' },
          mode: { type: 'string', enum: ['read_only', 'full'], description: 'Tool access level (default: read_only)' },
          model: { type: 'string', enum: ['worker', 'inherit'], description: 'Model tier: worker (configured worker model) or inherit (lead model)' },
          isolation: { type: 'string', enum: ['shared', 'worktree'], description: 'Workspace isolation for full-mode edits' },
        },
        required: ['role', 'prompt'],
      },
    },
    validateArgs(args: any) {
      if (!args?.role || typeof args.role !== 'string') throw new Error('role is required');
      if (!args?.prompt || typeof args.prompt !== 'string') throw new Error('prompt is required');
    },
    async execute(args: any) {
      const sub = manager.spawn({
        role: args.role,
        prompt: args.prompt,
        mode: opts?.readOnlyOnly ? 'read_only' : (args.mode === 'full' ? 'full' : 'read_only'),
        model: args.model === 'inherit' ? 'inherit' : 'worker',
        isolation: args.isolation === 'worktree' ? 'worktree' : args.isolation === 'shared' ? 'shared' : undefined,
      });
      return JSON.stringify({
        status: 'spawned',
        id: sub.id,
        role: sub.role,
        model: sub.model,
        subagentStatus: sub.status,
      });
    },
  };

  const spawnSwarmTool: Tool = {
    name: 'spawn_swarm',
    definition: {
      name: 'spawn_swarm',
      description:
        'Spawn multiple subagents (up to 100 queued, bounded concurrency pool) in parallel for batched reviews, multi-file analysis, or disjoint edits. Call wait_subagents afterwards to collect results.',
      parameters: {
        type: 'object',
        properties: {
          tasks: {
            type: 'array',
            description: 'Ordered list of subagent specifications (1 to 100)',
            items: {
              type: 'object',
              properties: {
                role: { type: 'string' },
                prompt: { type: 'string' },
                mode: { type: 'string', enum: ['read_only', 'full'] },
                model: { type: 'string', enum: ['worker', 'inherit'] },
                isolation: { type: 'string', enum: ['shared', 'worktree'] },
              },
              required: ['role', 'prompt'],
            },
          },
        },
        required: ['tasks'],
      },
    },
    validateArgs(args: any) {
      if (!Array.isArray(args?.tasks) || args.tasks.length === 0) {
        throw new Error('tasks must be a non-empty array');
      }
      if (args.tasks.length > 100) {
        throw new Error('tasks cannot exceed 100 items per batch');
      }
      for (const item of args.tasks) {
        if (!item?.role || typeof item.role !== 'string') throw new Error('each task requires a role string');
        if (!item?.prompt || typeof item.prompt !== 'string') throw new Error('each task requires a prompt string');
      }
    },
    async execute(args: any) {
      const specs: SpawnSubagentSpec[] = args.tasks.map((t: any) => ({
        role: t.role,
        prompt: t.prompt,
        mode: opts?.readOnlyOnly ? 'read_only' : (t.mode === 'full' ? 'full' : 'read_only'),
        model: t.model === 'inherit' ? 'inherit' : 'worker',
        isolation: t.isolation === 'worktree' ? 'worktree' : t.isolation === 'shared' ? 'shared' : undefined,
      }));
      const spawned = manager.spawnBatch(specs);
      return JSON.stringify({
        status: 'spawned',
        count: spawned.length,
        counts: manager.counts(),
        subagents: spawned.map((s) => ({ id: s.id, role: s.role, status: s.status, model: s.model })),
      });
    },
  };

  const waitSubagentsTool: Tool = {
    name: 'wait_subagents',
    definition: {
      name: 'wait_subagents',
      description: 'Wait for running/queued subagents to finish and return their structured summaries.',
      parameters: {
        type: 'object',
        properties: {
          ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional list of subagent IDs to wait for (defaults to all active/queued subagents)',
          },
          waitMode: {
            type: 'string',
            enum: ['all', 'any'],
            description: 'Wait until all or any finish (default: all)',
          },
        },
      },
    },
    validateArgs(args: any) {
      if (args?.ids !== undefined && !Array.isArray(args.ids)) {
        throw new Error('ids must be an array of strings');
      }
    },
    async execute(args: any, _config, context) {
      const ids = Array.isArray(args?.ids) ? args.ids.map(String) : undefined;
      const mode = args?.waitMode === 'any' ? 'any' : 'all';
      const items = await manager.wait(ids, mode, context?.signal);
      if (items.length === 0) return 'No active or queued subagents.';
      const stillRunning = items.some((s) => s.status === 'running' || s.status === 'queued');
      const header = stillRunning
        ? '[Wait yielded because the user sent a new message. Subagents are still running in the background — answer the user right now without calling wait_subagents again yet.]\n\n'
        : '';
      return header + items.map(formatSummaryLine).join('\n\n');
    },
  };

  const sendToSubagentTool: Tool = {
    name: 'send_to_subagent',
    definition: {
      name: 'send_to_subagent',
      description: 'Send a follow-up instruction or resume an existing subagent (including stopped/interrupted subagents — their partial progress and conversation history are preserved). Prefer resuming over respawning from zero.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Subagent ID (e.g. sub_1)' },
          message: { type: 'string', description: 'Follow-up message or feedback' },
        },
        required: ['id', 'message'],
      },
    },
    validateArgs(args: any) {
      if (!args?.id || typeof args.id !== 'string') throw new Error('id is required');
      if (!args?.message || typeof args.message !== 'string') throw new Error('message is required');
    },
    async execute(args: any) {
      const sub = await manager.send(args.id, args.message);
      return JSON.stringify({ status: 'sent', id: sub.id, role: sub.role, subagentStatus: sub.status });
    },
  };

  const manageSubagentsTool: Tool = {
    name: 'manage_subagents',
    definition: {
      name: 'manage_subagents',
      description: 'List subagents, inspect one subagent detail/logs, or stop one/all subagents. Interrupted/stopped subagents keep their partial progress and history and can be resumed with send_to_subagent.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'inspect', 'stop', 'stop_all'] },
          id: { type: 'string', description: 'Subagent ID for inspect or stop' },
        },
        required: ['action'],
      },
    },
    validateArgs(args: any) {
      if (!args?.action || !['list', 'inspect', 'stop', 'stop_all'].includes(args.action)) {
        throw new Error('action must be list, inspect, stop, or stop_all');
      }
      if ((args.action === 'inspect' || args.action === 'stop') && !args.id) {
        throw new Error(`id is required for action "${args.action}"`);
      }
    },
    async execute(args: any) {
      if (args.action === 'list') {
        const items = manager.list();
        if (items.length === 0) return 'No subagents spawned in this session.';
        return items.map(formatSummaryLine).join('\n');
      }
      if (args.action === 'inspect') {
        const detail = manager.inspect(args.id);
        if (!detail) return `Subagent "${args.id}" not found.`;
        const recentLogs = detail.logs.slice(-20).map((l) => `[${l.kind}] ${l.text}${l.result ? `\n  => ${l.result.slice(0, 400)}` : ''}`).join('\n');
        return `${formatSummaryLine(detail)}\n\nRecent logs:\n${recentLogs}`;
      }
      if (args.action === 'stop') {
        const res = manager.stop(args.id);
        return res.stopped.length ? `Stopped subagent: ${res.stopped.join(', ')}` : `Subagent ${args.id} was not running.`;
      }
      const res = manager.stop('all');
      return res.stopped.length ? `Stopped ${res.stopped.length} subagents: ${res.stopped.join(', ')}` : 'No running subagents to stop.';
    },
  };

  return [spawnSubagentTool, spawnSwarmTool, waitSubagentsTool, sendToSubagentTool, manageSubagentsTool];
}
