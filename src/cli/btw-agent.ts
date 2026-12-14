import { Agent } from '../core/loop.js';
import { History } from '../core/history.js';
import { ActivityFeed, BtwReply, BtwReplyHooks, createBtwGuard, forkHistory } from '../core/btw.js';
import { AgentConfig, LLMProvider, Message, TokenUsage, Tool } from '../core/types.js';
import { buildSystemPrompt } from '../prompts/builder.js';
import { getBtwTools } from '../tools/index.js';

/**
 * The conversation behind the /btw panel.
 *
 * The first question forks the main chat and builds the side system prompt; every question adds the
 * feed of what the main agent did since that fork, so the aside stays right while the work goes on.
 * The side chat runs the read tools of core/btw.ts only and never writes into the main history.
 */
/** A tool call of the running step: the answer is not in yet because the main agent is busy with it. */
const RUNNING_TOOL_RESULT = '[No result yet: the main agent is running this tool while the aside is open.]';

export interface BtwChatOptions {
  /** Called for each question: the provider of the main chat, with its current model and key. */
  provider: () => LLMProvider;
  config?: unknown;
  /** Read at every question, so a model change (/model) is seen by the next one. */
  maxContextTokens?: number | (() => number);
  maxIterations?: number;
  tools?: Tool[];
  /** The messages of the main chat, read when the fork is made. */
  mainMessages: () => Message[];
  feed: ActivityFeed;
  /**
   * The answer the main agent is streaming right now: the CLI keeps the text in a buffer until the
   * step ends, so the feed and the forked history do not have it. This is what a question asked in
   * the middle of a turn is really about.
   */
  liveText?: () => string;
  /** Is the main agent in a turn? The panel holds it, so its tool calls have no result yet. */
  inTurn?: () => boolean;
  /** Usage goes into the counter of the session, like every other request. */
  onUsage?: (usage: TokenUsage) => void;
  /** For tests: the side system prompt; by default buildSystemPrompt(false, config, 'side'). */
  buildPrompt?: () => Promise<string>;
}

export class BtwChat {
  private history: History | null = null;
  private basePrompt = '';
  /** The feed position at the fork: the note tells only what happened after it. */
  private forkSeq = 0;
  /** Questions run one at a time: a stopped answer that is still settling must not share the history. */
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: BtwChatOptions) {}

  /** Has a fork been made? (The first question makes it; until then the panel is empty.) */
  get started(): boolean {
    return this.history !== null;
  }

  /** The messages of the aside (for tests and for a look at what the side chat sees). */
  get messages(): Message[] {
    return this.history?.getMessages() ?? [];
  }

  /** Forgets the aside: /new, /clear, /resume and /rewind leave the chat the fork was made from. */
  reset(): void {
    this.history = null;
    this.basePrompt = '';
    this.forkSeq = 0;
  }

  /**
   * Asks one question. The answer is streamed through the hooks; a cancelled answer returns the text
   * written so far without an error (the panel says it was stopped). A provider error is returned in
   * `error` instead of thrown: the panel shows it and stays open for the next question.
   *
   * Questions are queued behind each other: a panel closed right after Esc may leave a cancelled
   * request settling, and the next question must not run on the same history beside it.
   */
  ask(question: string, hooks: BtwReplyHooks = {}, signal: AbortSignal): Promise<BtwReply> {
    const task = this.tail.then(() => this.runAsk(question, hooks, signal));
    this.tail = task.catch(() => undefined);
    return task;
  }

  private async runAsk(question: string, hooks: BtwReplyHooks, signal: AbortSignal): Promise<BtwReply> {
    if (!this.history) {
      this.basePrompt = await (this.options.buildPrompt
        ? this.options.buildPrompt()
        : buildSystemPrompt(false, this.options.config, 'side'));
      // The call of the step the main agent is in the middle of is running, not cut off.
      this.history = forkHistory(
        this.basePrompt,
        this.options.mainMessages(),
        this.options.inTurn?.() ? RUNNING_TOOL_RESULT : undefined
      );
      this.forkSeq = this.options.feed.lastSeq;
    }

    // What the main agent did while the panel was closed, and what it is busy with right now: the
    // fork stops at the last finished step, so a question asked mid-turn needs the second block.
    const sections: string[] = [];
    const since = this.options.feed.snapshot(this.forkSeq);
    if (since) {
      sections.push(`--- Main agent actions since this aside began ---\n${since}\n----------------------------------------------`);
    }
    const now = this.options.inTurn?.()
      ? this.options.feed.current(this.options.liveText?.() ?? '')
      : '';
    if (now) {
      sections.push(`--- What the main agent is doing right now ---\n${now}\n----------------------------------------------`);
    }
    const system = sections.length > 0 ? `${this.basePrompt}\n\n${sections.join('\n\n')}\n` : this.basePrompt;
    this.history.updateSystemPrompt(system);
    this.history.addMessage({ role: 'user', content: question });

    const limit = typeof this.options.maxContextTokens === 'function'
      ? this.options.maxContextTokens()
      : this.options.maxContextTokens;
    const config: AgentConfig = {
      maxContextTokens: limit || 100000,
      maxIterations: this.options.maxIterations ?? 16,
    };
    const agent = new Agent(
      config,
      this.options.provider(),
      this.options.tools ?? getBtwTools(),
      this.history,
      createBtwGuard()
    );

    let text = '';
    let streamed = false;
    let error: string | undefined;
    for await (const event of agent.run(signal)) {
      switch (event.type) {
        case 'reasoning_delta':
          hooks.onThinkingDelta?.(event.delta);
          break;
        case 'text_delta':
          streamed = true;
          text += event.delta;
          hooks.onDelta?.(event.delta);
          break;
        case 'text':
          // Providers without streaming send the whole answer in one event.
          if (!streamed) {
            text += event.content;
            hooks.onDelta?.(event.content);
          }
          break;
        case 'tool_start':
          hooks.onToolStart?.(event.id, event.name, event.actionDesc);
          break;
        case 'tool_end':
          hooks.onToolEnd?.(event.id, event.name, event.result);
          break;
        case 'usage':
          this.options.onUsage?.(event.usage);
          break;
        case 'system':
          hooks.onNotice?.(event.message);
          break;
        case 'error':
          error = event.message;
          break;
        default:
          break;
      }
    }
    return { text, error };
  }
}
