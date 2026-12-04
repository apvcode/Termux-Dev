import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clipLine,
  clipLines,
  columnsOf,
  resetColumns,
  ruleCells,
  setFrameMode,
  frameBorder,
  frameMode,
  columnAfter,
  rowsToTop,
  blockRows,
  eraseBlockSeq,
  displayWidth,
  padEndWidth,
  padStartWidth,
  sliceByWidth,
  stripAnsi,
  truncateWidth,
  wrapKeepSpaces,
  wrapText,
  wrapWidth,
} from '../../src/cli/width.js';

describe('displayWidth', () => {
  it('counts cells, not UTF-16 units', () => {
    expect(displayWidth('hello')).toBe(5);
    expect(displayWidth('привет')).toBe(6);        // Cyrillic is one cell per letter
    expect(displayWidth('日本語')).toBe(6);          // CJK: two cells each
    expect(displayWidth('\u{1F600}')).toBe(2);            // emoji: two cells, but length 2
    expect(displayWidth('a\u{1F600}b')).toBe(4);
    expect(displayWidth('é')).toBe(1);       // combining accent takes no cell
    expect(displayWidth('a​b')).toBe(2);      // zero width space
  });

  it('ignores ANSI colour sequences', () => {
    expect(displayWidth('\x1b[31mred\x1b[39m')).toBe(3);
    expect(displayWidth('\x1b[38;5;240m│\x1b[39m')).toBe(1);
    expect(stripAnsi('\x1b[1mbold\x1b[22m plain')).toBe('bold plain');
  });
});

describe('truncateWidth / padEndWidth / padStartWidth', () => {
  it('never exceeds the requested width and never splits a wide character', () => {
    expect(truncateWidth('hello world', 5)).toBe('hell…');
    expect(truncateWidth('hello', 5)).toBe('hello');
    expect(truncateWidth('日本語テキスト', 7)).toBe('日本語…');
    expect(displayWidth(truncateWidth('日本語テキスト', 6))).toBeLessThanOrEqual(6);
    expect(truncateWidth('abc', 0)).toBe('');
    expect(displayWidth(truncateWidth('a\u{1F600}b\u{1F600}c\u{1F600}d', 4))).toBeLessThanOrEqual(4);
  });

  it('pads by cells and leaves colour codes alone', () => {
    expect(padEndWidth('ab', 5)).toBe('ab   ');
    expect(padEndWidth('日本', 6)).toBe('日本  ');
    expect(padStartWidth('ab', 5)).toBe('   ab');
    expect(displayWidth(padEndWidth('\x1b[31mab\x1b[39m', 6))).toBe(6);
    expect(padEndWidth('toolong', 3)).toBe('toolong');
  });
});

describe('sliceByWidth / wrapWidth', () => {
  it('slices from a character index within a cell budget', () => {
    expect(sliceByWidth('abcdef', 2, 3)).toEqual({ text: 'cde', length: 3, cells: 3 });
    const wide = sliceByWidth('a日本b', 1, 3);
    expect(wide.text).toBe('日');            // the next wide char would need 2 more cells
    expect(wide.cells).toBe(2);
  });

  it('wraps by cells and keeps explicit newlines', () => {
    expect(wrapWidth('abcdefgh', 3)).toEqual(['abc', 'def', 'gh']);
    expect(wrapWidth('日本語', 4)).toEqual(['日本', '語']);
    expect(wrapWidth('a\n\nb', 10)).toEqual(['a', '', 'b']);
    for (const line of wrapWidth('привет \u{1F600} мир, это длинная строка', 8)) {
      expect(displayWidth(line)).toBeLessThanOrEqual(8);
    }
  });
});

describe('rowsToTop', () => {
  // A frame of 3 lines drawn at 100 columns, the cursor on the middle line at column 4.
  const widths = [100, 100, 100];

  it('is the number of lines above the cursor while the width is the same', () => {
    expect(rowsToTop(widths, 1, 4, 100)).toBe(1);
    expect(rowsToTop(widths, 2, 4, 100)).toBe(2);
    expect(rowsToTop(widths, 0, 4, 100)).toBe(0);
  });

  it('counts the rows the terminal made of lines it had to re-wrap in a narrower window', () => {
    // 100 columns -> 40: every line takes 3 rows
    expect(rowsToTop(widths, 1, 4, 40)).toBe(3);
    expect(rowsToTop(widths, 2, 4, 40)).toBe(6);
    // 100 -> 60: two rows each
    expect(rowsToTop(widths, 2, 4, 60)).toBe(4);
  });

  it('adds the rows of a cursor that now sits on a wrapped part of its own line', () => {
    expect(rowsToTop(widths, 1, 90, 40)).toBe(3 + 2);
  });

  it('does not change when the window gets wider (lines stay one row)', () => {
    expect(rowsToTop(widths, 2, 4, 200)).toBe(2);
    expect(rowsToTop([10, 0, 5], 2, 0, 80)).toBe(2); // an empty line is still a row
  });

  it('is safe with nothing drawn or a zero width', () => {
    expect(rowsToTop([], 0, 0, 80)).toBe(0);
    expect(rowsToTop(widths, 1, 0, 0)).toBeGreaterThanOrEqual(0);
  });
});

describe('blockRows', () => {
  it('is the number of lines while the window is as wide as the lines', () => {
    expect(blockRows([100, 100, 100], 100)).toBe(3);
    expect(blockRows([], 80)).toBe(0);
    expect(blockRows([10, 0, 5], 80)).toBe(3); // an empty line is still a row
  });

  it('counts the rows a narrower window makes of the lines', () => {
    expect(blockRows([120, 120], 90)).toBe(4);
    expect(blockRows([120, 120, 74], 40)).toBe(3 + 3 + 2);
  });

  it('never counts fewer rows than lines, whatever the terminal does with them', () => {
    // A terminal that cuts the lines instead of re-wrapping them keeps one row per line.
    expect(blockRows([200, 200, 200], 40)).toBeGreaterThanOrEqual(3);
    expect(blockRows([1, 1, 1], 40)).toBe(3);
  });
});

describe('eraseBlockSeq', () => {
  // A frame of 3 lines drawn at 120 columns, the cursor on the middle line at column 4.
  const widths = [120, 120, 120];

  it('takes the cursor to the top of the block in a window that got narrower', () => {
    // 120 -> 90: every line above the cursor takes 2 rows, so the top is 2 rows up.
    expect(eraseBlockSeq(widths, 1, 4, 90)).toBe(2);
    expect(eraseBlockSeq(widths, 2, 4, 90)).toBe(4);
  });

  it('never goes up fewer rows than the line number of the cursor', () => {
    // A terminal that cut the lines keeps one row per line: the line number is what gets to the top.
    expect(eraseBlockSeq([120, 120, 120], 2, 4, 90)).toBeGreaterThanOrEqual(2);
    expect(eraseBlockSeq([10, 10, 10], 2, 4, 120)).toBe(2);
  });

  it('is the line number of the cursor when the width did not change', () => {
    expect(eraseBlockSeq(widths, 1, 4, 120)).toBe(1);
    expect(eraseBlockSeq(widths, 0, 4, 120)).toBe(0);
  });

  it('does not go up more than the rows the lines take when the window got wider', () => {
    // Wider window: the lines stay one row each, so the cursor row is the whole answer.
    expect(eraseBlockSeq(widths, 2, 4, 200)).toBe(2);
  });

  it('is safe with nothing drawn', () => {
    expect(eraseBlockSeq([], 0, 0, 80)).toBe(0);
    expect(eraseBlockSeq([120], 0, 0, 80)).toBe(0);
  });
});


describe('wrapText: words are not torn apart', () => {
  it('breaks at spaces', () => {
    expect(wrapText('привет мир как дела', 10)).toEqual(['привет мир', 'как дела']);
  });

  it('cuts only the word that is longer than the line, and the words around it stay whole', () => {
    const url = 'https://example.com/a/very/long/path/that/does/not/fit';
    const rows = wrapText(`привет мир ${url} и ещё слова`, 20);
    expect(rows.every((r) => displayWidth(r) <= 20)).toBe(true);
    expect(rows[0]).toBe('привет мир');
    // The pieces of the url put together give the url back, and the short words are all there, whole.
    const flat = rows.join(' ');
    for (const w of ['привет', 'мир', 'и', 'ещё', 'слова']) expect(flat.split(' ')).toContain(w);
    expect(rows.slice(1).join('').startsWith(url)).toBe(true);
  });

  it('still wraps text without spaces anywhere (Chinese, Japanese)', () => {
    expect(wrapText('日本語日本語', 8)).toEqual(['日本語日', '本語']);
  });
});

describe('wrapKeepSpaces', () => {
  it('never cuts a word that fits on a line (проект is not про / ект)', () => {
    const rows = wrapKeepSpaces('ознакомься с проектом привет', 20);
    expect(rows).toEqual(['ознакомься с', 'проектом привет']);
    for (const r of wrapKeepSpaces('привет '.repeat(20).trim(), 17)) expect(r).toMatch(/^(привет ?)+$/);
  });

  it('keeps explicit newlines, blank lines, indentation and inner spacing', () => {
    expect(wrapKeepSpaces('a\n\n  b   c', 20)).toEqual(['a', '', '  b   c']);
  });

  it('drops the space where a line is broken, so no row starts or ends with one', () => {
    for (const r of wrapKeepSpaces('one two three four five six seven eight nine ten', 11)) {
      expect(r).toBe(r.trim());
      expect(displayWidth(r)).toBeLessThanOrEqual(11);
    }
  });

  it('puts a word that is too long for a line on its own, cut by cells, and goes on after it', () => {
    const rows = wrapKeepSpaces(`see ${'x'.repeat(25)} now`, 10);
    expect(rows).toEqual(['see', 'xxxxxxxxxx', 'xxxxxxxxxx', 'xxxxx now']);
  });

  it('counts wide characters as two cells and loses no character', () => {
    const text = 'привет \u{1F600} мир, 日本語日本語日本語 конец';
    const rows = wrapKeepSpaces(text, 9);
    expect(rows.every((r) => displayWidth(r) <= 9)).toBe(true);
    expect(rows.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
  });
});

describe('columnAfter', () => {
  it('counts cells after the text, ignoring escape sequences', () => {
    expect(columnAfter(0, 'abc', 80)).toBe(3);
    expect(columnAfter(3, '\x1b[31mde\x1b[0m', 80)).toBe(5);
    expect(columnAfter(0, '\x1b]0;title\x07abc', 80)).toBe(3);
  });

  it('goes to column 0 on a line break or a carriage return', () => {
    expect(columnAfter(10, 'abc\nde', 80)).toBe(2);
    expect(columnAfter(10, 'abc\r', 80)).toBe(0);
  });

  it('counts a wide character as two cells and a combining mark as none', () => {
    expect(columnAfter(0, '日本', 80)).toBe(4);
    expect(columnAfter(0, 'e\u0301', 80)).toBe(1);
  });

  it('wraps at the right edge, and holds the cursor in the last column until the next character', () => {
    expect(columnAfter(0, 'a'.repeat(10), 10)).toBe(10);     // the last column is full: the cursor waits there
    expect(columnAfter(10, 'b', 10)).toBe(1);                // the next character starts a new row
    expect(columnAfter(0, 'a'.repeat(13), 10)).toBe(3);
    expect(columnAfter(9, '日', 10)).toBe(2);                // a wide character that does not fit moves to the next row
  });
});

describe('the width of the glyphs devx draws itself', () => {
  const savedEnv = process.env.DEVX_AMBIGUOUS_WIDE;
  afterEach(() => {
    setFrameMode('narrow');
    if (savedEnv === undefined) delete process.env.DEVX_AMBIGUOUS_WIDE;
    else process.env.DEVX_AMBIGUOUS_WIDE = savedEnv;
  });

  it('counts the box glyphs as one cell by default, and as two in the wide mode', () => {
    setFrameMode('narrow');
    expect(displayWidth('│─╭╮╰╯━●◆▲❯◈')).toBe(12);
    expect(displayWidth('❯ hello')).toBe(7);

    setFrameMode('wide');
    expect(displayWidth('│─╭╮╰╯━●◆▲❯◈')).toBe(24);
    expect(displayWidth('❯ hello')).toBe(8);
    // Text that is not ours keeps its width.
    expect(displayWidth('привет')).toBe(6);
    expect(displayWidth('日本語')).toBe(6);
  });

  it('switches to the plain border together with the wide mode, and back', () => {
    setFrameMode('narrow');
    expect(frameBorder()).toMatchObject({ tl: '╭', h: '─', v: '│' });
    setFrameMode('wide');
    expect(frameBorder()).toMatchObject({ tl: '+', h: '-', v: '|' });
    setFrameMode('ascii');
    expect(frameMode()).toBe('ascii');
    expect(frameBorder()).toMatchObject({ h: '-' });
    setFrameMode('narrow');
    expect(frameMode()).toBe('narrow');
    expect(frameBorder()).toMatchObject({ h: '─' });
  });

  it('takes DEVX_AMBIGUOUS_WIDE=1 as the wide mode', async () => {
    vi.resetModules();
    process.env.DEVX_AMBIGUOUS_WIDE = '1';
    const fresh = await import('../../src/cli/width.js');
    expect(fresh.frameMode()).toBe('wide');
    expect(fresh.displayWidth('─')).toBe(2);
    delete process.env.DEVX_AMBIGUOUS_WIDE;
    vi.resetModules();
  });
});

describe('columnsOf', () => {
  afterEach(() => resetColumns());

  it('refuses 0 and undefined, and keeps the last width the terminal really reported', () => {
    resetColumns();
    expect(columnsOf(120)).toBe(120);
    // A ConPTY reports 0 for a moment after a resize: 80 would be a frame for the wrong width.
    expect(columnsOf(0)).toBe(120);
    expect(columnsOf(undefined)).toBe(120);
    expect(columnsOf(NaN)).toBe(120);
    expect(columnsOf(64)).toBe(64);
  });

  it('falls back to the environment, then to 80, before any width was seen', () => {
    resetColumns();
    const saved = process.env.COLUMNS;
    process.env.COLUMNS = '100';
    expect(columnsOf(undefined)).toBe(100);
    delete process.env.COLUMNS;
    resetColumns();
    expect(columnsOf(undefined)).toBe(80);
    if (saved !== undefined) process.env.COLUMNS = saved;
  });
});

describe('clipLine / clipLines', () => {
  it('cuts to the cells asked for and keeps the colours', () => {
    // A cut closes the style it happened in (the reset is invisible, displayWidth counts the text).
    expect(clipLine('abcdef', 4)).toBe('abcd\x1b[0m');
    expect(stripAnsi(clipLine('\x1b[31mabcdef\x1b[39m', 4))).toBe('abcd');
    expect(clipLine('\x1b[31mabcdef\x1b[39m', 4)).toContain('\x1b[0m');
    expect(displayWidth(clipLine('\x1b[31mабвгд\x1b[39m', 3))).toBe(3);
  });

  it('never splits a wide character', () => {
    expect(clipLine('日本語', 3)).toBe('日\x1b[0m');
    expect(displayWidth(clipLine('日本語', 3))).toBe(2);
  });

  it('leaves a line that fits alone, and cuts every line of a frame', () => {
    expect(clipLine('abc', 10)).toBe('abc');
    const lines = clipLines(['12345678', 'ok'], 5);
    expect(lines[0]).toBe('1234\x1b[0m');
    expect(lines[1]).toBe('ok');
    // One cell short of the edge: the last cell of a row makes some terminals hold the cursor there.
    expect(displayWidth(clipLines(['x'.repeat(200)], 80)[0])).toBe(79);
  });

  it('draws a rule in cells, with a space for a half cell', () => {
    expect(ruleCells('─', 5)).toBe('─────');
    expect(displayWidth(ruleCells('─', 5))).toBe(5);
    setFrameMode('wide');
    // In the wide mode the plain rule is used, which is one cell again.
    expect(ruleCells(frameBorder().h, 5)).toBe('-----');
    setFrameMode('narrow');
  });
});

describe('a broken escape sequence in a line', () => {
  it('is dropped instead of being written to the terminal', () => {
    expect(clipLine('a\x1bb', 10)).toBe('ab');
    expect(stripAnsi(clipLine('\x1b[31mab\x1b', 10))).toBe('ab');
  });
});
