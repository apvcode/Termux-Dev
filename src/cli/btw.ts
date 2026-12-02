import { LiveBlock } from './liveblock.js';
import { normalizeKey, isNewlineKey, splitKeys } from './keys.js';
import { PermissionInput, PermissionOutput } from './permission.js';
import { palette } from './ui.js';
import { renderMarkdown } from './markdown.js';
import { displayWidth, padEndWidth, tailWidth, truncateWidth, wrapKeepSpaces } from './width.js';
import { t } from '../core/i18n.js';
import type { BtwReply, BtwReplyHooks } from '../core/btw.js';

/**
 * The /btw panel: a small card under the chat where the user asks follow-up questions about what
 * the main agent is doing. It opens while the main turn waits, stays open over many questions, and
 * never changes the project: the side chat has the read tools only.
 *
 * The drawing is a pure function of the view; `runBtwPanel` adds the keyboard and the live block.
 */

export type BtwToolStatus = 'running' | 'done' | 'failed';

export interface BtwQuestionBlock {
  kind: 'question';
  text: string;
}

export interface BtwAnswerBlock {
  kind: 'answer';
  text: string;
  /** False while it is being written: the text is shown plain, as it arrives. */
  done: boolean;
}

export interface BtwToolBlock {
  kind: 'tool';
  id: string;
  label: string;
  status: BtwToolStatus;
  /** The first line of a failed result; shown under the row. */
  detail?: string;
}

export interface BtwNoticeBlock {
  kind: 'notice';
  tone: 'muted' | 'warn' | 'error';
  text: string;
}

export type BtwBlock = BtwQuestionBlock | BtwAnswerBlock | BtwToolBlock | BtwNoticeBlock;

export interface BtwView {
  blocks: BtwBlock[];
  /** The line being typed (one line: a paste with line breaks is folded). */
  input: string;
  running: boolean;
  /** Esc asked to stop; the second Esc closes the panel while the answer settles. */
  stopping: boolean;
  /** A question typed while an answer was running (one is kept). */
  queued: string | null;
  /** Lines scrolled up from the newest; 0 is the bottom. */
  scroll: number;
  /** The panel was opened while the main agent works and is holding it. */
  paused: boolean;
  /** A transient line ("stopped"); empty normally. */
  note: string;
}

export function createBtwView(): BtwView {
  return { blocks: [], input: '', running: false, stopping: false, queued: null, scroll: 0, paused: false, note: '' };
}

// ───────────────────────── keys (pure) ─────────────────────────

export interface BtwKeyState {
  input: string;
  running: boolean;
  stopping: boolean;
}

export type BtwAction =
  | { type: 'send'; text: string }
  | { type: 'queue'; text: string }
  | { type: 'stop' }
  | { type: 'close' }
  | { type: 'scroll'; by: number }
  | { type: 'input'; text: string }
  | { type: 'backspace'; word?: boolean }
  | { type: 'none' };

const ARROWS_UP = new Set(['\x1b[A', '\x1bOA']);
const ARROWS_DOWN = new Set(['\x1b[B', '\x1bOB']);
const PAGE_UP = new Set(['\x1b[5~', '\x1b[5;2~']);
const PAGE_DOWN = new Set(['\x1b[6~', '\x1b[6;2~']);

/**
 * What one key press does in the panel. Enter sends the question and never closes (an empty field
 * does nothing); Esc and Ctrl+C stop a running answer, then close; the arrows and PageUp/PageDown
 * scroll. Everything else is typed into the field.
 */
export function btwKey(state: BtwKeyState, rawKey: string): BtwAction {
  const key = normalizeKey(rawKey);
  if (key === '\r' || key === '\n') {
    const text = state.input.trim();
    if (!text) return { type: 'none' };
    return state.running ? { type: 'queue', text } : { type: 'send', text };
  }
  // Shift+Enter, Ctrl+Enter and Alt+Enter break the line in a normal field; here the field is one line.
  if (isNewlineKey(key)) return { type: 'input', text: ' ' };
  if (key === '\x1b' || key === '\x03') {
    if (state.running && !state.stopping) return { type: 'stop' };
    return { type: 'close' };
  }
  if (ARROWS_UP.has(key)) return { type: 'scroll', by: 1 };
  if (ARROWS_DOWN.has(key)) return { type: 'scroll', by: -1 };
  if (PAGE_UP.has(key)) return { type: 'scroll', by: 10 };
  if (PAGE_DOWN.has(key)) return { type: 'scroll', by: -10 };
  if (key === '\x7f' || key === '\x08') return { type: 'backspace' };
  if (key === '\x17') return { type: 'backspace', word: true };
  // Other control keys (Tab, Home, Ctrl+letter) and escape sequences we do not use.
  if (key.startsWith('\x1b')) return { type: 'none' };
  if (!key || /[\x00-\x1f\x7f]/.test(key)) return { type: 'none' };
  return { type: 'input', text: key.replace(/[\r\n]+/g, ' ') };
}

// ───────────────────────── rendering ─────────────────────────

const FAILED_RESULT = /^(Error|Action denied by user|Blocked by a hook|\[Operation cancelled|Error executing tool)/i;
const MAX_BLOCKS = 40;

function resultLine(result: string): string {
  return (result || '').split('\n').map((line) => line.trim()).find(Boolean) ?? '';
}

function toolLabel(name: string, label: string): string {
  const clean = (label || '').replace(/^\s*→\s*/, '').replace(/\s+/g, ' ').trim();
  return clean || name;
}

function questionRows(text: string, width: number): string[] {
  return wrapKeepSpaces(text, Math.max(4, width - 3)).map((line, i) =>
    ` ${i === 0 ? palette.accent('❯') : ' '} ${palette.bold(palette.text(line))}`
  );
}

/** The answer: plain while it streams, markdown once it is complete (plain again if it cannot fit). */
function answerRows(block: BtwAnswerBlock, width: number): string[] {
  const room = Math.max(4, width - 3);
  if (block.done && block.text.trim()) {
    const markdown = renderMarkdown(block.text).replace(/\s+$/, '').split('\n');
    // A styled word longer than the panel (a long code line) would have to be cut through its
    // escape sequences: the plain text is wrapped instead. Ordinary paragraphs wrap fine.
    const tooWide = markdown.some((line) => line.split(/\s+/).some((word) => displayWidth(word) > room));
    if (!tooWide) {
      const rows: string[] = [];
      markdown.forEach((line, i) => {
        const wrapped = line.trim() === '' ? [''] : wrapKeepSpaces(line, room);
        wrapped.forEach((part, j) => rows.push(` ${i === 0 && j === 0 ? palette.accent('●') : ' '} ${part}`));
      });
      return rows;
    }
  }
  if (!block.text.trim()) {
    return [` ${palette.accent('●')} ${palette.faint('…')}`];
  }
  return wrapKeepSpaces(block.text, room).map((line, i) => ` ${i === 0 ? palette.accent('●') : ' '} ${line}`);
}

function toolRows(block: BtwToolBlock, width: number): string[] {
  const glyph = block.status === 'running'
    ? palette.faint('⋯')
    : block.status === 'failed' ? palette.err('✗') : palette.ok('✓');
  const rows = [` ${glyph} ${palette.muted(truncateWidth(block.label, Math.max(6, width - 4)))}`];
  if (block.status === 'failed' && block.detail) {
    rows.push(`   ${palette.err(truncateWidth(block.detail, Math.max(6, width - 4)))}`);
  }
  return rows;
}

function noticeRows(block: BtwNoticeBlock, width: number): string[] {
  const color = block.tone === 'error' ? palette.err : block.tone === 'warn' ? palette.warn : palette.muted;
  return wrapKeepSpaces(block.text, Math.max(4, width - 3)).map((line, i) =>
    ` ${i === 0 ? color('!') : ' '} ${color(line)}`
  );
}

/**
 * The conversation as terminal lines at `width` cells. A run of tool rows is closed by its count,
 * the way the main chat closes a tool result with a quiet summary line.
 */
export function btwBody(view: BtwView, width: number): string[] {
  if (view.blocks.length === 0) {
    return wrapKeepSpaces(t('btw.empty'), Math.max(8, width - 3)).map((line) => `   ${palette.faint(line)}`);
  }
  const lines: string[] = [];
  view.blocks.forEach((block, index) => {
    if (block.kind === 'question') lines.push(...questionRows(block.text, width));
    else if (block.kind === 'answer') lines.push(...answerRows(block, width));
    else if (block.kind === 'tool') lines.push(...toolRows(block, width));
    else lines.push(...noticeRows(block, width));

    const groupEnd = block.kind === 'tool' && view.blocks[index + 1]?.kind !== 'tool';
    if (groupEnd) {
      let start = index;
      while (start > 0 && view.blocks[start - 1].kind === 'tool') start--;
      const group = view.blocks.slice(start, index + 1);
      const done = group.every((b) => b.kind === 'tool' && b.status !== 'running');
      if (done) {
        const n = group.length;
        lines.push(`   ${palette.faint('╰ ' + t(n === 1 ? 'summary.toolOne' : 'summary.toolMany', { n }))}`);
      }
    }

    const next = view.blocks[index + 1];
    if (next && next.kind !== block.kind && block.kind !== 'tool' && next.kind !== 'tool') lines.push('');
  });
  return lines;
}

/** The newest `room` lines, moved up by `scroll` lines from the bottom. */
export function windowRows(lines: string[], room: number, scroll: number): string[] {
  if (lines.length <= room) return lines;
  const maxScroll = lines.length - room;
  const shift = Math.max(0, Math.min(scroll, maxScroll));
  const end = lines.length - shift;
  return lines.slice(Math.max(0, end - room), end);
}

function statusLine(view: BtwView, width: number): string {
  if (view.note) return ` ${palette.warn('!')} ${palette.warn(truncateWidth(view.note, Math.max(6, width - 3)))}`;
  if (!view.running) return '';
  const working = view.blocks.some((b) => b.kind === 'tool' && b.status === 'running');
  return ` ${palette.faint('⋯')} ${palette.faint(truncateWidth(working ? t('status.running') : t('status.waiting'), Math.max(6, width - 3)))}`;
}

function queuedLine(view: BtwView, width: number): string {
  if (!view.queued) return '';
  const text = `${t('composer.queued')}: ${view.queued}`;
  return ` ${palette.faint('↳')} ${palette.faint(truncateWidth(text, Math.max(6, width - 3)))}`;
}

function keyHints(view: BtwView, width: number): string {
  const item = ([key, label]: [string, string]) => palette.text(key) + (label ? ' ' + palette.faint(label) : '');
  const line = (items: Array<[string, string]>) => items.map(item).join(palette.faint(' · '));
  const variants: Array<Array<[string, string]>> = view.running
    ? [
        [['esc', t('btw.stop')], ['↑↓', t('btw.scroll')], ['enter', t('btw.send')]],
        [['esc', t('btw.stop')], ['↑↓', '']],
        [['esc', t('btw.stop')]],
      ]
    : [
        [['enter', t('btw.send')], ['esc', t('btw.close')], ['↑↓', t('btw.scroll')]],
        [['enter', t('btw.send')], ['esc', t('btw.close')]],
        [['esc', t('btw.close')]],
      ];
  for (const items of variants) {
    const text = line(items);
    if (displayWidth(text) <= width) return text;
  }
  return '';
}

function inputRow(view: BtwView, iw: number): string {
  const room = Math.max(4, iw - 4);
  const shown = view.input
    ? palette.text(tailWidth(view.input, room - 1))
    : palette.faint(truncateWidth(t('btw.placeholder'), room - 1));
  return ` ${palette.accent('›')} ${shown}${palette.accent('█')}`;
}

function headerTag(view: BtwView): string {
  return view.paused ? t('btw.paused') : t('btw.readOnly');
}

/** The framed card of a wide terminal, or the plain one of a narrow or short one. */
export function renderBtw(view: BtwView, cols: number, rows: number): string[] {
  const width = Math.max(20, cols);
  const height = Math.max(4, rows);
  return width >= 60 && height >= 10 ? renderCard(view, width, height) : renderCompact(view, width, height);
}

function renderCard(view: BtwView, cols: number, rows: number): string[] {
  const W = Math.min(cols - 1, 84);
  const iw = W - 4;
  const rule = palette.rule;
  const lines: string[] = [];
  const box = (content: string, shaded = false) =>
    rule('│') + (shaded ? palette.shade(' ' + padEndWidth(content, iw) + ' ') : ' ' + padEndWidth(content, iw) + ' ') + rule('│');

  let title = ' ' + palette.bold(palette.accent('btw')) + ' ' + palette.faint(t('btw.title')) + ' ';
  let tag = ' ' + palette.faint(headerTag(view)) + ' ';
  let fill = W - 4 - displayWidth(title) - displayWidth(tag);
  if (fill < 1) {
    title = ' ' + palette.bold(palette.accent('btw')) + ' ';
    tag = '';
    fill = Math.max(0, W - 4 - displayWidth(title));
  }
  lines.push(rule('╭─') + title + rule('─'.repeat(Math.max(0, fill))) + tag + rule('─╮'));

  const status = statusLine(view, iw);
  const queued = queuedLine(view, iw);
  const extras = [status, queued].filter(Boolean);
  const room = Math.max(1, rows - 4 - extras.length);
  const body = windowRows(btwBody(view, iw), room, view.scroll);
  for (const line of body) lines.push(box(line));
  for (let i = body.length; i < room; i++) lines.push(box(''));
  for (const line of extras) lines.push(box(line));

  lines.push(box(inputRow(view, iw), true));
  lines.push(rule('╰' + '─'.repeat(W - 2) + '╯'));
  lines.push(' ' + keyHints(view, cols - 2));
  return lines;
}

function renderCompact(view: BtwView, cols: number, rows: number): string[] {
  const width = Math.max(20, cols - 1);
  const lines: string[] = [];
  const head = ' ' + palette.bold(palette.accent('btw')) + palette.faint(' · ' + t('btw.title'));
  const tag = palette.faint(' · ' + headerTag(view));
  lines.push(displayWidth(head + tag) <= width ? head + tag : head);

  const status = statusLine(view, width);
  const queued = queuedLine(view, width);
  const extras = [status, queued].filter(Boolean);
  const room = Math.max(1, rows - 3 - extras.length);
  const body = windowRows(btwBody(view, width - 2), room, view.scroll);
  for (const line of body) lines.push(line);
  for (let i = body.length; i < room; i++) lines.push('');
  lines.push(...extras);

  lines.push(inputRow(view, width - 2));
  lines.push(' ' + keyHints(view, width - 1));
  return lines;
}

// ───────────────────────── the panel ─────────────────────────

/** What the panel needs of the side chat (BtwChat in cli/btw-agent.ts, a fake in tests). */
export interface BtwChatLike {
  ask(question: string, hooks: BtwReplyHooks, signal: AbortSignal): Promise<BtwReply>;
}

export interface BtwIo {
  input: PermissionInput;
  output: PermissionOutput & {
    rows?: number;
    on?: (event: string, listener: () => void) => unknown;
    off?: (event: string, listener: () => void) => unknown;
  };
}

export interface BtwPanelOptions {
  chat: BtwChatLike;
  /** The main agent is in a turn and waits for this panel to close. */
  paused?: boolean;
  /** A question that was typed after the command (/btw why ...): it is sent at once. */
  question?: string;
  io?: BtwIo;
}

/**
 * Shows the panel over the chat and keeps it open until Esc (or Ctrl+C) closes it. Enter sends a
 * question and never closes; a question typed during an answer waits for it (one is kept).
 */
export function runBtwPanel(view: BtwView, options: BtwPanelOptions): Promise<BtwView> {
  return new Promise((resolve) => {
    const { input, output } = options.io ?? { input: process.stdin, output: process.stdout };
    const block = new LiveBlock(output);
    view.paused = !!options.paused;

    let closed = false;
    let currentAbort: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastDraw = 0;
    let onData: (chunk: Buffer | string) => void = () => undefined;

    const draw = () => {
      if (closed) return;
      lastDraw = Date.now();
      block.draw(renderBtw(view, output.columns || 80, output.rows || 30));
    };

    // Text arrives in many small deltas: redrawing on each one would make the panel flicker.
    const scheduleDraw = () => {
      if (closed || timer) return;
      const wait = Math.max(0, 40 - (Date.now() - lastDraw));
      timer = setTimeout(() => {
        timer = null;
        draw();
      }, wait);
      timer.unref?.();
    };

    const cutBlocks = () => {
      if (view.blocks.length > MAX_BLOCKS) view.blocks.splice(0, view.blocks.length - MAX_BLOCKS);
    };

    const stopRunningTools = () => {
      for (const b of view.blocks) {
        if (b.kind === 'tool' && b.status === 'running') {
          b.status = 'failed';
          b.detail = t('btw.stopped');
        }
      }
    };

    const send = (typed: string) => {
      const question = typed.trim();
      if (!question) return;
      view.blocks.push({ kind: 'question', text: question });
      view.input = '';
      view.queued = null;
      view.scroll = 0;
      view.running = true;
      view.stopping = false;
      view.note = '';

      let answer: BtwAnswerBlock | null = null;
      let currentAnswer: BtwAnswerBlock | null = null;
      const controller = new AbortController();
      currentAbort = controller;

      const hooks: BtwReplyHooks = {
        onDelta(delta) {
          const last = view.blocks[view.blocks.length - 1];
          if (!answer || last !== answer) {
            answer = { kind: 'answer', text: '', done: false };
            currentAnswer = answer;
            view.blocks.push(answer);
          }
          answer.text += delta;
          scheduleDraw();
        },
        onToolStart(id, name, label) {
          // Text before a tool stays its own block; the answer after the tool starts a new one.
          answer = null;
          view.blocks.push({ kind: 'tool', id, label: toolLabel(name, label), status: 'running' });
          scheduleDraw();
        },
        onToolEnd(id, _name, result) {
          const failed = FAILED_RESULT.test((result || '').trim());
          for (let i = view.blocks.length - 1; i >= 0; i--) {
            const b = view.blocks[i];
            if (b.kind === 'tool' && b.id === id) {
              b.status = failed ? 'failed' : 'done';
              b.detail = failed ? resultLine(result) : '';
              break;
            }
          }
          scheduleDraw();
        },
        onNotice(text) {
          view.blocks.push({ kind: 'notice', tone: 'muted', text });
          scheduleDraw();
        },
      };

      void Promise.resolve()
        .then(() => options.chat.ask(question, hooks, controller.signal))
        .then((result) => {
          for (const b of view.blocks) {
            if (b.kind === 'answer' && !b.done) {
              b.text = b === currentAnswer ? result.text || b.text : b.text;
              b.done = true;
            }
          }
          if (!currentAnswer && result.text.trim()) {
            view.blocks.push({ kind: 'answer', text: result.text, done: true });
          }
          if (result.error) view.blocks.push({ kind: 'notice', tone: 'error', text: result.error });
          else if (!result.text.trim()) view.blocks.push({ kind: 'notice', tone: 'muted', text: t('btw.noAnswer') });
          cutBlocks();
          scheduleDraw();
        })
        .catch((err: any) => {
          for (const b of view.blocks) if (b.kind === 'answer' && !b.done) b.done = true;
          view.blocks.push({ kind: 'notice', tone: 'error', text: String(err?.message ?? err) });
          cutBlocks();
          scheduleDraw();
        })
        .finally(() => {
          if (controller.signal.aborted) {
            stopRunningTools();
            view.note = t('btw.stopped');
          }
          view.running = false;
          view.stopping = false;
          currentAbort = null;
          cutBlocks();
          scheduleDraw();
          if (view.queued) {
            const next = view.queued;
            view.queued = null;
            send(next);
          }
        });
    };

    const close = () => {
      if (closed) return;
      closed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      input.off('data', onData);
      stopWatching();
      block.erase();
      if (!wasRaw) input.setRawMode?.(false);
      resolve(view);
    };

    const apply = (action: BtwAction) => {
      switch (action.type) {
        case 'send':
          send(action.text);
          return;
        case 'queue':
          view.input = '';
          view.queued = view.queued ? `${view.queued} ${action.text}` : action.text;
          draw();
          return;
        case 'stop':
          if (currentAbort && !view.stopping) {
            view.stopping = true;
            view.note = t('btw.stopped');
            currentAbort.abort();
            draw();
          }
          return;
        case 'close':
          close();
          return;
        case 'scroll':
          view.scroll = Math.max(0, view.scroll + action.by);
          draw();
          return;
        case 'input':
          // One line only; a huge paste keeps its end, where the cursor is.
          view.input = (view.input + action.text).slice(-4000);
          draw();
          return;
        case 'backspace':
          view.input = action.word
            ? view.input.replace(/\s*\S+$/, '')
            : Array.from(view.input).slice(0, -1).join('');
          draw();
          return;
        default:
          return;
      }
    };

    const wasRaw = !!input.isRaw;
    input.setRawMode?.(true);
    input.resume();
    const stopWatching = block.watchResize(() => {
      if (!closed) draw();
    });

    onData = (chunk: Buffer | string) => {
      let text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      if (!text) return;
      // A paste with line breaks: it goes into the one-line field, with spaces where the breaks were.
      // A plain Enter arrives alone, so it is not touched here.
      if (/[\r\n]/.test(text) && text.replace(/[\r\n]/g, '').length > 0) {
        text = text.replace(/\r\n|\r|\n/g, ' ');
      }
      for (const key of splitKeys(text)) {
        if (closed) return;
        apply(btwKey({ input: view.input, running: view.running, stopping: view.stopping }, key));
      }
    };

    input.on('data', onData);
    draw();
    if (options.question && options.question.trim()) send(options.question);
  });
}

