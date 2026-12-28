import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const ACP_PROVIDER_PREFIX = 'acp:';

export type ExternalAgentProtocol = 'acp' | 'codex-app-server';

export interface ExternalAgentSpec {
  id: string;
  name: string;
  protocol: ExternalAgentProtocol;
  command: string;
  args: string[];
  loginHint: string;
  installHint: string;
}

export interface ExternalAgentStatus {
  id: string;
  name: string;
  protocol: ExternalAgentProtocol;
  command: string;
  binaryPath: string | null;
  installed: boolean;
  loginHint: string;
  installHint: string;
}

export interface ExternalAgentModel {
  id: string;
  name: string;
  context: number | null;
  effort: {
    supported: boolean;
    levels: string[];
    alwaysOn: boolean;
  };
}

export interface ExternalAgentQuotaBucket {
  id: string;
  window: string;
  label: string;
  remainingPercent: number;
  resetTime?: string;
}

export interface ExternalAgentQuotaGroup {
  name: string;
  models?: string;
  buckets: ExternalAgentQuotaBucket[];
}

export interface ExternalAgentUsage {
  providerId: string;
  groups: ExternalAgentQuotaGroup[];
  fetchedAt: number;
  error?: string;
}

export const EXTERNAL_AGENTS: ReadonlyArray<ExternalAgentSpec> = [
  {
    id: 'acp:antigravity',
    name: 'Antigravity',
    protocol: 'acp',
    command: 'agy',
    args: ['acp'],
    loginHint: 'agy login',
    installHint: 'Установите Antigravity CLI (agy)',
  },
  {
    id: 'acp:codex',
    name: 'ChatGPT (Codex)',
    protocol: 'codex-app-server',
    command: 'codex',
    args: ['app-server', '--listen', 'stdio://'],
    loginHint: 'codex login',
    installHint: 'npm i -g @openai/codex && codex login',
  },
  {
    id: 'acp:gemini',
    name: 'Gemini CLI',
    protocol: 'acp',
    command: 'gemini',
    args: ['--acp'],
    loginHint: 'gemini',
    installHint: 'npm i -g @google/gemini-cli',
  },
  {
    id: 'acp:claude',
    name: 'Claude Code',
    protocol: 'acp',
    command: 'claude-code-acp',
    args: [],
    loginHint: 'claude login',
    installHint: 'npm i -g @zed-industries/claude-code-acp',
  },
];

export function isExternalAgentProvider(id: string | undefined | null): boolean {
  return typeof id === 'string' && id.startsWith(ACP_PROVIDER_PREFIX);
}

export function getExternalAgentSpec(id: string | undefined | null): ExternalAgentSpec | undefined {
  if (!id) return undefined;
  return EXTERNAL_AGENTS.find((a) => a.id === id);
}

function isExecutable(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform === 'win32') return true;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveBinary(cmd: string): string | null {
  if (!cmd || /[/\\]/.test(cmd)) {
    return isExecutable(cmd) ? cmd : null;
  }
  const dirs: string[] = [];
  if (process.env.PATH) {
    dirs.push(...process.env.PATH.split(path.delimiter).filter(Boolean));
  }
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    dirs.push(
      path.join(appData, 'npm'),
      path.join(home, '.local', 'bin'),
      path.join(home, '.cargo', 'bin'),
    );
  } else {
    dirs.push(
      path.join(home, '.local', 'bin'),
      path.join(home, '.npm-global', 'bin'),
      path.join(home, '.bun', 'bin'),
      '/usr/local/bin',
      '/opt/homebrew/bin',
    );
  }

  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  const seen = new Set<string>();
  for (const dir of dirs) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    for (const ext of exts) {
      const candidate = path.join(dir, cmd + ext);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

const DETECT_TTL_MS = 60_000;
let detectCache: { at: number; items: ExternalAgentStatus[] } | null = null;

export function detectExternalAgents(force = false): ExternalAgentStatus[] {
  const now = Date.now();
  if (!force && detectCache && now - detectCache.at < DETECT_TTL_MS) {
    return detectCache.items;
  }
  const items: ExternalAgentStatus[] = EXTERNAL_AGENTS.map((spec) => {
    const binaryPath = resolveBinary(spec.command);
    return {
      id: spec.id,
      name: spec.name,
      protocol: spec.protocol,
      command: spec.command,
      binaryPath,
      installed: binaryPath !== null,
      loginHint: spec.loginHint,
      installHint: spec.installHint,
    };
  });
  detectCache = { at: now, items };
  return items;
}

const EFFORT_ORDER = ['off', 'low', 'normal', 'high', 'xhigh', 'max'] as const;
const EFFORT_SUFFIX_RE = /-(none|off|low|medium|normal|high|xhigh|max)$/i;
const NAME_SUFFIX_RE = /\s*\((?:none|off|low|medium|normal|high|extra|xhigh|max)\)\s*$/i;

function normalizeEffortLevel(raw: string): string {
  const s = raw.toLowerCase();
  if (s === 'medium') return 'normal';
  if (s === 'none') return 'off';
  return s;
}

function inferAgyContext(modelId: string): number {
  const s = modelId.toLowerCase();
  if (s.includes('claude')) return 200_000;
  return 1_048_576;
}

/**
 * Parses `agy models` stdout (`<modelId>\t<Display Name>`) and deduplicates trailing
 * effort suffixes (`-low`, `-medium`, `-high`, `-xhigh`, `-max`) into clean base models
 * with `effort.levels`. Orchestrator models without suffixes remain standalone.
 */
export function parseAgyModelsOutput(stdout: string): ExternalAgentModel[] {
  const byBase = new Map<string, { id: string; name: string; levels: Set<string>; order: number }>();
  let order = 0;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^fetching\b/i.test(line)) continue;
    const parts = line.split('\t');
    const rawId = (parts[0] || '').trim();
    if (!rawId || /\s/.test(rawId)) continue;
    const rawName = (parts.slice(1).join(' ') || rawId).trim();

    const suffixMatch = EFFORT_SUFFIX_RE.exec(rawId);
    const level = suffixMatch ? normalizeEffortLevel(suffixMatch[1]) : null;
    const baseId = level ? rawId.slice(0, -suffixMatch![0].length) : rawId;
    const baseName = level ? rawName.replace(NAME_SUFFIX_RE, '').trim() || baseId : rawName;

    let entry = byBase.get(baseId);
    if (!entry) {
      entry = { id: baseId, name: baseName, levels: new Set(), order: order++ };
      byBase.set(baseId, entry);
    }
    if (level) {
      entry.levels.add(level);
    }
  }

  return Array.from(byBase.values())
    .sort((a, b) => a.order - b.order)
    .map((entry) => {
      const levels = EFFORT_ORDER.filter((lvl) => entry.levels.has(lvl));
      const supported = levels.length > 0;
      return {
        id: entry.id,
        name: entry.name,
        context: inferAgyContext(entry.id),
        effort: {
          supported,
          levels,
          alwaysOn: supported,
        },
      };
    });
}

const STATIC_AGY_FALLBACK: ExternalAgentModel[] = [
  { id: 'gemini-4-neon', name: 'Gemini Neon', context: 1_048_576, effort: { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: true } },
  { id: 'gemini-4-carbon', name: 'Gemini Carbon', context: 1_048_576, effort: { supported: true, levels: ['low', 'normal', 'high'], alwaysOn: true } },
  { id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen', context: 1_048_576, effort: { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: true } },
];

const STATIC_CODEX_MODELS: ExternalAgentModel[] = [
  { id: 'gpt-5.3-codex', name: 'GPT-5.3 Codex', context: 400_000, effort: { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: false } },
  { id: 'gpt-5.2-codex', name: 'GPT-5.2 Codex', context: 400_000, effort: { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: false } },
  { id: 'gpt-5.1-codex', name: 'GPT-5.1 Codex', context: 400_000, effort: { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: false } },
  { id: 'gpt-5.1-codex-mini', name: 'GPT-5.1 Codex Mini', context: 400_000, effort: { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: false } },
  { id: 'o3', name: 'o3', context: 200_000, effort: { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: false } },
  { id: 'o4-mini', name: 'o4-mini', context: 200_000, effort: { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: false } },
];

const STATIC_GEMINI_MODELS: ExternalAgentModel[] = [
  { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', context: 1_048_576, effort: { supported: false, levels: [], alwaysOn: false } },
  { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', context: 1_048_576, effort: { supported: false, levels: [], alwaysOn: false } },
];

const STATIC_CLAUDE_MODELS: ExternalAgentModel[] = [
  { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', context: 200_000, effort: { supported: false, levels: [], alwaysOn: false } },
  { id: 'claude-opus-4-5', name: 'Claude Opus 4.5', context: 200_000, effort: { supported: false, levels: [], alwaysOn: false } },
];

const MODELS_TTL_MS = 60_000;
const modelsCache = new Map<string, { at: number; models: ExternalAgentModel[] }>();
const usageCache = new Map<string, { at: number; usage: ExternalAgentUsage }>();

function staticModelsFor(providerId: string): ExternalAgentModel[] {
  switch (providerId) {
    case 'acp:antigravity': return [];
    case 'acp:codex': return STATIC_CODEX_MODELS;
    case 'acp:gemini': return STATIC_GEMINI_MODELS;
    case 'acp:claude': return STATIC_CLAUDE_MODELS;
    default: return [];
  }
}

export function parseAgyUsageJson(stdout: string): ExternalAgentQuotaGroup[] {
  const trimmed = (stdout || '').trim();
  if (!trimmed) return [];
  let data: any;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return [];
  }
  const rawGroups = data?.command?.data?.groups;
  if (!Array.isArray(rawGroups)) return [];
  return rawGroups
    .filter((g: any) => g && typeof g.name === 'string')
    .map((g: any) => {
      const desc = typeof g.description === 'string'
        ? g.description.replace(/^Models within this group:\s*/i, '').trim()
        : undefined;
      const buckets: ExternalAgentQuotaBucket[] = (Array.isArray(g.buckets) ? g.buckets : []).map((b: any) => {
        const win = String(b?.window || '');
        const frac = Number(b?.remaining_fraction);
        const remainingPercent = Number.isFinite(frac)
          ? Math.max(0, Math.min(100, Math.round(frac * 100)))
          : 0;
        const label = win === '5h' ? '5h' : win === 'weekly' ? 'Weekly' : String(b?.name || win || 'Limit');
        return {
          id: String(b?.id || `${g.name}-${win}`),
          window: win,
          label,
          remainingPercent,
          ...(typeof b?.reset_time === 'string' && b.reset_time ? { resetTime: b.reset_time } : {}),
        };
      });
      return {
        name: g.name,
        ...(desc ? { models: desc } : {}),
        buckets,
      };
    });
}

export async function getExternalAgentUsage(providerId: string, force = false): Promise<ExternalAgentUsage> {
  const now = Date.now();
  const cached = usageCache.get(providerId);
  if (!force && cached && now - cached.at < MODELS_TTL_MS) {
    return cached.usage;
  }

  let usage: ExternalAgentUsage;
  if (providerId === 'acp:antigravity') {
    const bin = resolveBinary('agy') || 'agy';
    try {
      const { stdout } = await execFileAsync(bin, ['usage', '--json'], { timeout: 10_000, maxBuffer: 512 * 1024 });
      usage = {
        providerId,
        groups: parseAgyUsageJson(stdout),
        fetchedAt: now,
      };
    } catch (err: any) {
      usage = {
        providerId,
        groups: [],
        fetchedAt: now,
        error: err?.message ? String(err.message) : 'Failed to fetch usage',
      };
    }
  } else {
    usage = { providerId, groups: [], fetchedAt: now };
  }

  usageCache.set(providerId, { at: now, usage });
  return usage;
}

export async function listExternalAgentModels(providerId: string, force = false): Promise<ExternalAgentModel[]> {
  const now = Date.now();
  const cached = modelsCache.get(providerId);
  if (!force && cached && now - cached.at < MODELS_TTL_MS) {
    return cached.models;
  }

  let models: ExternalAgentModel[];
  if (providerId === 'acp:antigravity') {
    const bin = resolveBinary('agy') || 'agy';
    try {
      const { stdout } = await execFileAsync(bin, ['models'], { timeout: 8_000, maxBuffer: 512 * 1024 });
      models = parseAgyModelsOutput(stdout);
    } catch {
      models = [];
    }
  } else {
    models = staticModelsFor(providerId);
  }

  modelsCache.set(providerId, { at: now, models });
  return models;
}

export function externalAgentEffortCaps(
  providerId: string,
  modelId: string,
): { supported: boolean; levels: string[]; alwaysOn: boolean } {
  const cached = modelsCache.get(providerId)?.models;
  const fromCache = cached?.find((m) => m.id === modelId);
  if (fromCache) return { ...fromCache.effort, levels: [...fromCache.effort.levels] };

  const fromStatic = staticModelsFor(providerId).find((m) => m.id === modelId);
  if (fromStatic) return { ...fromStatic.effort, levels: [...fromStatic.effort.levels] };

  if (providerId === 'acp:antigravity') {
    if (modelId.includes('orchestrator')) {
      return { supported: false, levels: [], alwaysOn: false };
    }
    if (modelId.includes('claude')) {
      return { supported: true, levels: ['low', 'normal', 'high'], alwaysOn: true };
    }
    if (modelId.includes('carbon')) {
      return { supported: true, levels: ['low', 'normal', 'high'], alwaysOn: true };
    }
    return { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: true };
  }

  if (providerId === 'acp:codex') {
    return { supported: true, levels: ['low', 'normal', 'high', 'xhigh'], alwaysOn: false };
  }

  return { supported: false, levels: [], alwaysOn: false };
}
