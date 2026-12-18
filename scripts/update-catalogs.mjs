// Unified catalog updater: fetches https://models.dev/api.json (OpenCode) + best-effort
// https://openrouter.ai/api/v1/models, then regenerates:
//   - src/core/reasoning-catalog.json
//   - src/core/price-catalog.json
//   - src/core/vision-catalog.json (modalities + context + output limits)
//   - src/core/model-limits.json (fallback context window table)
//   - src/cli/providers.json & src/cli/providers.ts (preserving curated & local providers)
// Run after `npm run build`: node scripts/update-catalogs.mjs (or `npm run update-catalogs`)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { slimCatalog } from '../dist/core/capabilities.js';
import { OPENROUTER_MODELS_URL, mergeOpenRouterModels } from '../dist/core/catalog-util.js';
import { slimPrices } from '../dist/core/prices.js';
import { slimVision } from '../dist/core/vision.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const [res, orJson] = await Promise.all([
  fetch('https://models.dev/api.json', { signal: AbortSignal.timeout(60_000) }),
  fetch(OPENROUTER_MODELS_URL, { signal: AbortSignal.timeout(20_000) })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null),
]);
if (!res.ok) throw new Error(`models.dev answered HTTP ${res.status}`);
const api = await res.json();
if (orJson) {
  mergeOpenRouterModels(api, orJson);
  const orCount = Array.isArray(orJson?.data) ? orJson.data.length : 0;
  console.log(`Merged ${orCount} OpenRouter models as fallback.`);
} else {
  console.log('OpenRouter fallback unavailable, continuing with models.dev only.');
}

// 1. reasoning-catalog.json
const file = slimCatalog(api);
const models = Object.values(file.models).reduce((n, m) => n + Object.keys(m).length, 0);
if (models === 0) throw new Error('no reasoning data in the response');
const target = path.join(root, 'src/core/reasoning-catalog.json');
fs.writeFileSync(target, JSON.stringify(file));
console.log(`${models} models, ${Object.keys(file.models).length} providers, ${fs.statSync(target).size} bytes -> src/core/reasoning-catalog.json`);

// 2. price-catalog.json
const prices = slimPrices(api);
const priced = Object.values(prices.models).reduce((n, m) => n + Object.keys(m).length, 0);
if (priced === 0) throw new Error('no price data in the response');
const priceTarget = path.join(root, 'src/core/price-catalog.json');
fs.writeFileSync(priceTarget, JSON.stringify(prices));
console.log(`${priced} priced models, ${prices.rows.length} distinct prices, ${fs.statSync(priceTarget).size} bytes -> src/core/price-catalog.json`);

// 3. vision-catalog.json (modalities + context + output)
const vision = slimVision(api);
if (vision.yes.length === 0) throw new Error('no modality data in the response');
const visionTarget = path.join(root, 'src/core/vision-catalog.json');
fs.writeFileSync(visionTarget, JSON.stringify(vision));
console.log(`${vision.yes.length} models read images, ${vision.no.length} text only, ${Object.keys(vision.context ?? {}).length} context, ${Object.keys(vision.output ?? {}).length} output -> src/core/vision-catalog.json`);

// 4. model-limits.json (fallback context window table)
const limitsTarget = path.join(root, 'src/core/model-limits.json');
let limits = {};
try {
  limits = JSON.parse(fs.readFileSync(limitsTarget, 'utf8'));
} catch {}
for (const [key, ctx] of Object.entries(vision.context ?? {})) {
  if (typeof ctx === 'number' && ctx >= 1024) limits[key] = ctx;
}
for (const [providerId, provider] of Object.entries(api || {})) {
  for (const [modelId, model] of Object.entries(provider?.models || {})) {
    const ctx = model?.limit?.context;
    if (typeof ctx !== 'number' || ctx < 1024) continue;
    const cleanId = String(modelId).toLowerCase().trim();
    if (!cleanId) continue;
    limits[cleanId] = ctx;
    if (!cleanId.includes('/')) {
      limits[`${providerId.toLowerCase()}/${cleanId}`] = ctx;
    }
  }
}
const sortedLimits = Object.fromEntries(
  Object.entries(limits).sort((a, b) => a[0].localeCompare(b[0])),
);
fs.writeFileSync(limitsTarget, JSON.stringify(sortedLimits, null, 2) + '\n');
console.log(`${Object.keys(sortedLimits).length} entries -> src/core/model-limits.json`);

// 5. providers.json & providers.ts (preserve existing curated & local providers)
const providersJsonPath = path.join(root, 'src/cli/providers.json');
const providersTsPath = path.join(root, 'src/cli/providers.ts');
let existingProviders = [];
try {
  existingProviders = JSON.parse(fs.readFileSync(providersJsonPath, 'utf8'));
} catch {}
const providerMap = new Map();
for (const p of existingProviders) {
  if (p && typeof p.value === 'string') providerMap.set(p.value, p);
}
let addedProviders = 0;
for (const [id, p] of Object.entries(api || {})) {
  if (providerMap.has(id)) continue;
  const apiUrl = typeof p?.api === 'string' ? p.api.trim().replace(/\/+$/, '') : '';
  if (!/^https:\/\//i.test(apiUrl)) continue;
  providerMap.set(id, {
    value: id,
    label: typeof p?.name === 'string' && p.name.trim() ? p.name.trim() : id,
    baseUrl: apiUrl,
  });
  addedProviders += 1;
}
const sortedProviders = [...providerMap.values()].sort((a, b) => a.value.localeCompare(b.value));
fs.writeFileSync(providersJsonPath, JSON.stringify(sortedProviders, null, 2) + '\n');
fs.writeFileSync(
  providersTsPath,
  `export interface ProviderInfo { value: string; label: string; baseUrl: string; }\n\nexport const ALL_PROVIDERS: ProviderInfo[] = ${JSON.stringify(sortedProviders, null, 2)};\n`,
);
console.log(`${sortedProviders.length} providers (+${addedProviders} new) -> src/cli/providers.{json,ts}`);
