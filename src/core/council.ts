import { ALL_PROVIDERS } from '../cli/providers.js';
import { createExternalAgentLLMProvider, isExternalAgentProvider } from '../acp/index.js';
import { createProvider } from '../providers/index.js';
import { customProviders } from './custom-providers.js';
import { getModelContextInfo } from './models.js';
import type {
  AgentConfig,
  CouncilConfig,
  CouncilMemberConfig,
  LLMProvider,
  LLMResponse,
  Message,
  TokenUsage,
} from './types.js';

export const DEFAULT_COUNCIL_ROLES = [
  'Аналитик и критик',
  'Практик-редактор',
  'Стратег',
];

const ANON_LABELS = ['Участник A', 'Участник B', 'Участник C', 'Участник D', 'Участник E'];
const STREAM_THROTTLE_MS = 75;
const SYNTHESIS_MEMBER_ID = '__synthesis__';
const DEFAULT_MAX_MEMBER_ATTEMPTS = 5;
const DEFAULT_RETRY_BASE_DELAY_MS = 800;

export type CouncilMemberStatus = 'pending' | 'thinking' | 'responding' | 'done' | 'error';

export type CouncilRuntimeEvent =
  | {
      type: 'council_start';
      id: string;
      topic: string;
      goal: string;
      draft: string;
      totalRounds: number;
      chairman: 'first' | 'lead';
      members: Array<{
        id: string;
        label: string;
        role: string;
        provider: string;
        model: string;
      }>;
      startedAt: number;
    }
  | {
      type: 'council_phase';
      id: string;
      phase: 'round' | 'synthesis';
      round: number;
      totalRounds: number;
      announcement: string;
    }
  | {
      type: 'council_member_update';
      id: string;
      round: number;
      memberId: string;
      status: CouncilMemberStatus;
      role: string;
      provider: string;
      model: string;
      reasoning: string;
      content: string;
      startedAt?: number;
      endedAt?: number;
      tokensIn?: number;
      tokensOut?: number;
      cost?: number;
      error?: string;
    }
  | {
      type: 'council_done';
      id: string;
      status: 'completed' | 'error' | 'aborted';
      finalAnswer: string;
      totalTokens: number;
      totalCost: number;
      durationMs: number;
      endedAt: number;
      error?: string;
    };

export interface CouncilRunParams {
  topic: string;
  draft: string;
  goal: string;
  roles?: string[];
  rounds?: number;
}

export interface CouncilRunOptions {
  config: AgentConfig & Record<string, any>;
  signal?: AbortSignal;
  onEvent?: (ev: CouncilRuntimeEvent) => void;
  onUsage?: (usage: TokenUsage) => void;
  providerFactory?: (config: any) => LLMProvider;
  maxMemberAttempts?: number;
  retryDelayMs?: number;
}

export function normalizeCouncilConfig(raw: any): CouncilConfig {
  const enabled = Boolean(raw?.enabled);
  const rawRounds = Number(raw?.rounds);
  const rounds = Number.isFinite(rawRounds)
    ? Math.max(1, Math.min(3, Math.round(rawRounds)))
    : 2;
  const chairman: 'first' | 'lead' = raw?.chairman === 'lead' ? 'lead' : 'first';

  const rawMembers = Array.isArray(raw?.members) ? raw.members : [];
  const members: CouncilMemberConfig[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < rawMembers.length && members.length < 5; i++) {
    const item = rawMembers[i];
    if (!item || typeof item !== 'object') continue;
    const provider = typeof item.provider === 'string' ? item.provider.trim() : '';
    const model = typeof item.model === 'string' ? item.model.trim() : '';
    if (!provider || !model) continue;
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `m${i + 1}`;
    while (seenIds.has(id)) id = `${id}_${i + 1}`;
    seenIds.add(id);
    const role = typeof item.role === 'string' && item.role.trim() ? item.role.trim() : undefined;
    const effort =
      item.effort === null
        ? null
        : typeof item.effort === 'string' && item.effort.trim()
          ? item.effort.trim()
          : undefined;
    members.push({ id, provider, model, ...(role ? { role } : {}), ...(effort !== undefined ? { effort } : {}) });
  }

  return { enabled, members, rounds, chairman };
}

export function isCouncilReady(cfg?: CouncilConfig): boolean {
  return Boolean(cfg?.enabled && Array.isArray(cfg.members) && cfg.members.length >= 2);
}

export function resolveCouncilMemberConfig(
  parentConfig: AgentConfig & Record<string, any>,
  member: CouncilMemberConfig,
): AgentConfig & Record<string, any> {
  const provider = member.provider.trim();
  const model = member.model.trim();
  const sameProvider = provider === (parentConfig.provider || '').trim();

  const custom = customProviders(parentConfig as any)[provider];
  const listed = ALL_PROVIDERS.find((p) => p.value === provider);
  const baseUrl =
    parentConfig.baseUrls?.[provider] ||
    custom?.baseUrl ||
    listed?.baseUrl ||
    (sameProvider ? parentConfig.baseUrl : undefined);
  const apiKey =
    parentConfig.apiKeys?.[provider] !== undefined
      ? parentConfig.apiKeys[provider]
      : sameProvider
        ? parentConfig.apiKey
        : undefined;

  const ownLimit = parentConfig.contextLimits?.[model];
  const maxContextTokens =
    typeof ownLimit === 'number' && ownLimit >= 1024
      ? ownLimit
      : getModelContextInfo(model).limit;

  const next: AgentConfig & Record<string, any> = {
    ...parentConfig,
    provider,
    model,
    planMode: false,
    maxContextTokens,
  };

  if (sameProvider) {
    if (baseUrl !== undefined) next.baseUrl = baseUrl;
    if (apiKey !== undefined) next.apiKey = apiKey;
  } else {
    next.baseUrl = baseUrl;
    next.apiKey = apiKey ?? '';
  }

  if (member.effort !== undefined) {
    next.effortOverride = member.effort ?? '';
  } else {
    delete next.effortOverride;
  }

  return next;
}

function makeMemberProvider(
  memberCfg: AgentConfig & Record<string, any>,
  providerFactory?: (config: any) => LLMProvider,
): LLMProvider {
  if (providerFactory) {
    return providerFactory(memberCfg);
  }
  const providerId = String(memberCfg.provider || '');
  if (isExternalAgentProvider(providerId)) {
    return createExternalAgentLLMProvider({
      providerId,
      model: String(memberCfg.model || ''),
      cwd: memberCfg.cwd || process.cwd(),
      effort: typeof memberCfg.effortOverride === 'string' && memberCfg.effortOverride ? memberCfg.effortOverride : undefined,
    });
  }
  return createProvider(memberCfg);
}

interface MemberTurnResult {
  memberId: string;
  label: string;
  role: string;
  provider: string;
  model: string;
  ok: boolean;
  reasoning: string;
  content: string;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  error?: string;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!err) return false;
  const msg = String((err as any)?.message || err);
  return (err as any)?.name === 'AbortError' || /aborted|cancelled/i.test(msg);
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function runSingleMemberCall(args: {
  councilId: string;
  round: number;
  memberId: string;
  label: string;
  role: string;
  provider: string;
  model: string;
  llm: LLMProvider;
  messages: Message[];
  signal?: AbortSignal;
  onEvent?: (ev: CouncilRuntimeEvent) => void;
  onUsage?: (usage: TokenUsage) => void;
  maxAttempts?: number;
  retryDelayMs?: number;
}): Promise<MemberTurnResult> {
  const {
    councilId,
    round,
    memberId,
    label,
    role,
    provider,
    model,
    llm,
    messages,
    signal,
    onEvent,
    onUsage,
    maxAttempts,
    retryDelayMs,
  } = args;

  const attempts = Math.max(1, Math.round(maxAttempts ?? DEFAULT_MAX_MEMBER_ATTEMPTS));
  const baseDelay = Math.max(0, retryDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS);
  const startedAt = Date.now();
  let reasoning = '';
  let content = '';
  let status: CouncilMemberStatus = 'thinking';
  let lastEmitAt = 0;

  const emit = (force = false, extra?: { endedAt?: number; tokensIn?: number; tokensOut?: number; cost?: number; error?: string }) => {
    if (!onEvent) return;
    const now = Date.now();
    if (!force && now - lastEmitAt < STREAM_THROTTLE_MS) return;
    lastEmitAt = now;
    onEvent({
      type: 'council_member_update',
      id: councilId,
      round,
      memberId,
      status,
      role,
      provider,
      model,
      reasoning,
      content,
      startedAt,
      ...extra,
    });
  };

  for (let attempt = 1; attempt <= attempts; attempt++) {
    reasoning = '';
    content = '';
    status = 'thinking';
    lastEmitAt = 0;
    emit(true);

    try {
      let response: LLMResponse;
      if (typeof llm.chatStream === 'function') {
        const gen = llm.chatStream({ messages, signal });
        let finalRes: LLMResponse | undefined;
        while (true) {
          if (signal?.aborted) {
            throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
          }
          const step = await gen.next();
          if (step.done) {
            finalRes = step.value;
            break;
          }
          const chunk = step.value;
          if (chunk.type === 'reasoning_delta' && chunk.delta) {
            reasoning += chunk.delta;
            if (status !== 'thinking' && !content) status = 'thinking';
            emit(false);
          } else if (chunk.type === 'content_delta' && chunk.delta) {
            content += chunk.delta;
            const becameResponding = status !== 'responding';
            status = 'responding';
            emit(becameResponding);
          } else if (chunk.type === 'done' && chunk.response) {
            finalRes = chunk.response;
          }
        }
        response = finalRes ?? { content };
      } else {
        status = 'responding';
        emit(true);
        response = await llm.chat({ messages, signal });
      }

      if (response.content && !content) {
        content = response.content;
      }
      const usage = response.usage;
      const tokensIn = usage?.promptTokens ?? 0;
      const tokensOut = usage?.completionTokens ?? 0;
      const cost = usage?.cost ?? 0;
      if (usage && onUsage) {
        try { onUsage(usage); } catch {}
      }

      status = 'done';
      const endedAt = Date.now();
      emit(true, { endedAt, tokensIn, tokensOut, cost });
      return {
        memberId,
        label,
        role,
        provider,
        model,
        ok: true,
        reasoning,
        content: content.trim(),
        tokensIn,
        tokensOut,
        cost,
      };
    } catch (err: any) {
      if (isAbortError(err, signal) || attempt >= attempts) {
        status = 'error';
        const endedAt = Date.now();
        const errorMsg = isAbortError(err, signal)
          ? 'Прервано пользователем'
          : (err?.message ? String(err.message) : String(err));
        emit(true, { endedAt, error: errorMsg });
        return {
          memberId,
          label,
          role,
          provider,
          model,
          ok: false,
          reasoning,
          content: content.trim(),
          tokensIn: 0,
          tokensOut: 0,
          cost: 0,
          error: errorMsg,
        };
      }

      try {
        await sleepWithAbort(baseDelay * Math.min(attempt, 4), signal);
      } catch {
        status = 'error';
        const endedAt = Date.now();
        emit(true, { endedAt, error: 'Прервано пользователем' });
        return {
          memberId,
          label,
          role,
          provider,
          model,
          ok: false,
          reasoning,
          content: content.trim(),
          tokensIn: 0,
          tokensOut: 0,
          cost: 0,
          error: 'Прервано пользователем',
        };
      }
    }
  }

  return {
    memberId,
    label,
    role,
    provider,
    model,
    ok: false,
    reasoning,
    content: content.trim(),
    tokensIn: 0,
    tokensOut: 0,
    cost: 0,
    error: 'Не удалось получить ответ участника.',
  };
}

function buildRound1Messages(params: CouncilRunParams, role: string): Message[] {
  return [
    {
      role: 'system',
      content: [
        `Ты — участник экспертного Консилиума. Твоя роль: ${role}.`,
        'Твоя задача: дать честный, глубокий и независимый разбор идеи/черновика.',
        'Определи слабые места, риски, клише и упущенные возможности, а затем предложи конкретную улучшенную версию или правки.',
        'Отвечай чётко, по делу, без воды и лишней вежливости. Пиши на языке задачи.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `## Тема и контекст\n${params.topic.trim()}`,
        `## Цель обсуждения\n${params.goal.trim()}`,
        `## Исходная идея / черновик\n${params.draft.trim()}`,
        'Проведи независимый разбор со своей позиции и предложи доработанный вариант.',
      ].join('\n\n'),
    },
  ];
}

function buildCritiqueMessages(
  params: CouncilRunParams,
  round: number,
  role: string,
  ownLabel: string,
  prevRound: MemberTurnResult[],
): Message[] {
  const peerBlocks = prevRound
    .filter((r) => r.ok && r.content)
    .map((r) => {
      const marker = r.label === ownLabel ? ' (ваш прошлый ответ)' : '';
      return `### ${r.label}${marker}\n${r.content}`;
    })
    .join('\n\n---\n\n');

  return [
    {
      role: 'system',
      content: [
        `Ты — участник экспертного Консилиума. Твоя роль: ${role}. Раунд ${round}: перекрёстная критика и доработка.`,
        'Внимательно изучи анонимные ответы коллег.',
        '1. Укажи, в чём другие участники ошибаются, недожимают или упускают главное.',
        '2. Забери их самые сильные идеи и аргументы.',
        '3. Предложи обновлённый, более сильный и цельный вариант, приближающий нас к цели.',
        'Отвечай конкретно и конструктивно, без воды. Пиши на языке задачи.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `## Тема и контекст\n${params.topic.trim()}`,
        `## Цель обсуждения\n${params.goal.trim()}`,
        `## Исходная идея / черновик\n${params.draft.trim()}`,
        `## Позиции участников из прошлого раунда\n\n${peerBlocks}`,
        'Раскритикуй слабые стороны, объедини сильные решения и выдай доработанную версию.',
      ].join('\n\n'),
    },
  ];
}

function buildSynthesisMessages(
  params: CouncilRunParams,
  finalRound: MemberTurnResult[],
): Message[] {
  const blocks = finalRound
    .filter((r) => r.ok && r.content)
    .map((r) => `### ${r.label} — ${r.role}\n${r.content}`)
    .join('\n\n---\n\n');

  return [
    {
      role: 'system',
      content: [
        'Ты — председатель экспертного Консилиума.',
        'На основе финальных позиций всех участников собери ОДИН лучший итоговый результат.',
        'Структура ответа:',
        '1. **Итоговый вариант** — готовое, отточенное решение (без меток участников и воды).',
        '2. **Ключевые улучшения** — 3–5 коротких пунктов, что стало лучше по сравнению с черновиком.',
        '3. **Разногласия и компромиссы** — кратко, если участники спорили о важных решениях (или опусти, если был консенсус).',
        'Пиши на языке задачи. Без лишних вступлений.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `## Тема и контекст\n${params.topic.trim()}`,
        `## Цель обсуждения\n${params.goal.trim()}`,
        `## Исходный черновик\n${params.draft.trim()}`,
        `## Финальные позиции участников\n\n${blocks}`,
        'Собери финальный консенсус.',
      ].join('\n\n'),
    },
  ];
}

export async function runCouncilDiscussion(
  params: CouncilRunParams,
  opts: CouncilRunOptions,
): Promise<string> {
  const councilCfg = normalizeCouncilConfig(opts.config.council);
  if (!isCouncilReady(councilCfg)) {
    throw new Error('Консилиум не настроен или выключен: включите его в настройках и выберите минимум 2 модели.');
  }

  const membersCfg = councilCfg.members!;
  const totalRoundsRaw = params.rounds !== undefined ? Number(params.rounds) : (councilCfg.rounds ?? 2);
  const totalRounds = Number.isFinite(totalRoundsRaw)
    ? Math.max(1, Math.min(3, Math.round(totalRoundsRaw)))
    : 2;
  const chairman: 'first' | 'lead' = councilCfg.chairman === 'lead' ? 'lead' : 'first';

  const councilId = `council_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const startedAt = Date.now();
  let totalTokens = 0;
  let totalCost = 0;

  const trackUsage = (u: TokenUsage) => {
    totalTokens += u.totalTokens || (u.promptTokens + u.completionTokens);
    totalCost += u.cost ?? 0;
    opts.onUsage?.(u);
  };

  const resolvedMembers = membersCfg.map((m, i) => ({
    cfg: m,
    id: m.id,
    label: ANON_LABELS[i] || `Участник ${i + 1}`,
    role:
      (typeof params.roles?.[i] === 'string' && params.roles[i]!.trim()) ||
      m.role ||
      DEFAULT_COUNCIL_ROLES[i % DEFAULT_COUNCIL_ROLES.length],
    provider: m.provider,
    model: m.model,
  }));

  const emitEvent = (ev: CouncilRuntimeEvent) => {
    try { opts.onEvent?.(ev); } catch {}
  };

  emitEvent({
    type: 'council_start',
    id: councilId,
    topic: params.topic.trim(),
    goal: params.goal.trim(),
    draft: params.draft.trim(),
    totalRounds,
    chairman,
    members: resolvedMembers.map((m) => ({
      id: m.id,
      label: m.label,
      role: m.role,
      provider: m.provider,
      model: m.model,
    })),
    startedAt,
  });

  let doneEmitted = false;
  const emitDone = (ev: Extract<CouncilRuntimeEvent, { type: 'council_done' }>) => {
    if (doneEmitted) return;
    doneEmitted = true;
    emitEvent(ev);
  };

  const abortIfNeeded = () => {
    if (opts.signal?.aborted) {
      const endedAt = Date.now();
      emitDone({
        type: 'council_done',
        id: councilId,
        status: 'aborted',
        finalAnswer: '',
        totalTokens,
        totalCost,
        durationMs: endedAt - startedAt,
        endedAt,
        error: 'Обсуждение прервано',
      });
      throw Object.assign(new Error('Консилиум прерван пользователем.'), { name: 'AbortError' });
    }
  };

  const allRounds: MemberTurnResult[][] = [];
  const failedMembers = new Set<string>();

  try {
    for (let round = 1; round <= totalRounds; round++) {
      abortIfNeeded();
      const announcement =
        round === 1
          ? (totalRounds > 1 ? `Раунд 1/${totalRounds} · Независимый разбор идеи` : 'Независимый разбор идеи')
          : `Раунд ${round}/${totalRounds} · Перекрёстная критика и доработка`;

      emitEvent({
        type: 'council_phase',
        id: councilId,
        phase: 'round',
        round,
        totalRounds,
        announcement,
      });

      const activeMembers = round === 1
        ? resolvedMembers
        : resolvedMembers.filter((m) => !failedMembers.has(m.id));

      if (activeMembers.length === 0) {
        break;
      }

      const prevRound = round > 1 ? allRounds[round - 2] : [];
      const roundResults = await Promise.allSettled(
        activeMembers.map(async (m) => {
          const memberCfg = resolveCouncilMemberConfig(opts.config, m.cfg);
          const llm = makeMemberProvider(memberCfg, opts.providerFactory);
          const messages =
            round === 1
              ? buildRound1Messages(params, m.role)
              : buildCritiqueMessages(params, round, m.role, m.label, prevRound);
          return runSingleMemberCall({
            councilId,
            round,
            memberId: m.id,
            label: m.label,
            role: m.role,
            provider: m.provider,
            model: m.model,
            llm,
            messages,
            signal: opts.signal,
            onEvent: emitEvent,
            onUsage: trackUsage,
            maxAttempts: opts.maxMemberAttempts,
            retryDelayMs: opts.retryDelayMs,
          });
        }),
      );

      abortIfNeeded();

      const parsed: MemberTurnResult[] = roundResults.map((res, idx) => {
        if (res.status === 'fulfilled') {
          if (!res.value.ok) failedMembers.add(res.value.memberId);
          return res.value;
        }
        const m = activeMembers[idx];
        failedMembers.add(m.id);
        return {
          memberId: m.id,
          label: m.label,
          role: m.role,
          provider: m.provider,
          model: m.model,
          ok: false,
          reasoning: '',
          content: '',
          tokensIn: 0,
          tokensOut: 0,
          cost: 0,
          error: res.reason?.message ? String(res.reason.message) : String(res.reason),
        };
      });

      allRounds.push(parsed);
    }

    const lastRound = allRounds[allRounds.length - 1] ?? [];
    const surviving = lastRound.filter((r) => r.ok && r.content);

    if (surviving.length === 0) {
      const firstErr = lastRound.find((r) => r.error)?.error || 'Ни один участник не вернул ответ.';
      const endedAt = Date.now();
      emitEvent({
        type: 'council_done',
        id: councilId,
        status: 'error',
        finalAnswer: '',
        totalTokens,
        totalCost,
        durationMs: endedAt - startedAt,
        endedAt,
        error: firstErr,
      });
      throw new Error(`Консилиум завершился с ошибкой: ${firstErr}`);
    }

    let finalAnswer = '';
    const failedNote = failedMembers.size > 0
      ? `\n\n_Примечание: ${failedMembers.size} участник(ов) не ответили из-за ошибки или таймаута; итог собран по ${surviving.length} ответам._`
      : '';

    if (chairman === 'first') {
      abortIfNeeded();
      const chairInfo = resolvedMembers.find((m) => m.id === surviving[0].memberId) ?? resolvedMembers[0];
      emitEvent({
        type: 'council_phase',
        id: councilId,
        phase: 'synthesis',
        round: totalRounds + 1,
        totalRounds,
        announcement: 'Финализация · Сборка итогового решения',
      });

      const chairCfg = resolveCouncilMemberConfig(opts.config, chairInfo.cfg);
      const chairLlm = makeMemberProvider(chairCfg, opts.providerFactory);
      const synthRes = await runSingleMemberCall({
        councilId,
        round: totalRounds + 1,
        memberId: SYNTHESIS_MEMBER_ID,
        label: 'Председатель',
        role: `Председатель (${chairInfo.role})`,
        provider: chairInfo.provider,
        model: chairInfo.model,
        llm: chairLlm,
        messages: buildSynthesisMessages(params, surviving),
        signal: opts.signal,
        onEvent: emitEvent,
        onUsage: trackUsage,
        maxAttempts: opts.maxMemberAttempts,
        retryDelayMs: opts.retryDelayMs,
      });

      abortIfNeeded();

      if (synthRes.ok && synthRes.content) {
        finalAnswer = synthRes.content + failedNote;
      } else {
        finalAnswer =
          surviving.map((r) => `### ${r.label} (${r.role}, ${r.model})\n${r.content}`).join('\n\n---\n\n') +
          failedNote;
      }
    } else {
      finalAnswer =
        surviving.map((r) => `### ${r.label} (${r.role}, ${r.model})\n${r.content}`).join('\n\n---\n\n') +
        failedNote;
    }

    const endedAt = Date.now();
    emitDone({
      type: 'council_done',
      id: councilId,
      status: 'completed',
      finalAnswer,
      totalTokens,
      totalCost,
      durationMs: endedAt - startedAt,
      endedAt,
    });

    return finalAnswer;
  } catch (err: any) {
    if (isAbortError(err, opts.signal)) {
      const endedAt = Date.now();
      emitDone({
        type: 'council_done',
        id: councilId,
        status: 'aborted',
        finalAnswer: '',
        totalTokens,
        totalCost,
        durationMs: endedAt - startedAt,
        endedAt,
        error: 'Обсуждение прервано',
      });
    }
    throw err;
  }
}
