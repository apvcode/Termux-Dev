import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { DEVX_VERSION, type AgentEvent } from '../core/types.js';
import { getActionDescription } from '../core/loop.js';
import { killProcessTree, spawnWinSafe } from '../core/win-proc.js';

export type AcpPermissionDecision = 'allow_once' | 'allow_always' | 'reject_once';

export type AcpPermissionCallback = (req: {
  title: string;
  detail: string;
  kind?: string;
}) => Promise<AcpPermissionDecision>;

export interface ExternalPromptOptions {
  images?: Array<{ path?: string; dataUrl: string }>;
  signal?: AbortSignal;
  model?: string;
  effort?: string;
  mode?: 'default' | 'auto' | 'plan';
}

export interface AcpClientOptions {
  binary: string;
  args: string[];
  cwd: string;
  autoApproveAll?: boolean;
  onPermission?: AcpPermissionCallback;
}

class AsyncEventQueue<T> {
  private items: T[] = [];
  private waiters: Array<{ resolve: (val: IteratorResult<T>) => void }> = [];
  private closed = false;

  push(item: T): void {
    if (this.closed) return;
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter.resolve({ value: item, done: false });
    } else {
      this.items.push(item);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter.resolve({ value: undefined as any, done: true });
    }
  }

  next(): Promise<IteratorResult<T>> {
    if (this.items.length > 0) {
      return Promise.resolve({ value: this.items.shift()!, done: false });
    }
    if (this.closed) {
      return Promise.resolve({ value: undefined as any, done: true });
    }
    return new Promise((resolve) => {
      this.waiters.push({ resolve });
    });
  }
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
  if (!m) return null;
  return { mimeType: m[1], data: m[2] };
}

function formatToolResult(content: any): string {
  if (content === undefined || content === null) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const item of content) {
      if (!item) continue;
      if (typeof item === 'string') parts.push(item);
      else if (item.type === 'text' && typeof item.text === 'string') parts.push(item.text);
      else if (item.content?.type === 'text' && typeof item.content.text === 'string') parts.push(item.content.text);
      else if (item.type === 'diff' && item.path) parts.push(`Edited ${item.path}`);
      else {
        try { parts.push(JSON.stringify(item)); } catch {}
      }
    }
    return parts.join('\n');
  }
  try {
    return JSON.stringify(content);
  } catch {
    return String(content);
  }
}

function mapEffortToAcp(effort: string): string {
  if (effort === 'normal') return 'medium';
  if (effort === 'off') return 'none';
  return effort;
}

export class AcpClient {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuf = '';
  private stderrTail = '';
  private nextId = 1;
  private pending = new Map<number, { resolve: (res: any) => void; reject: (err: Error) => void; timer: NodeJS.Timeout | null }>();
  private sessionId: string | null = null;
  private promptCapabilities: { image?: boolean; audio?: boolean } = {};
  private startPromise: Promise<void> | null = null;
  private closed = false;
  private activeQueue: AsyncEventQueue<AgentEvent> | null = null;
  private toolNames = new Map<string, string>();
  private lastModel: string | undefined;
  private lastEffort: string | undefined;
  private lastMode: string | undefined;
  private emittedTurnUsage = false;

  constructor(private readonly opts: AcpClientOptions) {}

  private spawnProcess(): void {
    const finalArgs = [...this.opts.args];
    const isAgy = /(?:^|[/\\])agy(?:\.exe|\.cmd|\.bat)?$/i.test(this.opts.binary);
    if (isAgy && this.opts.autoApproveAll && !finalArgs.includes('--dangerously-skip-permissions')) {
      finalArgs.push('--dangerously-skip-permissions');
    }

    const proc = spawnWinSafe(this.opts.binary, finalArgs, {
      cwd: this.opts.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    }) as ChildProcessWithoutNullStreams;
    this.proc = proc;
    proc.stdin.on('error', () => {});
    this.stdoutBuf = '';
    this.stderrTail = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      this.stdoutBuf += chunk.toString('utf8');
      let idx: number;
      while ((idx = this.stdoutBuf.indexOf('\n')) !== -1) {
        const line = this.stdoutBuf.slice(0, idx).trim();
        this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          this.handleMessage(msg);
        } catch {
          // Ignore non-JSON log lines on stdout
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      this.stderrTail += chunk.toString('utf8');
      if (this.stderrTail.length > 2048) {
        this.stderrTail = this.stderrTail.slice(-2048);
      }
    });

    proc.on('error', (err) => {
      this.failAllPending(new Error(`ACP process error (${this.opts.binary}): ${err.message}`));
      this.activeQueue?.close();
    });

    proc.on('exit', (code, signal) => {
      const detail = this.stderrTail.trim();
      const reason = detail
        ? `ACP process exited (${code ?? signal}): ${detail.slice(-400)}`
        : `ACP process exited (${code ?? signal})`;
      this.proc = null;
      this.sessionId = null;
      this.startPromise = null;
      this.failAllPending(new Error(reason));
      this.activeQueue?.close();
    });
  }

  private failAllPending(err: Error): void {
    for (const [, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private sendRaw(payload: unknown): void {
    if (!this.proc || !this.proc.stdin.writable) {
      throw new Error('ACP process is not running');
    }
    this.proc.stdin.write(JSON.stringify(payload) + '\n');
  }

  private request(method: string, params: unknown, timeoutMs = 30_000): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            this.pending.delete(id);
            reject(new Error(`ACP request "${method}" timed out after ${timeoutMs}ms`));
          }, timeoutMs)
        : null;
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.sendRaw({ jsonrpc: '2.0', id, method, params });
      } catch (err: any) {
        if (timer) clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private notify(method: string, params: unknown): void {
    try {
      this.sendRaw({ jsonrpc: '2.0', method, params });
    } catch {
      // Best-effort notification
    }
  }

  private handleMessage(msg: any): void {
    if (!msg || typeof msg !== 'object') return;

    // Incoming response to our request
    if (typeof msg.id === 'number' && !msg.method) {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (entry.timer) clearTimeout(entry.timer);
      if (msg.error) {
        const message = msg.error.message || JSON.stringify(msg.error);
        entry.reject(new Error(message));
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    // Incoming server -> client request (has both id and method)
    if (msg.id !== undefined && typeof msg.method === 'string') {
      if (msg.method === 'session/request_permission') {
        void this.handlePermissionRequest(msg.id, msg.params);
      } else {
        try {
          this.sendRaw({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Unsupported method: ${msg.method}` } });
        } catch {}
      }
      return;
    }

    // Incoming notification
    if (msg.method === 'session/update') {
      this.handleSessionUpdate(msg.params);
    }
  }

  private async handlePermissionRequest(id: any, params: any): Promise<void> {
    const options: Array<{ optionId: string; kind?: string; name?: string }> = Array.isArray(params?.options)
      ? params.options
      : [];
    const toolCall = params?.toolCall || {};
    const title = String(toolCall.title || toolCall.name || 'Permission requested');
    const detail = typeof toolCall.rawInput === 'string'
      ? toolCall.rawInput
      : toolCall.rawInput
        ? JSON.stringify(toolCall.rawInput)
        : '';

    let decision: AcpPermissionDecision;
    if (this.opts.autoApproveAll) {
      decision = 'allow_once';
    } else if (this.opts.onPermission) {
      try {
        decision = await this.opts.onPermission({
          title,
          detail,
          kind: typeof toolCall.kind === 'string' ? toolCall.kind : undefined,
        });
      } catch {
        decision = 'reject_once';
      }
    } else {
      decision = 'reject_once';
    }

    const pickOption = (): string | undefined => {
      if (options.length === 0) return undefined;
      const match = options.find((o) => o.kind === decision);
      if (match) return match.optionId;
      if (decision === 'allow_always') {
        const allowOnce = options.find((o) => o.kind === 'allow_once');
        if (allowOnce) return allowOnce.optionId;
      }
      if (decision === 'reject_once') {
        const rej = options.find((o) => (o.kind || '').startsWith('reject'));
        if (rej) return rej.optionId;
      }
      if (decision.startsWith('allow')) {
        const allow = options.find((o) => (o.kind || '').startsWith('allow'));
        if (allow) return allow.optionId;
      }
      return options[0]?.optionId;
    };

    const optionId = pickOption();
    const outcome = optionId
      ? { outcome: 'selected', optionId }
      : { outcome: 'cancelled' };
    try {
      this.sendRaw({ jsonrpc: '2.0', id, result: { outcome } });
    } catch {}
  }

  private handleSessionUpdate(params: any): void {
    const q = this.activeQueue;
    if (!q) return;
    const upd = params?.update;
    if (!upd || typeof upd !== 'object') return;

    switch (upd.sessionUpdate) {
      case 'agent_thought_chunk': {
        const text = upd.content?.text;
        if (typeof text === 'string' && text.length > 0) {
          q.push({ type: 'reasoning_delta', delta: text });
        }
        break;
      }
      case 'agent_message_chunk': {
        const text = upd.content?.text;
        if (typeof text === 'string' && text.length > 0) {
          q.push({ type: 'text_delta', delta: text });
        }
        break;
      }
      case 'tool_call': {
        const toolId = String(upd.toolCallId || `acp-tool-${Date.now()}`);
        const name = String(upd.name || upd.kind || 'tool');
        this.toolNames.set(toolId, name);
        const argsObj = upd.rawInput ?? {};
        let argsRaw = '';
        try {
          argsRaw = typeof argsObj === 'string' ? argsObj : JSON.stringify(argsObj);
        } catch {
          argsRaw = String(argsObj);
        }
        const title = typeof upd.title === 'string' && upd.title.trim() ? upd.title.trim() : '';
        const actionDesc = title
          ? `→ ${title}`
          : getActionDescription(name, typeof argsObj === 'object' && argsObj ? argsObj : {});
        q.push({ type: 'tool_start', id: toolId, name, argsRaw, actionDesc });
        break;
      }
      case 'tool_call_update': {
        const status = upd.status;
        if (status === 'completed' || status === 'failed') {
          const toolId = String(upd.toolCallId || '');
          const name = String(upd.name || this.toolNames.get(toolId) || 'tool');
          this.toolNames.delete(toolId);
          const result = formatToolResult(upd.rawOutput ?? upd.content);
          q.push({ type: 'tool_end', id: toolId, name, result });
        }
        break;
      }
      case 'usage_update': {
        const tu = upd._meta?.antigravity?.turnUsage;
        if (tu && typeof tu === 'object') {
          this.emittedTurnUsage = true;
          q.push({
            type: 'usage',
            usage: {
              promptTokens: Number(tu.inputTokens || 0),
              completionTokens: Number(tu.outputTokens || 0),
              totalTokens: Number(tu.totalTokens || 0),
              reasoningTokens: tu.thoughtTokens != null ? Number(tu.thoughtTokens) : undefined,
              cacheReadTokens: tu.cachedReadTokens != null ? Number(tu.cachedReadTokens) : undefined,
              cacheWriteTokens: tu.cachedWriteTokens != null ? Number(tu.cachedWriteTokens) : undefined,
            },
          });
        }
        break;
      }
      default:
        // Ignore available_commands_update, mode updates, etc.
        break;
    }
  }

  async ensureStarted(): Promise<void> {
    if (this.closed) throw new Error('ACP client is closed');
    if (this.sessionId && this.proc) return;
    if (this.startPromise) return this.startPromise;

    this.startPromise = (async () => {
      this.spawnProcess();
      const initRes = await this.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'devx', version: DEVX_VERSION },
      }, 20_000);

      const pc = initRes?.agentCapabilities?.promptCapabilities;
      this.promptCapabilities = {
        image: !!pc?.image,
        audio: !!pc?.audio,
      };

      const sessRes = await this.request('session/new', {
        cwd: this.opts.cwd,
        mcpServers: [],
      }, 20_000);

      if (!sessRes?.sessionId) {
        throw new Error('ACP server did not return a sessionId');
      }
      this.sessionId = String(sessRes.sessionId);
      this.lastModel = undefined;
      this.lastEffort = undefined;
      this.lastMode = undefined;
    })().catch((err) => {
      this.startPromise = null;
      throw err;
    });

    return this.startPromise;
  }

  private async configure(opts: { model?: string; effort?: string; mode?: string }): Promise<void> {
    if (!this.sessionId) return;
    if (opts.model && opts.model !== this.lastModel) {
      try {
        await this.request('session/set_config_option', {
          sessionId: this.sessionId,
          configId: 'model',
          value: opts.model,
        }, 10_000);
        this.lastModel = opts.model;
      } catch {
        try {
          await this.request('session/set_model', {
            sessionId: this.sessionId,
            modelId: opts.model,
          }, 10_000);
          this.lastModel = opts.model;
        } catch {
          // Ignore unsupported model switch error gracefully
        }
      }
    }
    if (opts.effort) {
      const mapped = mapEffortToAcp(opts.effort);
      if (mapped !== this.lastEffort) {
        try {
          await this.request('session/set_config_option', {
            sessionId: this.sessionId,
            configId: 'thought_level',
            value: mapped,
          }, 10_000);
          this.lastEffort = mapped;
        } catch {
          // Some models (e.g. orchestrators) do not accept thought_level
        }
      }
    }
    if (opts.mode && opts.mode !== this.lastMode) {
      try {
        await this.request('session/set_config_option', {
          sessionId: this.sessionId,
          configId: 'mode',
          value: opts.mode,
        }, 10_000);
        this.lastMode = opts.mode;
      } catch {
        // Ignore unsupported mode option gracefully
      }
    }
  }

  async *prompt(text: string, opts: ExternalPromptOptions = {}): AsyncGenerator<AgentEvent> {
    await this.ensureStarted();
    await this.configure({ model: opts.model, effort: opts.effort, mode: opts.mode });

    const promptParts: Array<Record<string, any>> = [{ type: 'text', text }];
    if (this.promptCapabilities.image && Array.isArray(opts.images)) {
      for (const img of opts.images) {
        const parsed = parseDataUrl(img.dataUrl);
        if (parsed) {
          promptParts.push({ type: 'image', data: parsed.data, mimeType: parsed.mimeType });
        }
      }
    }

    const queue = new AsyncEventQueue<AgentEvent>();
    this.activeQueue = queue;
    this.emittedTurnUsage = false;
    this.toolNames.clear();

    const onAbort = () => {
      if (this.sessionId) {
        this.notify('session/cancel', { sessionId: this.sessionId });
      }
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    // No timeout on session/prompt: agent turns can run for minutes
    const promptPromise = this.request('session/prompt', {
      sessionId: this.sessionId,
      prompt: promptParts,
    }, 0)
      .then((res) => {
        if (!this.emittedTurnUsage && res?.usage && typeof res.usage === 'object') {
          const u = res.usage;
          queue.push({
            type: 'usage',
            usage: {
              promptTokens: Number(u.inputTokens || 0),
              completionTokens: Number(u.outputTokens || 0),
              totalTokens: Number(u.totalTokens || 0),
              reasoningTokens: u.thoughtTokens != null ? Number(u.thoughtTokens) : undefined,
              cacheReadTokens: u.cachedReadTokens != null ? Number(u.cachedReadTokens) : undefined,
              cacheWriteTokens: u.cachedWriteTokens != null ? Number(u.cachedWriteTokens) : undefined,
            },
          });
        }
      })
      .catch((err) => {
        if (!opts.signal?.aborted) {
          queue.push({ type: 'error', message: err?.message ?? String(err), isFatal: true });
        }
      })
      .finally(() => {
        opts.signal?.removeEventListener('abort', onAbort);
        queue.close();
        if (this.activeQueue === queue) this.activeQueue = null;
      });

    try {
      while (true) {
        const res = await queue.next();
        if (res.done) break;
        yield res.value;
      }
      await promptPromise;
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
      queue.close();
      if (this.activeQueue === queue) this.activeQueue = null;
    }
  }

  close(): void {
    this.closed = true;
    const proc = this.proc;
    this.proc = null;
    this.sessionId = null;
    this.startPromise = null;
    this.activeQueue?.close();
    this.failAllPending(new Error('ACP client closed'));
    if (proc) {
      killProcessTree(proc.pid, proc, false);
    }
  }
}
