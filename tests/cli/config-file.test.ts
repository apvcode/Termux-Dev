import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import { backupPathFor, writeConfigAtomic, writeConfigAtomicSync } from '../../src/cli/config-file.js';

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-config-'));
  file = path.join(dir, '.devxrc.json');
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('writing the config file', () => {
  it('writes the file and reads it back', async () => {
    const text = JSON.stringify({ model: 'm', theme: 'nord' }, null, 2);
    const result = await writeConfigAtomic(file, text);
    expect(result.retries).toBe(0);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
    // Owner-only permissions: the file holds API keys.
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('keeps the version before it as .bak', async () => {
    fs.writeFileSync(file, '{"model":"old"}');
    await writeConfigAtomic(file, '{"model":"new"}');
    expect(fs.readFileSync(file, 'utf8')).toBe('{"model":"new"}');
    expect(fs.readFileSync(backupPathFor(file), 'utf8')).toBe('{"model":"old"}');
  });

  it('has no .bak on the very first save', async () => {
    await writeConfigAtomic(file, '{"model":"first"}');
    expect(fs.existsSync(backupPathFor(file))).toBe(false);
  });

  it('tries again when the rename is refused for a moment (antivirus, OneDrive), then succeeds', async () => {
    const realRename = fsp.rename.bind(fsp);
    let refused = 0;
    vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      if (refused < 2) {
        refused++;
        throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
      }
      return realRename(from as string, to as string);
    });

    const result = await writeConfigAtomic(file, '{"model":"saved"}', { sleep: async () => {} });
    expect(refused).toBe(2);
    expect(result.retries).toBe(2);
    expect(fs.readFileSync(file, 'utf8')).toBe('{"model":"saved"}');
  });

  it('gives up with a readable error when the file stays locked', async () => {
    vi.spyOn(fsp, 'rename').mockImplementation(async () => {
      throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    });
    await expect(writeConfigAtomic(file, '{}', { attempts: 3, sleep: async () => {} })).rejects.toThrow(/EBUSY.*resource busy or locked/);
    // Nothing half-written is left behind.
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('does not take a write that silently did nothing for a save', async () => {
    vi.spyOn(fsp, 'readFile').mockImplementation(async () => '{"model":"something else"}');
    await expect(writeConfigAtomic(file, '{"model":"mine"}')).rejects.toThrow(/reads back differently/);
  });

  it('does not fail because of a backup it cannot make', async () => {
    if (process.platform === 'win32') return;
    fs.mkdirSync(backupPathFor(file));           // a directory where the backup should go
    const result = await writeConfigAtomic(file, '{"ok":true}');
    expect(result.backup).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe('{"ok":true}');
  });

  it('writes synchronously for the last moment before the window closes', () => {
    fs.writeFileSync(file, '{"model":"old"}');
    writeConfigAtomicSync(file, '{"model":"last"}');
    expect(fs.readFileSync(file, 'utf8')).toBe('{"model":"last"}');
    expect(fs.readFileSync(backupPathFor(file), 'utf8')).toBe('{"model":"old"}');
  });
});
