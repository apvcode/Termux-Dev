/**
 * Splits CLI arguments using Windows-safe `CommandLineToArgvW` quote rules:
 * inside `"..."`, only `\"` (and `\\` immediately before `"`) are treated as escapes,
 * preserving literal Windows backslashes like `"C:\Program Files\nodejs\npx.cmd"`.
 */
export function splitCliArgs(input: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let inToken = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote === '"') {
      if (ch === '\\') {
        let bs = 1;
        while (i + bs < input.length && input[i + bs] === '\\') bs++;
        if (i + bs < input.length && input[i + bs] === '"') {
          cur += '\\'.repeat(Math.floor(bs / 2));
          if (bs % 2 === 1) {
            cur += '"';
            i += bs;
          } else {
            i += bs - 1;
          }
        } else {
          cur += '\\'.repeat(bs);
          i += bs - 1;
        }
      } else if (ch === '"') {
        quote = null;
      } else {
        cur += ch;
      }
      inToken = true;
    } else if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
      inToken = true;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
    } else if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(cur);
        cur = '';
        inToken = false;
      }
    } else {
      cur += ch;
      inToken = true;
    }
  }
  if (inToken) tokens.push(cur);
  return tokens;
}

/**
 * Formats an args array into a round-trip-safe CLI string, quoting entries with whitespace or quotes.
 */
export function formatCliArgs(args: string[]): string {
  return args
    .map((a) => {
      if (a === '') return '""';
      if (!/[\s"]/.test(a)) return a;
      let out = '';
      let bs = 0;
      for (const ch of a) {
        if (ch === '\\') {
          bs++;
          out += ch;
        } else if (ch === '"') {
          out += '\\'.repeat(bs + 1) + '"';
          bs = 0;
        } else {
          bs = 0;
          out += ch;
        }
      }
      out += '\\'.repeat(bs);
      return `"${out}"`;
    })
    .join(' ');
}
