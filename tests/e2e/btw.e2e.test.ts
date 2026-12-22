import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeProvider, KEY, Sandbox, canRunE2E, makeSandbox, runDevx, startFakeProvider } from './helpers.js';

// /btw: a side conversation that forks the chat, reads only, answers many questions in one panel.
// The main turn waits for the panel to close and then goes on.
describe.skipIf(!canRunE2E)('/btw beside the work', () => {
  let provider: FakeProvider;
  let box: Sandbox;
  beforeEach(async () => { provider = await startFakeProvider(3000); box = await makeSandbox(provider); });
  afterEach(async () => { await provider.close(); await box.cleanup(); });

  const finish = [
    { send: KEY.ctrlC }, { wait: 'Exit devx', timeout: 10, send: KEY.up }, { ms: 200, send: KEY.enter },
  ];

  it('opens during a turn, answers follow-ups without closing on Enter, and the main turn ends after Esc', async () => {
    const r = await runDevx(box, [
      { wait: 'Ask or describe', timeout: 30 },
      { ms: 100, send: 'first task' }, { ms: 200, send: KEY.enter },
      { wait: 'esc to stop', timeout: 15 },
      { ms: 100, send: '/btw what is this chat about' }, { ms: 250, send: KEY.enter },
      { wait: 'main agent waits', timeout: 10 },
      { wait: 'FAKE-ANSWER to: what is this chat about', timeout: 25 },
      // Enter sends the next question and does not close the panel.
      { ms: 200, send: 'and what next' }, { ms: 250, send: KEY.enter },
      { wait: 'FAKE-ANSWER to: and what next', timeout: 25 },
      { ms: 300, send: KEY.esc },
      { wait: 'FAKE-ANSWER to: first task', timeout: 25 },
      { ms: 500 },
      ...finish,
    ], { exitWait: 6 });

    expect(r.plain).toContain('side question');
    expect(r.plain).toContain('main agent waits');

    const streams = provider.requests.filter((q) => q.stream);
    const side = streams.filter((q) => String(q.messages?.[0]?.content ?? '').includes('MODE: SIDE QUESTION'));
    expect(side).toHaveLength(2);
    // The aside reads the project and changes nothing.
    const names = side[0].tools.map((tool: any) => tool.function?.name ?? tool.name);
    expect(names).toEqual(['read_file', 'list_dir', 'search', 'web_search', 'image_search', 'fetch_url']);
    // It forked the main chat and kept its own history across the two questions.
    expect(JSON.stringify(side[0].messages)).toContain('first task');
    expect(JSON.stringify(side[1].messages)).toContain('what is this chat about');
    expect(JSON.stringify(side[1].messages)).toContain('FAKE-ANSWER to: what is this chat about');
    // The main request was not sent again when the panel closed.
    const mainStreams = streams.filter((q) => !String(q.messages?.[0]?.content ?? '').includes('MODE: SIDE QUESTION'));
    expect(mainStreams).toHaveLength(1);
  }, 120000);
});
