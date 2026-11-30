import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { reportRuntimeError, runtimeLogFile } from '../../src/cli/runtime_errors.js';

const originalExitCode = process.exitCode;
let dir: string;
let logFile: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-runtime-'));
  logFile = path.join(dir, 'runtime.log');
  process.env.DEVX_RUNTIME_LOG = logFile;
});

afterEach(() => {
  process.exitCode = originalExitCode;
  delete process.env.DEVX_RUNTIME_LOG;
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const logged = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '');

describe('runtime errors', () => {
  it('writes the stack to the log file, not into the live frame', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('Request failed');
    reportRuntimeError(error);

    // The full stack is kept, with the place it happened in.
    expect(logged()).toContain('Error: Request failed');
    expect(logged()).toContain('runtime_errors.test.ts');
    // Only the first line and where the rest is go to the screen.
    expect(log).toHaveBeenCalledWith('\n[devx runtime error]:', 'Error: Request failed');
    expect(log.mock.calls[0][1]).not.toContain('\n    at ');
    expect(String(log.mock.calls[1][0])).toContain(runtimeLogFile());
  });

  it('marks failure and cancels the active operation', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const abort = vi.fn();
    reportRuntimeError(new Error('boom'), abort);
    expect(process.exitCode).toBe(1);
    expect(abort).toHaveBeenCalledOnce();
  });

  it('reports rejection reasons that are not Error objects', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    reportRuntimeError('Connection lost');
    expect(log).toHaveBeenCalledWith('\n[devx runtime error]:', 'Connection lost');
    expect(logged()).toContain('Connection lost');
  });

  it('survives a log file that cannot be written', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    // A directory where the file should be: the write fails, the report still happens.
    fs.mkdirSync(logFile, { recursive: true });
    expect(() => reportRuntimeError(new Error('still reported'))).not.toThrow();
    expect(log).toHaveBeenCalledWith('\n[devx runtime error]:', 'Error: still reported');
  });
});
