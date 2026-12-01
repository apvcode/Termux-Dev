import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { backupPathFor, writeFileAtomic, writeFileAtomicSync } from '../../src/core/atomic-file.js';

let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'devx-atomic-')); });
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(dir, { recursive: true, force: true }); });

describe('writing a file atomically', () => {
  it('keeps the old version of a big file without copying its bytes', async () => {
    if (process.platform === 'win32') return; // a hard link needs the same volume, and the mode says nothing here
    const file = path.join(dir, 'chat.json');
    await fs.writeFile(file, '{"old":true}');
    const before = await fs.stat(file);
    await writeFileAtomic(file, '{"new":true}');
    const backup = await fs.stat(backupPathFor(file));
    // Same inode: the backup is a second name for the old bytes, not a copy of them.
    expect(backup.ino).toBe(before.ino);
    expect(await fs.readFile(backupPathFor(file), 'utf8')).toBe('{"old":true}');
    expect(await fs.readFile(file, 'utf8')).toBe('{"new":true}');
  });

  it('replaces an older backup with the version it is replacing', async () => {
    const file = path.join(dir, 'chat.json');
    await fs.writeFile(file, 'one');
    await writeFileAtomic(file, 'two');
    await writeFileAtomic(file, 'three');
    expect(await fs.readFile(backupPathFor(file), 'utf8')).toBe('two');
    expect(await fs.readFile(file, 'utf8')).toBe('three');
  });

  it('makes the write durable on request, and leaves no temporary file behind', async () => {
    const file = path.join(dir, 'nested', 'chat.json');
    const result = await writeFileAtomic(file, '{"ok":true}', { durable: true });
    expect(result.retries).toBe(0);
    expect(await fs.readFile(file, 'utf8')).toBe('{"ok":true}');
    expect((await fs.readdir(path.dirname(file))).filter((n) => n.includes('.tmp'))).toEqual([]);
  });

  it('writes synchronously when the process is going down', async () => {
    const file = path.join(dir, 'chat.json');
    await fs.writeFile(file, 'old');
    writeFileAtomicSync(file, 'new');
    expect(await fs.readFile(file, 'utf8')).toBe('new');
    expect(await fs.readFile(backupPathFor(file), 'utf8')).toBe('old');
  });
});
