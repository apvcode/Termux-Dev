import pc from 'picocolors';
import { AgentConfig, ToolCall, DEVX_VERSION } from '../core/types.js';
import { History } from '../core/history.js';
import { Agent } from '../core/loop.js';
import { buildSystemPrompt } from '../prompts/builder.js';
import { createProvider } from '../providers/index.js';
import { refreshFormats } from '../core/formats.js';
import { getToolSource } from '../tools/index.js';
import { PHONE_CONTACT_PROMPT, createCliPhoneTools, isCliPhoneToolsEnabled } from '../tools/phone.js';
import { CLIConsoleGuard } from '../permissions/guard.js';
import { globalSnapshotManager } from '../core/snapshot.js';
import { UsageTracker } from '../core/usage.js';
import { MCPManager } from '../mcp/manager.js';
import { getBackgroundManager } from '../core/background.js';

export interface HeadlessOptions {
  planMode?: boolean;
  yolo?: boolean;
  /** Extra: nothing is asked, dangerous commands and credential files included (implies yolo). */
  extra?: boolean;
  quiet?: boolean;
  json?: boolean;
  signal?: AbortSignal;
}

export async function runHeadlessMode(
  userPrompt: string,
  config: AgentConfig,
  options: HeadlessOptions = {}
): Promise<number> {
  const planMode = !!options.planMode;
  const isExtra = !!options.extra || !!config.autoApproveAll;
  const isYolo = !!options.yolo || !!config.autoApprove || isExtra;
  const isQuiet = !!options.quiet;
  const isJson = !!options.json;

  let history = new History();
  history.addMessage({ role: 'user', content: userPrompt });

  let executedTools: Array<{ id: string; name: string; result: string }> = [];
  let accumulatedText = '';
  let accumulatedReasoning = '';
  let isFatalError = false;
  let errorMessage = '';

  const abortController = new AbortController();
  const onAbort = () => {
    if (abortController.signal.aborted) return;
    abortController.abort();
    if (!isJson) {
      console.error(pc.yellow('\n[devx headless] Aborted by user (SIGINT)'));
    }
  };
  process.on('SIGINT', onAbort);
  options.signal?.addEventListener('abort', onAbort, { once: true });
  if (options.signal?.aborted) onAbort();

  try {
    await MCPManager.getInstance().init(undefined, (config as any).projectMcpTrusted === true);
    // Written once the servers are up: it tells how to reach the tools that wait to be loaded.
    const baseSysPrompt = await buildSystemPrompt(planMode, config);
    history.updateSystemPrompt(isCliPhoneToolsEnabled() ? baseSysPrompt + PHONE_CONTACT_PROMPT : baseSysPrompt);
    await refreshFormats(config).catch(() => null);
    if (String(config.provider || '').startsWith('acp:')) {
      throw new Error(`Headless mode (-p) does not yet support external ACP provider "${config.provider}". Use interactive mode or switch to an API provider.`);
    }
    const provider = createProvider(config);
    const cliPhoneTools = createCliPhoneTools(() => 'headless');
    const tools = getToolSource(planMode, {
      extraTools: () => (isCliPhoneToolsEnabled() ? cliPhoneTools : []),
    });
    const guard = new CLIConsoleGuard(isYolo, [], { extra: isExtra });
    const agent = new Agent(config, provider, tools, history, guard);

    if (!isQuiet && !isJson) {
      console.log(pc.bold(pc.cyan(`devx v${DEVX_VERSION} (headless) | ${planMode ? 'PLAN' : 'AGENT'} | ${config.model}`)));
      console.log(pc.dim(`Task: ${userPrompt}\n`));
    }

    const bgManager = getBackgroundManager();
    for await (const event of agent.run(abortController.signal, { takeNotes: () => bgManager.takeNotes(), hasNotes: () => bgManager.hasNotes() })) {
      if (event.type === 'reasoning_delta') {
        accumulatedReasoning += event.delta;
        if (!isQuiet && !isJson) {
          process.stdout.write(pc.dim(event.delta));
        }
      } else if (event.type === 'text_delta') {
        accumulatedText += event.delta;
        if (!isJson) {
          process.stdout.write(event.delta);
        }
      } else if (event.type === 'tool_start') {
        if (!isQuiet && !isJson) {
          console.log('\n' + pc.bold(pc.white(`› ${event.actionDesc}`)));
        }
      } else if (event.type === 'tool_end') {
        executedTools.push({ id: event.id, name: event.name, result: event.result });
      } else if (event.type === 'error') {
        errorMessage = event.message;
        if (event.isFatal) {
          isFatalError = true;
          break;
        }
      }
    }

    const cancelled = abortController.signal.aborted;
    if (cancelled) errorMessage = 'Operation cancelled by user';

    if (isJson) {
      const summary = UsageTracker.getInstance().getSummary();
      const output = {
        success: !isFatalError && !cancelled,
        model: config.model,
        prompt: userPrompt,
        result: accumulatedText,
        reasoning: accumulatedReasoning || undefined,
        executedTools,
        usage: {
          requests: summary.requestsCount,
          totalTokens: summary.totalTokens,
          cost: summary.totalCost,
          totalBytes: summary.totalBytes
        },
        error: isFatalError || cancelled ? errorMessage : undefined
      };
      console.log(JSON.stringify(output, null, 2));
    } else {
      if (accumulatedText && !accumulatedText.endsWith('\n')) {
        process.stdout.write('\n');
      }
      if (isFatalError) {
        console.error(pc.red(`\nError: ${errorMessage}`));
        return 1;
      }
    }

    return cancelled ? 130 : isFatalError ? 1 : 0;
  } catch (err: any) {
    if (isJson) {
      console.log(JSON.stringify({ success: false, error: err.message }, null, 2));
    } else {
      console.error(pc.red(`\nFatal Headless Execution Error: ${err.message}`));
    }
    return abortController.signal.aborted ? 130 : 1;
  } finally {
    process.removeListener('SIGINT', onAbort);
    options.signal?.removeEventListener('abort', onAbort);
    globalSnapshotManager.finishTurn();
    MCPManager.getInstance().stopAll();
  }
}
