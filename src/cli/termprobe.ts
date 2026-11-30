/**
 * What the terminal really does with the glyphs devx draws.
 *
 * `│ ─ ╭ ● ❯` and the rest are East-Asian "ambiguous": a terminal whose font falls back to a CJK
 * face, or whose locale is CJK, may draw them two cells wide while devx counts one. Every row of
 * a frame is then two cells longer than the layout thinks, which is one of the ways the prompt
 * ends up shifted by a row.
 *
 * The terminal itself is asked: a row of border glyphs is written, then `ESC [ 6 n`
 * ("where is the cursor?"). The answer gives the column, and the number of cells per glyph. It is
 * done once at start-up, and again after a resize on the idle prompt. Nothing is changed when the
 * terminal does not answer (a pipe, a multiplexer that swallows the query, a very slow link).
 */

import { columnsOf, frameBorder, frameMode, setFrameMode, type FrameMode } from './width.js';
import { trace } from '../core/trace.js';

export interface ProbeInput {
  isTTY?: boolean;
  isRaw?: boolean;
  setRawMode?(mode: boolean): unknown;
  resume?(): unknown;
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  removeListener(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
}

export interface ProbeOutput {
  isTTY?: boolean;
  columns?: number;
  write(chunk: string): unknown;
}

export interface ProbeIo {
  input: ProbeInput;
  output: ProbeOutput;
}

export interface ProbeResult {
  /** Cells of the terminal that answered, or null when it did not. */
  columns: number | null;
  /** Cells one border glyph took (1, 2, or something unexpected), or null. */
  glyphCells: number | null;
  /** Frame mode after the check. */
  mode: FrameMode;
  /** True when the mode changed, so the screen has to be drawn again. */
  changed: boolean;
}

const GLYPHS = 8;
/** Asked of the terminal as `ESC[row;colR`. */
const CURSOR_POSITION = /\x1b\[(\d+);(\d+)R/g;

let lastResult: ProbeResult | null = null;
let running: Promise<ProbeResult> | null = null;

/** The answer of the last check (used by /doctor). */
export function lastProbe(): ProbeResult | null {
  return lastResult;
}

/** Is the answer to a cursor-position query still on its way? Input received meanwhile may be that answer. */
export function probeInFlight(): boolean {
  return running !== null;
}

function applyGlyphWidth(glyphCells: number | null, columns: number | null): ProbeResult {
  const before = frameMode();
  if (glyphCells === 2) setFrameMode('wide');
  else if (glyphCells === 1) setFrameMode(isAsciiForced() ? 'ascii' : 'narrow');
  else if (glyphCells !== null) setFrameMode('ascii');
  const mode = frameMode();
  const result: ProbeResult = { columns, glyphCells, mode, changed: mode !== before };
  lastResult = result;
  trace('term-probe', { ...result, asciiForced: isAsciiForced() });
  return result;
}

/** `DEVX_ASCII_FRAME=1`: the rounded glyphs are not trusted at all (a font that shows boxes, say). */
function isAsciiForced(): boolean {
  return ['1', 'on', 'true', 'yes'].includes(String(process.env.DEVX_ASCII_FRAME ?? '').trim().toLowerCase());
}

/**
 * Measures one border glyph in cells.
 *
 * The caller has erased its frame, so the cursor sits at the start of an empty row: the row of
 * glyphs is written there and wiped again once the terminal has answered (or given up).
 */
export function probeFrameWidth(
  io: ProbeIo = { input: process.stdin as unknown as ProbeInput, output: process.stdout as unknown as ProbeOutput },
  options: { timeoutMs?: number } = {}
): Promise<ProbeResult> {
  if (running) return running;
  const { input, output } = io;
  if (!output.isTTY || !input.isTTY) {
    return Promise.resolve(lastResult ?? { columns: null, glyphCells: null, mode: frameMode(), changed: false });
  }

  // A terminal that answers does it in a millisecond; this is what a terminal that does not answer
  // (a multiplexer that swallows the question) costs in a frame that is not drawn.
  const timeoutMs = options.timeoutMs ?? 200;
  const wasRaw = !!input.isRaw;
  const glyph = frameBorder().v;

  const probe = new Promise<ProbeResult>((resolve) => {
    let buffer = '';
    let done = false;

    const finish = (glyphCells: number | null, columns: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      input.removeListener('data', onData);
      try {
        output.write('\r\x1b[2K');
      } catch {}
      if (!wasRaw) {
        try { input.setRawMode?.(false); } catch {}
      }
      const result = applyGlyphWidth(glyphCells, columns);
      // Cleared after the pending answer reaches whoever awaited this promise.
      queueMicrotask(() => { running = null; });
      resolve(result);
    };

    const onData = (chunk: Buffer | string) => {
      buffer += chunk.toString();
      // Several answers may pile up (one was asked on an earlier resize and this one now).
      let last: RegExpExecArray | null = null;
      for (const match of buffer.matchAll(CURSOR_POSITION)) last = match;
      if (!last) return;
      const col = Number(last[2]);
      const cells = col - 1; // the report is 1-based
      finish(cells % GLYPHS === 0 ? cells / GLYPHS : null, columnsOf(output.columns));
    };

    const timer = setTimeout(() => finish(null, columnsOf(output.columns)), timeoutMs);
    timer.unref?.();

    input.on('data', onData);
    if (!wasRaw) {
      try { input.setRawMode?.(true); } catch {}
    }
    input.resume?.();
    // The row of glyphs, then the question. The answer is `<row>;<col>` where col is 1-based,
    // so 8 one-cell glyphs from column 0 report column 9.
    try {
      output.write('\r' + glyph.repeat(GLYPHS) + '\x1b[6n');
    } catch {
      finish(null, null);
    }
  });

  running = probe;
  return probe;
}

/** For tests: forget the cached answer. */
export function resetProbe(): void {
  lastResult = null;
  running = null;
}
