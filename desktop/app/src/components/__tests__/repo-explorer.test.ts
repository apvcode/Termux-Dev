import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatRelativeTime,
  languageForFilename,
  splitFilePath,
  statusBadgeInfo,
} from '../../features/agent/repoExplorerUtils';

describe('repoExplorerUtils', () => {
  it('maps status badges accurately', () => {
    expect(statusBadgeInfo({ x: '?', y: '?', untracked: true, conflicted: false }, 'unstaged')).toEqual({
      letter: 'U',
      tone: 'add',
    });
    expect(statusBadgeInfo({ x: 'M', y: '.', untracked: false, conflicted: false }, 'staged')).toEqual({
      letter: 'M',
      tone: 'mod',
    });
    expect(statusBadgeInfo({ x: '.', y: 'D', untracked: false, conflicted: false }, 'unstaged')).toEqual({
      letter: 'D',
      tone: 'del',
    });
    expect(statusBadgeInfo({ x: 'A', y: '.', untracked: false, conflicted: false }, 'staged')).toEqual({
      letter: 'A',
      tone: 'add',
    });
    expect(statusBadgeInfo({ x: 'U', y: 'U', untracked: false, conflicted: true }, 'unstaged')).toEqual({
      letter: 'C',
      tone: 'conflict',
    });
  });

  it('splits paths and detects languages', () => {
    expect(splitFilePath('src/remote/git-browser.ts')).toEqual({
      name: 'git-browser.ts',
      dir: 'src/remote',
    });
    expect(splitFilePath('README.md')).toEqual({ name: 'README.md', dir: '' });
    expect(languageForFilename('App.tsx')).toBe('typescript');
    expect(languageForFilename('Dockerfile')).toBe('dockerfile');
    expect(languageForFilename('main.kt')).toBe('kotlin');
  });

  it('formats relative time and bytes', () => {
    const now = 1_700_000_000_000;
    expect(formatRelativeTime(now - 10_000, 'ru', now)).toBe('только что');
    expect(formatRelativeTime(now - 180_000, 'ru', now)).toContain('3');
    expect(formatRelativeTime(now - 7_200_000, 'ru', now)).toContain('2');
    expect(formatRelativeTime(now - 172_800_000, 'en', now)).toContain('2');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
  });
});
