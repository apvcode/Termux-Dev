import fs from 'fs';
import os from 'os';
import path from 'path';

export function devxDir(): string {
  return path.join(os.homedir(), '.devx');
}

export function readJsonFile<T>(file: string): T | null {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** The key used to match model ids written differently ("claude-sonnet-4.5" / "claude-sonnet-4-5-20250929"). */
export function normalizeModelKey(model: string): string {
  const parts = model.toLowerCase().trim().split('/');
  return (parts[parts.length - 1] || '')
    .replace(/:.*$/, '')
    .replace(/-latest$/, '')
    .replace(/-\d{4}-?\d{2}-?\d{2}$/, '')
    .replace(/\./g, '-');
}

// Providers that make the models themselves are preferred when several offer the same model.
export const NATIVE_PROVIDERS = ['openai', 'anthropic', 'google', 'deepseek', 'alibaba', 'xai', 'zai', 'moonshotai', 'mistral', 'meta', 'nvidia', 'groq'];

export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

const perMillion = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(n * 1_000_000 * 1e6) / 1e6;
};

/**
 * Merges OpenRouter's public `/api/v1/models` payload into a models.dev-shaped catalogue.
 * Existing models.dev entries keep priority; missing models or missing limit/cost/modality fields are backfilled.
 */
export function mergeOpenRouterModels(api: Record<string, any>, openRouterPayload: any): Record<string, any> {
  const list: any[] = Array.isArray(openRouterPayload)
    ? openRouterPayload
    : Array.isArray(openRouterPayload?.data)
      ? openRouterPayload.data
      : [];
  if (!api || typeof api !== 'object' || list.length === 0) return api;

  const orProvider = (api.openrouter ??= {
    id: 'openrouter',
    name: 'OpenRouter',
    api: 'https://openrouter.ai/api/v1',
    models: {},
  });
  const models: Record<string, any> = (orProvider.models ??= {});
  const lowerKeyMap = new Map<string, string>();
  for (const k of Object.keys(models)) lowerKeyMap.set(k.toLowerCase(), k);

  for (const m of list) {
    if (!m || typeof m.id !== 'string' || !m.id.trim()) continue;
    const id = m.id.trim();
    const existingKey = lowerKeyMap.get(id.toLowerCase());
    const targetKey = existingKey ?? id;
    const existing = existingKey ? models[existingKey] : undefined;

    const context = typeof m.context_length === 'number' && m.context_length >= 1024 ? m.context_length : undefined;
    const output = typeof m.top_provider?.max_completion_tokens === 'number' && m.top_provider.max_completion_tokens >= 256
      ? m.top_provider.max_completion_tokens
      : undefined;
    const inputMod = Array.isArray(m.architecture?.input_modalities) ? m.architecture.input_modalities : undefined;

    const inCost = perMillion(m.pricing?.prompt);
    const outCost = perMillion(m.pricing?.completion);
    const cacheRead = perMillion(m.pricing?.input_cache_read);
    const cacheWrite = perMillion(m.pricing?.input_cache_write);
    const cost = inCost !== undefined && outCost !== undefined
      ? {
          input: inCost,
          output: outCost,
          ...(cacheRead !== undefined ? { cache_read: cacheRead } : {}),
          ...(cacheWrite !== undefined ? { cache_write: cacheWrite } : {}),
        }
      : undefined;

    if (!existing) {
      const entry: Record<string, any> = { id, name: typeof m.name === 'string' && m.name ? m.name : id };
      if (context !== undefined || output !== undefined) {
        entry.limit = {
          ...(context !== undefined ? { context } : {}),
          ...(output !== undefined ? { output } : {}),
        };
      }
      if (cost) entry.cost = cost;
      if (inputMod) entry.modalities = { input: inputMod };
      models[targetKey] = entry;
      lowerKeyMap.set(id.toLowerCase(), targetKey);
      continue;
    }

    if (context !== undefined || output !== undefined) {
      existing.limit ??= {};
      if (existing.limit.context === undefined && context !== undefined) existing.limit.context = context;
      if (existing.limit.output === undefined && output !== undefined) existing.limit.output = output;
    }
    if (!existing.cost && cost) existing.cost = cost;
    if (!existing.modalities?.input && inputMod) {
      existing.modalities = { ...(existing.modalities || {}), input: inputMod };
    }
  }
  return api;
}
