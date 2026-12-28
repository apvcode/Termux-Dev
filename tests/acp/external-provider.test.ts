import { describe, expect, it } from 'vitest';
import { formatMessagesForExternalPrompt } from '../../src/acp/session.js';

describe('formatMessagesForExternalPrompt', () => {
  it('formats system, user, assistant, and tool messages and instructs plain text output', () => {
    const out = formatMessagesForExternalPrompt([
      { role: 'system', content: 'You are concise.' },
      { role: 'user', content: 'Summarize our changes.' },
      { role: 'assistant', content: 'Updated runtime.ts.' },
      { role: 'tool', content: 'ok' },
      { role: 'assistant', content: '   ' },
    ]);

    expect(out).toContain('Reply directly in plain text');
    expect(out).toContain('Do not call tools or modify files.');
    expect(out).toContain('System:\nYou are concise.');
    expect(out).toContain('User:\nSummarize our changes.');
    expect(out).toContain('Assistant:\nUpdated runtime.ts.');
    expect(out).toContain('Tool:\nok');
    expect(out.split('Assistant:')).toHaveLength(2);
  });
});
