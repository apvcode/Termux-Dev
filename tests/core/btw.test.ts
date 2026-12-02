import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ActivityFeed, btwAllows, createBtwGuard, forkHistory } from '../../src/core/btw.js';
import { INTERRUPTED_TOOL_RESULT } from '../../src/core/history.js';
import { Message } from '../../src/core/types.js';

describe('ActivityFeed', () => {
  it('records trimmed one-line events with growing numbers', () => {
    const feed = new ActivityFeed();
    const first = feed.record('user', '  fix\n\nthe   parser ');
    const second = feed.record('text', 'done');
    expect(first?.text).toBe('fix the parser');
    expect(second?.seq).toBe(first!.seq + 1);
    expect(feed.lastSeq).toBe(second!.seq);
    expect(feed.since(first!.seq).map((e) => e.text)).toEqual(['done']);
    expect(feed.record('text', '   ')).toBeUndefined();
  });

  it('cuts a long line instead of keeping a whole tool result', () => {
    const feed = new ActivityFeed(10, 20);
    const event = feed.record('tool_end', 'x'.repeat(100));
    expect(event!.text.length).toBe(20);
    expect(event!.text.endsWith('…')).toBe(true);
  });

  it('forgets the oldest events past its limit but keeps counting', () => {
    const feed = new ActivityFeed(3);
    for (let i = 1; i <= 5; i++) feed.record('text', `event ${i}`);
    expect(feed.length).toBe(3);
    expect(feed.lastSeq).toBe(5);
    expect(feed.since(0).map((e) => e.text)).toEqual(['event 3', 'event 4', 'event 5']);
  });

  it('marks a tool that started and has not ended', () => {
    const feed = new ActivityFeed();
    feed.record('tool_start', 'read_file src/a.ts', 't1');
    feed.record('tool_start', 'search btw', 't2');
    feed.record('tool_end', 'search 3 matches', 't2');
    const note = feed.snapshot();
    expect(note).toContain('tool: read_file src/a.ts (still running)');
    expect(note).toContain('tool result: search 3 matches');
    expect(note).not.toContain('search btw (still running)');
  });

  it('says what the main agent is doing now, with no fork point at all', () => {
    const feed = new ActivityFeed();
    feed.record('tool_start', 'bash npm test', 't1');
    feed.record('tool_end', 'bash exit 0', 't1');
    feed.record('tool_start', 'list_dir ~', 't2');
    const now = feed.current('Посмотрю верхний\n\nуровень папки');
    expect(now).toContain('tool: list_dir ~ (still running)');
    expect(now).toContain('assistant, writing now: Посмотрю верхний уровень папки');
    expect(now).not.toContain('npm test');
    expect(feed.current('   ')).toBe('tool: list_dir ~ (still running)');
  });

  it('does not show a tool left open after the turn ended', () => {
    const feed = new ActivityFeed();
    feed.record('tool_start', 'bash make', 't1');
    feed.endTurn();
    expect(feed.current()).toBe('');
    expect(feed.snapshot()).not.toContain('still running');
  });

  it('keeps the newest lines when the note is over its budget', () => {
    const feed = new ActivityFeed(200, 100);
    for (let i = 1; i <= 10; i++) feed.record('text', `line ${i} ${'x'.repeat(30)}`);
    const note = feed.snapshot(0, 120);
    expect(note).toContain('line 10');
    expect(note).not.toContain('line 1 ');
  });

  it('clears both the events and the numbers', () => {
    const feed = new ActivityFeed();
    feed.record('text', 'one');
    feed.clear();
    expect(feed.length).toBe(0);
    expect(feed.lastSeq).toBe(0);
    expect(feed.snapshot()).toBe('');
  });
});

describe('forkHistory', () => {
  const main = (): Message[] => [
    { role: 'system', content: 'MAIN PROMPT' },
    { role: 'user', content: 'do the task' },
    { role: 'assistant', content: 'working' },
  ];

  it('replaces the system prompt and keeps the rest', () => {
    const messages = main();
    const fork = forkHistory('SIDE PROMPT', messages);
    const forked = fork.getMessages();
    expect(forked[0]).toMatchObject({ role: 'system', content: 'SIDE PROMPT' });
    expect(forked.some((m) => m.content === 'MAIN PROMPT')).toBe(false);
    expect(forked.map((m) => m.content)).toEqual(['SIDE PROMPT', 'do the task', 'working']);
  });

  it('is a deep copy: compacting the fork leaves the main chat alone', () => {
    const big = 'x'.repeat(4000);
    const messages: Message[] = [
      { role: 'system', content: 'MAIN' },
      { role: 'user', content: 'do' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', name: 'read_file', arguments: { path: 'a' } }] },
      { role: 'tool', content: big, tool_call_id: 'c1', name: 'read_file' },
      { role: 'assistant', content: 'done' },
      { role: 'user', content: 'next' },
      { role: 'assistant', content: 'and done' },
    ];
    const fork = forkHistory('SIDE', messages);
    expect(fork.pruneToLimit(10)).toBe(true);
    expect(messages.find((m) => m.role === 'tool')!.content).toBe(big);
    // The tool message of the fork is shortened or dropped whole; either way the main one is untouched.
    expect(fork.getMessages().find((m) => m.role === 'tool')?.content).not.toBe(big);
  });

  it('answers a tool call the main chat was cut off in the middle of', () => {
    const messages: Message[] = [
      { role: 'system', content: 'MAIN' },
      { role: 'user', content: 'go' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c9', name: 'read_file', arguments: {} }] },
    ];
    const forked = forkHistory('SIDE', messages).getMessages();
    const answer = forked.find((m) => m.role === 'tool');
    expect(answer).toMatchObject({ tool_call_id: 'c9', name: 'read_file', content: INTERRUPTED_TOOL_RESULT });
    expect(messages).toHaveLength(3);   // the main chat still waits for its own tool
  });

  it('says a call is running, not cut off, when the main turn is still in it', () => {
    const messages: Message[] = [
      { role: 'user', content: 'look around' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', name: 'list_dir', arguments: { path: '~' } }] },
    ];
    const forked = forkHistory('SIDE', messages, '[No result yet: running]').getMessages();
    expect(forked.find((m) => m.role === 'tool')).toMatchObject({
      tool_call_id: 'c1',
      content: '[No result yet: running]',
    });
  });
});

describe('the read-only guard of the aside', () => {
  const original = process.cwd();
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-btw-'));
    process.chdir(dir);
  });
  afterEach(() => {
    process.chdir(original);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('lets the read tools read inside the project', () => {
    expect(btwAllows('read_file', { path: 'src/a.ts' })).toBe(true);
    expect(btwAllows('read_file', { path: path.join(dir, 'src', 'a.ts') })).toBe(true);
    expect(btwAllows('list_dir', { path: '.' })).toBe(true);
    expect(btwAllows('search', { query: 'x', dir: 'src' })).toBe(true);
    expect(btwAllows('search', { query: 'x' })).toBe(true);
    expect(btwAllows('web_search', { query: 'x' })).toBe(true);
    expect(btwAllows('fetch_url', { url: 'https://example.com' })).toBe(true);
  });

  it('refuses every tool that could change something', () => {
    for (const name of ['write_file', 'edit_file', 'bash', 'mkdir', 'todo_list', 'plan_ready', 'save_memory', 'ask_questions', 'mcp__x__y']) {
      expect(btwAllows(name, {}), name).toBe(false);
    }
  });

  it('refuses secrets and paths outside the project', () => {
    expect(btwAllows('read_file', { path: '.env' })).toBe(false);
    expect(btwAllows('read_file', { path: 'keys/server.pem' })).toBe(false);
    expect(btwAllows('read_file', { path: '../outside.txt' })).toBe(false);
    expect(btwAllows('list_dir', { path: os.homedir() })).toBe(false);
    expect(btwAllows('search', { query: 'x', dir: '../' })).toBe(false);
    expect(btwAllows('read_file', { path: path.join(os.homedir(), '.ssh', 'id_rsa') })).toBe(false);
    expect(btwAllows('read_file', { path: '.env.example' })).toBe(true);
  });

  it('answers a card with no, without asking anybody', async () => {
    const guard = createBtwGuard();
    expect(guard.check('bash', { command: 'ls' })).toBe(true);
    expect(await guard.askUser('bash', { command: 'ls' })).toBe(false);
    expect(guard.check('read_file', { path: 'a.ts' })).toBe(false);
    expect(await guard.askUser('read_file', { path: 'a.ts' })).toBe(false);
  });
});
