import { Command } from 'commander';
import pc from 'picocolors';
import os from 'os';
import path from 'path';
import fs from 'fs/promises';
import fsSync from 'fs';
import { execSync, execFileSync } from 'child_process';
import { AgentConfig, DEVX_VERSION, LLMProvider, Message } from '../core/types.js';
import { History } from '../core/history.js';
import { ActivityFeed } from '../core/btw.js';
import { Agent } from '../core/loop.js';
import { buildSystemPrompt } from '../prompts/builder.js';
import { createProvider } from '../providers/index.js';
import { getTools, getToolSource, getSubagentWorkerTools, lastPlanReady, resetPlanReady, CapabilitySession, discoverAgentSkills, formatAgentSkillsCatalog } from '../tools/index.js';
import { createCouncilTool } from '../tools/council.js';
import { isCouncilReady, normalizeCouncilConfig } from '../core/council.js';
import { PHONE_CONTACT_PROMPT, createCliPhoneTools, isCliPhoneToolsEnabled } from '../tools/phone.js';
import { SubagentManager, SUBAGENT_NOTE_MARK, resolveSubagentConfig } from '../core/orchestrator.js';
import { PlanExecuteSession, PlanExecutePhase } from '../core/plan-execute.js';
import { renderLiveSubagentsDock, runOrchestraMenu, runSubagentsPanel } from './subagents-ui.js';
import { CLIConsoleGuard, isCredentialStore, isPathOutsideCwd, isSecretFile, newPermissionMemory } from '../permissions/guard.js';
import { globalSnapshotManager } from '../core/snapshot.js';
import { MemoryManager, memoryForPrompt } from '../core/memory.js';
import { startServer, stopServer, displayServerBanner } from './server.js';
import { notifyDevice, acquireWakeLock, isTermux, notificationBody, sendDesktopNotification } from '../core/notify.js';
import { isTerminalFocused, setFocusTracking, setTerminalFocused } from '../core/attention.js';
import { copyToClipboard } from './clipboard-write.js';
import { REWIND_CURRENT, messageDraft, rewindItems, userEntries } from './rewind.js';
import { runPicker } from './picker.js';
import { runFinder, runTextInput } from './finder.js';
import { renderWelcome } from './welcome.js';
import { savePlanFile, planToMarkdown } from '../core/planfile.js';
import { BASE_TITLE, RESTORE_TERMINAL_TITLE, SAVE_TERMINAL_TITLE, cleanTitle, generateChatTitle, provisionalTitle, terminalTitleSequence } from '../core/title.js';
import { runDoctor } from './doctor.js';

import { ALL_PROVIDERS } from './providers.js';
import { addProviderFlow, manageProviderFlow } from './provider-manager.js';
import { NO_KEY, hostOfUrl, isCustomProvider, keyHint, listCustomProviders, migrateLegacyCustom, providerDisplayName } from '../core/custom-providers.js';
import { getModelContextInfo, getModelContextLimit, LimitSource } from '../core/models.js';
import {
  ExternalAgentSession,
  detectExternalAgents,
  externalAgentEffortCaps,
  getExternalAgentSpec,
  isExternalAgentProvider,
  listExternalAgentModels,
} from '../acp/index.js';
import { SessionManager } from '../core/session.js';
import { MarkdownStreamer, renderMarkdown } from './markdown.js';
import { SmoothStreamer } from './smooth.js';
import { SLASH_COMMANDS as PROMPT_COMMANDS, askPrompt } from './prompt.js';
import { loadPromptHistory, trimPromptHistoryFile } from './prompt_history.js';
import { MentionOptions, resolveAtMentions } from './files.js';
import { runManualUpdate, runStartupUpdateCheck } from './update-screen.js';
import { getTheme, setActiveTheme, getCurrentTheme, listThemes, findTheme, THEMES, ThemeDef } from './theme.js';
import { runHeadlessMode } from './headless.js';
import { CustomCommandManager } from '../core/commands.js';
import { UsageTracker } from '../core/usage.js';
import { CostLedger, CostState } from '../core/cost.js';
import { SessionExporter } from './export.js';
import { MCPManager, discoverProjectMcpServers, hashProjectMcpServers, readClaudeServers, removeUserServer, saveUserServers } from '../mcp/manager.js';
import { applyLocalConfig, codebaseMapEnabled, noteConfigSave, persistedConfig, repairProviderSettings, withoutRemovedUiSettings, withoutSessionOnlySettings } from '../core/local-config.js';
import { configureWebSearch, webSearchSettings } from '../core/web-search.js';
import { backupPathFor, writeConfigAtomic, writeConfigAtomicSync } from './config-file.js';
import { trace, traceStartup } from '../core/trace.js';
import { cloneConfig, mergeConfigChanges } from '../core/config-merge.js';
import { BackgroundNote, getBackgroundManager } from '../core/background.js';
import { backgroundSummary, noteRows, runTasksCommand } from './background-ui.js';
import { LiveTelemetryTracker } from './telemetry.js';
import { GitStatusCache } from './statusline.js';
import { drawBanner, BannerMode } from './banner.js';
import { reportRuntimeError } from './runtime_errors.js';
import {
  GutterWriter,
  HeaderInfo,
  UiSpinner,
  formatCost,
  formatTokens as formatTokensShort,
  palette,
  pickTip,
  renderHeader,
  renderNotice,
  renderResultBlock,
  renderResultLine,
  renderTaskCard,
  renderToolLine,
  renderTurnSummary,
  registerPauseHook,
  exclusiveUi,
  pauseSpinners,
  easeToward,
  renderStatusLine,
  renderUserEcho,
  resolveMode,
  summarizeToolResult,
} from './ui.js';
import { SettingsState, runSettings, webSearchCard } from './settings.js';
import { BtwView, createBtwView, runBtwPanel } from './btw.js';
import { BtwChat } from './btw-agent.js';
import { autostartOn, disableAutostart, enableAutostart } from '../remote/autostart.js';
import { runMcpPanel } from './mcp-panel.js';
import { TerminalLink } from '../remote/terminal-link.js';
import { snapshotItems } from '../remote/runtime.js';
import { probeServe, serveInfoPath } from '../serve/discovery.js';
import { renderResumedMessages } from './resume.js';
import { askConfirm, askPlanDecision, printFarewell } from './confirm.js';
import { Checkpoint, createCheckpoint, diffCheckpoint, restoreCheckpoint } from '../core/checkpoint.js';
import { log, note } from './log.js';
import { columnsOf, displayWidth, tailWidth } from './width.js';
import { COMPACT_MARK, TranscriptItem, collapsedThoughtLine, renderItem, messagesToItems, renderTranscript, toolResultRows } from './transcript.js';
import { chooseEffort, effortCommand, Say } from './effort.js';
import { effectiveReasoning, parseEffortArg, detectRoute, thinkLabel } from '../core/reasoning.js';
import { catalogInfo, installCapabilities, maybeAutoRefreshCatalog, refreshCapabilities, refreshCatalog } from '../core/capabilities.js';
import { modelAcceptsImages } from '../core/vision.js';
import { contextBreakdown } from '../core/context-stats.js';
import { runUsagePanel } from './usage-panel.js';
import { TurnComposer, splitTypedLines } from './typeahead.js';
import { KNOWN_COMMANDS, LIVE_COMMANDS, isCommandLine, pathExists } from './slash.js';
import { isEscapeChunk, extendedKeysOff, normalizeKey, splitKeys } from './keys.js';
import { LANGUAGES, getLanguage, setLanguage, t } from '../core/i18n.js';
import { anthropicOnlyModels, cleanBaseUrl, formatFromBaseUrl, refreshFormats } from '../core/formats.js';
import { providerFormat } from '../providers/index.js';

const CONFIG_PATH = () => process.env.DEVX_CONFIG_PATH || path.join(os.homedir(), '.devxrc.json');

interface ModelItem {
  id: string;
  name?: string;
  contextLength?: number;
  /** Reachable only through the Anthropic format of the same gateway. */
  viaAnthropic?: boolean;
}

interface FetchModelsResult {
  ok: boolean;
  status: number;
  models: ModelItem[];
  error?: string;
}

function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}...${key.slice(-4)}`;
}

/**
 * What this process last knew of the config file (its own settings after the start-up overrides,
 * or what it wrote last). A save writes only the difference to it, see core/config-merge.ts.
 */
let configBaseline: Record<string, any> | null = null;
let saveChain: Promise<void> = Promise.resolve();

/** Call once the start-up overrides (-m, project config) are applied: those are not saved by accident. */
function markConfigBaseline(config: any) {
  syncKeyMaps(config);
  configBaseline = cloneConfig(persistedConfig(config));
}

function syncKeyMaps(config: any) {
  config.apiKeys = config.apiKeys || {};
  config.baseUrls = config.baseUrls || {};
  if (config.provider && config.apiKey) {
    config.apiKeys[config.provider] = config.apiKey;
  }
  if (config.baseUrl) config.baseUrl = cleanBaseUrl(config.baseUrl);
  if (config.provider && config.baseUrl) {
    config.baseUrls[config.provider] = config.baseUrl;
  }
}

async function writeConfigFile(config: any) {
  syncKeyMaps(config);
  // Runtime-only flags and YOLO (one run only) must not end up in the user's config file.
  const mine = cloneConfig(persistedConfig(config)) as Record<string, any>;

  // Another devx may have saved since we looked: write only our own changes on top of the file.
  let disk: Record<string, any> | null = null;
  try {
    const parsed = JSON.parse(await fs.readFile(CONFIG_PATH(), 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) disk = withoutRemovedUiSettings(withoutSessionOnlySettings(parsed));
  } catch {}
  const merged = disk ? mergeConfigChanges(configBaseline ?? {}, mine, disk) : mine;

  // The file holds API keys: owner-only permissions (0600), written aside and renamed so a second
  // process never reads half of it, retried while a virus scanner or OneDrive holds it, and read
  // back so a write that silently did nothing is not taken for a saved setting.
  const file = CONFIG_PATH();
  const text = JSON.stringify(merged, null, 2);
  try {
    const result = await writeConfigAtomic(file, text);
    configBaseline = mine;
    noteConfigSave(true);
    trace('config-save', { file, bytes: text.length, retries: result.retries, backup: result.backup });
  } catch (err: any) {
    const message = err?.message ?? String(err);
    noteConfigSave(false, message);
    trace('config-save-failed', { file, error: message });
    throw err;
  }
}

/** The config as it goes to disk, for the last-moment write (no merge with other processes: there is no time). */
function configTextNow(config: any): string {
  syncKeyMaps(config);
  return JSON.stringify(cloneConfig(persistedConfig(config)), null, 2);
}

async function saveConfig(config: any) {
  // One save at a time inside this process; the read-merge-write of the next one sees the previous.
  const run = saveChain.then(() => writeConfigFile(config));
  saveChain = run.catch(() => undefined);
  return run;
}

// ───────────────────────── when the window closes under us ─────────────────────────

/**
 * The config and the chat as they are right now. Closing the terminal is the moment settings are
 * most often lost: the process is killed while a save is queued, or before the setting that was
 * just changed was written at all. These two are what the last-moment save writes.
 */
let liveConfigNow: (() => any) | null = null;
let liveSessionSave: (() => Promise<void>) | null = null;
/** The chat as far as the running turn got (see session-journal.ts): called between the steps. */
let captureSessionStep: (() => void) | null = null;
let exiting = false;

/** Gives the terminal back: plain keys, visible cursor, autowrap on, the title before devx. */
function restoreTerminalNow(): void {
  try {
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
  } catch {}
  try {
    if (process.stdout.isTTY) process.stdout.write(extendedKeysOff() + '\x1B[?1004l' + RESTORE_TERMINAL_TITLE + '\x1B[?25h\x1b[?7h');
  } catch {}
  try { resetTerminalTheme(); } catch {}
}

/**
 * Writes the config synchronously (no promises: the process may be gone in a moment) and starts
 * saving the session. Returns when the session has been written or given up on.
 */
function emergencySave(): Promise<void> {
  if (liveConfigNow) {
    const file = CONFIG_PATH();
    try {
      const text = configTextNow(liveConfigNow());
      writeConfigAtomicSync(file, text);
      noteConfigSave(true);
      trace('config-save', { file, bytes: text.length, final: true });
    } catch (err: any) {
      const message = err?.message ?? String(err);
      noteConfigSave(false, message);
      trace('config-save-failed', { file, error: message, final: true });
    }
  }
  // Called deferred: a closure over something that is not initialised yet must not throw here.
  return liveSessionSave ? Promise.resolve().then(() => liveSessionSave!()).catch(() => undefined) : Promise.resolve();
}

/**
 * The terminal was closed (SIGHUP on Windows, the end of stdin, a kill): save what is open and go.
 * Nothing else may keep the process alive afterwards, so an exit is forced after a short grace.
 */
function emergencyExit(reason: string): void {
  if (exiting) return;
  exiting = true;
  trace('exit', { reason });
  restoreTerminalNow();
  const done = () => {
    try { process.exit(0); } catch {}
  };
  const timer = setTimeout(done, 700);
  void emergencySave().finally(() => {
    clearTimeout(timer);
    done();
  });
}

async function fetchModels(baseUrl: string, apiKey: string): Promise<FetchModelsResult> {
  try {
    const url = baseUrl.endsWith('/') ? `${baseUrl}models` : `${baseUrl}/models`;
    const headers: any = {};
    if (formatFromBaseUrl(baseUrl) === 'anthropic') {
      // Anthropic's own API wants x-api-key and a version, not a Bearer token.
      headers['anthropic-version'] = '2023-06-01';
      if (apiKey) headers['x-api-key'] = apiKey;
    } else if (apiKey && apiKey !== 'ollama' && apiKey !== NO_KEY) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }
    const res = await fetch(url, { headers });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        return { ok: false, status: res.status, models: [], error: 'Invalid API Key / Unauthorized' };
      }
      return { ok: false, status: res.status, models: [], error: `HTTP ${res.status} ${res.statusText}` };
    }
    const data = await res.json();
    if (data && data.data && Array.isArray(data.data)) {
      const list: ModelItem[] = data.data.map((m: any) => ({
        id: m.id,
        name: m.name || m.display_name || m.id,
        contextLength: m.context_length || m.max_context_length || m.limit?.context || m.limit?.input
      }));
      return { ok: true, status: res.status, models: list };
    }
    return { ok: true, status: res.status, models: [] };
  } catch (e: any) {
    return { ok: false, status: 0, models: [], error: e.message || 'Network error' };
  }
}

/** Asks the endpoint what the model can do and which wire formats it speaks (cached for a day). */
function refreshEndpoint(config: any, options?: { force?: boolean }) {
  if (isExternalAgentProvider(config?.provider)) return Promise.resolve(null);
  return Promise.all([refreshCapabilities(config, options), refreshFormats(config, options)]).then(([record]) => record);
}

/** `"probeEndpoints": false` in the config: devx asks nothing but the plain model list. */
let probeEndpointsAllowed = true;

const POPULAR_PROVIDER_MODELS: Record<string, string[]> = {
  google: ['gemini-3.6-flash', 'gemini-3.1-pro-preview'],
  openai: ['gpt-5.5'],
  openrouter: ['google/gemini-3.6-flash', 'anthropic/claude-opus-5-5', 'anthropic/claude-sonnet-5-5', 'openai/gpt-5.5', 'deepseek/deepseek-r1'],
  anthropic: ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'mixtral-8x7b-32768'],
  mistral: ['mistral-large-latest', 'mistral-small-latest', 'codestral-latest'],
};

const formatContext = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`);

/** `step` is "3/4" during the first run, so the card says where in the setup you are. */
async function selectModel(baseUrl: string, apiKey: string, currentModel: string, providerId: string = '', _allowCancel = true, step?: string): Promise<{ model: string; contextLimit: number } | null> {
  if (isExternalAgentProvider(providerId)) {
    const s = new UiSpinner();
    s.start(t('onboard.model.fetching'));
    const extModels = await listExternalAgentModels(providerId, true).catch(() => []);
    s.stop();
    const spec = getExternalAgentSpec(providerId);
    const picked = await runFinder<string>({
      title: t('onboard.model.title'),
      subtitle: step ?? spec?.name,
      placeholder: 'Search model...',
      current: currentModel,
      items: extModels.map((m) => ({
        value: m.id,
        label: m.name || m.id,
        detail: [m.context ? formatContext(m.context) : '', m.effort.supported ? `effort: ${m.effort.levels.join('/')}` : ''].filter(Boolean).join(' · '),
        keywords: `${m.id} ${m.name}`,
      })),
    });
    if (!picked) return null;
    const found = extModels.find((m) => m.id === picked);
    return { model: picked, contextLimit: found?.context ?? getModelContextLimit(picked) };
  }
  const s = new UiSpinner();
  s.start(t('onboard.model.fetching'));
  const result = await fetchModels(baseUrl, apiKey);
  // The same gateway may list more models (Claude) in its Anthropic format, with the same key.
  if (result.ok && probeEndpointsAllowed) {
    await refreshFormats({ baseUrl, apiKey }, { force: true }).catch(() => null);
    const known = new Set(result.models.map(m => m.id.toLowerCase()));
    for (const id of anthropicOnlyModels(baseUrl)) {
      if (!known.has(id.toLowerCase())) result.models.push({ id, name: id, viaAnthropic: true, contextLength: getModelContextLimit(id) });
    }
  }
  s.stop();

  let models = result.models;
  if (models.length === 0 && providerId && POPULAR_PROVIDER_MODELS[providerId]) {
    models = POPULAR_PROVIDER_MODELS[providerId].map(id => ({
      id,
      name: id,
      contextLength: getModelContextLimit(id)
    }));
  }

  const typeName = async (note?: string) => {
    const name = await runTextInput({
      title: t('onboard.model.title'),
      subtitle: step,
      label: t('onboard.model.label'),
      initial: models.length === 0 ? currentModel : '',
      notes: note ? [note] : undefined,
    });
    return name ? { model: name, contextLimit: getModelContextLimit(name) } : null;
  };

  if (models.length === 0) return typeName(t('onboard.model.manual'));

  const CUSTOM = '__custom__';
  for (;;) {
    const choice = await runFinder<string>({
      title: t('onboard.model.title'),
      subtitle: step ?? `${models.length}`,
      placeholder: t('onboard.model.placeholder'),
      current: currentModel,
      items: [
        { value: CUSTOM, label: t('onboard.model.custom'), detail: t('onboard.model.customDetail'), pinned: true },
        ...models.map((m) => ({
          value: m.id,
          label: m.id,
          detail: [m.viaAnthropic ? t('onboard.model.anthropic') : '', m.contextLength ? t('onboard.model.context', { n: formatContext(m.contextLength) }) : ''].filter(Boolean).join(', '),
        })),
      ],
    });
    if (choice === undefined) return null;
    if (choice === CUSTOM) {
      const typed = await typeName();
      if (typed) return typed;
      continue;       // Esc in the field: back to the list
    }
    const found = models.find(m => m.id === choice);
    return { model: choice, contextLimit: (found && found.contextLength) || getModelContextLimit(choice) };
  }
}

/** The host of an address, for the detail column: `api.openai.com`. */
const hostOf = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/.*$/, '');

async function selectProvider(currentConfig: any, allowCancel = true): Promise<any | null> {
  // The maps are shared with the config, so what the provider screens change is seen by both.
  const apiKeys: Record<string, string> = (currentConfig.apiKeys = currentConfig.apiKeys || {});
  const baseUrls: Record<string, string> = (currentConfig.baseUrls = currentConfig.baseUrls || {});
  if (currentConfig.provider && currentConfig.apiKey) {
    apiKeys[currentConfig.provider] = currentConfig.apiKey;
  }
  // The single "Custom" of older versions becomes a saved provider with a name of its own.
  migrateLegacyCustom(currentConfig);
  const firstRun = !allowCancel;
  const providerFlow = {
    // The first-run setup saves everything once, at its end.
    save: firstRun ? undefined : saveConfig,
    listedIds: ALL_PROVIDERS.map((pr) => pr.value),
  };
  const ADD = '__add__';
  const stepOf = (n: number) => (firstRun ? `${n}/5` : undefined);

  let providerId = '';
  let baseUrl = '';
  let apiKey = '';
  let stage: 'provider' | 'url' | 'key' | 'model' = 'provider';
  let modelRes: { model: string; contextLimit: number } | null = null;

  while (!modelRes) {
    if (stage === 'provider') {
      const detectedSubs = detectExternalAgents(true).filter((a) => a.installed);
      const choice = await runFinder<string>({
        title: t('onboard.provider.title'),
        subtitle: stepOf(3),
        placeholder: t('onboard.provider.placeholder'),
        current: currentConfig.provider,
        notes: firstRun ? [t('onboard.provider.note')] : undefined,
        items: [
          { value: ADD, label: t('provider.add'), detail: t('provider.addDetail'), pinned: true },
          // The providers the user saved come first, then the long list of known ones.
          ...listCustomProviders(currentConfig).map((c) => ({
            value: c.id,
            label: c.name,
            detail: `${t('provider.customTag')} · ${[keyHint(c.apiKey), hostOfUrl(c.baseUrl)].filter(Boolean).join('  ')}`,
            keywords: `${c.id} ${hostOfUrl(c.baseUrl)} ${t('provider.customTag')}`,
          })),
          ...ALL_PROVIDERS.map((pr) => ({
            value: pr.value,
            label: pr.label,
            detail: `${apiKeys[pr.value] ? maskApiKey(apiKeys[pr.value]) + '  ' : ''}${hostOf(pr.baseUrl || '')}`.trim(),
            keywords: `${pr.value} ${hostOf(pr.baseUrl || '')}`,
          })),
          ...detectedSubs.map((ag) => ({
            value: ag.id,
            label: `${ag.name} (Подписка)`,
            detail: `${ag.protocol} · ${ag.command}`,
            keywords: `${ag.id} ${ag.name} ${ag.command} subscription acp`,
          })),
        ],
      });
      if (choice === undefined) return null;       // Esc on the first step leaves the whole setup

      if (isExternalAgentProvider(choice)) {
        const spec = getExternalAgentSpec(choice);
        providerId = choice;
        baseUrl = `${spec?.protocol || 'acp'}://${spec?.command || 'cli'}`;
        apiKey = '';
        stage = 'model';
        continue;
      }

      if (choice === ADD || isCustomProvider(currentConfig, choice)) {
        // A provider of the user's own: add one, or use / change / delete a saved one.
        let id: string | null = choice;
        if (choice === ADD) id = await addProviderFlow(currentConfig, providerFlow);
        else if ((await manageProviderFlow(currentConfig, choice, providerFlow)) !== 'use') id = null;
        if (!id) continue;                          // back to the list (it shows the changes)
        providerId = id;
        baseUrl = currentConfig.customProviders[id].baseUrl;
        apiKey = apiKeys[id] ?? '';
        stage = apiKey ? 'model' : 'key';
        continue;
      }

      providerId = choice;
      const known = ALL_PROVIDERS.find(pr => pr.value === providerId);
      baseUrl = cleanBaseUrl(baseUrls[providerId] || known?.baseUrl || '');
      stage = !baseUrl ? 'url' : 'key';
    } else if (stage === 'url') {
      const url = await runTextInput({
        title: t('onboard.baseUrl.title'),
        subtitle: stepOf(3),
        label: t('onboard.baseUrl.label'),
        initial: baseUrl,
        placeholder: t('onboard.baseUrl.placeholder'),
      });
      if (url === undefined) { stage = 'provider'; continue; }
      baseUrl = cleanBaseUrl(url);
      baseUrls[providerId] = baseUrl;
      stage = 'key';
    } else if (stage === 'key') {
      const label = providerDisplayName(currentConfig, providerId, ALL_PROVIDERS);
      const back = isCustomProvider(currentConfig, providerId) ? 'provider' : !(ALL_PROVIDERS.find(pr => pr.value === providerId)?.baseUrl) ? 'url' : 'provider';
      if (providerId === 'ollama') {
        apiKey = 'ollama';
        stage = 'model';
        continue;
      }
      const saved = apiKeys[providerId];
      let useSaved = false;
      if (saved) {
        const choice = await runPicker<'saved' | 'new'>({
          title: t('onboard.key.title'),
          subtitle: label,
          items: [
            { value: 'saved', label: t('onboard.key.useSaved'), detail: maskApiKey(saved) },
            { value: 'new', label: t('onboard.key.enterNew') },
          ],
          notes: [t('onboard.key.savedTitle', { provider: label })],
        });
        if (choice === undefined) { stage = back; continue; }
        useSaved = choice === 'saved';
      }
      if (useSaved) {
        apiKey = saved;
      } else {
        const key = await runTextInput({
          title: t('onboard.key.title'),
          subtitle: stepOf(4) ?? label,
          label: t('onboard.key.label', { provider: label }),
          secret: true,
          notes: [t('onboard.key.note')],
        });
        if (key === undefined) { stage = back; continue; }
        apiKey = key;
        apiKeys[providerId] = apiKey;
      }
      stage = 'model';
    } else {
      modelRes = await selectModel(baseUrl, apiKey, currentConfig.model || '', providerId, allowCancel, stepOf(5));
      if (!modelRes) stage = apiKey === 'ollama' || isCustomProvider(currentConfig, providerId) ? 'provider' : 'key';
    }
  }

  const updatedConfig = {
    ...currentConfig,
    provider: providerId,
    baseUrl,
    apiKey,
    model: modelRes.model,
    maxContextTokens: modelRes.contextLimit,
    maxIterations: currentConfig.maxIterations || 30,
    apiKeys,
    baseUrls
  };

  await saveConfig(updatedConfig);
  return updatedConfig;
}

/** The themes as a list; the interface takes the colours of the focused one at once, so you see what you pick. */
async function chooseTheme(current: string | undefined, step?: string): Promise<string | undefined> {
  const before = current ?? getCurrentTheme().id;
  const picked = await runPicker<string>({
    title: t('onboard.theme.title'),
    subtitle: step,
    items: listThemes().map((th) => ({ value: th.id, label: th.name, detail: th.desc })),
    current: before,
    labelWidth: 20,
    notes: [t('onboard.theme.note')],
    onFocus: (id) => { setActiveTheme(id); },
  });
  setActiveTheme(picked ?? before);
  return picked;
}

/** First run: the welcome card, the language, then provider, key and model, each on its own small card. */
async function runOnboarding(): Promise<any> {
  const cols = () => process.stdout.columns || 80;
  const show = (done: number) => {
    process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
    console.log();
    for (const line of renderWelcome(DEVX_VERSION, cols(), done)) console.log(line);
    console.log();
  };

  show(0);
  const language = await runPicker<string>({
    title: t('onboard.language.title'),
    subtitle: '1/5',
    items: LANGUAGES.map((l) => ({ value: l.id, label: l.name })),
    current: getLanguage(),
    notes: [t('onboard.language.note')],
    labelWidth: 14,
  });
  if (language === undefined) {
    process.exit(0);
  }
  setLanguage(language);

  show(1);
  const theme = await chooseTheme(undefined, '2/5');
  show(2);
  const res = await selectProvider({ apiKeys: {}, baseUrls: {}, language, ...(theme ? { theme } : {}), onboarded: true }, false);
  if (!res) {
    process.exit(0);
  }
  show(5);
  console.log(renderNotice('ok', t('onboard.done')));
  console.log();
  return res;
}

type ContextSource = LimitSource | 'config' | 'saved';

/**
 * The context window to use for the model of this config: a number the user wrote into
 * `contextLimits`, else the catalogue's (the maker's own number), else what was saved when the
 * model was chosen, else devx's table, rules and default.
 */
function resolveContextLimit(config: any): { limit: number; source: ContextSource } {
  const own = config.contextLimits?.[config.model];
  if (typeof own === 'number' && own >= 1024) return { limit: own, source: 'config' };
  const info = getModelContextInfo(config.model);
  if (info.source === 'catalogue') return info;
  if (typeof config.maxContextTokens === 'number' && config.maxContextTokens > 0) {
    return config.maxContextTokens === info.limit ? info : { limit: config.maxContextTokens, source: 'saved' };
  }
  return info;
}


async function loadConfig(interactive: boolean = true): Promise<any> {
  // A file that cannot be read is not a reason to ask everything again: the write before this one
  // is kept as ~/.devxrc.json.bak, and a window closed in the middle of a save left exactly that.
  const readConfig = async (file: string): Promise<any | null> => {
    try {
      const parsed = withoutRemovedUiSettings(withoutSessionOnlySettings(JSON.parse(await fs.readFile(file, 'utf8'))));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };

  let globalConfig: any = (await readConfig(CONFIG_PATH())) ?? (await readConfig(backupPathFor(CONFIG_PATH())));
  let needsOnboarding = false;

  if (globalConfig) {
    setLanguage(globalConfig.language);   // the questions below are asked in the chosen language
    globalConfig.apiKeys = globalConfig.apiKeys || {};
    globalConfig.baseUrls = globalConfig.baseUrls || {};
    globalConfig.trustedProjects = globalConfig.trustedProjects || {};
    if (globalConfig.provider && globalConfig.apiKey) {
      globalConfig.apiKeys[globalConfig.provider] = globalConfig.apiKey;
    }

    // A baseUrl that is gone is filled in from the provider instead of starting the setup again:
    // an onboarding that shows up out of nowhere reads as "devx forgot everything".
    const filled = repairProviderSettings(globalConfig, {
      baseUrl: (id) => ALL_PROVIDERS.find((pr) => pr.value === id)?.baseUrl,
      customBaseUrl: (id) => (isCustomProvider(globalConfig, id) ? globalConfig.customProviders?.[id]?.baseUrl : undefined),
      clean: cleanBaseUrl,
    });
    if (filled.length > 0) trace('config-repaired', { fields: filled, provider: globalConfig.provider });
    // Only a config that cannot say where to send a request starts the setup again.
    needsOnboarding = !globalConfig.baseUrl || !globalConfig.model;
    if (!needsOnboarding) globalConfig.maxContextTokens = resolveContextLimit(globalConfig).limit;
  } else {
    needsOnboarding = true;
  }

  if (needsOnboarding) {
    if (interactive) {
      globalConfig = await runOnboarding();
    } else {
      throw new Error('No configuration found in ~/.devxrc.json. Please run devx interactively first to set up your AI provider.');
    }
  }

  // Check for local project config (.devx.json or .devxrc.json)
  const localConfigPaths = [
    path.join(process.cwd(), '.devx.json'),
    path.join(process.cwd(), '.devxrc.json')
  ];

  let localConfig: any = null;
  for (const lp of localConfigPaths) {
    try {
      if (fsSync.existsSync(lp)) {
        const raw = await fs.readFile(lp, 'utf8');
        localConfig = JSON.parse(raw);
        break;
      }
    } catch {}
  }

  const effectiveConfig = { ...globalConfig };

  const cwd = process.cwd();
  let isTrusted = globalConfig.trustedProjects?.[cwd];

  // Workspace & Project Trust Check on first time opening this directory
  if (isTrusted === undefined) {
    if (interactive) {
      const trusted = await askConfirm({
        title: t('trust.title'),
        question: t('trust.question'),
        details: [cwd, ...(localConfig?.autoApprove === true ? [t('trust.wantsYolo')] : []), ...(localConfig?.bashAllowlist ? [t('trust.wantsAllowlist', { list: localConfig.bashAllowlist.join(', ') })] : [])],
        yes: t('trust.yes'),
        no: t('trust.no'),
      });

      if (!trusted) {
        resetTerminalTheme();
        printFarewell(t('trust.exiting'), 'warn');
        process.exit(0);
      }

      globalConfig.trustedProjects = globalConfig.trustedProjects || {};
      globalConfig.trustedProjects[cwd] = true;
      await saveConfig(globalConfig);
      isTrusted = true;
      log.success(pc.green('Workspace marked as trusted. Full capabilities enabled.'));
    } else {
      isTrusted = false; // Never auto-trust in non-interactive headless mode
    }
  }

  // Provider / API key / permission settings from the repository only count in a trusted workspace.
  const ignoredLocalSettings = applyLocalConfig(effectiveConfig, localConfig, isTrusted === true);
  if (ignoredLocalSettings.length > 0) {
    console.error(pc.yellow(`Ignored ${ignoredLocalSettings.join(', ')} from the local project config: this workspace is not trusted.`));
  }

  // MCP servers declared by the project are arbitrary commands. They run only if the
  // user approved exactly this set of commands (re-asked whenever the files change).
  effectiveConfig.projectMcpTrusted = false;
  const projectMcpServers = discoverProjectMcpServers(cwd);
  if (projectMcpServers.length > 0) {
    const fingerprint = hashProjectMcpServers(projectMcpServers);
    globalConfig.trustedMcp = globalConfig.trustedMcp || {};
    if (globalConfig.trustedMcp[cwd] === fingerprint) {
      effectiveConfig.projectMcpTrusted = true;
    } else if (interactive) {
      const listing = projectMcpServers.map((srv) => `${srv.name}  (${srv.file})  ${`${srv.config.command} ${(srv.config.args || []).join(' ')}`.trim()}`);
      const allow = await askConfirm({ title: 'mcp', question: t('trust.mcpQuestion'), details: listing });
      if (allow) {
        globalConfig.trustedMcp[cwd] = fingerprint;
        await saveConfig(globalConfig);
        effectiveConfig.projectMcpTrusted = true;
      } else {
        console.log(renderNotice('info', 'Project MCP servers skipped. Your own servers still start.'));
      }
    } else {
      console.error(pc.yellow(`Skipped ${projectMcpServers.length} project MCP server(s): not approved yet. Run devx interactively in this folder once to review and approve them.`));
    }
  }

  // Configure Data Saver threshold
  if (effectiveConfig.dataSaverLimitMB) {
    UsageTracker.getInstance().setLimit(effectiveConfig.dataSaverLimitMB);
  }

  return effectiveConfig;
}

let isDarkThemeApplied = false;

function enableDarkTheme(enabled = true) {
  if (!enabled) return;
  if (process.stdout.isTTY) {
    isDarkThemeApplied = true;
    // Deep OLED / Obsidian Black background (#0a0a0c) and bright crisp foreground (#f0f6fc)
    process.stdout.write('\x1b]11;#0a0a0c\x07');
    process.stdout.write('\x1b]10;#f0f6fc\x07');
  }
}

function resetTerminalTheme() {
  if (process.stdout.isTTY) {
    process.stdout.write('\x1b]111\x07');
    process.stdout.write('\x1b]110\x07');
  }
}

let activeAbortHandler: (() => void) | null = null;
let didSaveTerminalTitle = false;

process.on('exit', () => {
  if (process.stdin.isTTY) {
    try { process.stdin.setRawMode(false); } catch {}
  }
  if (process.stdout.isTTY && (didSaveTerminalTitle || isDarkThemeApplied)) {
    process.stdout.write(extendedKeysOff() + '\x1B[?1004l' + (didSaveTerminalTitle ? RESTORE_TERMINAL_TITLE : '') + '\x1B[?25h');
  }
  if (isDarkThemeApplied) resetTerminalTheme();
});

process.on('SIGINT', () => {
  if (activeAbortHandler) {
    activeAbortHandler();
  } else {
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(false); } catch {}
      process.stdin.pause();
    }
    if (process.stdout.isTTY) {
      process.stdout.write(extendedKeysOff() + '\x1B[?1004l' + (didSaveTerminalTitle ? RESTORE_TERMINAL_TITLE : '') + '\x1B[?25h'); // restore cursor
    }
    if (isDarkThemeApplied) resetTerminalTheme();
    process.exit(0);
  }
});

/**
 * The new version has been started (it owns the terminal now) and this process ends when it ends.
 * Nothing else may run here: a second prompt on the same terminal takes keys from the first.
 */
function waitForRestartedDevx(): Promise<never> {
  return new Promise<never>(() => {});
}

function clearTerminalScreen() {
  if (process.stdout.isTTY) {
    // \x1b[2J: clear screen, \x1b[3J: clear scrollback buffer (crucial for Termux/xterm), \x1b[H: cursor to home
    process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
  } else {
    console.clear();
  }
}

/** The model name and its reasoning setting: "o3 · think high", "mimo-v2.6-flash · think auto". */
function modelLabel(config: any): string {
  const think = thinkLabel(config);
  return think ? `${config.model} · ${think}` : config.model;
}

// Registered by main() once the config exists; lets every screen redraw show the live
// model / mode / folder in the header card.
let headerProvider: (() => HeaderInfo) | null = null;

function drawLogo(bannerMode: BannerMode = 'clean') {
  const cols = process.stdout.columns || 80;
  clearTerminalScreen();
  if (bannerMode === 'clean' && headerProvider) {
    console.log();
    for (const line of renderHeader(headerProvider(), cols)) console.log(line);
    console.log();
    return;
  }
  drawBanner(bannerMode, DEVX_VERSION, cols);
}

function formatSessionTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatToolGeneratingLabel(name: string, targetHint?: string): string {
  const t = name.toLowerCase();
  const target = targetHint ? ` ${targetHint}` : '';
  if (t === 'read_file' || t === 'read') return `→ Read${target || '...'}`;
  if (t === 'write_file' || t === 'write') return `→ Write${target || '...'}`;
  if (t === 'edit_file' || t === 'patch') return `→ Edit${target || '...'}`;
  if (t === 'delete_file' || t === 'remove_file' || t === 'rm') return `→ Delete${target || '...'}`;
  if (t === 'bash' || t === 'run_command' || t === 'exec') return `→ Run:${target || '...'}`;
  if (t === 'search' || t === 'grep_search') return `→ Search${target || '...'}`;
  if (t === 'list_dir' || t === 'ls') return `→ List${target || '...'}`;
  if (t === 'todo_list' || t === 'update_todos') return `→ Update Plan & Tasks...`;
  if (t === 'plan_ready') return `→ Finalize Plan...`;
  if (t === 'diagnose_code') return `→ Diagnosing code...`;
  if (t === 'ask_questions') return `→ Clarifying questions...`;
  return `→ ${name}${target}...`;
}

/** `#ab526 · 2h ago · 12 msgs`: what tells two sessions with the same title apart. */
function sessionDetail(s: { id: string; updatedAt: number; messages: Array<{ role: string }> }): string {
  const count = s.messages.filter((m) => m.role !== 'system').length;
  return `#${s.id.split('_').pop()} · ${formatSessionTime(s.updatedAt)} · ${t('resume.msgs', { n: count })}`;
}

async function handleSessionDelete(bannerMode: BannerMode) {
  while (true) {
    const sessions = await SessionManager.listSessions();
    if (sessions.length === 0) {
      drawLogo(bannerMode);
      log.warn('No saved sessions found.');
      break;
    }

    const DELETE_ALL = '__all__';
    const chosen = await runFinder<string>({
      title: t('sessions.deleteTitle'),
      subtitle: `${sessions.length}`,
      placeholder: t('resume.placeholder'),
      labelWidth: 36,
      items: [
        { value: DELETE_ALL, label: t('sessions.deleteAll', { n: sessions.length }), pinned: true },
        ...sessions.map((s) => ({ value: s.id, label: s.title, detail: sessionDetail(s), keywords: `${s.id} ${s.model || ''}` })),
      ],
    });
    const chosenSessionId = chosen ?? '__cancel__';

    if (!chosenSessionId || chosenSessionId === '__cancel__') {
      drawLogo(bannerMode);
      log.info('Session deletion finished.');
      break;
    }

    if (chosenSessionId === '__all__') {
      const confirmAll = await askConfirm({ title: 'sessions', question: t('confirm.deleteAll', { n: sessions.length }) });
      if (confirmAll) {
        const count = await SessionManager.deleteAllSessions();
        drawLogo(bannerMode);
        log.success(`Deleted all ${count} sessions.`);
        break;
      }
      continue;
    }

    const target = sessions.find(s => s.id === chosenSessionId);
    const title = target ? target.title : chosenSessionId;
    const ok = await SessionManager.deleteSession(chosenSessionId);
    drawLogo(bannerMode);
    if (ok) {
      log.success(`Deleted session: "${title}"`);
    } else {
      log.error(`Failed to delete session: "${title}"`);
    }
  }
}

async function handleThemeSelect(config: any): Promise<void> {
  const selected = await chooseTheme(config.theme);
  if (selected) {
    config.theme = selected;
    await saveConfig(config);
    const th = setActiveTheme(selected);
    // No redraw of the screen: that would wipe the conversation. New output uses the new colours.
    console.log(renderNotice('ok', `theme ${th.name}`));
  }
}

async function handleSettings(config: any): Promise<any> {
  const initial: SettingsState = {
    themeId: getCurrentTheme().id,
    pureBlack: config.pureBlackTheme !== false,
    autoApprove: !!config.autoApprove,
    extra: !!config.autoApprove && !!config.autoApproveAll,
    maxIterations: config.maxIterations || 100,
    memory: config.enableMemory !== false,
    updates: config.checkUpdates !== false,
    codebaseMap: codebaseMapEnabled(config),
    webSearch: webSearchSettings(config),
    costLimit: Number(config.maxCostPerSession) || 0,
    language: getLanguage(),
    remoteAutostart: autostartOn(),
  };

  // One panel, redrawn in place; every change is visible at once and saved when it closes.
  const final = await runSettings(initial, {
    version: DEVX_VERSION,
    // Enter on the web search row asks for the key (or the address of the user's own service).
    ask: (provider, settings) => webSearchCard(provider, settings),
    onChange: (key, state) => {
      if (key === 'theme') setActiveTheme(state.themeId);
      if (key === 'language') setLanguage(state.language);
      if (key === 'memory') MemoryManager.enabled = state.memory;
      if (key === 'webSearch' && state.webSearch) configureWebSearch({ webSearch: state.webSearch });
      if (key === 'pureBlack') {
        if (state.pureBlack) enableDarkTheme(true);
        else resetTerminalTheme();
      }
    },
  });

  config.theme = final.themeId;
  config.banner = config.banner === 'off' ? 'off' : 'clean';
  config.pureBlackTheme = final.pureBlack;
  config.autoApprove = final.autoApprove;
  // Extra goes with YOLO and, like YOLO, is never saved: it is off again at the next start.
  const extraWasOn = !!initial.extra;
  config.autoApproveAll = final.autoApprove && !!final.extra;
  config.maxIterations = final.maxIterations;
  config.enableMemory = final.memory;
  config.checkUpdates = final.updates;
  config.codebaseMap = final.codebaseMap;
  if (final.webSearch) {
    config.webSearch = final.webSearch;
    configureWebSearch(config);
  }
  config.language = final.language;
  config.maxCostPerSession = final.costLimit;
  await saveConfig(config);
  // The computer starts devx Remote at login (or no longer does): done when the panel is closed.
  if (final.remoteAutostart !== initial.remoteAutostart) {
    try {
      if (final.remoteAutostart) enableAutostart(); else disableAutostart();
      console.log(renderNotice('ok', t(final.remoteAutostart ? 'settings.remoteOn' : 'settings.remoteOff')));
    } catch (err: any) {
      console.log(renderNotice('warn', t('settings.remoteFailed', { error: String(err?.message || err).split('\n')[0] })));
    }
  }
  // Said once more where it cannot be missed, when the panel is closed with Extra newly switched on.
  if (config.autoApproveAll && !extraWasOn) {
    console.log(renderNotice('warn', t('settings.extraEnabled')));
    console.log();
  }

  process.stdin.resume();
  return config;
}

/**
 * Which files a mention may reach. A line typed at this computer may name any file its author can read; a line that came from
 * a phone only what this chat works on: its folder, and nothing secret (a key in ~/.ssh, a .env, ~/.devxrc.json). The same rule
 * as `media.resolve` on the host (see remote/runtime.ts): a name alone never hands over a key.
 */
function mentionOptions(fromPhone: boolean): MentionOptions | undefined {
  if (!fromPhone) return undefined;
  // The files a phone sent wait in <cwd>/.devx/uploads (see remote/host.ts): they are its own, and a chat that works in the home
  // folder itself would otherwise count that folder as the settings folder of devx. A link out of it is out (realpath).
  const real = (p: string) => { try { return fsSync.realpathSync(p); } catch { return p; } };
  const uploads = real(path.join(process.cwd(), '.devx', 'uploads'));
  return {
    allow: (p) => {
      const r = real(p);
      const isInsideUploads = process.platform === 'win32'
        ? r.toLowerCase() === uploads.toLowerCase() || r.toLowerCase().startsWith(uploads.toLowerCase() + path.sep)
        : r === uploads || r.startsWith(uploads + path.sep);
      if (isInsideUploads) return true;
      // The checks are about the file the name leads to, not the name: `notes.txt` may be a link to a .env.
      return !isPathOutsideCwd(r) && !isCredentialStore(r) && !isSecretFile(r);
    },
  };
}

export async function main() {
  // `devx remote ...`: the host that lets the phone app control devx on this computer (see remote/).
  if (process.argv[2] === 'remote') {
    if (process.argv[3] === 'daemon') acquireWakeLock();
    const { runRemoteCli } = await import('../remote/cli.js');
    const code = await runRemoteCli(process.argv.slice(3));
    process.exit(code);
  }
  // `devx serve ...`: local core server shared by CLI, DevX Desktop and Devx Remote (see serve/).
  if (process.argv[2] === 'serve') {
    if (process.argv[3] === undefined || process.argv[3].startsWith('--')) acquireWakeLock();
    const { runServeCli } = await import('../serve/cli.js');
    const code = await runServeCli(process.argv.slice(3));
    process.exit(code);
  }
  // `devx app ...`: install, open, update or uninstall DevX Desktop.
  if (process.argv[2] === 'app') {
    const { runAppCli } = await import('./app.js');
    const code = await runAppCli(process.argv.slice(3));
    process.exit(code);
  }

  // DEVX_TRACE=1: the platform, the terminal and every frame land in ~/.devx/logs/trace.log.
  traceStartup({ argv: process.argv.slice(2, 4) });

  // === Termux / Android Stability: Global Signal Handlers ===
  // On Android/Termux SIGHUP means "the app was minimized": the process stays alive. On desktop Linux/macOS/Windows
  // it is what a closed terminal window sends, and then the settings and the chat have to be written first.
  process.on('SIGHUP', () => {
    if (process.env.TERMUX_VERSION || process.platform === 'android') return;
    emergencyExit('sighup');
  });

  // A closed console may end stdin before any signal arrives (Windows Terminal with a Store build).
  // Attach only for interactive TTY sessions so headless `devx -p` / piped stdin never exits prematurely.
  if (process.platform === 'win32' && process.stdin.isTTY) {
    process.stdin.on('end', () => emergencyExit('stdin-end'));
    process.stdin.on('close', () => emergencyExit('stdin-close'));
  }

  // Graceful shutdown on SIGTERM (closing Termux tab / kill command)
  process.on('SIGTERM', () => {
    try {
      MCPManager.getInstance().stopAll();
    } catch {}
    emergencyExit('sigterm');
  });

  // Protect against crash on background I/O errors (EIO/EPIPE/ERR_STREAM_DESTROYED)
  process.on('uncaughtException', (err: any) => {
    const isIgnorableIo = err.code === 'EIO' || err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED';
    if (isIgnorableIo) return;
    reportRuntimeError(err, activeAbortHandler);
  });

  process.on('unhandledRejection', (reason: any) => {
    reportRuntimeError(reason, activeAbortHandler);
  });

  acquireWakeLock();

  const program = new Command();
  program
    .name('devx')
    .description('Terminal-native AI coding assistant and vibe-coding agent')
    .version(DEVX_VERSION)
    .option('-p, --prompt <task>', 'Run one-shot task non-interactively (headless mode)')
    .option('-y, --yolo', 'Automatically approve all tool executions without confirmation')
    .option('--extra', 'Like --yolo, but nothing is asked at all: dangerous commands and credential files too (use only where you can afford to lose everything)')
    .option('-m, --model <model>', 'Specify AI model to use for this execution')
    .option('-q, --quiet', 'Quiet output in headless mode (suppress banners and tool logs)')
    .option('--json', 'Output structured JSON in headless mode')
    .option('--plan', 'Start in plan mode (architect & planner)')
    .option('--standalone', 'Run standalone without attaching to a running devx serve instance')
    .option('-e, --effort <level>', 'Reasoning effort for this run: off, low, normal, high, xhigh, max, or auto')
    .parse(process.argv);

  const options = program.opts();
  const planModeInitial = !!options.plan;
  const isHeadless = !!options.prompt;

  let config = await loadConfig(!isHeadless);
  // The last-moment save (a closed window) writes exactly what is in use.
  liveConfigNow = () => config;
  setLanguage(config.language);
  // web_search asks the service chosen in /settings (the free pages when there is none).
  configureWebSearch(config);
  // What each model offers for reasoning: the stored answers of the endpoint and the catalogue.
  installCapabilities();
  void maybeAutoRefreshCatalog().catch(() => {});
  probeEndpointsAllowed = config.probeEndpoints !== false;
  config.banner = config.banner === 'off' ? 'off' : 'clean';

  if (options.model) {
    config.model = options.model;
    config.maxContextTokens = resolveContextLimit({ ...config, maxContextTokens: 0 }).limit;
  }
  // -m and the project config are for this run: only what changes from here on is saved.
  markConfigBaseline(config);
  if (options.yolo || options.extra) {
    config.autoApprove = true;
  }
  if (options.extra) {
    config.autoApproveAll = true;
  }
  if (options.effort !== undefined) {
    // One run only (never saved). Anything the model does not offer is ignored with a warning.
    // A custom endpoint is asked about the model first (cached, a few seconds at most).
    await refreshEndpoint(config).catch(() => null);
    const parsed = parseEffortArg(String(options.effort));
    const { caps } = effectiveReasoning({ ...config, effortOverride: undefined });
    if (parsed.kind === 'invalid') {
      console.error(pc.yellow(`--effort: unknown level "${parsed.text}". Use off, low, normal, high, xhigh, max or auto.`));
    } else if (parsed.kind === 'auto') {
      config.effortOverride = '';
    } else if (!caps.supported) {
      console.error(pc.yellow(`--effort ignored: ${config.model} has no reasoning setting.`));
    } else if (!caps.levels.includes(parsed.level)) {
      console.error(pc.yellow(`--effort ignored: ${config.model} does not offer "${parsed.level}" (it offers ${caps.levels.join(', ')}).`));
    } else {
      config.effortOverride = parsed.level;
    }
  }

  // If -p / --prompt is provided, execute one-shot headless mode and exit!
  if (isHeadless) {
    const abortController = new AbortController();
    activeAbortHandler = () => abortController.abort();
    const exitCode = await runHeadlessMode(options.prompt, config, {
      planMode: planModeInitial,
      yolo: !!options.yolo,
      extra: !!options.extra,
      quiet: !!options.quiet,
      json: !!options.json,
      signal: abortController.signal
    });
    activeAbortHandler = null;
    process.exit(exitCode);
  }

  let planMode = planModeInitial;
  // Said once, not on every turn: the small window stays small.
  let smallWindowWarned = false;
  headerProvider = () => {
    const git = GitStatusCache.getStatus(true);
    return {
      version: DEVX_VERSION,
      model: modelLabel(config),
      provider: providerDisplayName(config, config.provider, ALL_PROVIDERS),
      cwd: process.cwd(),
      branch: git?.branch,
      dirty: git?.isDirty,
      yolo: !!config.autoApprove,
      extra: !!config.autoApprove && !!config.autoApproveAll,
      tip: pickTip(),
    };
  };

  if (!config.onboarded) {
    // A config from before the first-run setup had a theme step: ask it once.
    clearTerminalScreen();
    const selected = await chooseTheme(config.theme);
    if (selected) config.theme = selected;
    config.onboarded = true;
    await saveConfig(config);
  }

  if (config.theme) {
    setActiveTheme(config.theme);
  }
  enableDarkTheme(config.pureBlackTheme !== false);

  let history = new History();
  
  MemoryManager.enabled = config.enableMemory !== false;
  const sessionManager = new SessionManager(config.model, planMode);
  // A closed window keeps the chat: this is what the last-moment save runs.
  liveSessionSave = () =>
    sessionManager
      .save(history.getMessages(), sessionCost.total, config.model, planMode, sessionCost.estimated)
      .then(() => sessionManager.flush())
      .catch(() => undefined);
  // While the agent works: what happened so far goes to the journal of the chat, one message at
  // a time, so a power cut costs the step that was running and not the whole turn.
  captureSessionStep = () =>
    void sessionManager
      .capture(history.getMessages(), sessionCost.total, config.model, planMode, sessionCost.estimated)
      .catch(() => undefined);
  // What was typed in earlier chats comes back with the up arrow: read it before the first prompt.
  void trimPromptHistoryFile();
  await loadPromptHistory().catch(() => null);

  drawLogo(config.banner || 'clean');
  if ((await runStartupUpdateCheck(config, { save: saveConfig })) === 'updated') await waitForRestartedDevx();
  const capabilitySession = new CapabilitySession();
  let cachedRepoMap: string | null = null;
  let cachedSkillsCatalog: string | null = null;
  const getStableSkillsCatalog = (): string => {
    if (cachedSkillsCatalog !== null) return cachedSkillsCatalog;
    try {
      cachedSkillsCatalog = formatAgentSkillsCatalog(discoverAgentSkills(process.cwd()));
    } catch {
      cachedSkillsCatalog = '';
    }
    return cachedSkillsCatalog;
  };
  const getStableRepoMap = async (): Promise<string> => {
    if (!codebaseMapEnabled(config)) return '';
    if (cachedRepoMap !== null) return cachedRepoMap;
    try {
      const { RepoMapGenerator } = await import('../core/repomap.js');
      cachedRepoMap = await RepoMapGenerator.generate(process.cwd());
    } catch {
      cachedRepoMap = '';
    }
    return cachedRepoMap;
  };
  history.addMessage({
    role: 'system',
    content:
      (await buildSystemPrompt(
        planMode,
        config,
        'main',
        {
          enabled: !!config.orchestra?.enabled,
          workerModel: config.orchestra?.workerModel,
          maxConcurrent: config.orchestra?.maxConcurrent,
          isolation: config.orchestra?.isolation,
        },
        { lazyCapabilities: true, capabilitySession, repoMapOverride: await getStableRepoMap(), skillsCatalogOverride: getStableSkillsCatalog() },
      )) + (isCliPhoneToolsEnabled() ? PHONE_CONTACT_PROMPT : ''),
  });
  // The servers start while the prompt is already there (starting them takes seconds: `npx` and the
  // network). What needs them waits for `mcpReady`: the first request, and /mcp. When they are up the
  // prompt is written again, so that it says how the agent reaches the tools that wait to be loaded.
  const mcpReady = MCPManager.getInstance()
    .init(undefined, config.projectMcpTrusted === true)
    .then(async () => {
      history.updateSystemPrompt(
        (await buildSystemPrompt(
          planMode,
          config,
          'main',
          {
            enabled: !!config.orchestra?.enabled,
            workerModel: config.orchestra?.workerModel,
            maxConcurrent: config.orchestra?.maxConcurrent,
            isolation: config.orchestra?.isolation,
          },
          { lazyCapabilities: true, capabilitySession, repoMapOverride: await getStableRepoMap(), skillsCatalogOverride: getStableSkillsCatalog() },
        )) + (isCliPhoneToolsEnabled() ? PHONE_CONTACT_PROMPT : ''),
      );
    })
    .catch(() => undefined);
  // Ask a custom endpoint what the current model can do (cached for a day; never blocks the prompt).
  void refreshEndpoint(config).catch(() => null);

  const sessionCost = new CostLedger();
  // /btw: the side question. The feed records what the main agent does; the side chat forks the
  // conversation at its first question and never writes back into it.
  const btwFeed = new ActivityFeed();
  let btwChat: BtwChat | null = null;
  let btwView: BtwView | null = null;
  let btwText = '';
  // A panel holds the main turn: its tool calls have no result yet, and the answer is half-written.
  let btwInTurn = false;
  const flushBtwText = () => {
    const text = btwText.trim();
    btwText = '';
    if (text) btwFeed.record('text', text);
  };
  const resetBtw = () => {
    btwFeed.clear();
    btwChat = null;
    btwView = null;
    btwText = '';
    btwInTurn = false;
  };
  // For the small side jobs (chat title, commit message, summary): the lightest reasoning the model
  // offers, and what they cost goes into the session total like everything else.
  const sideProvider = (): LLMProvider => {
    const inner = createProvider(config, { light: true });
    return {
      id: inner.id,
      chat: async (request) => {
        try {
          const res = await inner.chat(request);
          if (res.usage) sessionCost.add(res.usage);
          return res;
        } catch (err: any) {
          // Timed out or cut off after the request went out: still billed, so it counts as an estimate.
          if (err?.status === undefined || err.status === 504 || err.status === 524) {
            const lost = inner.lostRequestUsage?.(new History().estimateTokens(request.messages), 0);
            if (lost) sessionCost.add(lost);
          }
          throw err;
        }
      },
    };
  };
  const currentContext = () =>
    contextBreakdown(
      history.getMessages(),
      getTools(planMode, { lazyCapabilities: true, capabilitySession }).map(t => t.definition),
      config.maxContextTokens || getModelContextLimit(config.model),
    );
  let currentDraft = '';
  let autoTriggerPrompt = '';
  // The chat is shared with phones: while `devx remote start` runs, a phone that opens this chat sees it live and can write in it.
  const link = new TerminalLink({
    items: () => snapshotItems(history.getMessages()),
    state: () => {
      const sess = sessionManager.getSession();
      const ctx = currentContext();
      // What the model offers for reasoning, as the /effort menu shows it: the phone draws the same levels.
      const { caps, level } = effectiveReasoning({ ...config, effortOverride: undefined });
      return {
        id: sess.id, title: sess.title, cwd: process.cwd(), model: config.model, provider: config.provider || '',
        plan: planMode, yolo: !!config.autoApprove, extra: !!config.autoApprove && !!config.autoApproveAll,
        effort: { supported: caps.supported, levels: caps.levels, level: level ?? null, alwaysOn: !!caps.alwaysOn },
        cost: sessionCost.total, costEstimated: !!sessionCost.estimated, ctxUsed: ctx.inUse, ctxLimit: config.maxContextTokens || getModelContextLimit(config.model),
      };
    },
  });
  if (process.stdin.isTTY && process.stdout.isTTY && !options.standalone) {
    link.start();
    if (fsSync.existsSync(serveInfoPath())) {
      void probeServe().then((info) => { if (info) link.reconnectNow(); }).catch(() => {});
    }
  }
  // Commands typed while the agent worked that change the conversation (/compact, /new ...): they run after the turn.
  const pendingCommands: string[] = [];
  // ctrl+p and ctrl+o while the agent works: reasoning and tool output, collapsed unless switched on.
  let thinkingExpanded = false;
  let outputExpanded = false;
  // Everything said on screen so far, kept as items: ctrl+p and ctrl+o draw it again, folded or unfolded.
  const transcript: TranscriptItem[] = [];
  // Snapshots of the working folder before each turn of the agent (git): /undo puts back what changed, also by shell commands.
  const checkpoints: Checkpoint[] = [];
  // What the user allowed on the approval card for this session ("Session"); "Always" goes to the config.
  const permissionMemory = newPermissionMemory();
  // Commands the agent keeps running in the background (servers, watchers): shown in the prompt frame, listed by /tasks.
  const bg = getBackgroundManager();
  const bgSummary = () => backgroundSummary(bg);
  let activeTurnGuard: CLIConsoleGuard | null = null;
  const subagents = new SubagentManager({
    sessionId: sessionManager.getSession().id,
    getCwd: () => process.cwd(),
    getConfig: () => config,
    getGuard: () => activeTurnGuard ?? new CLIConsoleGuard(config.autoApprove, [...(config.bashAllowlist || [])], {
      extra: !!config.autoApproveAll,
      memory: permissionMemory,
    }),
    getWorkerTools: getSubagentWorkerTools,
    onUsage: (u) => sessionCost.add(u),
  });
  const buildMainPrompt = async (planFlag = planMode, phase?: PlanExecutePhase) => {
    const base = await buildSystemPrompt(
      planFlag,
      config,
      'main',
      {
        enabled: !!config.orchestra?.enabled,
        isSwarmTurn: subagents.isSwarmTurn(),
        workerModel: config.orchestra?.workerModel,
        maxConcurrent: config.orchestra?.maxConcurrent,
        isolation: config.orchestra?.isolation,
        phase,
      },
      {
        lazyCapabilities: true,
        capabilitySession,
        repoMapOverride: await getStableRepoMap(),
        skillsCatalogOverride: getStableSkillsCatalog(),
      },
    );
    return isCliPhoneToolsEnabled() ? base + PHONE_CONTACT_PROMPT : base;
  };
  const cliPhoneTools = createCliPhoneTools(() => sessionManager.getSession().id);
  // The most a session may cost (USD, 0 = no limit); "continue" at the limit raises it for this session only.
  let costLimitRaised: number | null = null;
  let costWarned = false;
  const costLimit = () => costLimitRaised ?? (Number(config.maxCostPerSession) || 0);
  for (const name of (config.allowedTools || [])) permissionMemory.tools.add(name);
  // The name of the chat: in the title of the terminal window (`◈ Short title`) and in the list of sessions.
  let windowTitle = '';
  let titleAttempts = 0;
  const setWindowTitle = (title: string) => {
    windowTitle = title;
    if (process.stdout.isTTY) process.stdout.write(terminalTitleSequence(title));
  };
  if (process.stdout.isTTY) {
    didSaveTerminalTitle = true;
    process.stdout.write(SAVE_TERMINAL_TITLE);
  }
  /** Clears the screen and draws the whole conversation again, folded or unfolded as the switches say. */
  const redrawChat = () => {
    drawLogo(config.banner || 'clean');
    const rows = renderTranscript(transcript, { cols: process.stdout.columns || 80, thinkingExpanded, outputExpanded, diffColors: !!config.ui?.diffColors });
    if (rows.length > 0) console.log(rows.join('\n'));
  };

  // /clear and /new: leave the current conversation (it stays saved and can be resumed)
  // and start from a clean slate: history, cost, usage counters, undo stack, screen.
  const startFreshSession = async () => {
    // What the turn has written so far is on the disk before the chat is left.
    await sessionManager.flush().catch(() => undefined);
    sessionManager.startNewSession(config.model, planMode);
    // The tasks belonged to the conversation that is being left.
    closeExternalSession();
    await bg.stopAll().catch(() => 0);
    bg.clearFinished();
    bg.takeNotes();
    await subagents.clear().catch(() => undefined);
    transcript.length = 0;
    checkpoints.length = 0;
    windowTitle = '';
    titleAttempts = 0;
    if (process.stdout.isTTY) process.stdout.write(RESTORE_TERMINAL_TITLE + SAVE_TERMINAL_TITLE);
    history = new History();
    cachedRepoMap = null;
    cachedSkillsCatalog = null;
    capabilitySession.reset();
    MCPManager.getInstance().resetLoaded();
    history.addMessage({ role: 'system', content: await buildMainPrompt(planMode) });
    // The aside was forked from the conversation that is being left.
    resetBtw();
    sessionCost.reset();
    costLimitRaised = null;
    costWarned = false;
    currentDraft = '';
    UsageTracker.getInstance().reset();
    globalSnapshotManager.reset();
    GitStatusCache.invalidate();
    drawLogo(config.banner || 'clean');
  };
  const announce = (message: string) => {
    console.log(renderNotice('ok', message));
  };

  /**
   * Shortens the conversation: the model writes a summary of it, and the summary replaces the messages. [keep] is text that must
   * stay whole next to the summary (the approved plan). Returns false when nothing was compacted (too short, or it failed).
   */
  const compactContext = async (keep?: string): Promise<boolean> => {
    const msgs = history.getMessages();
    if (msgs.length <= 2) {
      log.info('Conversation is already short, no compaction needed.');
      return false;
    }

    const startedAt = Date.now();
    const archivedMsgs = msgs.filter((m) => m.role !== 'system');
    const count = archivedMsgs.length;
    const before = currentContext().inUse;

    const s = new UiSpinner();
    s.start('Compacting conversation context with AI...');
    try {
      await refreshFormats(config).catch(() => null);
      const provider = sideProvider();
      // The request itself must fit the window: shorten a copy of the history first.
      const forSummary = new History();
      for (const m of msgs) forSummary.addMessage({ ...m, images: undefined });
      forSummary.pruneToLimit(Math.floor((config.maxContextTokens || 100000) * 0.7));
      const compactPrompt = {
        messages: [
          ...forSummary.getMessages(),
          {
            role: 'user' as const,
            content: 'Write a short, structured summary of our conversation so far: what the user wants, decisions made, files created or changed, and what is left to do. Plain text, no filler.'
          }
        ]
      };
      const res = await provider.chat(compactPrompt);
      s.stop();
      if (!res.content || !res.content.trim()) throw new Error('the model returned an empty summary');

      const summaryText = res.content.trim();
      closeExternalSession();
      const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      cachedRepoMap = null;
      cachedSkillsCatalog = null;
      const sysPrompt = await buildMainPrompt(planMode);
      history.clear();
      history.addMessage({ role: 'system', content: sysPrompt });
      // A user message, not an assistant one: the Anthropic format cannot start with the assistant.
      history.addMessage({
        role: 'user',
        content:
          `${COMPACT_MARK} Summary of our conversation so far:\n${summaryText}\n\n[Earlier messages from this chat are archived and searchable with search_session_history (including user messages, your replies, and tool actions across all compactions).]` +
          (keep ? `\n\n${keep}` : '')
      });
      const after = currentContext().inUse;
      sessionManager.appendCompactedSegment({
        at: Date.now(),
        summary: summaryText,
        before,
        after,
        count,
        seconds,
        messages: archivedMsgs,
      });
      const item: TranscriptItem = { kind: 'compact', summary: summaryText };
      transcript.push(item);
      // Saved at once: leaving devx (or resuming the chat) right after must not bring the long conversation back.
      await sessionManager.save(history.getMessages(), sessionCost.total, config.model, planMode, sessionCost.estimated).catch(() => undefined);
      console.log();
      console.log(renderItem(item, { cols: process.stdout.columns || 80, thinkingExpanded, outputExpanded }).join('\n'));
      return true;
    } catch (err: any) {
      s.stop();
      log.error(`Compaction failed: ${err.message}`);
      return false;
    }
  };

  /**
   * What a phone changes about this chat: the mode (plan or agent, and how much is approved), the model, the reasoning
   * effort, the plan. It is done here, on this screen, so that the person sees it happen; the phone is told the outcome,
   * and a refusal is a sentence it can show instead of a button that seems dead.
   */
  link.onControl = (what, value, reply) => {
    void (async () => {
      try {
        if (what === 'mode') {
          if (typeof value.plan === 'boolean' && value.plan !== planMode) {
            planMode = value.plan;
            history.updateSystemPrompt(await buildMainPrompt(planMode));
            announce(planMode ? 'plan mode · designs and asks questions, does not touch files' : 'agent mode · edits files and runs commands');
          }
          // "Everything" lets every command run and every file be read: it is on the phone's word, from the person who owns both.
          if (typeof value.extra === 'boolean') { config.autoApproveAll = value.extra; if (value.extra) config.autoApprove = true; }
          if (typeof value.yolo === 'boolean') config.autoApprove = value.yolo;
          await saveConfig(config);
          reply(true);
        } else if (what === 'model') {
          const model = String(value.model ?? '').trim();
          if (!model) return reply(false, 'No model was named.');
          if (model !== config.model) {
            config.model = model;
            if (value.provider) config.provider = String(value.provider);
            config.maxContextTokens = config.contextLimits?.[config.model] ?? resolveContextLimit({ ...config, maxContextTokens: 0 }).limit;
            await saveConfig(config);
            await refreshEndpoint(config).catch(() => null);
            history.updateSystemPrompt(await buildMainPrompt(planMode));
            announce(`model ${config.model}`);
          }
          reply(true);
        } else if (what === 'effort') {
          const level = value.level === null || value.level === undefined || value.level === '' ? 'auto' : String(value.level);
          const say = chooseEffort(config, level as any);
          await saveConfig(config);
          announce(say.text);
          reply(true);
        } else if (what === 'orchestra') {
          const prev = (config.orchestra || {}) as Record<string, any>;
          config.orchestra = {
            ...prev,
            ...(value.enabled !== undefined ? { enabled: !!value.enabled } : {}),
            ...(value.workerProvider !== undefined ? { workerProvider: value.workerProvider || undefined } : {}),
            ...(value.workerModel !== undefined ? { workerModel: value.workerModel || undefined } : {}),
            ...(value.workerEffort !== undefined ? { workerEffort: value.workerEffort } : {}),
            ...(value.maxConcurrent !== undefined ? { maxConcurrent: Math.max(1, Math.min(20, Math.floor(Number(value.maxConcurrent) || 6))) } : {}),
            ...(value.isolation === 'worktree' || value.isolation === 'shared' ? { isolation: value.isolation } : {}),
            ...(value.autoApproveWorkers !== undefined ? { autoApproveWorkers: !!value.autoApproveWorkers } : {}),
          };
          await saveConfig(config);
          history.updateSystemPrompt(await buildMainPrompt());
          announce(`orchestra ${config.orchestra?.enabled ? `on (${config.orchestra.workerModel || config.model})` : 'off'}`);
          reply(true);
        } else if (what === 'subagentSend') {
          await subagents.send(String(value.id ?? ''), String(value.message ?? ''));
          reply(true);
        } else if (what === 'subagentStop') {
          subagents.stop(String(value.id ?? ''));
          reply(true);
        } else {
          reply(false, 'The terminal does not know that setting.');
        }
      } catch (err: any) {
        reply(false, err?.message ?? 'failed');
      }
    })();
  };
  let externalSession: ExternalAgentSession | null = null;
  const closeExternalSession = () => {
    try { externalSession?.close(); } catch {}
    externalSession = null;
  };
  process.once('exit', closeExternalSession);
  // The plan card of the phone: Go (and Go with the talk shortened) starts the work here, exactly as a yes typed at the keyboard.
  link.onMirrorAttach = (info) => {
    if (info.running) {
      console.log(renderNotice('ok', 'сессия выполняется на сервере — подключён к прямому эфиру', process.stdout.columns || 80));
    }
  };
  link.onMirrorEvent = (ev) => {
    if (ev.e === 'tool_start') {
      console.log(pc.dim(`  ◆ ${ev.name}${ev.desc ? ` · ${ev.desc}` : ''}`));
    } else if (ev.e === 'text' && ev.d) {
      process.stdout.write(ev.d);
    } else if (ev.e === 'turn_end') {
      console.log('\n' + renderNotice('ok', 'ход на сервере завершён — синхронизирую историю', process.stdout.columns || 80));
      const sid = sessionManager.getSession().id;
      void SessionManager.loadSession(sid).then((loaded) => {
        if (!loaded) return;
        sessionManager.setLoadedSession(loaded);
        history = new History();
        for (const m of loaded.messages) history.addMessage(m);
        history.repairToolCalls();
      }).catch(() => {});
    }
  };
  link.onCallTranscript = (ev) => {
    const prefix = ev.speaker === 'agent' ? '[Call] Агент:' : ev.speaker === 'user' ? '[Call] Вы:' : '[Call]';
    const text = ev.speaker === 'system' ? ev.text : `${prefix} ${ev.text}`;
    const line = ev.speaker === 'system' ? `  ${pc.dim(`[Call] ${ev.text}`)}` : `  ${pc.cyan(prefix)} ${ev.text}`;
    console.log(line);
    transcript.push({ kind: 'note', text } as any);
  };
  link.onPlan = (choice) => {
    void (async () => {
      if (choice === 'edit') {
        link.inject('Change the plan, as the person on the phone asked.');
        return;
      }
      if (choice === 'compact') await compactContext();
      if (planMode) {
        planMode = false;
        history.updateSystemPrompt(await buildMainPrompt(false));
        announce('plan approved · agent mode, the work starts');
      }
      link.inject('Go!');
    })();
  };

  /**
   * /btw: the side question. A fork of this chat, read-only, with as many follow-ups as the user
   * wants while the panel is open. Opened during a turn, the main agent waits for it to close.
   */
  const handleBtw = async (question: string): Promise<void> => {
    const paused = activeAbortHandler !== null;
    btwInTurn = paused;
    if (!btwView) btwView = createBtwView();
    if (!btwChat) {
      await refreshFormats(config).catch(() => null);
      btwChat = new BtwChat({
        provider: () => createProvider(config),
        config,
        maxContextTokens: () => config.maxContextTokens || getModelContextLimit(config.model),
        mainMessages: () => history.getMessages(),
        feed: btwFeed,
        liveText: () => btwText,
        inTurn: () => btwInTurn,
        onUsage: (usage) => { sessionCost.add(usage); },
      });
    }
    await runBtwPanel(btwView, { chat: btwChat, paused, question: question.trim() });
    btwInTurn = false;
    process.stdin.resume();
  };

  /**
   * The commands that only show or change a setting: they need nothing of the conversation that is
   * running, so they also work while the agent is at work (see `runDuringTurn`). Returns false when
   * `cmd` is not one of them.
   */
  const runInfoCommand = async (cmd: string, parts: string[], answer: string): Promise<boolean> => {
    if (cmd === '/btw') {
      // The rest of the line is the first question; a bare /btw reopens the last conversation.
      await handleBtw(answer.replace(/^\/btw\b[ \t]*/i, '').trim());
      return true;
    }
    if (cmd === '/settings') {
      // The panel erases itself; the conversation above it stays where it is.
      config = await handleSettings(config);
      costLimitRaised = null;
      costWarned = false;
      // The project memory switch changes what the system prompt contains.
      history.updateSystemPrompt(await buildMainPrompt(planMode));
      return true;
    }
    if (cmd === '/phones') {
      const { runPhones } = await import('../remote/phones.js');
      await runPhones();
      return true;
    }
    if (cmd === '/help') {
      note('/orchestra - Toggle & configure Orchestra mode (Lead + Worker models)\n/worker - Pick worker model for Orchestra subagents\n/swarm <task> - Run task as swarm with current model\n/subagents - Open subagents inspector (or press ctrl+o)\n/phones - Phones paired with devx Remote (remove one)\n/settings - Configure permissions (Auto-Approve / Ask every time)\n/btw - Ask a side question about this chat (read-only, the main agent waits)\n/resume - Resume previous chat session\n/session del - Select and delete saved sessions\n/new - Start a new chat session (or /new <prompt>)\n/model - Switch model for current provider\n/effort - Set the reasoning effort (only levels the model supports)\n/provider - Switch AI provider (with saved keys)\n/config - View configuration\n/plan - Switch to plan mode\n/agent - Switch to agent mode\n/clear - Clear context and start a new session\n/exit - Exit', 'Commands');
      return true;
    }
    if (cmd === '/theme' || cmd === '/themes') {
      const themeArg = answer.replace(/^\/(?:theme|themes)\s*/i, '').trim();
      if (themeArg) {
        const matched = findTheme(themeArg);
        if (matched) {
          config.theme = matched.id;
          await saveConfig(config);
          const th = setActiveTheme(matched.id);
          announce(`theme ${th.name}`);
        } else {
          const themes = listThemes();
          log.warn(`Unknown theme: "${themeArg}". Available themes: ${themes.map(t => `${t.colorFn(t.symbol)} ${t.id}`).join(', ')}`);
        }
      } else {
        await handleThemeSelect(config);
      }
      return true;
    }
    if (cmd === '/tasks' || cmd === '/bg' || cmd === '/jobs') {
      const rows = await runTasksCommand(parts.slice(1).filter(Boolean), bg, process.stdout.columns || 80);
      console.log(rows.join('\n'));
      console.log();
      return true;
    }
    if (cmd === '/doctor') {
      await runDoctor(config);
      return true;
    }
    if (cmd === '/status') {
      try {
        const statusOutput = execSync('git status --short', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        if (!statusOutput.trim()) {
          log.success('Working directory clean, no modified files.');
        } else {
          console.log('\n' + pc.bold(pc.cyan('─── Git Status ───────────────────────')));
          for (const line of statusOutput.split('\n')) {
            if (!line.trim()) continue;
            if (line.startsWith(' M') || line.startsWith('M ')) {
              console.log(pc.yellow(`  ${line}`));
            } else if (line.startsWith('??')) {
              console.log(pc.green(`  ${line}`));
            } else if (line.startsWith(' D')) {
              console.log(pc.red(`  ${line}`));
            } else {
              console.log(`  ${line}`);
            }
          }
          console.log(pc.bold(pc.cyan('──────────────────────────────────────\n')));
        }
      } catch {
        log.warn('Git is not available or current directory is not a git repo.');
      }
      return true;
    }
    if (cmd === '/permissions') {
      if ((parts[1] || '').toLowerCase() === 'clear') {
        config.bashAllowlist = [];
        config.allowedTools = [];
        permissionMemory.bash.clear();
        permissionMemory.tools.clear();
        await saveConfig(config);
        log.success(t('permissions.cleared'));
      } else {
        const bash = Array.from(new Set([...(config.bashAllowlist || []), ...permissionMemory.bash]));
        const tools = Array.from(permissionMemory.tools);
        const rows = [
          ...bash.map((k) => `command   ${k}`),
          ...tools.map((k) => `tool      ${k}`),
        ];
        if (rows.length === 0) log.info(t('permissions.none'));
        else note(rows.join('\n'), t('permissions.title'));
        if (rows.length > 0) log.info(t('permissions.hint'));
      }
      return true;
    }
    if (cmd === '/usage') {
      await runUsagePanel({
        model: config.model,
        format: providerFormat(config),
        effort: thinkLabel(config) || undefined,
        context: currentContext(),
        compactions: history.compactions,
        dropped: history.droppedMessages,
        session: UsageTracker.getInstance().getSummary(),
        noVision: modelAcceptsImages(config.model) === false,
        limitSource: resolveContextLimit(config).source,
      });
      process.stdin.resume();
      return true;
    }
    if (cmd === '/mcp') {
      await mcpReady;
      const sub = (parts[1] || '').toLowerCase();
      if (sub === 'reload' || sub === 'restart' || sub === 'r') {
        const s = new UiSpinner();
        s.start('Reloading MCP servers...');
        try {
          await MCPManager.getInstance().reload();
        } finally {
          s.stop();
        }
        console.log('\n' + MCPManager.getInstance().renderStatusCard());
      } else if (sub === 'remove' || sub === 'rm') {
        const name = parts[2];
        if (!name) {
          console.log(renderNotice('warn', t('mcp.removeUsage')));
        } else if (!removeUserServer(name)) {
          console.log(renderNotice('warn', t('mcp.removeNotFound', { name })));
        } else {
          const sp = new UiSpinner();
          sp.start('Reloading MCP servers...');
          try {
            await MCPManager.getInstance().reload();
          } finally {
            sp.stop();
          }
          console.log(renderNotice('ok', t('mcp.removed', { name })));
        }
      } else if (sub === 'import') {
        // The servers that Claude Code already knows (~/.claude.json) become devx servers.
        const found = readClaudeServers();
        if (Object.keys(found).length === 0) {
          console.log(renderNotice('warn', 'No servers found in ~/.claude.json'));
        } else {
          const added = saveUserServers(found);
          const skipped = Object.keys(found).filter((n) => !added.includes(n));
          const s = new UiSpinner();
          s.start('Starting MCP servers...');
          try {
            await MCPManager.getInstance().reload();
          } finally {
            s.stop();
          }
          console.log(renderNotice('ok', added.length ? `imported: ${added.join(', ')} (saved to ~/.devx/mcp.json)` : 'nothing new to import'));
          if (skipped.length) console.log(renderNotice('info', `already in devx: ${skipped.join(', ')}`));
          console.log('\n' + MCPManager.getInstance().renderStatusCard());
        }
      } else if (sub === 'add') {
        // /mcp add <name> <command> [args...]
        const [name, command, ...rest] = parts.slice(2);
        if (!name || !command) {
          console.log(renderNotice('warn', 'Usage: /mcp add <name> <command|url> [args...]   e.g. /mcp add notion npx -y mcp-remote https://mcp.notion.com/mcp'));
        } else {
          // An address is a remote server (over HTTP); anything else is a program to start.
          saveUserServers({ [name]: /^https?:\/\//i.test(command) ? { url: command } : { command, ...(rest.length ? { args: rest } : {}) } }, true);
          const s = new UiSpinner();
          s.start(`Starting ${name}...`);
          try {
            await MCPManager.getInstance().reload();
          } finally {
            s.stop();
          }
          const st = MCPManager.getInstance().getStatus(name);
          console.log(st?.status === 'connected'
            ? renderNotice('ok', `${name} connected, ${st.toolsCount} tools (saved to ~/.devx/mcp.json)`)
            : renderNotice('error', `${name}: ${st?.error || st?.status || 'not started'}`));
        }
      } else if (process.stdin.isTTY && process.stdout.isTTY) {
        // The panel erases itself when it is closed; the conversation above it stays where it is.
        await runMcpPanel(MCPManager.getInstance());
        process.stdin.resume();
      } else {
        console.log('\n' + MCPManager.getInstance().renderStatusCard());
      }
      return true;
    }
    if (cmd === '/config') {
      const masked = { ...config };
      if (masked.apiKey) masked.apiKey = maskApiKey(masked.apiKey);
      if (masked.apiKeys) {
        masked.apiKeys = { ...masked.apiKeys };
        for (const k of Object.keys(masked.apiKeys)) {
          masked.apiKeys[k] = maskApiKey(masked.apiKeys[k]);
        }
      }
      note(JSON.stringify(masked, null, 2), 'Configuration (Secrets Masked)');
      return true;
    }
    if (cmd === '/subagents') {
      await runSubagentsPanel(subagents);
      return true;
    }
    if (cmd === '/worker') {
      const workerProvider = config.orchestra?.workerProvider || config.provider || '';
      const workerBase = (workerProvider && config.baseUrls?.[workerProvider]) || config.baseUrl;
      const workerKey = (workerProvider && config.apiKeys?.[workerProvider]) ?? config.apiKey;
      const res = await selectModel(workerBase, workerKey, config.orchestra?.workerModel || config.model, workerProvider, true, 'Worker Model');
      if (res) {
        config.orchestra = { ...(config.orchestra || {}), enabled: true, workerProvider, workerModel: res.model };
        await saveConfig(config);
        history.updateSystemPrompt(await buildMainPrompt());
        announce(`orchestra worker · ${res.model}`);
      } else {
        log.info('Worker model selection cancelled.');
      }
      return true;
    }
    if (cmd === '/council') {
      const sub = (parts[1] || '').toLowerCase();
      const cur = normalizeCouncilConfig(config.council);
      if (sub === 'on' || sub === 'off') {
        config.council = { ...cur, enabled: sub === 'on' };
        await saveConfig(config);
        history.updateSystemPrompt(await buildMainPrompt());
        const count = config.council.members?.length ?? 0;
        announce(`council ${sub}${sub === 'on' && count < 2 ? ' (добавьте минимум 2 модели в настройках Desktop или ~/.devxrc.json)' : ''}`);
        return true;
      }
      if (sub === 'rounds') {
        const n = Math.max(1, Math.min(3, Math.round(Number(parts[2]) || 2)));
        config.council = { ...cur, rounds: n };
        await saveConfig(config);
        announce(`council rounds: ${n}`);
        return true;
      }
      const members = (cur.members || []).map((m, i) => `  ${i + 1}. ${m.provider}/${m.model}${m.role ? ` (${m.role})` : ''}`).join('\n') || '  (не выбраны)';
      announce(`Консилиум: ${cur.enabled ? 'включён' : 'выключен'} · раундов: ${cur.rounds ?? 2} · финализация: ${cur.chairman === 'lead' ? 'главный агент' : 'председатель'}\n${members}`);
      return true;
    }
    if (cmd === '/orchestra') {
      const arg = (parts[1] || '').toLowerCase();
      if (arg === 'on' || arg === 'off') {
        config.orchestra = { ...(config.orchestra || {}), enabled: arg === 'on' };
        await saveConfig(config);
        history.updateSystemPrompt(await buildMainPrompt());
        announce(`orchestra ${arg}${arg === 'on' ? ` (${config.model} → ${config.orchestra.workerModel || config.model})` : ''}`);
        return true;
      }
      while (true) {
        const orch = config.orchestra || {};
        const choice = await runOrchestraMenu({
          enabled: !!orch.enabled,
          leadLabel: modelLabel(config),
          workerLabel: orch.workerModel || `${config.model} (inherit)`,
          maxConcurrent: orch.maxConcurrent ?? 6,
          isolation: orch.isolation === 'worktree' ? 'worktree' : 'shared',
          autoApproveWorkers: !!orch.autoApproveWorkers,
        });
        if (!choice) break;
        if (choice === 'toggle') {
          config.orchestra = { ...orch, enabled: !orch.enabled };
          await saveConfig(config);
          history.updateSystemPrompt(await buildMainPrompt());
          announce(`orchestra ${config.orchestra.enabled ? 'on' : 'off'}`);
          break;
        } else if (choice === 'worker_model') {
          const wp = orch.workerProvider || config.provider || '';
          const wb = (wp && config.baseUrls?.[wp]) || config.baseUrl;
          const wk = (wp && config.apiKeys?.[wp]) ?? config.apiKey;
          const res = await selectModel(wb, wk, orch.workerModel || config.model, wp, true, 'Worker Model');
          if (res) {
            config.orchestra = { ...orch, enabled: true, workerProvider: wp, workerModel: res.model };
            await saveConfig(config);
            history.updateSystemPrompt(await buildMainPrompt());
          }
        } else if (choice === 'worker_provider') {
          const wp = orch.workerProvider || config.provider || '';
          const probeCfg = {
            ...config,
            provider: wp,
            baseUrl: (wp && config.baseUrls?.[wp]) || config.baseUrl,
            apiKey: (wp && config.apiKeys?.[wp]) ?? config.apiKey,
            model: orch.workerModel || config.model,
          };
          const picked = await selectProvider(probeCfg, true);
          if (picked) {
            config.apiKeys = { ...(config.apiKeys || {}), ...(picked.apiKeys || {}), ...(picked.provider && picked.apiKey ? { [picked.provider]: picked.apiKey } : {}) };
            config.baseUrls = { ...(config.baseUrls || {}), ...(picked.baseUrls || {}), ...(picked.provider && picked.baseUrl ? { [picked.provider]: picked.baseUrl } : {}) };
            config.orchestra = { ...orch, enabled: true, workerProvider: picked.provider, workerModel: picked.model };
            await saveConfig(config);
            history.updateSystemPrompt(await buildMainPrompt());
          }
        } else if (choice === 'concurrency') {
          const val = await runPicker({
            title: 'Max Parallel Subagents',
            current: orch.maxConcurrent ?? 6,
            items: [
              { value: 3, label: '3', detail: 'Conservative (low rate-limit risk)' },
              { value: 6, label: '6', detail: 'Balanced default' },
              { value: 10, label: '10', detail: 'Fast parallel batching' },
              { value: 15, label: '15', detail: 'High throughput' },
              { value: 20, label: '20', detail: 'Maximum concurrency (up to 100 queued)' },
            ],
          });
          if (val) {
            config.orchestra = { ...orch, maxConcurrent: val };
            await saveConfig(config);
          }
        } else if (choice === 'isolation') {
          const nextIso = orch.isolation === 'worktree' ? 'shared' : 'worktree';
          config.orchestra = { ...orch, isolation: nextIso };
          await saveConfig(config);
          history.updateSystemPrompt(await buildMainPrompt());
        } else if (choice === 'auto_approve') {
          config.orchestra = { ...orch, autoApproveWorkers: !orch.autoApproveWorkers };
          await saveConfig(config);
        } else if (choice === 'inspect') {
          await runSubagentsPanel(subagents);
        }
      }
      return true;
    }
    if (cmd === '/model') {
      const res = await selectModel(config.baseUrl, config.apiKey, config.model, config.provider || '', true);
      if (res) {
        config.model = res.model;
        config.maxContextTokens = config.contextLimits?.[config.model] ?? res.contextLimit;
        await saveConfig(config);
        await refreshEndpoint(config).catch(() => null);
        announce(`model ${config.model}${providerFormat(config) === 'anthropic' ? ' (Anthropic format)' : ''}`);
      } else {
        log.info('Model selection cancelled.');
      }
      return true;
    }
    if (cmd === '/effort') {
      const showSay = (say: Say) => {
        console.log(renderNotice(say.kind, say.text));
        if (say.detail) console.log(renderResultBlock(say.detail, 'muted', process.stdout.columns || 80));
      };
      const argText = parts.slice(1).join(' ').trim();
      if (isExternalAgentProvider(config.provider)) {
        const extCaps = externalAgentEffortCaps(config.provider, config.model);
        if (!extCaps.supported) {
          showSay({ kind: 'info', text: `${config.model} does not expose selectable effort levels.` });
          return true;
        }
        let chosen: string | undefined = argText && extCaps.levels.includes(argText) ? argText : undefined;
        if (!chosen) {
          chosen = await runPicker<string>({
            title: 'Reasoning effort',
            subtitle: config.model,
            current: config.effortOverride || (extCaps.levels.includes('high') ? 'high' : extCaps.levels[0]),
            items: extCaps.levels.map((lvl) => ({ value: lvl, label: lvl })),
          });
        }
        if (chosen) {
          config.effortOverride = chosen;
          await saveConfig(config);
          showSay({ kind: 'ok', text: `effort set to ${chosen}` });
        } else {
          showSay({ kind: 'info', text: 'effort unchanged' });
        }
        return true;
      }
      if (/^(refresh|update)$/i.test(argText)) {
        showSay({ kind: 'info', text: 'asking models.dev and the endpoint...' });
        try {
          const result = await refreshCatalog();
          showSay({ kind: 'ok', text: `catalogue updated: ${result.models} models from ${result.providers} providers, ${result.priced} prices`, detail: `models.dev, ${result.generated}` });
        } catch (e: any) {
          const info = catalogInfo();
          showSay({ kind: 'warn', text: 'could not download the catalogue.', detail: `${String(e?.message || e)}. Using the ${info.downloaded ? 'downloaded' : 'built-in'} one (${info.models} models, ${info.generated}).` });
        }
        const route = detectRoute(config.baseUrl);
        if (route === 'generic' || route === 'openrouter') {
          const record = await refreshEndpoint(config, { force: true }).catch(() => null);
          showSay(record?.data
            ? { kind: 'ok', text: `the endpoint described ${config.model}` }
            : { kind: 'info', text: `the endpoint says nothing about ${config.model}`, detail: 'levels come from the catalogue or from the model name' });
        }
        return true;
      }
      // A custom endpoint is asked about this model first (cached, a few seconds at most).
      await refreshEndpoint(config).catch(() => null);
      const outcome = effortCommand(config, argText);
      if (outcome.type === 'say') {
        if (outcome.say.kind === 'ok') await saveConfig(config);
        showSay(outcome.say);
      } else {
        const choice = await runPicker(outcome.picker);
        if (choice === undefined) {
          showSay({ kind: 'info', text: 'effort unchanged' });
        } else {
          const say = chooseEffort(config, choice);
          await saveConfig(config);
          showSay(say);
        }
      }
      return true;
    }
    if (cmd === '/provider' || cmd === '/providers') {
      const newConfig = await selectProvider(config, true);
      if (newConfig) {
        if (newConfig.provider !== config.provider) closeExternalSession();
        config = newConfig;
        await refreshEndpoint(config).catch(() => null);
        const label = isExternalAgentProvider(config.provider)
          ? `${getExternalAgentSpec(config.provider)?.name || config.provider} (Subscription)`
          : providerDisplayName(config, config.provider, ALL_PROVIDERS) || config.provider || 'custom';
        announce(`provider ${label} · ${config.model}${!isExternalAgentProvider(config.provider) && providerFormat(config) === 'anthropic' ? ' (Anthropic format)' : ''}`);
      } else {
        log.info('Provider selection cancelled.');
      }
      return true;
    }
    return false;
  };

  while (true) {
    const maxTokens = config.maxContextTokens || getModelContextLimit(config.model);
    config.maxContextTokens = maxTokens;
    // An empty chat shows 0; from the first message on, everything the next request carries
    // is counted: the system prompt and the tool schemas too.
    const ctxNow = currentContext();
    const currentTokens = ctxNow.inUse;
    const usagePercent = Math.min(100, Math.round((currentTokens / maxTokens) * 100));
    
    const cols = process.stdout.columns || 80;
    // Mode, model, context and cost live in the borders of the prompt frame.

    if (!autoTriggerPrompt && pendingCommands.length > 0) autoTriggerPrompt = pendingCommands.shift()!;
    // A phone wrote in this chat while the terminal waited: it is taken up as if it had been typed here. What came from a
    // phone is a message and nothing else: a line that begins with "/" is not carried out as a command of this chat.
    let fromPhone = false;
    if (!autoTriggerPrompt && link.hasPending()) { autoTriggerPrompt = link.takeFirst()!; fromPhone = true; }
    link.sync(sessionManager.getSession().id, sessionManager.getSession().title, history.getMessages().some((m) => m.role === 'user'));

    let answer = '';
    // Set when this turn starts by itself, from the news of a background task (not from the user).
    let wakeNotes = '';

    if (autoTriggerPrompt) {
      answer = autoTriggerPrompt;
      autoTriggerPrompt = '';
      console.log(renderUserEcho(answer, cols).join('\n'));
    } else {
      const inputStr = await askPrompt({
        placeholder: t('composer.placeholder'),
        initialValue: currentDraft,
        // Between turns the same keys work at the prompt: the chat above is drawn again.
        onViewToggle: (kind) => {
          if (kind === 'thinking') thinkingExpanded = !thinkingExpanded;
          else outputExpanded = !outputExpanded;
          redrawChat();
        },
        planMode,
        isYolo: !!config.autoApprove,
        isExtra: !!config.autoApprove && !!config.autoApproveAll,
        ui: config.ui,
        model: modelLabel(config),
        cwd: process.cwd(),
        branch: GitStatusCache.getStatus()?.branch,
        dirty: GitStatusCache.getStatus()?.isDirty,
        contextPercent: usagePercent,
        cost: sessionCost.total,
        costState: sessionCost.state(),
        background: bgSummary,
        orchestra: { enabled: !!config.orchestra?.enabled, workerModel: config.orchestra?.workerModel },
        subagents: () => subagents.counts(),
        subscribe: (signal) => {
          const onChange = () => signal('redraw');
          // A task ended or printed what the agent asked to hear about: the agent takes it up by itself.
          const onNote = () => signal(config.backgroundAutoWake === false ? 'redraw' : 'wake');
          bg.on('change', onChange);
          bg.on('note', onNote);
          subagents.on('change', onChange);
          subagents.on('note', onNote);
          // The phone wrote: the prompt closes (what is typed stays) and the message is answered.
          link.onWake = () => signal('wake');
          // A phone asked for something dangerous (an MCP server, an API key): the question is answered here.
          link.onConfirm = () => signal('confirm');
          // It may have arrived while the agent worked: the prompt is open now, the question can be asked. Not at once, though:
          // the prompt is still being built (its frame, the keys), and it has to close in an orderly way.
          if (link.nextConfirm()) queueMicrotask(() => signal('confirm'));
          return () => {
            bg.off('change', onChange);
            bg.off('note', onNote);
            subagents.off('change', onChange);
            subagents.off('note', onNote);
            link.onWake = null;
            link.onConfirm = null;
          };
        },
      });

      if (inputStr.startsWith('__INSPECT_SUBAGENTS__:')) {
        currentDraft = inputStr.slice('__INSPECT_SUBAGENTS__:'.length);
        await runSubagentsPanel(subagents);
        continue;
      }

      if (inputStr.startsWith('__TOGGLE_MODE__:')) {
        currentDraft = inputStr.slice('__TOGGLE_MODE__:'.length);
        planMode = !planMode;
        const newSys = await buildMainPrompt(planMode);
        history.updateSystemPrompt(newSys);
        // The prompt frame changes colour and label, no extra line needed.
        continue;
      }

      if (inputStr.startsWith('__WAKE__:')) {
        // The prompt was closed by news from a background task: the agent answers it. What was typed stays.
        currentDraft = inputStr.slice('__WAKE__:'.length);
        wakeNotes = [bg.takeNotes(), subagents.takeNotes()].filter(Boolean).join('\n\n');
        if (!wakeNotes) continue; // (a phone message waits at the top of the loop)
        console.log(noteRows(wakeNotes).map((r) => renderNotice('info', r)).join('\n'));
        console.log();
        answer = wakeNotes;
      } else if (inputStr.startsWith('__CONFIRM__:')) {
        // A phone asked for something that only the person here may allow (an MCP server, an API key).
        currentDraft = inputStr.slice('__CONFIRM__:'.length);
        const q = link.nextConfirm();
        if (q) {
          const ok = await askConfirm({
            title: q.kind === 'mcp' ? 'mcp' : q.kind === 'trust' ? 'trust' : 'provider',
            question: q.title,
            details: [...q.lines, `asked by the phone "${q.from}"`],
            record: false,
          });
          link.answerConfirm(q.id, ok);
        }
        continue;
      } else {
        currentDraft = '';

        if (inputStr === '__CANCEL__') {
          const confirmExit = await askConfirm({ title: t('confirm.exitTitle'), question: t('confirm.exit'), record: false });
          if (confirmExit) {
            resetTerminalTheme();
            printFarewell(t('confirm.goodbye'));
            break;
          } else {
            continue;
          }
        }

        answer = (inputStr as string).trim();
      }
    }

    if (!answer) continue;

    // A message that begins with a path (/home/me/boot.img ...) is a message, not a command. So is everything a phone wrote:
    // the commands of a chat are typed at this computer (a phone has its own menu, and those requests are checked).
    if (isCommandLine(answer, { fromPhone, exists: pathExists })) {
      const parts = answer.trim().split(/\s+/);
      let cmd = parts[0];

      // 1. Check for custom slash commands (.devx/commands/*.md)
      const customCmd = await CustomCommandManager.findCommand(cmd);
      if (customCmd) {
        const cmdArgs = answer.slice(cmd.length).trim();
        const expandedPrompt = CustomCommandManager.expandTemplate(customCmd.promptTemplate, cmdArgs);
        answer = expandedPrompt;
        log.info(pc.cyan(`Executing custom command: ${pc.bold(customCmd.cmd)} (${customCmd.desc})`));
      } else {
        const VALID_COMMANDS = KNOWN_COMMANDS;
        if (!VALID_COMMANDS.includes(cmd)) {
          const customList = await CustomCommandManager.listCommands();
          const customSlashItems = customList.map(c => ({
            name: `${c.cmd.padEnd(14)} - ${c.desc}`,
            value: c.cmd
          }));

          const SLASH_COMMANDS = [
            { name: '/new          - Start a new clean chat session', value: '/new' },
            { name: '/resume       - Resume a previous chat session', value: '/resume' },
            { name: '/session del  - Select and delete saved sessions', value: '/session del' },
            { name: '/usage        - Show network bandwidth, data saver & token cost', value: '/usage' },
            { name: '/export       - Export session conversation to Markdown', value: '/export' },
            { name: '/mcp          - Manage Model Context Protocol (MCP) servers & tools', value: '/mcp' },
            { name: '/theme        - Switch UI color theme', value: '/theme' },
            { name: '/doctor       - Run system & environment health diagnostics', value: '/doctor' },
            { name: '/settings     - Configure permissions & auto-approval', value: '/settings' },
            { name: '/btw          - Ask a side question about this chat (read-only)', value: '/btw' },
            { name: '/update       - Check and install updates from GitHub', value: '/update' },
            { name: '/model        - Switch model for current provider', value: '/model' },
            { name: '/effort       - Set the reasoning effort for the current model', value: '/effort' },
            { name: '/provider     - Change AI provider (Google, OpenRouter...)', value: '/provider' },
            { name: '/plan         - Switch to PLAN mode (architect)', value: '/plan' },
            { name: '/agent        - Switch to AGENT mode (coder)', value: '/agent' },
            { name: '/serve        - Start local web server for web preview', value: '/serve' },
            { name: '/tasks        - Background tasks (list, output, stop)', value: '/tasks' },
            { name: '/memory       - View or edit project memory bank', value: '/memory' },
            { name: '/permissions  - What is allowed without asking', value: '/permissions' },
            { name: '/copy         - Copy the last answer to the clipboard', value: '/copy' },
            { name: '/rename       - Rename the chat', value: '/rename' },
            { name: '/rewind       - Go back to one of your messages', value: '/rewind' },
            { name: '/undo         - Revert last file changes made by AI', value: '/undo' },
            { name: '/diff         - Show git diff of modified files', value: '/diff' },
            { name: '/commit       - AI-generated git commit message', value: '/commit' },
            { name: '/status       - Show git repository status', value: '/status' },
            { name: '/compact      - Compact conversation context', value: '/compact' },
            { name: '/config       - View current configuration', value: '/config' },
            { name: '/clear        - Clear context and start a new session', value: '/clear' },
            { name: '/help         - Show commands overview', value: '/help' },
            { name: '/exit         - Exit devx', value: '/exit' },
            ...customSlashItems
          ];

          try {
            const picked = await runFinder<string>({
              title: t('commands.title'),
              subtitle: `${SLASH_COMMANDS.length}`,
              placeholder: t('commands.placeholder'),
              labelWidth: 14,
              items: SLASH_COMMANDS.map((c) => {
                const [name, ...rest] = c.name.split(/\s+-\s+/);
                return { value: c.value, label: name.trim(), detail: rest.join(' - ') };
              }),
            });

            if (!picked) {
              continue;
            }
            if (picked === '/session del') {
              await handleSessionDelete(config.banner || 'clean');
              continue;
            }
            const pickedCustom = await CustomCommandManager.findCommand(picked);
            if (pickedCustom) {
              answer = CustomCommandManager.expandTemplate(pickedCustom.promptTemplate, '');
              log.info(pc.cyan(`Executing custom command: ${pc.bold(pickedCustom.cmd)} (${pickedCustom.desc})`));
            } else {
              cmd = picked;
            }
          } catch {
            continue;
          }
        }
      }


      if (await runInfoCommand(cmd, parts, answer)) continue;

      if (cmd === '/update') {
        if ((await runManualUpdate()) === 'updated') await waitForRestartedDevx();
        continue;
      }

      if (cmd === '/exit' || cmd === '/quit') {
        await sessionManager.flush().catch(() => undefined);
        resetTerminalTheme();
        printFarewell(t('confirm.goodbye'));
        break;
      }
      if (cmd === '/clear') {
        await startFreshSession();
        announce('new session · context cleared');
        continue;
      }
      if (cmd === '/new' || cmd === '/reset') {
        await startFreshSession();
        const initialPrompt = parts.slice(1).join(' ').trim();
        if (initialPrompt) {
          announce('new session · starting with your prompt');
          answer = initialPrompt;
        } else {
          announce('new session started');
          continue;
        }
      } else if ((cmd === '/session' && (parts[1] || '').toLowerCase().match(/^(del|delete|rm)$/)) || cmd === '/sessions' || cmd === '/resume' || cmd === '/history') {
        const sub = (parts[1] || '').toLowerCase();
        if (sub === 'del' || sub === 'delete' || sub === 'rm') {
          await handleSessionDelete(config.banner || 'clean');
          continue;
        }

        const sessions = await SessionManager.listSessions();
        if (sessions.length === 0) {
          log.warn('No saved sessions found.');
          continue;
        }

        const picked = await runFinder<string>({
          title: t('resume.title'),
          subtitle: `${sessions.length}`,
          placeholder: t('resume.placeholder'),
          labelWidth: 36,
          items: sessions.map((s) => ({
            value: s.id,
            label: s.title,
            detail: sessionDetail(s),
            keywords: `${s.id} ${s.model || ''}`,
          })),
        });
        if (picked === undefined) continue;
        const chosenSessionId = picked;

        const loaded = await SessionManager.loadSession(chosenSessionId);
        if (loaded) {
          // The chat that is being left keeps what the turn has written so far.
          await sessionManager.flush().catch(() => undefined);
          closeExternalSession();
          await bg.stopAll().catch(() => 0);
          bg.clearFinished();
          bg.takeNotes();
          await subagents.clear().catch(() => undefined);
          checkpoints.length = 0;
          globalSnapshotManager.reset();
          sessionManager.setLoadedSession(loaded);
          history = new History();
          for (const m of loaded.messages) {
            history.addMessage(m);
          }
          // A chat that was saved in the middle of a tool comes back with a call nobody answered.
          history.repairToolCalls();
          MCPManager.getInstance().resetLoaded();
          MCPManager.getInstance().restoreLoaded(loaded.messages);
          if (loaded.model) {
            config.model = loaded.model;
            config.maxContextTokens = resolveContextLimit({ ...config, maxContextTokens: 0 }).limit;
          }
          if (loaded.planMode !== undefined) {
            planMode = loaded.planMode;
          }
          cachedRepoMap = null;
          cachedSkillsCatalog = null;
          capabilitySession.reset();
          history.updateSystemPrompt(await buildMainPrompt(planMode));
          sessionCost.restore(loaded.totalCost || 0, loaded.costEstimated === true);
          // /usage starts from the same total as the frame, and not from the chat that was open before.
          UsageTracker.getInstance().restoreCost(loaded.totalCost || 0, loaded.costEstimated === true);
          drawLogo(config.banner || 'clean');

          const nonSysMessages = loaded.messages.filter(m => m.role !== 'system');
          const totalMsgs = nonSysMessages.length;
          const displayLimit = 20;
          const recentMessages = nonSysMessages.slice(-displayLimit);
          const shownCount = recentMessages.length;

          transcript.length = 0;
          titleAttempts = 0;
          // The fork was made from the chat that is being left.
          resetBtw();
          if (loaded.title && loaded.title !== 'New Session') setWindowTitle(loaded.title);
          transcript.push(...messagesToItems(recentMessages));
          console.log(renderResumedMessages(recentMessages, {
            title: loaded.title,
            shown: shownCount,
            total: totalMsgs,
            cols: process.stdout.columns || 80,
            thinkingExpanded,
            outputExpanded,
          }).join('\n'));
        } else {
          log.error('Failed to load session.');
        }
        continue;
      }
      if (cmd === '/plan') {
        planMode = true;
        const newSys = await buildMainPrompt(true);
        history.updateSystemPrompt(newSys);
        announce('plan mode · designs and asks questions, does not touch files');
        continue;
      }
      if (cmd === '/agent') {
        planMode = false;
        const newSys = await buildMainPrompt(false);
        history.updateSystemPrompt(newSys);
        announce('agent mode · edits files and runs commands');
        continue;
      }
      if (cmd === '/undo') {
        // With git: the whole folder goes back to how it was before the last turn, shell commands included.
        const cp = checkpoints[checkpoints.length - 1];
        const diff = cp ? await diffCheckpoint(cp).catch(() => null) : null;
        if (cp && diff && diff.modified.length + diff.created.length + diff.deleted.length > 0) {
          const list = [
            ...diff.modified.map((f) => `changed  ${f}`),
            ...diff.deleted.map((f) => `deleted  ${f}`),
            ...diff.created.map((f) => `new      ${f}`),
          ];
          const shown = list.slice(0, 12);
          if (list.length > shown.length) shown.push(`… +${list.length - shown.length} more`);
          const ok = await askConfirm({
            title: 'undo',
            question: t('undo.question', { n: list.length }),
            details: [...shown, t('undo.note')],
            initial: true,
          });
          if (ok) {
            await restoreCheckpoint(cp, diff);
            checkpoints.pop();
            await globalSnapshotManager.undoLastTurn().catch(() => null);
            history.popLastTurn();
            log.success(t('undo.done', { n: list.length }));
          }
        } else {
          const { revertedFiles, count } = await globalSnapshotManager.undoLastTurn();
          if (count === 0) {
            log.warn('No changes to undo.');
          } else {
            history.popLastTurn();
            log.success(`Reverted changes in ${count} file(s)`);
            for (const f of revertedFiles) console.log(pc.cyan(`  • ${f}`));
            console.log(pc.dim('  Note: without git only edits made with the file tools are reverted, not those of shell commands.'));
          }
        }
        continue;
      }
      if (cmd === '/diff') {
        try {
          const diffOutput = execSync('git diff', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
          if (!diffOutput.trim()) {
            log.info('No uncommitted changes in git repository.');
          } else {
            console.log('\n' + pc.bold(pc.cyan('─── Git Diff ─────────────────────────')));
            for (const line of diffOutput.split('\n')) {
              if (line.startsWith('+') && !line.startsWith('+++')) {
                console.log(pc.green(line));
              } else if (line.startsWith('-') && !line.startsWith('---')) {
                console.log(pc.red(line));
              } else if (line.startsWith('@@')) {
                console.log(pc.magenta(line));
              } else {
                console.log(line);
              }
            }
            console.log(pc.bold(pc.cyan('──────────────────────────────────────\n')));
          }
        } catch {
          log.warn('Git is not available or current directory is not a git repo.');
        }
        continue;
      }
      if (cmd === '/commit') {
        try {
          const status = execSync('git status --short', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
          if (!status.trim()) {
            log.info('No changes to commit.');
            continue;
          }
          const diff = execSync('git diff', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
          const userMsg = parts.slice(1).join(' ').trim();
          let commitMsg = userMsg;

          if (!commitMsg) {
            const s = new UiSpinner();
            s.start('Generating conventional commit message with AI...');
            await refreshFormats(config).catch(() => null);
            const provider = sideProvider();
            const promptReq = {
              messages: [
                {
                  role: 'system' as const,
                  content: 'You generate single-line conventional git commit messages (e.g. feat(auth): add token validation). Output ONLY the commit message line and nothing else.'
                },
                {
                  role: 'user' as const,
                  content: `Git status:\n${status}\n\nGit diff snippet:\n${diff.slice(0, 3000)}`
                }
              ]
            };
            const genRes = await provider.chat(promptReq).finally(() => s.stop());
            commitMsg = (genRes.content || 'chore: update project files').trim().replace(/^["'`]|["'`]$/g, '').split('\n')[0];
          }

          const confirmed = await askConfirm({ title: 'commit', question: t('confirm.commit'), details: [commitMsg], initial: true });

          if (confirmed) {
            execFileSync('git', ['add', '-A'], { stdio: 'ignore', windowsHide: true });
            execFileSync('git', ['commit', '-m', commitMsg], { stdio: 'ignore', windowsHide: true });
            log.success(pc.bold(pc.green(`Committed: ${commitMsg}`)));
          } else {
            log.info('Commit cancelled.');
          }
        } catch (err: any) {
          log.error(`Git commit failed: ${err.message}`);
        }
        continue;
      }
      if (cmd === '/compact') {
        await compactContext();
        continue;
      }
      if (cmd === '/session' && parts[1]?.toLowerCase() !== 'del') {
        const cur = sessionManager.getSession();
        const nonSys = history.getMessages().filter(m => m.role !== 'system');
        const shortId = cur.id.split('_').pop();
        console.log('\n' + pc.bold(pc.cyan('─── Active Session Information ───')));
        console.log(`  ${pc.bold('ID:')}        ${pc.cyan(cur.id)} ${pc.dim(`(#${shortId})`)}`);
        console.log(`  ${pc.bold('Title:')}     "${cur.title}"`);
        console.log(`  ${pc.bold('Model:')}     ${config.model}`);
        console.log(`  ${pc.bold('Mode:')}      ${planMode ? pc.cyan('PLAN') : pc.green('AGENT')}`);
        console.log(`  ${pc.bold('Messages:')}  ${nonSys.length} messages`);
        console.log(`  ${pc.bold('Cost:')}      ${sessionCost.format()}`);
        console.log(`  ${pc.bold('File:')}      ~/.devx/sessions/${cur.id}.json`);
        console.log(pc.bold(pc.cyan('──────────────────────────────────────\n')));
        continue;
      }
      if (cmd === '/init') {
        const agentsPath = path.join(process.cwd(), 'AGENTS.md');
        if (fsSync.existsSync(agentsPath)) {
          log.warn('AGENTS.md already exists in current workspace.');
        } else {
          const template = `# Project Developer Instructions (AGENTS.md)\n\n## Overview\nProject description and goals.\n\n## Tech Stack\n- TypeScript / Node.js\n\n## Coding Guidelines\n- Clean, modular code\n- Verify changes after editing\n`;
          await fs.writeFile(agentsPath, template, 'utf8');
          log.success(`Created ${pc.bold('AGENTS.md')} in project root! Customize it to give devx persistent instructions.`);
        }
        continue;
      }
      if (cmd === '/serve') {
        const sub = parts[1]?.toLowerCase();
        if (sub === 'stop') {
          if (stopServer()) {
            log.success('Web server stopped.');
          } else {
            log.info('No web server is currently running.');
          }
        } else {
          const customPort = parseInt(parts[1], 10) || 3000;
          try {
            const { port, localUrl, networkUrl } = await startServer(customPort);
            await displayServerBanner(localUrl, networkUrl);
          } catch (err: any) {
            log.error(`Failed to start web server: ${err.message}`);
          }
        }
        continue;
      }
      if (cmd === '/rewind') {
        const msgs = history.getMessages();
        const entries = userEntries(msgs);
        if (entries.length === 0) {
          log.warn(t('rewind.none'));
          continue;
        }
        const chosen = await runPicker<number>({
          title: t('rewind.title'),
          subtitle: t('rewind.count', { n: entries.length }),
          items: rewindItems(msgs),
          current: REWIND_CURRENT,
          labelWidth: 54,
        });
        if (chosen === undefined || chosen === REWIND_CURRENT) continue;
        const target = msgs[chosen];

        // The folder can go back too, to how it was before that message.
        const cpIndex = target.checkpoint ? checkpoints.findIndex((c) => c.sha === target.checkpoint) : -1;
        if (cpIndex >= 0) {
          const diff = await diffCheckpoint(checkpoints[cpIndex]).catch(() => null);
          const total = diff ? diff.modified.length + diff.created.length + diff.deleted.length : 0;
          if (diff && total > 0) {
            const list = [...diff.modified.map((f) => `changed  ${f}`), ...diff.deleted.map((f) => `deleted  ${f}`), ...diff.created.map((f) => `new      ${f}`)];
            const shown = list.slice(0, 10);
            if (list.length > shown.length) shown.push(`… +${list.length - shown.length} more`);
            const restore = await askConfirm({ title: t('rewind.title'), question: t('rewind.filesQuestion', { n: total }), details: shown, yes: t('rewind.filesYes'), no: t('rewind.filesNo') });
            if (restore) await restoreCheckpoint(checkpoints[cpIndex], diff);
          }
          checkpoints.length = cpIndex;
        } else if (target.checkpoint) {
          checkpoints.length = 0;
        }

        // The conversation after the message is burned: the model forgets it as well.
        closeExternalSession();
        history.rewindBefore(chosen);
        // The conversation the aside was forked from is gone.
        resetBtw();
        const kept = history.getMessages().filter((m) => m.role !== 'system');
        transcript.length = 0;
        transcript.push(...messagesToItems(kept));
        await sessionManager.save(history.getMessages(), sessionCost.total, config.model, planMode, sessionCost.estimated);
        currentDraft = messageDraft(target.content);
        redrawChat();
        log.info(t((target.images && target.images.length > 0) ? 'rewind.doneImages' : 'rewind.done'));
        continue;
      }
      if (cmd === '/copy') {
        const last = [...history.getMessages()].reverse().find((m) => m.role === 'assistant' && m.content && m.content.trim());
        if (!last) {
          log.warn(t('copy.none'));
        } else {
          const method = await copyToClipboard(last.content);
          if (method === 'none') log.error(t('copy.failed'));
          else log.success(t('copy.done', { n: Array.from(last.content).length }));
        }
        continue;
      }
      if (cmd === '/rename' || cmd === '/title') {
        const name = cleanTitle(parts.slice(1).join(' '));
        if (name) {
          sessionManager.setTitle(name);
          setWindowTitle(name);
          await sessionManager.save(history.getMessages(), sessionCost.total, config.model, planMode, sessionCost.estimated);
          log.success(t('rename.done', { name }));
        } else {
          // Without a name the model names the chat again.
          const msgs = history.getMessages();
          const firstUser = msgs.find((m) => m.role === 'user')?.content ?? '';
          const reply = [...msgs].reverse().find((m) => m.role === 'assistant' && m.content && m.content.trim())?.content ?? '';
          if (!firstUser.trim() || !reply.trim()) {
            log.warn(t('rename.usage'));
          } else {
            const generated = await generateChatTitle(sideProvider(), firstUser.split('\n\n--- Attached Files ---')[0], reply);
            if (!generated) log.error(t('rename.failed'));
            else {
              sessionManager.setTitle(generated);
              setWindowTitle(generated);
              await sessionManager.save(history.getMessages(), sessionCost.total, config.model, planMode, sessionCost.estimated);
              log.success(t('rename.done', { name: generated }));
            }
          }
        }
        continue;
      }
      if (cmd === '/memory') {
        const sub = parts[1]?.toLowerCase();
        if (sub === 'clear') {
          await MemoryManager.clearMemory();
          history.updateSystemPrompt(await buildMainPrompt(planMode));
          log.success('Cleared project memory bank (.devx/memory.md).');
        } else if (sub === 'add') {
          const fact = parts.slice(2).join(' ').trim();
          if (!fact) {
            log.warn('Usage: /memory add <fact or rule to remember>');
          } else {
            await MemoryManager.addFact(fact);
            // The model sees the new rule from the next message on, not only after a restart.
            history.updateSystemPrompt(await buildMainPrompt(planMode));
            log.success(`Saved to memory: "${fact}"`);
          }
        } else {
          const mem = await MemoryManager.loadMemory();
          if (!mem.trim()) {
            log.info('Project memory is empty. AI will remember facts as you work, or use /memory add <fact>.');
          } else {
            note(mem, 'Project Memory Bank (.devx/memory.md)');
            const capped = memoryForPrompt(mem);
            if (capped.omitted > 0) log.warn(t('memory.capped', { n: capped.omitted }));
            console.log(pc.dim('Commands: /memory add <text> | /memory clear\n'));
          }
        }
        continue;
      }
      if (cmd === '/export') {
        const targetName = parts.slice(1).join(' ').trim();
        const res = await SessionExporter.exportToMarkdown(history.getMessages(), config.model, targetName || undefined);
        if (res.success) {
          log.success(pc.bold(pc.green(`Session exported to: ${res.filePath}`)));
        } else {
          log.error(`Failed to export session: ${res.error}`);
        }
        continue;
      }
    }

    // If this session is actively running on the host server in mirror mode, forward the prompt instead of starting a conflicting turn.
    if (link.isMirroring()) {
      link.sendMirrorMessage(answer);
      console.log(pc.dim('  → отправлено в активный ход на сервере'));
      continue;
    }

    // Auto-switch to AGENT mode ONLY when a plan has been presented and user approves it
    if (planMode) {
      const msgs = history.getMessages();
      const lastAssistantMsg = [...msgs].reverse().find(m => m.role === 'assistant');
      const assistantContent = (lastAssistantMsg?.content || '').toLowerCase();

      // Has the AI already presented a plan in the conversation?
      const planWasPresented = 
        assistantContent.includes('план') ||
        assistantContent.includes('plan') ||
        assistantContent.includes('архитектур') ||
        assistantContent.includes('структур') ||
        assistantContent.includes('приступать') ||
        assistantContent.includes('выполняй') ||
        assistantContent.includes('готово к');

      if (planWasPresented && !answer.includes('?')) {
        const norm = answer.toLowerCase().trim().replace(/[!.,?;:()«»""'']/g, ' ');
        const words = norm.split(/\s+/).filter(Boolean);

        // Ensure user is not asking a question
        const isQuestion = words.some(w => ['поможешь', 'помоги', 'как', 'почему', 'зачем', 'что', 'можешь', 'сможешь'].includes(w));

        if (!isQuestion) {
          const actionRoots = [
            'дела', 'сдела', 'выполн', 'приступ', 'начин', 'начн', 'реализ',
            'создав', 'создай', 'погнал', 'старту', 'утвержд', 'одобря', 'соглас',
            'start', 'proceed', 'execute', 'apply'
          ];

          const isApproval = 
            words.some(w => actionRoots.some(root => w.startsWith(root))) ||
            words.includes('давай') ||
            (words.length <= 2 && (words.includes('да') || words.includes('yes') || words.includes('ок') || words.includes('ok') || words.includes('go')));

          if (isApproval) {
            planMode = false;
            const newSys = await buildMainPrompt(false);
            history.updateSystemPrompt(newSys);
            log.success(pc.bold(pc.green('Plan approved! Auto-switched to AGENT mode. Starting execution...')));
          }
        }
      }
    }

    let isSwarmTurn = false;
    const swarmMatch = !wakeNotes && !fromPhone ? answer.trimStart().match(/^\/swarm(?:\s+([\s\S]*))?$/i) : null;
    if (swarmMatch) {
      isSwarmTurn = true;
      subagents.setSwarmTurn(true);
      const taskText = (swarmMatch[1] || '').trim() || 'Analyze the task context and coordinate subagents to execute it.';
      answer = taskText;
      if (planMode) {
        planMode = false;
      }
      history.updateSystemPrompt(await buildMainPrompt(false));
      announce(`swarm · coordinating with ${config.model}`);
    }

    // Resolve @file and @image mentions
    // News from a background task is output of a program, not a message of the user: no @file in it is read.
    const { text: cleanAnswer, attachments, images, warnings: attachWarnings } = wakeNotes
      ? { text: answer, attachments: [], images: [], warnings: [] as string[] }
      : await resolveAtMentions(answer, mentionOptions(fromPhone));
    for (const warning of attachWarnings) log.warn(warning);
    let finalContent = cleanAnswer;

    if (attachments.length > 0) {
      const attachBlocks = attachments.map(a => 
        `[Attached file: ${a.path}]\n\`\`\`\n${a.content}\n\`\`\``
      ).join('\n\n');
      finalContent = `${cleanAnswer}\n\n--- Attached Files ---\n${attachBlocks}`;
      log.info(pc.cyan(`Attached ${attachments.length} file(s): ${attachments.map(a => a.path).join(', ')}`));
    }

    if (images.length > 0) {
      if (modelAcceptsImages(config.model) === false) {
        log.warn(`${config.model} cannot read images: ${images.length === 1 ? 'the image' : 'the images'} will not be sent. Switch to a model with vision (/model).`);
      } else {
        log.info(pc.cyan(`Attached ${images.length} image(s): ${images.map(i => path.basename(i.path)).join(', ')}`));
      }
    }

    // The session is over its cost limit: ask before spending more.
    if (costLimit() > 0 && sessionCost.total >= costLimit()) {
      const proceed = await askConfirm({
        title: t('cost.title'),
        question: t('cost.reached', { spent: formatCost(sessionCost.total), limit: formatCost(costLimit()) }),
        details: [t('cost.raise', { limit: formatCost(costLimit() * 2) })],
        yes: t('cost.continue'),
        no: t('cost.cancel'),
      });
      if (!proceed) {
        log.info(t('cost.cancelled'));
        currentDraft = answer;
        continue;
      }
      costLimitRaised = costLimit() * 2;
      costWarned = false;
    }

    globalSnapshotManager.beginTurn();
    let turnCheckpoint: Checkpoint | null = null;
    if (!planMode) {
      turnCheckpoint = await createCheckpoint(process.cwd(), checkpoints[checkpoints.length - 1]?.sha);
      if (turnCheckpoint) checkpoints.push(turnCheckpoint);
    }
    if (wakeNotes) transcript.push({ kind: 'raw', rows: noteRows(wakeNotes).map((r) => renderNotice('info', r)) });
    else transcript.push({ kind: 'user', text: answer });
    // Until the model has named the chat, the start of the first message stands in for the name.
    if (!wakeNotes && !windowTitle && !sessionManager.hasGeneratedTitle) setWindowTitle(provisionalTitle(answer));
    history.addMessage({
      role: 'user',
      content: finalContent,
      images: images.length > 0 ? images : undefined,
      at: Date.now(),
      checkpoint: turnCheckpoint?.sha,
    });
    btwFeed.record('user', cleanAnswer);
    // On the disk before the model is even asked: a power cut while it thinks keeps the question.
    captureSessionStep?.();

    // The format of the gateway is learned once (cached); the first request waits for it.
    await refreshFormats(config).catch(() => null);
    // The MCP servers may still be starting (see mcpReady): the request goes out with their tools.
    await mcpReady;
    const provider = createProvider(config);
    let planExec: PlanExecuteSession | null = null;
    if (!planMode && !!config.orchestra?.enabled && !subagents.isSwarmTurn()) {
      const execConfig = resolveSubagentConfig(config, 'worker', process.cwd(), false);
      const execProvider = createProvider(execConfig);
      planExec = new PlanExecuteSession({
        plannerProvider: provider,
        plannerMaxContext: config.maxContextTokens || 100000,
        plannerModelLabel: config.model || 'planner',
        executorProvider: execProvider,
        executorMaxContext: execConfig.maxContextTokens || 100000,
        executorModelLabel: execConfig.model || config.model || 'executor',
        buildPromptForPhase: (p) => buildMainPrompt(false, p),
      });
      history.updateSystemPrompt(await buildMainPrompt(false, 'plan'));
    }
    const councilTool = isCouncilReady(config.council)
      ? createCouncilTool({
          getConfig: () => config,
          onEvent: (ev) => {
            if (ev.type === 'council_phase') {
              console.log(pc.dim(`  [Консилиум] ${ev.announcement}`));
            } else if (ev.type === 'council_done') {
              const sec = Math.round(ev.durationMs / 1000);
              console.log(pc.dim(`  [Консилиум] ${ev.status === 'completed' ? `готово за ${sec}с` : ev.status}`));
            }
          },
        })
      : null;
    const tools = getToolSource(planMode, {
      subagentManager: subagents,
      isOrchestraActive: () => !!config.orchestra?.enabled || subagents.isSwarmTurn(),
      orchestratorPhase: () => planExec?.getPhase() ?? null,
      planExecuteTools: () => planExec?.getTools() ?? [],
      councilTool,
      extraTools: () => (isCliPhoneToolsEnabled() ? cliPhoneTools : []),
      lazyCapabilities: true,
      capabilitySession,
    });
    const guard = new CLIConsoleGuard(config.autoApprove, [...(config.bashAllowlist || [])], {
      extra: !!config.autoApproveAll,
      memory: permissionMemory,
      // "Always": kept in the config for the next sessions (`/permissions` lists and clears them).
      onAlways: (r) => {
        if (r.kind === 'bash') config.bashAllowlist = Array.from(new Set([...(config.bashAllowlist || []), r.key]));
        else config.allowedTools = Array.from(new Set([...(config.allowedTools || []), r.key]));
        void saveConfig(config).catch(() => null);
      },
    });
    activeTurnGuard = guard;
    const subagentsCountBeforeTurn = subagents.list().length;
    const agentConfig: AgentConfig = {
      maxContextTokens: config.maxContextTokens || 100000,
      maxIterations: config.maxIterations || 100,
      autoApprove: config.autoApprove,
      bashAllowlist: config.bashAllowlist,
      hooks: config.hooks,
      orchestra: config.orchestra,
    };

    const agent = new Agent(agentConfig, provider, tools, history, guard);
    const taskStartTime = Date.now();
    const abortController = new AbortController();
    let aborted = false;
    link.sync(sessionManager.getSession().id, sessionManager.getSession().title, true);
    link.turnStart(wakeNotes ? undefined : answer);
    let isConnecting = true;
    let spinnerActive = false;
    let thinkingActive = false;
    let thinkingStartTime = 0;
    // What one thought amounts to (estimated tokens, first and last piece), for the speed on its line.
    let thoughtTokens = 0;
    let thoughtFirstAt = 0;
    let thoughtLastAt = 0;
    // Thinking is collapsed by default: only a live line shows the newest words. ctrl+p shows it in full.
    let thinkingStreaming = false;
    let thoughtBuffer = '';
    let thoughtPrinted = 0;
    let liveShown = 0;   // how much of the reasoning the live line has flowed through
    let liveAt = 0;
    // The same for commands and their output (ctrl+o).
    let textActive = false;
    let assistantBuf = '';
    // The last finished reasoning waits for the reply it belongs to, to be saved with it.
    let pendingReasoning: { text: string; sec: string; stats: string } | null = null;
    let pendingRedraw = false;
    let gapBeforeTool = false;

    const s = new UiSpinner();
    const uiSpinner = s;
    const assistantGutter = new GutterWriter(palette.accent('●') + ' ', '  ');
    const thoughtGutter = new GutterWriter(palette.faint('  │ '), palette.faint('  │ '));
    const streamer = new MarkdownStreamer();
    streamer.setSink((text) => assistantGutter.write(text));
    const thoughtStreamer = new SmoothStreamer((chunk) => {
      thoughtGutter.write(palette.muted(chunk));
    });
    let turnOutputTokens = 0;
    // Live token counter of this turn: exact numbers of finished requests plus an estimate for
    // the request in flight: what the model has written for the user's request so far (↓).
    let turnInputTokens = 0;
    let requestOutEstimate = 0;
    let toolArgsEstimate = 0;
    // The shown number eases toward the real one: it climbs fast, then slows down, instead of jumping.
    let shownOutput = 0;
    let shownAt = Date.now();
    const liveTokens = (): string => {
      const target = turnOutputTokens + requestOutEstimate + toolArgsEstimate;
      const now = Date.now();
      shownOutput = easeToward(shownOutput, target, now - shownAt);
      shownAt = now;
      return `↓ ${formatTokensShort(Math.round(shownOutput))} tokens`;
    };
    const costAtTurnStart = sessionCost.total;
    const turnCost: CostState = { estimated: false, unpriced: 0, priced: 0 };
    let spacerBeforeText = false;

    // Tool results in the clean layout: a quiet "╰ summary" line, a diff box for edits.
    const renderCleanToolResult = (name: string, result: string) => {
      const rows = toolResultRows(name, result, { cols: process.stdout.columns || 80, expanded: outputExpanded, diffColors: !!config.ui?.diffColors });
      if (rows.length > 0) console.log(rows.join('\n'));
    };

    const telemetry = new LiveTelemetryTracker();
    telemetry.start('connecting');
    uiSpinner?.setMetaProvider(liveTokens);

    // Only a text that is being written holds it back (its line cannot be cut in the middle).
    /** The reasoning goes into the saved session with the reply it came before. */
    const attachReasoning = () => {
      if (!pendingReasoning) return;
      const messages = history.getMessages();
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === 'assistant') {
          if (!messages[i].reasoning) {
            messages[i].reasoning = pendingReasoning;
            pendingReasoning = null;
          }
          return;
        }
        if (messages[i].role === 'user') return;   // the reply is not written yet
      }
    };
    const safeToRedraw = () => !textActive;

    /** Clears the screen and draws the whole conversation again, folded or unfolded as the switches say. */
    const redraw = () => {
      composer.suspend();
      // A reasoning that was being printed in full is part of the screen that is wiped: it starts again.
      if (thinkingActive) {
        thinkingActive = false;
        thoughtPrinted = 0;
        thoughtStreamer.reset();
        thoughtGutter.reset();
      }
      redrawChat();
      composer.resume();
    };
    const runPendingRedraw = () => {
      if (pendingRedraw && safeToRedraw()) {
        pendingRedraw = false;
        redraw();
      }
    };

    /** The assistant's text is complete: close its line and keep it in the conversation. */
    const endText = () => {
      if (textActive) {
        process.stdout.write('\n');
        textActive = false;
      }
      if (assistantBuf.trim()) transcript.push({ kind: 'assistant', text: assistantBuf });
      assistantBuf = '';
      runPendingRedraw();
    };

    const finishThinking = () => {
      if (!thinkingActive && !thinkingStreaming) return;
      if (thinkingActive) {
        thoughtStreamer.flush();
        thoughtGutter.flush();
      }
      const elapsedSec = thinkingStartTime > 0 ? ((Date.now() - thinkingStartTime) / 1000).toFixed(1) : '0.0';
      const teleStats = LiveTelemetryTracker.thoughtStats(thoughtTokens, thoughtLastAt - thoughtFirstAt);
      if (!thinkingActive) {
        // Folded: one quiet line instead of the whole reasoning.
        if (spacerBeforeText) process.stdout.write('\n');
        process.stdout.write(collapsedThoughtLine(`${t('status.thoughtFor', { sec: elapsedSec })}${teleStats}`, !!thoughtBuffer.trim(), process.stdout.columns || 80) + '\n');
        spacerBeforeText = true;
      } else {
        process.stdout.write('\n' + palette.faint(`  ╰ ${t('status.thoughtFor', { sec: elapsedSec })}${teleStats}`) + '\n');
        thoughtGutter.reset();
        spacerBeforeText = true;
      }
      transcript.push({ kind: 'thought', text: thoughtBuffer, sec: elapsedSec, stats: teleStats });
      gapBeforeTool = true;
      if (thoughtBuffer.trim()) pendingReasoning = { text: thoughtBuffer.trim(), sec: elapsedSec, stats: teleStats };
      thoughtBuffer = '';
      thoughtPrinted = 0;
      liveShown = 0;
      thinkingActive = false;
      thinkingStreaming = false;
      thinkingStartTime = 0;
      thoughtTokens = 0;
      thoughtFirstAt = thoughtLastAt = 0;
      runPendingRedraw();
    };

    /** Prints the header of the reasoning block (once) and what has not been written of it yet. */
    const showThought = () => {
      if (!thinkingActive) {
        process.stdout.write((spacerBeforeText ? '\n' : '') + palette.muted(`  ∴ ${t('status.thinkingLine')}`) + '\n');
        spacerBeforeText = false;
        thinkingActive = true;
      }
      if (thoughtBuffer.length > thoughtPrinted) {
        thoughtStreamer.push(thoughtBuffer.slice(thoughtPrinted));
        thoughtPrinted = thoughtBuffer.length;
      }
    };

    /**
     * The newest words of the reasoning on one line while it is folded: half the width of the
     * screen, the oldest words fading out on the left, an ellipsis at the end. The text flows
     * in a few characters at a time (faster the further it is behind) instead of jumping with
     * every chunk the model sends.
     */
    const liveThought = (): string => {
      if (!thinkingStreaming || thinkingActive) return '';
      const text = thoughtBuffer.replace(/\s+/g, ' ').trimStart();
      const now = Date.now();
      const lag = text.length - liveShown;
      if (lag > 0) liveShown = Math.min(text.length, liveShown + Math.max(1, Math.ceil((now - liveAt) * Math.max(0.12, lag / 220))));
      else liveShown = text.length;
      liveAt = now;
      const cols = process.stdout.columns || 80;
      const hint = `  (${t('view.expandThought')})`;
      const width = Math.max(16, Math.min(Math.floor(cols / 2) - 2, cols - 8 - displayWidth(hint)));
      const tail = Array.from(tailWidth(text.slice(0, liveShown), width));
      if (tail.length === 0) return '';
      const third = Math.ceil(tail.length / 3);
      const old = tail.slice(0, third).join('');
      const mid = tail.slice(third, third * 2).join('');
      const fresh = tail.slice(third * 2).join('');
      return '  ' + palette.faint('∴') + ' ' + palette.faint(old) + palette.muted(mid) + palette.text(fresh) + palette.faint('…' + hint);
    };

    /** ctrl+p / ctrl+o: fold or unfold the reasoning / the tool output of the whole chat, also what is already above. */
    const toggleView = (kind: 'thinking' | 'output') => {
      if (kind === 'thinking') thinkingExpanded = !thinkingExpanded;
      else outputExpanded = !outputExpanded;
      composer.refresh();
      if (safeToRedraw()) {
        redraw();
        // A thought that is being written goes on in full from its beginning.
        if (thinkingExpanded && thinkingStreaming) showThought();
      } else {
        pendingRedraw = true;
      }
    };

    // What was running before this turn: a task the user started earlier is theirs to keep.
    const runningBeforeTurn = new Set(bg.running().map((task) => task.id));

    const stopGeneration = (reason?: string) => {
      if (aborted) return;
      aborted = true;
      abortController.abort();
      if (spinnerActive) {
        s.stop();
        spinnerActive = false;
      }
      telemetry.reset();
      thoughtStreamer.reset();
      finishThinking();
      streamer.finish();
      endText();
      if (reason) {
        console.log(renderNotice('warn', reason));
        console.log();
      } else {
        console.log(renderNotice('warn', isConnecting ? t('stop.connection') : t('stop.stopped')));
        console.log();
      }
      // A stop is a stop: the background tasks this turn started go with it, and it says what is
      // still running instead of leaving the user to find out with /tasks.
      const started = bg.running().filter((task) => !runningBeforeTurn.has(task.id));
      if (started.length > 0) {
        void Promise.all(started.map((task) => bg.stop(task.id).catch(() => null))).then(() => composer.refresh());
        console.log(renderNotice('info', t('stop.bgStopped', { n: started.length })));
      }
      const remaining = bg.running().filter((task) => runningBeforeTurn.has(task.id)).map((task) => task.id);
      if (remaining.length > 0) console.log(renderNotice('info', t('stop.bgRemain', { list: remaining.join(', ') })));
      const subStop = subagents.stop('all');
      if (subStop.stopped.length > 0) {
        console.log(renderNotice('info', `Stopped ${subStop.stopped.length} subagent(s).`));
      }
      if (started.length > 0 || remaining.length > 0 || subStop.stopped.length > 0) console.log();
    };

    const onSigInt = () => {
      stopGeneration();
    };

    // The input line at the bottom while the agent works: what is typed there is queued and
    // reaches the model at its next step (see TurnComposer).
    // The working line (time and tokens) stays above the frame for the whole turn.
    let statusLabel = t('status.waiting');
    let statusFrame = 0;
    const statusStartedAt = Date.now();
    // The last time the model or a tool said anything. A minute of silence is not a freeze any more:
    // the working line says so, and the request is given up by the watchdog at five.
    let lastActivityAt = Date.now();
    // Only silence while the model owes an answer: a long command that prints nothing is not a freeze.
    const silentNow = () => Date.now() - lastActivityAt > 60_000 && statusLabel === t('status.waiting');
    const statusLine = () => {
      const sc = subagents.counts();
      const subMeta = sc.running + sc.queued > 0 ? `${sc.running + sc.queued} subagent(s)` : '';
      const meta = [liveTokens(), subMeta].filter(Boolean).join(' · ');
      return renderStatusLine({
        label: silentNow() ? t('status.silent') : statusLabel,
        elapsedMs: Date.now() - statusStartedAt,
        meta,
        frame: statusFrame++,
        columns: columnsOf(process.stdout.columns),
      });
    };
    const composer = new TurnComposer(process.stdout, () => {
      const ctx = currentContext();
      const used = ctx.inUse;
      const git = GitStatusCache.getStatus();
      return {
        mode: resolveMode(planMode, !!config.autoApprove, !!config.autoApproveAll),
        model: modelLabel(config),
        orchestra: { enabled: !!config.orchestra?.enabled || isSwarmTurn, workerModel: isSwarmTurn && !config.orchestra?.enabled ? config.model : config.orchestra?.workerModel },
        subagents: subagents.counts(),
        cwd: process.cwd(),
        branch: git?.branch,
        dirty: git?.isDirty,
        contextPercent: Math.min(100, Math.round((used / (config.maxContextTokens || getModelContextLimit(config.model))) * 100)),
        cost: sessionCost.total,
        costState: sessionCost.state(),
        background: bgSummary(),
      };
    }, undefined, statusLine);
    composer.subagents = () => renderLiveSubagentsDock(subagents.list(), columnsOf(process.stdout.columns), statusFrame);
    // A task started or ended during the turn: the frame shows the new count.
    const onBgChange = () => composer.refresh();
    bg.on('change', onBgChange);
    subagents.on('change', onBgChange);
    composer.live = liveThought;
    // The commands of the project (.devx/commands) are offered too; they are read in the background.
    let customCommandItems: Array<{ cmd: string; desc: string }> = [];
    CustomCommandManager.listCommands()
      .then((list) => { customCommandItems = list.map((c) => ({ cmd: c.cmd, desc: `(custom) ${c.desc}` })); })
      .catch(() => undefined);
    // The list of commands under the line, and what a command typed while the agent works does.
    composer.commands = () => [...PROMPT_COMMANDS, ...customCommandItems];
    let liveCommand = null as Promise<void> | null;
    composer.onCommand = (text) => {
      const parts = text.split(' ');
      const cmd = parts[0];
      if (LIVE_COMMANDS.has(cmd)) {
        // Shown and used at once: the typing line and the spinner step aside, the agent's output waits
        // (see `liveCommand` in the event loop), the panel draws where the frame was.
        const run = exclusiveUi(async () => {
          const resume = pauseSpinners();
          try {
            await runInfoCommand(cmd, parts, text);
          } catch (err: any) {
            console.log(renderNotice('error', `${cmd}: ${err?.message ?? err}`));
          } finally {
            process.stdin.resume();
            resume();
          }
        });
        liveCommand = run.finally(() => { if (liveCommand === tracked) liveCommand = null; });
        const tracked = liveCommand;
        return true;
      }
      if (KNOWN_COMMANDS.includes(cmd) || customCommandItems.some((c) => c.cmd === cmd)) {
        pendingCommands.push(text);
        console.log(renderNotice('info', `${cmd} · runs when the agent is done`));
        return true;
      }
      return false;
    };
    composer.onToggle = toggleView;
    // Enter on an empty line with a message waiting: the answer is stopped and the message starts the next turn at once.
    let sendQueuedNow = false;
    composer.onSendNow = () => {
      sendQueuedNow = true;
      stopGeneration(t('composer.sendingNow'));
    };
    const releasePauseHook = registerPauseHook(() => {
      composer.suspend();
      return () => composer.resume();
    });

    const onRawData = (data: Buffer | string) => {
      let text = (Buffer.isBuffer(data) ? data : Buffer.from(String(data))).toString('utf8');
      // Focus reports: ESC [ I (got the focus) and ESC [ O (lost it). They are not keys.
      if (text.includes('\x1b[I') || text.includes('\x1b[O')) {
        setTerminalFocused(text.lastIndexOf('\x1b[I') > text.lastIndexOf('\x1b[O'));
        text = text.replace(/\x1b\[[IO]/g, '');
        if (!text) return;
      }
      // Ctrl+C is 0x03, or `CSI 99;5u` while the extended keyboard modes are on.
      if (text.includes('\x03') || splitKeys(text).some((k) => normalizeKey(k) === '\x03')) {
        // A panel (/settings, /btw) owns the keyboard while it is open: Ctrl+C there is the panel's.
        if (!composer.isSuspended) stopGeneration();
        return;
      }
      // Esc stops the answer and whatever it started (a command that runs), like Ctrl+C. Not while a
      // card has the keyboard: there Esc answers the card. Esc is taken as the first key of the
      // chunk, not only when it comes alone: with key repeat, a slow link or a batched input it
      // arrives together with other keys, and the stop used to be lost exactly then. An Alt+key
      // (ESC and the character in one chunk) is not a stop.
      if (!composer.isSuspended) {
        const keys = splitKeys(text);
        if (isEscapeChunk(keys)) {
          stopGeneration();
          return;
        }
      }
      composer.handleData(text);
    };
    const onResize = () => composer.onResize();

    /** What a queued message becomes in the conversation: its @files and images are attached like in a normal prompt. */
    const queuedToMessage = async (text: string, fromPhone = false): Promise<Message> => {
      const resolved = await resolveAtMentions(text, mentionOptions(fromPhone));
      let content = resolved.text;
      if (resolved.attachments.length > 0) {
        const blocks = resolved.attachments.map(a => `[Attached file: ${a.path}]\n\`\`\`\n${a.content}\n\`\`\``).join('\n\n');
        content = `${resolved.text}\n\n--- Attached Files ---\n${blocks}`;
      }
      return { role: 'user', content, images: resolved.images.length > 0 ? resolved.images : undefined };
    };

    /**
     * A window too small for the frame (the composer refuses to start): the keyboard stays with the
     * terminal. It echoes what is typed and hands over one line per Enter, and that line is queued
     * for the model — keys are not taken over blindly and nothing typed here is lost.
     */
    let lineBuffer = '';
    const onLineData = (data: Buffer | string) => {
      const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
      // Ctrl+C and Esc are the stop even here; the rest of that line is not worth sending.
      if (text.includes('\x03') || text.includes('\x1b')) {
        lineBuffer = '';
        stopGeneration();
        return;
      }
      const split = splitTypedLines(lineBuffer + text);
      lineBuffer = split.rest;
      for (const line of split.lines) {
        composer.enqueue(line);
        // The frame that would show the queue is not there: the confirmation is a line of its own.
        console.log(renderNotice('info', t('composer.queuedLine', { text: line })));
      }
    };

    activeAbortHandler = stopGeneration;
    link.onStop = () => stopGeneration();
    process.on('SIGINT', onSigInt);
    let framedPrompt = false;
    if (process.stdin.isTTY) {
      try {
        process.stdin.resume();
        // The frame is started before raw mode goes on: a composer that cannot start must not leave
        // the keyboard in raw mode with nobody reading it.
        framedPrompt = config.ui?.typeAhead !== false && composer.start();
        if (framedPrompt) {
          process.stdin.setRawMode(true);
          process.stdin.on('data', onRawData);
          process.stdout.on('resize', onResize);
          uiSpinner?.mute(true);
          process.stdout.write('\x1b[?1004h');   // the terminal tells when it loses or gets the focus
          setFocusTracking(true);                 // approval cards and questions notify when it is not in front
        } else {
          // The working line would be redrawn over the line the user is typing in the terminal's own
          // mode, so it gives way; the tool output and the notices still say what is happening.
          uiSpinner?.mute(true);
          process.stdin.on('data', onLineData);
          if (!smallWindowWarned) {
            smallWindowWarned = true;
            console.log(renderNotice('info', t('frame.small')));
            console.log();
          }
        }
      } catch {}
    }

    s.start(t('status.waiting'));
    spinnerActive = true;

    const turnStartTime = Date.now();
    let toolsExecutedCount = 0;

    try {
      const isExternalTurn = isExternalAgentProvider(config.provider);
      let externalAssistantAccum = '';
      if (isExternalTurn && (!externalSession || externalSession.providerId !== config.provider)) {
        closeExternalSession();
        externalSession = new ExternalAgentSession({
          providerId: config.provider,
          cwd: process.cwd(),
          autoApproveAll: !!config.autoApproveAll,
          onPermission: async (req) => {
            if (config.autoApproveAll || config.autoApprove) return 'allow_once';
            const ok = await guard.askUser(req.kind || 'bash', { command: req.detail || req.title });
            return ok ? 'allow_once' : 'reject_once';
          },
        });
      }
      const turnStream = isExternalTurn
        ? externalSession!.runTurn(cleanAnswer, {
            signal: abortController.signal,
            model: config.model,
            effort: config.effortOverride || undefined,
            mode: planMode ? 'plan' : config.autoApprove ? 'auto' : 'default',
          })
        : agent.run(abortController.signal, {
            takePending: async () => Promise.all([
              ...composer.takeQueued().map((text) => queuedToMessage(text)),
              ...link.takeAll().map((text) => queuedToMessage(text, true)),
            ]),
            hasPending: () => composer.hasQueued() || link.hasPending(),
            takeNotes: () => [bg.takeNotes(), subagents.takeNotes()].filter(Boolean).join('\n\n'),
            hasNotes: () => bg.hasNotes() || subagents.hasNotes(),
            phaseController: planExec ?? undefined,
          });
      for await (const event of turnStream) {
        if (isExternalTurn && event.type === 'text_delta') {
          externalAssistantAccum += event.delta;
        }
        // A panel the user opened (a command typed meanwhile) keeps the screen until it is closed.
        while (liveCommand) await liveCommand.catch(() => undefined);
        lastActivityAt = Date.now();
        // The side panel (/btw) is told what the main agent did, so its answers stay right.
        if (event.type === 'text_delta') {
          btwText += event.delta;
        } else {
          flushBtwText();
          if (event.type === 'tool_start') btwFeed.record('tool_start', `${event.name} ${event.actionDesc}`, event.id);
          else if (event.type === 'tool_end') btwFeed.record('tool_end', `${event.name} ${event.result}`, event.id);
          else if (event.type === 'user_message') btwFeed.record('user', event.content);
          else if (event.type === 'error') btwFeed.record('error', event.message);
        }
        link.agentEvent(event);
        // A step of the turn is over: what the chat has now goes to disk, without writing it again.
        if (event.type === 'user_message' || event.type === 'tool_end' || event.type === 'usage' || event.type === 'system') {
          captureSessionStep?.();
        }
        if (aborted) {
          // The request that was cancelled is still billed by the provider: its estimate counts.
          if (event.type === 'usage') {
            sessionCost.add(event.usage);
            turnInputTokens += event.usage.promptTokens || 0;
          }
          break;
        }
        if (event.type === 'reasoning_delta') {
          isConnecting = false;
          telemetry.setPhase('thinking');
          statusLabel = t('status.thinking');
          telemetry.recordTokens(telemetry.estimateTokensFromText(event.delta));
          requestOutEstimate += telemetry.estimateTokensFromText(event.delta);
          if (spinnerActive) {
            s.stop();
            spinnerActive = false;
          }
          if (!thinkingStreaming) {
            thinkingStreaming = true;
            thinkingStartTime = Date.now();
            thoughtTokens = 0;
            thoughtFirstAt = thinkingStartTime;
            thoughtBuffer = '';
            thoughtPrinted = 0;
            liveShown = 0;
            liveAt = Date.now();
          }
          thoughtBuffer += event.delta;
          thoughtTokens += telemetry.estimateTokensFromText(event.delta);
          thoughtLastAt = Date.now();
          if (thinkingExpanded) showThought();
        } else if (event.type === 'text_delta') {
          isConnecting = false;
          telemetry.setPhase('generating');
          statusLabel = t('status.writing');
          telemetry.recordTokens(telemetry.estimateTokensFromText(event.delta));
          requestOutEstimate += telemetry.estimateTokensFromText(event.delta);
          if (spinnerActive) {
            s.stop();
            spinnerActive = false;
          }
      finishThinking();
          if (!textActive) {
            textActive = true;
            if (spacerBeforeText) process.stdout.write('\n');
            spacerBeforeText = false;
            assistantGutter.reset();
          }
          assistantBuf += event.delta;
          gapBeforeTool = false;
          streamer.push(event.delta);
        } else if (event.type === 'text') {
          isConnecting = false;
          if (spinnerActive) {
            s.stop();
            spinnerActive = false;
          }
      finishThinking();
          if (!textActive) {
            if (spacerBeforeText) console.log();
            spacerBeforeText = false;
            assistantGutter.reset();
            assistantGutter.write(renderMarkdown(event.content) + '\n');
            console.log();
            transcript.push({ kind: 'assistant', text: event.content });
          }
        } else if (event.type === 'tool_generating') {
          isConnecting = false;
          telemetry.setPhase('tool');
          const label = formatToolGeneratingLabel(event.name, event.targetHint);
          statusLabel = label;
          // The model has started on a tool call: its text is complete. (A long write can take minutes, and
          // ctrl+p / ctrl+o must work meanwhile: they wait only for a text that is still being written.)
          if (textActive) {
            streamer.finish();
            endText();
          }
          if (!spinnerActive) {
            streamer.finish();
      finishThinking();
            s.start(label);
            spinnerActive = true;
          } else {
            s.message(label);
          }
          // The arguments written so far (about 3 bytes per token), on top of the text before them.
          toolArgsEstimate = Math.max(toolArgsEstimate, Math.round(event.bytes / 3));
        } else if (event.type === 'user_message') {
          // The message typed during the work reached the model: show it in the chat like any prompt.
          if (spinnerActive) {
            s.stop();
            spinnerActive = false;
          }
      finishThinking();
          streamer.finish();
          endText();
          statusLabel = t('status.waiting');
          const typed = event.content.split('\n\n--- Attached Files ---')[0];
          transcript.push({ kind: 'user', text: typed });
          console.log();
          console.log(renderUserEcho(typed, process.stdout.columns || 80).join('\n'));
          console.log();
          s.start(t('status.waiting'));
          spinnerActive = true;
        } else if (event.type === 'tool_start') {
          attachReasoning();
          isConnecting = false;
          telemetry.reset();
          statusLabel = event.actionDesc || event.name;
          // A question to the user takes over the keyboard: the typing line steps aside.
          if (event.name === 'ask_questions') composer.suspend();
          if (spinnerActive) {
            s.stop();
            spinnerActive = false;
          }
          streamer.finish();
      finishThinking();
          endText();
          if (gapBeforeTool) console.log();
          gapBeforeTool = false;
          transcript.push({ kind: 'tool', name: event.name, desc: event.actionDesc || event.name });
          console.log(renderToolLine(event.actionDesc, process.stdout.columns || 80, outputExpanded));
          assistantGutter.reset();
          if (event.name !== 'ask_questions' && event.name !== 'todo_list') {
            s.start(t('status.running'));
            spinnerActive = true;
          }
        } else if (event.type === 'tool_end') {
          for (let i = transcript.length - 1; i >= 0; i--) {
            const it = transcript[i];
            if (it.kind === 'tool' && it.result === undefined) { it.result = event.result || ''; break; }
          }
          if (event.name === 'ask_questions') composer.resume();
          statusLabel = t('status.waiting');
          composer.refresh();
          toolsExecutedCount++;
          GitStatusCache.invalidate();
          if (spinnerActive) {
            s.stop();
            spinnerActive = false;
          }
          if (event.result) renderCleanToolResult(event.name, event.result);
          spacerBeforeText = true;
        } else if (event.type === 'usage') {
          attachReasoning();
          sessionCost.add(event.usage);
          // The cost limit: a warning at 80%, the task is stopped at 100%.
          const limit = costLimit();
          if (limit > 0 && !aborted) {
            if (sessionCost.total >= limit) {
              stopGeneration(t('cost.stopped', { limit: formatCost(limit) }));
            } else if (!costWarned && sessionCost.total >= limit * 0.8) {
              costWarned = true;
              console.log(renderNotice('warn', t('cost.warn', { spent: formatCost(sessionCost.total), limit: formatCost(limit) })));
            }
          }
          composer.refresh();
          if (typeof event.usage.cost === 'number') {
            turnCost.priced = (turnCost.priced ?? 0) + 1;
            if (event.usage.costSource === 'estimated') turnCost.estimated = true;
          } else {
            turnCost.unpriced = (turnCost.unpriced ?? 0) + 1;
          }
          turnOutputTokens += event.usage.completionTokens || 0;
          turnInputTokens += event.usage.promptTokens || 0;
          requestOutEstimate = 0;
          toolArgsEstimate = 0;
        } else if (event.type === 'reconnecting') {
          statusLabel = t('status.reconnecting');
          telemetry.reset();
          if (spinnerActive) {
            s.stop();
            spinnerActive = false;
          }
          if (thinkingActive || thinkingStreaming) {
      finishThinking();
          }
          endText();
          streamer.reset();

          console.log(renderNotice('warn', t('conn.unstable', { reason: event.reason })));
          s.start(t('conn.reconnecting', {
            attempt: event.attempt,
            max: event.maxAttempts,
            delay: (event.delayMs / 1000).toFixed(1),
          }));
          spinnerActive = true;
        } else if (event.type === 'reconnected') {
          statusLabel = t('status.waiting');
          if (spinnerActive) {
            s.stop();
            spinnerActive = false;
          }
          console.log(renderNotice('ok', t('conn.restored')));
          s.start(t('status.waiting'));
          spinnerActive = true;
        } else if (event.type === 'error') {
          if (spinnerActive) { s.stop(); spinnerActive = false; }
      finishThinking();
          streamer.finish();
          console.log(renderNotice('error', event.message));
        } else if (event.type === 'system') {
          if (spinnerActive) { s.stop(); spinnerActive = false; }
          console.log(renderNotice('info', event.message));
        } else if (event.type === 'background_note') {
          // A background task ended or printed what the agent asked to hear about.
          if (spinnerActive) { s.stop(); spinnerActive = false; }
      finishThinking();
          streamer.finish();
          endText();
          const cleanNote = event.content.startsWith(SUBAGENT_NOTE_MARK)
            ? event.content.slice(SUBAGENT_NOTE_MARK.length).trim()
            : event.content;
          const rows = noteRows(cleanNote);
          transcript.push({ kind: 'raw', rows: rows.map((r) => renderNotice('info', r)) });
          for (const row of rows) console.log(renderNotice('info', row));
          s.start(t('status.waiting'));
          spinnerActive = true;
        }
      }
      if (isExternalTurn && externalAssistantAccum.trim()) {
        history.addMessage({ role: 'assistant', content: externalAssistantAccum });
      }
      finishThinking();
      streamer.finish();
      if (spinnerActive) {
        s.stop();
        spinnerActive = false;
      }
      endText();

      // Hand the bottom of the screen back. Whatever was typed but not sent waits in the next prompt;
      // a message that arrived too late for the agent starts the next turn by itself.
      bg.off('change', onBgChange);
      subagents.off('change', onBgChange);
      activeTurnGuard = null;
      if (isSwarmTurn) {
        subagents.setSwarmTurn(false);
        void buildMainPrompt(planMode).then((p) => history.updateSystemPrompt(p)).catch(() => null);
      }
      const turnSubagents = subagents.list().slice(subagentsCountBeforeTurn);
      if (turnSubagents.length > 0) {
        transcript.push({ kind: 'swarm', subagents: turnSubagents });
      }
      const leftover = composer.stop();
      if (leftover.queued.length > 0) {
        if (aborted && sendQueuedNow) {
          autoTriggerPrompt = leftover.queued.join('\n');
          if (leftover.draft) currentDraft = leftover.draft;
        } else if (aborted) currentDraft = [...leftover.queued, leftover.draft].filter(Boolean).join(' ');
        else autoTriggerPrompt = leftover.queued.join('\n');
      } else if (leftover.draft) {
        currentDraft = leftover.draft;
      }

      attachReasoning();
      const turnElapsedMs = Date.now() - turnStartTime;
      link.onStop = null;
      if (!aborted) {
        const summaryRow = renderTurnSummary({
          ms: turnElapsedMs,
          tools: toolsExecutedCount,
          outputTokens: turnOutputTokens,
          inputTokens: turnInputTokens,
          cost: sessionCost.total - costAtTurnStart,
          costState: turnCost
        });
        console.log(summaryRow);
        console.log();
        transcript.push({ kind: 'raw', rows: [summaryRow] });
      }
      const shouldNotify = (turnElapsedMs >= 15000) || (toolsExecutedCount > 0) || (planMode && lastPlanReady !== null);
      if (!aborted) {
        const secs = Math.round(turnElapsedMs / 1000);
        const lastReply = [...history.getMessages()].reverse().find((m) => m.role === 'assistant' && m.content && m.content.trim());
        const preview = notificationBody(lastReply?.content ?? '');
        const heading = windowTitle || BASE_TITLE;
        if (isTermux()) {
          if (shouldNotify) notifyDevice(heading, preview || `Task completed in ${secs}s!`);
        } else if (!isTerminalFocused()) {
          // The terminal is not in front: a notification with the start of the answer.
          if (sendDesktopNotification(heading, preview || `Task completed in ${secs}s`) === 'none' && shouldNotify) notifyDevice(heading, preview || `Task completed in ${secs}s!`);
        } else if (shouldNotify) {
          notifyDevice(heading, `Task completed in ${secs}s!`);
        }
      }

      // Auto-save session
      await sessionManager.save(history.getMessages(), sessionCost.total, config.model, planMode, sessionCost.estimated);
      // The phones that look at this chat are told the turn is over, after it is saved.
      link.turnEnd({ ms: turnElapsedMs, tools: toolsExecutedCount, cost: sessionCost.total - costAtTurnStart, aborted, failed: null });

      // The first exchange names the chat. It runs in the background and never holds the prompt back.
      if (!aborted && !sessionManager.hasGeneratedTitle && titleAttempts < 2) {
        titleAttempts++;
        const msgs = history.getMessages();
        const firstUser = msgs.find((m) => m.role === 'user')?.content ?? '';
        const reply = [...msgs].reverse().find((m) => m.role === 'assistant' && m.content && m.content.trim())?.content ?? '';
        if (firstUser.trim() && reply.trim()) {
          const forSession = sessionManager.getSession().id;
          void (async () => {
            try {
              const title = await generateChatTitle(sideProvider(), firstUser.split('\n\n--- Attached Files ---')[0], reply);
              // The user may have started another chat meanwhile.
              if (!title || sessionManager.getSession().id !== forSession) return;
              sessionManager.setTitle(title);
              setWindowTitle(title);
              await sessionManager.save(history.getMessages(), sessionCost.total, config.model, planMode, sessionCost.estimated);
            } catch {}
          })();
        }
      }

      // Check if plan was finalized in PLAN mode
      if (planMode && !aborted) {
        const lastMsg = history.getMessages().slice(-1)[0];
        const hasPlanReadyTool = lastPlanReady !== null;
        const hasPlanText = lastMsg && lastMsg.role === 'assistant' && (
          lastMsg.content.includes('Цель и архитектурный обзор') ||
          lastMsg.content.includes('Goal and architecture') ||
          lastMsg.content.includes('Step-by-step changes') ||
          lastMsg.content.includes('Пошаговый список изменений') ||
          lastMsg.content.includes('FINAL PLAN') ||
          lastMsg.content.includes('План готов') ||
          lastMsg.content.includes('Архитектурный план') ||
          lastMsg.content.includes('план готов')
        );

        if (hasPlanReadyTool || hasPlanText) {
          const approvedPlan = lastPlanReady ? { summary: lastPlanReady.summary, files: lastPlanReady.files, steps: lastPlanReady.steps } : (hasPlanText && lastMsg ? lastMsg.content : null);
          resetPlanReady();
          console.log();
          const choice = await askPlanDecision();

          if (choice === 'go' || choice === 'compact') {
            planMode = false;
            // The approved plan is kept in the project: it survives /clear and a restart.
            if (approvedPlan) await savePlanFile(process.cwd(), approvedPlan).catch(() => null);
            // "Go and compact": compactContext() clears cachedRepoMap and refreshes the system prompt itself.
            if (choice === 'compact') {
              const planText = typeof approvedPlan === 'string' ? approvedPlan : approvedPlan ? planToMarkdown(approvedPlan) : '';
              await compactContext(planText ? `APPROVED PLAN (carry it out):\n${planText}` : undefined);
            } else {
              const newSys = await buildMainPrompt(false);
              history.updateSystemPrompt(newSys);
            }
            log.success(t('plan.started'));
            currentDraft = '';
            autoTriggerPrompt = 'Go!';
            continue;
          } else {
            log.info(t('plan.editHint'));
            currentDraft = '';
            continue;
          }
        }
      }
    } catch (err: any) {
      finishThinking();
      streamer.finish();
      if (spinnerActive) {
        s.stop();
        spinnerActive = false;
      }
      if (!aborted && err.name !== 'AbortError' && !err.message?.includes('aborted')) {
        console.log(renderNotice('error', err.message));
      }
    } finally {
      flushBtwText();
      btwFeed.endTurn();
      bg.off('change', onBgChange);
      const unsent = composer.stop();
      if (process.stdout.isTTY) process.stdout.write('\x1b[?1004l');
      setFocusTracking(false);
      releasePauseHook();
      process.stdout.removeListener('resize', onResize);
      if (!currentDraft && (unsent.draft || unsent.queued.length > 0)) {
        currentDraft = [...unsent.queued, unsent.draft].filter(Boolean).join(' ');
      }
      globalSnapshotManager.finishTurn();
      activeAbortHandler = null;
      process.removeListener('SIGINT', onSigInt);
      if (process.stdin.isTTY) {
        process.stdin.removeListener('data', onRawData);
        process.stdin.removeListener('data', onLineData);
        if (framedPrompt) process.stdin.setRawMode(false);
      }
    }
  }

  MCPManager.getInstance().stopAll();
  // The cards leave stdin resumed; nothing else keeps devx alive after the main loop, so end it here.
  if (process.stdin.isTTY) {
    try { process.stdin.setRawMode(false); } catch {}
  }
  process.stdin.pause();
  process.exit(0);
}

process.on('exit', () => {
  try {
    MCPManager.getInstance().stopAll();
  } catch {}
});

main().catch((err) => reportRuntimeError(err, activeAbortHandler));
