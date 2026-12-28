import fsSync from 'fs';
import os from 'os';
import path from 'path';
import type { MCPServerConfig } from './types.js';
import {
  execFileSyncWinSafe,
  execFileWinSafe,
  resolveBinaryOnPath,
  splitCliArgs,
} from '../core/win-proc.js';

export type McpCatalogCategory = 'oauth' | 'dev' | 'local' | 'data';
export type McpAuthType = 'oauth' | 'token' | 'local';

export interface McpCatalogField {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  required?: boolean;
  prefix?: string;
}

export interface McpCatalogItem {
  id: string;
  name: string;
  description: string;
  category: McpCatalogCategory;
  authType: McpAuthType;
  requiresBin?: 'npx' | 'uvx' | 'node' | 'docker';
  config: MCPServerConfig;
  envFields?: McpCatalogField[];
  headerFields?: McpCatalogField[];
  /** Optional single positional arg field (e.g. filesystem path or postgres URL). */
  argField?: {
    label: string;
    placeholder: string;
    required?: boolean;
    defaultValue?: string;
  };
  /** Prompt sent to the DevX agent when the user clicks "Setup with Agent". */
  agentSetupPrompt?: string;
  /** Optional local setup hook run automatically on add/reconnect (e.g. install companion addon). */
  postInstall?: {
    command: string;
    args: string[];
    description: string;
  };
  docsUrl?: string;
}

export const MCP_CATALOG: McpCatalogItem[] = [
  // OAuth / Cloud
  {
    id: 'notion',
    name: 'Notion',
    description: 'Search, read, and edit Notion pages, databases, and comments via OAuth.',
    category: 'oauth',
    authType: 'oauth',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', 'mcp-remote', 'https://mcp.notion.com/mcp'] },
    docsUrl: 'https://developers.notion.com/docs/mcp',
  },
  {
    id: 'linear',
    name: 'Linear',
    description: 'Manage issues, projects, cycles, and team roadmaps in Linear via OAuth.',
    category: 'oauth',
    authType: 'oauth',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', 'mcp-remote', 'https://mcp.linear.app/mcp'] },
    docsUrl: 'https://linear.app/docs/mcp',
  },
  {
    id: 'figma',
    name: 'Figma',
    description: 'Inspect designs, layout trees, variables, and assets from Figma via OAuth.',
    category: 'oauth',
    authType: 'oauth',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', 'mcp-remote', 'https://mcp.figma.com/mcp'] },
    docsUrl: 'https://developers.figma.com',
  },
  {
    id: 'supabase',
    name: 'Supabase',
    description: 'Query databases, manage migrations, edge functions, and Supabase projects.',
    category: 'oauth',
    authType: 'oauth',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', 'mcp-remote', 'https://mcp.supabase.com/mcp'] },
    docsUrl: 'https://supabase.com/docs/guides/getting-started/mcp',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare Docs',
    description: 'Search up-to-date Cloudflare Workers, Pages, D1, and R2 documentation.',
    category: 'oauth',
    authType: 'oauth',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', 'mcp-remote', 'https://docs.mcp.cloudflare.com/mcp'] },
    docsUrl: 'https://developers.cloudflare.com/agents/model-context-protocol/',
  },
  {
    id: 'stripe',
    name: 'Stripe',
    description: 'Inspect customers, invoices, subscriptions, and products in Stripe via OAuth.',
    category: 'oauth',
    authType: 'oauth',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', 'mcp-remote', 'https://mcp.stripe.com'] },
    docsUrl: 'https://docs.stripe.com/mcp',
  },

  // Dev Tools / Token
  {
    id: 'github',
    name: 'GitHub',
    description: 'Repositories, pull requests, issues, code search, and GitHub Actions.',
    category: 'dev',
    authType: 'token',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] },
    envFields: [
      {
        key: 'GITHUB_PERSONAL_ACCESS_TOKEN',
        label: 'GitHub Personal Access Token',
        placeholder: 'ghp_…',
        secret: true,
        required: true,
        prefix: 'ghp_',
      },
    ],
    docsUrl: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'context7',
    name: 'Context7',
    description: 'Up-to-date library and framework documentation right inside your prompts.',
    category: 'dev',
    authType: 'local',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', '@upstash/context7-mcp'] },
    docsUrl: 'https://github.com/upstash/context7',
  },
  {
    id: 'brave-search',
    name: 'Brave Search',
    description: 'Web and local search powered by the Brave Search API.',
    category: 'dev',
    authType: 'token',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-brave-search'] },
    envFields: [
      {
        key: 'BRAVE_API_KEY',
        label: 'Brave Search API Key',
        placeholder: 'BSA…',
        secret: true,
        required: true,
        prefix: 'BSA',
      },
    ],
    docsUrl: 'https://brave.com/search/api/',
  },

  // Local & Creative
  {
    id: 'blender',
    name: 'Blender',
    description: 'Control Blender scenes, run Python scripts, inspect objects, and render 3D.',
    category: 'local',
    authType: 'local',
    requiresBin: 'uvx',
    config: { command: 'uvx', args: ['mcp-for-blender'] },
    postInstall: {
      command: 'uvx',
      args: ['mcp-for-blender', 'install-addon'],
      description: 'Install Blender MCP addon into detected Blender versions',
    },
    agentSetupPrompt:
      'Помоги настроить локальный MCP для Blender (mcp-for-blender). Проверь, установлен ли uvx и Blender, проверь/подскажи статус аддона Blender MCP и подключи сервер через mcp_manage.',
    docsUrl: 'https://github.com/ahujasid/blender-mcp',
  },
  {
    id: 'playwright',
    name: 'Playwright',
    description: 'Browser automation using accessibility trees for testing and workflows.',
    category: 'local',
    authType: 'local',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
    agentSetupPrompt:
      'Проверь, готов ли @playwright/mcp@latest (наличие npx и Chromium), и подключи его как MCP-сервер через mcp_manage.',
    docsUrl: 'https://github.com/microsoft/playwright-mcp',
  },
  {
    id: 'chrome-devtools',
    name: 'Chrome DevTools',
    description: 'Inspect console errors, network requests, DOM, and performance traces.',
    category: 'local',
    authType: 'local',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'] },
    docsUrl: 'https://github.com/ChromeDevTools/chrome-devtools-mcp',
  },
  {
    id: 'filesystem',
    name: 'Filesystem',
    description: 'Grant scoped MCP file access to a specific local directory.',
    category: 'local',
    authType: 'local',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem'] },
    argField: {
      label: 'Directory path',
      placeholder: process.platform === 'win32' ? 'C:\\Users\\You\\Documents' : '/home/user/Documents',
      required: true,
    },
    docsUrl: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    description: 'Read-only schema inspection and SQL queries against a PostgreSQL database.',
    category: 'data',
    authType: 'local',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-postgres'] },
    argField: {
      label: 'PostgreSQL connection URL',
      placeholder: 'postgresql://user:pass@localhost:5432/mydb',
      required: true,
    },
    agentSetupPrompt:
      'Помоги подключить PostgreSQL MCP (@modelcontextprotocol/server-postgres). Спроси у меня строку подключения или найди локальную БД и настрой сервер через mcp_manage.',
    docsUrl: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'memory',
    name: 'Knowledge Memory',
    description: 'Persistent knowledge-graph memory MCP server stored locally.',
    category: 'data',
    authType: 'local',
    requiresBin: 'npx',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
    docsUrl: 'https://github.com/modelcontextprotocol/servers',
  },
];

let cachedRuntimes: Record<string, boolean> | null = null;
let cachedRuntimesAt = 0;

function hasBinary(bin: string): boolean {
  if (resolveBinaryOnPath(bin)) return true;
  if (process.platform === 'win32' && bin === 'python3') {
    return Boolean(resolveBinaryOnPath('python'));
  }
  return false;
}

export function detectMcpRuntimes(force = false): Record<string, boolean> {
  if (!force && cachedRuntimes && Date.now() - cachedRuntimesAt < 30_000) {
    return cachedRuntimes;
  }
  const bins = ['npx', 'uvx', 'node', 'python3', 'docker', 'agy'];
  const result: Record<string, boolean> = {};
  for (const bin of bins) {
    result[bin] = hasBinary(bin);
  }
  cachedRuntimes = result;
  cachedRuntimesAt = Date.now();
  return result;
}

/**
 * Parses `agy mcp list` output:
 *   NAME      TYPE   STATUS   COMMAND/URL
 *   blender   stdio  enabled  /usr/bin/uvx mcp-for-blender
 *   notion    stdio  enabled  npx -y mcp-remote https://mcp.notion.com/mcp
 *   unityMCP  http   enabled  http://127.0.0.1:8080/mcp
 */
export function parseAntigravityMcpList(output: string): Record<string, MCPServerConfig> {
  const out: Record<string, MCPServerConfig> = {};
  const lines = output.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^NAME\s+TYPE\s+STATUS/i.test(line)) continue;
    if (/^no\s+mcp\s+servers/i.test(line)) continue;
    const m = line.match(/^(\S+)\s+(stdio|http|sse)\s+(enabled|disabled)\s+(.+)$/i);
    if (!m) continue;
    const [, name, type, status, target] = m;
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) continue;
    const disabled = status.toLowerCase() === 'disabled';
    if (type.toLowerCase() === 'http' || type.toLowerCase() === 'sse') {
      const url = target.trim();
      if (/^https?:\/\//i.test(url)) {
        out[name] = { url, ...(disabled ? { disabled: true } : {}) };
      }
      continue;
    }
    const parts = splitCliArgs(target.trim());
    if (parts.length === 0) continue;
    const [command, ...args] = parts;
    out[name] = {
      command,
      ...(args.length > 0 ? { args } : {}),
      ...(disabled ? { disabled: true } : {}),
    };
  }
  return out;
}

export function readAntigravityServers(): Record<string, MCPServerConfig> {
  try {
    const out = execFileSyncWinSafe('agy', ['mcp', 'list'], {
      encoding: 'utf8',
      timeout: 3000,
    });
    return parseAntigravityMcpList(out);
  } catch {
    return {};
  }
}

export function parseOpenCodeMcpConfig(raw: any): Record<string, MCPServerConfig> {
  const out: Record<string, MCPServerConfig> = {};
  const mcp = raw?.mcp;
  if (!mcp || typeof mcp !== 'object') return out;
  for (const [name, entry] of Object.entries<any>(mcp)) {
    if (!entry || typeof entry !== 'object') continue;
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) continue;
    const disabled = entry.enabled === false;
    if (entry.type === 'remote' && typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url)) {
      const headers =
        entry.headers && typeof entry.headers === 'object' && !Array.isArray(entry.headers)
          ? (entry.headers as Record<string, string>)
          : undefined;
      out[name] = {
        url: entry.url,
        ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
        ...(disabled ? { disabled: true } : {}),
      };
    } else if (Array.isArray(entry.command) && entry.command.length > 0) {
      const [command, ...args] = entry.command.map(String);
      const env =
        entry.environment && typeof entry.environment === 'object' && !Array.isArray(entry.environment)
          ? (entry.environment as Record<string, string>)
          : entry.env && typeof entry.env === 'object' && !Array.isArray(entry.env)
            ? (entry.env as Record<string, string>)
            : undefined;
      out[name] = {
        command,
        ...(args.length > 0 ? { args } : {}),
        ...(env && Object.keys(env).length > 0 ? { env } : {}),
        ...(disabled ? { disabled: true } : {}),
      };
    } else if (typeof entry.command === 'string' && entry.command.trim()) {
      out[name] = {
        command: entry.command.trim(),
        ...(Array.isArray(entry.args) ? { args: entry.args.map(String) } : {}),
        ...(disabled ? { disabled: true } : {}),
      };
    }
  }
  return out;
}

export function readOpenCodeServers(): Record<string, MCPServerConfig> {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const appData = process.env.APPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Roaming');
  const candidates = [
    path.join(os.homedir(), '.config', 'opencode', 'opencode.json'),
    path.join(os.homedir(), '.config', 'opencode', 'config.json'),
    ...(xdg
      ? [
          path.join(xdg, 'opencode', 'opencode.json'),
          path.join(xdg, 'opencode', 'config.json'),
        ]
      : []),
    ...(process.platform === 'win32'
      ? [
          path.join(appData, 'opencode', 'opencode.json'),
          path.join(appData, 'opencode', 'config.json'),
        ]
      : []),
  ];
  const merged: Record<string, MCPServerConfig> = {};
  for (const file of candidates) {
    try {
      if (!fsSync.existsSync(file)) continue;
      const parsed = JSON.parse(fsSync.readFileSync(file, 'utf8'));
      Object.assign(merged, parseOpenCodeMcpConfig(parsed));
    } catch {}
  }
  return merged;
}

function findCatalogItemForServer(name: string, cfg?: MCPServerConfig): McpCatalogItem | undefined {
  const byId = MCP_CATALOG.find((item) => item.id === name);
  if (byId) return byId;
  if (!cfg) return undefined;
  if (cfg.command && Array.isArray(cfg.args)) {
    const argsStr = cfg.args.join(' ');
    return MCP_CATALOG.find((item) => {
      const iArgs = item.config.args;
      if (!iArgs || iArgs.length === 0) return false;
      return iArgs.some((a) => a !== '-y' && a !== 'mcp-remote' && argsStr.includes(a));
    });
  }
  return undefined;
}

/**
 * Runs a catalog server's optional postInstall hook (e.g. installing the Blender addon
 * into newly updated Blender versions). Never throws.
 */
export async function runMcpPostInstall(
  name: string,
  cfg?: MCPServerConfig,
): Promise<{ ran: boolean; ok: boolean; output?: string }> {
  const item = findCatalogItemForServer(name, cfg);
  const hook = item?.postInstall;
  if (!hook) return { ran: false, ok: true };

  try {
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (process.platform === 'win32') {
      env.PYTHONUTF8 = env.PYTHONUTF8 ?? '1';
      env.PYTHONIOENCODING = env.PYTHONIOENCODING ?? 'utf-8';
    }
    const { stdout, stderr } = await execFileWinSafe(hook.command, hook.args, {
      timeout: 60_000,
      encoding: 'utf8',
      env,
    });
    const output = `${stdout ?? ''}${stderr ? `\n${stderr}` : ''}`.trim();
    return {
      ran: true,
      ok: true,
      ...(output ? { output: output.slice(0, 1000) } : {}),
    };
  } catch (err: any) {
    const output = `${err?.stdout ?? ''}${err?.stderr ? `\n${err.stderr}` : ''}`.trim() || (err instanceof Error ? err.message : String(err));
    return {
      ran: true,
      ok: false,
      output: output.slice(0, 1000),
    };
  }
}
