import { describe, expect, it } from 'vitest';
import {
  type CouncilRuntimeEvent,
  isCouncilReady,
  normalizeCouncilConfig,
  runCouncilDiscussion,
} from '../src/core/council.js';
import { createCouncilTool } from '../src/tools/council.js';
import { getTools } from '../src/tools/index.js';
import { snapshotItems } from '../src/remote/runtime.js';
import type { LLMProvider, LLMRequest, LLMResponse, LLMStreamChunk } from '../src/core/types.js';

function makeMockProvider(
  id: string,
  handler: (req: LLMRequest) => { reasoning?: string; content: string; shouldThrow?: Error },
): LLMProvider {
  return {
    id,
    async chat(req: LLMRequest): Promise<LLMResponse> {
      const out = handler(req);
      if (out.shouldThrow) throw out.shouldThrow;
      return {
        content: out.content,
        usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30, cost: 0.001 },
      };
    },
    async *chatStream(req: LLMRequest): AsyncGenerator<LLMStreamChunk, LLMResponse, unknown> {
      const out = handler(req);
      if (out.shouldThrow) throw out.shouldThrow;
      if (out.reasoning) {
        yield { type: 'reasoning_delta', delta: out.reasoning };
      }
      yield { type: 'content_delta', delta: out.content };
      const response: LLMResponse = {
        content: out.content,
        usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30, cost: 0.001 },
      };
      yield { type: 'done', response };
      return response;
    },
  };
}

describe('Консилиум (council)', () => {
  it('normalizes defaults and clamps rounds and member count', () => {
    const def = normalizeCouncilConfig({});
    expect(def.enabled).toBe(false);
    expect(def.rounds).toBe(2);
    expect(def.chairman).toBe('first');
    expect(def.members).toEqual([]);
    expect(isCouncilReady(def)).toBe(false);

    const clamped = normalizeCouncilConfig({
      enabled: true,
      rounds: 9,
      chairman: 'lead',
      members: [
        { id: 'a', provider: 'openai', model: 'm1' },
        { id: 'b', provider: 'anthropic', model: 'm2' },
        { id: 'c', provider: 'google', model: 'm3' },
        { id: 'd', provider: 'x', model: 'm4' },
        { id: 'e', provider: 'y', model: 'm5' },
        { id: 'f', provider: 'z', model: 'm6' },
      ],
    });
    expect(clamped.rounds).toBe(3);
    expect(clamped.chairman).toBe('lead');
    expect(clamped.members?.length).toBe(5);
    expect(isCouncilReady(clamped)).toBe(true);
  });

  it('runs 2-round blind -> critique -> synthesis flow with streaming events', async () => {
    const events: CouncilRuntimeEvent[] = [];
    const promptsSeen: string[] = [];

    const result = await runCouncilDiscussion(
      {
        topic: 'Отклик на фриланс-заказ по Telegram-боту',
        draft: 'Привет, сделаю бота быстро и качественно.',
        goal: 'Убрать воду, усилить оффер и выдать сильный отклик.',
      },
      {
        config: {
          maxContextTokens: 8192,
          maxIterations: 10,
          council: {
            enabled: true,
            rounds: 2,
            chairman: 'first',
            members: [
              { id: 'm1', provider: 'p1', model: 'model-a', role: 'Критик' },
              { id: 'm2', provider: 'p2', model: 'model-b', role: 'Редактор' },
              { id: 'm3', provider: 'p3', model: 'model-c', role: 'Стратег' },
            ],
          },
        },
        onEvent: (ev) => events.push(ev),
        retryDelayMs: 0,
        providerFactory: (cfg) =>
          makeMockProvider(`${cfg.provider}:${cfg.model}`, (req) => {
            const sys = req.messages[0]?.content || '';
            promptsSeen.push(`${cfg.model}::${sys}`);
            if (sys.includes('председатель')) {
              return { reasoning: 'Свожу лучшие аргументы', content: 'ФИНАЛЬНЫЙ ОТКЛИК' };
            }
            if (sys.includes('Раунд 2')) {
              return { reasoning: `Критика ${cfg.model}`, content: `Улучшено ${cfg.model}` };
            }
            return { reasoning: `Мысль ${cfg.model}`, content: `Разбор ${cfg.model}` };
          }),
      },
    );

    expect(result).toContain('ФИНАЛЬНЫЙ ОТКЛИК');
    expect(events.some((e) => e.type === 'council_start')).toBe(true);
    expect(events.filter((e) => e.type === 'council_phase').length).toBe(3); // R1, R2, Synthesis
    expect(events.some((e) => e.type === 'council_done' && e.status === 'completed')).toBe(true);
    // Round 1 must be blind (3 calls), Round 2 (3 calls), Synthesis (1 call)
    expect(promptsSeen.length).toBe(7);
  });

  it('survives one failing member and completes with remaining participants', async () => {
    const events: CouncilRuntimeEvent[] = [];
    const result = await runCouncilDiscussion(
      {
        topic: 'Выбор архитектуры',
        draft: 'Монолит',
        goal: 'Оценить плюсы и минусы',
        rounds: 1,
      },
      {
        config: {
          maxContextTokens: 8192,
          maxIterations: 10,
          council: {
            enabled: true,
            rounds: 1,
            chairman: 'first',
            members: [
              { id: 'm1', provider: 'p1', model: 'bad-model' },
              { id: 'm2', provider: 'p2', model: 'good-model-1' },
              { id: 'm3', provider: 'p3', model: 'good-model-2' },
            ],
          },
        },
        onEvent: (ev) => events.push(ev),
        retryDelayMs: 0,
        providerFactory: (cfg) =>
          makeMockProvider(cfg.model, () => {
            if (cfg.model === 'bad-model') {
              return { content: '', shouldThrow: new Error('rate limit') };
            }
            return { content: `Ответ от ${cfg.model}` };
          }),
      },
    );

    expect(result).toContain('Ответ от');
    expect(result).toContain('не ответили');
    expect(events.some((e) => e.type === 'council_done' && e.status === 'completed')).toBe(true);
  });

  it('retries failing council member up to 5 times and succeeds when a retry works', async () => {
    const calls: Record<string, number> = { flaky: 0, alwaysBad: 0, good: 0 };
    const events: CouncilRuntimeEvent[] = [];

    const result = await runCouncilDiscussion(
      {
        topic: 'Проверка ретраев',
        draft: 'Черновик',
        goal: 'Дождаться ответа при временных сбоях',
        rounds: 1,
      },
      {
        config: {
          maxContextTokens: 8192,
          maxIterations: 10,
          council: {
            enabled: true,
            rounds: 1,
            chairman: 'lead',
            members: [
              { id: 'm1', provider: 'p1', model: 'flaky' },
              { id: 'm2', provider: 'p2', model: 'alwaysBad' },
              { id: 'm3', provider: 'p3', model: 'good' },
            ],
          },
        },
        retryDelayMs: 0,
        onEvent: (ev) => events.push(ev),
        providerFactory: (cfg) =>
          makeMockProvider(cfg.model, () => {
            calls[cfg.model] = (calls[cfg.model] ?? 0) + 1;
            if (cfg.model === 'flaky' && calls.flaky < 5) {
              return { content: '', shouldThrow: new Error('Request blocked') };
            }
            if (cfg.model === 'alwaysBad') {
              return { content: '', shouldThrow: new Error('Request blocked permanently') };
            }
            return { content: `OK from ${cfg.model}` };
          }),
      },
    );

    expect(calls.flaky).toBe(5);
    expect(calls.alwaysBad).toBe(5);
    expect(calls.good).toBe(1);
    expect(result).toContain('OK from flaky');
    expect(result).toContain('OK from good');
    expect(result).toContain('не ответили');
    expect(events.some((e) => e.type === 'council_done' && e.status === 'completed')).toBe(true);
  });

  it('gates council_discuss in getTools', () => {
    const tool = createCouncilTool({ getConfig: () => ({}) });
    const withoutTool = getTools(false);
    expect(withoutTool.some((t) => t.name === 'council_discuss')).toBe(false);

    const withTool = getTools(false, { councilTool: tool });
    expect(withTool.some((t) => t.name === 'council_discuss')).toBe(true);
  });

  it('restores persisted council transcript in snapshotItems', () => {
    const councilData = {
      id: 'council_test_1',
      topic: 'Тема',
      goal: 'Цель',
      draft: 'Черновик',
      totalRounds: 2,
      chairman: 'first',
      status: 'completed',
      currentPhase: 'done',
      currentRound: 2,
      announcement: 'Консилиум завершил обсуждение',
      members: [{ id: 'm1', label: 'Участник A', role: 'Критик', provider: 'p1', model: 'model-a' }],
      rounds: {
        1: {
          m1: { memberId: 'm1', status: 'done', role: 'Критик', provider: 'p1', model: 'model-a', reasoning: 'Думал', content: 'Ответ 1' },
        },
      },
      finalAnswer: 'Итог',
      startedAt: 1000,
      endedAt: 2000,
    };
    const items = snapshotItems([
      { role: 'user', content: 'Обсуди с консилиумом' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'tc1', name: 'council_discuss', arguments: {} }] },
      { role: 'tool', tool_call_id: 'tc1', name: 'council_discuss', content: 'Итог', council: councilData },
    ]);
    const councilItem = items.find((it: any) => it.k === 'council');
    expect(councilItem).toBeTruthy();
    expect(councilItem.id).toBe('council_test_1');
    expect(councilItem.data.rounds[1].m1.reasoning).toBe('Думал');
    expect(councilItem.data.finalAnswer).toBe('Итог');
  });

  it('retries chatStream failures without duplicating partial reasoning or content from failed attempts', async () => {
    let attempts = 0;
    const events: CouncilRuntimeEvent[] = [];

    const result = await runCouncilDiscussion(
      {
        topic: 'Стрим-ретрай',
        draft: 'Черновик',
        goal: 'Проверить очистку буферов',
      },
      {
        config: {
          maxContextTokens: 8192,
          maxIterations: 10,
          council: {
            enabled: true,
            rounds: 1,
            chairman: 'first',
            members: [
              { id: 'm1', provider: 'p1', model: 'flaky-stream', role: 'Критик' },
              { id: 'm2', provider: 'p2', model: 'steady', role: 'Редактор' },
            ],
          },
        },
        onEvent: (ev) => events.push(ev),
        retryDelayMs: 0,
        providerFactory: (cfg) => ({
          id: `${cfg.provider}:${cfg.model}`,
          async chat() {
            throw new Error('should use chatStream');
          },
          async *chatStream() {
            if (cfg.model === 'steady') {
              yield { type: 'content_delta', delta: 'steady-ok' };
              const response: LLMResponse = {
                content: 'steady-ok',
                usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10, cost: 0.001 },
              };
              yield { type: 'done', response };
              return response;
            }
            attempts += 1;
            if (attempts < 3) {
              yield { type: 'reasoning_delta', delta: 'stale-thought' };
              yield { type: 'content_delta', delta: 'stale-partial' };
              throw new Error(`stream dropped #${attempts}`);
            }
            yield { type: 'reasoning_delta', delta: 'clean-thought' };
            yield { type: 'content_delta', delta: 'clean-final' };
            const response: LLMResponse = {
              content: 'clean-final',
              usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10, cost: 0.001 },
            };
            yield { type: 'done', response };
            return response;
          },
        }),
      },
    );

    expect(attempts).toBe(4); // 3 attempts in round 1 + 1 synthesis call as chairman ('first')
    expect(result).toContain('clean-final');
    expect(result).not.toContain('stale-partial');
    const doneMember = events.find(
      (e): e is Extract<CouncilRuntimeEvent, { type: 'council_member_update' }> =>
        e.type === 'council_member_update' && e.round === 1 && e.memberId === 'm1' && e.status === 'done',
    );
    expect(doneMember).toBeTruthy();
    expect(doneMember?.reasoning).toBe('clean-thought');
    expect(doneMember?.reasoning).not.toContain('stale-thought');
    expect(doneMember?.content).toBe('clean-final');
    expect(doneMember?.content).not.toContain('stale-partial');
  });
});
