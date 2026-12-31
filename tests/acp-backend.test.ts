import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AcpClient,
  CodexAppServerClient,
  detectExternalAgents,
  externalAgentEffortCaps,
  isExternalAgentProvider,
  parseAgyModelsOutput,
  parseAgyUsageJson,
} from '../src/acp/index.js';
import type { AgentEvent } from '../src/core/types.js';

function writeTempMock(name: string, source: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-acp-test-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, source, 'utf8');
  return file;
}

describe('ACP registry & agy model parsing', () => {
  it('recognizes acp: provider ids', () => {
    expect(isExternalAgentProvider('acp:antigravity')).toBe(true);
    expect(isExternalAgentProvider('acp:codex')).toBe(true);
    expect(isExternalAgentProvider('openai')).toBe(false);
    expect(isExternalAgentProvider(undefined)).toBe(false);
  });

  it('deduplicates agy effort suffixes into base models with effort levels', () => {
    const sample = `
Fetching available models...
gemini-4-neon-high\tGemini Neon (High)
gemini-4-neon-xhigh\tGemini Neon (XHigh)
gemini-4-neon-medium\tGemini Neon (Medium)
gemini-4-neon-low\tGemini Neon (Low)
gemini-4-carbon-medium\tGemini Carbon (Medium)
gemini-4-carbon-high\tGemini Carbon (High)
gemini-4-carbon-low\tGemini Carbon (Low)
gemini-pro-orchestrator-neon\tOrchestrator (Neon)
claude-opus-5-5-low\tClaude Opus 5.5 (Low)
claude-opus-5-5-high\tClaude Opus 5.5 (High)
`;
    const parsed = parseAgyModelsOutput(sample);
    expect(parsed.map((m) => m.id)).toEqual([
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-pro-orchestrator-neon',
      'claude-opus-5-5',
    ]);
    expect(parsed[0]).toMatchObject({
      id: 'gemini-4-neon',
      name: 'Gemini Neon',
      context: 1_048_576,
      effort: { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: true },
    });
    expect(parsed[2]).toMatchObject({
      id: 'gemini-pro-orchestrator-neon',
      name: 'Orchestrator (Neon)',
      effort: { supported: false, levels: [], alwaysOn: false },
    });
    expect(parsed[3]).toMatchObject({
      id: 'claude-opus-5-5',
      name: 'Claude Opus 5.5',
      context: 200_000,
      effort: { supported: true, levels: ['low', 'high'], alwaysOn: true },
    });
  });

  it('parses agy usage --json quotas cleanly', () => {
    const raw = JSON.stringify({
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              description: 'Models within this group: Gemini Neon, Gemini Helium',
              buckets: [
                { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.1169, reset_time: '2026-12-28T11:39:21Z' },
                { id: 'gemini-5h', window: '5h', remaining_fraction: 0.6671, reset_time: '2026-12-27T23:34:30Z' },
              ],
            },
            {
              name: 'Claude and GPT models',
              buckets: [
                { id: '3p-weekly', window: 'weekly', remaining_fraction: 1 },
                { id: '3p-5h', window: '5h', remaining_fraction: 1 },
              ],
            },
          ],
        },
      },
    });
    const groups = parseAgyUsageJson(raw);
    expect(groups).toHaveLength(2);
    expect(groups[0].name).toBe('Gemini Models');
    expect(groups[0].models).toBe('Gemini Neon, Gemini Helium');
    expect(groups[0].buckets[0]).toMatchObject({ window: 'weekly', remainingPercent: 12, resetTime: '2026-12-28T11:39:21Z' });
    expect(groups[0].buckets[1]).toMatchObject({ window: '5h', remainingPercent: 67 });
    expect(groups[1].buckets[0]).toMatchObject({ window: 'weekly', remainingPercent: 100 });
    expect(parseAgyUsageJson('not json')).toEqual([]);
  });

  it('registers agy backend and reports effort capabilities', () => {
    const list = detectExternalAgents(true);
    const agy = list.find((a) => a.id === 'acp:antigravity');
    expect(agy).toBeDefined();
    expect(typeof agy?.installed).toBe('boolean');
    expect(externalAgentEffortCaps('acp:antigravity', 'gemini-4-neon').supported).toBe(true);
    expect(externalAgentEffortCaps('acp:antigravity', 'gemini-pro-orchestrator-neon').supported).toBe(false);
  });
});

describe('AcpClient JSON-RPC streaming', () => {
  it('handles initialize, session/new, config options, streaming updates, permissions, and usage', async () => {
    const mock = writeTempMock('mock-acp.mjs', `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
let permResolved = false;

rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } } } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-1' } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'available_commands_update', availableCommands: [] } } });
  } else if (msg.method === 'session/set_config_option') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/prompt') {
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking...' } } } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'tool_call', toolCallId: 'tc-1', name: 'bash', title: 'Run ls', rawInput: { command: 'ls' } } } });
    send({ jsonrpc: '2.0', id: 99, method: 'session/request_permission', params: { toolCall: { title: 'Run ls', rawInput: { command: 'ls' } }, options: [{ optionId: 'opt-allow', kind: 'allow_once' }, { optionId: 'opt-deny', kind: 'reject_once' }] } });
    globalThis.__promptId = msg.id;
  } else if (msg.id === 99 && msg.result) {
    permResolved = msg.result.outcome?.optionId === 'opt-allow';
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-1', status: 'completed', rawOutput: permResolved ? 'ok.txt' : 'denied' } } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done!' } } } });
    send({ jsonrpc: '2.0', id: globalThis.__promptId, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, thoughtTokens: 3 } } });
  }
});
`);

    const client = new AcpClient({
      binary: process.execPath,
      args: [mock],
      cwd: os.tmpdir(),
      onPermission: async () => 'allow_once',
    });

    const events: AgentEvent[] = [];
    for await (const ev of client.prompt('hello', { model: 'gemini-4-neon', effort: 'normal', mode: 'auto' })) {
      events.push(ev);
    }
    client.close();

    expect(events.some((e) => e.type === 'reasoning_delta' && e.delta === 'thinking...')).toBe(true);
    expect(events.some((e) => e.type === 'tool_start' && e.id === 'tc-1')).toBe(true);
    expect(events.some((e) => e.type === 'tool_end' && e.id === 'tc-1' && e.result === 'ok.txt')).toBe(true);
    expect(events.some((e) => e.type === 'text_delta' && e.delta === 'Done!')).toBe(true);
    expect(events.some((e) => e.type === 'usage' && e.usage.totalTokens === 15)).toBe(true);
  });
});

describe('CodexAppServerClient JSON-RPC streaming', () => {
  it('handles initialize, thread/start, turn/start, approvals, and streaming deltas', async () => {
    const mock = writeTempMock('mock-codex.mjs', `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');

rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ id: msg.id, result: { capabilities: {} } });
  } else if (msg.method === 'thread/start') {
    send({ id: msg.id, result: { thread: { id: 'thr-1' } } });
  } else if (msg.method === 'turn/start') {
    send({ id: msg.id, result: { turn: { id: 'turn-1' } } });
    send({ method: 'item/reasoning/summaryTextDelta', params: { delta: 'plan' } });
    send({ method: 'item/started', params: { item: { id: 'cmd-1', type: 'commandExecution', command: 'echo hi' } } });
    send({ id: 77, method: 'item/commandExecution/requestApproval', params: { command: 'echo hi' } });
  } else if (msg.id === 77 && msg.result) {
    send({ method: 'item/completed', params: { item: { id: 'cmd-1', type: 'commandExecution', aggregatedOutput: msg.result.decision } } });
    send({ method: 'item/agentMessage/delta', params: { delta: 'All set' } });
    send({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { inputTokens: 20, outputTokens: 8, totalTokens: 28 } } } });
    send({ method: 'turn/completed', params: {} });
  }
});
`);

    const client = new CodexAppServerClient({
      binary: process.execPath,
      args: [mock],
      cwd: os.tmpdir(),
      onPermission: async () => 'allow_always',
    });

    const events: AgentEvent[] = [];
    for await (const ev of client.prompt('hi', { model: 'gpt-5.3-codex', effort: 'high' })) {
      events.push(ev);
    }
    client.close();

    expect(events.some((e) => e.type === 'reasoning_delta' && e.delta === 'plan')).toBe(true);
    expect(events.some((e) => e.type === 'tool_start' && e.id === 'cmd-1')).toBe(true);
    expect(events.some((e) => e.type === 'tool_end' && e.id === 'cmd-1' && e.result === 'acceptForSession')).toBe(true);
    expect(events.some((e) => e.type === 'text_delta' && e.delta === 'All set')).toBe(true);
    expect(events.some((e) => e.type === 'usage' && e.usage.totalTokens === 28)).toBe(true);
  });
});
