import { describe, it, expect, vi } from 'vitest';
import { Agent } from '../../src/core/loop.js';
import { History } from '../../src/core/history.js';
import { LLMProvider, Tool, PermissionGuard, ToolCall } from '../../src/core/types.js';

const calls: ToolCall[] = [
  { id: 'first', name: 'test_tool', arguments: {} },
  { id: 'second', name: 'test_tool', arguments: {} },
];

function setup(provider: LLMProvider, tool?: Tool, guard?: PermissionGuard) {
  const history = new History();
  history.addMessage({ role: 'user', content: 'Run the tools' });
  const agent = new Agent(
    { maxContextTokens: 10000, maxIterations: 3 },
    provider,
    tool ? [tool] : [],
    history,
    guard || { check: () => false, askUser: async () => true },
  );
  return { agent, history };
}

function createTool(execute: Tool['execute']): Tool {
  return {
    name: 'test_tool',
    definition: { name: 'test_tool', description: 'Test', parameters: { type: 'object', properties: {} } },
    validateArgs() {},
    execute,
  };
}

function expectPairedCalls(history: History) {
  const replies = history.getMessages().filter(message => message.role === 'tool');
  expect(replies.map(message => message.tool_call_id)).toEqual(['first', 'second']);
}

describe('Agent cancellation', () => {
  it('does not contact the provider when already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const chat = vi.fn();
    const { agent } = setup({ id: 'test', chat });
    for await (const _ of agent.run(controller.signal)) {}
    expect(chat).not.toHaveBeenCalled();
  });

  it('cancels a pending provider request without reporting an API error', async () => {
    const controller = new AbortController();
    const { agent } = setup({
      id: 'test',
      chat: ({ signal }) => new Promise((_resolve, reject) => {
        signal!.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
        controller.abort();
      }),
    });
    const events = [];
    for await (const event of agent.run(controller.signal)) events.push(event);
    expect(events).toEqual([]);
  });

  it('stops an active response stream without starting another request', async () => {
    const controller = new AbortController();
    const chat = vi.fn();
    const { agent, history } = setup({
      id: 'test',
      chat,
      async *chatStream() {
        yield { type: 'content_delta', delta: 'First part' };
        controller.abort();
        yield { type: 'content_delta', delta: 'Must not appear' };
        return { content: 'Complete response' };
      },
    });
    const events = [];
    for await (const event of agent.run(controller.signal)) events.push(event);
    expect(events).toEqual([{ type: 'text_delta', delta: 'First part' }]);
    expect(chat).not.toHaveBeenCalled();
    expect(history.getMessages()).toHaveLength(1);
  });

  it('passes cancellation to the running tool and pairs remaining calls', async () => {
    const controller = new AbortController();
    const execute = vi.fn<Tool['execute']>(async (_args, _config, context) => {
      expect(context?.signal).toBe(controller.signal);
      return new Promise(resolve => {
        context!.signal!.addEventListener('abort', () => resolve('[Operation cancelled by user]'), { once: true });
        controller.abort();
      });
    });
    const chat = vi.fn(async () => ({ content: '', toolCalls: calls }));
    const { agent, history } = setup({ id: 'test', chat }, createTool(execute));
    for await (const _ of agent.run(controller.signal)) {}
    expect(execute).toHaveBeenCalledTimes(1);
    expect(chat).toHaveBeenCalledTimes(1);
    expectPairedCalls(history);
  });

  it('does not execute after cancellation during permission confirmation', async () => {
    const controller = new AbortController();
    const execute = vi.fn(async () => 'done');
    const { agent, history } = setup(
      { id: 'test', chat: async () => ({ content: '', toolCalls: calls }) },
      createTool(execute),
      { check: () => true, askUser: async () => { controller.abort(); return true; } },
    );
    for await (const _ of agent.run(controller.signal)) {}
    expect(execute).not.toHaveBeenCalled();
    expectPairedCalls(history);
  });

  it('executes contiguous permission-free read-only tools concurrently and preserves order', async () => {
    let active = 0;
    let peak = 0;
    const makeRead = (name: string, delayMs: number): Tool => ({
      name,
      definition: { name, description: name, parameters: { type: 'object', properties: {} } },
      validateArgs() {},
      execute: async (args: any) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, delayMs));
        active--;
        return `res:${args.id}`;
      },
    });

    const history = new History();
    history.addMessage({ role: 'user', content: 'read both' });
    let step = 0;
    const provider: LLMProvider = {
      id: 'test',
      chat: async () => {
        step++;
        if (step === 1) {
          return {
            content: '',
            toolCalls: [
              { id: 'r1', name: 'read_file', arguments: { id: 'one' } },
              { id: 'r2', name: 'list_dir', arguments: { id: 'two' } },
            ],
          };
        }
        return { content: 'done' };
      },
    };
    const agent = new Agent(
      { maxContextTokens: 10000, maxIterations: 3 },
      provider,
      [makeRead('read_file', 35), makeRead('list_dir', 35)],
      history,
      { check: () => false, askUser: async () => true },
    );

    const ends: string[] = [];
    for await (const ev of agent.run()) {
      if (ev.type === 'tool_end') ends.push(ev.id);
    }
    expect(peak).toBe(2);
    expect(ends).toEqual(['r1', 'r2']);
    const toolMsgs = history.getMessages().filter((m) => m.role === 'tool');
    expect(toolMsgs.map((m) => m.content)).toEqual(['res:one', 'res:two']);
  });

  it.each(['tool_start', 'tool_end'])('keeps history valid when the UI stops at %s', async (stopAt) => {
    const execute = vi.fn(async () => 'done');
    const { agent, history } = setup(
      { id: 'test', chat: async () => ({ content: '', toolCalls: calls }) },
      createTool(execute),
    );
    for await (const event of agent.run()) {
      if (event.type === stopAt) break;
    }
    expectPairedCalls(history);
    expect(execute).toHaveBeenCalledTimes(stopAt === 'tool_start' ? 0 : 1);
  });
});

describe('Agent and background news', () => {
  const answer = (content: string) => ({ content });

  it('puts the news in the conversation before the next request and says so', async () => {
    const seen: string[][] = [];
    const provider: LLMProvider = {
      id: 'mock',
      chat: async (request) => {
        seen.push(request.messages.map(m => m.content));
        return answer('ok');
      },
    };
    const { agent, history } = setup(provider);
    const news = ['[devx · background tasks]\nbg1 "server" failed (exit code 1) after 3s.'];
    const events: string[] = [];
    for await (const event of agent.run(undefined, { takeNotes: () => news.shift() ?? '' })) events.push(event.type);

    expect(events).toContain('background_note');
    expect(seen[0].some(c => c.includes('bg1 "server" failed'))).toBe(true);
    expect(history.getMessages().filter(m => m.role === 'user').map(m => m.content)).toContain('[devx · background tasks]\nbg1 "server" failed (exit code 1) after 3s.');
  });

  it('does not end the turn while news waits: the model answers it', async () => {
    let requests = 0;
    // The news arrives while the model is writing its answer, after the step began.
    let waiting = false;
    const provider: LLMProvider = { id: 'mock', chat: async () => { requests++; if (requests === 1) waiting = true; return answer('ok'); } };
    const { agent } = setup(provider);
    let text = '';
    for await (const _ of agent.run(undefined, {
      hasNotes: () => waiting,
      takeNotes: () => { if (!waiting) return ''; waiting = false; return 'news'; },
    })) { /* drain */ }
    text = String(requests);
    expect(text).toBe('2');
  });

  it('nothing changes without news', async () => {
    let requests = 0;
    const provider: LLMProvider = { id: 'mock', chat: async () => { requests++; return answer('ok'); } };
    const { agent } = setup(provider);
    for await (const _ of agent.run(undefined, { takeNotes: () => '', hasNotes: () => false })) { /* drain */ }
    expect(requests).toBe(1);
  });
});

describe('Agent and pictures from tools', () => {
  it('stores what a tool shows to the model on the tool message, and nothing on other messages', async () => {
    let step = 0;
    const provider: LLMProvider = {
      id: 'test',
      chat: async () =>
        step++ === 0
          ? { content: '', toolCalls: [{ id: 'first', name: 'test_tool', arguments: {} }, { id: 'second', name: 'test_tool', arguments: { plain: true } }] }
          : { content: 'done' },
    };
    const tool = createTool(async (args, _config, context) => {
      if (args.plain) return 'just text';
      context?.attachImage?.({ path: 'a.png', dataUrl: 'data:image/png;base64,AAAA' });
      return '[Image a.png attached]';
    });
    const { agent, history } = setup(provider, tool);
    for await (const _ of agent.run()) { /* drain */ }
    const [first, second] = history.getMessages().filter((m) => m.role === 'tool');
    expect(first.images).toEqual([{ path: 'a.png', dataUrl: 'data:image/png;base64,AAAA' }]);
    expect(second.images).toBeUndefined();
    expect('images' in second).toBe(false);
  });
});

describe('a tool that never answers does not hold the turn', () => {
  it('frees the step as soon as the user stops, and pairs the call', async () => {
    const controller = new AbortController();
    // A tool that ignores its abort signal: an MCP call stuck on a socket, a wait that lost its timer.
    let releaseTool!: () => void;
    const toolRunning = new Promise<void>((resolve) => { releaseTool = resolve; });
    const execute = vi.fn<Tool['execute']>(() => {
      releaseTool();
      return new Promise(() => {});   // never answers, never rejects
    });
    const chat = vi.fn(async () => ({ content: '', toolCalls: calls }));
    const { agent, history } = setup({ id: 'test', chat }, createTool(execute));

    const seen: string[] = [];
    const run = (async () => {
      for await (const event of agent.run(controller.signal)) seen.push(event.type);
    })();

    // The user stops while the tool is running: the turn ends on the spot instead of waiting for it.
    await toolRunning;
    controller.abort();
    await Promise.race([
      run,
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error('the turn did not stop')), 2000)),
    ]);

    expect(seen).toContain('tool_start');
    expect(execute).toHaveBeenCalledTimes(1);
    // The cancelled call is still answered in the history (an unanswered tool call breaks the next request).
    const replies = history.getMessages().filter((message) => message.role === 'tool');
    expect(replies.map((message) => message.tool_call_id)).toEqual(['first', 'second']);
    expect(replies.every((message) => message.content === '[Operation cancelled by user]')).toBe(true);
  });
});
