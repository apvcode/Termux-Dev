import { Message, TokenUsage } from '../core/types.js';
import { PriceContext, priceUsage } from '../core/prices.js';
import { trace } from '../core/trace.js';

/** A slow model may think for minutes without a byte: the limit is generous, it is there for a dead connection. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 300_000;

/**
 * Gives up on a request that has gone silent. On a phone the connection can die without the app
 * noticing (the network changes, the app sleeps), and the request would wait for ever. The timer
 * starts with the request and starts over with every piece of data that arrives.
 *
 * `signal` is aborted when the time is up or when the caller's own signal is aborted; `timedOut`
 * tells the two apart. The error it makes has the code ETIMEDOUT, which devx treats as a lost
 * connection: the request is sent again.
 */
export class RequestWatchdog {
  private controller = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  private fired = false;
  private unlink?: () => void;

  constructor(private ms: number, parent?: AbortSignal) {
    if (parent) {
      if (parent.aborted) this.controller.abort();
      else {
        const onAbort = () => this.controller.abort();
        parent.addEventListener('abort', onAbort, { once: true });
        this.unlink = () => parent.removeEventListener('abort', onAbort);
      }
    }
    this.touch();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get timedOut(): boolean {
    return this.fired;
  }

  /** Something arrived: the clock starts over. */
  touch(): void {
    if (!(this.ms > 0) || this.fired || this.controller.signal.aborted) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.fired = true;
      // The request is given up and sent again; a freeze that ends like this should be explainable later.
      trace('request-silent', { ms: this.ms });
      this.controller.abort();
    }, this.ms);
    this.timer.unref?.();
  }

  stop(): void {
    clearTimeout(this.timer);
    this.unlink?.();
    this.unlink = undefined;
  }

  error(): Error {
    const seconds = Math.round(this.ms / 1000);
    return Object.assign(new Error(`No response from the server for ${seconds} s (the connection may have dropped)`), { code: 'ETIMEDOUT' });
  }
}

/**
 * The indexes of the messages whose pictures are really sent. Only the newest pictures go out in
 * full; older ones become a `[Attached Image: path]` note, which keeps a long chat cheap (the
 * model can read the file again if it needs to). Pictures that parallel tool calls returned in
 * one step belong together, so they are all kept.
 */
export function imagesToSend(messages: Message[]): Set<number> {
  const keep = new Set<number>();
  const imgIndices: number[] = [];
  messages.forEach((m, i) => {
    if (m.images && m.images.length > 0) imgIndices.push(i);
  });
  if (imgIndices.length === 0) return keep;
  // Keep up to the 2 most recent image-bearing messages (e.g. screenshot + zoom, or kb_top + kb_mid),
  // plus any parallel tool images in the latest turn, capped at 4 messages total.
  const MAX_KEEP = 4;
  const latest = imgIndices[imgIndices.length - 1];
  keep.add(latest);
  if (messages[latest].role === 'tool') {
    for (let j = latest - 1; j >= 0 && messages[j].role === 'tool' && keep.size < MAX_KEEP; j--) {
      if (messages[j].images?.length) keep.add(j);
    }
  }
  if (keep.size < MAX_KEEP && imgIndices.length >= 2) {
    const prev = imgIndices[imgIndices.length - 2];
    keep.add(prev);
  }
  return keep;
}

/**
 * Escapes raw unescaped control characters (\n, \r, \t) inside quoted JSON string literals
 * without altering structural whitespace or fabricating missing closing quotes/braces.
 */
function escapeControlCharsInStrings(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out += `\\u${code.toString(16).padStart(4, '0')}`;
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
}

/** Finds the end index (exclusive) of the first balanced JSON object starting at `{`. */
function findFirstJsonObjectEnd(s: string): number {
  const start = s.indexOf('{');
  if (start === -1) return -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else {
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return i + 1;
      }
    }
  }
  return -1;
}

function tryParseObject(candidate: string): { ok: true; value: any } | { ok: false; nonObject?: boolean } {
  try {
    const value = JSON.parse(candidate);
    if (value && typeof value === 'object' && !Array.isArray(value)) return { ok: true, value };
    return { ok: false, nonObject: true };
  } catch {
    return { ok: false };
  }
}

/**
 * Parses the JSON arguments of a tool call. Invalid JSON is reported instead of being
 * silently replaced by `{}` (a truncated write_file would otherwise look like an empty call).
 */
export function parseToolArguments(raw: string | undefined | null): { args: any; error?: string } {
  if (!raw || !raw.trim()) return { args: {} };

  // 1. Fast path: valid JSON as-is.
  const direct = tryParseObject(raw);
  if (direct.ok) return { args: direct.value };
  if (direct.nonObject) return { args: {}, error: 'Tool arguments must be a JSON object.' };

  // 2. Safe repairs ONLY when the JSON structure is complete (never fabricate missing closing braces/quotes).
  let cleaned = raw.trim();
  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) cleaned = fenceMatch[1].trim();

  const candidates = [cleaned];
  const escaped = escapeControlCharsInStrings(cleaned);
  if (escaped !== cleaned) candidates.push(escaped);

  for (const c of candidates) {
    const res = tryParseObject(c);
    if (res.ok) return { args: res.value };
    if (res.nonObject) return { args: {}, error: 'Tool arguments must be a JSON object.' };

    // Handle a single extra trailing `}` or identical concatenated duplicate `{...}{...}` emitted by some gateways.
    const start = c.indexOf('{');
    if (start === 0) {
      const end = findFirstJsonObjectEnd(c);
      if (end > 0 && end < c.length) {
        const firstSlice = c.slice(0, end);
        const rest = c.slice(end).trim();
        const firstParsed = tryParseObject(firstSlice);
        if (firstParsed.ok && (rest === '}' || rest === '' || rest === firstSlice.trim())) {
          return { args: firstParsed.value };
        }
      }
    }
  }

  const trimmed = raw.trim();
  const looksTruncated = trimmed.startsWith('{') && findFirstJsonObjectEnd(trimmed) === -1;
  const diag = looksTruncated
    ? ` (received ${raw.length} chars, unterminated object)`
    : ` (received ${raw.length} chars, malformed syntax)`;

  return {
    args: {},
    error:
      'The tool arguments were not valid JSON - the response was most likely cut off by the output token limit' +
      diag +
      '. Nothing was executed. Retry with a smaller payload (for example, split a large file into several smaller writes).'
  };
}

/** What the user should see while a tool call is still being written: the path, command or query. */
export function toolTargetHint(args: string): string | undefined {
  if (!args) return undefined;
  const pathMatch = args.match(/"(?:path|filePath|targetFile)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/);
  if (pathMatch && pathMatch[1]) return pathMatch[1];
  const cmdMatch = args.match(/"(?:command|cmd)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/);
  if (cmdMatch && cmdMatch[1]) return cmdMatch[1].length > 30 ? cmdMatch[1].slice(0, 27) + '...' : cmdMatch[1];
  const qMatch = args.match(/"(?:query|pattern)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/);
  if (qMatch && qMatch[1]) return `"${qMatch[1]}"`;
  return undefined;
}

/** The message inside an error body of either API ({error:{message}} or {message}). */
export function errorMessageOf(text: string): string {
  try {
    const parsed = JSON.parse(text);
    if (parsed?.error?.message) return String(parsed.error.message);
    if (typeof parsed?.error === 'string') return parsed.error;
    if (parsed?.message) return String(parsed.message);
  } catch {}
  return text;
}

/** What stands in the message when the model cannot read images. */
export function imageNotSentText(paths: string[]): string {
  return paths.map((p) => `[Attached Image: ${p} - not sent, this model cannot read images]`).join(' ');
}

export interface ProviderOptions {
  /** false: the model is known to take text only, images are replaced by a note. */
  images?: boolean;
  /**
   * How long a request may stay silent (no response, no new data of the stream) before it is given
   * up and sent again. 0 turns the limit off; missing: DEFAULT_REQUEST_TIMEOUT_MS.
   */
  timeoutMs?: number;
  /** Where to look for prices and the user's own price overrides. */
  price?: Omit<PriceContext, 'model'>;
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** Usage of an OpenAI-format response, with the cost worked out. */
export function openAiUsage(raw: any, ctx: PriceContext, fallback?: { prompt: number; completion: number }): TokenUsage {
  const promptTokens = count(raw?.prompt_tokens) || fallback?.prompt || 0;
  const completionTokens = count(raw?.completion_tokens) || fallback?.completion || 0;
  const cacheRead =
    count(raw?.prompt_tokens_details?.cached_tokens) || count(raw?.cache_read_input_tokens) || count(raw?.prompt_cache_hit_tokens);
  const cacheWrite =
    count(raw?.prompt_tokens_details?.cache_write_tokens) || count(raw?.prompt_tokens_details?.cache_creation_tokens) || count(raw?.cache_creation_input_tokens);
  const reasoning = count(raw?.completion_tokens_details?.reasoning_tokens);

  // The endpoint sent no token counts: the numbers are our own estimate.
  const guessed = !count(raw?.prompt_tokens) && !count(raw?.completion_tokens) && !!fallback;
  const usage: TokenUsage = {
    promptTokens,
    completionTokens,
    totalTokens: count(raw?.total_tokens) || promptTokens + completionTokens,
  };
  if (cacheRead) usage.cacheReadTokens = cacheRead;
  if (cacheWrite) usage.cacheWriteTokens = cacheWrite;
  if (reasoning) usage.reasoningTokens = reasoning;

  const priced = priceUsage(ctx, usage, raw);
  if (guessed) usage.tokensEstimated = true;
  if (priced.cost !== undefined) {
    usage.cost = priced.cost;
    usage.costSource = guessed && priced.costSource !== 'free' ? 'estimated' : priced.costSource;
    if (priced.parts) usage.costParts = priced.parts;
  }
  return usage;
}

// An error that says the request had a parameter the endpoint does not accept.
export const PARAMETER_REJECTED =
  /reasoning|thinking|effort|budget|extra_body|unknown (field|parameter|argument|variable)|unrecognized|unsupported (parameter|value)|invalid (parameter|value|request)|additional propert|extra inputs|not permitted|not allowed|unexpected/i;

// A refusal that is about something else than the reasoning setting: the size of the conversation, the key, the quota,
// the model name. These are reported as they are; devx does not try the request again without the setting.
export const NOT_ABOUT_REASONING =
  /context|too (long|large|many)|maximum|token limit|max_tokens|quota|rate limit|credit|billing|balance|api key|unauthori[sz]ed|authentication|invalid.*model|model.*(not found|does not exist)/i;

/** Reads the data lines of a server-sent event stream; comments (heartbeats) and blanks are skipped. */
export async function* readSseData(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal | undefined,
  onBytes?: (n: number) => void
): AsyncGenerator<string, void, unknown> {
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    if (signal?.aborted) return;
    const { done, value } = await reader.read();
    if (done || signal?.aborted) break;
    if (value) onBytes?.(value.byteLength);
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(':') || !trimmed.startsWith('data:')) continue;
      yield trimmed.replace(/^data:\s*/, '');
    }
  }
  const rest = buffer.trim();
  if (rest.startsWith('data:')) yield rest.replace(/^data:\s*/, '');
}
