import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { DEVX_VERSION, type AgentEvent } from '../core/types.js';
import { killProcessTree, spawnWinSafe } from '../core/win-proc.js';
import type { AcpPermissionCallback, AcpPermissionDecision, ExternalPromptOptions } from './acp-client.js';

export interface CodexClientOptions {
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

export class CodexAppServerClient {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuf = '';
  private stderrTail = '';
  private nextId = 1;
  private pending = new Map<number, { resolve: (res: any) => void; reject: (err: Error) => void; timer: NodeJS.Timeout | null }>();
  private threadId: string | null = null;
  private currentTurnId: string | null = null;
  private startPromise: Promise<void> | null = null;
  private closed = false;
  private activeQueue: AsyncEventQueue<AgentEvent> | null = null;
  private turnDoneResolve: (() => void) | null = null;
  private itemNames = new Map<string, string>();

  constructor(private readonly opts: CodexClientOptions) {}

  private spawnProcess(): void {
    const proc = spawnWinSafe(this.opts.binary, this.opts.args, {
      cwd: this.opts.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    }) as ChildProcessWithoutNullStreams;
    this.proc = proc;
    this.stdoutBuf = '';
    this.stderrTail = '';
    proc.stdin.on('error', () => {});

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
          // Ignore non-JSON lines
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
      this.failAllPending(new Error(`Codex app-server error: ${err.message}`));
      this.finishTurn();
    });

    proc.on('exit', (code, signal) => {
      const detail = this.stderrTail.trim();
      const reason = detail
        ? `Codex app-server exited (${code ?? signal}): ${detail.slice(-400)}`
        : `Codex app-server exited (${code ?? signal})`;
      this.proc = null;
      this.threadId = null;
      this.startPromise = null;
      this.failAllPending(new Error(reason));
      this.finishTurn();
    });
  }

  private finishTurn(): void {
    const r = this.turnDoneResolve;
    this.turnDoneResolve = null;
    this.currentTurnId = null;
    this.activeQueue?.close();
    r?.();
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
      throw new Error('Codex app-server is not running');
    }
    this.proc.stdin.write(JSON.stringify(payload) + '\n');
  }

  private request(method: string, params: unknown, timeoutMs = 30_000): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            this.pending.delete(id);
            reject(new Error(`Codex request "${method}" timed out after ${timeoutMs}ms`));
          }, timeoutMs)
        : null;
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.sendRaw({ id, method, params });
      } catch (err: any) {
        if (timer) clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private notify(method: string, params?: unknown): void {
    try {
      this.sendRaw(params !== undefined ? { method, params } : { method });
    } catch {
      // Best-effort notification
    }
  }

  private handleMessage(msg: any): void {
    if (!msg || typeof msg !== 'object') return;

    if (typeof msg.id === 'number' && !msg.method) {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (entry.timer) clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    if (msg.id !== undefined && typeof msg.method === 'string') {
      if (
        msg.method === 'item/commandExecution/requestApproval' ||
        msg.method === 'item/fileChange/requestApproval'
      ) {
        void this.handleApproval(msg.id, msg.method, msg.params);
      } else {
        try {
          this.sendRaw({ id: msg.id, error: { code: -32601, message: `Unsupported method: ${msg.method}` } });
        } catch {}
      }
      return;
    }

    if (typeof msg.method === 'string') {
      this.handleNotification(msg.method, msg.params);
    }
  }

  private async handleApproval(id: any, method: string, params: any): Promise<void> {
    const isCommand = method.includes('commandExecution');
    const title = isCommand
      ? `Run command: ${params?.command || params?.reason || 'command'}`
      : `Edit files: ${params?.reason || 'file change'}`;
    const detail = isCommand
      ? String(params?.command || '')
      : typeof params?.changes === 'object' ? JSON.stringify(params.changes) : '';

    let decision: AcpPermissionDecision;
    if (this.opts.autoApproveAll) {
      decision = 'allow_once';
    } else if (this.opts.onPermission) {
      try {
        decision = await this.opts.onPermission({
          title,
          detail,
          kind: isCommand ? 'command' : 'edit',
        });
      } catch {
        decision = 'reject_once';
      }
    } else {
      decision = 'reject_once';
    }

    const codexDecision = decision === 'allow_always'
      ? 'acceptForSession'
      : decision === 'allow_once'
        ? 'accept'
        : 'decline';

    try {
      this.sendRaw({ id, result: { decision: codexDecision } });
    } catch {}
  }

  private handleNotification(method: string, params: any): void {
    const q = this.activeQueue;
    if (!q) return;

    switch (method) {
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta': {
        const delta = params?.delta;
        if (typeof delta === 'string' && delta.length > 0) {
          q.push({ type: 'reasoning_delta', delta });
        }
        break;
      }
      case 'item/agentMessage/delta': {
        const delta = params?.delta;
        if (typeof delta === 'string' && delta.length > 0) {
          q.push({ type: 'text_delta', delta });
        }
        break;
      }
      case 'item/started': {
        const item = params?.item;
        if (!item) break;
        const t = item.type;
        if (t === 'commandExecution' || t === 'fileChange' || t === 'mcpToolCall') {
          const id = String(item.id || `codex-item-${Date.now()}`);
          const name = t === 'commandExecution' ? 'bash' : t === 'fileChange' ? 'edit_file' : String(item.tool || 'mcp');
          this.itemNames.set(id, name);
          const desc = t === 'commandExecution'
            ? `→ Run: ${item.command || ''}`
            : t === 'fileChange'
              ? `→ Edit files`
              : `→ MCP: ${item.server || ''} · ${item.tool || ''}`;
          let argsRaw = '';
          try { argsRaw = JSON.stringify(item); } catch {}
          q.push({ type: 'tool_start', id, name, argsRaw, actionDesc: desc });
        }
        break;
      }
      case 'item/completed': {
        const item = params?.item;
        if (!item) break;
        const t = item.type;
        if (t === 'commandExecution' || t === 'fileChange' || t === 'mcpToolCall') {
          const id = String(item.id || '');
          const name = this.itemNames.get(id) || (t === 'commandExecution' ? 'bash' : t === 'fileChange' ? 'edit_file' : 'mcp');
          this.itemNames.delete(id);
          const result = t === 'commandExecution'
            ? String(item.aggregatedOutput ?? item.output ?? (item.exitCode != null ? `exit ${item.exitCode}` : ''))
            : t === 'fileChange'
              ? (Array.isArray(item.changes) ? item.changes.map((c: any) => c.path || '').filter(Boolean).join('\n') : 'Updated')
              : typeof item.result === 'string' ? item.result : JSON.stringify(item.result ?? '');
          q.push({ type: 'tool_end', id, name, result });
        }
        break;
      }
      case 'thread/tokenUsage/updated': {
        const total = params?.tokenUsage?.last ?? params?.tokenUsage?.total;
        if (total && typeof total === 'object') {
          q.push({
            type: 'usage',
            usage: {
              promptTokens: Number(total.inputTokens || 0),
              completionTokens: Number(total.outputTokens || 0),
              totalTokens: Number(total.totalTokens || 0),
              reasoningTokens: total.reasoningOutputTokens != null ? Number(total.reasoningOutputTokens) : undefined,
              cacheReadTokens: total.cachedInputTokens != null ? Number(total.cachedInputTokens) : undefined,
            },
          });
        }
        break;
      }
      case 'turn/failed': {
        const msg = params?.turn?.error?.message || params?.error?.message || 'Codex turn failed';
        q.push({ type: 'error', message: String(msg), isFatal: true });
        this.finishTurn();
        break;
      }
      case 'turn/completed': {
        this.finishTurn();
        break;
      }
      default:
        break;
    }
  }

  async ensureStarted(model?: string): Promise<void> {
    if (this.closed) throw new Error('Codex client is closed');
    if (this.threadId && this.proc) return;
    if (this.startPromise) return this.startPromise;

    this.startPromise = (async () => {
      this.spawnProcess();
      await this.request('initialize', {
        clientInfo: { name: 'devx', version: DEVX_VERSION },
      }, 20_000);
      this.notify('initialized');

      const res = await this.request('thread/start', {
        cwd: this.opts.cwd,
        ...(model ? { model } : {}),
        approvalPolicy: this.opts.autoApproveAll ? 'never' : 'on-request',
      }, 20_000);

      const id = res?.thread?.id ?? res?.threadId;
      if (!id) throw new Error('Codex app-server did not return a thread id');
      this.threadId = String(id);
    })().catch((err) => {
      this.startPromise = null;
      throw err;
    });

    return this.startPromise;
  }

  async *prompt(text: string, opts: ExternalPromptOptions = {}): AsyncGenerator<AgentEvent> {
    await this.ensureStarted(opts.model);

    const queue = new AsyncEventQueue<AgentEvent>();
    this.activeQueue = queue;
    this.itemNames.clear();

    const turnDone = new Promise<void>((resolve) => {
      this.turnDoneResolve = resolve;
    });

    const onAbort = () => {
      if (this.threadId && this.currentTurnId) {
        this.notify('turn/interrupt', { threadId: this.threadId, turnId: this.currentTurnId });
      }
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    const effort = opts.effort === 'normal' ? 'medium' : opts.effort;
    this.request('turn/start', {
      threadId: this.threadId,
      input: [{ type: 'text', text }],
      ...(opts.model ? { model: opts.model } : {}),
      ...(effort ? { effort } : {}),
    }, 30_000)
      .then((res) => {
        const turnId = res?.turn?.id ?? res?.turnId;
        if (turnId) this.currentTurnId = String(turnId);
      })
      .catch((err) => {
        if (!opts.signal?.aborted) {
          queue.push({ type: 'error', message: err?.message ?? String(err), isFatal: true });
        }
        this.finishTurn();
      });

    try {
      while (true) {
        const res = await queue.next();
        if (res.done) break;
        yield res.value;
      }
      await turnDone;
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
      queue.close();
      if (this.activeQueue === queue) this.activeQueue = null;
      this.turnDoneResolve = null;
    }
  }

  close(): void {
    this.closed = true;
    const proc = this.proc;
    this.proc = null;
    this.threadId = null;
    this.currentTurnId = null;
    this.startPromise = null;
    this.finishTurn();
    this.failAllPending(new Error('Codex client closed'));
    if (proc) {
      killProcessTree(proc.pid, proc, false);
    }
  }
}
