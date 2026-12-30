import fs from 'fs/promises';
import fsSync from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { mediaFromResult, mediaForPath, publicMedia, readMediaChunk, MediaRef } from './media.js';
import { setPhoneAttached } from '../tools/send-file.js';
import crypto from 'crypto';
import { Agent, getActionDescription } from '../core/loop.js';
import { History } from '../core/history.js';
import { SessionManager, ChatSession, SessionExecMode } from '../core/session.js';
import { AgentConfig, CouncilConfig, DEVX_VERSION, LLMProvider, Message, OrchestraConfig, PermissionGuard, TokenUsage, Tool, ToolSource } from '../core/types.js';
import { type CouncilRuntimeEvent, isCouncilReady, normalizeCouncilConfig } from '../core/council.js';
import { createCouncilTool } from '../tools/council.js';
import { SubagentManager, SUBAGENT_NOTE_MARK, resolveSubagentConfig } from '../core/orchestrator.js';
import { PlanExecuteSession, PlanExecutePhase, ORCHESTRATOR_EXECUTE_MARK, ORCHESTRATOR_REVIEW_MARK } from '../core/plan-execute.js';
import { buildSystemPrompt } from '../prompts/builder.js';
import { createProvider } from '../providers/index.js';
import { PHONE_CONTACT_PROMPT, createPhoneTools } from '../tools/phone.js';
import { getToolSource, lastPlanReady, resetPlanReady, resetTodoList, getTools, getSubagentWorkerTools, CapabilitySession, discoverAgentSkills, formatAgentSkillsCatalog } from '../tools/index.js';
import { codebaseMapEnabled } from '../core/local-config.js';
import { CLIConsoleGuard, buildPermissionRequest, isCredentialStore, isSecretFile, newPermissionMemory } from '../permissions/guard.js';
import { PERMISSION_TIMEOUT_MS } from '../permissions/timeout.js';
import { CostLedger } from '../core/cost.js';
import { UsageTracker } from '../core/usage.js';
import { contextBreakdown } from '../core/context-stats.js';
import { getModelContextInfo } from '../core/models.js';
import { refreshFormats } from '../core/formats.js';
import { refreshCapabilities } from '../core/capabilities.js';
import { MCPManager, discoverProjectMcpServers, hashProjectMcpServers, readClaudeServers, saveUserServers } from '../mcp/manager.js';
import { getBackgroundManager } from '../core/background.js';
import { globalSnapshotManager } from '../core/snapshot.js';
import { Checkpoint, createCheckpoint, diffCheckpoint, resolveCheckpoint, restoreCheckpoint } from '../core/checkpoint.js';
import { generateChatTitle, provisionalTitle } from '../core/title.js';
import { savePlanFile, planToMarkdown } from '../core/planfile.js';
import { effectiveReasoning, isLevel, withEffort } from '../core/reasoning.js';
import { modelAcceptsImages } from '../core/vision.js';
import { CustomCommandManager } from '../core/commands.js';
import { MemoryManager, memoryForPrompt } from '../core/memory.js';
import { ActivityFeed } from '../core/btw.js';
import { listProjectFiles } from '../core/file-list.js';
import { BtwChat } from '../cli/btw-agent.js';
import { SessionExporter } from '../cli/export.js';
import { messageDraft, messageLabel, timeAgo } from '../cli/rewind.js';
import { interaction } from '../core/interaction.js';
import { redactSecrets } from '../core/redact.js';
import { isPathInsideRoot, normalizePathForCompare, splitCliArgs } from '../core/win-proc.js';
import { COMPACT_MARK } from '../cli/transcript.js';
import { forProvider, loadRemoteConfig, patchGlobalConfig } from './config.js';
import { configureWebSearch } from '../core/web-search.js';
import {
  ExternalAgentSession,
  createExternalAgentLLMProvider,
  externalAgentEffortCaps,
  isExternalAgentProvider,
} from '../acp/index.js';

const execFileAsync = promisify(execFile);

const USER_AFTER_SUBAGENT_MARK = '\n\n[devx · user]\n';

/** Splits a user message that had internal `[devx · subagents]` notes prepended to it. */
function splitSubagentNoteAndUser(text: string): { noteText: string; userText: string | null } {
  const afterMark = text.slice(SUBAGENT_NOTE_MARK.length).trim();
  const explicitIdx = text.indexOf(USER_AFTER_SUBAGENT_MARK);
  if (explicitIdx >= 0) {
    const noteText = text.slice(SUBAGENT_NOTE_MARK.length, explicitIdx).trim();
    const userText = text.slice(explicitIdx + USER_AFTER_SUBAGENT_MARK.length).trim();
    return { noteText, userText: userText || null };
  }
  // Backward compatibility for already-saved history entries without the explicit marker.
  const sepIdx = afterMark.lastIndexOf('\n\n');
  if (sepIdx >= 0) {
    const tail = afterMark.slice(sepIdx + 2).trim();
    if (tail && !tail.startsWith('- sub_')) {
      return { noteText: afterMark.slice(0, sepIdx).trim(), userText: tail };
    }
  }
  return { noteText: afterMark, userText: null };
}

/** True when [file] is [folder] itself or under it, with symlinks followed (a link out of the folder is not in it). */
function insideFolder(folder: string, file: string): boolean {
  try {
    const root = fsSync.realpathSync.native(folder);
    const real = fsSync.realpathSync.native(file);
    return isPathInsideRoot(root, real);
  } catch { return false; }
}

/** What a session tells the phone, in order. `e` is the kind; everything else is its payload. */
export type RtEvent = { e: string; [key: string]: any };

export interface Attachment {
  name: string;
  mime: string;
  /** Where the host stored the file. */
  path: string;
}

export interface RuntimeOptions {
  cwd: string;
  /** Resume this saved chat; a new one is started when missing. */
  sessionId?: string;
  planMode?: boolean;
  yolo?: boolean;
  extra?: boolean;
  orchestra?: OrchestraConfig;
  clientType?: 'phone' | 'cli' | 'desktop';
  emit: (event: RtEvent) => void;
  /** Asks the host something (the phone's memory). */
  rpc: (method: string, params: any) => Promise<any>;
  /** For tests: a fake model. */
  providerFactory?: (config: any, light?: boolean) => LLMProvider;
  /**
   * How long an approval card waits for the phone before it denies itself, in ms; 0 waits as long as
   * it takes. The same minute as on the terminal, so a phone left in a pocket blocks nothing.
   */
  permissionTimeoutMs?: number;
}

const TOOL_RESULT_CAP = 6000;
const TOOL_ARGS_CAP = 1500;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_FILE = 200 * 1024;
export const BG_NOTE_MARK = '[devx · background tasks]';
export const ACTIVE_PLAN_NOTE_MARK = '[devx · active plan]';

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters)` : text);

/** One conversation, running in its own process and its own folder; what the phone sees of it. */
export class SessionRuntime {
  private opts: RuntimeOptions;
  private config: any = {};
  private trusted = false;
  private mcpPending = 0;
  private history = new History();
  private sessions!: SessionManager;
  private cost = new CostLedger();
  private planMode: boolean;
  private mcpReady: Promise<void> = Promise.resolve();
  private permissionMemory = newPermissionMemory();
  private checkpoints: Checkpoint[] = [];
  private abort: AbortController | null = null;
  private running = false;
  private pending: Array<{
    id: string;
    message: Message;
    command?: { kind: 'compact' | 'undo' | 'reset' | 'commit'; args?: string };
    meta: {
      id: string;
      text: string;
      files: string[];
      images: Array<{ name: string; mime: string; dataUrl: string }>;
    };
  }> = [];
  private urgentNext: Message | null = null;
  private titleAttempts = 0;
  private pendingReasoning: { text: string; sec: string; stats: string } | null = null;
  private lastCtxUsed = 0;
  private turnStartedAt = 0;
  private btwFeed = new ActivityFeed();
  private btwChat: BtwChat | null = null;
  private btwCtrl: AbortController | null = null;
  private btwSeq = 0;
  private profile: { name?: string; memory?: boolean; phone?: boolean; phoneTools?: boolean; clientType?: 'phone' | 'cli' | 'desktop' } = {};
  private seen = new Set<string>();
  private closed = false;
  private bgChangeListener: (() => void) | null = null;
  private subagents!: SubagentManager;
  private activeCouncil: Record<string, any> | null = null;
  private pendingCallLines: string[] = [];
  private activePlanExec: PlanExecuteSession | null = null;
  private externalSession: ExternalAgentSession | null = null;
  private userStopped = false;
  private activeGuard: PermissionGuard | null = null;
  private compactAbort: AbortController | null = null;
  private liveCompact: { text: string; startedAt: number; count: number; tokens: number } | null = null;
  private capabilitySession = new CapabilitySession();
  private pendingSystemPromptRefresh = false;
  private cachedRepoMap: string | null = null;
  private cachedSkillsCatalog: string | null = null;
  private needsActivePlanReminder = false;

  /** What is happening right now, for a phone that joins in the middle of a turn. */
  private live = {
    text: '',
    reasoning: '',
    tools: new Map<string, RtEvent>(),
    perm: null as RtEvent | null,
    ask: null as RtEvent | null,
    plan: null as RtEvent | null,
  };
  private permWaiters = new Map<string, (answer: string) => void>();
  private askWaiters = new Map<string, (answers: Array<string | null>) => void>();
  private planWaiters = new Map<string, (decision: { choice: string; note?: string }) => void>();

  constructor(opts: RuntimeOptions) {
    this.opts = opts;
    this.planMode = !!opts.planMode;
    if (opts.clientType) {
      this.profile.clientType = opts.clientType;
      this.profile.phone = opts.clientType === 'phone';
    }
  }

  private isPhoneClient(): boolean {
    if (this.profile.phone !== undefined) return this.profile.phone;
    if (this.profile.clientType !== undefined) return this.profile.clientType === 'phone';
    return false;
  }

  // ───────────────────────── start ─────────────────────────

  /** The pictures and files of this chat that the phone may fetch (by id), found from the tool results. */
  private media = new Map<string, MediaRef>();

  /** The phone shows a picture that the agent named by its path in an answer: it is registered, and the phone may then fetch it. */
  resolveMedia(paths: string[]): Array<{ path: string; error?: string } & Partial<ReturnType<typeof publicMedia>>> {
    return paths.slice(0, 12).map((p) => {
      const ref = mediaForPath(String(p), this.opts.cwd);
      if (!ref) return { path: String(p), error: 'not a file that can be shown' };
      // The phone may look at what this chat works on: a file of its folder, or one a tool of this chat already showed.
      // Secrets are never handed over on a name alone (a key in ~/.ssh, a .env, .devxrc.json), and neither is the rest of
      // the computer: what the chat showed, or the folder it works in.
      // The checks are about the file the name leads to: `notes.txt` inside the folder may be a link to a .env, and the
      // phone would be given the key, not the notes.
      const known = this.media.has(ref.id);
      const real = (() => { try { return fsSync.realpathSync(ref.path); } catch { return ref.path; } })();
      if (!known && (isCredentialStore(real) || isSecretFile(real))) return { path: String(p), error: 'a secret file is not shown to a phone' };
      if (!known && !insideFolder(this.opts.cwd, ref.path)) return { path: String(p), error: 'only a file of this chat\'s folder can be shown' };
      this.media.set(ref.id, ref);
      return { path: String(p), ...publicMedia(ref) };
    });
  }

  /** A piece of a picture or file of this chat, for the phone. Only what this chat's tools showed or sent can be asked for. */
  async fileChunk(id: string, offset: number, len: number) {
    const ref = this.media.get(id);
    if (!ref) throw new Error('That file is not part of this chat.');
    return readMediaChunk(ref, offset, len);
  }

  async init(): Promise<void> {
    setPhoneAttached(this.isPhoneClient());
    const loaded = await loadRemoteConfig(this.opts.cwd);
    this.config = loaded.config;
    this.trusted = loaded.trusted;
    this.mcpPending = loaded.mcpPending;
    MemoryManager.enabled = this.config.enableMemory !== false;
    // The service chosen in ~/.devxrc.json (web_search runs inside this process too).
    configureWebSearch(this.config);
    this.sessions = new SessionManager(this.config.model, this.planMode);
    this.sessions.getSession().cwd = this.opts.cwd;

    if (this.opts.sessionId) {
      const saved = await SessionManager.loadSession(this.opts.sessionId);
      if (!saved) throw new Error('That chat no longer exists.');
      this.adopt(saved);
    } else {
      if (this.opts.extra !== undefined) {
        this.config.autoApproveAll = this.opts.extra;
        if (this.opts.extra) this.config.autoApprove = true;
      }
      if (this.opts.yolo !== undefined) {
        this.config.autoApprove = this.opts.yolo;
        if (!this.opts.yolo) this.config.autoApproveAll = false;
      }
      if (this.opts.orchestra) {
        this.config.orchestra = { ...(this.config.orchestra || {}), ...this.opts.orchestra };
      }
      this.sessions.setExecMode(this.currentExecMode());
      this.sessions.setOrchestra(this.config.orchestra);
      this.history = new History();
      this.history.addMessage({ role: 'system', content: await this.systemPrompt() });
    }
    this.initSubagentManager();
    this.installInteraction();
    const bg = getBackgroundManager();
    this.bgChangeListener = () => {
      this.emit({ e: 'tasks', tasks: this.tasks() });
    };
    bg.on('change', this.bgChangeListener);
    void this.refreshEndpoint().then(() => this.emitState());
    // (Tests use a fake model and must not start the MCP servers of whoever runs them.)
    if (!this.opts.providerFactory) this.mcpReady = MCPManager.getInstance()
      .init(undefined, this.config.projectMcpTrusted === true)
      .then(async () => { this.history.updateSystemPrompt(await this.systemPrompt()); })
      .catch(() => undefined);
  }

  private adopt(saved: ChatSession): void {
    this.checkpoints.length = 0;
    this.sessions.setLoadedSession(saved);
    this.history = new History();
    for (const m of saved.messages) this.history.addMessage(m);
    // A chat that was saved in the middle of a tool comes back with a call nobody answered.
    this.history.repairToolCalls();
    const defs = this.tools().current().map((t) => t.definition);
    this.lastCtxUsed = contextBreakdown(this.history.getMessages(), defs, this.config.maxContextTokens || 100000).inUse;
    if (!this.opts.providerFactory) {
      MCPManager.getInstance().resetLoaded();
      MCPManager.getInstance().restoreLoaded(saved.messages);
    }
    if (saved.model) {
      this.config = { ...this.config, model: saved.model };
      this.config.maxContextTokens = getModelContextInfo(saved.model).limit;
    }
    if (saved.planMode !== undefined) this.planMode = saved.planMode;
    if (saved.execMode === 'extra') {
      this.config = { ...this.config, autoApprove: true, autoApproveAll: true };
    } else if (saved.execMode === 'yolo') {
      this.config = { ...this.config, autoApprove: true, autoApproveAll: false };
    } else if (saved.execMode === 'agent') {
      this.config = { ...this.config, autoApprove: false, autoApproveAll: false };
    }
    if (saved.orchestra) {
      this.config = { ...this.config, orchestra: { ...(this.config.orchestra || {}), ...saved.orchestra } };
    }
    this.cost.restore(saved.totalCost || 0, saved.costEstimated === true);
    UsageTracker.getInstance().restoreCost(saved.totalCost || 0, saved.costEstimated === true, saved.usage);
    if (saved.usage?.lastPromptTokens && !this.lastCtxUsed) {
      this.lastCtxUsed = saved.usage.lastPromptTokens;
    }
    if (saved.title && saved.title !== 'New Session') this.titleAttempts = 2;
    this.cachedRepoMap = null;
    this.cachedSkillsCatalog = null;
    this.capabilitySession.reset();
    if (!this.planMode && this.activeTodoList().length > 0) {
      this.needsActivePlanReminder = true;
    }
    // The system prompt of a saved chat is from then: it is written again for today's folder and mode.
    void this.systemPrompt().then((p) => this.history.updateSystemPrompt(p));
  }

  private async getStableRepoMap(): Promise<string> {
    if (!codebaseMapEnabled(this.config)) return '';
    if (this.cachedRepoMap !== null) return this.cachedRepoMap;
    try {
      const { RepoMapGenerator } = await import('../core/repomap.js');
      this.cachedRepoMap = await RepoMapGenerator.generate(this.opts.cwd);
    } catch {
      this.cachedRepoMap = '';
    }
    return this.cachedRepoMap;
  }

  private getStableSkillsCatalog(): string {
    if (this.cachedSkillsCatalog !== null) return this.cachedSkillsCatalog;
    try {
      this.cachedSkillsCatalog = formatAgentSkillsCatalog(discoverAgentSkills(this.opts.cwd));
    } catch {
      this.cachedSkillsCatalog = '';
    }
    return this.cachedSkillsCatalog;
  }

  private async systemPrompt(phase?: PlanExecutePhase): Promise<string> {
    const orch = this.config.orchestra;
    let prompt = await buildSystemPrompt(
      this.planMode,
      this.config,
      'main',
      {
        enabled: !!orch?.enabled,
        isSwarmTurn: this.subagents?.isSwarmTurn(),
        workerModel: orch?.workerModel,
        maxConcurrent: orch?.maxConcurrent,
        isolation: orch?.isolation,
        phase,
      },
      {
        lazyCapabilities: true,
        capabilitySession: this.capabilitySession,
        repoMapOverride: await this.getStableRepoMap(),
        skillsCatalogOverride: this.getStableSkillsCatalog(),
      },
    );
    const isPhone = this.isPhoneClient();
    if (isPhone) {
      prompt += `\n\nPHONE CHAT\nThis chat is open on the person's phone. Use \`send_file\` to attach files, photos, documents, or archives; images inspected with \`read_file\` also appear on the phone. Use \`devx-reply\` (a JSON array of 2-4 short options at the end of a message) when asking clear choice questions. Use \`mermaid\`, \`devx-table\`, or \`devx-chart\` fenced blocks only when clearly better than plain text.`;
    }
    if (this.profile.name) {
      if (isPhone) {
        prompt += `\n\nTHE PERSON\nYou are talking with ${this.profile.name} through the devx app on their phone. Address them by name only when it is natural.`;
        if (this.profile.memory) {
          prompt += ` Their phone keeps notes about them (preferences, facts they asked to remember). When you need something personal that you do not know, look it up with the 'phone_memory' tool instead of asking again; never repeat what you find there beyond what the task needs.`;
        }
      } else {
        prompt += `\n\nTHE PERSON\nYou are talking with ${this.profile.name}${this.profile.clientType === 'desktop' ? ' in DevX Desktop on their computer' : ''}. Address them by name only when it is natural.`;
      }
    }
    if (this.profile.phoneTools) {
      prompt += PHONE_CONTACT_PROMPT;
    }
    return prompt;
  }

  /** Latest incomplete todo_list saved in this session's history, if any. */
  private activeTodoList(): Array<{ text?: string; content?: string; status: string }> {
    const msgs = this.history.getMessages();
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.role !== 'tool' || typeof m.content !== 'string' || !m.content.includes('"todo_list"')) continue;
      try {
        const parsed = JSON.parse(m.content);
        if (parsed?.type === 'todo_list' && Array.isArray(parsed.tasks) && parsed.tasks.length > 0) {
          const hasOpen = parsed.tasks.some((t: any) => t?.status && t.status !== 'completed');
          return hasOpen ? parsed.tasks : [];
        }
      } catch {}
    }
    return [];
  }

  private installInteraction(): void {
    interaction.askQuestions = (questions) => new Promise((resolve) => {
      const id = crypto.randomBytes(4).toString('hex');
      const ev: RtEvent = { e: 'ask', id, questions };
      this.live.ask = ev;
      this.askWaiters.set(id, (answers) => {
        this.live.ask = null;
        this.emit({ e: 'ask_done', id });
        resolve(questions.map((q, i) => ({ question: q.question, answer: answers[i] ?? undefined })));
      });
      this.emit(ev);
    });
  }

  // ───────────────────────── what the phone may change ─────────────────────────

  setProfile(profile: { name?: string; memory?: boolean; phone?: boolean; phoneTools?: boolean; clientType?: 'phone' | 'cli' | 'desktop' }): void {
    const nextName = profile.name?.slice(0, 60);
    const nextMemory = !!profile.memory;
    const nextClientType = profile.clientType ?? this.profile.clientType;
    const nextPhone = profile.phone !== undefined
      ? !!profile.phone
      : (profile.clientType !== undefined ? profile.clientType === 'phone' : this.profile.phone);
    const nextPhoneTools = profile.phoneTools !== undefined ? !!profile.phoneTools : !!this.profile.phoneTools;
    const changed = nextName !== this.profile.name
      || nextMemory !== !!this.profile.memory
      || nextPhone !== this.profile.phone
      || nextPhoneTools !== !!this.profile.phoneTools
      || nextClientType !== this.profile.clientType;
    this.profile = { name: nextName, memory: nextMemory, phone: nextPhone, phoneTools: nextPhoneTools, clientType: nextClientType };
    setPhoneAttached(this.isPhoneClient());
    if (changed) {
      if (this.running) {
        this.pendingSystemPromptRefresh = true;
      } else {
        void this.systemPrompt().then((p) => this.history.updateSystemPrompt(p));
      }
    }
  }

  private currentExecMode(): SessionExecMode {
    if (this.config.autoApprove && this.config.autoApproveAll) return 'extra';
    if (this.config.autoApprove) return 'yolo';
    return 'agent';
  }

  async setMode(opts: { plan?: boolean; yolo?: boolean; extra?: boolean }): Promise<void> {
    if (opts.plan !== undefined && opts.plan !== this.planMode) {
      this.planMode = opts.plan;
      this.history.updateSystemPrompt(await this.systemPrompt());
    }
    if (opts.yolo !== undefined) {
      this.config.autoApprove = opts.yolo;
      if (!opts.yolo) this.config.autoApproveAll = false;
    }
    if (opts.extra !== undefined) {
      this.config.autoApproveAll = opts.extra;
      if (opts.extra) this.config.autoApprove = true;
    }
    this.sessions.setExecMode(this.currentExecMode());
    if (this.history.getMessages().some((m) => m.role !== 'system')) {
      if (this.running) {
        this.capture();
      } else {
        await this.save();
      }
    }
    this.emitState();
  }

  /**
   * Asks the endpoint what the model can do (reasoning levels, price) and which wire formats it speaks, as the terminal does.
   * Without it a gateway model shows fewer levels and its Claude models would go out in the wrong format.
   */
  private async refreshEndpoint(): Promise<void> {
    if (this.opts.providerFactory || isExternalAgentProvider(this.config.provider)) return;
    await Promise.all([refreshCapabilities(this.config), refreshFormats(this.config)]).catch(() => null);
  }

  private initSubagentManager(): void {
    this.subagents = new SubagentManager({
      sessionId: this.sessions.getSession().id,
      persist: !this.opts.providerFactory,
      getCwd: () => this.opts.cwd,
      getConfig: () => this.config,
      getGuard: () => this.activeGuard ?? new CLIConsoleGuard(this.config.autoApprove, [...(this.config.bashAllowlist || [])], {
        extra: !!this.config.autoApproveAll,
        remote: true,
        memory: this.permissionMemory,
      }),
      getWorkerTools: getSubagentWorkerTools,
      onUsage: (u) => this.onUsage(u),
      providerFactory: this.opts.providerFactory ? (cfg) => this.opts.providerFactory!(cfg, false) : undefined,
    });
    this.subagents.on('event', (ev) => {
      if (ev.type === 'subagent_cleared') {
        this.emit({ e: 'subagent_cleared' });
      } else {
        this.emit({ e: ev.type, subagent: ev.subagent });
      }
      if (ev.type === 'subagent_spawned' || ev.type === 'subagent_done') {
        this.emitState();
      }
    });
    this.subagents.on('note', () => {
      if (!this.running && !this.closed && !this.userStopped && this.subagents.hasNotes()) {
        void this.turn({ role: 'user', content: this.subagents.takeNotes(), at: Date.now() });
      }
    });
  }

  async setOrchestra(opts: Partial<OrchestraConfig> & { persist?: boolean }): Promise<RtEvent['orchestra']> {
    const prev = (this.config.orchestra || {}) as OrchestraConfig;
    const next: OrchestraConfig = {
      ...prev,
      ...(opts.enabled !== undefined ? { enabled: !!opts.enabled } : {}),
      ...(opts.workerProvider !== undefined ? { workerProvider: opts.workerProvider || undefined } : {}),
      ...(opts.workerModel !== undefined ? { workerModel: opts.workerModel || undefined } : {}),
      ...(opts.workerEffort !== undefined ? { workerEffort: opts.workerEffort } : {}),
      ...(opts.maxConcurrent !== undefined ? { maxConcurrent: Math.max(1, Math.min(20, Math.floor(Number(opts.maxConcurrent) || 6))) } : {}),
      ...(opts.maxTotalPerRun !== undefined ? { maxTotalPerRun: Math.max(1, Math.min(100, Math.floor(Number(opts.maxTotalPerRun) || 100))) } : {}),
      ...(opts.isolation === 'worktree' || opts.isolation === 'shared' ? { isolation: opts.isolation } : {}),
      ...(opts.autoApproveWorkers !== undefined ? { autoApproveWorkers: !!opts.autoApproveWorkers } : {}),
    };
    this.config = { ...this.config, orchestra: next };
    this.sessions.setOrchestra(next);
    // Emit immediately and return without blocking on AST repomap / disk persistence so Desktop & CLI controls respond instantaneously.
    this.emitState();
    void this.systemPrompt()
      .then((prompt) => {
        if (this.config.orchestra === next) {
          this.history.updateSystemPrompt(prompt);
        }
      })
      .catch(() => null);
    if (opts.persist !== false && !this.opts.providerFactory) {
      void patchGlobalConfig((c) => { c.orchestra = next; }).catch(() => null);
    }
    if (this.history.getMessages().some((m) => m.role !== 'system')) {
      if (this.running) this.capture();
      else void this.save().catch(() => null);
    }
    return this.state().orchestra;
  }

  setCouncilConfig(raw: Partial<CouncilConfig>): void {
    const next = normalizeCouncilConfig(raw);
    this.config = { ...this.config, council: next };
    void this.systemPrompt()
      .then((prompt) => {
        if (this.config.council === next) {
          this.history.updateSystemPrompt(prompt);
        }
      })
      .catch(() => null);
  }

  listSubagents() {
    return this.subagents?.list() ?? [];
  }

  inspectSubagent(id: string) {
    return this.subagents?.inspect(id) ?? null;
  }

  async sendToSubagent(id: string, message: string) {
    return this.subagents.send(id, message);
  }

  stopSubagent(idOrAll: string) {
    return this.subagents.stop(idOrAll);
  }

  private closeExternalSession(): void {
    try { this.externalSession?.close(); } catch {}
    this.externalSession = null;
  }

  /** Another model (and perhaps another provider) for this chat. */
  async setModel(providerId: string | undefined, model: string): Promise<void> {
    const provider = providerId || this.config.provider;
    if (provider !== this.config.provider) {
      this.closeExternalSession();
    }
    this.config = forProvider(this.config, provider, model);
    this.sessions.getSession().model = model;
    if (!isExternalAgentProvider(provider)) {
      void this.refreshEndpoint().then(() => this.emitState());
    }
    this.emitState();
  }

  setEffort(level: string | null): { ok: boolean; why?: string } {
    const isExt = isExternalAgentProvider(this.config.provider);
    const caps = isExt
      ? externalAgentEffortCaps(this.config.provider, this.config.model)
      : effectiveReasoning({ ...this.config, effortOverride: undefined }).caps;
    const normalized = level === 'medium' ? 'normal' : level === 'none' ? 'off' : level;
    if (normalized === null || normalized === 'auto') {
      this.config.effortOverride = '';
      this.config.effort = withEffort(this.config.effort, this.config.model, null);
      void patchGlobalConfig((c) => { c.effort = withEffort(c.effort, this.config.model, null); }).catch(() => null);
    } else if (!caps.supported) {
      return { ok: false, why: `${this.config.model} has no reasoning setting.` };
    } else if (!isLevel(normalized) || !caps.levels.includes(normalized)) {
      return { ok: false, why: `${this.config.model} offers: ${caps.levels.join(', ')}.` };
    } else {
      this.config.effortOverride = normalized;
      this.config.effort = withEffort(this.config.effort, this.config.model, normalized);
      void patchGlobalConfig((c) => { c.effort = withEffort(c.effort, this.config.model, normalized); }).catch(() => null);
    }
    this.emitState();
    return { ok: true };
  }

  async trustFolder(): Promise<void> {
    const projectServers = discoverProjectMcpServers(this.opts.cwd);
    await patchGlobalConfig((c) => {
      c.trustedProjects = { ...(c.trustedProjects || {}), [this.opts.cwd]: true };
      if (projectServers.length > 0) {
        c.trustedMcp = { ...(c.trustedMcp || {}), [this.opts.cwd]: hashProjectMcpServers(projectServers) };
      }
    });
    const loaded = await loadRemoteConfig(this.opts.cwd);
    this.config = { ...loaded.config, model: this.config.model, provider: this.config.provider, baseUrl: this.config.baseUrl, apiKey: this.config.apiKey, maxContextTokens: this.config.maxContextTokens };
    this.trusted = loaded.trusted;
    this.mcpPending = loaded.mcpPending;
    if (projectServers.length > 0) {
      await MCPManager.getInstance().init(undefined, true).catch(() => null);
    }
    // A trusted project may set its own web search (a key of its own): the settings come from the fresh read.
    configureWebSearch(this.config);
    this.emitState();
  }

  // ───────────────────────── events ─────────────────────────

  private emit(event: RtEvent): void {
    if (this.closed) return;
    this.opts.emit(event);
  }

  state(): RtEvent {
    const isExt = isExternalAgentProvider(this.config.provider);
    const { caps, level } = isExt
      ? (() => {
          const extCaps = externalAgentEffortCaps(this.config.provider, this.config.model);
          const rawSaved = this.config.effortOverride || this.config.effort?.[this.config.model] || null;
          const norm = rawSaved === 'medium' ? 'normal' : rawSaved === 'none' ? 'off' : rawSaved;
          const chosen = norm && extCaps.levels.includes(norm) ? norm : null;
          return { caps: extCaps, level: chosen };
        })()
      : effectiveReasoning(this.config);
    const workerModel = this.config.orchestra?.workerModel || this.config.model;
    const workerProvider = this.config.orchestra?.workerProvider || this.config.provider;
    const workerBaseUrl =
      (workerProvider && this.config.baseUrls?.[workerProvider]) || this.config.baseUrl;
    const { caps: workerCaps } = effectiveReasoning({
      ...this.config,
      model: workerModel,
      provider: workerProvider,
      baseUrl: workerBaseUrl,
    });
    const session = this.sessions.getSession();
    return {
      e: 'state',
      id: session.id,
      title: session.title,
      cwd: this.opts.cwd,
      running: this.running,
      plan: this.planMode,
      yolo: !!this.config.autoApprove,
      extra: !!this.config.autoApprove && !!this.config.autoApproveAll,
      model: this.config.model,
      provider: this.config.provider,
      effort: { supported: caps.supported, levels: caps.levels, level: level ?? null, alwaysOn: caps.alwaysOn },
      cost: this.cost.total,
      costEstimated: this.cost.estimated,
      ctx: { used: this.lastCtxUsed, limit: this.config.maxContextTokens || 100000 },
      trusted: this.trusted,
      mcpPending: this.mcpPending,
      queued: this.pending.length,
      orchestra: {
        enabled: !!this.config.orchestra?.enabled,
        workerProvider: this.config.orchestra?.workerProvider ?? null,
        workerModel: this.config.orchestra?.workerModel ?? null,
        workerEffort: this.config.orchestra?.workerEffort ?? null,
        workerEffortCaps: {
          supported: workerCaps.supported,
          levels: [...workerCaps.levels],
          alwaysOn: !!workerCaps.alwaysOn,
        },
        maxConcurrent: this.config.orchestra?.maxConcurrent ?? 6,
        isolation: this.config.orchestra?.isolation ?? 'shared',
        autoApproveWorkers: !!this.config.orchestra?.autoApproveWorkers,
      },
      subagentCounts: this.subagents?.counts() ?? { total: 0, running: 0, queued: 0, completed: 0, failed: 0 },
    };
  }

  private emitState(): void {
    this.emit(this.state());
  }

  private queuePreview() {
    return this.pending.map((p) => p.meta);
  }

  private emitQueue(): void {
    this.emit({ e: 'queue', items: this.queuePreview() });
  }

  private buildFeedItems(onMedia?: (ref: MediaRef) => void, includeToolImages = true): any[] {
    const archive = this.sessions.getCompactedArchive();
    const items: any[] = [];
    if (archive.length > 0) {
      for (const seg of archive) {
        const segItems = snapshotItems(seg.messages, this.opts.cwd, onMedia, includeToolImages).map((it) => ({
          ...it,
          archived: true,
        }));
        items.push(...segItems);
        items.push({
          k: 'compact',
          text: seg.summary,
          before: seg.before,
          after: seg.after,
          count: seg.count,
          seconds: seg.seconds,
          originals: extractCompactOriginals(seg.messages),
        });
      }
      const tailItems = snapshotItems(this.history.getMessages(), this.opts.cwd, onMedia, includeToolImages);
      // The latest archived segment already emitted its full metadata compact card.
      if (tailItems.length > 0 && tailItems[0]?.k === 'compact') {
        items.push(...tailItems.slice(1));
      } else {
        items.push(...tailItems);
      }
      return items;
    }
    return snapshotItems(this.history.getMessages(), this.opts.cwd, onMedia, includeToolImages);
  }

  /** The conversation so far, shaped for the phone, with what is going on right now. */
  snapshot(limit = 120, opts?: { includeToolImages?: boolean }): RtEvent {
    const includeToolImages = opts?.includeToolImages ?? true;
    const items = this.buildFeedItems((ref) => this.media.set(ref.id, ref), includeToolImages);
    const ordered = items;
    const effectiveLimit = limit > 0 ? limit : ordered.length;
    const more = Math.max(0, ordered.length - effectiveLimit);
    return {
      e: 'snapshot',
      state: this.state(),
      items: effectiveLimit === ordered.length ? ordered : ordered.slice(-effectiveLimit),
      more,
      tasks: this.tasks(),
      subagents: this.subagents?.list() ?? [],
      queue: this.queuePreview(),
      liveCompact: this.liveCompact,
      // A plan that waits for the person is live too: the turn is over (the model is idle), but the card must not vanish
      // from a chat that is opened again, or its buttons are gone for good.
      live: this.running || this.live.plan || this.live.perm || this.live.ask ? {
        text: this.live.text,
        reasoning: clip(this.live.reasoning, 20000),
        tools: [...this.live.tools.values()],
        perm: this.live.perm
          ? {
              ...this.live.perm,
              remainingMs: typeof this.live.perm.deadline === 'number'
                ? Math.max(0, this.live.perm.deadline - Date.now())
                : undefined,
            }
          : null,
        ask: this.live.ask,
        plan: this.live.plan,
        startedAt: this.turnStartedAt,
      } : null,
    };
  }

  // ───────────────────────── a turn ─────────────────────────

  private enqueueCommand(kind: 'compact' | 'undo' | 'reset' | 'commit', label: string, args?: string): void {
    const id = crypto.randomUUID().slice(0, 8);
    this.pending.push({
      id,
      message: { role: 'user', content: label },
      command: { kind, args },
      meta: { id, text: label, files: [], images: [] },
    });
    this.emitQueue();
    this.emitState();
    this.emit({ e: 'queued', n: this.pending.length, text: label });
  }

  private async drainPending(): Promise<void> {
    while (!this.closed && !this.running && this.pending.length > 0) {
      const next = this.pending.shift()!;
      this.emitQueue();
      this.emitState();
      if (next.command) {
        try {
          if (next.command.kind === 'compact') {
            await this.compactHistory();
          } else if (next.command.kind === 'undo') {
            const res = await this.undo();
            if (res?.text) this.emit({ e: res.ok ? 'system' : 'error', text: res.text, ...(res.ok ? {} : { fatal: false }) });
          } else if (next.command.kind === 'reset') {
            await this.reset();
            return;
          } else if (next.command.kind === 'commit') {
            const preview = await this.gitCommitPreview(next.command.args);
            if (!preview.ok || !preview.message) {
              this.emit({ e: 'error', text: preview.error || 'Commit failed', fatal: false });
            } else {
              const res = await this.gitCommit(preview.message);
              if (res.ok) this.emit({ e: 'system', text: `Committed: ${res.message}` });
              else this.emit({ e: 'error', text: res.error || 'Commit failed', fatal: false });
            }
          }
        } catch (err: any) {
          this.emit({ e: 'error', text: err?.message ?? String(err), fatal: false });
        }
        continue;
      }
      void this.turn(next.message);
      return;
    }
  }

  /** A message from the phone: starts a turn, wakes a waiting subagent turn, or joins the queue. */
  async send(text: string, attachments: Attachment[] = []): Promise<{ queued: boolean }> {
    const trimmed = text.trim();
    if (this.running && attachments.length === 0) {
      if (trimmed === '/compact') {
        this.enqueueCommand('compact', '/compact');
        return { queued: true };
      }
      if (trimmed === '/undo') {
        this.enqueueCommand('undo', '/undo');
        return { queued: true };
      }
      if (trimmed === '/clear') {
        this.enqueueCommand('reset', '/clear');
        return { queued: true };
      }
      if (trimmed === '/commit' || trimmed.startsWith('/commit ')) {
        const args = trimmed.slice(7).trim() || undefined;
        this.enqueueCommand('commit', trimmed, args);
        return { queued: true };
      }
    }
    const message = await this.toMessage(text, attachments);
    if (this.running) {
      // If the main turn is only parked inside `wait_subagents`, yield the wait immediately
      // and answer the user right away without stopping any running subagents.
      if (this.subagents?.isWaiting()) {
        this.urgentNext = message;
        this.subagents.yieldWaiters();
        this.abort?.abort();
        this.resolveOpen();
        return { queued: false };
      }
      const images: Array<{ name: string; mime: string; dataUrl: string }> = [];
      const files: string[] = [];
      let imgIdx = 0;
      for (const a of attachments) {
        if (a.mime.startsWith('image/')) {
          const msgImg = message.images?.[imgIdx++];
          let dataUrl = msgImg?.dataUrl ?? '';
          if (!dataUrl) {
            try {
              const buf = await fs.readFile(a.path);
              if (buf.length <= MAX_IMAGE_BYTES) {
                dataUrl = `data:${a.mime};base64,${buf.toString('base64')}`;
              }
            } catch {
              // ignore unreadable preview
            }
          }
          images.push({ name: a.name, mime: a.mime, dataUrl });
        } else {
          files.push(a.name);
        }
      }
      const id = `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      this.pending.push({
        id,
        message,
        meta: { id, text, files, images },
      });
      this.emit({ e: 'queued', n: this.pending.length, text: text.slice(0, 200) });
      this.emitQueue();
      this.emitState();
      return { queued: true };
    }
    void this.turn(message);
    return { queued: false };
  }

  removeQueued(id: string) {
    const idx = this.pending.findIndex((p) => p.id === id);
    if (idx < 0) return { ok: false };
    const [removed] = this.pending.splice(idx, 1);
    this.emitQueue();
    this.emitState();
    return { ok: true, item: removed.meta };
  }

  sendQueuedNow(id: string): boolean {
    const idx = this.pending.findIndex((p) => p.id === id);
    if (idx < 0) return false;
    const [entry] = this.pending.splice(idx, 1);
    this.emitQueue();
    this.emitState();
    if (this.running) {
      // Abort only the active turn without wiping remaining queued items or urgentNext.
      this.urgentNext = entry.message;
      this.abort?.abort();
      this.resolveOpen();
    } else {
      void this.turn(entry.message);
    }
    return true;
  }

  private async toMessage(text: string, attachments: Attachment[]): Promise<Message> {
    const images: NonNullable<Message['images']> = [];
    const blocks: string[] = [];
    const vision = modelAcceptsImages(this.config.model) !== false;
    for (const a of attachments) {
      try {
        const stat = await fs.stat(a.path);
        if (a.mime.startsWith('image/') && vision && stat.size <= MAX_IMAGE_BYTES) {
          const data = await fs.readFile(a.path);
          images.push({ path: a.path, dataUrl: `data:${a.mime};base64,${data.toString('base64')}` });
          continue;
        }
        if (stat.size <= MAX_TEXT_FILE && isTextual(a.mime, a.name)) {
          blocks.push(`[Attached file: ${a.path}]\n\`\`\`\n${await fs.readFile(a.path, 'utf8')}\n\`\`\``);
          continue;
        }
        blocks.push(`[Attached file saved at: ${a.path} (${a.mime}, ${stat.size} bytes). Open it with your tools if you need it.]`);
      } catch {
        blocks.push(`[Attachment ${a.name} could not be read]`);
      }
    }
    const content = blocks.length > 0 ? `${text}\n\n--- Attached Files ---\n${blocks.join('\n\n')}` : text;
    return { role: 'user', content, images: images.length > 0 ? images : undefined, at: Date.now() };
  }

  private makeProvider(light = false): LLMProvider {
    if (!this.opts.providerFactory && isExternalAgentProvider(this.config.provider)) {
      return createExternalAgentLLMProvider({
        providerId: this.config.provider,
        model: this.config.model,
        cwd: this.opts.cwd,
        effort: light ? 'low' : (this.config.effortOverride || this.config.effort?.[this.config.model] || undefined),
      });
    }
    return this.opts.providerFactory ? this.opts.providerFactory(this.config, light) : createProvider(this.config, { light });
  }

  private sideProvider(): LLMProvider {
    const inner = this.makeProvider(true);
    const provider: LLMProvider = {
      id: inner.id,
      chat: async (request) => {
        const res = await inner.chat(request);
        if (res.usage) this.cost.add(res.usage);
        return res;
      },
    };
    if (typeof inner.chatStream === 'function') {
      const innerStream = inner.chatStream.bind(inner);
      const cost = this.cost;
      provider.chatStream = async function* (request) {
        let finalRes = { content: '' as string | null } as any;
        for await (const chunk of innerStream(request)) {
          if (chunk.type === 'done') {
            if (chunk.response?.usage) cost.add(chunk.response.usage);
            finalRes = chunk.response;
          }
          yield chunk;
        }
        return finalRes;
      };
    }
    return provider;
  }

  private recordCouncilEvent(ev: CouncilRuntimeEvent): void {
    const capText = (v: unknown) => {
      const s = typeof v === 'string' ? v : '';
      return s.length > 24000 ? `${s.slice(0, 24000)}\n… (${s.length - 24000} more characters)` : s;
    };
    if (ev.type === 'council_start') {
      this.activeCouncil = {
        id: ev.id,
        topic: ev.topic,
        goal: ev.goal,
        draft: capText(ev.draft),
        totalRounds: ev.totalRounds,
        chairman: ev.chairman,
        status: 'running',
        currentPhase: 'round',
        currentRound: 1,
        announcement: 'Собираем участников Консилиума…',
        members: ev.members,
        rounds: {},
        startedAt: ev.startedAt,
      };
      return;
    }
    const cur = this.activeCouncil;
    if (!cur || cur.id !== ev.id) return;
    if (ev.type === 'council_phase') {
      cur.currentPhase = ev.phase === 'synthesis' ? 'synthesis' : 'round';
      cur.currentRound = ev.round;
      cur.announcement = ev.announcement;
    } else if (ev.type === 'council_member_update') {
      const run = {
        memberId: ev.memberId,
        status: ev.status,
        role: ev.role,
        provider: ev.provider,
        model: ev.model,
        reasoning: capText(ev.reasoning),
        content: capText(ev.content),
        ...(typeof ev.startedAt === 'number' ? { startedAt: ev.startedAt } : {}),
        ...(typeof ev.endedAt === 'number' ? { endedAt: ev.endedAt } : {}),
        ...(typeof ev.tokensIn === 'number' ? { tokensIn: ev.tokensIn } : {}),
        ...(typeof ev.tokensOut === 'number' ? { tokensOut: ev.tokensOut } : {}),
        ...(typeof ev.cost === 'number' ? { cost: ev.cost } : {}),
        ...(typeof ev.error === 'string' ? { error: ev.error } : {}),
      };
      if (ev.memberId === '__synthesis__') {
        cur.synthesis = run;
      } else {
        const r = Number(ev.round) || cur.currentRound || 1;
        cur.rounds = cur.rounds || {};
        cur.rounds[r] = cur.rounds[r] || {};
        cur.rounds[r][ev.memberId] = run;
      }
    } else if (ev.type === 'council_done') {
      cur.status = ev.status;
      cur.currentPhase = 'done';
      cur.announcement =
        ev.status === 'completed'
          ? 'Консилиум завершил обсуждение'
          : ev.status === 'aborted'
            ? 'Обсуждение прервано'
            : (ev.error ? `Ошибка: ${ev.error}` : 'Ошибка обсуждения');
      cur.finalAnswer = capText(ev.finalAnswer);
      cur.totalTokens = ev.totalTokens;
      cur.totalCost = ev.totalCost;
      cur.durationMs = ev.durationMs;
      cur.endedAt = ev.endedAt;
      if (ev.error) cur.error = ev.error;
    }
  }

  private attachCouncilToHistory(toolCallId: string): void {
    const snap = this.activeCouncil;
    if (!snap) return;
    const msgs = this.history.getMessages();
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.role === 'tool' && m.tool_call_id === toolCallId) {
        m.council = JSON.parse(JSON.stringify(snap));
        break;
      }
    }
    this.activeCouncil = null;
  }

  recordCallTranscript(line: string): void {
    const trimmed = String(line ?? '').trim();
    if (!trimmed) return;
    const msgs = this.history.getMessages();
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.role === 'user') break;
      if (m.role === 'tool' && (m.name === 'phone_call' || m.name === 'phone_call_end')) {
        if (!Array.isArray(m.callTranscript)) m.callTranscript = [];
        m.callTranscript.push(trimmed);
        void this.save().catch(() => null);
        return;
      }
    }
    this.pendingCallLines.push(trimmed);
  }

  private attachPendingCallTranscript(toolCallId: string): void {
    if (this.pendingCallLines.length === 0) return;
    const msgs = this.history.getMessages();
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.role === 'tool' && m.tool_call_id === toolCallId) {
        if (!Array.isArray(m.callTranscript)) m.callTranscript = [];
        m.callTranscript.push(...this.pendingCallLines);
        this.pendingCallLines = [];
        void this.save().catch(() => null);
        return;
      }
    }
  }

  private tools(): ToolSource {
    const councilTool = isCouncilReady(this.config.council)
      ? createCouncilTool({
          getConfig: () => this.config,
          onEvent: (ev) => {
            this.recordCouncilEvent(ev);
            this.emit({ e: ev.type, ...ev });
          },
          onUsage: (u) => this.onUsage(u),
          providerFactory: this.opts.providerFactory,
        })
      : null;
    const toolOpts = {
      subagentManager: this.subagents,
      isOrchestraActive: () => !!this.config.orchestra?.enabled || !!this.subagents?.isSwarmTurn(),
      orchestratorPhase: () => this.activePlanExec?.getPhase() ?? null,
      planExecuteTools: () => this.activePlanExec?.getTools() ?? [],
      councilTool,
      lazyCapabilities: true,
      capabilitySession: this.capabilitySession,
    };
    const base = getToolSource(this.planMode, toolOpts);
    const memoryTool: Tool = {
      name: 'phone_memory',
      definition: {
        name: 'phone_memory',
        description: "Reads the notes the user's phone keeps about them (what they asked to remember: preferences, facts, contacts). Use it when you need personal information you do not have. action 'list' returns all notes, 'search' the notes that match the query. Fails when the phone is not connected.",
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['list', 'search'], description: 'list or search' },
            query: { type: 'string', description: 'Words to look for (for search)' },
          },
          required: ['action'],
        },
      },
      validateArgs(args: any) { if (!args || !['list', 'search'].includes(args.action)) throw new Error("action must be 'list' or 'search'"); },
      execute: async (args: any) => {
        try {
          const res = await this.opts.rpc('phone_memory', { action: args.action, query: args.query ?? '' });
          return typeof res === 'string' ? res : JSON.stringify(res);
        } catch (err: any) {
          return `The phone did not answer: ${err.message}`;
        }
      },
    };
    const phoneTools: Tool[] = createPhoneTools((method, args) => this.opts.rpc(method, args));
    return {
      current: () => [
        ...base.current(),
        ...(this.isPhoneClient() && this.profile.memory ? [memoryTool] : []),
        ...(this.profile.phoneTools ? phoneTools : []),
      ],
      explainMissing: (name) => ('explainMissing' in base ? (base as ToolSource).explainMissing?.(name) : undefined),
    };
  }

  private async turn(first: Message): Promise<void> {
    this.running = true;
    this.turnStartedAt = Date.now();
    this.live = { text: '', reasoning: '', tools: new Map(), perm: null, ask: null, plan: null };
    const abort = (this.abort = new AbortController());
    const costAtStart = this.cost.total;
    let toolCount = 0;
    let tokensOut = 0;
    let tokensIn = 0;
    let failed: string | null = null;

    const rawFirst = first.content.split('\n\n--- Attached Files ---')[0];
    const isBgNote = rawFirst.startsWith(BG_NOTE_MARK);
    const isSubagentNote = rawFirst.startsWith(SUBAGENT_NOTE_MARK);
    if (!isBgNote && !isSubagentNote) {
      this.userStopped = false;
      if (this.subagents.hasNotes()) {
        const notes = this.subagents.takeNotes();
        if (notes) {
          first = { ...first, content: `${notes}${USER_AFTER_SUBAGENT_MARK}${first.content}` };
        }
      }
    }
    const swarmMatch = !isBgNote && !isSubagentNote ? rawFirst.match(/^\/swarm(?:\s+([\s\S]*))?$/i) : null;
    const isSwarmCommand = !!swarmMatch;
    if (isSwarmCommand) {
      const taskBody = (swarmMatch?.[1] || '').trim() || 'Analyze the task context and coordinate subagents to execute it.';
      const attachedSuffix = first.content.includes('\n\n--- Attached Files ---')
        ? first.content.slice(first.content.indexOf('\n\n--- Attached Files ---'))
        : '';
      first = { ...first, content: `${taskBody}${attachedSuffix}` };
      this.subagents.setSwarmTurn(true);
    }

    this.emit({ e: 'turn_start', at: this.turnStartedAt });
    if (isBgNote) {
      this.emit({ e: 'note', kind: 'bg', text: rawFirst.slice(BG_NOTE_MARK.length).trim() });
    } else if (isSubagentNote) {
      this.emit({ e: 'note', kind: 'subagent', text: rawFirst.slice(SUBAGENT_NOTE_MARK.length).trim() });
    } else {
      const imageUrls = (first.images ?? []).map((img) => img.dataUrl).filter(Boolean);
      this.emit({
        e: 'user',
        text: rawFirst,
        files: attachedNames(first.content),
        images: first.images?.length ?? 0,
        ...(imageUrls.length > 0 ? { imageUrls } : {}),
      });
    }
    this.emitState();

    globalSnapshotManager.beginTurn();
    let checkpoint: Checkpoint | null = null;
    try {
      if (!this.planMode && !this.opts.providerFactory) {
        checkpoint = await createCheckpoint(this.opts.cwd, this.checkpoints[this.checkpoints.length - 1]?.sha);
        if (checkpoint) this.checkpoints.push(checkpoint);
      }
      this.history.addMessage({ ...first, checkpoint: checkpoint?.sha });
      if (!isBgNote && this.sessions.getSession().title === 'New Session' && !this.sessions.hasGeneratedTitle) {
        this.sessions.getSession().title = provisionalTitle(rawFirst);
        this.emit({ e: 'title', title: this.sessions.getSession().title });
      }
      if (isExternalAgentProvider(this.config.provider)) {
        const isFreshSession = !this.externalSession || this.externalSession.providerId !== this.config.provider;
        if (isFreshSession) {
          this.closeExternalSession();
          this.externalSession = new ExternalAgentSession({
            providerId: this.config.provider,
            cwd: this.opts.cwd,
            autoApproveAll: !!this.config.autoApproveAll,
            onPermission: async (req) => {
              if (this.config.autoApproveAll || this.config.autoApprove) return 'allow_once';
              const ans = await this.askPermission(
                { title: req.title, lines: req.detail ? [req.detail.slice(0, 400)] : [], notes: [] },
                { session: false, always: true },
                false,
                abort.signal,
              );
              if (ans === 'always') return 'allow_always';
              if (ans === 'allow' || ans === 'session') return 'allow_once';
              return 'reject_once';
            },
          });
        }
        let promptText = first.content;
        if (isFreshSession) {
          const allMsgs = this.history.getMessages();
          let compactSeed: string | null = null;
          for (let i = allMsgs.length - 2; i >= 0; i--) {
            const m = allMsgs[i];
            if (m.role === 'user' && m.content.startsWith(COMPACT_MARK)) {
              compactSeed = m.content;
              break;
            }
          }
          if (compactSeed) {
            promptText = `${compactSeed}\n\n---\n\n${promptText}`;
          }
        }
        const extSession = this.externalSession!;
        const mode = this.planMode ? 'plan' : this.config.autoApprove ? 'auto' : 'default';
        const extStream = extSession.runTurn(promptText, {
          images: first.images,
          signal: abort.signal,
          model: this.config.model,
          effort: (this.config.effortOverride || this.config.effort?.[this.config.model] || undefined),
          mode,
        });
        let reasoningStart = 0;
        let assistantAccum = '';
        for await (const event of extStream) {
          switch (event.type) {
            case 'reasoning_delta':
              if (!reasoningStart) reasoningStart = Date.now();
              this.live.reasoning += event.delta;
              this.emit({ e: 'reasoning', d: event.delta });
              break;
            case 'text_delta':
              assistantAccum += event.delta;
              this.live.text += event.delta;
              this.emit({ e: 'text', d: event.delta });
              break;
            case 'tool_start': {
              toolCount++;
              this.endSegment(reasoningStart);
              reasoningStart = 0;
              const ev: RtEvent = { e: 'tool_start', id: event.id, name: event.name, desc: event.actionDesc, args: clip(event.argsRaw, TOOL_ARGS_CAP) };
              this.live.tools.set(event.id, ev);
              this.emit(ev);
              break;
            }
            case 'tool_end':
              this.live.tools.delete(event.id);
              if (event.name === 'council_discuss') {
                this.attachCouncilToHistory(event.id);
              }
              if (event.name === 'phone_call' || event.name === 'phone_call_end') {
                this.attachPendingCallTranscript(event.id);
              }
              this.emit({
                e: 'tool_end',
                id: event.id,
                name: event.name,
                result: clip(event.result, TOOL_RESULT_CAP),
                size: event.result.length,
              });
              break;
            case 'usage':
              this.onUsage(event.usage);
              tokensOut += event.usage.completionTokens || 0;
              tokensIn += event.usage.promptTokens || 0;
              this.attachReasoning(reasoningStart);
              reasoningStart = 0;
              break;
            case 'error':
              failed = event.message;
              this.emit({ e: 'error', text: event.message, fatal: event.isFatal });
              break;
          }
        }
        if (assistantAccum.trim()) {
          this.history.addMessage({ role: 'assistant', content: assistantAccum });
        }
      } else {
      await this.refreshEndpoint();
      await this.mcpReady;
      if (!this.opts.providerFactory) {
        const latest = await loadRemoteConfig(this.opts.cwd).catch(() => null);
        if (latest?.config) {
          if (typeof latest.config.maxIterations === 'number' && latest.config.maxIterations > 0) {
            this.config.maxIterations = latest.config.maxIterations;
          }
          if (typeof latest.config.maxContextTokens === 'number' && latest.config.maxContextTokens > 0) {
            this.config.maxContextTokens = latest.config.maxContextTokens;
          }
        }
      }

      const guard = new CLIConsoleGuard(this.config.autoApprove, [...(this.config.bashAllowlist || [])], {
        extra: !!this.config.autoApproveAll,
        remote: true,
        memory: this.permissionMemory,
        onAlways: (r) => {
          void patchGlobalConfig((c) => {
            if (r.kind === 'bash') c.bashAllowlist = Array.from(new Set([...(c.bashAllowlist || []), r.key]));
            else c.allowedTools = Array.from(new Set([...(c.allowedTools || []), r.key]));
          }).catch(() => null);
        },
        decide: (request, offer, danger) => this.askPermission(request, offer, danger, abort.signal),
      });
      this.activeGuard = guard;
      const agentConfig: AgentConfig = {
        maxContextTokens: this.config.maxContextTokens || 100000,
        maxIterations: this.config.maxIterations || 100,
        autoApprove: this.config.autoApprove,
        bashAllowlist: this.config.bashAllowlist,
        hooks: this.config.hooks,
        orchestra: this.config.orchestra,
      };
      if (isSwarmCommand) {
        this.history.updateSystemPrompt(await this.systemPrompt());
      }
      const takeActivePlanNote = (): string => {
        if (!this.needsActivePlanReminder || this.planMode) return '';
        this.needsActivePlanReminder = false;
        const activePlan = this.activeTodoList();
        if (activePlan.length === 0) return '';
        const lines = activePlan.map((t, i) => `${i + 1}. [${t.status}] ${t.text || t.content || ''}`).join('\n');
        return `${ACTIVE_PLAN_NOTE_MARK}\nYou have an incomplete checklist from earlier in this session:\n${lines}\nInspect these steps and update them via 'todo_list' as you continue.`;
      };
      const bg = getBackgroundManager();
      const plannerProvider = this.makeProvider();
      if (!this.planMode && !!this.config.orchestra?.enabled && !isSwarmCommand) {
        const execConfig = resolveSubagentConfig(this.config, 'worker', this.opts.cwd, false);
        const execProvider = this.opts.providerFactory
          ? this.opts.providerFactory(execConfig)
          : createProvider(execConfig);
        this.activePlanExec = new PlanExecuteSession({
          plannerProvider,
          plannerMaxContext: this.config.maxContextTokens || 100000,
          plannerModelLabel: this.config.model || 'planner',
          executorProvider: execProvider,
          executorMaxContext: execConfig.maxContextTokens || 100000,
          executorModelLabel: execConfig.model || this.config.model || 'executor',
          buildPromptForPhase: (p) => this.systemPrompt(p),
        });
        this.history.updateSystemPrompt(await this.systemPrompt('plan'));
      } else {
        this.activePlanExec = null;
      }
      const agent = new Agent(agentConfig, plannerProvider, this.tools(), this.history, guard);
      let reasoningStart = 0;

      for await (const event of agent.run(abort.signal, {
        takePending: () => {
          const taken: Message[] = [];
          while (this.pending.length > 0 && !this.pending[0].command) {
            taken.push(this.pending.shift()!.message);
          }
          if (taken.length > 0) {
            this.emitQueue();
            this.emitState();
          }
          return taken;
        },
        hasPending: () => this.pending.length > 0 && !this.pending[0].command,
        takeNotes: () => {
          // Emit bg/subagent notes separately from the silent active plan reminder so UI filtering never swallows real notes.
          const realNotes = [bg.takeNotes(), this.subagents.takeNotes()].filter(Boolean).join('\n\n');
          if (realNotes) return realNotes;
          return takeActivePlanNote();
        },
        hasNotes: () => bg.hasNotes() || this.subagents.hasNotes() || (this.needsActivePlanReminder && !this.planMode && this.activeTodoList().length > 0),
        phaseController: this.activePlanExec ?? undefined,
      })) {
        switch (event.type) {
          case 'reasoning_delta':
            if (!reasoningStart) reasoningStart = Date.now();
            this.live.reasoning += event.delta;
            this.emit({ e: 'reasoning', d: event.delta });
            break;
          case 'text_delta':
            this.live.text += event.delta;
            this.emit({ e: 'text', d: event.delta });
            break;
          case 'text':
            this.live.text += event.content;
            this.emit({ e: 'text', d: event.content });
            break;
          case 'tool_generating':
            this.emit({ e: 'tool_gen', name: event.name, bytes: event.bytes, hint: event.targetHint });
            break;
          case 'tool_start': {
            toolCount++;
            // What was said before a tool is a finished paragraph: the next text starts a new one.
            this.endSegment(reasoningStart);
            reasoningStart = 0;
            const ev: RtEvent = { e: 'tool_start', id: event.id, name: event.name, desc: event.actionDesc, args: clip(event.argsRaw, TOOL_ARGS_CAP) };
            this.live.tools.set(event.id, ev);
            this.emit(ev);
            break;
          }
          case 'tool_end':
            this.live.tools.delete(event.id);
            if (event.name === 'council_discuss') {
              this.attachCouncilToHistory(event.id);
            }
            if (event.name === 'phone_call' || event.name === 'phone_call_end') {
              this.attachPendingCallTranscript(event.id);
            }
            this.emit({
              e: 'tool_end',
              id: event.id,
              name: event.name,
              result: clip(event.result, TOOL_RESULT_CAP),
              size: event.result.length,
              ...(event.images && event.images.length > 0
                ? { images: event.images.slice(0, 6).map(({ path, dataUrl }) => ({ path, dataUrl })) }
                : {}),
            });
            {
              // A picture the agent looked at, or a file it sent: the phone shows a card and fetches the bytes when it wants them.
              const ref = mediaFromResult(event.name, event.result, this.opts.cwd);
              if (ref) { this.media.set(ref.id, ref); this.emit({ e: 'media', ...publicMedia(ref) }); }
            }
            break;
          case 'usage':
            this.onUsage(event.usage);
            tokensOut += event.usage.completionTokens || 0;
            tokensIn += event.usage.promptTokens || 0;
            this.attachReasoning(reasoningStart);
            reasoningStart = 0;
            break;
          case 'user_message':
            this.emit({ e: 'queued_taken', text: event.content.split('\n\n--- Attached Files ---')[0] });
            break;
          case 'background_note':
            if (event.content.startsWith(ACTIVE_PLAN_NOTE_MARK)) {
              // Silent reminder injected to preserve prompt cache without cluttering the chat UI.
              break;
            }
            if (event.content.startsWith(SUBAGENT_NOTE_MARK)) {
              this.emit({ e: 'note', kind: 'subagent', text: event.content.slice(SUBAGENT_NOTE_MARK.length).trim() });
            } else {
              this.emit({ e: 'note', kind: 'bg', text: event.content.replace(/^\[devx · background tasks\]\s*/i, '').trim() });
            }
            break;
          case 'reconnecting':
            this.emit({ e: 'reconnecting', attempt: event.attempt, max: event.maxAttempts, reason: event.reason });
            break;
          case 'reconnected':
            this.emit({ e: 'reconnected' });
            break;
          case 'system':
            this.emit({ e: 'system', text: event.message });
            break;
          case 'error':
            failed = event.message;
            this.emit({ e: 'error', text: event.message, fatal: event.isFatal });
            break;
        }
        // A step of the turn is over: what the chat has now goes to the disk, without writing it
        // again. The rest of the turn is in memory only until it happens.
        if (event.type === 'tool_end' || event.type === 'usage' || event.type === 'system' || event.type === 'user_message') {
          this.capture();
        }
      }
      }
    } catch (err: any) {
      if (!abort.signal.aborted) {
        failed = err?.message ?? String(err);
        this.emit({ e: 'error', text: failed, fatal: true });
      }
    } finally {
      this.endSegment(0);
      this.live.reasoning = '';
      const aborted = abort.signal.aborted;
      this.abort = null;
      this.activeGuard = null;
      this.activePlanExec = null;
      if (isSwarmCommand) {
        this.subagents.setSwarmTurn(false);
        void this.systemPrompt().then((p) => this.history.updateSystemPrompt(p)).catch(() => null);
      }
      this.running = false;
      globalSnapshotManager.finishTurn();
      // Nobody is left to answer: the open questions end here.
      this.resolveOpen();
      const turnMs = Math.max(0, Date.now() - this.turnStartedAt);
      const turnSec = Math.max(1, Math.round(turnMs / 1000));
      const msgs = this.history.getMessages();
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === 'assistant') {
          msgs[i].durationSec = turnSec;
          break;
        }
        if (msgs[i].role === 'user') break;
      }
      // Saved before the phone is told the turn is over: a list of chats asked for right then must show it.
      await this.save();
      if (this.pendingSystemPromptRefresh) {
        this.pendingSystemPromptRefresh = false;
        void this.systemPrompt().then((p) => this.history.updateSystemPrompt(p)).catch(() => {});
      }
      this.emit({ e: 'turn_end', ms: turnMs, cost: this.cost.total - costAtStart, tools: toolCount, tokensOut, tokensIn, aborted, failed });
      this.emitState();
    }

    void this.nameChat();
    if (this.urgentNext && !this.closed) {
      const next = this.urgentNext;
      this.urgentNext = null;
      void this.turn(next);
      return;
    }
    // A message or command typed while the model was finishing runs next in FIFO order.
    if (!abort.signal.aborted && this.pending.length > 0 && !this.closed) {
      void this.drainPending();
      return;
    }
    if (abort.signal.aborted || failed !== null) {
      resetPlanReady();
    } else if (this.planMode) {
      await this.planCheck();
    }
  }

  /** The reasoning goes into the saved chat with the reply it came before. */
  private attachReasoning(startedAt: number): void {
    const text = this.live.reasoning;
    if (!text) return;
    const sec = startedAt ? String(Math.max(1, Math.round((Date.now() - startedAt) / 1000))) : '1';
    const messages = this.history.getMessages();
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') {
        if (!messages[i].reasoning) messages[i].reasoning = { text, sec, stats: '' };
        break;
      }
      if (messages[i].role === 'user') break;
    }
    this.live.reasoning = '';
  }

  private endSegment(_reasoningStart: number): void {
    // The live text of a finished paragraph is no longer "live": it is in the history already.
    this.live.text = '';
  }

  private syncSessionUsage(): void {
    const u = UsageTracker.getInstance().getSummary();
    this.sessions.setUsage({
      requests: u.requestsCount,
      promptTokens: u.promptTokens,
      completionTokens: u.completionTokens,
      cacheReadTokens: u.cacheReadTokens,
      cacheWriteTokens: u.cacheWriteTokens,
      lastPromptTokens: u.lastPromptTokens,
    });
  }

  private onUsage(usage: TokenUsage): void {
    this.cost.add(usage);
    this.lastCtxUsed = usage.promptTokens || this.lastCtxUsed;
    this.syncSessionUsage();
    this.emit({ e: 'usage', prompt: usage.promptTokens, completion: usage.completionTokens, cost: usage.cost ?? null, total: this.cost.total, estimated: this.cost.estimated });
    this.emitState();
  }

  private askPermission(request: ReturnType<typeof buildPermissionRequest>, offer: { session?: boolean; always?: boolean }, danger: boolean, signal: AbortSignal): Promise<'allow' | 'session' | 'always' | 'deny'> {
    const timeoutMs = Math.max(0, this.opts.permissionTimeoutMs ?? PERMISSION_TIMEOUT_MS);
    return new Promise((resolve) => {
      const id = crypto.randomBytes(4).toString('hex');
      // A phone left alone answers nothing: the card denies itself. `deadline` is on the host's clock,
      // `timeoutMs` lets the phone count from the moment it got the card, whatever its own clock says.
      const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : null;
      const ev: RtEvent = { e: 'perm', id, title: request.title, lines: request.lines.slice(0, 40), notes: request.notes ?? [], danger, offer, timeoutMs, deadline };
      this.live.perm = ev;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = (answer: string, why?: string) => {
        if (timer) { clearTimeout(timer); timer = null; }
        this.permWaiters.delete(id);
        this.live.perm = null;
        this.emit(why ? { e: 'perm_done', id, answer, why } : { e: 'perm_done', id, answer });
        resolve(answer === 'allow' || answer === 'session' || answer === 'always' ? (answer as any) : 'deny');
      };
      this.permWaiters.set(id, done);
      if (deadline !== null) {
        timer = setTimeout(() => { if (this.permWaiters.has(id)) done('deny', 'timeout'); }, timeoutMs);
        // Waiting for a person must never be the reason the chat's process stays alive.
        timer.unref?.();
      }
      signal.addEventListener('abort', () => { if (this.permWaiters.has(id)) done('deny'); }, { once: true });
      this.emit(ev);
    });
  }

  answerPermission(id: string, answer: string): boolean {
    const w = this.permWaiters.get(id);
    if (!w) return false;
    w(answer);
    return true;
  }

  answerQuestions(id: string, answers: Array<string | null>): boolean {
    const w = this.askWaiters.get(id);
    if (!w) return false;
    w(answers);
    return true;
  }

  private resolveOpen(includePlan = false): void {
    for (const w of [...this.permWaiters.values()]) w('deny');
    for (const w of [...this.askWaiters.values()]) w([]);
    if (includePlan) {
      for (const w of [...this.planWaiters.values()]) w({ choice: 'edit' });
    }
  }

  /** In plan mode, a finished plan waits for the person: Go (work starts) or change it. */
  private async planCheck(): Promise<void> {
    const last = this.history.getMessages().slice(-1)[0];
    const hasTool = lastPlanReady !== null;
    const text = last && last.role === 'assistant' ? last.content : '';
    const hasText = /Цель и архитектурный обзор|Goal and architecture|Step-by-step changes|Пошаговый список изменений|FINAL PLAN|План готов|Архитектурный план|план готов/.test(text);
    if (!hasTool && !hasText) return;
    const approved = lastPlanReady
      ? { ...(lastPlanReady.title ? { title: lastPlanReady.title } : {}), summary: lastPlanReady.summary, files: lastPlanReady.files, steps: lastPlanReady.steps }
      : text;
    resetPlanReady();
    const id = crypto.randomBytes(4).toString('hex');
    const title = typeof approved === 'string' ? undefined : approved.title;
    const ev: RtEvent = {
      e: 'plan',
      id,
      ...(title ? { title } : {}),
      summary: typeof approved === 'string' ? approved : approved.summary,
      files: typeof approved === 'string' ? [] : approved.files ?? [],
      steps: typeof approved === 'string' ? [] : approved.steps ?? [],
    };
    this.live.plan = ev;
    const decision = await new Promise<{ choice: string; note?: string }>((resolve) => {
      this.planWaiters.set(id, resolve);
      this.emit(ev);
    });
    const { choice, note } = decision;
    this.planWaiters.delete(id);
    this.live.plan = null;
    this.emit({ e: 'plan_done', id, choice, ...(note ? { note } : {}) });
    if (choice === 'go' || choice === 'compact') {
      this.planMode = false;
      await savePlanFile(this.opts.cwd, approved as any).catch(() => null);
      // "Go and compact": compactHistory() clears cachedRepoMap and refreshes the system prompt itself.
      if (choice === 'compact') {
        const planText = typeof approved === 'string' ? approved : planToMarkdown(approved as any);
        await this.compactHistory(`APPROVED PLAN (carry it out):\n${planText}`);
      } else {
        this.history.updateSystemPrompt(await this.systemPrompt());
      }
      this.emitState();
      await this.send(note ? `Go!\n\n${note}` : 'Go!');
    } else if (choice === 'edit' && note) {
      await this.send(note);
    }
  }

  decidePlan(id: string, choice: string, note?: string): boolean {
    const w = this.planWaiters.get(id);
    if (!w) return false;
    const cleanNote = typeof note === 'string' && note.trim() ? note.trim() : undefined;
    w({ choice: choice === 'go' || choice === 'compact' ? choice : 'edit', note: cleanNote });
    return true;
  }

  /** Whether a plan waits for an answer (the phone's button says "waiting for the computer" instead of doing nothing). */
  planWaiting(): boolean { return this.planWaiters.size > 0; }

  stop(): void {
    this.userStopped = true;
    this.abort?.abort();
    this.pending.length = 0;
    this.urgentNext = null;
    this.emitQueue();
    this.resolveOpen(true);
  }

  // ───────────────────────── saving and naming ─────────────────────────

  private async save(): Promise<void> {
    try {
      this.syncSessionUsage();
      await this.sessions.save(this.history.getMessages(), this.cost.total, this.config.model, this.planMode, this.cost.estimated, this.currentExecMode());
    } catch (err: any) {
      this.emit({ e: 'system', text: `Could not save the chat: ${err?.message ?? err}` });
    }
  }

  /**
   * The chat as far as the turn got, on the disk between the steps: the computer may lose power
   * while the phone is driving it, exactly like a terminal (see core/session-journal.ts).
   */
  private capture(): void {
    this.syncSessionUsage();
    void this.sessions
      .capture(this.history.getMessages(), this.cost.total, this.config.model, this.planMode, this.cost.estimated, this.currentExecMode())
      .catch(() => undefined);
  }

  private async nameChat(): Promise<void> {
    if (this.sessions.hasGeneratedTitle || this.titleAttempts >= 2 || this.opts.providerFactory) return;
    this.titleAttempts++;
    const msgs = this.history.getMessages();
    const firstUserMsg = msgs.find((m) => {
      if (m.role !== 'user' || m.content.startsWith(COMPACT_MARK) || m.content.startsWith(BG_NOTE_MARK) || m.content.startsWith(ACTIVE_PLAN_NOTE_MARK) || m.content.startsWith(ORCHESTRATOR_EXECUTE_MARK) || m.content.startsWith(ORCHESTRATOR_REVIEW_MARK)) return false;
      if (m.content.startsWith(SUBAGENT_NOTE_MARK)) {
        return Boolean(splitSubagentNoteAndUser(m.content).userText);
      }
      return true;
    });
    const firstUserRaw = firstUserMsg?.content ?? '';
    const firstUser = firstUserRaw.startsWith(SUBAGENT_NOTE_MARK)
      ? (splitSubagentNoteAndUser(firstUserRaw).userText ?? '')
      : firstUserRaw;
    const reply = [...msgs].reverse().find((m) => m.role === 'assistant' && m.content?.trim())?.content ?? '';
    if (!firstUser.trim() || !reply.trim()) return;
    const forSession = this.sessions.getSession().id;
    try {
      const title = await generateChatTitle(this.sideProvider(), firstUser.split('\n\n--- Attached Files ---')[0], reply);
      if (!title || this.sessions.getSession().id !== forSession) return;
      this.sessions.setTitle(title);
      await this.save();
      this.emit({ e: 'title', title });
      this.emitState();
    } catch {}
  }

  async rename(title: string): Promise<void> {
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!clean) return;
    this.sessions.setTitle(clean);
    await this.save();
    this.emit({ e: 'title', title: clean });
    this.emitState();
  }

  async setPinned(pinned: boolean): Promise<void> {
    this.sessions.setPinned(pinned);
    await this.save();
  }

  // ───────────────────────── commands ─────────────────────────

  /** A new, empty chat in the same folder; the old one stays saved. */
  async reset(): Promise<void> {
    this.stop();
    this.closeExternalSession();
    const bg = getBackgroundManager();
    await bg.stopAll().catch(() => 0);
    bg.clearFinished();
    bg.takeNotes();
    await this.subagents?.clear();
    this.sessions.startNewSession(this.config.model, this.planMode).cwd = this.opts.cwd;
    this.sessions.setExecMode(this.currentExecMode());
    this.sessions.setOrchestra(this.config.orchestra);
    this.checkpoints.length = 0;
    this.btwChat?.reset();
    this.titleAttempts = 0;
    this.history = new History();
    resetPlanReady();
    resetTodoList();
    this.cachedRepoMap = null;
    this.cachedSkillsCatalog = null;
    this.capabilitySession.reset();
    this.needsActivePlanReminder = false;
    MCPManager.getInstance().resetLoaded();
    this.history.addMessage({ role: 'system', content: await this.systemPrompt() });
    this.cost.reset();
    this.lastCtxUsed = 0;
    UsageTracker.getInstance().reset();
    this.sessions.setUsage(undefined);
    globalSnapshotManager.reset();
    this.compactAbort?.abort();
    this.compactAbort = null;
    this.liveCompact = null;
    this.live = { text: '', reasoning: '', tools: new Map(), perm: null, ask: null, plan: null };
    this.emit({ e: 'reset', id: this.sessions.getSession().id });
    this.emitState();
  }

  async compact(): Promise<{ ok: boolean; queued?: boolean; text: string }> {
    if (this.running) {
      this.enqueueCommand('compact', '/compact');
      return { ok: true, queued: true, text: '' };
    }
    return this.compactHistory();
  }

  private nonCompactUserIndices(): number[] {
    const msgs = this.history.getMessages();
    const out: number[] = [];
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.role === 'user' && !m.content.startsWith(COMPACT_MARK) && !m.content.startsWith(BG_NOTE_MARK) && !m.content.startsWith(ACTIVE_PLAN_NOTE_MARK) && !m.content.startsWith(ORCHESTRATOR_EXECUTE_MARK) && !m.content.startsWith(ORCHESTRATOR_REVIEW_MARK)) {
        if (m.content.startsWith(SUBAGENT_NOTE_MARK) && !splitSubagentNoteAndUser(m.content).userText) continue;
        out.push(i);
      }
    }
    return out;
  }

  async regenerate(turnIndex?: number): Promise<{ ok: boolean }> {
    if (this.running) throw new Error('Wait until the answer is finished, or stop it first.');
    const userIdxs = this.nonCompactUserIndices();
    if (userIdxs.length === 0) throw new Error('No user message to regenerate.');
    const pos = typeof turnIndex === 'number' && turnIndex >= 0 && turnIndex < userIdxs.length
      ? turnIndex
      : userIdxs.length - 1;
    const msgIdx = userIdxs[pos];
    const targetMsg = this.history.getMessages()[msgIdx];
    this.history.rewindBefore(msgIdx);
    this.btwChat?.reset();
    await this.save();
    this.emit({ e: 'replace', items: this.buildFeedItems() });
    void this.turn({ ...targetMsg, at: Date.now() });
    return { ok: true };
  }

  async editMessage(turnIndex: number, text: string): Promise<{ ok: boolean }> {
    if (this.running) throw new Error('Wait until the answer is finished, or stop it first.');
    const nextText = text.trim();
    if (!nextText) throw new Error('Message text cannot be empty.');
    const userIdxs = this.nonCompactUserIndices();
    if (turnIndex < 0 || turnIndex >= userIdxs.length) throw new Error('Message not found.');
    const msgIdx = userIdxs[turnIndex];
    const targetMsg = this.history.getMessages()[msgIdx];
    const suffixIdx = targetMsg.content.indexOf('\n\n--- Attached Files ---');
    const suffix = suffixIdx >= 0 ? targetMsg.content.slice(suffixIdx) : '';
    const nextContent = `${nextText}${suffix}`;
    this.history.rewindBefore(msgIdx);
    this.btwChat?.reset();
    await this.save();
    this.emit({ e: 'replace', items: this.buildFeedItems() });
    void this.turn({ ...targetMsg, content: nextContent, at: Date.now() });
    return { ok: true };
  }

  cancelCompact(): { ok: boolean } {
    if (!this.compactAbort) return { ok: false };
    this.compactAbort.abort();
    return { ok: true };
  }

  /** The summary replaces the messages. [keep] is text that stays whole next to it (the approved plan). */
  private async compactHistory(keep?: string): Promise<{ ok: boolean; cancelled?: boolean; text: string }> {
    if (this.liveCompact) return { ok: false, text: 'Compaction already in progress.' };
    const msgs = this.history.getMessages();
    if (msgs.length <= 2) return { ok: false, text: 'The conversation is already short.' };

    const defs = this.tools().current().map((t) => t.definition);
    const maxCtx = this.config.maxContextTokens || 100000;
    const before = contextBreakdown(msgs, defs, maxCtx).inUse;

    const archivedMsgs: Message[] = msgs
      .filter((m) => m.role !== 'system' && !(m.role === 'user' && m.content.startsWith(COMPACT_MARK)))
      .map((m) => ({ ...m, images: undefined }));
    const originals = extractCompactOriginals(archivedMsgs);
    const count = originals.length || archivedMsgs.filter((m) => m.role === 'user' || m.role === 'assistant').length;
    const startedAt = Date.now();
    const ctrl = new AbortController();
    this.compactAbort = ctrl;
    this.liveCompact = { text: '', startedAt, count, tokens: before };
    this.emit({ e: 'compact_start', startedAt, count, tokens: before });

    try {
      await this.refreshEndpoint();
      const provider = this.sideProvider();
      const forSummary = new History();
      for (const m of msgs) forSummary.addMessage({ ...m, images: undefined });
      forSummary.pruneToLimit(Math.floor(maxCtx * 0.7));
      const compactMessages: Message[] = [
        ...forSummary.getMessages(),
        {
          role: 'user',
          content:
            'Write a short, structured summary of our conversation so far: what the user wants, decisions made, files created or changed, and what is left to do. Plain text, no filler.',
        },
      ];

      let summaryText = '';
      if (typeof provider.chatStream === 'function') {
        for await (const chunk of provider.chatStream({ messages: compactMessages, signal: ctrl.signal })) {
          if (ctrl.signal.aborted) break;
          if (chunk.type === 'content_delta' && chunk.delta) {
            summaryText += chunk.delta;
            if (this.liveCompact) this.liveCompact.text = summaryText;
            this.emit({ e: 'compact_delta', delta: chunk.delta });
          } else if (chunk.type === 'done' && !summaryText && chunk.response?.content) {
            summaryText = chunk.response.content;
            if (this.liveCompact) this.liveCompact.text = summaryText;
            this.emit({ e: 'compact_delta', delta: summaryText });
          }
        }
      } else {
        const res = await provider.chat({ messages: compactMessages, signal: ctrl.signal });
        summaryText = res.content ?? '';
        if (summaryText && !ctrl.signal.aborted) {
          if (this.liveCompact) this.liveCompact.text = summaryText;
          this.emit({ e: 'compact_delta', delta: summaryText });
        }
      }

      if (ctrl.signal.aborted) {
        this.emit({ e: 'compact_cancelled' });
        return { ok: false, cancelled: true, text: 'Compaction cancelled.' };
      }

      summaryText = summaryText.trim();
      if (!summaryText) throw new Error('the model returned an empty summary');

      const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      this.cachedRepoMap = null;
      this.cachedSkillsCatalog = null;
      this.history.clear();
      this.history.addMessage({ role: 'system', content: await this.systemPrompt() });
      this.history.addMessage({
        role: 'user',
        content:
          `${COMPACT_MARK} Summary of our conversation so far:\n${summaryText}\n\n[Earlier messages from this chat are archived and searchable with search_session_history (including user messages, your replies, and tool actions across all compactions).]` +
          (keep ? `\n\n${keep}` : ''),
      });
      if (isExternalAgentProvider(this.config.provider)) {
        this.closeExternalSession();
      }
      const after = contextBreakdown(this.history.getMessages(), defs, maxCtx).inUse;
      this.sessions.appendCompactedSegment({
        at: Date.now(),
        summary: summaryText,
        before,
        after,
        count,
        seconds,
        messages: archivedMsgs,
      });
      this.lastCtxUsed = after;
      await this.save();
      this.emit({
        e: 'compact',
        summary: summaryText,
        before,
        after,
        count,
        seconds,
        originals,
      });
      this.emitState();
      return { ok: true, text: 'Context compacted.' };
    } catch (err: any) {
      if (ctrl.signal.aborted || err?.name === 'AbortError') {
        this.emit({ e: 'compact_cancelled' });
        return { ok: false, cancelled: true, text: 'Compaction cancelled.' };
      }
      this.emit({ e: 'compact_cancelled' });
      return { ok: false, text: `Compaction failed: ${err.message}` };
    } finally {
      if (this.compactAbort === ctrl) this.compactAbort = null;
      this.liveCompact = null;
    }
  }

  private async resolveTurnCheckpoint(sha?: string): Promise<Checkpoint | null> {
    if (!sha) return null;
    const cached = this.checkpoints.find((c) => c.sha === sha);
    if (cached) return cached;
    const resolved = await resolveCheckpoint(this.opts.cwd, sha);
    if (resolved) this.checkpoints.push(resolved);
    return resolved;
  }

  async undo(): Promise<{ ok: boolean; text: string }> {
    if (this.running) return { ok: false, text: 'Stop the answer first.' };
    let cp: Checkpoint | null = this.checkpoints[this.checkpoints.length - 1] ?? null;
    if (!cp) {
      const msgs = this.history.getMessages();
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (m.role === 'user' && m.checkpoint) {
          cp = await this.resolveTurnCheckpoint(m.checkpoint);
          if (cp) break;
        }
      }
    }
    const diff = cp ? await diffCheckpoint(cp).catch(() => null) : null;
    if (cp && diff && diff.modified.length + diff.created.length + diff.deleted.length > 0) {
      await restoreCheckpoint(cp, diff);
      const cpIdx = this.checkpoints.findIndex((c) => c.sha === cp!.sha);
      if (cpIdx >= 0) this.checkpoints.splice(cpIdx, 1);
      await globalSnapshotManager.undoLastTurn().catch(() => null);
      this.history.popLastTurn();
      this.btwChat?.reset();
      await this.save();
      this.emit({ e: 'replace', items: this.buildFeedItems((ref) => this.media.set(ref.id, ref)) });
      this.emit({ e: 'undone' });
      return { ok: true, text: `Put back ${diff.modified.length + diff.created.length + diff.deleted.length} file(s).` };
    }
    const { count } = await globalSnapshotManager.undoLastTurn();
    if (count === 0) return { ok: false, text: 'No changes to undo.' };
    this.history.popLastTurn();
    this.btwChat?.reset();
    await this.save();
    this.emit({ e: 'replace', items: this.buildFeedItems((ref) => this.media.set(ref.id, ref)) });
    this.emit({ e: 'undone' });
    return { ok: true, text: `Reverted changes in ${count} file(s).` };
  }

  info(): object {
    const defs = this.tools().current().map((t) => t.definition);
    const ctx = contextBreakdown(this.history.getMessages(), defs, this.config.maxContextTokens || 100000);
    const u = UsageTracker.getInstance().getSummary();
    return {
      context: ctx,
      usage: {
        requests: u.requestsCount, promptTokens: u.promptTokens, completionTokens: u.completionTokens, cacheRead: u.cacheReadTokens,
        cacheWrite: u.cacheWriteTokens, totalCost: this.cost.total, estimated: this.cost.estimated, lastPrompt: u.lastPromptTokens,
      },
      state: this.state(),
    };
  }

  tasks(): object[] {
    return getBackgroundManager().list().map((t: any) => ({
      id: t.id,
      label: t.label,
      command: t.command,
      status: t.status,
      startedAt: t.startedAt,
      endedAt: t.endedAt,
      code: t.code,
    }));
  }

  async stopTask(id: string): Promise<boolean> {
    try { return !!(await getBackgroundManager().stop(id)); } catch { return false; }
  }

  /** Commands the phone offers in its `/` menu: only those that make sense without a terminal. */
  /** `/mcp`, `/mcp reload`, `/mcp import`, `/mcp add <name> <command|url> [args]`: the answer is plain text for the phone. */
  async mcp(args: string): Promise<{ ok: boolean; text: string }> {
    if (this.opts.providerFactory) return { ok: true, text: 'No MCP servers.' };
    await this.mcpReady.catch(() => null);
    const manager = MCPManager.getInstance();
    const status = (): string => {
      const all = manager.getStatuses();
      if (all.length === 0) return 'No MCP servers yet.\n/mcp import takes the ones of Claude Code, /mcp add <name> <command|url> adds one.';
      return all.map((st) => {
        const mark = st.status === 'connected' ? '●' : st.status === 'connecting' ? '◌' : '○';
        const detail = st.status === 'connected' ? `${st.toolsCount} tools` : st.status === 'failed' ? `failed: ${st.error ?? 'unknown error'}` : st.status;
        return `${mark} ${st.name} · ${detail}`;
      }).join('\n');
    };
    const [sub, ...rest] = splitCliArgs(args.trim()).filter(Boolean);
    try {
      switch ((sub ?? '').toLowerCase()) {
        case 'reload': case 'restart': case 'r':
          await manager.reload();
          this.history.updateSystemPrompt(await this.systemPrompt());
          return { ok: true, text: 'MCP servers reloaded.\n' + status() };
        case 'import': {
          const found = readClaudeServers(this.opts.cwd);
          if (Object.keys(found).length === 0) return { ok: false, text: 'No servers found in ~/.claude.json' };
          const added = saveUserServers(found);
          const skipped = Object.keys(found).filter((n) => !added.includes(n));
          await manager.reload();
          this.history.updateSystemPrompt(await this.systemPrompt());
          return { ok: true, text: (added.length ? `Imported: ${added.join(', ')}` : 'Nothing new to import.') + (skipped.length ? `\nAlready in devx: ${skipped.join(', ')}` : '') + '\n' + status() };
        }
        case 'add': {
          const [name, command, ...more] = rest;
          if (!name || !command) return { ok: false, text: 'Usage: /mcp add <name> <command|url> [args]\ne.g. /mcp add notion npx -y mcp-remote https://mcp.notion.com/mcp' };
          if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) {
            return { ok: false, text: 'Server name must be 1-40 characters (letters, numbers, -, _).' };
          }
          if (/^https?:\/\//i.test(command)) {
            try {
              const u = new URL(command);
              if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad scheme');
            } catch {
              return { ok: false, text: `Invalid URL: ${command}` };
            }
          }
          saveUserServers({ [name]: /^https?:\/\//i.test(command) ? { url: command } : { command, ...(more.length ? { args: more } : {}) } }, true);
          await manager.reload();
          this.history.updateSystemPrompt(await this.systemPrompt());
          const st = manager.getStatus(name);
          return st?.status === 'connected' ? { ok: true, text: `${name} connected, ${st.toolsCount} tools.` } : { ok: false, text: `${name}: ${st?.error || st?.status || 'not started'}` };
        }
        default:
          return { ok: true, text: status() };
      }
    } catch (err: any) {
      return { ok: false, text: err?.message ?? String(err) };
    }
  }

  async commandList(): Promise<Array<{ cmd: string; desc: string; custom?: boolean }>> {
    const custom = await CustomCommandManager.listCommands().catch(() => []);
    return [
      { cmd: '/btw', desc: 'Ask a side question about this chat (read-only)' },
      { cmd: '/rewind', desc: 'Go back to an earlier message and optionally restore files' },
      { cmd: '/diff', desc: 'Show uncommitted git diff in workspace' },
      { cmd: '/commit', desc: 'Generate AI commit message and commit changes' },
      { cmd: '/init', desc: 'Create AGENTS.md project instructions' },
      { cmd: '/permissions', desc: 'View or clear auto-approved tools and commands' },
      { cmd: '/memory', desc: 'View, add or clear project memory (.devx/memory.md)' },
      { cmd: '/doctor', desc: 'Diagnose environment, provider, git and MCP status' },
      { cmd: '/export', desc: 'Export conversation to Markdown' },
      { cmd: '/copy', desc: 'Copy the last assistant response to clipboard' },
      { cmd: '/compact', desc: 'Summarize the conversation to free the context' },
      { cmd: '/new', desc: 'Start a new chat in this folder' },
      { cmd: '/clear', desc: 'Clear the context and start a new chat' },
      { cmd: '/plan', desc: 'Plan mode: research and plan, no changes' },
      { cmd: '/agent', desc: 'Agent mode: edit files and run commands' },
      { cmd: '/yolo', desc: 'Enable auto-approve mode (YOLO)' },
      { cmd: '/extra', desc: 'Full auto-approve without confirmations (YOLO Extra)' },
      { cmd: '/model', desc: 'Choose the model' },
      { cmd: '/effort', desc: 'Set the reasoning effort' },
      { cmd: '/info', desc: 'Tokens, context and cost of this chat' },
      { cmd: '/usage', desc: 'Tokens, context and cost of this chat' },
      { cmd: '/undo', desc: 'Undo what the last turn changed' },
      { cmd: '/tasks', desc: 'Background tasks' },
      { cmd: '/mcp', desc: 'MCP servers and their tools' },
      { cmd: '/mcp import', desc: 'Take the servers of Claude Code' },
      { cmd: '/mcp reload', desc: 'Start the MCP servers again' },
      { cmd: '/trust', desc: 'Trust this folder and .devx.json' },
      { cmd: '/rename', desc: 'Rename this chat' },
      ...custom.map((c) => ({ cmd: c.cmd, desc: c.desc, custom: true })),
    ];
  }

  async btw(question: string): Promise<{ ok: boolean; answer?: string; error?: string; stopped?: boolean }> {
    const q = question.trim();
    if (!q) return { ok: false, error: 'Usage: /btw <question>' };
    await this.refreshEndpoint().catch(() => null);
    if (!this.btwChat) {
      this.btwChat = new BtwChat({
        provider: () => this.makeProvider(),
        config: this.config,
        maxContextTokens: () => this.config.maxContextTokens || 100000,
        mainMessages: () => this.history.getMessages(),
        feed: this.btwFeed,
        liveText: () => this.live.text,
        inTurn: () => this.running,
        onUsage: (u) => this.onUsage(u),
      });
    }
    const turnId = `btw-${++this.btwSeq}-${Date.now().toString(36)}`;
    const ctrl = new AbortController();
    this.btwCtrl = ctrl;
    this.emit({ e: 'btw_start', id: turnId, question: q });
    try {
      const reply = await this.btwChat.ask(q, {
        onThinkingDelta: (delta) => {
          if (delta) this.emit({ e: 'btw_reasoning', id: turnId, d: delta });
        },
        onDelta: (delta) => {
          if (delta) this.emit({ e: 'btw_text', id: turnId, d: delta });
        },
        onToolStart: (id, name, label) => {
          this.emit({ e: 'btw_tool_start', turnId, id, name, label });
        },
        onToolEnd: (id, name, result) => {
          this.emit({ e: 'btw_tool_end', turnId, id, name, result: clip(result, 1200) });
        },
        onNotice: (text) => {
          if (text) this.emit({ e: 'btw_notice', id: turnId, text });
        },
      }, ctrl.signal);
      this.emit({ e: 'btw_end', id: turnId, error: reply.error, stopped: ctrl.signal.aborted });
      if (reply.error) return { ok: false, error: reply.error, stopped: ctrl.signal.aborted };
      return { ok: true, answer: reply.text, stopped: ctrl.signal.aborted };
    } catch (err: any) {
      const msg = err?.message || 'btw failed';
      this.emit({ e: 'btw_end', id: turnId, error: msg, stopped: ctrl.signal.aborted });
      return { ok: false, error: msg, stopped: ctrl.signal.aborted };
    } finally {
      if (this.btwCtrl === ctrl) this.btwCtrl = null;
    }
  }

  stopBtw(): { ok: boolean } {
    this.btwCtrl?.abort();
    return { ok: true };
  }

  resetBtw(): { ok: boolean } {
    this.btwCtrl?.abort();
    this.btwChat?.reset();
    this.emit({ e: 'btw_reset' });
    return { ok: true };
  }

  private async runGit(args: string[]): Promise<{ ok: boolean; stdout: string; error?: string }> {
    try {
      const { stdout } = await execFileAsync('git', args, { cwd: this.opts.cwd, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
      return { ok: true, stdout };
    } catch (err: any) {
      return { ok: false, stdout: '', error: err?.stderr?.trim() || err?.message || 'git failed' };
    }
  }

  async gitDiff(): Promise<{ ok: boolean; diff: string; status: string; error?: string }> {
    const statusRes = await this.runGit(['status', '--short']);
    if (!statusRes.ok) return { ok: false, diff: '', status: '', error: statusRes.error || 'Not a git repository.' };
    const diffRes = await this.runGit(['diff']);
    const stagedRes = await this.runGit(['diff', '--cached']);
    const combined = [diffRes.stdout, stagedRes.stdout].filter((s) => s.trim()).join('\n');
    return { ok: true, diff: combined, status: statusRes.stdout.trim() };
  }

  async gitCommitPreview(customMessage?: string): Promise<{ ok: boolean; message?: string; status?: string; diff?: string; error?: string }> {
    const statusRes = await this.runGit(['status', '--short']);
    if (!statusRes.ok) return { ok: false, error: statusRes.error || 'Not a git repository.' };
    if (!statusRes.stdout.trim()) return { ok: false, error: 'No uncommitted changes to commit.' };
    const diffRes = await this.runGit(['diff']);
    const stagedRes = await this.runGit(['diff', '--cached']);
    const diff = (diffRes.stdout || stagedRes.stdout || '').trim();
    let message = (customMessage ?? '').trim();
    if (!message) {
      try {
        await this.refreshEndpoint();
        const provider = this.sideProvider();
        const res = await provider.chat({
          messages: [
            { role: 'system', content: 'You generate single-line conventional git commit messages (e.g. feat(auth): add token validation). Output ONLY the commit message line and nothing else.' },
            { role: 'user', content: `Git status:\n${statusRes.stdout}\n\nGit diff snippet:\n${diff.slice(0, 3000)}` },
          ],
        });
        message = (res.content || 'chore: update project files').trim().replace(/^["'`]|["'`]$/g, '').split('\n')[0];
      } catch (err: any) {
        return { ok: false, error: `Failed to generate commit message: ${err?.message ?? String(err)}` };
      }
    }
    return { ok: true, message, status: statusRes.stdout.trim(), diff: diff.slice(0, 6000) };
  }

  async gitCommit(message: string): Promise<{ ok: boolean; message?: string; error?: string }> {
    const msg = message.trim();
    if (!msg) return { ok: false, error: 'Commit message cannot be empty.' };
    const addRes = await this.runGit(['add', '-A']);
    if (!addRes.ok) return { ok: false, error: addRes.error || 'git add failed' };
    const commitRes = await this.runGit(['commit', '-m', msg]);
    if (!commitRes.ok) return { ok: false, error: commitRes.error || 'git commit failed' };
    return { ok: true, message: msg };
  }

  async initAgentsMd(): Promise<{ ok: boolean; created: boolean; path: string; text: string }> {
    const agentsPath = path.join(this.opts.cwd, 'AGENTS.md');
    if (fsSync.existsSync(agentsPath)) {
      return { ok: true, created: false, path: agentsPath, text: 'AGENTS.md already exists in current workspace.' };
    }
    const template = `# Project Developer Instructions (AGENTS.md)\n\n## Overview\nProject description and goals.\n\n## Tech Stack\n- TypeScript / Node.js\n\n## Coding Guidelines\n- Clean, modular code\n- Verify changes after editing\n`;
    await fs.writeFile(agentsPath, template, 'utf8');
    this.history.updateSystemPrompt(await this.systemPrompt());
    return { ok: true, created: true, path: agentsPath, text: `Created ${agentsPath}` };
  }

  async rewindList(): Promise<Array<{ turnIndex: number; msgIndex: number; label: string; timeAgo: string; hasCheckpoint: boolean }>> {
    const msgs = this.history.getMessages();
    const userIdxs = this.nonCompactUserIndices();
    return Promise.all(
      userIdxs.map(async (msgIndex, turnIndex) => {
        const m = msgs[msgIndex];
        const cp = m.checkpoint ? await this.resolveTurnCheckpoint(m.checkpoint) : null;
        return {
          turnIndex,
          msgIndex,
          label: messageLabel(m.content, 72) || '(empty)',
          timeAgo: timeAgo(m.at),
          hasCheckpoint: Boolean(cp),
        };
      }),
    );
  }

  async rewindTo(turnIndex: number, restoreFiles = true): Promise<{ ok: boolean; draft?: string; restoredFiles?: number; text?: string }> {
    if (this.running) return { ok: false, text: 'Stop the answer first.' };
    const msgs = this.history.getMessages();
    const userIdxs = this.nonCompactUserIndices();
    if (turnIndex < 0 || turnIndex >= userIdxs.length) return { ok: false, text: 'Message not found.' };
    const msgIdx = userIdxs[turnIndex];
    const target = msgs[msgIdx];
    let restoredFiles = 0;
    const cp = await this.resolveTurnCheckpoint(target.checkpoint);
    if (cp) {
      if (restoreFiles) {
        const diff = await diffCheckpoint(cp).catch(() => null);
        const total = diff ? diff.modified.length + diff.created.length + diff.deleted.length : 0;
        if (diff && total > 0) {
          await restoreCheckpoint(cp, diff);
          restoredFiles = total;
        }
      }
      const cpIndex = this.checkpoints.findIndex((c) => c.sha === cp.sha);
      if (cpIndex >= 0) this.checkpoints.length = cpIndex;
      else this.checkpoints.length = 0;
    } else if (target.checkpoint) {
      this.checkpoints.length = 0;
    }
    this.history.rewindBefore(msgIdx);
    this.btwChat?.reset();
    await this.save();
    this.emit({ e: 'replace', items: this.buildFeedItems() });
    this.emitState();
    return {
      ok: true,
      draft: messageDraft(target.content),
      restoredFiles,
      text: restoredFiles > 0 ? `Rewound conversation and restored ${restoredFiles} file(s).` : 'Rewound conversation.',
    };
  }

  async revertTurnFiles(turnIndex: number): Promise<{ ok: boolean; restoredFiles: number; text: string }> {
    if (this.running) return { ok: false, restoredFiles: 0, text: 'Stop the answer first.' };
    const msgs = this.history.getMessages();
    const userIdxs = this.nonCompactUserIndices();
    if (turnIndex < 0 || turnIndex >= userIdxs.length) {
      return { ok: false, restoredFiles: 0, text: 'Message not found.' };
    }
    const target = msgs[userIdxs[turnIndex]];
    const cp = await this.resolveTurnCheckpoint(target.checkpoint);
    if (cp) {
      const diff = await diffCheckpoint(cp).catch(() => null);
      const total = diff ? diff.modified.length + diff.created.length + diff.deleted.length : 0;
      if (diff && total > 0) {
        await restoreCheckpoint(cp, diff);
        return { ok: true, restoredFiles: total, text: `Restored ${total} file(s).` };
      }
      return { ok: true, restoredFiles: 0, text: 'Files already match the checkpoint.' };
    }
    if (turnIndex === userIdxs.length - 1) {
      const { count } = await globalSnapshotManager.undoLastTurn();
      if (count > 0) {
        return { ok: true, restoredFiles: count, text: `Restored ${count} file(s).` };
      }
    }
    return { ok: false, restoredFiles: 0, text: 'No checkpoint available for this step.' };
  }

  async permissions(action = 'list'): Promise<{ ok: boolean; bash: string[]; tools: string[]; text: string }> {
    if (action.trim().toLowerCase() === 'clear') {
      this.config.bashAllowlist = [];
      this.config.allowedTools = [];
      this.permissionMemory.bash.clear();
      this.permissionMemory.tools.clear();
      await patchGlobalConfig((c) => {
        c.bashAllowlist = [];
        c.allowedTools = [];
      }).catch(() => null);
      return { ok: true, bash: [], tools: [], text: 'Cleared all saved permission rules.' };
    }
    const bash = Array.from(new Set([...(this.config.bashAllowlist || []), ...this.permissionMemory.bash]));
    const tools = Array.from(new Set([...(this.config.allowedTools || []), ...this.permissionMemory.tools]));
    if (bash.length === 0 && tools.length === 0) {
      return { ok: true, bash: [], tools: [], text: 'No auto-approved commands or tools yet.' };
    }
    const lines = [
      ...bash.map((k) => `command  ${k}`),
      ...tools.map((k) => `tool     ${k}`),
      '',
      'Use /permissions clear to reset.',
    ];
    return { ok: true, bash, tools, text: lines.join('\n') };
  }

  async memory(action = 'get', fact = ''): Promise<{ ok: boolean; content: string; text: string }> {
    const sub = action.trim().toLowerCase();
    if (sub === 'clear') {
      await MemoryManager.clearMemory();
      this.history.updateSystemPrompt(await this.systemPrompt());
      return { ok: true, content: '', text: 'Cleared project memory bank (.devx/memory.md).' };
    }
    if (sub === 'add') {
      const clean = fact.trim();
      if (!clean) return { ok: false, content: await MemoryManager.loadMemory(), text: 'Usage: /memory add <fact or rule>' };
      await MemoryManager.addFact(clean);
      this.history.updateSystemPrompt(await this.systemPrompt());
      const content = await MemoryManager.loadMemory();
      return { ok: true, content, text: `Saved to memory: "${clean}"` };
    }
    const content = await MemoryManager.loadMemory();
    if (!content.trim()) {
      return { ok: true, content: '', text: 'Project memory is empty. Use /memory add <fact> to save a rule.' };
    }
    const capped = memoryForPrompt(content);
    const suffix = capped.omitted > 0 ? `\n\n(${capped.omitted} chars omitted from prompt cap)` : '';
    return { ok: true, content, text: `Project Memory (.devx/memory.md):\n${content}${suffix}` };
  }

  async doctor(): Promise<{ ok: boolean; checks: Array<{ name: string; status: 'ok' | 'warn' | 'fail'; details: string }>; text: string }> {
    const checks: Array<{ name: string; status: 'ok' | 'warn' | 'fail'; details: string }> = [];
    checks.push({ name: 'devx', status: 'ok', details: `v${DEVX_VERSION} · Node ${process.version} · ${os.platform()} ${os.arch()}` });
    checks.push({ name: 'workspace', status: fsSync.existsSync(this.opts.cwd) ? 'ok' : 'fail', details: `${this.opts.cwd} (${this.trusted ? 'trusted' : 'untrusted'})` });
    const gitStatus = await this.runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    checks.push({ name: 'git', status: gitStatus.ok ? 'ok' : 'warn', details: gitStatus.ok ? `branch ${gitStatus.stdout.trim()}` : 'not a git repository' });
    checks.push({
      name: 'provider',
      status: this.config.apiKey ? 'ok' : 'warn',
      details: `${this.config.provider || 'default'} / ${this.config.model || 'unset'}${this.config.apiKey ? '' : ' (no API key)'}`,
    });
    const mcpStatuses = this.opts.providerFactory ? [] : MCPManager.getInstance().getStatuses();
    const mcpFailed = mcpStatuses.filter((s) => s.status === 'failed');
    checks.push({
      name: 'mcp',
      status: mcpFailed.length > 0 ? 'warn' : 'ok',
      details: mcpStatuses.length === 0 ? 'no servers configured' : `${mcpStatuses.filter((s) => s.status === 'connected').length}/${mcpStatuses.length} connected`,
    });
    const text = checks.map((c) => `${c.status === 'ok' ? '●' : c.status === 'warn' ? '◐' : '○'} ${c.name}: ${c.details}`).join('\n');
    return { ok: true, checks, text };
  }

  async exportChat(format = 'markdown'): Promise<{ ok: boolean; filename: string; content: string; filePath?: string; error?: string }> {
    const msgs = this.history.getMessages();
    if (format === 'json') {
      const filename = `${this.sessions.getSession().id}.json`;
      return { ok: true, filename, content: JSON.stringify(msgs.filter((m) => m.role !== 'system'), null, 2) };
    }
    const res = await SessionExporter.exportToMarkdown(msgs, this.config.model || '');
    if (!res.success || !res.filePath) {
      return { ok: false, filename: 'chat.md', content: '', error: res.error || 'Export failed' };
    }
    const content = await fs.readFile(res.filePath, 'utf8').catch(() => '');
    return { ok: true, filename: path.basename(res.filePath), content, filePath: res.filePath };
  }

  async filesList(query = ''): Promise<string[]> {
    const all = await listProjectFiles(this.opts.cwd).catch(() => [] as string[]);
    const q = query.trim().toLowerCase();
    const filtered = q ? all.filter((f) => f.toLowerCase().includes(q)) : all;
    return filtered.slice(0, 50);
  }

  /** A custom command of the project (`/deploy args`) becomes a message. */
  async expandCustom(line: string): Promise<string | null> {
    const [name, ...rest] = line.trim().split(/\s+/);
    const found = await CustomCommandManager.findCommand(name);
    return found ? CustomCommandManager.expandTemplate(found.promptTemplate, rest.join(' ')) : null;
  }

  sessionId(): string {
    return this.sessions.getSession().id;
  }

  isRunning(): boolean {
    return this.running || this.pending.length > 0;
  }

  hasBackgroundWork(): boolean {
    try { return getBackgroundManager().list().some((t: any) => t.status === 'running'); } catch { return false; }
  }

  hasActiveSubagents(): boolean {
    try {
      const c = this.subagents?.counts();
      return !!c && (c.running > 0 || c.queued > 0);
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    this.stop();
    this.closeExternalSession();
    this.closed = true;
    delete interaction.askQuestions;
    if (this.bgChangeListener) {
      getBackgroundManager().off('change', this.bgChangeListener);
      this.bgChangeListener = null;
    }
    await getBackgroundManager().stopAll().catch(() => 0);
    this.subagents?.shutdown();
    MCPManager.getInstance().stopAll();
  }
}

// ───────────────────────── helpers ─────────────────────────

function extractCompactOriginals(msgs: Message[]): Array<{ role: string; content: string }> {
  const out: Array<{ role: string; content: string }> = [];
  for (const m of msgs) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const raw = (m.content || '').split('\n\n--- Attached Files ---')[0].trim();
    if (raw) {
      if (m.role === 'user' && (raw.startsWith(COMPACT_MARK) || raw.startsWith(ACTIVE_PLAN_NOTE_MARK) || raw.startsWith(BG_NOTE_MARK) || raw.startsWith(ORCHESTRATOR_EXECUTE_MARK) || raw.startsWith(ORCHESTRATOR_REVIEW_MARK))) continue;
      out.push({ role: m.role, content: raw });
    } else if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
      const names = m.tool_calls.map((c) => c.name).join(', ');
      out.push({ role: m.role, content: `[${names}]` });
    }
  }
  return out;
}

function isTextual(mime: string, name: string): boolean {
  if (mime.startsWith('text/')) return true;
  if (/(json|xml|yaml|javascript|typescript|csv|markdown|x-sh|toml)/.test(mime)) return true;
  return /\.(txt|md|json|ya?ml|toml|csv|log|py|js|ts|tsx|jsx|java|kt|c|h|cpp|rs|go|rb|php|sh|css|html|xml|sql|gradle|ini|cfg|conf|env)$/i.test(name);
}

/** The chat as the phone draws it: user messages, thoughts, answers and tools with what they returned. Also used for a chat that runs in a terminal. */
export function snapshotItems(messages: Message[], cwd?: string, onMedia?: (ref: MediaRef) => void, includeToolImages = true): any[] {
  const items: any[] = [];
  const toolsById = new Map<string, any>();
  const toolImgIndices: number[] = [];
  if (includeToolImages) {
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.role === 'tool' && m.images && m.images.length > 0) toolImgIndices.push(i);
    }
  }
  const keepSnapshotImgs = new Set(toolImgIndices.slice(-12));

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'system') continue;
    if (m.role === 'user') {
      const text = m.content.split('\n\n--- Attached Files ---')[0];
      if (text.startsWith(COMPACT_MARK)) { items.push({ k: 'compact', text: text.slice(COMPACT_MARK.length).trim() }); continue; }
      if (text.startsWith(ACTIVE_PLAN_NOTE_MARK) || text.startsWith(ORCHESTRATOR_EXECUTE_MARK) || text.startsWith(ORCHESTRATOR_REVIEW_MARK)) continue;
      if (text.startsWith(BG_NOTE_MARK)) { items.push({ k: 'note', kind: 'bg', text: text.slice(BG_NOTE_MARK.length).trim() }); continue; }
      if (text.startsWith(SUBAGENT_NOTE_MARK)) {
        const { userText } = splitSubagentNoteAndUser(text);
        if (userText) {
          const imageUrls = (m.images ?? []).map((img) => img.dataUrl).filter(Boolean);
          items.push({
            k: 'user',
            text: userText,
            files: attachedNames(m.content),
            images: m.images?.length ?? 0,
            ...(imageUrls.length > 0 ? { imageUrls } : {}),
            at: m.at,
          });
        }
        continue;
      }
      const imageUrls = (m.images ?? []).map((img) => img.dataUrl).filter(Boolean);
      items.push({
        k: 'user',
        text,
        files: attachedNames(m.content),
        images: m.images?.length ?? 0,
        ...(imageUrls.length > 0 ? { imageUrls } : {}),
        at: m.at,
      });
    } else if (m.role === 'assistant') {
      if (m.reasoning?.text) items.push({ k: 'thought', text: clip(m.reasoning.text, 20000), sec: m.reasoning.sec });
      // On screen the words come before the tools the model called after them.
      const hasText = Boolean(m.content?.trim());
      if (hasText) {
        items.push({ k: 'assistant', text: m.content, ...(m.durationSec ? { durationSec: m.durationSec } : {}) });
      }
      const calls = m.tool_calls ?? [];
      for (let ci = 0; ci < calls.length; ci++) {
        const c = calls[ci];
        const tool: any = {
          k: 'tool',
          id: c.id,
          name: c.name,
          args: clip(JSON.stringify(c.arguments ?? {}), TOOL_ARGS_CAP),
          desc: describe(c.name, c.arguments),
          result: null as string | null,
        };
        if (!hasText && m.durationSec && ci === calls.length - 1) {
          tool.durationSec = m.durationSec;
        }
        toolsById.set(c.id, tool);
        items.push(tool);
      }
    } else if (m.role === 'tool' && m.tool_call_id) {
      const t = toolsById.get(m.tool_call_id);
      if (t) {
        t.result = clip(m.content, TOOL_RESULT_CAP);
        if (includeToolImages && keepSnapshotImgs.has(i) && m.images && m.images.length > 0) {
          t.images = m.images.slice(0, 6).map(({ path, dataUrl }) => ({ path, dataUrl }));
        }
      }
      if (m.council && typeof m.council === 'object') {
        items.push({ k: 'council', id: String(m.council.id || m.tool_call_id), data: m.council });
      }
      if (Array.isArray(m.callTranscript) && m.callTranscript.length > 0) {
        for (const text of m.callTranscript) {
          if (typeof text === 'string' && text.trim()) {
            items.push({ k: 'note', kind: 'call', text });
          }
        }
      }
      // The chat of a phone shows the pictures that were looked at and the files that were sent, right after the tool.
      const ref = cwd ? mediaFromResult(m.name ?? t?.name ?? '', m.content, cwd) : null;
      if (ref) { onMedia?.(ref); items.push({ k: 'media', ...publicMedia(ref) }); }
    }
  }
  return items;
}

function attachedNames(content: string): string[] {
  const out: string[] = [];
  for (const m of content.matchAll(/\[Attached file(?: saved at)?: ([^\]\n]+?)(?: \(|\])/g)) out.push(path.basename(m[1]));
  return out;
}

const describe = getActionDescription;
