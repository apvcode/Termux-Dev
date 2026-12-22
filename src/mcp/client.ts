import { spawn, ChildProcess } from 'child_process';
import { MCPServerConfig, MCPToolDefinition, MCPCallToolResult, JSONRPCRequest, JSONRPCResponse } from './types.js';
import { DEVX_VERSION } from '../core/types.js';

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
    const handshake = this.initialize(program);
    handshake.catch(() => {});
    try {
      return await Promise.race([handshake, timeout(this.name, 15000)]);
    } catch (err) {
      this.close();
      throw err;
    }
  }

  /** Spawns the server and does the handshake; the 15 s cut-off is kept by [start]. */
  private async initialize(program: string): Promise<MCPToolDefinition[]> {
    const safeEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue;
      if (
        k === 'PATH' || k === 'HOME' || k === 'USER' || k === 'LOGNAME' || k === 'SHELL' ||
        k === 'TMPDIR' || k === 'TEMP' || k === 'TMP' || k === 'LANG' || k === 'LC_ALL' ||
        k === 'TERM' || k === 'NODE_ENV' || k === 'HTTP_PROXY' || k === 'HTTPS_PROXY' ||
        k === 'NO_PROXY' || k === 'USERPROFILE' || k === 'APPDATA' || k === 'LOCALAPPDATA' ||
        k === 'SystemRoot' || k === 'COMSPEC' || k === 'RUSTUP_HOME' || k === 'CARGO_HOME' ||
        k === 'GOPATH' || k === 'JAVA_HOME' || k === 'ANDROID_HOME' || k === 'ANDROID_SDK_ROOT' ||
        k === 'SSL_CERT_FILE' || k === 'NODE_EXTRA_CA_CERTS' || k === 'SSH_AUTH_SOCK' ||
        k.startsWith('XDG_') || k.startsWith('NPM_') || k.startsWith('npm_config_') ||
        k.startsWith('NVM_') || k.startsWith('PYENV_')
      ) {
        safeEnv[k] = v;
      }
    }
    const env = {
      ...safeEnv,
      ...(this.config.env || {}),
    };

    const isWindows = process.platform === 'win32';
    const useShell = isWindows && (
      program.endsWith('.cmd') ||
      program.endsWith('.bat') ||
      program === 'npx' ||
      program === 'npm'
    );

    this.process = spawn(program, this.config.args || [], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: useShell
    });

    // A program that cannot start (not found, no permission) is reported at once, not after the cut-off.
    const failed = new Promise<never>((_, reject) => {
      this.process!.once('error', (err) => reject(new Error(`Failed to start MCP server "${this.name}": ${err.message}`)));
    });
    // The same reason as for the handshake below: an error that arrives after the race is lost has nobody to go to.
    failed.catch(() => {});

    this.process.stdout?.on('data', (data) => {
      this.handleStdout(data.toString());
    });

    // Stderr from MCP servers is used for logging/debugging
    this.process.stderr?.on('data', (_data) => {});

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
      }),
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

  close() {
    this.cleanup();
    const proc = this.process;
    this.process = null;
    if (!proc) return;
    try { proc.stdin?.end(); } catch {}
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
    for (const [id, req] of this.pendingRequests.entries()) {
      clearTimeout(req.timer);
      req.reject(new Error(`MCP server "${this.name}" disconnected.`));
    }
    this.pendingRequests.clear();
  }
}
