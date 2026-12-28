import { describe, expect, it } from 'vitest';
import {
  buildWinCmdLine,
  formatCliArgs,
  isPathInsideRoot,
  isWinCmdShim,
  normalizePathForCompare,
  quoteCmdArg,
  splitCliArgs,
} from '../../src/core/win-proc.js';

describe('Windows process & path helpers', () => {
  it('detects Windows .cmd/.bat shims case-insensitively', () => {
    expect(isWinCmdShim('npx.cmd')).toBe(true);
    expect(isWinCmdShim('C:\\Program Files\\nodejs\\NPX.CMD')).toBe(true);
    expect(isWinCmdShim('run.bat')).toBe(true);
    expect(isWinCmdShim('node.exe')).toBe(false);
    expect(isWinCmdShim('/usr/bin/npx')).toBe(false);
  });

  it('quotes cmd.exe arguments safely including spaces, &, %, and trailing backslashes', () => {
    expect(quoteCmdArg('simple')).toBe('simple');
    expect(quoteCmdArg('C:\\Users\\John Doe\\Documents')).toBe('"C:\\Users\\John Doe\\Documents"');
    expect(quoteCmdArg('C:\\Users\\John Doe\\')).toBe('"C:\\Users\\John Doe\\\\"');
    expect(quoteCmdArg('https://example.com?a=1&b=2')).toBe('"https://example.com?a=1&b=2"');
    expect(quoteCmdArg('%APPDATA%')).toBe('""^%"APPDATA"^%""');
    expect(buildWinCmdLine('C:\\Program Files\\nodejs\\npx.cmd', ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\My Docs'])).toBe(
      '""C:\\Program Files\\nodejs\\npx.cmd" -y @modelcontextprotocol/server-filesystem "C:\\My Docs""',
    );
  });

  it('splits and formats CLI args while preserving Windows backslashes', () => {
    const input = '"C:\\Program Files\\nodejs\\npx.cmd" -y @example/server "C:\\Users\\John Doe\\Documents"';
    const parsed = splitCliArgs(input);
    expect(parsed).toEqual([
      'C:\\Program Files\\nodejs\\npx.cmd',
      '-y',
      '@example/server',
      'C:\\Users\\John Doe\\Documents',
    ]);
    expect(splitCliArgs(formatCliArgs(parsed))).toEqual(parsed);
  });

  it('handles Windows drive roots and case-insensitive normalization', () => {
    expect(normalizePathForCompare('C:\\', 'win32')).toBe('c:\\');
    expect(normalizePathForCompare('c:/', 'win32')).toBe('c:\\');
    expect(normalizePathForCompare('C:\\Users\\Alex\\repo\\', 'win32')).toBe('c:\\users\\alex\\repo');
    expect(normalizePathForCompare('c:/Users/Alex/repo', 'win32')).toBe('c:\\users\\alex\\repo');
    expect(normalizePathForCompare('/home/alex/repo/', 'linux')).toBe('/home/alex/repo');
    expect(isPathInsideRoot('C:\\', 'C:\\AGENTS.md', 'win32')).toBe(true);
    expect(isPathInsideRoot('C:\\Users\\Alex', 'c:\\users\\alex\\proj\\file.ts', 'win32')).toBe(true);
    expect(isPathInsideRoot('C:\\Users\\Alex', 'D:\\Other\\file.ts', 'win32')).toBe(false);
    expect(isPathInsideRoot('/home/alex', '/etc/passwd', 'linux')).toBe(false);
  });
});
