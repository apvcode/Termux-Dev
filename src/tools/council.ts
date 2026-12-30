import {
  type CouncilRuntimeEvent,
  isCouncilReady,
  normalizeCouncilConfig,
  runCouncilDiscussion,
} from '../core/council.js';
import type { LLMProvider, TokenUsage, Tool } from '../core/types.js';

export interface CreateCouncilToolOptions {
  getConfig: () => any;
  onEvent?: (ev: CouncilRuntimeEvent) => void;
  onUsage?: (usage: TokenUsage) => void;
  providerFactory?: (config: any) => LLMProvider;
}

export function createCouncilTool(opts: CreateCouncilToolOptions): Tool {
  return {
    name: 'council_discuss',
    definition: {
      name: 'council_discuss',
      description:
        'Convene the configured Консилиум (multi-model roundtable) to critique, debate, and refine an idea or draft across rounds. First write your own concrete draft, then call this tool with topic, draft, and goal.',
      parameters: {
        type: 'object',
        properties: {
          topic: {
            type: 'string',
            description: 'Task context, background, constraints, and audience (e.g. freelance job description and your strengths).',
          },
          draft: {
            type: 'string',
            description: 'Your own initial idea, proposal, or draft to put on the table for critique and refinement.',
          },
          goal: {
            type: 'string',
            description: 'What the council should achieve (e.g. find weak points, remove clichés, strengthen the offer, and produce a final version).',
          },
          roles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional custom roles for participants matching this task (e.g. ["Клиент-заказчик", "Копирайтер", "Скептик"]).',
          },
          rounds: {
            type: 'number',
            description: 'Optional override for discussion rounds (1 to 3).',
          },
        },
        required: ['topic', 'draft', 'goal'],
      },
    },
    validateArgs(args: any) {
      if (!args?.topic || typeof args.topic !== 'string' || !args.topic.trim()) {
        throw new Error('topic is required');
      }
      if (!args?.draft || typeof args.draft !== 'string' || !args.draft.trim()) {
        throw new Error('draft is required');
      }
      if (!args?.goal || typeof args.goal !== 'string' || !args.goal.trim()) {
        throw new Error('goal is required');
      }
    },
    async execute(args: any, _config?: any, context?: { signal?: AbortSignal }) {
      const cfg = opts.getConfig?.() ?? _config ?? {};
      const councilCfg = normalizeCouncilConfig(cfg.council);
      if (!isCouncilReady(councilCfg)) {
        return 'Error: Консилиум не настроен или выключен. Включите его в настройках (Возможности и MCP → Консилиум) и выберите минимум 2 модели.';
      }
      return await runCouncilDiscussion(
        {
          topic: args.topic,
          draft: args.draft,
          goal: args.goal,
          roles: Array.isArray(args.roles) ? args.roles.filter((r: any) => typeof r === 'string') : undefined,
          rounds: typeof args.rounds === 'number' ? args.rounds : undefined,
        },
        {
          config: cfg,
          signal: context?.signal,
          onEvent: opts.onEvent,
          onUsage: opts.onUsage,
          providerFactory: opts.providerFactory,
        },
      );
    },
  };
}
