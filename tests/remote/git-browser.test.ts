import { execFile } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  commit,
  commitShow,
  listDir,
  readFile,
  repoLog,
  repoStatus,
  scanRepos,
  stage,
  unstage,
  workingDiff,
} from '../../src/remote/git-browser.js';

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      LC_ALL: 'C',
    },
  });
  return stdout.trim();
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'devx-git-browser-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('git-browser', () => {
  it('scans nested repos, manages status/stage/commit, inspects commit diff, and reads files safely', async () => {
    const root = await makeTempDir();
    const repoA = path.join(root, 'repo-a');
    const repoB = path.join(root, 'group', 'repo-b');
    await fs.mkdir(repoA, { recursive: true });
    await fs.mkdir(repoB, { recursive: true });

    for (const r of [repoA, repoB]) {
      await git(r, ['init']);
      await git(r, ['config', 'user.name', 'Test User']);
      await git(r, ['config', 'user.email', 'test@example.com']);
    }

    const emptyLog = await repoLog(repoA);
    expect(emptyLog.commits).toEqual([]);
    expect(emptyLog.hasMore).toBe(false);

    await fs.writeFile(path.join(repoA, 'hello.ts'), 'export const x = 1;\n', 'utf8');
    await fs.writeFile(path.join(repoB, 'readme.md'), '# Repo B\n', 'utf8');

    const repos = await scanRepos(root);
    expect(repos.map((r) => r.rel).sort()).toEqual(['group/repo-b', 'repo-a']);
    const summaryA = repos.find((r) => r.rel === 'repo-a')!;
    expect(summaryA.changed).toBe(1);

    const statusBefore = await repoStatus(repoA);
    expect(statusBefore.files).toHaveLength(1);
    expect(statusBefore.files[0]).toMatchObject({
      path: 'hello.ts',
      untracked: true,
      staged: false,
      unstaged: true,
    });

    const untrackedDiff = await workingDiff(repoA, 'hello.ts', false);
    expect(untrackedDiff).toContain('+export const x = 1;');

    await stage(repoA, ['hello.ts']);
    const statusStaged = await repoStatus(repoA);
    expect(statusStaged.files[0]).toMatchObject({
      path: 'hello.ts',
      staged: true,
      untracked: false,
    });

    await unstage(repoA, ['hello.ts']);
    const statusUnstaged = await repoStatus(repoA);
    expect(statusUnstaged.files[0]).toMatchObject({
      path: 'hello.ts',
      staged: false,
      untracked: true,
    });

    await stage(repoA, ['hello.ts']);
    const committed = await commit(repoA, 'Initial commit');
    expect(committed.hash.length).toBeGreaterThanOrEqual(4);

    const log = await repoLog(repoA);
    expect(log.commits).toHaveLength(1);
    expect(log.commits[0]).toMatchObject({
      author: 'Test User',
      email: 'test@example.com',
      subject: 'Initial commit',
      files: 1,
      added: 1,
      removed: 0,
    });

    const detail = await commitShow(repoA, log.commits[0].hash);
    expect(detail.subject).toBe('Initial commit');
    expect(detail.files).toHaveLength(1);
    expect(detail.files[0].path).toBe('hello.ts');
    expect(detail.files[0].patch).toContain('+export const x = 1;');

    const listing = await listDir(repoA);
    expect(listing.entries.some((e) => e.name === '.git')).toBe(false);
    expect(listing.entries.map((e) => e.name)).toEqual(['hello.ts']);

    const read = await readFile(repoA, 'hello.ts');
    expect(read.kind).toBe('text');
    if (read.kind === 'text') {
      expect(read.text).toBe('export const x = 1;\n');
    }

    await expect(readFile(repoA, '../outside.txt')).rejects.toThrow(/escapes root/i);
  });
});
