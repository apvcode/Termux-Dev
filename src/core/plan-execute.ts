import { LLMProvider, Tool } from './types.js';
import type { History } from './history.js';

export const ORCHESTRATOR_EXECUTE_MARK = '[orchestrator · execute]';
export const ORCHESTRATOR_REVIEW_MARK = '[plan review]';

export type PlanExecutePhase = 'plan' | 'execute';

export interface PlanExecuteController {
  getProvider(): LLMProvider;
  getMaxContextTokens?(): number;
  onAfterTools?(history: History): Promise<string | void> | string | void;
  onUserInterrupt?(history: History): Promise<string | void> | string | void;
}

export interface PlanExecuteSessionOptions {
  plannerProvider: LLMProvider;
  plannerMaxContext: number;
  plannerModelLabel: string;
  executorProvider: LLMProvider;
  executorMaxContext: number;
  executorModelLabel: string;
  buildPromptForPhase: (phase: PlanExecutePhase) => Promise<string>;
  maxHandoffs?: number;
}

/**
 * Antigravity-style two-phase Orchestrator session inside a single turn:
 * 1. Strong planning model runs read-only, inspects the codebase, and calls `exit_plan_mode(plan)`.
 * 2. Fast/cheap execution model runs the handed-off plan with full edit tools, and calls
 *    `enter_plan_mode(report)` on blockers, failed assumptions, or needed design decisions.
 */
export class PlanExecuteSession implements PlanExecuteController {
  private opts: PlanExecuteSessionOptions;
  private phase: PlanExecutePhase = 'plan';
  private handoffs = 0;
  private maxHandoffs: number;
  private pendingTransition:
    | { to: 'execute'; plan: string }
    | { to: 'plan'; report: string }
    | null = null;

  constructor(opts: PlanExecuteSessionOptions) {
    this.opts = opts;
    this.maxHandoffs = opts.maxHandoffs ?? 3;
  }

  getPhase(): PlanExecutePhase {
    return this.phase;
  }

  getProvider(): LLMProvider {
    return this.phase === 'plan' ? this.opts.plannerProvider : this.opts.executorProvider;
  }

  getMaxContextTokens(): number {
    return this.phase === 'plan' ? this.opts.plannerMaxContext : this.opts.executorMaxContext;
  }

  getTools(): Tool[] {
    if (this.phase === 'plan') {
      return [this.exitPlanModeTool()];
    }
    return [this.enterPlanModeTool()];
  }

  private exitPlanModeTool(): Tool {
    return {
      name: 'exit_plan_mode',
      definition: {
        name: 'exit_plan_mode',
        description:
          'Turn plan mode off and hand off an explicit step-by-step plan to the execution model. For small settled tasks, pass a 1-2 sentence plan immediately. For larger tasks, specify exact files, symbols, edits, verification commands, pitfalls, and "Re-plan if:" criteria.',
        parameters: {
          type: 'object',
          properties: {
            plan: {
              type: 'string',
              description: 'Complete step-by-step plan: files, symbols, exact changes, verification commands, pitfalls, and Re-plan if criteria.',
            },
          },
          required: ['plan'],
        },
      },
      validateArgs(args: any) {
        if (!args?.plan || typeof args.plan !== 'string' || !args.plan.trim()) {
          throw new Error('plan must be a non-empty string');
        }
      },
      execute: async (args: any) => {
        this.pendingTransition = { to: 'execute', plan: String(args.plan).trim() };
        return 'Plan mode is off. Handing off to the execution model.';
      },
    };
  }

  private enterPlanModeTool(): Tool {
    return {
      name: 'enter_plan_mode',
      definition: {
        name: 'enter_plan_mode',
        description:
          'Hand back to the planning model for review when a step fails twice, an assumption in the plan is wrong, or a design decision is needed that the plan did not cover.',
        parameters: {
          type: 'object',
          properties: {
            report: {
              type: 'string',
              description: 'Concise report of what was done, what failed or needs a decision, and relevant error/file context.',
            },
          },
          required: ['report'],
        },
      },
      validateArgs(args: any) {
        if (!args?.report || typeof args.report !== 'string' || !args.report.trim()) {
          throw new Error('report must be a non-empty string');
        }
      },
      execute: async (args: any) => {
        if (this.handoffs >= this.maxHandoffs) {
          return 'Plan review limit reached for this turn. Finish directly or report the blocker to the user.';
        }
        this.pendingTransition = { to: 'plan', report: String(args.report).trim() };
        return 'Handing back to the planning model for review.';
      },
    };
  }

  async onAfterTools(history: History): Promise<string | void> {
    if (!this.pendingTransition) return;
    const tr = this.pendingTransition;
    this.pendingTransition = null;

    if (tr.to === 'execute') {
      this.phase = 'execute';
      history.updateSystemPrompt(await this.opts.buildPromptForPhase('execute'));
      history.addMessage({
        role: 'user',
        content: `${ORCHESTRATOR_EXECUTE_MARK}\nPlan mode is off: you are the execution model (${this.opts.executorModelLabel}). Carry out the plan below without re-planning. Call enter_plan_mode as soon as a step fails twice, an assumption is wrong, or you need a decision.\n\n<plan>\n${tr.plan}\n</plan>`,
      });
      return `Orchestrator → Execute (${this.opts.executorModelLabel})`;
    }

    this.handoffs++;
    this.phase = 'plan';
    history.updateSystemPrompt(await this.opts.buildPromptForPhase('plan'));
    history.addMessage({
      role: 'user',
      content: `${ORCHESTRATOR_REVIEW_MARK}\nThe execution model handed back with this report:\n\n${tr.report}\n\nReview against the plan, inspect what is needed, and either call exit_plan_mode with remaining/corrected steps or conclude if the task is already done and verified.`,
    });
    return `Orchestrator → Plan review (${this.opts.plannerModelLabel})`;
  }

  async onUserInterrupt(history: History): Promise<string | void> {
    if (this.phase !== 'execute' || this.handoffs >= this.maxHandoffs) return;
    this.handoffs++;
    this.phase = 'plan';
    history.updateSystemPrompt(await this.opts.buildPromptForPhase('plan'));
    history.addMessage({
      role: 'user',
      content: `${ORCHESTRATOR_REVIEW_MARK}\nThe user sent a new message while execution was running. Review progress and the user's message, then call exit_plan_mode with updated steps or answer directly.`,
    });
    return `Orchestrator → Plan review (${this.opts.plannerModelLabel})`;
  }
}
