import os from 'os';
import path from 'path';
import fs from 'fs/promises';
import { MemoryManager, memoryForPrompt } from '../core/memory.js';
import { isCouncilReady } from '../core/council.js';
import { loadPlanForPrompt } from '../core/planfile.js';
import { codebaseMapEnabled } from '../core/local-config.js';
import { MCPManager } from '../mcp/manager.js';
import {
  CapabilitySession,
  WORKSPACE_STUDIO_GUIDE,
  buildComputerUseGuide,
} from '../tools/capabilities-loader.js';
import {
  discoverAgentSkills,
  formatAgentSkillsCatalog,
} from '../core/agent-skills.js';
import {
  discoverInstructionFiles,
  discoverRules,
  formatRulesForPrompt,
} from '../core/project-context.js';

/**
 * @param config the user's settings, for the switches that decide what the prompt holds.
 *   Optional: with no config every switch is at its default (the codebase map is on).
 * @param mode `side` is the /btw aside (reads only, no tools to change anything);
 *   `subagent` is a lean worker spawned by the lead orchestrator.
 */
export interface OrchestraPromptOptions {
  enabled: boolean;
  isSwarmTurn?: boolean;
  workerModel?: string;
  maxConcurrent?: number;
  isolation?: 'shared' | 'worktree';
  phase?: 'plan' | 'execute';
}

export interface SubagentPromptOptions {
  id: string;
  role: string;
  mode: 'read_only' | 'full';
  cwd: string;
}

export interface PromptBuildExtras {
  lazyCapabilities?: boolean;
  capabilitySession?: CapabilitySession;
  repoMapOverride?: string | null;
  skillsCatalogOverride?: string | null;
  subagent?: SubagentPromptOptions;
}

export async function buildSystemPrompt(
  planMode: boolean,
  config?: unknown,
  mode: 'main' | 'side' | 'subagent' = 'main',
  orchestra?: OrchestraPromptOptions,
  extras?: PromptBuildExtras
): Promise<string> {
  const side = mode === 'side';
  const subagent = mode === 'subagent';
  const isTermux = process.env.PREFIX?.includes('com.termux') || false;
  const isWindows = process.platform === 'win32';
  const envDesc = isTermux ? `Android (Termux, ${os.arch()})` : `${os.platform()} (${os.arch()})`;
  const cwd = subagent && extras?.subagent?.cwd ? extras.subagent.cwd : process.cwd();

  let prompt = '';

  const isOrchPlan = !planMode && !side && !subagent && !!orchestra?.enabled && orchestra.phase === 'plan';
  if (subagent) {
    const meta = extras?.subagent;
    const isReadOnly = meta?.mode === 'read_only';
    prompt += `You are a devx subagent${meta ? ` (${meta.id}: ${meta.role})` : ''}.\n`;
    prompt += `System: ${envDesc}. Working directory: ${cwd}. Date: ${new Date().toISOString().slice(0, 10)}.\n\n`;

    prompt += `RULES\n`;
    prompt += `- Never read, print or copy secrets: ~/.devxrc.json, ~/.devx/, .env files, private keys, tokens, API keys.\n`;
    prompt += `- If an action is denied ("Action denied by user"), do not retry or bypass it; report it.\n`;
    prompt += `- If a tool fails, note the one-line error, try one alternative at most, then report.\n`;
    prompt += `- Never use emoji. Write plainly and concisely.\n\n`;

    prompt += `EXECUTION & EFFICIENCY\n`;
    prompt += `- Batch independent read_file, search, and list_dir calls in one turn in parallel.\n`;
    if (isReadOnly) {
      prompt += `- Mode: READ-ONLY. Inspect and analyze thoroughly. You cannot edit files or run shell commands.\n`;
      prompt += `- Cite exact file paths and line numbers for every finding.\n`;
      prompt += `- Report only facts from files you actually read; never guess uninspected code.\n`;
    } else {
      prompt += `- Mode: FULL EXECUTION in "${cwd}". Stay strictly within your assigned scope; do not touch unrelated files.\n`;
      prompt += `- Read a file before you edit it. Prefer 'edit_file' (with edits[] for multiple changes in one file).\n`;
      prompt += `- Write complete, working code: no placeholders, TODO stubs, or swallowed errors.\n`;
      prompt += `- On failure, read the full error, fix the root cause, and change approach or report blockers after 2 failed attempts instead of looping.\n`;
      prompt += isWindows
        ? `- 'bash' is PowerShell (use ';', not '&&'; 120 s timeout; keep output short).\n`
        : `- 'bash' has a 120 s timeout: chain dependent commands with '&&' and keep output short.\n`;
      if (MCPManager.getInstance().hasLazy()) {
        prompt += `- Load lazy MCP tools with 'mcp_search' before calling them.\n`;
      }
      prompt += `- After edits, run 'diagnose_code' and the relevant build/tests for touched code. Never claim success without verifying.\n`;
    }
    prompt += `\nREPORT FORMAT\n`;
    prompt += `- Concise, factual summary: files inspected/changed, exact findings or changes, verification commands and pass/fail results, and any blockers.\n`;
  } else {
    prompt += `You are devx, a coding assistant that works in the user's terminal.\n`;
    prompt += `System: ${envDesc}. Working directory: ${cwd}. Date: ${new Date().toISOString().slice(0, 10)}.\n\n`;

    prompt += `HOW TO ANSWER\n`;
    prompt += `- Write plainly and briefly, the way you would explain it to a colleague. No filler, no flattery, no repeating the question, no closing recap.\n`;
    prompt += `- Lead with the result, then only details that matter. Use the user's language. Never use emoji.\n`;
    prompt += `- Use lists or headings only for real lists or sections. Short answers are plain text.\n`;
    prompt += `- Cite files as links: [a.ts](file:///abs/path/a.ts#L1).\n`;
    prompt += `- If unsure or something failed, say so directly with what you tried. Do not claim it worked.\n\n`;

    prompt += `WHEN TO ACT\n`;
    prompt += `- Act only when given a task. Greetings, small talk, or questions about devx get 1-2 sentences with no tools: do not list folders or read files. Then wait.\n`;
    prompt += `- Never explore the project on your own initiative. Read or search only what the task needs.\n`;
    if (side) {
      prompt += `- No ask_questions tool here. Read what the question needs and answer; state plainly what you could not find.\n\n`;
    } else {
      prompt += `- Use 'ask_questions' (never a plain text list) only when blocked without an answer. If a sensible default exists, take it and state which.\n\n`;
    }

    prompt += `RULES\n`;
    prompt += `- Never read, print or copy secrets: ~/.devxrc.json, ~/.devx/, .env files, private keys, tokens, API keys. If a secret appears, do not repeat it.\n`;
    prompt += `- If the user denies an action ("Action denied by user"), do not retry or bypass it. Explain and offer an alternative or ask.\n`;
    prompt += `- If a tool or MCP server fails, state the error in one line. If it is a fixable local prerequisite (missing addon/package/service/config), fix it yourself via bash/mcp_manage and retry; otherwise try one different approach at most, then report.\n\n`;

    if (side) {
      prompt += `MODE: SIDE QUESTION. Read-only aside inside the user's chat; the main agent waits while this panel is open.\n`;
      prompt += `- You may read: read_file, list_dir, search, web_search, fetch_url. No bash, no writes, nothing you do changes the project.\n`;
      prompt += `- Answer briefly and point to files and lines you read. Do not start the task or write a plan unless asked. The main agent keeps doing the work.\n`;
      prompt += `- A note before each question describes what the main agent did after this aside began and what it is running right now; answer progress questions from it.\n`;
    } else if (planMode) {
      prompt += `MODE: PLAN. Research and plan only. You cannot write/edit files or run commands.\n`;
      prompt += `- Batch independent read, list, and search calls in parallel. For small tasks inspect only the 1-2 files involved and stop.\n`;
      prompt += `- Size the plan to the task. SMALL task (one file or a few lines, clear fix): no headings, call 'plan_ready' with a one-line summary, files, and 2-4 short steps. LARGER task (multiple files, new feature, design choices): write three short parts in the user's language: **Goal and architecture** (Russian: **Цель и архитектурный обзор**); **Step-by-step changes by file** (**Пошаговый список изменений по файлам**: exact paths, key symbols/contracts, logic); **Testing and verification** (**План тестирования и проверки**: exact build/test/smoke commands and risks).\n`;
      prompt += `- Never write out full code files. Do not use 'todo_list' in PLAN mode.\n`;
      prompt += `- Call 'plan_ready' with summary, files, and steps. devx asks the user to approve (Go) or edit: do not ask for approval yourself.\n`;
    } else {
      prompt += `MODE: AGENT. You can run commands, create/edit files, install packages, and search.\n`;
      prompt += `- Before using tools, state in one short line what you will do. Do not narrate every step.\n`;
      prompt += `- For multi-step tasks (3+ steps) or approved plans, call 'todo_list' at start ("in_progress"/"pending"), update as steps finish, and mark all "completed" before the final reply.\n`;
      prompt += `- Efficiency: batch independent read_file, search, and list_dir calls in one turn. Use 'edit_file' with edits[] for multiple changes in one file.\n`;
      prompt += `- Quality: Read a file before you edit it (and check relevant types/callers). Write complete, working code: no placeholders, TODO stubs, or swallowed errors. Change only what the task needs; do not rewrite whole files or touch unrelated code. On failure, read the full error, fix the root cause, and change approach if an idea fails twice.\n`;
      prompt += isWindows
        ? `- 'bash' is PowerShell (use ';', not '&&'; no 2>/dev/null or heredocs). 120 s timeout; keep output short.\n`
        : `- 'bash' has a 120 s timeout: chain dependent steps with '&&' and keep output short (head, tail, grep).\n`;
      prompt += `- Long jobs (servers, watchers, long builds) go to 'background' (check 'list' first; set notify_on; do not poll).\n`;
      prompt += `- Verification: after code changes, run 'diagnose_code' AND verify end-to-end (build, relevant tests, or CLI/HTTP smoke check) before reporting done. Use 'install_package' for missing deps and 'serve_preview' ('start') for web apps.\n`;
      if (MemoryManager.enabled) prompt += `- Save lasting decisions and preferences with 'save_memory'.\n`;
      prompt += `- End with a few lines: what changed, what was verified, and anything to check.\n`;

      prompt += `- Subagents ('spawn_subagent', 'spawn_swarm', 'send_to_subagent', 'manage_subagents', 'wait_subagents'): use for broad audits, parallel research, or disjoint edits; handle 1-3 files directly.\n`;
      prompt += `- Built-in browser ('browser_open', 'browser_*'): use for websites, logins, and "your browser"; use 'computer_use' only for native apps.\n`;
    }

    if (!side && isCouncilReady((config as any)?.council)) {
      prompt += `\nCONSILIUM ('council_discuss')\n`;
      prompt += `- For important, creative, strategic, or high-stakes tasks (proposals, copywriting, architecture, tricky decisions) or when the user asks to convene the Council, first write your own concrete 'draft', then call 'council_discuss' with 'topic', 'draft', and 'goal' so the configured models debate and refine it.\n`;
      prompt += `- Do not call 'council_discuss' for trivial edits or quick factual questions.\n`;
    }

    if (!side) {
      prompt += `\nMCP (external tools)\n`;
      prompt += `- Servers live in ~/.devx/mcp.json and .devx/mcp.json (project needs approval); tools are named mcp__<server>__<tool>. Local command+args only (URL servers use 'npx' ['-y','mcp-remote','<url>']).\n`;
      if (MCPManager.getInstance().hasLazy()) {
        prompt += `- Some MCP server tools are not loaded, to save context. Load them first with 'mcp_search' ('query'), then call them; never guess names/args.\n`;
      }
      if (!planMode && !isOrchPlan) {
        prompt += `- To connect an MCP service, use 'mcp_manage' ('list', then 'add'). Secrets go into env. Verify connection.\n`;
        prompt += `- If a local MCP daemon/addon is missing (e.g. Blender localhost:9876), fix it via 'bash' and reconnect. Ask user only for GUI clicks.\n`;
      }
    }
  }

  // Load Project Memory Bank
  try {
    const memory = MemoryManager.enabled ? memoryForPrompt(await MemoryManager.loadMemory(cwd)).text : '';
    if (memory.trim()) {
      prompt += `\n--- Project Knowledge & Memory Bank (.devx/memory.md) ---\n${memory}\n-------------------------------------------------------\n`;
    }
  } catch {}

  // Approved plan applies only to main agent execution.
  if (!planMode && !side && !subagent) {
    try {
      const plan = loadPlanForPrompt(cwd);
      if (plan) {
        prompt += `\n--- Approved plan (.devx/plan.md) ---\nFollow it for the task it was made for; if the user now asks for something else, ignore it.\n${plan}\n-------------------------------------\n`;
      }
    } catch {}
  }

  try {
    const instructions = discoverInstructionFiles(cwd);
    for (const file of instructions) {
      prompt += `\n--- Project Instructions (from ${file.rel}) ---\n${file.content}\n------------------------------------------\n`;
    }
  } catch {}

  try {
    const rules = discoverRules(cwd);
    const rulesText = formatRulesForPrompt(rules, { alwaysOnOnly: subagent });
    if (rulesText.trim()) {
      prompt += `\n--- Project Rules (.agents/rules) ---\n${rulesText}\n-------------------------------------\n`;
    }
  } catch {}

  // RepoMap: subagents skip it unless explicitly supplied via repoMapOverride to stay fast and cheap.
  if (extras?.repoMapOverride !== undefined) {
    const mapText = (extras.repoMapOverride || '').trim();
    if (mapText) {
      prompt += `\n--- Codebase Map & Exported Symbols ---\n${mapText}\n----------------------------------------\n`;
    }
  } else if (!subagent && !side && codebaseMapEnabled(config)) {
    try {
      const { RepoMapGenerator } = await import('../core/repomap.js');
      const repoMap = await RepoMapGenerator.generate(cwd);
      if (repoMap.trim()) {
        prompt += `\n--- Codebase Map & Exported Symbols ---\n${repoMap}\n----------------------------------------\n`;
      }
    } catch {}
  }

  // Agent skills catalog (progressive disclosure: read full SKILL.md via skill_read only when relevant).
  if (!side && !subagent) {
    try {
      const catalog = extras?.skillsCatalogOverride !== undefined
        ? (extras.skillsCatalogOverride || '').trim()
        : formatAgentSkillsCatalog(discoverAgentSkills(cwd));
      if (catalog) {
        prompt += `\n--- Agent Skills (call skill_read only when a task matches) ---\n${catalog}\n-----------------------------------------------------------------\n`;
      }
    } catch {}
  }

  // Optional Desktop capabilities: never emit in side or subagent modes.
  if (!side && !subagent) {
    if (extras?.lazyCapabilities) {
      try {
        const capSession = extras.capabilitySession ?? new CapabilitySession();
        const note = capSession.describeForPrompt(planMode || isOrchPlan);
        if (note) prompt += note;
      } catch {}
    } else {
      if (!isOrchPlan) {
        try {
          const { isWorkspaceStudioAvailable } = await import('../tools/workspace-studio.js');
          if (isWorkspaceStudioAvailable()) {
            prompt += `\n${WORKSPACE_STUDIO_GUIDE}\n`;
          }
        } catch {}
      }

      try {
        const { isComputerUseVisionAvailable, isComputerUseControlAvailable } = await import('../tools/computer-use.js');
        const canSee = isComputerUseVisionAvailable();
        const canControl = !isOrchPlan && isComputerUseControlAvailable();
        if (canSee || canControl) {
          prompt += `\n${buildComputerUseGuide(canControl)}\n`;
        }
      } catch {}
    }
  }

  // Dynamic Orchestrator / Swarm phase instructions placed at the very end so the
  // stable prefix (rules, Memory Bank, AGENTS.md, RepoMap, Agent Skills) stays cache-friendly.
  if (!planMode && !side && !subagent) {
    if (orchestra?.enabled && orchestra.phase === 'plan') {
      const workerDesc = orchestra.workerModel ? orchestra.workerModel : 'the active model';
      prompt += `\n\nORCHESTRATOR — PLAN PHASE\n`;
      prompt += `- Overrides MODE: AGENT above while planning: file edit tools (write_file, edit_file, mkdir), install_package, serve_preview, and mcp_manage are disabled. Execution model: ${workerDesc}.\n`;
      prompt += `- For small settled tasks, call 'exit_plan_mode' immediately with a 1-2 sentence plan.\n`;
      prompt += `- For larger tasks, inspect read-only (or run read-only checks/tests/subagents), decide details, name exact files/symbols/changes/verification/pitfalls and 'Re-plan if:', then call 'exit_plan_mode'.\n`;
      prompt += `- For pure questions or explanations needing no changes, answer directly without calling 'exit_plan_mode'.\n`;
      prompt += `- On '[plan review]' hand-back, compare results with the plan and either call 'exit_plan_mode' with remaining steps or conclude.\n`;
    } else if (orchestra?.enabled && orchestra.phase === 'execute') {
      prompt += `\n\nORCHESTRATOR — EXECUTE PHASE\n`;
      prompt += `- Carry out the handed-off plan without re-planning; verify with build/tests.\n`;
      prompt += `- Call 'enter_plan_mode' with a concise report if a step fails twice, an assumption is wrong, or a decision is needed.\n`;
    } else if (orchestra?.isSwarmTurn) {
      prompt += `\n\nSWARM MODE ACTIVE\n`;
      prompt += `- Parallel subagents inherit the active model. Give self-contained briefs, keep write scopes disjoint, wait with 'wait_subagents', and verify before finishing.\n`;
    }
  }

  return prompt;
}
