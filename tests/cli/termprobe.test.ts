import { afterEach, describe, expect, it } from 'vitest';
import { EventEmitter } from 'events';
import { lastProbe, probeFrameWidth, resetProbe } from '../../src/cli/termprobe.js';
import { frameBorder, frameMode, resetColumns, setFrameMode } from '../../src/cli/width.js';

/** A terminal that answers `ESC[6n` the way it is told to. */
function fakeTerminal(glyphCells: number | null, columns = 80) {
  const written: string[] = [];
  const emitter = new EventEmitter();
  const input: any = Object.assign(emitter, {
    isTTY: true,
    isRaw: false,
    modes: [] as boolean[],
    setRawMode(mode: boolean) { input.isRaw = mode; input.modes.push(mode); },
    resume() {},
  });
  const output = {
    isTTY: true,
    columns,
    write: (chunk: string) => {
      written.push(chunk);
      if (chunk.includes('\x1b[6n') && glyphCells !== null) {
        // 8 glyphs from column 0: the cursor ends at 1 + 8 * cells (the report is 1-based).
        setImmediate(() => emitter.emit('data', Buffer.from(`\x1b[1;${1 + 8 * glyphCells}R`)));
      }
      return true;
    },
  };
  return { io: { input, output }, written, input };
}

afterEach(() => {
  resetProbe();
  resetColumns();
  setFrameMode('narrow');
});

describe('the terminal-width check', () => {
  it('asks with a row of border glyphs and a cursor-position query, then takes the row away', async () => {
    const { io, written } = fakeTerminal(1);
    const result = await probeFrameWidth(io, { timeoutMs: 500 });

    const question = written.find((chunk) => chunk.includes('\x1b[6n'))!;
    expect(question).toContain(frameBorder().v.repeat(8) + '\x1b[6n');
    expect(result.glyphCells).toBe(1);
    expect(result.mode).toBe('narrow');
    expect(result.changed).toBe(false);
    // The row of glyphs is wiped again and the terminal is left as it was found.
    expect(written[written.length - 1]).toContain('\x1b[2K');
    expect(io.input.modes).toEqual([true, false]);
  });

  it('switches to the plain frame when the terminal draws the glyphs two cells wide', async () => {
    const { io } = fakeTerminal(2);
    const result = await probeFrameWidth(io, { timeoutMs: 500 });
    expect(result.glyphCells).toBe(2);
    expect(result.mode).toBe('wide');
    expect(result.changed).toBe(true);
    expect(frameMode()).toBe('wide');
    expect(frameBorder().h).toBe('-');
  });

  it('says nothing and changes nothing when the terminal does not answer', async () => {
    const { io } = fakeTerminal(null);
    const result = await probeFrameWidth(io, { timeoutMs: 30 });
    expect(result.glyphCells).toBeNull();
    expect(result.mode).toBe('narrow');
    expect(result.changed).toBe(false);
    expect(lastProbe()).toEqual(result);
  });

  /** A terminal whose answer to `ESC[6n` is written by the test (column is 1-based). */
  const answering = (column: number) => {
    const { io, input } = fakeTerminal(null, 80);
    const output = {
      ...io.output,
      write: (chunk: string) => {
        if (chunk.includes('\x1b[6n')) setImmediate(() => input.emit('data', Buffer.from(`\x1b[1;${column}R`)));
        return true;
      },
    };
    return { input, output };
  };

  it('falls back to the plain frame when a glyph takes three cells', async () => {
    const result = await probeFrameWidth(answering(25), { timeoutMs: 500 });   // 8 glyphs * 3
    expect(result.glyphCells).toBe(3);
    expect(result.mode).toBe('ascii');
    expect(frameMode()).toBe('ascii');
  });

  it('keeps the frame it has when the answer adds up to nothing whole', async () => {
    // A multiplexer that re-wraps the row (4 cells per glyph here): not a reason to change anything.
    const result = await probeFrameWidth(answering(5), { timeoutMs: 500 });
    expect(result.glyphCells).toBeNull();
    expect(result.mode).toBe('narrow');
    expect(result.changed).toBe(false);
  });

  it('does nothing at all without a terminal', async () => {
    const io = {
      input: { isTTY: false, on() {}, removeListener() {} } as any,
      output: { isTTY: false, columns: 80, write() { return true; } },
    };
    const result = await probeFrameWidth(io, { timeoutMs: 30 });
    expect(result.columns).toBeNull();
    expect(frameMode()).toBe('narrow');
  });

  it('leaves raw mode alone when the keyboard was already raw', async () => {
    const { io, input } = fakeTerminal(1);
    input.isRaw = true;
    await probeFrameWidth(io, { timeoutMs: 500 });
    expect(input.modes).toEqual([]);
  });
});
