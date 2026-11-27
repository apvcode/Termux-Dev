/**
 * Text that came from somewhere else (a phone, a tool, a config file) and is about to be drawn in a terminal. A terminal
 * reads escape sequences as commands: a message could clear the screen, move the cursor over a card of devx and paint its
 * own, or hide a part of a line with a bidi mark. Every place that shows text it did not write itself uses this.
 */

/** CSI (colour, cursor), OSC (window title, clipboard) and any other escape sequence. */
const ESCAPES = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)?|\u001b./g;

/** Marks that reorder what is around them: they can make `rm -rf ~` read as `~/fr -rm` and back. */
const REORDER = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** Escape sequences and reordering marks gone; the rest of the text, control characters included, is untouched. */
export function stripEscapes(text: unknown): string {
  // The last replace takes a lone ESC (at the end of the text, or one that an escape sequence was cut out of): a terminal
  // waits for what follows it and would swallow the next thing on the screen.
  return String(text ?? '').replace(ESCAPES, '').replace(REORDER, '').replace(/\u001b/g, '');
}

/** One line for a card (a question, a name, a command): everything but words becomes a space, and it is cut at [max]. */
export function plainLine(text: unknown, max = 200): string {
  return stripEscapes(text)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * A whole message for the terminal: escapes and the characters that steer a cursor are out, the line breaks stay (a message
 * keeps its shape), tabs become two spaces so that the rows of the message still add up.
 */
export function plainBlock(text: unknown): string {
  return stripEscapes(text)
    .replace(/\t/g, '  ')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '');
}
