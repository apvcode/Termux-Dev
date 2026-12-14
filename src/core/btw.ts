import { History } from './history.js';
import { Message, PermissionGuard } from './types.js';
import { isCredentialStore, isPathOutsideCwd, isSecretFile } from '../permissions/guard.js';

/**
 * The side question (/btw): what the main agent did, a fork of the conversation, and a guard that
 * lets the side chat read the project and nothing else.
 *
 * The panel itself lives in cli/btw.ts; this file has no screen code, so the feed, the fork and the
 * guard can be tested without a terminal.
 */

export type BtwEventKind = 'user' | 'text' | 'tool_start' | 'tool_end' | 'error' | 'note';

export interface BtwEvent {
  /** Grows by one with every event; `snapshot(since)` reads what happened after a number. */
  seq: number;
  kind: BtwEventKind;
  text: string;
  /** The id of the tool call, for pairing `tool_start` with its `tool_end`. */
  tool?: string;
  at: number;
}

/** What the panel hears while a side answer is being written. */
export interface BtwReplyHooks {
  onThinkingDelta?(delta: string): void;
  onDelta?(delta: string): void;
  onToolStart?(id: string, name: string, label: string): void;
  onToolEnd?(id: string, name: string, result: string): void;
  onNotice?(text: string): void;
}

/** The end of a side answer: its text, and the error when the model could not answer at all. */
export interface BtwReply {
  text: string;
  error?: string;
}

const EVENT_LABEL: Record<BtwEventKind, string> = {
  user: 'user',
  text: 'assistant',
  tool_start: 'tool',
  tool_end: 'tool result',
  error: 'error',
  note: 'note',
};

/**
 * A ring of what the main agent did (tools, the text of its answers, the user's messages, errors),
 * so the side chat can be told what changed after its fork without reading the whole chat again.
 * Long lines are cut: the note goes into a system prompt that is sent with every question.
 */
export class ActivityFeed {
  private events: BtwEvent[] = [];
  private nextSeq = 1;
  /** Tools that started and have not ended, by call id: what the main agent is busy with now. */
  private openTools = new Map<string, BtwEvent>();

  constructor(private readonly limit = 240, private readonly maxChars = 280) {}

  /** Whitespace folded to single spaces, so a note stays a few lines; '' for nothing. */
  private fit(text: unknown): string {
    return String(text ?? '').replace(/\s+/g, ' ').trim();
  }

  get length(): number {
    return this.events.length;
  }

  /** The seq of the newest event (0 when the feed is empty). */
  get lastSeq(): number {
    return this.nextSeq - 1;
  }

  /**
   * Adds one action. Whitespace is folded to single spaces and a line longer than `maxChars` is cut,
   * so a tool result of a hundred kilobytes does not push the rest of the feed out of the prompt.
   * An empty text is not recorded; the event is returned then for the caller to see (or undefined).
   */
  record(kind: BtwEventKind, text: string, tool?: string): BtwEvent | undefined {
    const clean = this.fit(text);
    if (!clean) return undefined;
    const shown = clean.length > this.maxChars ? `${clean.slice(0, this.maxChars - 1)}…` : clean;
    const event: BtwEvent = { seq: this.nextSeq++, kind, text: shown, tool, at: Date.now() };
    this.events.push(event);
    if (this.events.length > this.limit) this.events.splice(0, this.events.length - this.limit);
    if (event.tool) {
      if (kind === 'tool_start') this.openTools.set(event.tool, event);
      else if (kind === 'tool_end') this.openTools.delete(event.tool);
    }
    return event;
  }

  /** The events after `seq`, oldest first. */
  since(seq: number): BtwEvent[] {
    return this.events.filter((event) => event.seq > seq);
  }

  /**
   * The events after `seq` as a plain note for the system prompt, newest kept when it is over budget.
   * A tool that started and has not ended yet is marked: that is the action the main agent is busy
   * with while the panel is open.
   */
  snapshot(seq = 0, maxChars = 4000): string {
    const events = this.since(seq);
    if (events.length === 0) return '';
    const lines = events.map((event) => {
      const running = event.kind === 'tool_start' && event.tool && this.openTools.has(event.tool) ? ' (still running)' : '';
      return `[${event.seq}] ${EVENT_LABEL[event.kind]}: ${event.text}${running}`;
    });
    const kept: string[] = [];
    let size = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      const add = lines[i].length + (kept.length > 0 ? 1 : 0);
      if (size + add > maxChars && kept.length > 0) break;
      kept.unshift(lines[i]);
      size += add;
    }
    return kept.join('\n');
  }

  /**
   * What the main agent is doing at this moment: the tools it is running and the answer it is still
   * writing. The CLI holds streamed text in a buffer until the step ends, so the feed does not have
   * it yet and it is passed in. The fork of the history stops at the last finished step, so a
   * question asked in the middle of a turn needs this block to know what is going on.
   */
  current(liveText = '', maxChars = 800): string {
    const lines: string[] = [];
    for (const event of this.openTools.values()) lines.push(`tool: ${event.text} (still running)`);
    const text = this.fit(liveText);
    if (text) {
      const shown = text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
      lines.push(`assistant, writing now: ${shown}`);
    }
    return lines.join('\n');
  }

  /** The main turn is over: a tool left open by a stop must not look like it is still running. */
  endTurn(): void {
    this.openTools.clear();
  }

  clear(): void {
    this.events = [];
    this.nextSeq = 1;
    this.openTools.clear();
  }
}

/**
 * The conversation of the side chat: the main messages as they are now, with the system prompt
 * replaced by the side one.
 *
 * A deep clone, because History.pruneToLimit edits the messages in place: a shallow copy would let
 * the side chat shorten the main one. A chat caught in the middle of a tool has an unanswered call,
 * which providers refuse — `repairToolCalls` fills it with a note in the fork only. `pendingNote`
 * replaces the "interrupted" wording when the call is not cut off but running right now.
 */
export function forkHistory(prompt: string, messages: Message[], pendingNote?: string): History {
  const history = new History();
  history.addMessage({ role: 'system', content: prompt });
  for (const message of structuredClone(messages)) {
    if (message.role === 'system') continue;
    history.addMessage(message);
  }
  history.repairToolCalls(pendingNote);
  return history;
}

/** Every tool the side chat may call: reading the project and the web, nothing else. */
export const BTW_READ_TOOLS = ['read_file', 'list_dir', 'search', 'web_search', 'fetch_url'] as const;
const READ_ONLY = new Set<string>(BTW_READ_TOOLS);

/** The arguments of a read tool that name a path (the web tools have none). */
function pathArguments(toolName: string, args: any): string[] {
  if (!args || typeof args !== 'object') return [];
  if (toolName === 'read_file' || toolName === 'list_dir') {
    return typeof args.path === 'string' ? [args.path] : [];
  }
  if (toolName === 'search') {
    return [args.dir, args.path].filter((value): value is string => typeof value === 'string' && value.length > 0);
  }
  return [];
}

/**
 * May the side chat run this tool with these arguments? Only the read tools, and a file argument
 * must stay inside the project and must not be a credential store or a secret file: the side chat
 * has no approval card, so a "no" has to be decided here.
 */
export function btwAllows(toolName: string, args: any): boolean {
  if (!READ_ONLY.has(toolName)) return false;
  for (const target of pathArguments(toolName, args)) {
    if (isSecretFile(target) || isCredentialStore(target) || isPathOutsideCwd(target)) return false;
  }
  return true;
}

/**
 * The guard of the side chat. Everything it refuses is refused silently: the panel keeps the
 * keyboard, so there is no card to answer. The tool list already holds the read tools only; this is
 * the second line, for a call that slips through anyway.
 */
export function createBtwGuard(): PermissionGuard {
  return {
    check: (toolName, args) => !btwAllows(toolName, args),
    askUser: async () => false,
  };
}
