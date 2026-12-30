import { ChildProcess } from 'child_process';
import { MCPServerConfig, MCPToolDefinition, MCPCallToolResult, JSONRPCRequest, JSONRPCResponse } from './types.js';
import { DEVX_VERSION } from '../core/types.js';
import {
  getEnvKeyCaseInsensitive,
  getEnvValueCaseInsensitive,
  getWindowsExtraBinDirs,
  killProcessTree,
  spawnWinSafe,
} from '../core/win-proc.js';

const SAFE_ENV_KEYS = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USER', 'USERNAME', 'LOGNAME', 'SHELL', 'OS',
  'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TERM', 'NODE_ENV',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY',
  'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
  'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC',
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMDATA', 'COMMONPROGRAMFILES',
  'RUSTUP_HOME', 'CARGO_HOME', 'GOPATH', 'JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT',
  'PLAYWRIGHT_BROWSERS_PATH',
  'PREFIX', 'TERMUX_VERSION', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'ANDROID_ROOT', 'ANDROID_DATA',
  'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'SSH_AUTH_SOCK',
]);

const SAFE_ENV_PREFIXES = [
  'XDG_', 'NPM_', 'NPM_CONFIG_', 'NVM_', 'PYENV_', 'UV_', 'PNPM_', 'VOLTA_', 'FNM_',
];

function buildSafeMcpEnv(extraEnv?: Record<string, string>): Record<string, string> {
  const isWindows = process.platform === 'win32';
  const safeEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    const upper = k.toUpperCase();
    if (SAFE_ENV_KEYS.has(upper) || SAFE_ENV_PREFIXES.some((p) => upper.startsWith(p))) {
      safeEnv[k] = v;
    }
  }
  if (extraEnv) {
    for (const [k, v] of Object.entries(extraEnv)) {
      if (isWindows) {
        const existingKey = getEnvKeyCaseInsensitive(safeEnv, k);
        if (existingKey !== k) delete safeEnv[existingKey];
      }
      safeEnv[k] = v;
    }
  }
  if (isWindows) {
    const pyUtf8Key = getEnvKeyCaseInsensitive(safeEnv, 'PYTHONUTF8');
    if (safeEnv[pyUtf8Key] === undefined) safeEnv.PYTHONUTF8 = '1';
    const pyIoKey = getEnvKeyCaseInsensitive(safeEnv, 'PYTHONIOENCODING');
    if (safeEnv[pyIoKey] === undefined) safeEnv.PYTHONIOENCODING = 'utf-8';
    const pathKey = getEnvKeyCaseInsensitive(safeEnv, 'PATH');
    const curPath = safeEnv[pathKey] || '';
    const existing = new Set(curPath.split(';').map((p) => p.trim().toLowerCase()).filter(Boolean));
    const additions = getWindowsExtraBinDirs(safeEnv).filter((d) => !existing.has(d.toLowerCase()));
    if (additions.length > 0) {
      safeEnv[pathKey] = curPath ? `${curPath};${additions.join(';')}` : additions.join(';');
    }
    if (!getEnvValueCaseInsensitive(safeEnv, 'COMSPEC')) {
      safeEnv.ComSpec = 'C:\\Windows\\System32\\cmd.exe';
    }
  }
  return safeEnv;
}

function startupTimeoutMs(program: string, args: string[]): number {
  const argsStr = args.join(' ').toLowerCase();
  if (argsStr.includes('mcp-remote')) return 180_000;
  const base = program.replace(/^.*[/\\]/, '').replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
  if (base === 'npx' || base === 'uvx' || base === 'bunx' || base === 'pnpx') return 60_000;
  return 20_000;
}

/** Rejects after [ms] with the given message (nothing keeps the process alive for it). */
function timeout(name: string, ms: number): Promise<never> {
  return new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new Error(`MCP server "${name}" initialization timed out after ${Math.round(ms / 1000)}s.`)), ms);
    timer.unref?.();
  });
}

export class MCPClient {
  public readonly name: string;
  private config: MCPServerConfig;
  private process: ChildProcess | null = null;
  private nextRequestId = 1;
  private pendingRequests = new Map<number | string, {
    resolve: (res: any) => void;
    reject: (err: any) => void;
    timer: NodeJS.Timeout;
  }>();
  private buffer = '';
  private stderrTail = '';
  private tools: MCPToolDefinition[] = [];
  private isConnected = false;
  private capabilities: string[] = [];

  constructor(name: string, config: MCPServerConfig) {
    this.name = name;
    this.config = config;
  }

  async start(): Promise<MCPToolDefinition[]> {
    if (this.config.disabled) {
      throw new Error(`MCP server "${this.name}" is disabled in configuration.`);
    }
    const program = this.config.command;
    if (!program) throw new Error(`MCP server "${this.name}" has no command.`);

    this.process = null;
    // The handshake keeps going after the cut-off has failed the start: its own failure then has nobody left to go to,
    // and an unhandled rejection would print (or crash a test run) for a server that is already given up on.
    const initTimeout = startupTimeoutMs(program, this.config.args || []);
    const handshake = this.initialize(program, initTimeout);
    handshake.catch(() => {});
    try {
      return await Promise.race([handshake, timeout(this.name, initTimeout)]);
    } catch (err) {
      this.close();
      throw err;
    }
  }

  /** Spawns the server and does the handshake; the cut-off is kept by [start]. */
  private async initialize(program: string, initTimeoutMs: number): Promise<MCPToolDefinition[]> {
    const env = buildSafeMcpEnv(this.config.env);
    this.stderrTail = '';

    this.process = spawnWinSafe(program, this.config.args || [], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.process.stdin?.on('error', () => {});

    // A program that cannot start (not found, no permission) is reported at once, not after the cut-off.
    const failed = new Promise<never>((_, reject) => {
      this.process!.once('error', (err) => reject(new Error(`Failed to start MCP server "${this.name}": ${err.message}`)));
    });
    // The same reason as for the handshake below: an error that arrives after the race is lost has nobody to go to.
    failed.catch(() => {});

    this.process.stdout?.on('data', (data) => {
      this.handleStdout(data.toString());
    });

    // Capture a bounded tail of stderr for diagnostics on unexpected exit/timeout
    this.process.stderr?.on('data', (data) => {
      const chunk = data.toString();
      this.stderrTail = (this.stderrTail + chunk).slice(-2048);
    });

    this.process.on('close', () => {
      this.cleanup();
    });

    // 1. Initialize Handshake
    const initResult = await Promise.race([
      failed,
      this.sendRequest('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: {
          name: 'devx',
          version: DEVX_VERSION
        }
      }, initTimeoutMs),
    ]);

    if (!initResult) {
      throw new Error(`Invalid initialize response from MCP server "${this.name}".`);
    }

    // 2. Send initialized notification
    this.capabilities = Object.keys(initResult.capabilities || {});
    this.sendNotification('notifications/initialized', {});

    // 3. Fetch Tools List (follow pagination cursors)
    const tools: MCPToolDefinition[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const toolsResult = await this.sendRequest('tools/list', cursor ? { cursor } : {});
      if (Array.isArray(toolsResult?.tools)) {
        tools.push(...toolsResult.tools);
      }
      cursor = typeof toolsResult?.nextCursor === 'string' && toolsResult.nextCursor ? toolsResult.nextCursor : undefined;
      if (!cursor) break;
    }
    this.tools = tools;
    this.isConnected = true;
    return this.tools;
  }

  getTools(): MCPToolDefinition[] {
    return this.tools;
  }

  /** The capability groups the server announced in the handshake (tools, resources, prompts, ...). */
  getCapabilities(): string[] {
    return this.capabilities;
  }

  hasConnected(): boolean {
    return this.isConnected;
  }

  async callTool(toolName: string, args: any): Promise<string> {
    if (!this.process || !this.isConnected) {
      throw new Error(`MCP server "${this.name}" is not connected.`);
    }

    const res: MCPCallToolResult = await this.sendRequest('tools/call', {
      name: toolName,
      arguments: args || {}
    }, 60000); // 60s timeout for tool calls

    if (!res || !res.content) {
      return JSON.stringify(res || {});
    }

    const outputParts: string[] = [];
    for (const c of res.content) {
      if (c.type === 'text' && c.text) {
        outputParts.push(c.text);
      } else if (c.type === 'image' && c.data) {
        outputParts.push(`[Image content (${c.mimeType || 'image/png'})]`);
      } else if (c.type === 'resource') {
        outputParts.push(`[Resource: ${JSON.stringify(c)}]`);
      }
    }

    const finalResult = outputParts.join('\n\n') || JSON.stringify(res);
    if (res.isError) {
      throw new Error(finalResult);
    }
    return finalResult;
  }

  private handleStdout(chunk: string) {
    this.buffer += chunk;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      try {
        const msg = JSON.parse(trimmed);
        if (!msg || typeof msg !== 'object') continue;

        // Messages carrying a "method" come FROM the server: a request (has an id)
        // or a notification. Their ids live in the server's own id space and must
        // never be matched against our pending requests.
        if (typeof msg.method === 'string') {
          if (msg.id !== undefined && msg.id !== null) this.answerServerRequest(msg);
          continue;
        }

        if ('id' in msg && msg.id !== undefined) {
          const pending = this.pendingRequests.get(msg.id);
          if (pending) {
            clearTimeout(pending.timer);
            this.pendingRequests.delete(msg.id);
            if (msg.error) {
              pending.reject(new Error(`MCP error ${msg.error.code}: ${msg.error.message}`));
            } else {
              pending.resolve(msg.result);
            }
          }
        }
      } catch {
        // Ignore non-JSON line outputs (e.g. startup banner)
      }
    }
  }

  /** Replies to requests initiated by the server (we only support `ping`). */
  private answerServerRequest(msg: { id: number | string; method: string }) {
    if (!this.process || !this.process.stdin) return;
    const reply =
      msg.method === 'ping'
        ? { jsonrpc: '2.0', id: msg.id, result: {} }
        : { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
    try {
      this.process.stdin.write(JSON.stringify(reply) + '\n');
    } catch {}
  }

  private sendRequest(method: string, params: any, timeoutMs = 15000): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.process || !this.process.stdin) {
        return reject(new Error(`MCP server "${this.name}" process is not running.`));
      }

      const id = this.nextRequestId++;
      const timer = setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          this.sendNotification('notifications/cancelled', { requestId: id, reason: 'timeout' });
          reject(new Error(`MCP request "${method}" to server "${this.name}" timed out (${timeoutMs / 1000}s).`));
        }
      }, timeoutMs);

      this.pendingRequests.set(id, { resolve, reject, timer });

      const request: JSONRPCRequest = {
        jsonrpc: '2.0',
        id,
        method,
        params
      };

      try {
        this.process.stdin.write(JSON.stringify(request) + '\n');
      } catch (err: any) {
        clearTimeout(timer);
        this.pendingRequests.delete(id);
        reject(new Error(`Failed to write to MCP server "${this.name}": ${err.message}`));
      }
    });
  }

  private sendNotification(method: string, params: any) {
    if (!this.process || !this.process.stdin) return;
    const notif = {
      jsonrpc: '2.0',
      method,
      params
    };
    try {
      this.process.stdin.write(JSON.stringify(notif) + '\n');
    } catch {}
  }

  close(sync = false) {
    this.cleanup();
    const proc = this.process;
    this.process = null;
    if (!proc) return;
    try { proc.stdin?.end(); } catch {}
    if (process.platform === 'win32') {
      killProcessTree(proc.pid, proc, sync);
      return;
    }
    if (sync) {
      try { proc.kill('SIGKILL'); } catch {}
      return;
    }
    try { proc.kill('SIGTERM'); } catch {}
    const forceKill = setTimeout(() => {
      try {
        if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
      } catch {}
    }, 1500);
    forceKill.unref?.();
  }

  private cleanup() {
    this.isConnected = false;
    const tail = this.stderrTail.trim();
    const suffix = tail ? ` (${tail.split(/\r?\n/).slice(-3).join(' | ').slice(0, 300)})` : '';
    for (const [id, req] of this.pendingRequests.entries()) {
      clearTimeout(req.timer);
      req.reject(new Error(`MCP server "${this.name}" disconnected.${suffix}`));
    }
    this.pendingRequests.clear();
  }
}
