import { describe, expect, it } from 'vitest';
import { plainBlock, plainLine, stripEscapes } from '../../src/core/plain-text.js';

/**
 * What a terminal is given of text devx did not write itself: a phone's message, a name, a command from a config file.
 * A terminal reads escape sequences as commands (clear the screen, move the cursor over a card, set the title, write the
 * clipboard), and bidi marks can reorder a line so that it reads as the opposite of what it says.
 */
describe('text that goes to a terminal', () => {
  it('drops colour, cursor and title sequences', () => {
    expect(stripEscapes('\u001b[31mred\u001b[0m')).toBe('red');
    expect(stripEscapes('a\u001b[2Jb')).toBe('ab');
    expect(stripEscapes('a\u001b[1;1Hb')).toBe('ab');
    expect(stripEscapes('t\u001b]0;title\u0007u')).toBe('tu');
    // A cut-out sequence leaves its tail as words, but never an escape for the terminal.
    expect(stripEscapes('x\u001b\u001b[5Dy')).toBe('x[5Dy');
    expect(stripEscapes('alone at the end\u001b')).toBe('alone at the end');
    for (const s of ['\u001b', '\u001b[', '\u001b]0;', 'a\u001b\u001bb']) expect(stripEscapes(s)).not.toContain('\u001b');
  });

  it('drops the marks that reorder a line (the trojan-source trick)', () => {
    // "Allow" with a right-to-left override in the middle would put the rest of the line the other way round.
    expect(stripEscapes('Al\u202elow')).toBe('Allow');
    expect(stripEscapes('a\u2066b\u2069c')).toBe('abc');
    expect(stripEscapes('zero\u200bwidth')).toBe('zerowidth');
    expect(stripEscapes('\ufeffbom')).toBe('bom');
  });

  it('keeps the letters of any alphabet, and their accents', () => {
    expect(stripEscapes('Привет, мир · 日本語 · مرحبا')).toBe('Привет, мир · 日本語 · مرحبا');
  });

  it('a card gets one line: control characters become spaces, spaces are folded, it is cut short', () => {
    expect(plainLine('Add\u0000the\u0007provider\n"x"?', 200)).toBe('Add the provider "x"?');
    expect(plainLine('a'.repeat(300))).toHaveLength(200);
    expect(plainLine(undefined)).toBe('');
  });

  it('a message keeps its line breaks and loses everything that steers a cursor', () => {
    expect(plainBlock('first\nsecond')).toBe('first\nsecond');
    expect(plainBlock('a\r\u001b[2Kb')).toBe('ab');
    expect(plainBlock('col\tcol')).toBe('col  col');
    expect(plainBlock('x\u0007y\u007fz')).toBe('xyz');
  });
});
