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
import { Tool, ToolSource, SubagentMode } from '../core/types.js';
import type { SubagentManager } from '../core/orchestrator.js';
import { createSubagentTools } from './subagent.js';

import { MCPManager } from '../mcp/manager.js';

export interface ToolSourceOptions {
  subagentManager?: SubagentManager;
  isOrchestraActive?: () => boolean;
  extraTools?: () => Tool[];
}

export function getTools(planMode: boolean, opts?: ToolSourceOptions): Tool[] {
  const studioTools = isWorkspaceStudioAvailable() ? WORKSPACE_STUDIO_TOOLS : [];
  const cuVisionTools = isComputerUseVisionAvailable() || isComputerUseControlAvailable()
    ? COMPUTER_USE_VISION_TOOLS
    : [];
  const baseTools = [readFileTool, listDirTool, searchTool, askQuestionsTool, webSearchTool, imageSearchTool, fetchUrlTool, saveMemoryTool, planReadyTool, todoListTool, searchChatsTool, searchSessionHistoryTool, ...studioTools, ...cuVisionTools, ...(isPhoneAttached() ? [sendFileTool] : [])];
  const manager = MCPManager.getInstance();
  // The tools of the big servers are not sent until the agent loads them; `mcp_search` is how it does.
  const mcpTools = [...(manager.hasLazy() ? [createMcpSearchTool(manager)] : []), ...manager.getTools()];

  if (planMode) {
    return [...baseTools, ...mcpTools];
  }

  const cuControlTools = isComputerUseControlAvailable() ? COMPUTER_USE_CONTROL_TOOLS : [];
  const orchestraTools = opts?.subagentManager && opts?.isOrchestraActive?.()
    ? createSubagentTools(opts.subagentManager)
    : [];

  return [...baseTools, writeFileTool, editFileTool, mkdirTool, bashTool, backgroundTool, diagnoseCodeTool, installPackageTool, servePreviewTool, mcpManageTool, ...cuControlTools, ...orchestraTools, ...mcpTools];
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
  return {
    current: () => {
      const base = getTools(planMode, opts);
      const extra = opts?.extraTools ? opts.extraTools() : [];
      return extra.length > 0 ? [...base, ...extra] : base;
    },
    explainMissing: (name) => MCPManager.getInstance().loadOnMiss(name),
  };
}

export { webSearchTool, imageSearchTool, fetchUrlTool, diagnoseCodeTool, installPackageTool, saveMemoryTool, planReadyTool, lastPlanReady, resetPlanReady, todoListTool, currentTodoList, resetTodoList, servePreviewTool, workspaceThemeTool, workspaceWallpaperTool, workspaceWidgetsTool };


