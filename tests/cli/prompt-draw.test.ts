import { afterEach, describe, expect, it, vi } from 'vitest';
import { askPrompt } from '../../src/cli/prompt.js';
import { resetProbe } from '../../src/cli/termprobe.js';
import { displayWidth, resetColumns } from '../../src/cli/width.js';

/**
 * The prompt draws a block of rows and redraws it in place. With autowrap on, one row that is a
 * cell too wide takes two rows and every "up N rows" after it lands on the wrong line: the prompt
 * jumps a row up. What is written around the frame is checked here, byte for byte.
 */
describe('how the prompt draws its frame', () => {
  let writes: string[];
  let spy: ReturnType<typeof vi.spyOn>;

  const open = () => {
    writes = [];
    spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: any) => {
      writes.push(String(chunk));
      return true;
    }) as any);
    return askPrompt({});
  };

  afterEach(() => {
    spy?.mockRestore();
    resetProbe();
    resetColumns();
  });

  it('turns autowrap off around the rows and on again before it moves the cursor', async () => {
    const prompt = open();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const drawn = writes.filter((chunk) => chunk.includes('❯') || chunk.includes('\x1b[2K'));
    expect(drawn.length).toBeGreaterThan(0);
    const frame = drawn.join('');
    expect(frame).toContain('\x1b[?7l');
    expect(frame).toContain('\x1b[?7h');
    // Autowrap is back on by the time the cursor is put back on the line.
    expect(frame.lastIndexOf('\x1b[?7h')).toBeGreaterThan(frame.lastIndexOf('\x1b[?7l'));
    process.stdin.emit('data', Buffer.from('\x03'));
    await expect(prompt).resolves.toBe('__CANCEL__');
  });

  it('wipes the whole old frame when it is redrawn at a narrower width', async () => {
    // The terminal re-wraps the rows it already drew: a frame drawn at 120 columns takes several
    // rows at 60, so counting the lines of the old frame leaves its top on screen, and every
    // redraw after that adds another copy.
    process.stdout.columns = 120;
    const prompt = open();
    await new Promise((resolve) => setTimeout(resolve, 40));
    writes.length = 0;

    // The window got narrower and the next redraw comes from a key, not from the resize handler
    // (which erases the frame on its own): drawFrame has to wipe the old rows itself.
    process.stdout.columns = 60;
    process.stdin.emit('data', Buffer.from('x'));
    await new Promise((resolve) => setTimeout(resolve, 40));

    const text = writes.join('');
    // Up to the top of the old frame: 120 columns re-wrapped at 60 take two rows per line.
    const up = /\x1b\[(\d+)A/.exec(text);
    expect(up).not.toBeNull();
    expect(Number(up![1])).toBeGreaterThanOrEqual(2);
    // Everything under that point is wiped before the new rows are drawn.
    expect(text).toContain('\x1b[J');
    const afterWipe = text.slice(text.indexOf('\x1b[J'));
    const firstRow = afterWipe.split('\x1b[2K')[1] ?? '';
    expect(displayWidth(firstRow.split('\x1b[0m')[0])).toBeLessThanOrEqual(59);

    process.stdin.emit('data', Buffer.from('\x03'));
    await expect(prompt).resolves.toBe('__CANCEL__');
  });

  it('writes every row one cell short of the right edge at most', async () => {
    process.stdout.columns = 70;
    const prompt = open();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const text = writes.join('');
    // The rows of the frame are drawn with ESC[2K before each of them.
    const rows = text.split('\x1b[2K').slice(1);
    expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) {
      const line = row.split('\x1b[0m')[0];
      expect(displayWidth(line)).toBeLessThanOrEqual(69);
    }
    process.stdin.emit('data', Buffer.from('\x03'));
    await expect(prompt).resolves.toBe('__CANCEL__');
  });
});
