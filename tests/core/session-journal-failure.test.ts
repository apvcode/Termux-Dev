import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Message } from '../../src/core/types.js';

/**
 * The journal is written on a disk that can fail between two messages: the first line lands, the
 * second does not. The chat must come back without the line that landed twice.
 */

const control = vi.hoisted(() => ({ failAfter: -1, appended: 0 }));

vi.mock('../../src/core/session-journal.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/core/session-journal.js')>();
  return {
    ...real,
    appendJournalMessage: async (file: string, gen: number, message: unknown) => {
      if (control.failAfter >= 0 && control.appended >= control.failAfter) {
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      }
      control.appended++;
      return real.appendJournalMessage(file, gen, message as Message);
    },
  };
});

let root: string;

beforeEach(async () => {
  control.failAfter = -1;
  control.appended = 0;
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'devx-journal-fail-'));
  process.env.DEVX_SESSIONS_DIR = path.join(root, 'sessions');
});

afterEach(async () => {
  delete process.env.DEVX_SESSIONS_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

const user = (text: string): Message => ({ role: 'user', content: text });
const assistant = (text: string): Message => ({ role: 'assistant', content: text });

describe('a journal that could not take a line', () => {
  it('writes the whole chat again instead of appending the message twice', async () => {
    const { SessionManager } = await import('../../src/core/session.js');
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('a')], 0);

    // The second line of the turn fails: the first one is on the disk already.
    control.failAfter = 1;
    await expect(m.capture([user('a'), assistant('b'), user('c')], 0)).rejects.toThrow(/ENOSPC/);
    control.failAfter = -1;

    // The next capture cannot know how much of the failed line landed: the snapshot has it all.
    await m.capture([user('a'), assistant('b'), user('c')], 0);

    const loaded = await SessionManager.loadSession(id);
    expect(loaded?.messages.map((x) => x.content)).toEqual(['a', 'b', 'c']);
  });
});
