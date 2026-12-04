import { blockRows, clipLines, columnsOf, displayWidth, noWrap } from './width.js';

export interface BlockOutput {
  write(chunk: string): unknown;
  columns?: number;
  on?: (event: string, listener: () => void) => unknown;
  off?: (event: string, listener: () => void) => unknown;
}

/**
 * A block of terminal rows that is redrawn in place.
 *
 * The cursor rests on the last row of the block. A redraw goes back up to the first row,
 * rewrites every row and wipes the rows left over from a taller previous version, so the
 * screen never grows however often the content changes. The cursor is hidden while the
 * block is on screen.
 *
 * The way back up is counted in rows of the screen, not in lines of the block: when the window
 * gets narrower the terminal wraps the lines it already drew onto more rows, and going up by the
 * number of lines would leave the top of the old block on screen (the block would show up twice).
 */
export class LiveBlock {
  /** Visible width of each line of the block as it was drawn. */
  private widths: number[] = [];

  constructor(private out: BlockOutput) {}

  /** Number of lines of the block on screen. */
  get height(): number {
    return this.widths.length;
  }

  private columns(): number {
    // columns is 0 or missing on a ConPTY right after a resize: the last good value is used then.
    return columnsOf(this.out.columns ?? process.stdout.columns);
  }

  /**
   * Rows of the screen the given lines take at the current width. The terminal may have re-wrapped
   * them since they were drawn (the window got narrower), so this is the larger of "re-wrapped on
   * the new width" and "one row per line": a count that is too small leaves the top of the old
   * block on screen, and every redraw after that adds another copy of it.
   */
  private rowsOf(widths: number[]): number {
    return blockRows(widths, this.columns());
  }

  /** Rows up to the top of the block from its last row, the one the cursor rests on. */
  private rowsUp(widths: number[]): number {
    const rows = this.rowsOf(widths);
    return rows > 0 ? rows - 1 : 0;
  }

  draw(lines: string[]): void {
    const cols = this.columns();
    // Autowrap off and every row cut to the terminal's width: a row that is a cell too wide must be
    // cut, not wrapped, or it takes two rows and every "up N rows" after it lands on the wrong line.
    const shown = clipLines(lines, cols);
    const up = this.rowsUp(this.widths);
    let buf = '\x1b[?25l';
    if (up > 0) buf += `\x1b[${up}A`;
    buf += '\r';
    buf += shown.map((line) => '\x1b[2K' + line + '\x1b[0m').join('\n');
    // Everything under the last row goes: rows left over from a taller block, and the rows the
    // terminal made of the old block's lines when it re-wrapped them in a narrower window.
    buf += '\x1b[J';
    this.out.write(noWrap(buf));
    this.widths = shown.map((line) => displayWidth(line));
  }

  /** Removes the block from the screen and shows the cursor again. */
  erase(): void {
    const up = this.rowsUp(this.widths);
    if (this.widths.length === 0) {
      this.out.write('\x1b[?25h');
      return;
    }
    this.out.write(`\r${up > 0 ? `\x1b[${up}A` : ''}\x1b[J\x1b[?25h`);
    this.widths = [];
  }

  /** Leaves what is drawn on the screen as it is: the cursor comes back under it and the next draw starts a new block. */
  release(): void {
    if (this.widths.length === 0) {
      this.out.write('\x1b[?25h');
      return;
    }
    this.out.write('\n\x1b[?25h');
    this.widths = [];
  }

  /**
   * Calls `redraw` when the window is resized, so the block is drawn again at the new width.
   * Returns the function that stops watching (call it when the panel closes).
   */
  watchResize(redraw: () => void): () => void {
    this.out.on?.('resize', redraw);
    return () => {
      this.out.off?.('resize', redraw);
    };
  }
}
