/**
 * Applies a project-level config file (.devx.json / .devxrc.json found in the
 * working directory) on top of the user's own configuration.
 *
 * That file comes from the repository, i.e. from whoever wrote the repository, so:
 *  - harmless tuning (model, limits, theme) is always applied;
 *  - everything that decides WHERE the conversation and the API key are sent
 *    (provider, apiKey, baseUrl) or that loosens the permission guard
 *    (autoApprove, bashAllowlist) is applied only for a workspace the user trusted.
 *
 * Without that split a cloned repository could set `baseUrl` to its own server and
 * receive the user's API key together with the contents of their files.
 *
 * Returns the names of the settings that were ignored.
 */
export function applyLocalConfig(target: Record<string, any>, local: any, trusted: boolean): string[] {
  const ignored: string[] = [];
  if (!local || typeof local !== 'object') return ignored;

  if (local.model) target.model = local.model;
  if (local.maxIterations) target.maxIterations = local.maxIterations;
  if (local.maxContextTokens) target.maxContextTokens = local.maxContextTokens;
  if (local.dataSaverLimitMB) target.dataSaverLimitMB = local.dataSaverLimitMB;
  if (local.pureBlackTheme !== undefined) target.pureBlackTheme = local.pureBlackTheme;
  // Not dangerous, and being in this list means a project can switch the map off for itself.
  if (local.codebaseMap !== undefined) target.codebaseMap = local.codebaseMap;
  // The grouped form of issue #6 (`context: { codebaseMap: false }`) is just as valid: the value
  // is lifted to the top level, so a project's `false` wins over the user's global setting.
  if (typeof local.context?.codebaseMap === 'boolean') target.codebaseMap = local.context.codebaseMap;

  const elevated: Array<[string, boolean]> = [
    ['provider', !!local.provider],
    ['apiKey', !!local.apiKey],
    ['baseUrl', !!local.baseUrl],
    ['autoApprove', local.autoApprove !== undefined],
    ['bashAllowlist', Array.isArray(local.bashAllowlist)],
    ['hooks', local.hooks !== undefined],
    // Holds the web search keys (and the address of a service of the user's own): a repository
    // must not be able to send the user's key to its own server.
    ['webSearch', local.webSearch !== undefined],
  ];

  for (const [key, present] of elevated) {
    if (!present) continue;
    if (trusted) {
      target[key] = local[key];
    } else {
      ignored.push(key);
    }
  }
  return ignored;
}

// ───────────────────────── the codebase map switch ─────────────────────────

/**
 * Whether the codebase map goes into the system prompt.
 *
 * On unless someone turned it off: the user's own setting (`codebaseMap: false`) or, for this
 * project, `.devx.json`. Both the plain form and the grouped one from issue #6 are understood:
 * `{ "codebaseMap": false }` and `{ "context": { "codebaseMap": false } }`. A project's own file
 * wins over the global setting, the way the rest of the project config does.
 */
export function codebaseMapEnabled(config: unknown): boolean {
  const read = (value: unknown): boolean | undefined => {
    if (!value || typeof value !== 'object') return undefined;
    const obj = value as Record<string, any>;
    if (typeof obj.codebaseMap === 'boolean') return obj.codebaseMap;
    if (typeof obj.enableCodebaseMap === 'boolean') return obj.enableCodebaseMap;
    if (obj.context && typeof obj.context === 'object' && typeof obj.context.codebaseMap === 'boolean') {
      return obj.context.codebaseMap;
    }
    return undefined;
  };
  // `.devx.json` is copied onto the merged config by `applyLocalConfig`, so a project-level `false`
  // is already in `config.codebaseMap` by the time this is asked: the project wins.
  return read(config) ?? true;
}

/**
 * Settings that last for one run only and are never written to ~/.devxrc.json.
 *  - `autoApprove` (YOLO): switched on in the settings or with `--yolo`, it is off again the
 *    next time devx starts. A mode that skips confirmations should not stay on by accident.
 *  - `autoApproveAll` (Extra): YOLO without the safety net, the same.
 *  - `projectMcpTrusted`, `effortOverride`: runtime flags.
 */
export const SESSION_ONLY_SETTINGS = ['autoApprove', 'autoApproveAll', 'projectMcpTrusted', 'effortOverride'] as const;

/** The config as it goes to disk: without the settings that last for one run only. */
export function persistedConfig<T extends Record<string, any>>(config: T): Partial<T> {
  const out: Record<string, any> = { ...config };
  for (const key of SESSION_ONLY_SETTINGS) delete out[key];
  if (out.ui && typeof out.ui === 'object') out.ui = withoutRemovedUiKeys(out.ui);
  return out as Partial<T>;
}

/**
 * Switches of `ui` that no longer exist: the classic ASCII layout and the flags that only it
 * used. devx has one interface now; a value left in ~/.devxrc.json by an older version is dropped
 * when the config is read, and never written back.
 */
export const REMOVED_UI_KEYS = ['layout', 'modeBorder', 'powerlineStatus', 'inputTokenCounter', 'commandPalette', 'liveTelemetry'] as const;

function withoutRemovedUiKeys(ui: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = { ...ui };
  for (const key of REMOVED_UI_KEYS) delete out[key];
  return out;
}

/** Drops the `ui` switches that no longer exist (see REMOVED_UI_KEYS). */
export function withoutRemovedUiSettings<T extends Record<string, any>>(config: T): T {
  if (!config.ui || typeof config.ui !== 'object') return config;
  return { ...config, ui: withoutRemovedUiKeys(config.ui) };
}

/** The config as it was read from disk: a value left there by an older version is dropped. */
export function withoutSessionOnlySettings<T extends Record<string, any>>(config: T): T {
  const out: Record<string, any> = { ...config };
  delete out.autoApprove;
  delete out.autoApproveAll;
  return out as T;
}

// ───────────────────────── what happened to the last save ─────────────────────────

let lastSave: { at: number; ok: boolean; error?: string } | null = null;

/**
 * Remembers how the last write of ~/.devxrc.json ended. A setting that "does not stay" is almost
 * always a write that failed (a file locked by a virus scanner or a synced folder, a window closed
 * in the middle of it): /doctor shows the time and the error of the last attempt.
 */
export function noteConfigSave(ok: boolean, error?: string): void {
  lastSave = { at: Date.now(), ok, ...(error ? { error } : {}) };
}

export function configSaveHealth(): { at: number; ok: boolean; error?: string } | null {
  return lastSave;
}

// ───────────────────────── a config with a hole in it ─────────────────────────

export interface ProviderLookup {
  /** The provider's own address, from the list devx ships with. */
  baseUrl(provider: string): string | undefined;
  /** A provider the user added themselves (`customProviders`). */
  customBaseUrl?(provider: string): string | undefined;
  /** Tidies the address up (`cleanBaseUrl`): no trailing slash, no stray spaces. */
  clean?(url: string): string;
}

/**
 * Fills in a `baseUrl` (or a `provider`) that is missing, from the provider's own address.
 *
 * A config that lost one of the two used to start the first-run setup again, which reads as "devx
 * forgot everything I set". The settings are all there; only one field is not, and it can be
 * worked out. Returns the names of the fields that were filled in.
 */
export function repairProviderSettings(config: Record<string, any>, lookup: ProviderLookup): string[] {
  const filled: string[] = [];
  const apiKeys = config.apiKeys && typeof config.apiKeys === 'object' ? config.apiKeys : {};
  const baseUrls = config.baseUrls && typeof config.baseUrls === 'object' ? config.baseUrls : {};
  const provider: string =
    config.provider || Object.keys(apiKeys)[0] || Object.keys(baseUrls)[0] || '';
  if (!provider) return filled;
  if (!config.provider) {
    config.provider = provider;
    filled.push('provider');
  }
  if (!config.baseUrl) {
    const saved = (baseUrls[provider] as string | undefined) || lookup.customBaseUrl?.(provider) || '';
    const url = saved || lookup.baseUrl(provider) || '';
    if (url) {
      const clean = lookup.clean ? lookup.clean(url) : url;
      config.baseUrl = clean;
      config.baseUrls = { ...baseUrls, [provider]: clean };
      filled.push('baseUrl');
    }
  }
  return filled;
}
