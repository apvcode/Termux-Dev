import { SubagentManager } from '../core/orchestrator.js';
import { SubagentDetail, SubagentSummary } from '../core/types.js';
import { LiveBlock } from './liveblock.js';
import { normalizeKey, splitKeys } from './keys.js';
import { runPicker } from './picker.js';
import { formatDuration, formatTokens, palette } from './ui.js';
import { columnsOf, displayWidth, padEndWidth, truncateWidth, wrapText } from './width.js';

const PULSE_GLYPHS = ['●', '◉', '●', '◎'];
const BRAILLE = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

function statusGlyph(status: SubagentSummary['status'], frameIdx: number): string {
  switch (status) {
    case 'running':
      return palette.yolo(PULSE_GLYPHS[frameIdx % PULSE_GLYPHS.length]);
    case 'queued':
      return palette.faint('○');
    case 'completed':
      return palette.ok('✓');
    case 'failed':
      return palette.err('✗');
    case 'stopped':
      return palette.warn('■');
  }
}

function shortModelName(model: string): string {
  const parts = model.split('/');
  const tail = parts[parts.length - 1] || model;
  return tail.length > 26 ? `${tail.slice(0, 23)}…` : tail;
}

/**
 * Renders the live subagents dock displayed directly under the TurnComposer prompt frame,
 * showing running workers (with animated pulse, role, model, live snippet, and elapsed time)
 * plus a compact summary line for queued/completed workers when there are many.
 */
export function renderLiveSubagentsDock(
  subagents: SubagentSummary[],
  cols: number,
  frameIdx: number,
  maxVisible = 5,
): string[] {
  if (subagents.length === 0) return [];
  const W = Math.max(30, cols - 2);
  const now = Date.now();

  const running = subagents.filter((s) => s.status === 'running');
  const queued = subagents.filter((s) => s.status === 'queued');
  const completed = subagents.filter((s) => s.status === 'completed');
  const failed = subagents.filter((s) => s.status === 'failed' || s.status === 'stopped');

  if (running.length === 0 && queued.length === 0) {
    return [];
  }

  const ordered = [
    ...running,
    ...queued,
    ...completed.slice(-1),
  ];
  const visible = ordered.slice(0, maxVisible);
  const hiddenQueued = Math.max(0, queued.length - visible.filter((s) => s.status === 'queued').length);
  const spin = palette.accent(BRAILLE[frameIdx % BRAILLE.length]);

  const rows: string[] = [];
  const roleWidth = Math.min(24, Math.max(12, Math.floor(W * 0.24)));

  for (const s of visible) {
    const glyph = statusGlyph(s.status, frameIdx);
    const kindTag = s.mode === 'read_only' ? 'research' : 'worker';
    const roleRaw = `${kindTag}: ${s.role}`;
    const roleClipped = truncateWidth(roleRaw, roleWidth);
    const rolePad = ' '.repeat(Math.max(0, roleWidth - displayWidth(roleClipped)));
    const modelText = shortModelName(s.model);
    const elapsed = s.startedAt ? formatDuration((s.endedAt ?? now) - s.startedAt) : 'queued';
    const snippetRaw = s.liveSnippet || s.currentAction || s.status;

    const prefix = `  ${glyph} ${palette.bold('Agent')}${palette.faint('(')}${palette.text(roleClipped)}${palette.faint(')')}${rolePad} ${palette.faint('·')} ${palette.muted(modelText)} ${palette.faint('·')} `;
    const suffix = ` ${palette.faint('·')} ${palette.faint(elapsed)}`;
    const avail = Math.max(8, W - displayWidth(prefix) - displayWidth(suffix));
    const snippet = truncateWidth(snippetRaw, avail);

    rows.push(prefix + palette.muted(snippet) + suffix);
  }

  const parts: string[] = [];
  if (running.length > 0) parts.push(`${running.length} active`);
  if (hiddenQueued > 0 || queued.length > 0) parts.push(`${queued.length} queued`);
  if (completed.length > 0) parts.push(`${completed.length} done`);
  if (failed.length > 0) parts.push(`${failed.length} stopped/err`);

  const footer = `  ${spin} ${palette.faint(`Orchestra: ${parts.join(' · ')} · ctrl+o to inspect`)}`;
  rows.push(truncateWidth(footer, W));

  return rows;
}

/**
 * Renders a compact or expanded swarm summary block inside the chat transcript.
 */
export function renderSwarmSummaryRows(subagents: SubagentSummary[], cols: number, expanded: boolean): string[] {
  if (subagents.length === 0) return [];
  const W = Math.max(30, cols - 4);
  const running = subagents.filter((s) => s.status === 'running' || s.status === 'queued').length;
  const done = subagents.filter((s) => s.status === 'completed').length;
  const err = subagents.filter((s) => s.status === 'failed' || s.status === 'stopped').length;
  const models = Array.from(new Set(subagents.map((s) => shortModelName(s.model)))).slice(0, 2).join(', ');

  const statusText = running > 0
    ? `${running} running · ${done} done`
    : err > 0
      ? `${done} completed · ${err} failed/stopped`
      : `${done} completed`;

  if (!expanded) {
    const head = `  ${palette.accent('◈')} ${palette.text(`Swarm: ${subagents.length} subagent(s)`)} ${palette.faint(`(${models} · ${statusText})`)}  ${palette.faint('(ctrl+o to inspect)')}`;
    return [truncateWidth(head, W + 2)];
  }

  const out: string[] = [
    truncateWidth(`  ${palette.accent('◈')} ${palette.bold(`Swarm: ${subagents.length} subagent(s)`)} ${palette.faint(`(${models} · ${statusText})`)}`, W + 2),
  ];
  const shown = subagents.slice(0, 24);
  shown.forEach((s, idx) => {
    const branch = idx === shown.length - 1 && subagents.length <= 24 ? '└─' : '├─';
    const glyph = statusGlyph(s.status, 0);
    const dur = s.startedAt ? formatDuration((s.endedAt ?? Date.now()) - s.startedAt) : 'queued';
    const line = `  ${palette.faint(branch)} ${glyph} ${palette.text(s.role)} ${palette.faint(`(${shortModelName(s.model)} · ${dur})`)} ${palette.muted(s.liveSnippet || s.currentAction)}`;
    out.push(truncateWidth(line, W + 2));
  });
  if (subagents.length > shown.length) {
    out.push(`  ${palette.faint(`└─ … +${subagents.length - shown.length} more (use /subagents to browse all)`)}`);
  }
  return out;
}

function renderInspectorLines(
  subagents: SubagentSummary[],
  selectedIdx: number,
  detail: SubagentDetail | null,
  showFullLogs: boolean,
  inputDraft: string | null,
  cols: number,
  termRows: number,
  frameIdx: number,
): string[] {
  const W = Math.max(40, Math.min(cols - 2, 110));
  const border = palette.rule('─'.repeat(W));
  const out: string[] = [];

  const running = subagents.filter((s) => s.status === 'running').length;
  const queued = subagents.filter((s) => s.status === 'queued').length;
  const done = subagents.filter((s) => s.status === 'completed').length;

  out.push(border);
  out.push(
    truncateWidth(
      ` ${palette.accent('◈')} ${palette.bold('Subagents Inspector')} ${palette.faint(`(${subagents.length} total · ${running} running · ${queued} queued · ${done} done)`)}`,
      W,
    ),
  );
  out.push(border);

  if (subagents.length === 0) {
    out.push('  ' + palette.muted('No subagents spawned in this session yet.'));
    out.push('');
    out.push('  ' + palette.faint('Esc / q to close'));
    out.push(border);
    return out;
  }

  const listLimit = Math.max(4, Math.min(10, Math.floor(termRows * 0.35)));
  const start = Math.max(0, Math.min(subagents.length - listLimit, selectedIdx - Math.floor(listLimit / 2)));
  const window = subagents.slice(start, start + listLimit);

  if (start > 0) out.push('  ' + palette.faint(`↑ ${start} more above`));
  window.forEach((s, i) => {
    const realIdx = start + i;
    const focused = realIdx === selectedIdx;
    const pointer = focused ? palette.accent('❯') : ' ';
    const glyph = statusGlyph(s.status, frameIdx);
    const dur = s.startedAt ? formatDuration((s.endedAt ?? Date.now()) - s.startedAt) : 'queued';
    const tok = s.tokensIn + s.tokensOut > 0 ? ` · ${formatTokens(s.tokensIn + s.tokensOut)} tok` : '';
    const line = ` ${pointer} ${glyph} ${focused ? palette.bold(s.role) : palette.text(s.role)} ${palette.faint(`[${s.id}] · ${shortModelName(s.model)} · ${dur}${tok}`)}`;
    out.push(truncateWidth(line, W));
  });
  const below = subagents.length - (start + window.length);
  if (below > 0) out.push('  ' + palette.faint(`↓ ${below} more below`));

  if (detail) {
    out.push(palette.faint('  ' + '─'.repeat(Math.max(10, W - 4))));
    out.push(
      truncateWidth(
        `  ${palette.bold(detail.role)} ${palette.faint(`(${detail.mode} · ${detail.isolation} · tools:${detail.toolsCount})`)}`,
        W,
      ),
    );
    if (detail.filesTouched.length > 0) {
      out.push(truncateWidth(`  ${palette.faint('files:')} ${palette.muted(detail.filesTouched.join(', '))}`, W));
    }
    const logLines: string[] = [];
    const entries = showFullLogs ? detail.logs.slice(-18) : detail.logs.slice(-7);
    for (const entry of entries) {
      const prefix = entry.kind === 'tool_start'
        ? palette.accent('◆ ')
        : entry.kind === 'error'
          ? palette.err('✗ ')
          : entry.kind === 'user'
            ? palette.text('❯ ')
            : palette.faint('· ');
      const wrapped = wrapText(entry.text.replace(/\s+/g, ' ').trim(), Math.max(20, W - 8));
      logLines.push(`  ${prefix}${palette.muted(wrapped[0] || '')}`);
    }
    if (detail.summary && !showFullLogs) {
      for (const l of wrapText(detail.summary.trim(), Math.max(20, W - 6)).slice(0, 5)) {
        logLines.push(`  ${palette.text(l)}`);
      }
    }
    out.push(...logLines);
  }

  out.push('');
  if (inputDraft !== null) {
    out.push(truncateWidth(`  ${palette.accent('Message subagent ❯')} ${palette.text(inputDraft)}█`, W));
    out.push('  ' + palette.faint('Enter to send · Esc to cancel'));
  } else {
    out.push('  ' + palette.faint('↑↓ move · Enter logs · s message · x stop · X stop all · Esc close'));
  }
  out.push(border);
  return out;
}

/**
 * Interactive LiveBlock inspector for viewing, steering, and stopping subagents from CLI.
 */
export async function runSubagentsPanel(manager: SubagentManager): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    for (const s of manager.list()) {
      console.log(`- ${s.id} [${s.role}] (${s.status}, ${s.model}) ${s.currentAction}`);
    }
    return;
  }

  const block = new LiveBlock(process.stdout);
  let selectedIdx = 0;
  let showFullLogs = false;
  let inputDraft: string | null = null;
  let frameIdx = 0;

  const draw = () => {
    const items = manager.list();
    if (items.length > 0) selectedIdx = Math.max(0, Math.min(selectedIdx, items.length - 1));
    else selectedIdx = 0;
    const selected = items[selectedIdx];
    const detail = selected ? manager.inspect(selected.id) : null;
    const cols = columnsOf(process.stdout.columns);
    const termRows = process.stdout.rows || 30;
    block.draw(renderInspectorLines(items, selectedIdx, detail, showFullLogs, inputDraft, cols, termRows, frameIdx));
  };

  draw();
  const timer = setInterval(() => {
    frameIdx++;
    draw();
  }, 120);
  const onChange = () => draw();
  manager.on('change', onChange);

  await new Promise<void>((resolve) => {
    const wasRaw = !!process.stdin.isRaw;
    process.stdin.setRawMode?.(true);
    process.stdin.resume();

    const cleanup = () => {
      clearInterval(timer);
      manager.off('change', onChange);
      process.stdin.off('data', onData);
      process.stdin.setRawMode?.(wasRaw);
      block.erase();
      resolve();
    };

    const onData = (buf: Buffer | string) => {
      const chunk = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf);
      for (const raw of splitKeys(chunk)) {
        const key = normalizeKey(raw);
        if (inputDraft !== null) {
          if (key === '\x1b') {
            inputDraft = null;
            draw();
            continue;
          }
          if (key === '\r' || key === '\n') {
            const msg = inputDraft.trim();
            const target = manager.list()[selectedIdx];
            inputDraft = null;
            if (msg && target) {
              void manager.send(target.id, msg).catch(() => null);
            }
            draw();
            continue;
          }
          if (key === '\x7f' || key === '\b') {
            const cs = Array.from(inputDraft);
            cs.pop();
            inputDraft = cs.join('');
            draw();
            continue;
          }
          if (!key.startsWith('\x1b') && key.codePointAt(0)! >= 32) {
            inputDraft += key;
            draw();
          }
          continue;
        }

        if (key === '\x1b' || key === 'q' || key === '\x0f' || key === '\x03') {
          cleanup();
          return;
        }
        const items = manager.list();
        if (key === '\x1b[A' || key === '\x1bOA' || key === 'k') {
          selectedIdx = Math.max(0, selectedIdx - 1);
          draw();
        } else if (key === '\x1b[B' || key === '\x1bOB' || key === 'j') {
          selectedIdx = Math.min(Math.max(0, items.length - 1), selectedIdx + 1);
          draw();
        } else if (key === '\r' || key === '\n') {
          showFullLogs = !showFullLogs;
          draw();
        } else if (key === 's' && items[selectedIdx]) {
          inputDraft = '';
          draw();
        } else if (key === 'x' && items[selectedIdx]) {
          manager.stop(items[selectedIdx].id);
          draw();
        } else if (key === 'X') {
          manager.stop('all');
          draw();
        }
      }
    };

    process.stdin.on('data', onData);
  });
}

export async function runOrchestraMenu(opts: {
  enabled: boolean;
  leadLabel: string;
  workerLabel: string;
  maxConcurrent: number;
  isolation: 'shared' | 'worktree';
  autoApproveWorkers: boolean;
}): Promise<'toggle' | 'worker_model' | 'worker_provider' | 'concurrency' | 'isolation' | 'auto_approve' | 'inspect' | undefined> {
  return runPicker<'toggle' | 'worker_model' | 'worker_provider' | 'concurrency' | 'isolation' | 'auto_approve' | 'inspect'>({
    title: 'Orchestra Mode',
    subtitle: `${opts.enabled ? 'ON' : 'OFF'} · ${opts.leadLabel} → ${opts.workerLabel}`,
    items: [
      {
        value: 'toggle',
        label: opts.enabled ? 'Disable Orchestra' : 'Enable Orchestra',
        detail: opts.enabled ? 'Return to single-agent mode' : 'Lead model orchestrates worker subagents',
      },
      {
        value: 'worker_model',
        label: 'Worker Model',
        detail: `Current: ${opts.workerLabel}`,
      },
      {
        value: 'worker_provider',
        label: 'Worker Provider',
        detail: 'Pick a different provider for workers (e.g. DeepSeek, OpenRouter)',
      },
      {
        value: 'concurrency',
        label: 'Max Parallel Workers',
        detail: `Current: ${opts.maxConcurrent} concurrent (queue up to 100)`,
      },
      {
        value: 'isolation',
        label: 'Parallel Write Isolation',
        detail: `Current: ${opts.isolation === 'worktree' ? 'git worktree' : 'shared folder'}`,
      },
      {
        value: 'auto_approve',
        label: 'Worker Permissions',
        detail: opts.autoApproveWorkers ? 'Auto-approve safe worker edits/commands in project' : 'Follow lead permission mode',
      },
      {
        value: 'inspect',
        label: 'Open Subagents Inspector',
        detail: 'View active/completed subagents',
      },
    ],
  });
}
