import { describe, expect, it } from 'vitest';
import type { SessionListItem } from '../../api/coreClient';
import {
  groupSessionsByProject,
  NO_PROJECT_KEY,
  normalizeProjectPath,
} from '../../features/agent/projects/groupSessions';

function makeSession(overrides: Partial<SessionListItem> & { id: string }): SessionListItem {
  return {
    title: overrides.id,
    cwd: '/home/user/Projects/termux-dev',
    model: 'gemini-neon',
    updatedAt: 1000,
    createdAt: 1000,
    messages: 2,
    pinned: false,
    open: false,
    running: false,
    status: null,
    terminal: false,
    ...overrides,
  };
}

describe('groupSessionsByProject', () => {
  it('normalizes trailing slashes without changing case', () => {
    expect(normalizeProjectPath('/home/user/Projects/MyApp///')).toBe('/home/user/Projects/MyApp');
    expect(normalizeProjectPath('C:\\Users\\Me\\App\\')).toBe('C:\\Users\\Me\\App');
    expect(normalizeProjectPath('/')).toBe('/');
  });

  it('groups by cwd, puts null/home/tmp into NO_PROJECT_KEY at the end', () => {
    const sessions: SessionListItem[] = [
      makeSession({ id: 's1', cwd: '/home/user/Projects/alpha/', updatedAt: 200 }),
      makeSession({ id: 's2', cwd: '/home/user/Projects/beta', updatedAt: 500, running: true }),
      makeSession({ id: 's3', cwd: '/home/user/Projects/alpha', updatedAt: 150 }),
      makeSession({ id: 's4', cwd: null, updatedAt: 999 }),
      makeSession({ id: 's5', cwd: '/home/user/', updatedAt: 998 }),
      makeSession({ id: 's6', cwd: '/tmp/devx-media-xyz', updatedAt: 997 }),
    ];

    const { groups, hiddenCount } = groupSessionsByProject(
      sessions,
      { aliases: {}, pinned: [], hidden: [], showHidden: false },
      '/home/user',
    );

    expect(hiddenCount).toBe(0);
    expect(groups.map((g) => g.key)).toEqual([
      '/home/user/Projects/beta',
      '/home/user/Projects/alpha',
      NO_PROJECT_KEY,
    ]);
    expect(groups[0].running).toBe(true);
    expect(groups[1].sessions.map((s) => s.id)).toEqual(['s1', 's3']);
    expect(groups[2].sessions.map((s) => s.id)).toEqual(['s4', 's5', 's6']);
    expect(groups[2].path).toBeNull();
  });

  it('applies aliases, pinning, and hidden filtering', () => {
    const sessions: SessionListItem[] = [
      makeSession({ id: 's1', cwd: '/home/user/Projects/alpha', updatedAt: 100 }),
      makeSession({ id: 's2', cwd: '/home/user/Projects/beta', updatedAt: 500 }),
      makeSession({ id: 's3', cwd: '/home/user/Projects/gamma', updatedAt: 400 }),
    ];

    const hiddenRes = groupSessionsByProject(
      sessions,
      {
        aliases: { '/home/user/Projects/alpha': 'Alpha Core' },
        pinned: ['/home/user/Projects/alpha'],
        hidden: ['/home/user/Projects/gamma'],
        showHidden: false,
      },
      '/home/user',
    );

    expect(hiddenRes.hiddenCount).toBe(1);
    expect(hiddenRes.groups.map((g) => g.key)).toEqual([
      '/home/user/Projects/alpha',
      '/home/user/Projects/beta',
    ]);
    expect(hiddenRes.groups[0].name).toBe('Alpha Core');
    expect(hiddenRes.groups[0].pinned).toBe(true);

    const shownRes = groupSessionsByProject(
      sessions,
      {
        aliases: {},
        pinned: [],
        hidden: ['/home/user/Projects/gamma'],
        showHidden: true,
      },
      '/home/user',
    );
    expect(shownRes.groups).toHaveLength(3);
    expect(shownRes.groups.find((g) => g.key === '/home/user/Projects/gamma')?.hidden).toBe(true);
  });
});
