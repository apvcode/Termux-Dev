import { execSync } from 'child_process';
import pc from 'picocolors';
import { getCurrentTheme } from './theme.js';

export interface GitStatusInfo {
  branch: string;
  isDirty: boolean;
}

export class GitStatusCache {
  private static cachedInfo: GitStatusInfo | null | undefined = undefined;
  private static lastCheckTime = 0;
  private static readonly TTL_MS = 10000; // 10s fallback TTL

  public static getStatus(forceRefresh = false): GitStatusInfo | null {
    const now = Date.now();
    if (!forceRefresh && GitStatusCache.cachedInfo !== undefined && (now - GitStatusCache.lastCheckTime < GitStatusCache.TTL_MS)) {
      return GitStatusCache.cachedInfo;
    }

    GitStatusCache.lastCheckTime = now;
    try {
      const branch = execSync('git branch --show-current', {
        stdio: ['ignore', 'pipe', 'ignore'],
        encoding: 'utf8',
        timeout: 1000,
        windowsHide: true,
      }).trim();

      if (!branch) {
        GitStatusCache.cachedInfo = null;
        return null;
      }

      const status = execSync('git status --porcelain', {
        stdio: ['ignore', 'pipe', 'ignore'],
        encoding: 'utf8',
        timeout: 1000,
        windowsHide: true,
      }).trim();

      const isDirty = status.length > 0;
      GitStatusCache.cachedInfo = { branch, isDirty };
      return GitStatusCache.cachedInfo;
    } catch {
      GitStatusCache.cachedInfo = null;
      return null;
    }
  }

  public static invalidate(): void {
    GitStatusCache.cachedInfo = undefined;
    GitStatusCache.lastCheckTime = 0;
  }
}

export function renderProgressBar(percent: number, barWidth = 10): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const filledCount = Math.round((clamped / 100) * barWidth);
  const emptyCount = Math.max(0, barWidth - filledCount);
  const bar = '█'.repeat(filledCount) + '░'.repeat(emptyCount);

  if (clamped >= 90) return pc.red(`[${bar}] ${clamped}%`);
  if (clamped >= 75) return pc.yellow(`[${bar}] ${clamped}%`);
  return pc.cyan(`[${bar}] ${clamped}%`);
}

export function formatCostBadge(cost: number, maxCostUSD?: number): string {
  const costFormatted = `$${cost.toFixed(4)}`;
  if (!maxCostUSD || maxCostUSD <= 0) {
    return pc.green(costFormatted);
  }
  const ratio = cost / maxCostUSD;
  if (ratio >= 1.0) {
    return pc.red(costFormatted);
  }
  if (ratio >= 0.8) {
    return pc.yellow(costFormatted);
  }
  return pc.green(costFormatted);
}

export interface PowerlineOptions {
  mode: 'PLAN' | 'AGENT';
  model: string;
  currentTokens: number;
  maxTokens: number;
  cost: number;
  cols?: number;
  maxCostUSD?: number;
  isYolo?: boolean;
}

function clipLabel(label: string, width: number): string {
  if (label.length <= width) return label;
  return width > 1 ? `${label.slice(0, width - 1)}…` : label.slice(0, width);
}

export function renderCleanStatus(opts: PowerlineOptions): string {
  const cols = Math.max(20, opts.cols || process.stdout.columns || 80);
  const available = cols - 2;
  const mode = opts.isYolo ? 'YOLO' : opts.mode;
  const modelWidth = Math.max(4, available - mode.length - 2);
  const shortModel = opts.model.length > modelWidth && opts.model.includes('/')
    ? opts.model.split('/').pop() || opts.model
    : opts.model;
  const model = clipLabel(shortModel, modelWidth);
  const percent = Math.min(100, Math.round((opts.currentTokens / Math.max(1, opts.maxTokens)) * 100));
  const contextLabel = cols < 38 ? 'ctx' : 'context';
  let details = `${contextLabel} ${percent}% · $${opts.cost.toFixed(4)}`;
  if (details.length > available) details = `${percent}% · $${opts.cost.toFixed(2)}`;
  const git = GitStatusCache.getStatus();
  const branch = git ? ` · ${git.branch}${git.isDirty ? '*' : ''}` : '';
  if (details.length + branch.length <= available) details += branch;
  details = clipLabel(details, available);

  return `${pc.cyan(mode.toLowerCase())}  ${pc.bold(model)}\n${pc.dim(details)}`;
}

export function renderPowerlineStatus(opts: PowerlineOptions): string {
  const cols = opts.cols || process.stdout.columns || 80;
  const theme = getCurrentTheme();

  // Mode badge
  let modeBadge = '';
  if (opts.isYolo) {
    modeBadge = pc.bgRed(pc.bold(pc.white(' YOLO ')));
  } else if (opts.mode === 'PLAN') {
    modeBadge = pc.bgCyan(pc.bold(pc.black(' PLAN ')));
  } else {
    modeBadge = pc.bgGreen(pc.bold(pc.black(' AGENT ')));
  }

  // Model shortening for narrow screens
  let displayModel = opts.model;
  if (cols < 75 && displayModel.length > 18) {
    const parts = displayModel.split('/');
    displayModel = parts.length > 1 ? parts.slice(1).join('/') : displayModel;
    if (displayModel.length > 18) {
      displayModel = displayModel.slice(0, 15) + '…';
    }
  }

  // Git info
  const git = GitStatusCache.getStatus();
  const gitStr = git ? ` · ${pc.magenta(git.branch)}${git.isDirty ? pc.yellow('*') : ''}` : '';

  // Context progress
  const usagePercent = Math.min(100, Math.round((opts.currentTokens / Math.max(1, opts.maxTokens)) * 100));
  const barWidth = cols < 60 ? 6 : 10;
  const progressStr = renderProgressBar(usagePercent, barWidth);
  const costStr = formatCostBadge(opts.cost, opts.maxCostUSD);

  if (cols < 65) {
    // 2-line layout for mobile Termux
    const line1 = `${modeBadge} ${pc.bold(displayModel)}${gitStr}`;
    const line2 = `${pc.dim('│')}  Context ${progressStr} · ${costStr}`;
    return `${line1}\n${line2}`;
  }

  // 1-line powerline layout for desktop
  return `${modeBadge} ${pc.bold(displayModel)}${gitStr} · Context ${progressStr} · ${costStr}`;
}
