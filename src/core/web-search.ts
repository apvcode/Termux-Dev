/**
 * Which service web_search asks.
 *
 * Without a key devx scrapes DuckDuckGo's HTML page (see tools/search-backends.ts). A key for
 * Brave, Tavily, Serper, DeepSeek, Exa or a service of the user's own puts that service first;
 * when it refuses (401, 429, a timeout) the free way is used instead, and the tool says so.
 *
 * The setting lives in ~/.devxrc.json under `webSearch`:
 *
 *   "webSearch": { "provider": "brave", "keys": { "brave": "BSA..." }, "urls": { "custom": "https://..." } }
 *
 * The keys are kept per service, so switching from Brave to Tavily and back does not lose one.
 */

export const WEB_PROVIDER_IDS = ['auto', 'brave', 'tavily', 'serper', 'deepseek', 'exa', 'custom'] as const;
export type WebProviderId = (typeof WEB_PROVIDER_IDS)[number];

export interface WebProviderInfo {
  id: WebProviderId;
  /** The name the tool puts in its Source line (the panel takes the name of the language instead). */
  label: string;
  /** The service answers only with a key. */
  needsKey: boolean;
  /** The user must give the address (a service of their own). */
  needsUrl: boolean;
}

export const WEB_PROVIDERS: WebProviderInfo[] = [
  { id: 'auto', label: 'DuckDuckGo', needsKey: false, needsUrl: false },
  { id: 'brave', label: 'Brave', needsKey: true, needsUrl: false },
  { id: 'tavily', label: 'Tavily', needsKey: true, needsUrl: false },
  { id: 'serper', label: 'Serper', needsKey: true, needsUrl: false },
  { id: 'deepseek', label: 'DeepSeek', needsKey: true, needsUrl: false },
  { id: 'exa', label: 'Exa', needsKey: true, needsUrl: false },
  { id: 'custom', label: 'Custom', needsKey: false, needsUrl: true },
];

export function providerInfo(id: string | undefined): WebProviderInfo {
  return WEB_PROVIDERS.find((p) => p.id === id) ?? WEB_PROVIDERS[0];
}

export function isWebProvider(id: unknown): id is WebProviderId {
  return typeof id === 'string' && (WEB_PROVIDER_IDS as readonly string[]).includes(id);
}

/** The name for the tool's Source line. */
export function providerLabel(id: string | undefined): string {
  return providerInfo(id).label;
}

export interface WebSearchSettings {
  provider: WebProviderId;
  /** key per service id */
  keys: Record<string, string>;
  /** address per service id (only `custom` has one) */
  urls: Record<string, string>;
}

export const EMPTY_WEB_SEARCH: WebSearchSettings = { provider: 'auto', keys: {}, urls: {} };

/** A plain object of strings: anything else in the config file is dropped instead of being trusted. */
function stringRecord(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

function cleanUrl(url: string): string {
  return url.trim().replace(/\s+/g, '');
}

/**
 * The block from the config. A hand-written `"webSearch": "brave"` is understood too (the key then
 * has to be in `keys`), and so is a block with a key of its own (`apiKey`) from an early version.
 * An unknown provider means `auto`, so a typo never breaks the search.
 */
export function webSearchSettings(config: unknown): WebSearchSettings {
  const block = config && typeof config === 'object' ? (config as Record<string, any>).webSearch : undefined;
  if (isWebProvider(block)) return { provider: block, keys: {}, urls: {} };
  const out: WebSearchSettings = { provider: 'auto', keys: {}, urls: {} };
  if (!block || typeof block !== 'object') return out;
  if (isWebProvider(block.provider)) out.provider = block.provider;
  out.keys = stringRecord(block.keys);
  const directKey = typeof block.apiKey === 'string' ? block.apiKey.trim() : '';
  if (directKey && out.provider !== 'auto' && !out.keys[out.provider]) out.keys[out.provider] = directKey;
  out.urls = stringRecord(block.urls);
  if (typeof block.baseUrl === 'string' && block.baseUrl.trim() && !out.urls.custom) out.urls.custom = cleanUrl(block.baseUrl);
  for (const [id, url] of Object.entries(out.urls)) out.urls[id] = cleanUrl(url);
  return out;
}

/** The key saved for a service ('' when there is none). */
export function webSearchKey(settings: WebSearchSettings, provider: string = settings.provider): string {
  return settings.keys[provider] ?? '';
}

/**
 * Whether the chosen service can be asked at all. `auto` never is (the free pages are always there);
 * a service of the user's own needs an address, and the rest need a key.
 */
export function webSearchReady(settings: WebSearchSettings): boolean {
  const info = providerInfo(settings.provider);
  if (info.id === 'auto') return false;
  if (info.needsUrl && !settings.urls[info.id]) return false;
  if (info.needsKey && !settings.keys[info.id]) return false;
  return true;
}

// ───────────────────────── changes (pure) ─────────────────────────

export function withWebProvider(settings: WebSearchSettings, provider: WebProviderId): WebSearchSettings {
  return { ...settings, provider };
}

/** Saves the key of a service; an empty value removes it. */
export function withWebSearchKey(settings: WebSearchSettings, provider: string, key: string): WebSearchSettings {
  const keys = { ...settings.keys };
  const value = key.trim();
  if (value) keys[provider] = value;
  else delete keys[provider];
  return { ...settings, keys };
}

/** Saves the address of the user's own service; an empty value removes it. */
export function withWebSearchUrl(settings: WebSearchSettings, url: string): WebSearchSettings {
  const urls = { ...settings.urls };
  const value = cleanUrl(url);
  if (value) urls.custom = value;
  else delete urls.custom;
  return { ...settings, urls };
}

// ───────────────────────── what the tools see ─────────────────────────

/**
 * The setting as the tools see it. Set once at start-up from the effective config (and again when
 * the panel closes), so web_search does not have to be handed the config on every call.
 */
let active: WebSearchSettings = EMPTY_WEB_SEARCH;

export function configureWebSearch(config: unknown): WebSearchSettings {
  active = webSearchSettings(config);
  return active;
}

export function currentWebSearch(): WebSearchSettings {
  return active;
}
