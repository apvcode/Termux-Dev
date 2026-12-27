import { AgentConfig, AgentEvent, LLMProvider, Message, PermissionGuard, TokenUsage, Tool, ToolSource } from './types.js';
import { History } from './history.js';
import { CONTEXT_USAGE_RATIO, toolSchemaTokens } from './context-stats.js';
import { t } from './i18n.js';
import { redactSecrets } from './redact.js';
import { runHooks } from './hooks.js';
import { isNetworkOrRetryableError, getHumanReadableNetworkError, waitDelay } from './network.js';
import type { PlanExecuteController } from './plan-execute.js';

export function getActionDescription(toolName: string, args: any): string {
  const t = toolName.toLowerCase();
  if (t === 'read_file' || t === 'view_file' || t === 'read') {
    return `→ Read ${args.path || args.filePath || args.targetFile || ''}`;
  }
  if (t === 'write_file' || t === 'create_file' || t === 'write_to_file' || t === 'write') {
    return `→ Write ${args.path || args.filePath || args.targetFile || ''}`;
  }
  if (t === 'edit_file' || t === 'replace_file_content' || t === 'patch') {
    return `→ Edit ${args.path || args.filePath || args.targetFile || ''}`;
  }
  if (t === 'delete_file' || t === 'remove_file' || t === 'rm') {
    return `→ Delete ${args.path || args.filePath || ''}`;
  }
  if (t === 'make_dir' || t === 'mkdir') {
    return `→ Mkdir ${args.path || args.dirPath || ''}`;
  }
  if (t === 'list_dir' || t === 'list_files' || t === 'find_files' || t === 'ls') {
    return `→ List ${args.path || args.dirPath || '.'}`;
  }
  if (t === 'search' || t === 'grep_search' || t === 'grep') {
    return `→ Search "${args.query || args.pattern || ''}" in ${args.dir || args.path || '.'}`;
  }
  if (t === 'ask_questions' || t === 'questions') {
    return `→ Clarify: Asking questions...`;
  }
  if (t === 'bash' || t === 'execute_command' || t === 'run_command' || t === 'exec') {
    return `→ Run: ${args.command || args.cmd || ''}`;
  }
  if (t === 'background') {
    const id = args.id ? ` ${args.id}` : '';
    switch (args.action) {
      case 'start': return `→ Background: ${args.label ? `${args.label} · ` : ''}${args.command || ''}`;
      case 'list': return `→ Background: list tasks`;
      case 'output': return `→ Background: output${id}`;
      case 'wait': return `→ Background: wait${id}${args.pattern ? ` for /${args.pattern}/` : ''}`;
      case 'stop': return `→ Background: stop${id}`;
      default: return `→ Background`;
    }
  }
  if (t === 'todo_list' || t === 'update_todos') {
    return `→ Update Plan & Tasks`;
  }
  if (t === 'search_chats') {
    return args?.id ? `→ Chats: read #${String(args.id).replace(/^#/, '')}${args.from ? ` from ${args.from}` : ''}` : args?.query ? `→ Chats: search "${args.query}"` : `→ Chats: recent`;
  }
  if (t === 'send_file') {
    return `→ Send to phone: ${String(args?.path ?? '')}`;
  }
  if (t === 'mcp_search') {
    const what = Array.isArray(args?.names) && args.names.length ? `load ${args.names.join(', ')}` : args?.query ? `find "${args.query}"` : args?.server ? `tools of ${args.server}` : 'servers';
    return `→ MCP: ${what.length > 120 ? what.slice(0, 117) + '...' : what}`;
  }
  if (t === 'load_capability') {
    const list = Array.isArray(args?.capabilities)
      ? args.capabilities.join(', ')
      : (typeof args?.capability === 'string' ? args.capability : '');
    return `→ Load tools: ${list || 'capability'}`;
  }
  if (t === 'skill_read') {
    return `→ Read skill: ${args?.name || ''}`;
  }
  if (t.startsWith('mcp__')) {
    const [, server = 'mcp', ...rest] = toolName.split('__');
    let brief = '';
    try {
      brief = args && Object.keys(args).length ? JSON.stringify(args) : '';
    } catch {}
    return `→ MCP: ${server} · ${rest.join('__')}${brief ? ' ' + (brief.length > 120 ? brief.slice(0, 117) + '...' : brief) : ''}`;
  }
  if (t === 'phone_memory') {
    return args?.action === 'search' ? `→ Phone memory: search "${args?.query ?? ''}"` : `→ Phone memory: read notes`;
  }
  if (t === 'plan_ready') {
    return `→ Finalize Plan`;
  }
  if (t === 'exit_plan_mode') {
    return `→ Hand off plan to executor`;
  }
  if (t === 'enter_plan_mode') {
    return `→ Return to planner for review`;
  }
  if (t === 'spawn_subagent') {
    return `→ Spawn subagent: ${args?.role || 'worker'}`;
  }
  if (t === 'spawn_swarm') {
    const count = Array.isArray(args?.tasks) ? args.tasks.length : 0;
    return `→ Spawn swarm (${count} subagents)`;
  }
  if (t === 'wait_subagents') {
    return `→ Wait for subagents${Array.isArray(args?.ids) && args.ids.length ? ` (${args.ids.length})` : ''}`;
  }
  if (t === 'send_to_subagent') {
    return `→ Message subagent ${args?.id || ''}`;
  }
  if (t === 'manage_subagents') {
    return `→ Subagents: ${args?.action || 'list'}${args?.id ? ` ${args.id}` : ''}`;
  }
  return `→ Executing ${toolName}...`;
}


const CONTEXT_LENGTH_ERROR =
  /context[_ ]length|maximum context|context window|too many tokens|prompt is too long|reduce the length|input is too long|exceeds? the (?:model|maximum|max)/i;

const PARALLEL_SAFE_READ_TOOLS = new Set([
  'read_file',
  'list_dir',
  'search',
  'web_search',
  'fetch_url',
  'image_search',
  'search_chats',
  'search_session_history',
  'skill_read',
]);

/**
 * A request that failed in a way that usually still costs money: the connection broke or timed out
 * after the request had gone out (no HTTP status), or a gateway gave up waiting for a slow model
 * (504, 524) that went on working. Rejections (400, 401, 429, ...) are not billed.
 */
function probablyBilled(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  return status === undefined || status === 0 || status === 504 || status === 524;
}

function isContextLengthError(err: any): boolean {
  const status = err?.status;
  if (status !== undefined && status !== 400 && status !== 413 && status !== 422) return false;
  return CONTEXT_LENGTH_ERROR.test(String(err?.message || ''));
}

/**
 * Runs a tool, but not past the moment the user stops.
 *
 * A tool that ignores its abort signal (a wait on a background task, an MCP call that is stuck,
 * a command whose child process holds the pipe) must not keep the step alive: the turn would go
 * on while the screen already says "stopped". The tool is given the signal as before; this only
 * stops *waiting* for it.
 */
async function runToolUntilAbort<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<{ finished: true; value: T } | { finished: false }> {
  if (!signal) return { finished: true, value: await run() };
  // Stopped before it started: it is not started at all.
  if (signal.aborted) return { finished: false };
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => resolve({ finished: false }));
    signal.addEventListener('abort', onAbort, { once: true });
    run().then(
      (value) => finish(() => resolve({ finished: true, value })),
      (err) => finish(() => reject(err))
    );
  });
}

/** Lets the caller hand the agent new user messages while it works. */
export interface RunHooks {
  /** Messages typed since the last step (oldest first); asked before every request. */
  takePending?: () => Promise<Message[]> | Message[];
  /** True when a message is waiting: the agent keeps going instead of ending the turn. */
  hasPending?: () => boolean;
  /** News from background tasks since the last step (one message for the model, or ''). */
  takeNotes?: () => string;
  /** True when such news is waiting: the agent keeps going instead of ending the turn. */
  hasNotes?: () => boolean;
  /** Optional two-phase Orchestrator controller (Plan → Execute handoff inside one turn). */
  phaseController?: PlanExecuteController;
}

export class Agent {
  private config: AgentConfig;
  private provider: LLMProvider;
  private tools: Map<string, Tool>;
  private source?: ToolSource;
  private history: History;
  private guard: PermissionGuard;

  constructor(
    config: AgentConfig,
    provider: LLMProvider,
    tools: Tool[] | ToolSource,
    history: History,
    guard: PermissionGuard
  ) {
    this.config = config;
    this.provider = provider;
    this.source = Array.isArray(tools) ? undefined : tools;
    this.tools = new Map((Array.isArray(tools) ? tools : tools.current()).map((t) => [t.name, t]));
    this.history = history;
    this.guard = guard;
  }

  async *run(signal?: AbortSignal, hooks?: RunHooks): AsyncGenerator<AgentEvent, void, unknown> {
    let iterations = 0;
    // A config without maxIterations used to make the loop exit immediately and silently.
    const maxIterations = this.config.maxIterations > 0 ? this.config.maxIterations : 100;

    while (iterations < maxIterations) {
      if (signal?.aborted) {
        return;
      }

      // Messages the user typed while the previous step ran join the conversation here, between
      // the tool results and the next request, so the model sees them before it decides what to do.
      const pendingMessages = (await hooks?.takePending?.()) ?? [];
      for (const message of pendingMessages) {
        this.history.addMessage(message);
        yield { type: 'user_message', content: message.content };
      }
      if (pendingMessages.length > 0 && hooks?.phaseController?.onUserInterrupt) {
        const interruptNotice = await hooks.phaseController.onUserInterrupt(this.history);
        if (interruptNotice) yield { type: 'system', message: interruptNotice };
      }

      // A background task ended or printed what was asked for: the model learns it before it decides.
      const news = hooks?.takeNotes?.();
      if (news) {
        this.history.addMessage({ role: 'user', content: news });
        yield { type: 'background_note', content: news };
      }

      const activeProvider = hooks?.phaseController?.getProvider() ?? this.provider;
      const activeMaxContext = hooks?.phaseController?.getMaxContextTokens?.() ?? this.config.maxContextTokens;

      // A tool source is asked again for every request: tools loaded in the previous step are there now.
      if (this.source) this.tools = new Map(this.source.current().map((t) => [t.name, t]));
      const toolDefinitions = Array.from(this.tools.values()).map((t) => t.definition);
      // Tool schemas are sent with every request and count against the context window.
      const schemaTokens = toolSchemaTokens(toolDefinitions);
      const promptBudget = Math.max(
        1000,
        Math.floor(activeMaxContext * CONTEXT_USAGE_RATIO) - schemaTokens
      );

      // A chat that was cut off in the middle of a tool has a call without its answer, and the
      // provider refuses the whole request for it: the gap is filled before anything is sent.
      this.history.repairToolCalls();

      const wasCompacted = this.history.pruneToLimit(promptBudget);
      if (wasCompacted) {
        yield { type: 'system', message: 'Context compacted to fit model context window.' };
      }

      const request: any = {
        messages: this.history.getMessages(),
        tools: toolDefinitions,
        signal,
      };

      if (request.tools.length === 0) {
        delete request.tools;
      }

      let response: any;
      let attempt = 0;
      let contextRetries = 0;
      const maxRetries = 4;
      // A request that goes out and gets no answer (cancelled, connection lost, gateway timeout) is
      // usually billed all the same, and a retry sends the whole conversation again. Such requests
      // are counted as an estimate instead of being left out of the cost.
      let receivedChars = 0;
      const lostUsage = (): TokenUsage | undefined =>
        activeProvider.lostRequestUsage?.(this.history.getTotalTokens() + schemaTokens, Math.ceil(receivedChars * 0.33));

      while (true) {
        if (signal?.aborted) return;
        receivedChars = 0;
        try {
          if (activeProvider.chatStream) {
            let receivedAnyChunk = false;
            for await (const chunk of activeProvider.chatStream(request)) {
              if (signal?.aborted) {
                const lost = lostUsage();
                if (lost) yield { type: 'usage', usage: lost };
                return;
              }
              receivedAnyChunk = true;
              if (chunk.type === 'reasoning_delta') {
                receivedChars += chunk.delta.length;
                yield { type: 'reasoning_delta', delta: chunk.delta };
              } else if (chunk.type === 'content_delta') {
                receivedChars += chunk.delta.length;
                yield { type: 'text_delta', delta: chunk.delta };
              } else if (chunk.type === 'tool_generating') {
                yield { type: 'tool_generating', name: chunk.name, bytes: chunk.bytes, targetHint: chunk.targetHint };
              } else if (chunk.type === 'done') {
                response = chunk.response;
              }
            }
            if (response) {
              break;
            }
            if (!receivedAnyChunk) {
              throw new Error('Provider stream ended unexpectedly without receiving any data.');
            }
            break;
          } else {
            response = await activeProvider.chat(request);
            break;
          }
        } catch (err: any) {
          if (signal?.aborted || err.name === 'AbortError' || err.message?.includes('aborted')) {
            const lost = lostUsage();
            if (lost) yield { type: 'usage', usage: lost };
            return;
          }

          // The provider says the prompt is too long (our estimate was too optimistic):
          // shrink the history harder and retry instead of failing the whole session.
          if (contextRetries < 2 && isContextLengthError(err)) {
            contextRetries++;
            const target = Math.floor(this.history.getTotalTokens() * (contextRetries === 1 ? 0.6 : 0.35));
            this.history.pruneToLimit(Math.max(500, target));
            request.messages = this.history.getMessages();
            yield { type: 'system', message: 'Provider reported the context is too long. Compacted history, retrying.' };
            continue;
          }

          const isNetwork = isNetworkOrRetryableError(err);
          if (isNetwork && probablyBilled(err)) {
            const lost = lostUsage();
            if (lost) yield { type: 'usage', usage: lost };
          }
          if (isNetwork && attempt < maxRetries) {
            attempt++;
            const delayMs = Math.min(1500 * Math.pow(1.5, attempt - 1), 8000);
            yield {
              type: 'reconnecting',
              attempt,
              maxAttempts: maxRetries,
              delayMs,
              reason: getHumanReadableNetworkError(err)
            };

            await waitDelay(delayMs, signal);
            if (signal?.aborted) return;

            yield { type: 'reconnected', attempt };
            continue;
          }

          const errMsg = isNetwork
            ? t('net.failedAfter', { n: attempt, reason: err.message })
            : `API Error: ${err.message}`;
          yield { type: 'error', message: errMsg, isFatal: true };
          return;
        }
      }

      if (signal?.aborted) {
        return;
      }

      for (const notice of activeProvider.drainNotices?.() ?? []) {
        yield { type: 'system', message: notice };
      }

      if (!response) {
        response = { content: '' };
      }

      const assistantMsg: Message = {
        role: 'assistant',
        content: response.content || '',
      };

      if (response.toolCalls && response.toolCalls.length > 0) {
        assistantMsg.tool_calls = response.toolCalls;
      }
      if (response.thinkingBlocks && response.thinkingBlocks.length > 0) {
        assistantMsg.thinking_blocks = response.thinkingBlocks;
      }

      this.history.addMessage(assistantMsg);

      if (response.usage) {
        yield { type: 'usage', usage: response.usage };
      }

      // If streaming wasn't used or to notify completed text
      if (assistantMsg.content && !activeProvider.chatStream) {
        yield { type: 'text', content: assistantMsg.content };
      }

      if (!response.toolCalls || response.toolCalls.length === 0) {
        // The user wrote something while the model was finishing: answer it instead of stopping.
        if (hooks?.hasPending?.() || hooks?.hasNotes?.()) {
          const phaseNotice = await hooks?.phaseController?.onAfterTools?.(this.history);
      if (phaseNotice) {
        yield { type: 'system', message: phaseNotice };
      }

      iterations++;
          continue;
        }
        break;
      }

      const executedToolCallIds = new Set<string>();
      const isParallelEligible = (call: any): boolean => {
        if (!PARALLEL_SAFE_READ_TOOLS.has(call.name)) return false;
        if (call.argsError) return false;
        const tool = this.tools.get(call.name);
        if (!tool) return false;
        try {
          if (this.guard.check(tool.name, call.arguments)) return false;
        } catch {
          return false;
        }
        return true;
      };
      try {
        for (let i = 0; i < response.toolCalls.length; ) {
          if (signal?.aborted) return;

          // Execute contiguous permission-free read-only tool calls concurrently.
          if (isParallelEligible(response.toolCalls[i])) {
            let j = i + 1;
            while (j < response.toolCalls.length && isParallelEligible(response.toolCalls[j])) j++;
            if (j - i >= 2) {
              const MAX_PARALLEL_READS = 6;
              const batchEnd = Math.min(j, i + MAX_PARALLEL_READS);
              const batch = response.toolCalls.slice(i, batchEnd) as any[];
              for (const call of batch) {
                const actionDesc = getActionDescription(call.name, call.arguments);
                yield { type: 'tool_start', id: call.id, name: call.name, argsRaw: JSON.stringify(call.arguments), actionDesc };
                if (signal?.aborted) return;
              }
              const outcomes = await Promise.all(
                batch.map(async (call: any) => {
                  const tool = this.tools.get(call.name)!;
                  const pictures: NonNullable<Message['images']> = [];
                  try {
                    tool.validateArgs(call.arguments);
                    const pre = await runHooks(this.config.hooks, 'PreToolUse', tool.name, call.arguments);
                    if (pre.blocked) {
                      return { call, result: redactSecrets(`Blocked by a hook: ${pre.blocked}`), pictures, aborted: false };
                    }
                    // Re-check guard in case a PreToolUse hook mutated arguments.
                    if (this.guard.check(tool.name, call.arguments)) {
                      const allowed = await this.guard.askUser(tool.name, call.arguments);
                      if (signal?.aborted) {
                        return { call, result: '[Operation cancelled by user]', pictures: [] as NonNullable<Message['images']>, aborted: true };
                      }
                      if (!allowed) {
                        return { call, result: 'Action denied by user.', pictures, aborted: false };
                      }
                    }
                    const run = await runToolUntilAbort(
                      () => tool.execute(call.arguments, this.config, { signal, cwd: this.config.cwd, attachImage: (image) => pictures.push(image) }),
                      signal
                    );
                    if (!run.finished) {
                      return { call, result: '[Operation cancelled by user]', pictures: [] as NonNullable<Message['images']>, aborted: true };
                    }
                    let result = run.value;
                    const post = await runHooks(this.config.hooks, 'PostToolUse', tool.name, call.arguments, result);
                    if (post.notes.length > 0) result += `\n[hook] ${post.notes.join('\n[hook] ')}`;
                    return { call, result: redactSecrets(result), pictures, aborted: false };
                  } catch (err: any) {
                    const msg = signal?.aborted
                      ? '[Operation cancelled by user]'
                      : `Error executing tool: ${err.message}`;
                    return { call, result: redactSecrets(msg), pictures, aborted: !!signal?.aborted };
                  }
                })
              );

              // Persist all completed outcomes before yielding so an early consumer exit keeps them.
              let sawAbort = !!signal?.aborted;
              for (const out of outcomes) {
                this.history.addMessage({
                  role: 'tool',
                  content: out.result,
                  tool_call_id: out.call.id,
                  name: out.call.name,
                  ...(out.pictures.length > 0 ? { images: out.pictures } : {}),
                });
                executedToolCallIds.add(out.call.id);
                if (out.aborted) sawAbort = true;
              }
              for (const out of outcomes) {
                yield {
                  type: 'tool_end',
                  id: out.call.id,
                  name: out.call.name,
                  result: out.result,
                  ...(out.pictures.length > 0 ? { images: out.pictures.map(({ path, dataUrl }: any) => ({ path, dataUrl })) } : {}),
                };
              }
              if (sawAbort) return;
              i = batchEnd;
              continue;
            }
          }

          const call = response.toolCalls[i++];
          const actionDesc = getActionDescription(call.name, call.arguments);
          yield { type: 'tool_start', id: call.id, name: call.name, argsRaw: JSON.stringify(call.arguments), actionDesc };
          if (signal?.aborted) return;

          let result = '';
          // Pictures a tool wants the model to see (read_file on an image) travel with its result.
          const pictures: NonNullable<Message['images']> = [];
          let tool = this.tools.get(call.name);
          // An earlier call of this same reply (mcp_search) may have just loaded it.
          if (!tool && this.source) {
            this.tools = new Map(this.source.current().map((t) => [t.name, t]));
            tool = this.tools.get(call.name);
          }

          if (!tool) {
            result = this.source?.explainMissing?.(call.name) ?? `Error: Tool '${call.name}' not found.`;
          } else if (call.argsError) {
            // Never run a tool with arguments we could not parse ({} could mean something else).
            result = `Error: ${call.argsError}`;
          } else {
            try {
              tool.validateArgs(call.arguments);
              // A hook of the user may say no before the user is even asked.
              const pre = await runHooks(this.config.hooks, 'PreToolUse', tool.name, call.arguments);
              if (pre.blocked) {
                result = `Blocked by a hook: ${pre.blocked}`;
              } else {
                const allowed = !this.guard.check(tool.name, call.arguments)
                  || await this.guard.askUser(tool.name, call.arguments);

                // Cancellation may arrive while waiting for confirmation.
                if (signal?.aborted) return;
                if (allowed) {
                  // A tool that never answers must not hold the step (see runToolUntilAbort).
                  const run = await runToolUntilAbort(
                    () => tool!.execute(call.arguments, this.config, { signal, cwd: this.config.cwd, attachImage: (image) => pictures.push(image) }),
                    signal
                  );
                  if (!run.finished) {
                    result = '[Operation cancelled by user]';
                    this.history.addMessage({
                      role: 'tool',
                      content: result,
                      tool_call_id: call.id,
                      name: call.name,
                    });
                    executedToolCallIds.add(call.id);
                    yield { type: 'tool_end', id: call.id, name: call.name, result };
                    return;
                  }
                  result = run.value;
                  const post = await runHooks(this.config.hooks, 'PostToolUse', tool.name, call.arguments, result);
                  if (post.notes.length > 0) result += `\n[hook] ${post.notes.join('\n[hook] ')}`;
                } else {
                  result = 'Action denied by user.';
                }
              }
            } catch (err: any) {
              result = signal?.aborted
                ? '[Operation cancelled by user]'
                : `Error executing tool: ${err.message}`;
            }
          }

          // Keys and tokens in the output must not reach the model, the chat or the saved session.
          result = redactSecrets(result);

          // Save the result before yielding: the UI can stop consuming at any event.
          this.history.addMessage({
            role: 'tool',
            content: result,
            tool_call_id: call.id,
            name: call.name,
            ...(pictures.length > 0 ? { images: pictures } : {}),
          });
          executedToolCallIds.add(call.id);
          yield {
            type: 'tool_end',
            id: call.id,
            name: call.name,
            result,
            ...(pictures.length > 0 ? { images: pictures.map(({ path, dataUrl }) => ({ path, dataUrl })) } : {}),
          };
        }
      } finally {
        // Keep every tool call paired with a response, even if the consumer exits early.
        for (const call of response.toolCalls) {
          if (!executedToolCallIds.has(call.id)) {
            this.history.addMessage({
              role: 'tool',
              content: '[Operation cancelled by user]',
              tool_call_id: call.id,
              name: call.name,
            });
          }
        }
      }

      const phaseNotice = await hooks?.phaseController?.onAfterTools?.(this.history);
      if (phaseNotice) {
        yield { type: 'system', message: phaseNotice };
      }

      iterations++;
    }

    if (iterations >= maxIterations) {
      yield { type: 'system', message: `Reached max iterations (${maxIterations}).` };
    }
  }
}
