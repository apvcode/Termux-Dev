import { describe, expect, it } from 'vitest';
import { askPrompt } from '../../src/cli/prompt.js';

/**
 * The prompt is closed by its owner when a phone asks for something that needs a yes at the computer. The question may already
 * be waiting when the prompt opens (the agent was working), so the signal can come while the prompt is still being built: it has
 * to close in an orderly way — the keys of the terminal given back, no exception.
 */
describe('the prompt and a question from a phone', () => {
  it('closes at once when the owner signals while it is being built', async () => {
    let unsubscribed = 0;
    const closed = askPrompt({
      message: 'Ask anything...',
      ui: { layout: 'classic' } as any,
      initialValue: 'half typed',
      subscribe: (signal) => {
        // Exactly what index.ts does with a question that was already waiting.
        signal('confirm');
        return () => { unsubscribed++; };
      },
    });
    await expect(closed).resolves.toBe('__CONFIRM__:half typed');
    expect(unsubscribed).toBe(1);
  });

  it('keeps what was typed when news of a background task closes it', async () => {
    const closed = askPrompt({
      message: 'Ask anything...',
      ui: { layout: 'classic' } as any,
      initialValue: 'draft',
      subscribe: (signal) => { signal('wake'); return () => {}; },
    });
    await expect(closed).resolves.toBe('__WAKE__:draft');
  });

  it('closes the same way when the signal comes a moment later', async () => {
    const closed = askPrompt({
      message: 'Ask anything...',
      ui: { layout: 'classic' } as any,
      initialValue: 'later',
      subscribe: (signal) => { setTimeout(() => signal('confirm'), 20); return () => {}; },
    });
    await expect(closed).resolves.toBe('__CONFIRM__:later');
  });
});
