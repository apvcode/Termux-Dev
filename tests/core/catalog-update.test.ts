import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { mergeOpenRouterModels } from '../../src/core/catalog-util.js';
import { maybeAutoRefreshCatalog, setCatalogs } from '../../src/core/capabilities.js';
import { getModelOutputLimit } from '../../src/core/models.js';
import { VisionCatalog, setVisionCatalogs, slimVision } from '../../src/core/vision.js';

const tmpDirs: string[] = [];
afterEach(() => {
  setCatalogs(null, null);
  setVisionCatalogs(null, null);
  for (const d of tmpDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('mergeOpenRouterModels', () => {
  it('adds missing OpenRouter models with converted pricing and limits without overwriting existing models.dev entries', () => {
    const api: Record<string, any> = {
      openrouter: {
        id: 'openrouter',
        models: {
          'anthropic/claude-sonnet-4': {
            id: 'anthropic/claude-sonnet-4',
            limit: { context: 200000 },
            cost: { input: 3, output: 15 },
          },
        },
      },
    };

    const orPayload = {
      data: [
        {
          id: 'anthropic/claude-sonnet-4',
          context_length: 999999,
          top_provider: { max_completion_tokens: 64000 },
          pricing: { prompt: '0.000009', completion: '0.000099' },
          architecture: { input_modalities: ['text', 'image'] },
        },
        {
          id: 'brand-new/model-x',
          name: 'Model X',
          context_length: 262144,
          top_provider: { max_completion_tokens: 32768 },
          pricing: {
            prompt: '0.0000015',
            completion: '0.000006',
            input_cache_read: '0.0000003',
          },
          architecture: { input_modalities: ['text', 'image'] },
        },
      ],
    };

    mergeOpenRouterModels(api, orPayload);

    // Existing entry: keeps original context & cost, backfills missing output & modalities
    const existing = api.openrouter.models['anthropic/claude-sonnet-4'];
    expect(existing.limit.context).toBe(200000);
    expect(existing.limit.output).toBe(64000);
    expect(existing.cost).toEqual({ input: 3, output: 15 });
    expect(existing.modalities.input).toEqual(['text', 'image']);

    // New entry: added with USD per 1M tokens
    const added = api.openrouter.models['brand-new/model-x'];
    expect(added.limit).toEqual({ context: 262144, output: 32768 });
    expect(added.cost).toEqual({ input: 1.5, output: 6, cache_read: 0.3 });
    expect(added.modalities.input).toEqual(['text', 'image']);
  });
});

describe('output token limits in VisionCatalog & models.ts', () => {
  it('extracts and resolves max output tokens', () => {
    const vf = slimVision({
      openai: {
        models: {
          'gpt-5.4': {
            modalities: { input: ['text', 'image'] },
            limit: { context: 1050000, output: 128000 },
          },
        },
      },
    });
    const cat = new VisionCatalog(vf);
    expect(cat.outputLimit('openai/gpt-5.4')).toBe(128000);

    setVisionCatalogs(cat, null);
    expect(getModelOutputLimit('gpt-5.4')).toBe(128000);
  });
});

describe('maybeAutoRefreshCatalog', () => {
  it('skips when catalogue is fresh (<7 days) and refreshes when stale (>7 days)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-auto-cat-'));
    tmpDirs.push(dir);

    const today = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(
      path.join(dir, 'reasoning-catalog.json'),
      JSON.stringify({ version: 1, generated: today, source: 'test', shapes: [], models: {} }),
    );

    let fetches = 0;
    const mockFetch = (async () => {
      fetches += 1;
      return new Response(
        JSON.stringify({
          openai: {
            models: {
              'gpt-5': {
                reasoning_options: [{ type: 'effort', values: ['low', 'medium', 'high'] }],
                modalities: { input: ['text', 'image'] },
                limit: { context: 400000, output: 128000 },
                cost: { input: 1.25, output: 10 },
              },
            },
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const skipped = await maybeAutoRefreshCatalog({ dir, maxAgeDays: 7, fetchImpl: mockFetch });
    expect(skipped).toBe(false);
    expect(fetches).toBe(0);

    // Make it 15 days old
    const staleDate = new Date(Date.now() - 15 * 86_400_000).toISOString().slice(0, 10);
    fs.writeFileSync(
      path.join(dir, 'reasoning-catalog.json'),
      JSON.stringify({ version: 1, generated: staleDate, source: 'test', shapes: [], models: {} }),
    );

    const refreshed = await maybeAutoRefreshCatalog({ dir, maxAgeDays: 7, fetchImpl: mockFetch });
    expect(refreshed).toBe(true);
    expect(fetches).toBeGreaterThanOrEqual(1);
    const updated = JSON.parse(fs.readFileSync(path.join(dir, 'reasoning-catalog.json'), 'utf8'));
    expect(updated.generated).toBe(today);
  });
});
