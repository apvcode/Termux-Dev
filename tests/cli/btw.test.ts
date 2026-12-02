import { beforeEach, describe, expect, it } from 'vitest';
import { EventEmitter } from 'events';
import { BtwChatLike, BtwView, btwBody, btwKey, createBtwView, renderBtw, runBtwPanel } from '../../src/cli/btw.js';
import { BtwReply, BtwReplyHooks } from '../../src/core/btw.js';
import { displayWidth, stripAnsi } from '../../src/cli/width.js';

const plain = (lines: string[]) => lines.map(stripAnsi);
const widest = (lines: string[]) => Math.max(0, ...lines.map((line) => displayWidth(line)));
const tick = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

class FakeChat implements BtwChatLike {
  calls: Array<{ question: string; hooks: BtwReplyHooks; signal: AbortSignal; reply: ReturnType<typeof deferred<BtwReply>> }> = [];

  ask(question: string, hooks: BtwReplyHooks, signal: AbortSignal): Promise<BtwReply> {
    const reply = deferred<BtwReply>();
    this.calls.push({ question, hooks, signal, reply });
    return reply.promise;
  }

  finish(text = 'answer') {
    this.calls[this.calls.length - 1].reply.resolve({ text });
  }
}

function busyView(): BtwView {
  const view = createBtwView();
  view.paused = true;
  view.blocks.push({ kind: 'question', text: 'Почему тесты падают в этом файле? '.repeat(4).trim() });
  view.blocks.push({ kind: 'tool', id: '1', label: 'read_file src/cli/a-rather-long-file-name.ts', status: 'running' });
  view.blocks.push({ kind: 'question', text: 'и что дальше' });
  view.blocks.push({ kind: 'tool', id: '2', label: 'search "BtwView" src', status: 'done' });
  view.blocks.push({ kind: 'tool', id: '3', label: 'read_file .env', status: 'failed', detail: 'Action denied by user.' });
  view.blocks.push({ kind: 'answer', text: 'Ответ с **жирным** и `кодом`', done: false });
  view.blocks.push({ kind: 'notice', tone: 'error', text: 'API Error: something went wrong with a fairly long sentence' });
  view.input = 'ещё вопрос';
  view.queued = 'второй вопрос';
  view.running = true;
  view.note = 'остановлено';
  return view;
}

describe('renderBtw', () => {
  it('opens as an empty card with the read-only mark', () => {
    const lines = plain(renderBtw(createBtwView(), 80, 24));
    const text = lines.join('\n');
    expect(text).toContain('btw');
    expect(text).toContain('side question');
    expect(text).toContain('read only');
    expect(text).toContain('Ask anything about the conversation');
    expect(lines[0]).toContain('╭');
    expect(lines[lines.length - 1]).not.toContain('╭');
  });

  it('says that the main agent waits when it was opened during a turn', () => {
    const view = createBtwView();
    view.paused = true;
    expect(plain(renderBtw(view, 80, 24)).join('\n')).toContain('main agent waits');
  });

  it('draws the question, live tools, the answer and the notice', () => {
    const view = busyView();
    const text = plain(renderBtw(view, 90, 30)).join('\n');
    expect(text).toContain('❯ Почему тесты падают');
    expect(text).toContain('⋯ read_file src/cli/a-rather-long-file-name.ts');
    expect(text).toContain('✓ search "BtwView" src');
    expect(text).toContain('✗ read_file .env');
    expect(text).toContain('Action denied by user.');
    expect(text).toContain('● Ответ с');
    expect(text).toContain('остановлено');
    expect(text).toContain('queued: второй вопрос');
    expect(text).toContain('stop');
  });

  it('closes a run of tools with its count', () => {
    const view = createBtwView();
    view.blocks.push({ kind: 'tool', id: '1', label: 'read_file a.ts', status: 'done' });
    view.blocks.push({ kind: 'tool', id: '2', label: 'search btw', status: 'done' });
    view.blocks.push({ kind: 'answer', text: 'ready', done: true });
    expect(plain(renderBtw(view, 90, 30)).join('\n')).toContain('╰ 2 tools');
  });

  it('does not close a tool run that still runs', () => {
    const view = createBtwView();
    view.blocks.push({ kind: 'tool', id: '1', label: 'read_file a.ts', status: 'done' });
    view.blocks.push({ kind: 'tool', id: '2', label: 'search btw', status: 'running' });
    expect(plain(renderBtw(view, 90, 30)).join('\n')).not.toContain('tools');
  });

  it('renders the finished answer as markdown and keeps the streaming one plain', () => {
    const view = createBtwView();
    const answer = { kind: 'answer' as const, text: 'this is **bold**', done: false };
    view.blocks.push(answer);
    expect(plain(renderBtw(view, 90, 20)).join('\n')).toContain('**bold**');
    answer.done = true;
    expect(plain(renderBtw(view, 90, 20)).join('\n')).not.toContain('**');
  });

  it('keeps the markdown of a long paragraph but gives up on a word that cannot fit', () => {
    const view = createBtwView();
    view.blocks.push({ kind: 'answer', text: 'This is **bold** and this sentence goes on for a while so it has to wrap inside the panel.', done: true });
    const wrapped = plain(renderBtw(view, 50, 20)).join('\n');
    expect(wrapped).toContain('bold');
    expect(wrapped).not.toContain('**');

    const code = createBtwView();
    code.blocks.push({ kind: 'answer', text: '`' + 'x'.repeat(120) + '`', done: true });
    const fallback = plain(renderBtw(code, 50, 20));
    expect(widest(fallback)).toBeLessThanOrEqual(50);
    expect(fallback.join('\n')).toContain('x'.repeat(20));
  });

  it('fits every width from a phone to a wide terminal', () => {
    for (const cols of [26, 40, 59, 60, 80, 120, 200]) {
      for (const rows of [8, 12, 24, 40]) {
        const lines = renderBtw(busyView(), cols, rows);
        expect(widest(lines), `${cols}x${rows}`).toBeLessThanOrEqual(cols);
        expect(lines.length, `${cols}x${rows}`).toBeLessThanOrEqual(rows);
      }
    }
  });

  it('uses the plain layout in a narrow window and the card in a wide one', () => {
    const narrow = plain(renderBtw(createBtwView(), 30, 20));
    expect(narrow.join('\n')).not.toContain('╭');
    expect(narrow[0]).toContain('btw');
    const wide = plain(renderBtw(createBtwView(), 90, 20));
    expect(wide.join('\n')).toContain('╭');
  });

  it('scrolls back through old lines and stops at the newest', () => {
    const view = createBtwView();
    for (let i = 1; i <= 30; i++) view.blocks.push({ kind: 'notice', tone: 'muted', text: `notice ${i}` });
    const bottom = plain(renderBtw(view, 40, 12)).join('\n');
    expect(bottom).toContain('notice 30');
    view.scroll = 5;
    const scrolled = plain(renderBtw(view, 40, 12)).join('\n');
    expect(scrolled).toContain('notice 25');
    expect(scrolled).not.toContain('notice 30');
    view.scroll = 500;
    expect(plain(renderBtw(view, 40, 12)).join('\n')).toContain('notice 1');
  });

  it('puts the body on one line per field and folds the empty view', () => {
    const view = createBtwView();
    expect(btwBody(view, 60).join('\n')).toContain('never changes');
  });
});

describe('btwKey', () => {
  const state = (over: Partial<{ input: string; running: boolean; stopping: boolean }> = {}) =>
    ({ input: 'hi', running: false, stopping: false, ...over });

  it('Enter sends and never closes; an empty field does nothing', () => {
    expect(btwKey(state(), '\r')).toEqual({ type: 'send', text: 'hi' });
    expect(btwKey(state({ input: '  ' }), '\n')).toEqual({ type: 'none' });
  });

  it('Enter during a running answer queues the question', () => {
    expect(btwKey(state({ running: true }), '\r')).toEqual({ type: 'queue', text: 'hi' });
  });

  it('Esc and Ctrl+C stop first, then close', () => {
    expect(btwKey(state({ running: true }), '\x1b')).toEqual({ type: 'stop' });
    expect(btwKey(state({ running: true, stopping: true }), '\x1b')).toEqual({ type: 'close' });
    expect(btwKey(state({ running: true }), '\x03')).toEqual({ type: 'stop' });
    expect(btwKey(state(), '\x1b')).toEqual({ type: 'close' });
    expect(btwKey(state(), '\x03')).toEqual({ type: 'close' });
  });

  it('scrolls with the arrows and PageUp/PageDown', () => {
    expect(btwKey(state(), '\x1b[A')).toEqual({ type: 'scroll', by: 1 });
    expect(btwKey(state(), '\x1b[B')).toEqual({ type: 'scroll', by: -1 });
    expect(btwKey(state(), '\x1b[5~')).toEqual({ type: 'scroll', by: 10 });
    expect(btwKey(state(), '\x1b[6~')).toEqual({ type: 'scroll', by: -10 });
  });

  it('types, erases and turns Shift+Enter into a space', () => {
    expect(btwKey(state(), 'a')).toEqual({ type: 'input', text: 'a' });
    expect(btwKey(state(), '\x7f')).toEqual({ type: 'backspace' });
    expect(btwKey(state(), '\x17')).toEqual({ type: 'backspace', word: true });
    expect(btwKey(state(), '\x1b[13;2u')).toEqual({ type: 'input', text: ' ' });
    expect(btwKey(state(), '\t')).toEqual({ type: 'none' });
  });
});

describe('runBtwPanel', () => {
  class FakeInput extends EventEmitter {
    isRaw = false;
    modes: boolean[] = [];
    setRawMode(mode: boolean) { this.isRaw = mode; this.modes.push(mode); }
    resume() {}
  }

  class FakeOutput extends EventEmitter {
    columns = 90;
    rows = 24;
    chunks: string[] = [];
    write(chunk: string) { this.chunks.push(chunk); return true; }
  }

  let input: FakeInput;
  let output: FakeOutput;
  let chat: FakeChat;
  let view: BtwView;

  const press = (...keys: string[]) => keys.forEach((key) => input.emit('data', Buffer.from(key)));
  const open = (question?: string, chatFake: BtwChatLike = chat) =>
    runBtwPanel(view, { chat: chatFake, io: { input: input as any, output: output as any }, question });

  beforeEach(() => {
    input = new FakeInput();
    output = new FakeOutput();
    chat = new FakeChat();
    view = createBtwView();
  });

  it('draws, takes raw mode and keeps the panel open after Enter', async () => {
    const done = open();
    expect(input.modes).toEqual([true]);
    expect(stripAnsi(output.chunks[0])).toContain('btw');
    expect(input.listenerCount('data')).toBe(1);

    press('w', 'h', 'y', '\r');
    await tick();
    expect(chat.calls).toHaveLength(1);
    expect(chat.calls[0].question).toBe('why');
    expect(input.listenerCount('data')).toBe(1);   // Enter did not close it

    chat.finish('because');
    await tick();
    expect(view.running).toBe(false);
    expect(view.blocks.some((b) => b.kind === 'answer' && b.text === 'because')).toBe(true);

    press('\x1b');
    await done;
    expect(input.listenerCount('data')).toBe(0);
    expect(input.modes[input.modes.length - 1]).toBe(false);
    expect(output.chunks[output.chunks.length - 1]).toContain('\x1b[J');
  });

  it('sends the question given with the command (/btw why)', async () => {
    const done = open('what changed?');
    await tick();
    expect(chat.calls[0].question).toBe('what changed?');
    expect(view.blocks[0]).toMatchObject({ kind: 'question', text: 'what changed?' });
    chat.finish('an answer');
    await tick();
    press('\x03');
    await done;
  });

  it('queues one question typed during the answer and sends it after', async () => {
    const done = open();
    press('one', '\r');
    await tick();
    press('two', '\r');
    await tick();
    expect(view.queued).toBe('two');
    expect(chat.calls).toHaveLength(1);

    chat.finish('first answer');
    await tick();
    await tick();
    expect(chat.calls).toHaveLength(2);
    expect(chat.calls[1].question).toBe('two');
    chat.finish('second answer');
    await tick();
    press('\x1b');
    await done;
  });

  it('stops the answer on the first Esc and closes on the second', async () => {
    const done = open();
    press('one', '\r');
    await tick();
    let aborted = false;
    chat.calls[0].signal.addEventListener('abort', () => { aborted = true; });

    press('\x1b');
    await tick();
    expect(aborted).toBe(true);
    expect(view.stopping).toBe(true);
    expect(view.note).toBe('stopped');
    expect(input.listenerCount('data')).toBe(1);   // still open

    press('\x1b');
    await done;
    expect(input.listenerCount('data')).toBe(0);
  });

  it('turns a paste with line breaks into one line', async () => {
    const done = open();
    press('first line\nsecond line');
    await tick();
    expect(view.input).toBe('first line second line');
    press('\r');
    await tick();
    expect(chat.calls[0].question).toBe('first line second line');
    chat.finish();
    await tick();
    press('\x1b');
    await done;
  });

  it('edits the field with backspace and the word key', async () => {
    const done = open();
    press('one two');
    press('\x17');
    await tick();
    expect(view.input).toBe('one');
    press('\x7f');
    await tick();
    expect(view.input).toBe('on');
    press('\x1b');
    await done;
  });

  it('scrolls the conversation with the arrows', async () => {
    const done = open();
    for (let i = 1; i <= 30; i++) view.blocks.push({ kind: 'notice', tone: 'muted', text: `old ${i}` });
    press('\x1b[A', '\x1b[A');
    expect(view.scroll).toBe(2);
    press('\x1b[B');
    expect(view.scroll).toBe(1);
    press('\x1b');
    await done;
  });

  it('draws again at the new width when the window is resized', async () => {
    const done = open();
    const before = output.chunks.length;
    output.columns = 40;
    output.emit('resize');
    await tick();
    expect(output.chunks.length).toBeGreaterThan(before);
    press('\x1b');
    await done;
  });

  it('shows a provider error and stays open for the next question', async () => {
    const failing = {
      ask: async () => ({ text: '', error: 'API Error: 401 unauthorized' }),
    } as unknown as BtwChatLike;
    const done = open('why?', failing);
    await tick(60);
    await tick(60);
    const text = stripAnsi(output.chunks.join(''));
    expect(text).toContain('401');
    expect(input.listenerCount('data')).toBe(1);
    press('\x1b');
    await done;
  });
});
