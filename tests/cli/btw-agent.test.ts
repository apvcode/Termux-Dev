import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { BtwChat } from '../../src/cli/btw-agent.js';
import { ActivityFeed } from '../../src/core/btw.js';
import { LLMRequest, LLMResponse, Message, TokenUsage } from '../../src/core/types.js';

type Reply = LLMResponse | ((request: LLMRequest) => Promise<LLMResponse>);

function fakeProvider(replies: Reply[]) {
  const requests: LLMRequest[] = [];
  const queue = [...replies];
  return {
    requests,
    provider: {
      id: 'fake',
      chat: async (request: LLMRequest): Promise<LLMResponse> => {
        requests.push(request);
        const next = queue.shift();
        if (!next) throw new Error('the test ran out of replies');
        return typeof next === 'function' ? next(request) : next;
      },
    },
  };
}

const mainMessages = (): Message[] => [
  { role: 'system', content: 'MAIN PROMPT' },
  { role: 'user', content: 'fix the parser' },
  { role: 'assistant', content: 'working on it' },
];

describe('BtwChat', () => {
  const original = process.cwd();
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-btw-chat-'));
    process.chdir(dir);
  });
  afterEach(() => {
    process.chdir(original);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('forks the main chat, asks with the read tools only, and leaves the main chat alone', async () => {
    const feed = new ActivityFeed();
    const main = mainMessages();
    const { provider, requests } = fakeProvider([{ content: 'It is the parser.' }]);
    const chat = new BtwChat({
      provider: () => provider,
      mainMessages: () => main,
      feed,
      buildPrompt: async () => 'SIDE PROMPT',
    });

    const deltas: string[] = [];
    const reply = await chat.ask('what is wrong?', { onDelta: (d) => deltas.push(d) }, new AbortController().signal);

    expect(reply.text).toBe('It is the parser.');
    expect(deltas.join('')).toBe('It is the parser.');
    const sent = requests[0];
    expect(sent.messages[0]).toMatchObject({ role: 'system', content: 'SIDE PROMPT' });
    expect(sent.messages.some((m) => m.content === 'MAIN PROMPT')).toBe(false);
    expect(sent.messages.filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['fix the parser', 'what is wrong?']);
    expect(sent.messages[sent.messages.length - 1]).toMatchObject({ role: 'user', content: 'what is wrong?' });
    expect(sent.tools!.map((tool) => tool.name)).toEqual(['read_file', 'list_dir', 'search', 'web_search', 'image_search', 'fetch_url']);
    // Nothing the aside did went into the main conversation.
    expect(main).toHaveLength(3);
    expect(main[1].content).toBe('fix the parser');
  });

  it('keeps the follow-ups in the aside and tells the model what the main agent did since the fork', async () => {
    const feed = new ActivityFeed();
    const main = mainMessages();
    const { provider, requests } = fakeProvider([{ content: 'first answer' }, { content: 'second answer' }]);
    const chat = new BtwChat({
      provider: () => provider,
      mainMessages: () => main,
      feed,
      buildPrompt: async () => 'SIDE PROMPT',
    });
    feed.record('tool_start', 'bash before the fork', 'old');

    await chat.ask('first question', {}, new AbortController().signal);
    // The main agent went on after the fork (the panel was reopened).
    feed.record('tool_start', 'bash npm test', 't1');
    feed.record('tool_end', 'bash exit 1', 't1');
    feed.record('text', 'I changed the parser and the tests pass');
    await chat.ask('second question', {}, new AbortController().signal);

    const second = requests[1].messages;
    const system = String(second[0].content);
    expect(system).toContain('SIDE PROMPT');
    expect(system).toContain('npm test');
    expect(system).toContain('I changed the parser');
    expect(system).not.toContain('before the fork');
    expect(second.filter((m) => m.role === 'user').map((m) => m.content)).toEqual([
      'fix the parser', 'first question', 'second question',
    ]);
    expect(second.some((m) => m.role === 'assistant' && m.content === 'first answer')).toBe(true);
  });

  it('tells the first question what the main agent is doing in the middle of a turn', async () => {
    const feed = new ActivityFeed();
    // The panel opened while the main agent was writing its answer and about to list the folders:
    // that response is not in the history yet, so only the live text and the feed know about it.
    const main: Message[] = [
      { role: 'system', content: 'MAIN PROMPT' },
      { role: 'user', content: 'look through all folders' },
      { role: 'assistant', content: '', tool_calls: [{ id: 't1', name: 'list_dir', arguments: { path: '~' } }] },
    ];
    feed.record('user', 'look through all folders');
    feed.record('tool_start', 'list_dir ~', 't1');
    const { provider, requests } = fakeProvider([{ content: 'It is listing your home folder.' }]);
    const chat = new BtwChat({
      provider: () => provider,
      mainMessages: () => main,
      feed,
      liveText: () => 'I will look at the top level of the home folder',
      inTurn: () => true,
      buildPrompt: async () => 'SIDE PROMPT',
    });

    await chat.ask('what is it doing?', {}, new AbortController().signal);

    const sent = requests[0].messages;
    const system = String(sent[0].content);
    expect(system).toContain('SIDE PROMPT');
    expect(system).toContain('tool: list_dir ~ (still running)');
    expect(system).toContain('assistant, writing now: I will look at the top level of the home folder');
    expect(system).not.toContain('MAIN PROMPT');
    // The call of the running step is answered as running, not as cut off.
    expect(sent.find((m) => m.role === 'tool')).toMatchObject({ tool_call_id: 't1' });
    expect(String(sent.find((m) => m.role === 'tool')!.content)).toContain('running this tool');
    // The aside knows nothing of the interrupted wording when the turn is still going.
    expect(sent.some((m) => String(m.content).includes('interrupted'))).toBe(false);
  });

  it('runs a read tool and sends its result back to the model', async () => {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'hello from the file\n');
    const feed = new ActivityFeed();
    const { provider, requests } = fakeProvider([
      { content: '', toolCalls: [{ id: 'c1', name: 'read_file', arguments: { path: 'a.txt' } }] },
      { content: 'The file says hello.' },
    ]);
    const chat = new BtwChat({
      provider: () => provider,
      mainMessages: mainMessages,
      feed,
      buildPrompt: async () => 'SIDE PROMPT',
    });

    const tools: string[] = [];
    const reply = await chat.ask('what is in a.txt?', {
      onToolStart: (id, name, label) => tools.push(`${id}:${name}:${label}`),
      onToolEnd: (id) => tools.push(`end:${id}`),
    }, new AbortController().signal);

    expect(reply.text).toBe('The file says hello.');
    expect(tools[0]).toContain('c1:read_file');
    expect(tools[1]).toBe('end:c1');
    const toolMessage = requests[1].messages.find((m) => m.role === 'tool');
    expect(toolMessage?.content).toContain('hello from the file');
  });

  it('counts the usage of the aside in the session', async () => {
    const usage: TokenUsage = { promptTokens: 10, completionTokens: 5, totalTokens: 15, cost: 0.001 };
    const feed = new ActivityFeed();
    const seen: TokenUsage[] = [];
    const { provider } = fakeProvider([{ content: 'ok', usage }]);
    const chat = new BtwChat({
      provider: () => provider,
      mainMessages: mainMessages,
      feed,
      buildPrompt: async () => 'SIDE PROMPT',
      onUsage: (u) => seen.push(u),
    });
    await chat.ask('question', {}, new AbortController().signal);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ totalTokens: 15, cost: 0.001 });
  });

  it('returns a provider error instead of throwing, so the panel can show it and stay open', async () => {
    const feed = new ActivityFeed();
    const provider = {
      id: 'fake',
      chat: async () => { throw new Error('401 unauthorized'); },
    };
    const chat = new BtwChat({
      provider: () => provider,
      mainMessages: mainMessages,
      feed,
      buildPrompt: async () => 'SIDE PROMPT',
    });
    const reply = await chat.ask('question', {}, new AbortController().signal);
    expect(reply.text).toBe('');
    expect(reply.error).toContain('401');
  });

  it('stops without an error and without calling the model when it is cancelled', async () => {
    const feed = new ActivityFeed();
    let called = false;
    const provider = {
      id: 'fake',
      chat: async () => { called = true; return { content: 'never' }; },
    };
    const chat = new BtwChat({
      provider: () => provider,
      mainMessages: mainMessages,
      feed,
      buildPrompt: async () => 'SIDE PROMPT',
    });
    const controller = new AbortController();
    controller.abort();
    const reply = await chat.ask('question', {}, controller.signal);
    expect(reply).toEqual({ text: '' });
    expect(called).toBe(false);
  });

  it('forgets the fork on reset: the next question copies the main chat again', async () => {
    const feed = new ActivityFeed();
    const main = mainMessages();
    const { provider, requests } = fakeProvider([{ content: 'one' }, { content: 'two' }]);
    const chat = new BtwChat({
      provider: () => provider,
      mainMessages: () => main,
      feed,
      buildPrompt: async () => 'SIDE PROMPT',
    });
    await chat.ask('first', {}, new AbortController().signal);
    chat.reset();
    expect(chat.started).toBe(false);
    main.push({ role: 'user', content: 'a new turn' });
    await chat.ask('after reset', {}, new AbortController().signal);
    const messages = requests[1].messages;
    expect(messages.some((m) => m.content === 'a new turn')).toBe(true);
    expect(messages.some((m) => m.content === 'first')).toBe(false);
  });
});
