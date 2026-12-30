import type { CostParts, CostSource } from './cost.js';

export const DEVX_VERSION = '3.0.0';

export type Role = 'system' | 'user' | 'assistant' | 'tool';

export interface ToolCall {
  id: string;
  name: string;
  arguments: any;
  /**
   * Set by the provider when the model's tool arguments could not be parsed
   * (typically because the response was cut off by the output token limit).
   * The tool is not executed; the model gets this text back instead.
   */
  argsError?: string;
}

export interface Message {
  role: Role;
  content: string;
  /**
   * Pictures that go with this message: attached by the user, or (on a tool message) returned by
   * a tool such as read_file, so the model can look at a file from the disk.
   */
  images?: Array<{ path: string; dataUrl: string; /** Set on saved chats: the picture is in this file, not in the chat file (see session-media.ts). */ file?: string }>;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
  /**
   * Signed reasoning blocks of an assistant turn (Anthropic format). They are sent back
   * unchanged so the model keeps its chain of thought across tool calls.
   */
  thinking_blocks?: ThinkingBlock[];
  /**
   * Thinking text from an assistant tool-calling turn (OpenAI-compatible format used by
   * DeepSeek and similar reasoning models, which expect it back on tool rounds).
   */
  reasoning_content?: string;
  /**
   * The reasoning the model showed before this reply, kept with the saved session so a resumed
   * chat can unfold it again (ctrl+p). For the screen only: never sent to a provider and not
   * counted in the context.
   */
  reasoning?: { text: string; sec: string; stats: string };
  /** Total wall-clock seconds this assistant turn took; screen and session only. */
  durationSec?: number;
  /** When a user message was sent (for /rewind); screen and session only. */
  at?: number;
  /** The snapshot of the folder taken before this turn (for /rewind); screen and session only. */
  checkpoint?: string;
  /** Persisted Консилиум (council) discussion transcript for screen/session history only. */
  council?: Record<string, any>;
  /** Persisted phone call transcript lines for screen/session history only. */
  callTranscript?: string[];
}

export type ThinkingBlock =
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'redacted_thinking'; data: string };

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
  };
}

/**
 * Where the agent gets its tools. A plain list is fixed for the whole run; a source is asked again
 * before every request, so tools that appear while the agent works (MCP tools it loads on demand) are
 * seen at once.
 */
export interface ToolSource {
  current(): Tool[];
  /** A tool the agent called that is not in the list: a hint for the model (and the chance to load it), or undefined. */
  explainMissing?(name: string): string | undefined;
}

export interface ToolExecutionContext {
  signal?: AbortSignal;
  /** Shows a picture to the model together with the result of this tool call. */
  attachImage?: (image: { path: string; dataUrl: string }) => void;
  /** Optional working directory override for isolated subagent worktrees. */
  cwd?: string;
}

export interface Tool {
  name: string;
  definition: ToolDefinition;
  validateArgs(args: any): void;
  execute(args: any, config?: any, context?: ToolExecutionContext): Promise<string>;
}

export interface LLMRequest {
  messages: Message[];
  tools?: ToolDefinition[];
  signal?: AbortSignal;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Part of promptTokens that was served from the prompt cache. */
  cacheReadTokens?: number;
  /** Part of promptTokens that was written to the prompt cache. */
  cacheWriteTokens?: number;
  /** Tokens spent on reasoning (already included in completionTokens). */
  reasoningTokens?: number;
  /** The token counts are devx's own estimate: the endpoint did not report them. */
  tokensEstimated?: boolean;
  /** Cost in USD; undefined when the price of the model is not known. */
  cost?: number;
  /** What the cost is made of, in USD: ordinary input, cached input, cache writes, output. Sums to `cost`. */
  costParts?: CostParts;
  /** reported: the provider said it; listed: the endpoint's own price list; estimated: catalogue price. */
  costSource?: CostSource;
}

export interface LLMResponse {
  content: string | null;
  toolCalls?: ToolCall[];
  usage?: TokenUsage;
  thinkingBlocks?: ThinkingBlock[];
}

export type LLMStreamChunk =
  | { type: 'reasoning_delta'; delta: string }
  | { type: 'content_delta'; delta: string }
  | { type: 'tool_generating'; name: string; bytes: number; targetHint?: string }
  | { type: 'done'; response: LLMResponse };

export interface LLMProvider {
  id: string;
  chat(request: LLMRequest): Promise<LLMResponse>;
  chatStream?(request: LLMRequest): AsyncGenerator<LLMStreamChunk, LLMResponse, unknown>;
  /**
   * A request was sent but no answer came back (cancelled, connection lost). The provider usually
   * bills it anyway: this prices an estimate of it (tokens guessed, so the cost is an estimate too)
   * and records it with the session usage.
   */
  lostRequestUsage?(promptTokens: number, completionTokens: number): TokenUsage;
  /** Messages for the user collected while talking to the endpoint (returned once). */
  drainNotices?(): string[];
}

export interface UIConfig {
  diffColors?: boolean;
  promptHistoryFuzzy?: boolean;
}

export type BannerMode = 'clean' | 'full' | 'minimal' | 'off';

export type SubagentStatus = 'queued' | 'running' | 'completed' | 'failed' | 'stopped';
export type SubagentMode = 'read_only' | 'full';
export type SubagentIsolation = 'shared' | 'worktree';

export interface OrchestraConfig {
  enabled?: boolean;
  workerProvider?: string;
  workerModel?: string;
  workerEffort?: string | null;
  maxConcurrent?: number;
  maxTotalPerRun?: number;
  isolation?: SubagentIsolation;
  autoApproveWorkers?: boolean;
}

export interface CouncilMemberConfig {
  id: string;
  provider: string;
  model: string;
  role?: string;
  effort?: string | null;
}

export interface CouncilConfig {
  enabled?: boolean;
  members?: CouncilMemberConfig[];
  rounds?: number;
  chairman?: 'first' | 'lead';
}

export interface SubagentStepPreview {
  kind: 'tool_start' | 'tool_end' | 'thought' | 'assistant' | 'error';
  text: string;
  toolName?: string;
  ts: number;
}

export interface SubagentSummary {
  id: string;
  role: string;
  mode: SubagentMode;
  modelSource: 'worker' | 'inherit';
  provider?: string;
  model: string;
  status: SubagentStatus;
  isolation: SubagentIsolation;
  currentAction: string;
  liveSnippet: string;
  promptPreview?: string;
  liveReasoning?: string;
  recentSteps?: SubagentStepPreview[];
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  toolsCount: number;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  filesTouched: string[];
  summary?: string;
  error?: string;
}

export interface SubagentLogEntry {
  at: number;
  kind: 'user' | 'thought' | 'assistant' | 'tool_start' | 'tool_end' | 'system' | 'error';
  text: string;
  toolName?: string;
  args?: string;
  result?: string;
}

export interface SubagentDetail extends SubagentSummary {
  prompt: string;
  worktreePath?: string;
  logs: SubagentLogEntry[];
}

export interface AgentConfig {
  /** Optional working directory override (used e.g. for isolated subagent worktrees). */
  cwd?: string;
  /** Orchestra mode configuration (lead + worker subagent pool). */
  orchestra?: OrchestraConfig;
  /** Council ("Консилиум") multi-model discussion configuration. */
  council?: CouncilConfig;
  /** Interface language id (see core/i18n.ts); English when missing. */
  language?: string;
  maxContextTokens: number;
  maxIterations: number;
  provider?: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  planMode?: boolean;
  autoApprove?: boolean;
  /**
   * YOLO without the safety net: nothing is asked, dangerous commands and credential files included.
   * Needs autoApprove; lasts for one run only (never saved).
   */
  autoApproveAll?: boolean;
  bashAllowlist?: string[];
  /** MCP tools the user allowed with "Always" on an approval card. */
  allowedTools?: string[];
  /** Commands run before and after tools (see core/hooks.ts). */
  hooks?: import('./hooks.js').HooksConfig;
  trustedProjects?: Record<string, boolean>;
  dataSaverLimitMB?: number;
  pureBlackTheme?: boolean;
  theme?: string;
  onboarded?: boolean;
  apiKeys?: Record<string, string>;
  baseUrls?: Record<string, string>;
  maxCostUSD?: number;
  /** Seconds a request may stay silent before devx gives up on it and sends it again (default 300, 0: never). */
  requestTimeoutSeconds?: number;
  /** Context window per model id, in tokens; it wins over every other source. */
  contextLimits?: Record<string, number>;
  /** Forces one wire format for every model; by default devx picks per model. */
  apiFormat?: 'openai' | 'anthropic';
  /** Own prices per model id, USD per 1M tokens; they win over every other source. */
  prices?: Record<string, { input: number; output: number; cacheRead?: number; cacheWrite?: number }>;
  banner?: BannerMode;
  ui?: UIConfig;
  /**
   * The codebase map in the system prompt: the project's files with their exported symbols.
   * On by default. Off keeps the prompt short and stops devx from reading the folder at all;
   * a project can switch it off for itself in .devx.json (`codebaseMap: false`, or
   * `context: { codebaseMap: false }`).
   */
  codebaseMap?: boolean;
  /**
   * Which service the web_search tool asks (see core/web-search.ts). `auto` is the free way:
   * DuckDuckGo's page, then its APIs. A key for another service puts it first.
   */
  webSearch?: {
    provider?: 'auto' | 'brave' | 'tavily' | 'serper' | 'deepseek' | 'exa' | 'custom';
    /** key per service id */
    keys?: Record<string, string>;
    /** address of the user's own service */
    urls?: Record<string, string>;
  };
}

export interface PermissionGuard {
  check(toolName: string, args: any): boolean;
  askUser(toolName: string, args: any): Promise<boolean>;
}

export type AgentEvent =
  | { type: 'reasoning_delta'; delta: string }
  | { type: 'text_delta'; delta: string }
  | { type: 'text'; content: string }
  | { type: 'tool_generating'; name: string; bytes: number; targetHint?: string }
  | { type: 'tool_start'; id: string; name: string; argsRaw: string; actionDesc: string }
  | { type: 'tool_end'; id: string; name: string; result: string; images?: Array<{ path: string; dataUrl: string }> }
  | { type: 'reconnecting'; attempt: number; maxAttempts: number; delayMs: number; reason: string }
  | { type: 'reconnected'; attempt: number }
  | { type: 'error'; message: string; isFatal: boolean }
  | { type: 'system'; message: string }
  /** A message the user typed while the agent was working; it was added to the conversation. */
  | { type: 'user_message'; content: string }
  /** A background task ended or printed a line the model asked to hear about; it was added to the conversation. */
  | { type: 'background_note'; content: string }
  | { type: 'usage'; usage: TokenUsage };
