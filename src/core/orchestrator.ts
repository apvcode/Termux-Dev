import { EventEmitter } from 'events';
import { execFile } from 'child_process';
import fsSync from 'fs';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { renameSyncRetry } from './atomic-file.js';
import { Agent } from './loop.js';
import { History } from './history.js';
import { getModelContextInfo } from './models.js';
import { createProvider } from '../providers/index.js';
import { CLIConsoleGuard } from '../permissions/guard.js';
import { buildSystemPrompt } from '../prompts/builder.js';
import {
  AgentConfig,
  LLMProvider,
  OrchestraConfig,
  PermissionGuard,
  SubagentDetail,
  SubagentIsolation,
  SubagentLogEntry,
  SubagentMode,
  SubagentStatus,
  SubagentStepPreview,
  SubagentSummary,
  TokenUsage,
  Tool,
} from './types.js';

const execFileAsync = promisify(execFile);

export const DEFAULT_MAX_CONCURRENT_SUBAGENTS = 6;
export const MAX_CONCURRENT_SUBAGENTS = 20;
export const DEFAULT_MAX_SUBAGENTS_PER_RUN = 100;
const MAX_LOGS_PER_SUBAGENT = 400;
const LIVE_THROTTLE_MS = 75;
export const SUBAGENT_NOTE_MARK = '[devx · subagents]';

export interface SpawnSubagentSpec {
  role: string;
  prompt: string;
  mode?: SubagentMode;
  model?: 'worker' | 'inherit';
  isolation?: SubagentIsolation;
}

export type SubagentRuntimeEvent =
  | { type: 'subagent_spawned'; subagent: SubagentSummary }
  | { type: 'subagent_update'; subagent: SubagentSummary }
  | { type: 'subagent_done'; subagent: SubagentSummary }
  | { type: 'subagent_cleared' };

export interface SubagentManagerOptions {
  sessionId?: string;
  persist?: boolean;
  persistDir?: string;
  getCwd: () => string;
  getConfig: () => AgentConfig & Record<string, any>;
  getGuard: () => PermissionGuard;
  getWorkerTools: (mode: SubagentMode) => Tool[];
  onUsage?: (usage: TokenUsage) => void;
  providerFactory?: (config: AgentConfig & Record<string, any>) => LLMProvider;
}

interface InternalSubagent {
  id: string;
  role: string;
  prompt: string;
  mode: SubagentMode;
  modelSource: 'worker' | 'inherit';
  provider?: string;
  model: string;
  status: SubagentStatus;
  isolation: SubagentIsolation;
  worktreePath?: string;
  currentAction: string;
  liveSnippet: string;
  liveReasoning: string;
  partialReply?: string;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  toolsCount: number;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  filesTouched: Set<string>;
  summary?: string;
  error?: string;
  history: History;
  logs: SubagentLogEntry[];
  abort: AbortController | null;
  pendingFollowups: string[];
  activePromise: Promise<void> | null;
  lastEmitAt: number;
  pendingEmitTimer: ReturnType<typeof setTimeout> | null;
  reportedNote: boolean;
}

function buildInterruptedSummary(rec: InternalSubagent, thoughtAcc?: string): string {
  const parts: string[] = [
    '[Interrupted — partial progress preserved; resumable via send_to_subagent]',
  ];
  const partial = (rec.partialReply || '').trim();
  if (partial) {
    parts.push(`Partial output:\n${clipText(partial, 4000)}`);
  }
  const thought = (thoughtAcc || rec.liveReasoning || '').trim();
  if (thought) {
    parts.push(`Last reasoning:\n${clipText(thought, 800)}`);
  }
  if (rec.filesTouched.size > 0) {
    parts.push(`Files touched: ${Array.from(rec.filesTouched).join(', ')}`);
  }
  if (!partial) {
    const recentTools = rec.logs
      .filter((l) => l.kind === 'tool_start' || l.kind === 'tool_end')
      .slice(-6)
      .map((l) => (l.kind === 'tool_start' ? `→ ${l.text}` : `← ${l.toolName || l.text}${l.result ? `: ${oneLineSnippet(l.result, 120)}` : ''}`));
    if (recentTools.length > 0) {
      parts.push(`Recent actions:\n${recentTools.join('\n')}`);
    }
  }
  return parts.join('\n\n');
}

interface Waiter {
  ids: Set<string> | null;
  mode: 'all' | 'any';
  resolve: (items: SubagentSummary[]) => void;
  cleanup: () => void;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function clipText(text: string, max: number): string {
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function oneLineSnippet(text: string, max = 140): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clipText(clean, max);
}

function extractTouchedPath(toolName: string, argsRaw: string): string | null {
  const t = toolName.toLowerCase();
  if (t !== 'write_file' && t !== 'edit_file' && t !== 'delete_file' && t !== 'mkdir') return null;
  try {
    const parsed = JSON.parse(argsRaw);
    const p = parsed?.path || parsed?.filePath || parsed?.targetFile;
    return typeof p === 'string' && p.trim() ? p.trim() : null;
  } catch {
    return null;
  }
}

export function resolveSubagentConfig(
  parentConfig: AgentConfig & Record<string, any>,
  modelSource: 'worker' | 'inherit',
  cwdOverride?: string,
  swarmForceInherit = false,
): AgentConfig & Record<string, any> {
  const orchestra = parentConfig.orchestra;
  const useWorker =
    modelSource === 'worker' &&
    !swarmForceInherit &&
    !!orchestra?.enabled &&
    !!orchestra?.workerModel;

  const provider = useWorker ? (orchestra?.workerProvider || parentConfig.provider) : parentConfig.provider;
  const model = useWorker ? orchestra!.workerModel! : (parentConfig.model || 'gpt-5.5');

  const next: AgentConfig & Record<string, any> = {
    ...parentConfig,
    provider,
    model,
    planMode: false,
    ...(cwdOverride ? { cwd: cwdOverride } : {}),
  };

  if (useWorker) {
    const baseUrl = provider ? parentConfig.baseUrls?.[provider] : undefined;
    if (baseUrl) next.baseUrl = baseUrl;
    const key = provider ? parentConfig.apiKeys?.[provider] : undefined;
    if (key !== undefined) next.apiKey = key;

    const ownLimit = parentConfig.contextLimits?.[model];
    next.maxContextTokens = typeof ownLimit === 'number' && ownLimit >= 1024
      ? ownLimit
      : getModelContextInfo(model).limit;

    if (orchestra?.workerEffort !== undefined) {
      next.effortOverride = orchestra.workerEffort ?? '';
    } else {
      // Do not leak the lead model's effort override onto a different worker model.
      delete next.effortOverride;
    }
  } else if (modelSource === 'worker' && !swarmForceInherit && !!orchestra?.enabled && orchestra?.workerEffort) {
    next.effortOverride = orchestra.workerEffort;
  }

  return next;
}

/**
 * Manages queued and running subagents for one lead session.
 * Supports up to 100 subagents per run with bounded concurrency, live progress events,
 * direct follow-up messaging, cancellation, and optional git worktree isolation.
 */
export class SubagentManager extends EventEmitter {
  private opts: SubagentManagerOptions;
  private items = new Map<string, InternalSubagent>();
  private order: string[] = [];
  private seq = 0;
  private waiters = new Set<Waiter>();
  private activeWaitIds = new Set<string>();
  private pendingNotes: string[] = [];
  private swarmTurnActive = false;
  private lastPersistAt = 0;

  constructor(opts: SubagentManagerOptions) {
    super();
    this.opts = opts;
    this.restoreFromDisk();
  }

  private persistFilePath(): string | null {
    if (this.opts.persist === false || !this.opts.sessionId) return null;
    const dir = this.opts.persistDir || path.join(os.homedir(), '.devx', 'subagents');
    const safeId = this.opts.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(dir, `${safeId}.json`);
  }

  private saveSnapshotToDisk(force = false): void {
    const file = this.persistFilePath();
    if (!file) return;
    const now = Date.now();
    if (!force && now - this.lastPersistAt < 3000) return;
    this.lastPersistAt = now;
    try {
      const records = this.order
        .map((id) => this.items.get(id))
        .filter((r): r is InternalSubagent => !!r)
        .map((r) => ({
          id: r.id,
          role: r.role,
          prompt: r.prompt,
          mode: r.mode,
          modelSource: r.modelSource,
          provider: r.provider,
          model: r.model,
          status: r.status,
          isolation: r.isolation,
          worktreePath: r.worktreePath,
          currentAction: r.currentAction,
          liveSnippet: r.liveSnippet,
          liveReasoning: r.liveReasoning,
          partialReply: r.partialReply,
          createdAt: r.createdAt,
          startedAt: r.startedAt,
          endedAt: r.endedAt,
          toolsCount: r.toolsCount,
          tokensIn: r.tokensIn,
          tokensOut: r.tokensOut,
          cost: r.cost,
          filesTouched: Array.from(r.filesTouched),
          summary: r.summary,
          error: r.error,
          logs: r.logs.slice(-MAX_LOGS_PER_SUBAGENT),
          messages: r.history.getMessages(),
          reportedNote: r.reportedNote,
        }));
      fsSync.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${now}.tmp`;
      fsSync.writeFileSync(tmp, JSON.stringify({ version: 1, seq: this.seq, records }), 'utf8');
      renameSyncRetry(tmp, file);
    } catch {
      // Never break subagent execution on persistence errors.
    }
  }

  private restoreFromDisk(): void {
    const file = this.persistFilePath();
    if (!file || !fsSync.existsSync(file)) return;
    try {
      const raw = JSON.parse(fsSync.readFileSync(file, 'utf8'));
      const records = Array.isArray(raw?.records) ? raw.records : [];
      let maxSeq = typeof raw?.seq === 'number' ? raw.seq : 0;
      for (const r of records) {
        if (!r || typeof r.id !== 'string' || !r.role) continue;
        const m = r.id.match(/(\d+)$/);
        if (m) maxSeq = Math.max(maxSeq, Number(m[1]));

        const history = new History();
        if (Array.isArray(r.messages)) {
          for (const msg of r.messages) {
            if (msg && typeof msg.role === 'string') history.addMessage(msg);
          }
          history.repairToolCalls();
        }

        const wasActive = r.status === 'running' || r.status === 'queued';
        const rec: InternalSubagent = {
          id: r.id,
          role: String(r.role),
          prompt: String(r.prompt || ''),
          mode: r.mode === 'full' ? 'full' : 'read_only',
          modelSource: r.modelSource === 'inherit' ? 'inherit' : 'worker',
          provider: r.provider,
          model: String(r.model || 'unknown'),
          status: wasActive ? 'stopped' : (r.status || 'stopped'),
          isolation: r.isolation === 'worktree' ? 'worktree' : 'shared',
          worktreePath: r.worktreePath,
          currentAction: wasActive ? 'Interrupted (resumable)' : String(r.currentAction || ''),
          liveSnippet: String(r.liveSnippet || ''),
          liveReasoning: String(r.liveReasoning || ''),
          partialReply: typeof r.partialReply === 'string' ? r.partialReply : undefined,
          createdAt: Number(r.createdAt) || Date.now(),
          startedAt: typeof r.startedAt === 'number' ? r.startedAt : undefined,
          endedAt: wasActive ? Date.now() : (typeof r.endedAt === 'number' ? r.endedAt : undefined),
          toolsCount: Number(r.toolsCount) || 0,
          tokensIn: Number(r.tokensIn) || 0,
          tokensOut: Number(r.tokensOut) || 0,
          cost: Number(r.cost) || 0,
          filesTouched: new Set(Array.isArray(r.filesTouched) ? r.filesTouched.map(String) : []),
          summary: typeof r.summary === 'string' ? r.summary : undefined,
          error: typeof r.error === 'string' ? r.error : undefined,
          history,
          logs: Array.isArray(r.logs) ? r.logs : [],
          abort: null,
          pendingFollowups: [],
          activePromise: null,
          lastEmitAt: 0,
          pendingEmitTimer: null,
          reportedNote: Boolean(r.reportedNote),
        };
        if (wasActive && !rec.summary) {
          rec.summary = buildInterruptedSummary(rec);
          rec.liveSnippet = oneLineSnippet(rec.partialReply || rec.liveSnippet || 'Interrupted (resumable)');
        }
        this.items.set(rec.id, rec);
        this.order.push(rec.id);
      }
      this.seq = Math.max(this.seq, maxSeq);
    } catch {
      // Ignore corrupt snapshot files.
    }
  }

  setSwarmTurn(active: boolean): void {
    this.swarmTurnActive = active;
  }

  isSwarmTurn(): boolean {
    return this.swarmTurnActive;
  }

  private maxConcurrent(): number {
    const raw = Number(this.opts.getConfig().orchestra?.maxConcurrent);
    if (!Number.isFinite(raw) || raw < 1) return DEFAULT_MAX_CONCURRENT_SUBAGENTS;
    return clamp(raw, 1, MAX_CONCURRENT_SUBAGENTS);
  }

  private maxTotal(): number {
    const raw = Number(this.opts.getConfig().orchestra?.maxTotalPerRun);
    if (!Number.isFinite(raw) || raw < 1) return DEFAULT_MAX_SUBAGENTS_PER_RUN;
    return clamp(raw, 1, DEFAULT_MAX_SUBAGENTS_PER_RUN);
  }

  private defaultIsolation(): SubagentIsolation {
    return this.opts.getConfig().orchestra?.isolation === 'worktree' ? 'worktree' : 'shared';
  }

  private toSummary(rec: InternalSubagent): SubagentSummary {
    const recentSteps: SubagentStepPreview[] = rec.logs
      .filter((l): l is SubagentLogEntry & { kind: SubagentStepPreview['kind'] } =>
        l.kind === 'tool_start' ||
        l.kind === 'tool_end' ||
        l.kind === 'thought' ||
        l.kind === 'assistant' ||
        l.kind === 'error',
      )
      .slice(-14)
      .map((l) => ({
        kind: l.kind,
        text: clipText(l.text, 220),
        ...(l.toolName ? { toolName: l.toolName } : {}),
        ts: l.at,
      }));
    return {
      id: rec.id,
      role: rec.role,
      mode: rec.mode,
      modelSource: rec.modelSource,
      provider: rec.provider,
      model: rec.model,
      status: rec.status,
      isolation: rec.isolation,
      currentAction: rec.currentAction,
      liveSnippet: rec.liveSnippet,
      promptPreview: clipText(rec.prompt, 240),
      ...(rec.liveReasoning ? { liveReasoning: rec.liveReasoning } : {}),
      ...(recentSteps.length > 0 ? { recentSteps } : {}),
      createdAt: rec.createdAt,
      startedAt: rec.startedAt,
      endedAt: rec.endedAt,
      toolsCount: rec.toolsCount,
      tokensIn: rec.tokensIn,
      tokensOut: rec.tokensOut,
      cost: rec.cost,
      filesTouched: Array.from(rec.filesTouched),
      ...(rec.summary !== undefined ? { summary: rec.summary } : {}),
      ...(rec.error !== undefined ? { error: rec.error } : {}),
    };
  }

  private toDetail(rec: InternalSubagent): SubagentDetail {
    return {
      ...this.toSummary(rec),
      prompt: rec.prompt,
      ...(rec.worktreePath ? { worktreePath: rec.worktreePath } : {}),
      logs: [...rec.logs],
    };
  }

  private pushLog(rec: InternalSubagent, entry: SubagentLogEntry): void {
    rec.logs.push(entry);
    if (rec.logs.length > MAX_LOGS_PER_SUBAGENT) {
      rec.logs.splice(0, rec.logs.length - MAX_LOGS_PER_SUBAGENT);
    }
  }

  private emitNow(type: SubagentRuntimeEvent['type'], rec: InternalSubagent): void {
    if (rec.pendingEmitTimer) {
      clearTimeout(rec.pendingEmitTimer);
      rec.pendingEmitTimer = null;
    }
    rec.lastEmitAt = Date.now();
    const ev: SubagentRuntimeEvent = { type, subagent: this.toSummary(rec) } as SubagentRuntimeEvent;
    this.emit('event', ev);
    this.emit('change');
    if (type === 'subagent_spawned' || type === 'subagent_done') {
      this.saveSnapshotToDisk(true);
    } else if (type === 'subagent_update') {
      this.saveSnapshotToDisk(false);
    }
  }

  private emitThrottled(rec: InternalSubagent): void {
    const now = Date.now();
    const elapsed = now - rec.lastEmitAt;
    if (elapsed >= LIVE_THROTTLE_MS) {
      this.emitNow('subagent_update', rec);
      return;
    }
    if (rec.pendingEmitTimer) return;
    rec.pendingEmitTimer = setTimeout(() => {
      rec.pendingEmitTimer = null;
      this.emitNow('subagent_update', rec);
    }, LIVE_THROTTLE_MS - elapsed);
  }

  list(): SubagentSummary[] {
    return this.order
      .map((id) => this.items.get(id))
      .filter((r): r is InternalSubagent => !!r)
      .map((r) => this.toSummary(r));
  }

  counts(): { total: number; running: number; queued: number; completed: number; failed: number } {
    let running = 0;
    let queued = 0;
    let completed = 0;
    let failed = 0;
    for (const rec of this.items.values()) {
      if (rec.status === 'running') running++;
      else if (rec.status === 'queued') queued++;
      else if (rec.status === 'completed') completed++;
      else failed++;
    }
    return { total: this.items.size, running, queued, completed, failed };
  }

  inspect(id: string): SubagentDetail | null {
    const rec = this.items.get(id);
    return rec ? this.toDetail(rec) : null;
  }

  hasNotes(): boolean {
    return this.pendingNotes.length > 0;
  }

  takeNotes(): string {
    if (this.pendingNotes.length === 0) return '';
    const text = `${SUBAGENT_NOTE_MARK}\n${this.pendingNotes.join('\n')}`;
    this.pendingNotes = [];
    return text;
  }

  spawn(spec: SpawnSubagentSpec): SubagentSummary {
    return this.spawnBatch([spec])[0];
  }

  spawnBatch(specs: SpawnSubagentSpec[]): SubagentSummary[] {
    const maxTotal = this.maxTotal();
    const activeOrQueued = Array.from(this.items.values()).filter(
      (r) => r.status === 'queued' || r.status === 'running'
    ).length;

    if (activeOrQueued + specs.length > maxTotal) {
      throw new Error(`Subagent limit reached: at most ${maxTotal} queued/active subagents are allowed per run (currently ${activeOrQueued}).`);
    }

    const parentConfig = this.opts.getConfig();
    const created: SubagentSummary[] = [];

    for (const spec of specs) {
      const role = (spec.role || 'Worker').trim().slice(0, 80) || 'Worker';
      const prompt = String(spec.prompt || '').trim();
      if (!prompt) throw new Error(`Prompt is required for subagent "${role}".`);

      const mode: SubagentMode = spec.mode === 'full' ? 'full' : 'read_only';
      const modelSource: 'worker' | 'inherit' = spec.model === 'inherit' ? 'inherit' : 'worker';
      const isolation: SubagentIsolation = mode === 'full'
        ? (spec.isolation || this.defaultIsolation())
        : 'shared';

      const resolved = resolveSubagentConfig(parentConfig, modelSource, undefined, this.swarmTurnActive);
      const id = `sub_${++this.seq}`;
      const rec: InternalSubagent = {
        id,
        role,
        prompt,
        mode,
        modelSource,
        provider: resolved.provider,
        model: resolved.model || 'unknown',
        status: 'queued',
        isolation,
        currentAction: 'Queued',
        liveSnippet: '',
        liveReasoning: '',
        createdAt: Date.now(),
        toolsCount: 0,
        tokensIn: 0,
        tokensOut: 0,
        cost: 0,
        filesTouched: new Set(),
        history: new History(),
        logs: [{ at: Date.now(), kind: 'user', text: prompt }],
        abort: null,
        pendingFollowups: [],
        activePromise: null,
        lastEmitAt: 0,
        pendingEmitTimer: null,
        reportedNote: false,
      };

      this.items.set(id, rec);
      this.order.push(id);
      this.emitNow('subagent_spawned', rec);
      created.push(this.toSummary(rec));
    }

    this.pumpQueue();
    return created;
  }

  private runningCount(): number {
    let count = 0;
    for (const rec of this.items.values()) {
      if (rec.status === 'running') count++;
    }
    return count;
  }

  private pumpQueue(): void {
    const limit = this.maxConcurrent();
    for (const id of this.order) {
      if (this.runningCount() >= limit) break;
      const rec = this.items.get(id);
      if (!rec || rec.status !== 'queued') continue;
      this.startRecord(rec);
    }
  }

  private startRecord(rec: InternalSubagent): void {
    rec.status = 'running';
    rec.startedAt = rec.startedAt ?? Date.now();
    rec.currentAction = 'Starting…';
    const ctrl = new AbortController();
    rec.abort = ctrl;
    this.emitNow('subagent_update', rec);

    const run = this.executeRecord(rec, ctrl.signal)
      .catch((err: any) => {
        if (rec.abort !== ctrl) return;
        if (rec.status !== 'stopped') {
          rec.status = 'failed';
          rec.error = err?.message || String(err);
          rec.currentAction = 'Failed';
          this.pushLog(rec, { at: Date.now(), kind: 'error', text: rec.error! });
        }
      })
      .finally(() => {
        if (rec.abort !== ctrl) return;
        rec.activePromise = null;
        rec.abort = null;
        rec.endedAt = Date.now();
        this.emitNow('subagent_done', rec);
        this.notifyCompletion(rec);
        this.resolveWaiters();
        this.pumpQueue();
      });

    rec.activePromise = run;
  }

  private async prepareWorktree(rec: InternalSubagent, baseCwd: string): Promise<string | undefined> {
    if (rec.mode !== 'full' || rec.isolation !== 'worktree') return undefined;
    try {
      const { stdout: topRaw } = await execFileAsync('git', ['rev-parse', '--show-toplevel'], { cwd: baseCwd, windowsHide: true });
      const top = topRaw.trim();
      if (!top) return undefined;

      const sessionTag = (this.opts.sessionId || 'cli').replace(/[^a-zA-Z0-9_-]/g, '_');
      const wtDir = path.join(os.homedir(), '.devx', 'worktrees', sessionTag, rec.id);
      await fs.mkdir(path.dirname(wtDir), { recursive: true });
      await execFileAsync('git', ['worktree', 'add', '--detach', wtDir, 'HEAD'], { cwd: top, windowsHide: true });
      rec.worktreePath = wtDir;
      this.pushLog(rec, { at: Date.now(), kind: 'system', text: `Isolated git worktree created at ${wtDir}` });
      return wtDir;
    } catch {
      // Gracefully fall back to shared workspace when not in a git repo or HEAD is missing.
      rec.isolation = 'shared';
      return undefined;
    }
  }

  private async collectWorktreeSummary(rec: InternalSubagent): Promise<string> {
    if (!rec.worktreePath) return '';
    try {
      const { stdout: statusOut } = await execFileAsync('git', ['status', '--short'], { cwd: rec.worktreePath, windowsHide: true });
      const { stdout: diffStat } = await execFileAsync('git', ['diff', '--stat', 'HEAD'], { cwd: rec.worktreePath, windowsHide: true });
      const lines = [
        `[Isolated worktree: ${rec.worktreePath}]`,
        statusOut.trim() ? `Git status:\n${statusOut.trim()}` : 'Git status: clean',
        diffStat.trim() ? `Diff stat:\n${diffStat.trim()}` : '',
      ].filter(Boolean);
      return `\n\n${lines.join('\n')}`;
    } catch {
      return `\n\n[Isolated worktree: ${rec.worktreePath}]`;
    }
  }

  private buildSubagentGuard(rec: InternalSubagent, workerConfig: AgentConfig & Record<string, any>, effectiveCwd: string): PermissionGuard {
    const parentGuard = this.opts.getGuard();
    if (rec.mode === 'read_only') {
      return {
        check: (toolName, args) => parentGuard.check(toolName, args),
        askUser: (toolName, args) => parentGuard.askUser(`[Subagent: ${rec.role}] ${toolName}`, args),
      };
    }

    const orchestra = this.opts.getConfig().orchestra;
    if (orchestra?.autoApproveWorkers && !workerConfig.autoApprove) {
      return new CLIConsoleGuard(true, workerConfig.bashAllowlist || [], {
        cwd: effectiveCwd,
        remote: true,
        decide: async (request, offer, danger) => {
          // Bubble critical confirmations to parent guard.
          const allowed = await parentGuard.askUser(`[Subagent: ${rec.role}] ${request.title}`, {
            command: request.lines.join(' '),
            danger,
            offer,
          });
          return allowed ? 'allow' : 'deny';
        },
      });
    }

    return {
      check: (toolName, args) => {
        if (rec.worktreePath && (toolName === 'write_file' || toolName === 'edit_file' || toolName === 'delete_file' || toolName === 'mkdir')) {
          return false;
        }
        return parentGuard.check(toolName, args);
      },
      askUser: (toolName, args) => parentGuard.askUser(`[Subagent: ${rec.role}] ${toolName}`, args),
    };
  }

  private async buildSystemPrompt(rec: InternalSubagent, workerConfig: AgentConfig, effectiveCwd: string): Promise<string> {
    try {
      return await buildSystemPrompt(false, workerConfig, 'subagent', undefined, {
        subagent: {
          id: rec.id,
          role: rec.role,
          mode: rec.mode,
          cwd: effectiveCwd,
        },
      });
    } catch {
      const modeRules = rec.mode === 'read_only'
        ? 'You are running in READ-ONLY mode. Inspect files, search code, and analyze thoroughly. You cannot edit files or run shell commands.'
        : `You are running in FULL EXECUTION mode in "${effectiveCwd}". Stay strictly within your assigned scope and do not touch unrelated files.`;
      return [
        `You are a devx subagent (${rec.id}: ${rec.role}).`,
        'Never read, print or copy secrets: ~/.devxrc.json, ~/.devx/, .env files, private keys, tokens, API keys. Never use emoji.',
        modeRules,
        'Report clearly, concisely, and factually: what you inspected/changed, exact file paths, verification outcomes, and any blockers.',
      ].join('\n');
    }
  }

  private async executeRecord(rec: InternalSubagent, signal?: AbortSignal): Promise<void> {
    const baseCwd = this.opts.getCwd();
    const wtDir = await this.prepareWorktree(rec, baseCwd);
    if (signal?.aborted) return;
    const effectiveCwd = wtDir || baseCwd;
    const parentConfig = this.opts.getConfig();
    const workerConfig = resolveSubagentConfig(parentConfig, rec.modelSource, effectiveCwd, this.swarmTurnActive);
    rec.provider = workerConfig.provider;
    rec.model = workerConfig.model || rec.model;

    if (rec.history.getMessages().length === 0) {
      rec.history.updateSystemPrompt(await this.buildSystemPrompt(rec, workerConfig, effectiveCwd));
      rec.history.addMessage({ role: 'user', content: rec.prompt });
    }

    const provider = this.opts.providerFactory
      ? this.opts.providerFactory(workerConfig)
      : createProvider(workerConfig);
    const tools = this.opts.getWorkerTools(rec.mode);
    const guard = this.buildSubagentGuard(rec, workerConfig, effectiveCwd);

    const agent = new Agent(workerConfig, provider, tools, rec.history, guard);

    let finalReply = '';
    let thoughtAcc = '';

    for await (const ev of agent.run(signal, {
      hasPending: () => rec.pendingFollowups.length > 0,
      takePending: () => {
        const msgs = rec.pendingFollowups.splice(0).map((text) => {
          this.pushLog(rec, { at: Date.now(), kind: 'user', text });
          return { role: 'user' as const, content: text };
        });
        return msgs;
      },
    })) {
      if (signal?.aborted) break;

      if (ev.type === 'reasoning_delta') {
        thoughtAcc += ev.delta;
        rec.currentAction = 'Thinking…';
        rec.liveSnippet = oneLineSnippet(thoughtAcc.slice(-200));
        rec.liveReasoning = clipText(thoughtAcc, 1800);
        this.emitThrottled(rec);
      } else if (ev.type === 'text_delta') {
        if (thoughtAcc) {
          this.pushLog(rec, { at: Date.now(), kind: 'thought', text: clipText(thoughtAcc, 4000) });
          rec.liveReasoning = clipText(thoughtAcc, 1800);
          thoughtAcc = '';
        }
        finalReply += ev.delta;
        rec.partialReply = clipText(finalReply, 12000);
        rec.currentAction = 'Writing response…';
        rec.liveSnippet = oneLineSnippet(finalReply.slice(-200));
        this.emitThrottled(rec);
      } else if (ev.type === 'text') {
        finalReply = ev.content;
        rec.partialReply = clipText(finalReply, 12000);
        rec.liveSnippet = oneLineSnippet(finalReply);
        this.emitThrottled(rec);
      } else if (ev.type === 'tool_generating') {
        rec.currentAction = `Preparing ${ev.name}${ev.targetHint ? ` ${ev.targetHint}` : ''}…`;
        this.emitThrottled(rec);
      } else if (ev.type === 'tool_start') {
        if (thoughtAcc) {
          this.pushLog(rec, { at: Date.now(), kind: 'thought', text: clipText(thoughtAcc, 4000) });
          rec.liveReasoning = clipText(thoughtAcc, 1800);
          thoughtAcc = '';
        }
        rec.toolsCount++;
        rec.currentAction = ev.actionDesc || `→ ${ev.name}`;
        rec.liveSnippet = oneLineSnippet(ev.actionDesc || ev.name);
        const touched = extractTouchedPath(ev.name, ev.argsRaw);
        if (touched) rec.filesTouched.add(touched);
        this.pushLog(rec, {
          at: Date.now(),
          kind: 'tool_start',
          text: ev.actionDesc,
          toolName: ev.name,
          args: clipText(ev.argsRaw, 1500),
        });
        this.emitThrottled(rec);
      } else if (ev.type === 'tool_end') {
        this.pushLog(rec, {
          at: Date.now(),
          kind: 'tool_end',
          text: ev.name,
          toolName: ev.name,
          result: clipText(ev.result, 3000),
        });
        this.emitThrottled(rec);
      } else if (ev.type === 'usage') {
        rec.tokensIn += ev.usage.promptTokens || 0;
        rec.tokensOut += ev.usage.completionTokens || 0;
        if (typeof ev.usage.cost === 'number' && Number.isFinite(ev.usage.cost)) {
          rec.cost += ev.usage.cost;
        }
        this.opts.onUsage?.(ev.usage);
        this.emitThrottled(rec);
      } else if (ev.type === 'error') {
        this.pushLog(rec, { at: Date.now(), kind: 'error', text: ev.message });
        if (ev.isFatal) {
          rec.error = ev.message;
        }
      } else if (ev.type === 'system') {
        this.pushLog(rec, { at: Date.now(), kind: 'system', text: ev.message });
      }
    }

    if (thoughtAcc) {
      this.pushLog(rec, { at: Date.now(), kind: 'thought', text: clipText(thoughtAcc, 4000) });
    }

    if (signal?.aborted) {
      if (!rec.abort || rec.abort.signal === signal) {
        rec.status = 'stopped';
        rec.currentAction = 'Interrupted (resumable)';
        if (!rec.summary) {
          rec.summary = buildInterruptedSummary(rec, thoughtAcc);
        }
        rec.liveSnippet = oneLineSnippet(rec.partialReply || rec.liveSnippet || 'Interrupted (resumable)');
        this.saveSnapshotToDisk(true);
      }
      return;
    }

    if (rec.status === 'stopped') {
      return;
    }

    if (rec.error) {
      rec.status = 'failed';
      rec.currentAction = 'Failed';
      return;
    }

    const wtSummary = await this.collectWorktreeSummary(rec);
    const reply = (finalReply.trim() || '(No text summary returned)') + wtSummary;
    this.pushLog(rec, { at: Date.now(), kind: 'assistant', text: reply });
    rec.summary = clipText(reply, 12000);
    rec.liveSnippet = oneLineSnippet(reply);
    rec.currentAction = 'Completed';
    rec.status = 'completed';
  }

  async send(id: string, message: string): Promise<SubagentSummary> {
    const rec = this.items.get(id);
    if (!rec) throw new Error(`Subagent "${id}" not found.`);
    const clean = String(message || '').trim();
    if (!clean) throw new Error('Message is required.');

    if (rec.status === 'running') {
      rec.pendingFollowups.push(clean);
      this.pushLog(rec, { at: Date.now(), kind: 'system', text: `Queued follow-up: ${clipText(clean, 200)}` });
      return this.toSummary(rec);
    }

    if (rec.status === 'queued') {
      rec.prompt = `${rec.prompt}\n\nFollow-up:\n${clean}`;
      this.pushLog(rec, { at: Date.now(), kind: 'user', text: clean });
      return this.toSummary(rec);
    }

    // Completed / failed / stopped: resume in the exact same conversation history.
    rec.error = undefined;
    rec.partialReply = undefined;
    rec.reportedNote = false;
    rec.status = 'queued';
    rec.currentAction = 'Queued (follow-up)';
    rec.history.addMessage({ role: 'user', content: clean });
    this.pushLog(rec, { at: Date.now(), kind: 'user', text: clean });
    this.emitNow('subagent_update', rec);
    this.pumpQueue();
    return this.toSummary(rec);
  }

  stop(idOrAll: string): { stopped: string[] } {
    const targets: InternalSubagent[] =
      idOrAll === 'all'
        ? Array.from(this.items.values())
        : (this.items.get(idOrAll) ? [this.items.get(idOrAll)!] : []);

    const stopped: string[] = [];
    for (const rec of targets) {
      if (rec.status === 'queued' || rec.status === 'running') {
        rec.status = 'stopped';
        rec.currentAction = 'Interrupted (resumable)';
        if (!rec.summary) {
          rec.summary = buildInterruptedSummary(rec);
        }
        rec.liveSnippet = oneLineSnippet(rec.partialReply || rec.liveSnippet || 'Interrupted (resumable)');
        rec.abort?.abort();
        rec.endedAt = Date.now();
        this.pushLog(rec, { at: Date.now(), kind: 'system', text: 'Interrupted — partial progress preserved; resumable via send_to_subagent.' });
        this.emitNow('subagent_done', rec);
        stopped.push(rec.id);
      }
    }

    this.resolveWaiters();
    this.pumpQueue();
    return { stopped };
  }

  async wait(ids?: string[], waitMode: 'all' | 'any' = 'all', signal?: AbortSignal): Promise<SubagentSummary[]> {
    const hasExplicitIds = Array.isArray(ids) && ids.length > 0;
    const targetIds = hasExplicitIds
      ? ids!.filter((id) => this.items.has(id))
      : this.order.filter((id) => {
          const st = this.items.get(id)?.status;
          return st === 'queued' || st === 'running';
        });

    if (targetIds.length === 0) {
      return hasExplicitIds ? [] : this.list();
    }

    const isDone = (id: string) => {
      const st = this.items.get(id)?.status;
      return st === 'completed' || st === 'failed' || st === 'stopped';
    };

    const alreadySatisfied = waitMode === 'any'
      ? targetIds.some(isDone)
      : targetIds.every(isDone);

    if (alreadySatisfied) {
      for (const id of targetIds) {
        const rec = this.items.get(id);
        if (rec && isDone(id)) rec.reportedNote = true;
      }
      return targetIds.map((id) => this.toSummary(this.items.get(id)!));
    }

    for (const id of targetIds) this.activeWaitIds.add(id);

    return new Promise<SubagentSummary[]>((resolve) => {
      const idSet = new Set(targetIds);
      const onAbort = () => {
        waiter.cleanup();
        resolve(targetIds.map((id) => this.toSummary(this.items.get(id)!)));
      };
      const waiter: Waiter = {
        ids: idSet,
        mode: waitMode,
        resolve: (items) => {
          waiter.cleanup();
          resolve(items);
        },
        cleanup: () => {
          this.waiters.delete(waiter);
          for (const id of targetIds) this.activeWaitIds.delete(id);
          signal?.removeEventListener('abort', onAbort);
        },
      };

      this.waiters.add(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
  }

  /** True when the main agent turn is currently parked inside `wait_subagents`. */
  isWaiting(): boolean {
    return this.waiters.size > 0;
  }

  /**
   * Resolves all active `wait_subagents` promises immediately with current snapshots
   * WITHOUT stopping or cancelling any running/queued subagents.
   */
  yieldWaiters(): number {
    const active = Array.from(this.waiters);
    for (const waiter of active) {
      const ids = waiter.ids ? Array.from(waiter.ids) : this.order;
      const summaries = ids
        .map((id) => this.items.get(id))
        .filter((r): r is InternalSubagent => !!r)
        .map((r) => this.toSummary(r));
      waiter.resolve(summaries);
    }
    return active.length;
  }

  private resolveWaiters(): void {
    for (const waiter of Array.from(this.waiters)) {
      const ids = waiter.ids ? Array.from(waiter.ids) : this.order;
      const isDone = (id: string) => {
        const st = this.items.get(id)?.status;
        return st === 'completed' || st === 'failed' || st === 'stopped';
      };
      const satisfied = waiter.mode === 'any' ? ids.some(isDone) : ids.every(isDone);
      if (satisfied) {
        const summaries = ids
          .map((id) => this.items.get(id))
          .filter((r): r is InternalSubagent => !!r)
          .map((r) => {
            if (isDone(r.id)) r.reportedNote = true;
            return this.toSummary(r);
          });
        waiter.resolve(summaries);
      }
    }
  }

  private notifyCompletion(rec: InternalSubagent): void {
    if (rec.reportedNote || this.activeWaitIds.has(rec.id)) return;
    if (rec.status === 'stopped') return;
    rec.reportedNote = true;

    const statusLine = rec.status === 'completed'
      ? `completed (${rec.model}): ${clipText(rec.summary || 'done', 600)}`
      : `failed (${rec.model}): ${rec.error || 'unknown error'}`;

    this.pendingNotes.push(`- ${rec.id} [${rec.role}] ${statusLine}`);
    this.emit('note');
  }

  /**
   * Gracefully stops running abort controllers and persists partial progress/history to disk
   * so subagents survive app/worker restarts and can be resumed via send_to_subagent.
   */
  shutdown(): void {
    for (const rec of this.items.values()) {
      if (rec.pendingEmitTimer) {
        clearTimeout(rec.pendingEmitTimer);
        rec.pendingEmitTimer = null;
      }
      if (rec.status === 'queued' || rec.status === 'running') {
        rec.status = 'stopped';
        rec.currentAction = 'Interrupted (resumable)';
        rec.summary = buildInterruptedSummary(rec);
        rec.liveSnippet = oneLineSnippet(rec.partialReply || rec.liveSnippet || 'Interrupted (resumable)');
        rec.endedAt = Date.now();
        rec.abort?.abort();
      }
    }
    this.saveSnapshotToDisk(true);
  }

  async clear(): Promise<void> {
    this.stop('all');
    for (const rec of this.items.values()) {
      if (rec.pendingEmitTimer) clearTimeout(rec.pendingEmitTimer);
      if (rec.worktreePath) {
        await execFileAsync('git', ['worktree', 'remove', '--force', rec.worktreePath], {
          cwd: this.opts.getCwd(),
          windowsHide: true,
        }).catch(() => undefined);
      }
    }
    this.items.clear();
    this.order = [];
    this.pendingNotes = [];
    const file = this.persistFilePath();
    if (file) {
      try { fsSync.unlinkSync(file); } catch {}
    }
    this.emit('event', { type: 'subagent_cleared' } satisfies SubagentRuntimeEvent);
    this.emit('change');
  }
}

export function formatOrchestraLabel(config: { model?: string; orchestra?: OrchestraConfig }): string {
  const lead = config.model || 'lead';
  if (!config.orchestra?.enabled) return lead;
  const worker = config.orchestra.workerModel || lead;
  return `${lead} → ${worker}`;
}
