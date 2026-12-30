import { readFileTool, writeFileTool, editFileTool, listDirTool, mkdirTool } from './fs.js';
import { bashTool } from './bash.js';
import { backgroundTool } from './background.js';
import { searchTool } from './search.js';
import { askQuestionsTool } from './questions.js';
import { webSearchTool, fetchUrlTool } from './web.js';
import { imageSearchTool } from './image-search.js';
import {
  WORKSPACE_STUDIO_TOOLS,
  isWorkspaceStudioAvailable,
  workspaceThemeTool,
  workspaceWallpaperTool,
  workspaceWidgetsTool,
} from './workspace-studio.js';
import {
  COMPUTER_USE_CONTROL_TOOLS,
  COMPUTER_USE_VISION_TOOLS,
  isComputerUseControlAvailable,
  isComputerUseVisionAvailable,
} from './computer-use.js';
import {
  CapabilitySession,
  createLoadCapabilityTool,
  getCapabilityGuide,
  getLoadedCapabilityTools,
  isControlComputerUseTool,
  WORKSPACE_STUDIO_GUIDE,
  buildComputerUseGuide,
} from './capabilities-loader.js';
import {
  discoverAgentSkills,
  formatAgentSkillsCatalog,
  createAgentSkillTool,
  createInstallSkillTool,
} from '../core/agent-skills.js';
import { diagnoseCodeTool } from './diagnostics.js';
import { installPackageTool } from './packages.js';
import { saveMemoryTool } from '../core/memory.js';
import { planReadyTool, lastPlanReady, resetPlanReady } from './plan.js';
import { todoListTool, currentTodoList, resetTodoList } from './todo.js';
import { servePreviewTool } from './server.js';
import { mcpManageTool } from './mcp.js';
import { createMcpSearchTool } from './mcp-search.js';
import { searchChatsTool } from './chats.js';
import { searchSessionHistoryTool } from './compacted-history.js';
import { sendFileTool, isPhoneAttached } from './send-file.js';
import { BROWSER_CONTROL_TOOLS, BROWSER_READONLY_TOOLS } from './browser.js';
import { Tool, ToolSource, SubagentMode } from '../core/types.js';
import type { SubagentManager } from '../core/orchestrator.js';
import { createSubagentTools } from './subagent.js';

import { MCPManager } from '../mcp/manager.js';

export interface ToolSourceOptions {
  subagentManager?: SubagentManager;
  isOrchestraActive?: () => boolean;
  orchestratorPhase?: () => 'plan' | 'execute' | null;
  planExecuteTools?: () => Tool[];
  extraTools?: () => Tool[];
  councilTool?: Tool | null;
  lazyCapabilities?: boolean;
  capabilitySession?: CapabilitySession;
}

export function getTools(planMode: boolean, opts?: ToolSourceOptions): Tool[] {
  const lazy = !!opts?.lazyCapabilities;
  const session = lazy ? (opts?.capabilitySession ?? new CapabilitySession()) : undefined;
  const orchPhase = planMode ? null : (opts?.orchestratorPhase?.() ?? null);
  const readOnlyPhase = planMode || orchPhase === 'plan';

  const studioTools = readOnlyPhase
    ? []
    : lazy
      ? (session!.isLoaded('workspace_studio') && isWorkspaceStudioAvailable() ? WORKSPACE_STUDIO_TOOLS : [])
      : (isWorkspaceStudioAvailable() ? WORKSPACE_STUDIO_TOOLS : []);

  const cuVisionTools = lazy
    ? (session!.isLoaded('computer_use') && (isComputerUseVisionAvailable() || isComputerUseControlAvailable()) ? COMPUTER_USE_VISION_TOOLS : [])
    : (isComputerUseVisionAvailable() || isComputerUseControlAvailable() ? COMPUTER_USE_VISION_TOOLS : []);

  const loadCapTool = lazy && session!.unloadedCapabilities(readOnlyPhase).length > 0
    ? [createLoadCapabilityTool(session!, readOnlyPhase)]
    : [];

  const includePlanReady = orchPhase === null;
  const baseTools = [
    readFileTool,
    listDirTool,
    searchTool,
    askQuestionsTool,
    webSearchTool,
    imageSearchTool,
    fetchUrlTool,
    saveMemoryTool,
    ...(includePlanReady ? [planReadyTool] : []),
    todoListTool,
    searchChatsTool,
    searchSessionHistoryTool,
    createAgentSkillTool(),
    createInstallSkillTool(),
    ...loadCapTool,
    ...studioTools,
    ...cuVisionTools,
    ...(opts?.councilTool ? [opts.councilTool] : []),
    ...(isPhoneAttached() ? [sendFileTool] : []),
  ];
  const manager = MCPManager.getInstance();
  // The tools of the big servers are not sent until the agent loads them; `mcp_search` is how it does.
  const mcpTools = [...(manager.hasLazy() ? [createMcpSearchTool(manager)] : []), ...manager.getTools()];

  // Subagents are always available (even when Orchestrator is off) so the agent can spawn, message, and stop them.
  const subagentTools = opts?.subagentManager
    ? createSubagentTools(opts.subagentManager, { readOnlyOnly: readOnlyPhase })
    : [];
  const phaseTools = opts?.planExecuteTools?.() ?? [];

  if (planMode) {
    return [...baseTools, ...BROWSER_READONLY_TOOLS, ...subagentTools, ...mcpTools];
  }

  if (orchPhase === 'plan') {
    return [...baseTools, bashTool, diagnoseCodeTool, ...BROWSER_READONLY_TOOLS, ...subagentTools, ...phaseTools, ...mcpTools];
  }

  const cuControlTools = lazy
    ? (session!.isLoaded('computer_use') && isComputerUseControlAvailable() ? COMPUTER_USE_CONTROL_TOOLS : [])
    : (isComputerUseControlAvailable() ? COMPUTER_USE_CONTROL_TOOLS : []);

  return [...baseTools, writeFileTool, editFileTool, mkdirTool, bashTool, backgroundTool, diagnoseCodeTool, installPackageTool, servePreviewTool, mcpManageTool, ...BROWSER_READONLY_TOOLS, ...BROWSER_CONTROL_TOOLS, ...cuControlTools, ...subagentTools, ...phaseTools, ...mcpTools];
}

/**
 * Tools available to a spawned subagent (never includes subagent-spawning tools to prevent recursion).
 */
export function getSubagentWorkerTools(mode: SubagentMode): Tool[] {
  if (mode === 'read_only') {
    return [readFileTool, listDirTool, searchTool, webSearchTool, imageSearchTool, fetchUrlTool, searchChatsTool];
  }
  const manager = MCPManager.getInstance();
  const mcpTools = [...(manager.hasLazy() ? [createMcpSearchTool(manager)] : []), ...manager.getTools()];
  return [
    readFileTool,
    listDirTool,
    searchTool,
    webSearchTool,
    imageSearchTool,
    fetchUrlTool,
    searchChatsTool,
    writeFileTool,
    editFileTool,
    mkdirTool,
    bashTool,
    diagnoseCodeTool,
    installPackageTool,
    ...mcpTools,
  ];
}

/**
 * The tools of a /btw side chat: reading only. No bash, no writes, no todo/plan/memory, no MCP and
 * no ask_questions: the panel never changes the project and never takes the keyboard for a card.
 */
export function getBtwTools(): Tool[] {
  return [readFileTool, listDirTool, searchTool, webSearchTool, imageSearchTool, fetchUrlTool];
}

/** The tools for an agent run: asked again before every request, so what the agent loads is there at its next step. */
export function getToolSource(planMode: boolean, opts?: ToolSourceOptions): ToolSource {
  const session = opts?.lazyCapabilities
    ? (opts.capabilitySession ?? new CapabilitySession())
    : undefined;
  const effectiveOpts = session ? { ...opts, capabilitySession: session } : opts;
  return {
    current: () => {
      const base = getTools(planMode, effectiveOpts);
      const extra = effectiveOpts?.extraTools ? effectiveOpts.extraTools() : [];
      return extra.length > 0 ? [...base, ...extra] : base;
    },
    explainMissing: (name) => {
      const mcpMiss = MCPManager.getInstance().loadOnMiss(name);
      if (mcpMiss) return mcpMiss;
      if (session) {
        const cap = session.capabilityForToolName(name);
        if (cap) {
          if (cap === 'workspace_studio' && planMode) {
            return `Error: Tool '${name}' is disabled in PLAN mode (read-only).`;
          }
          if (isControlComputerUseTool(name) && (planMode || !isComputerUseControlAvailable())) {
            return `Error: Tool '${name}' is disabled (${planMode ? 'PLAN mode is read-only' : 'Computer Use control is disabled'}).`;
          }
          if (session.availableCapabilities(planMode).includes(cap)) {
            return `Error: Tool '${name}' is not loaded yet. Call 'load_capability' with { capabilities: ["${cap}"] } first, then call '${name}' on your next step.`;
          }
          return `Error: Tool '${name}' is unavailable (Desktop bridge for "${cap}" is not connected).`;
        }
      }
      return undefined;
    },
  };
}

export { webSearchTool, imageSearchTool, fetchUrlTool, diagnoseCodeTool, installPackageTool, saveMemoryTool, planReadyTool, lastPlanReady, resetPlanReady, todoListTool, currentTodoList, resetTodoList, servePreviewTool, workspaceThemeTool, workspaceWallpaperTool, workspaceWidgetsTool, CapabilitySession, createLoadCapabilityTool, WORKSPACE_STUDIO_GUIDE, buildComputerUseGuide, discoverAgentSkills, formatAgentSkillsCatalog, createAgentSkillTool, createInstallSkillTool };


