import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCheckpoint } from '../../src/core/checkpoint.js';

const hasGit = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

const cleanupDirs: string[] = [];
afterEach(() => {
  while (cleanupDirs.length > 0) {
    const d = cleanupDirs.pop()!;
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
});

describe.skipIf(!hasGit)('SessionRuntime persistent checkpoints & revertTurnFiles', () => {
  it('reverts turn files using persisted checkpoint SHA even after in-memory cache is cleared, without mutating chat history', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-rt-cp-'));
    cleanupDirs.push(tmpRoot);
    const repo = path.join(tmpRoot, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo, env: gitEnv });
    const targetFile = path.join(repo, 'a.txt');
    fs.writeFileSync(targetFile, 'v1\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: repo, env: gitEnv });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo, env: gitEnv });

    const cfgPath = path.join(tmpRoot, 'devxrc.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      provider: 'fake',
      model: 'm1',
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: 'k',
      maxContextTokens: 50000,
    }));

    const prevCfg = process.env.DEVX_CONFIG_PATH;
    const prevSessions = process.env.DEVX_SESSIONS_DIR;
    process.env.DEVX_CONFIG_PATH = cfgPath;
    process.env.DEVX_SESSIONS_DIR = path.join(tmpRoot, 'sessions');

    try {
      const { SessionRuntime } = await import('../../src/remote/runtime.js');
      const rt = new SessionRuntime({
        cwd: repo,
        clientType: 'desktop',
        emit: () => {},
        rpc: async () => '',
        providerFactory: () => ({
          id: 'fake',
          chat: async () => ({ content: 'ok', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } }),
        }),
      });
      await rt.init();

      const cp = (await createCheckpoint(repo))!;
      expect(cp).toBeTruthy();

      const history = (rt as any).history;
      history.addMessage({ role: 'user', content: 'edit a.txt', checkpoint: cp.sha } as any);
      history.addMessage({ role: 'assistant', content: 'done editing' } as any);
      const beforeCount = history.getMessages().length;

      // Simulate file edit during turn and process restart clearing in-memory checkpoint map
      fs.writeFileSync(targetFile, 'v2\n', 'utf8');
      if ((rt as any).checkpoints instanceof Map) {
        (rt as any).checkpoints.clear();
      }

      const res = await rt.revertTurnFiles(0);
      expect(res.ok).toBe(true);
      expect(res.restoredFiles).toBeGreaterThanOrEqual(1);
      expect(fs.readFileSync(targetFile, 'utf8')).toBe('v1\n');
      expect(history.getMessages().length).toBe(beforeCount);

      // Out-of-bounds turn index fails cleanly without modifying files
      fs.writeFileSync(targetFile, 'v3\n', 'utf8');
      const oob = await rt.revertTurnFiles(99);
      expect(oob.ok).toBe(false);
      expect(fs.readFileSync(targetFile, 'utf8')).toBe('v3\n');

      await rt.close();
    } finally {
      if (prevCfg === undefined) delete process.env.DEVX_CONFIG_PATH;
      else process.env.DEVX_CONFIG_PATH = prevCfg;
      if (prevSessions === undefined) delete process.env.DEVX_SESSIONS_DIR;
      else process.env.DEVX_SESSIONS_DIR = prevSessions;
    }
  });
});
