import type { CostState } from '../core/cost.js';
import pc from 'picocolors';
import { scanProjectFiles } from './files.js';
import { IMAGE_TAG_SOURCE, imageTag, pruneMedia, processPastedFilePath, readClipboardText, saveClipboardImage } from './clipboard.js';
import { CustomCommandManager } from '../core/commands.js';
import { filterCommandPalette } from './prompt_palette.js';
import { PromptHistoryNavigator } from './history_search.js';
import { buildPromptFrame, moveCursorRow, palette, renderUserEcho, resolveMode } from './ui.js';
import { clipLines, columnsOf, displayWidth, eraseBlockSeq, frameMode, noWrap } from './width.js';
import { extendedKeysOff, extendedKeysOn, isNewlineKey, normalizeKey } from './keys.js';
import { startsWithPath } from './slash.js';
import { loadPromptHistory, promptHistory, recordPrompt } from './prompt_history.js';
import { renderDropdown } from './dropdown.js';
import { probeFrameWidth, probeInFlight } from './termprobe.js';
import { trace } from '../core/trace.js';

import { UIConfig } from '../core/types.js';
import { t } from '../core/i18n.js';

/**
 * What the terminal does with the border glyphs is a property of the terminal, not of one prompt:
 * it is asked once, and again after a resize (a different font may be used for the new size).
 */
let widthChecked = false;

export const SLASH_COMMANDS = [
  { cmd: '/new', desc: 'Start a new clean chat session' },
  { cmd: '/resume', desc: 'Resume a previous chat session' },
  { cmd: '/session', desc: 'Show active session ID, stats, and info' },
  { cmd: '/session del', desc: 'Select and delete saved sessions' },
  { cmd: '/usage', desc: 'Show network bandwidth, data saver & token cost' },
  { cmd: '/export', desc: 'Export session conversation to Markdown' },
  { cmd: '/mcp', desc: 'Manage Model Context Protocol (MCP) servers & tools' },
  { cmd: '/theme', desc: 'Switch UI theme (18 palettes: Nord, Dracula, Tokyo Night...)' },
  { cmd: '/doctor', desc: 'Run system & environment health diagnostics' },
  { cmd: '/settings', desc: 'Configure permissions & auto-approval' },
  { cmd: '/btw', desc: 'Ask a side question about this chat: reads the project, changes no files' },
  { cmd: '/update', desc: 'Check and install updates from GitHub' },
  { cmd: '/model', desc: 'Switch model for current provider' },
  { cmd: '/effort', desc: 'Set the reasoning effort for the current model' },
  { cmd: '/provider', desc: 'Switch AI provider (OpenRouter, Google, etc.)' },
  { cmd: '/plan', desc: 'Switch to PLAN mode (architect & planner)' },
  { cmd: '/agent', desc: 'Switch to AGENT mode (coder & executor)' },
  { cmd: '/orchestra', desc: 'Configure Orchestra mode (Lead + Worker models)' },
  { cmd: '/worker', desc: 'Choose worker model for Orchestra subagents' },
  { cmd: '/swarm', desc: 'Run task as swarm using current model (/swarm <task>)' },
  { cmd: '/subagents', desc: 'Inspect, message, or stop running subagents' },
  { cmd: '/image', desc: 'Paste the image from the clipboard (same as Ctrl+V or Alt+V)' },
  { cmd: '/phones', desc: 'Phones paired with devx Remote: remove one so it cannot connect' },
  { cmd: '/serve', desc: 'Start local web server for web/game preview' },
  { cmd: '/tasks', desc: 'Background tasks: list, /tasks <id> output, /tasks stop <id|all>' },
  { cmd: '/copy', desc: 'Copy the last answer of the AI to the clipboard' },
  { cmd: '/rewind', desc: 'Go back to one of your messages: the chat after it is removed' },
  { cmd: '/rename', desc: 'Rename the chat (/rename <name>), or let the AI name it again' },
  { cmd: '/memory', desc: 'View, add, or clear project memory bank' },
  { cmd: '/permissions', desc: 'What is allowed without asking; /permissions clear resets it' },
  { cmd: '/undo', desc: 'Revert last file changes made by AI' },
  { cmd: '/diff', desc: 'Show git diff of modified project files' },
  { cmd: '/commit', desc: 'AI-generated git commit message & commit' },
  { cmd: '/status', desc: 'Show git repository file status' },
  { cmd: '/compact', desc: 'Compact & summarize chat context' },
  { cmd: '/clear', desc: 'Clear context and start a new session' },
  { cmd: '/init', desc: 'Generate AGENTS.md project instructions' },
  { cmd: '/config', desc: 'View current configuration' },
  { cmd: '/help', desc: 'Show all available commands' },
  { cmd: '/exit', desc: 'Exit devx' }
];


export interface AskPromptOptions {
  placeholder?: string;
  initialValue?: string;
  planMode?: boolean;
  isYolo?: boolean;
  /** Extra: YOLO without the safety net. */
  isExtra?: boolean;
  ui?: UIConfig;
  /** Shown in the borders of the framed prompt. */
  model?: string;
  cwd?: string;
  branch?: string;
  dirty?: boolean;
  contextPercent?: number;
  cost?: number;
  costState?: CostState;
  /** Background tasks shown in the frame (asked again at every redraw). */
  background?: () => { running: number; failed?: number };
  /** Orchestra status shown in the frame header. */
  orchestra?: { enabled: boolean; workerModel?: string };
  /** Subagent counts shown in the bottom border. */
  subagents?: () => { running: number; queued?: number; total?: number };
  /**
   * Lets the owner talk to the open prompt: `redraw` draws the frame again (a task started or
   * ended), `wake` closes the prompt with `__WAKE__:<draft>` (a task has news for the model),
   * `confirm` closes it with `__CONFIRM__:<draft>` (a phone asked for something that needs a yes here).
   * Returns the function that unsubscribes.
   */
  subscribe?: (signal: (kind: 'redraw' | 'wake' | 'confirm') => void) => () => void;
  /** ctrl+p (thinking) and ctrl+o (tool output): the owner folds or unfolds the chat above; the frame is drawn again under it. */
  onViewToggle?: (kind: 'thinking' | 'output') => void;
}

interface DropdownItem {
  label: string;
  desc: string;
  replacement: string;
  replaceStart: number;
  replaceLen: number;
}

interface PastedBlock {
  id: number;
  lines: number;
  text: string;
  tag: string;
}

function stripAnsi(str: string): string {
  return str.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, '');
}

export function askPrompt(opts: AskPromptOptions = {}): Promise<string> {
  return new Promise((resolve) => {
    let availableFiles: string[] = [];
    let customCommandsList: Array<{ cmd: string; desc: string }> = [];

    scanProjectFiles().then((f) => (availableFiles = f)).catch(() => {});
    void pruneMedia().catch(() => {});
    CustomCommandManager.listCommands()
      .then((c) => (customCommandsList = c.map((x) => ({ cmd: x.cmd, desc: x.desc }))))
      .catch(() => {});

    let input = opts.initialValue || '';
    let cursorPos = input.length;
    let selectedIndex = 0;

    // The lines sent before, in this chat and in earlier ones (kept in a file, see prompt_history.ts).
    void loadPromptHistory().catch(() => {});
    const historyNav = new PromptHistoryNavigator(promptHistory(), !!opts.ui?.promptHistoryFuzzy);

    const imageAttachments: Array<{ tag: string; fileName: string; filePath: string; sizeStr: string }> = [];
    const usedImageNames = new Set<string>();

    const pastedBlocks: PastedBlock[] = [];
    let nextPasteId = 1;

    let inBracketedPaste = false;
    let bracketedBuffer = '';

    const placeholder = opts.placeholder || 'Describe a task, @file, /help, Ctrl+V pastes an image, or press Tab to switch mode';

    let disposed = false;

    // The terminal-width check: declared up here because the prompt may be closed (cleanup) before
    // the drawing code below is even reached.
    let checking = false;
    let renderAgain = false;
    let checkTimer: ReturnType<typeof setTimeout> | null = null;
    let announcedMode = false;

    process.stdin.resume();
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
      process.stdout.write('\x1b[?2004h'); // Enable bracketed paste mode
      // Lets the terminal tell Ctrl+Enter and Shift+Enter (a new paragraph) from Enter (send).
      process.stdout.write(extendedKeysOn());
    }

    // ── framed prompt ──
    // The frame is a block of rows; the cursor rests on the input row. Redrawing moves up
    // to the top of the block, rewrites every row and returns to the cursor position.
    let frameRowsDrawn = 0;
    let frameCursorRow = 0;
    // The geometry of what is on screen, to find the top of the frame again after a resize
    // (the terminal re-wraps the rows, so the number of lines is not the number of rows).
    let frameLineWidths: number[] = [];
    let frameCursorCol = 0;
    const rowsUpToFrameTop = () => eraseBlockSeq(frameLineWidths, frameCursorRow, frameCursorCol, columnsOf(process.stdout.columns));

    function cleanDropdownRows(items: DropdownItem[], cols: number, rows: number): string[] {
      if (items.length === 0) return [];
      if (selectedIndex >= items.length) selectedIndex = items.length - 1;
      if (selectedIndex < 0) selectedIndex = 0;
      return renderDropdown(items, selectedIndex, cols, rows);
    }

    /** The frame as it looks at `cols`: the rows, and where the cursor goes in them. */
    function buildFrame(cols: number) {
      const rows = process.stdout.rows || 24;
      return buildPromptFrame({
        cols,
        mode: resolveMode(!!opts.planMode, !!opts.isYolo, !!opts.isExtra),
        model: opts.model,
        cwd: opts.cwd,
        branch: opts.branch,
        dirty: opts.dirty,
        contextPercent: opts.contextPercent ?? 0,
        cost: opts.cost ?? 0,
        costState: opts.costState,
        background: opts.background?.(),
        orchestra: opts.orchestra,
        subagents: opts.subagents?.(),
        input,
        cursorPos,
        placeholder,
        below: cleanDropdownRows(getDropdownItems(), cols, rows),
      });
    }

    function drawFrame() {
      let cols = columnsOf(process.stdout.columns);
      const rows = process.stdout.rows || 24;
      let frame = buildFrame(cols);

      // The width can change between building the frame and writing it (a resize in the same tick):
      // a frame built for a width the terminal no longer has is drawn wider than the screen, the
      // terminal wraps its rows, and the next erase counts rows that are not there. Built once more.
      const widthNow = columnsOf(process.stdout.columns);
      if (widthNow !== cols) {
        cols = widthNow;
        frame = buildFrame(cols);
      }

      // The rows are cut to the terminal's width here as well: a glyph the terminal draws wider
      // than devx measured must be cut, not wrapped, or the whole frame moves down a row.
      const lines = clipLines(frame.lines, cols);
      let buf = '\x1b[0m';
      let up = 0;
      if (frameRowsDrawn > 0) {
        up = rowsUpToFrameTop();
        if (up > 0) buf += `\x1b[${up}A`;
        buf += '\r';
        // Everything under the top of the old frame is wiped, not just as many rows as the old
        // frame had lines: a terminal that re-wrapped those lines (the window got narrower since
        // they were drawn) made several rows of each of them, and counting lines left the rest of
        // the old frame on screen, with another copy of it on every redraw after that.
        buf += '\x1b[J';
      } else {
        buf += '\r';
      }
      lines.forEach((line, i) => {
        buf += '\x1b[2K' + line + '\x1b[0m' + (i < lines.length - 1 ? '\n' : '');
      });
      const rowNow = lines.length - 1;
      if (rowNow > frame.cursorRow) buf += `\x1b[${rowNow - frame.cursorRow}A`;
      buf += '\r' + (frame.cursorCol > 0 ? `\x1b[${frame.cursorCol}C` : '');
      // Autowrap is off for the rows themselves and on again before the cursor moves that follow.
      process.stdout.write(noWrap(buf));
      trace('frame', { rows: lines.length, cols, termCols: process.stdout.columns, up, termRows: rows, mode: frameMode(), cursorRow: frame.cursorRow, cursorCol: frame.cursorCol }, 250);
      frameRowsDrawn = lines.length;
      frameCursorRow = frame.cursorRow;
      frameCursorCol = frame.cursorCol;
      frameLineWidths = lines.map((line) => displayWidth(line));
    }

    function eraseFrame() {
      if (frameRowsDrawn === 0) return;
      const up = rowsUpToFrameTop();
      process.stdout.write(`\x1b[0m${up > 0 ? `\x1b[${up}A` : ''}\r\x1b[J`);
      frameRowsDrawn = 0;
      frameCursorRow = 0;
      frameCursorCol = 0;
      frameLineWidths = [];
    }

    const onResize = () => {
      if (disposed) return;
      onResizeProbe();
    };
    process.stdout.on('resize', onResize);
    // Declared before the owner is asked to subscribe: it may signal at once (a phone's question was already waiting when
    // the prompt opened), and the signal closes the prompt, whose cleanup() lets go of the subscription.
    let unsubscribeOwner: () => void = () => {};
    unsubscribeOwner = opts.subscribe?.((kind) => {
      if (disposed) return;
      if (kind === 'redraw') {
        render();
        return;
      }
      // News for the model: close the prompt, the owner starts a turn. What was typed is kept.
      eraseFrame();
      cleanup();
      resolve(kind === 'confirm' ? `__CONFIRM__:${input}` : `__WAKE__:${input}`);
    }) ?? (() => {});
    // Signalled while it was handing over its subscription: cleanup() had only the empty one, so the owner is let go of now.
    if (disposed) unsubscribeOwner();

    /** Up / down inside a text that wraps onto several rows; false when there is no row to go to (history takes over). */
    function moveInInput(dir: -1 | 1): boolean {
      let to = moveCursorRow(input, cursorPos, columnsOf(process.stdout.columns), dir);
      if (to === null) return false;
      // Never land inside an attachment tag: go to its start.
      const inside = getTagSpans().find((sp) => to! > sp.start && to! < sp.end);
      if (inside) to = inside.start;
      cursorPos = to;
      return true;
    }

    function getTagSpans(): Array<{ start: number; end: number }> {
      const spans: Array<{ start: number; end: number }> = [];
      const regex = new RegExp(`\\[Pasted text #\\d+ \\+\\d+ lines\\]|${IMAGE_TAG_SOURCE}`, 'g');
      let match;
      while ((match = regex.exec(input)) !== null) {
        spans.push({ start: match.index, end: match.index + match[0].length });
      }
      return spans;
    }

    /** What the echo of the sent message shows: pasted text in full (images stay as their badges). */
    function echoText(text: string): string {
      let shown = text;
      for (const block of pastedBlocks) shown = shown.split(block.tag).join(block.text);
      const lines = shown.replace(/\t/g, '  ').split('\n');
      const MAX = 300;   // a huge paste must not flood the screen: the model still gets all of it
      return lines.length > MAX ? [...lines.slice(0, MAX), `… +${lines.length - MAX} lines`].join('\n') : shown;
    }

    function expandPastes(text: string): string {
      let expanded = text;
      for (const block of pastedBlocks) {
        expanded = expanded.split(block.tag).join(block.text);
      }
      for (const img of imageAttachments) {
        const p = img.filePath.replace(/\\/g, '/');
        expanded = expanded.split(img.tag).join(/^[A-Za-z0-9_\-./\u0400-\u04FF]+$/.test(p) ? `@${p} ` : `@"${p}" `);
      }
      return expanded;
    }

    let imageCounter = 0;
    let pasting = false;

    /** Puts an image into the input as a badge; the file path goes into the message when it is sent. */
    function attachImage(img: { fileName: string; filePath: string; sizeStr: string }) {
      const tag = imageTag(++imageCounter, img.sizeStr);
      imageAttachments.push({ tag, fileName: img.fileName, filePath: img.filePath, sizeStr: img.sizeStr });
      usedImageNames.add(img.fileName);
      input = input.slice(0, cursorPos) + tag + ' ' + input.slice(cursorPos);
      cursorPos += tag.length + 1;
      render();
    }

    /** A one-line message above the prompt (it stays in the scrollback, like other notices). */
    function say(text: string) {
      eraseFrame();
      process.stdout.write(`\x1b[0m\r\x1b[2K${pc.yellow(text)}\n`);
      render();
    }

    /**
     * Ctrl+V, Alt+V and the /image command: the image on the clipboard if there is one,
     * otherwise the text. (A terminal only pastes text by itself; an image needs this.)
     */
    async function pasteFromClipboard() {
      if (pasting) return;
      pasting = true;
      try {
        const img = await saveClipboardImage('image.png', usedImageNames);
        if (disposed) return;
        if (img) {
          attachImage(img);
          return;
        }
        const text = await readClipboardText();
        if (disposed) return;
        if (text) {
          handlePaste(text);
          return;
        }
        const termux = !!process.env.PREFIX?.includes('com.termux');
        say(
          termux
            ? 'Nothing to paste. On Termux an image cannot be read from the clipboard: give the file path instead (@image.png).'
            : 'Nothing to paste: the clipboard has no image or text. (Wayland needs wl-clipboard, X11 needs xclip.)'
        );
      } finally {
        pasting = false;
      }
    }

    function handlePaste(rawText: string) {
      // A short single-line chunk often arrives together with its Enter (fast typing, IME):
      // a stray CR / LF must never end up inside the input line.
      const text = rawText.replace(/(?:\r\n|\r|\n)+$/, '');
      const trimmed = text.trim();

      // Some terminals send an empty paste when the clipboard holds only an image.
      if (!trimmed) {
        void pasteFromClipboard();
        return;
      }

      const lines = trimmed.split(/\r\n|\r|\n/);

      // A path to an image (dragged into the terminal or copied from a file manager).
      if (lines.length === 1 && /\.(png|jpe?g|webp|gif)['"]?$/i.test(trimmed)) {
        processPastedFilePath(trimmed, usedImageNames)
          .then((imgRes) => {
            if (disposed) return;
            if (imgRes) attachImage(imgRes);
            else insertText(text);
          })
          .catch(() => {});
        return;
      }

      if (lines.length <= 1 && text.length < 80) {
        insertText(text);
        return;
      }

      const id = nextPasteId++;
      const tag = `[Pasted text #${id} +${lines.length} lines]`;
      pastedBlocks.push({ id, lines: lines.length, text, tag });

      input = input.slice(0, cursorPos) + tag + input.slice(cursorPos);
      cursorPos += tag.length;
      render();
    }

    function insertText(text: string) {
      input = input.slice(0, cursorPos) + text + input.slice(cursorPos);
      cursorPos += text.length;
      render();
    }

    function getDropdownItems(): DropdownItem[] {
      if (input.startsWith('/') && !startsWithPath(input)) {
        const baseList = [
          ...SLASH_COMMANDS.map((c) => ({ cmd: c.cmd, desc: c.desc })),
          ...customCommandsList.map((c) => ({ cmd: c.cmd, desc: `(custom) ${c.desc}` }))
        ];

        const filtered = filterCommandPalette(input, baseList);   // all of them: the list scrolls
        return filtered.map((item) => ({
          label: item.cmd,
          desc: item.desc,
          replacement: `${item.cmd} `,
          replaceStart: 0,
          replaceLen: input.length
        }));
      }

      const beforeCursor = input.slice(0, cursorPos);
      const atMatch = beforeCursor.match(/@([a-zA-Z0-9_\-./\u0400-\u04FF]*)$/);
      if (atMatch && availableFiles.length > 0) {
        const query = atMatch[1].toLowerCase();
        const replaceStart = cursorPos - atMatch[0].length;
        const replaceLen = atMatch[0].length;

        const filtered = availableFiles
          .filter((f) => f.toLowerCase().includes(query) || query === '')
          .slice(0, 15);

        return filtered.map((file) => ({
          label: `@${file}`,
          desc: file.endsWith('/') ? 'Directory' : 'File',
          replacement: `@${file}${file.endsWith('/') ? '' : ' '}`,
          replaceStart,
          replaceLen
        }));
      }

      return [];
    }

    function render() {
      if (disposed) return;
      // While the terminal is being asked, the frame is off screen: a key pressed now only marks
      // that it has to be drawn again.
      if (checking) { renderAgain = true; return; }
      drawFrame();
    }

    /**
     * Asks the terminal how wide it draws one border glyph, at start-up (a line of its own) and
     * after a resize (on the empty row the frame left). When the frame mode changes, the frame is
     * drawn again, and the switch to `+ - |` is said in one line.
     */
    async function checkTerminalWidth(announce: boolean): Promise<void> {
      if (disposed || checking) return;
      checking = true;
      eraseFrame();
      let result: Awaited<ReturnType<typeof probeFrameWidth>> | null = null;
      try {
        result = await probeFrameWidth({ input: process.stdin, output: process.stdout });
      } catch {
        // A terminal that cannot be asked is no reason to leave the frame off the screen.
      } finally {
        checking = false;
      }
      if (disposed) return;
      if (!result) {
        render();
        return;
      }
      // A frame that changed its borders is said once, whichever way it changed (start-up, or a
      // resize that brought a different font).
      if (result.mode !== 'narrow' && !announcedMode && (announce || result.changed)) {
        announcedMode = true;
        say(t('frame.ascii'));
        return;
      }
      if (renderAgain) renderAgain = false;
      render();
    }

    const onResizeProbe = () => {
      if (disposed) return;
      if (checkTimer) clearTimeout(checkTimer);
      // Several resize events come for one drag; the terminal is asked once the size has settled.
      checkTimer = setTimeout(() => {
        checkTimer = null;
        void checkTerminalWidth(false);
      }, 120);
      checkTimer.unref?.();
    };

    // The first prompt of the run asks the terminal about the width of its glyphs before anything is
    // drawn (a frame that is drawn and then erased again for the question is a visible flicker).
    // The owner may have closed the prompt already (a signal during subscribe): then nothing is drawn and no key is taken.
    if (!disposed && !widthChecked) {
      widthChecked = true;
      void checkTerminalWidth(true);
    } else if (!disposed) {
      render();
    }

    /** Gives the terminal back: once only (a signal from the owner and a key pressed at the same moment must not do it twice). */
    function cleanup() {
      if (disposed) return;
      disposed = true;
      unsubscribeOwner();
      if (process.stdout.isTTY) {
        process.stdout.write('\x1b[?2004l' + extendedKeysOff());
      }
      process.stdout.removeListener('resize', onResize);
      if (checkTimer) clearTimeout(checkTimer);
      process.stdin.removeListener('data', onData);
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
      }
      process.stdin.pause();
    }

    function clearBoxAndExit(finalInput: string) {
      eraseFrame();
      const fullText = expandPastes(finalInput);
      recordPrompt(fullText);
      process.stdout.write(renderUserEcho(echoText(finalInput), process.stdout.columns || 80).join('\n') + '\n');
      cleanup();
      resolve(fullText);
    }

    /** Breaks the line at the cursor (a new paragraph). A badge such as [Pasted text #1] is never cut in two. */
    function insertNewline() {
      const inside = getTagSpans().find((s) => cursorPos > s.start && cursorPos < s.end);
      if (inside) cursorPos = inside.end;
      input = input.slice(0, cursorPos) + '\n' + input.slice(cursorPos);
      cursorPos++;
      selectedIndex = 0;
      render();
    }

    function onData(data: Buffer) {
      if (disposed) return;
      const raw = data.toString('utf-8');
      // Ctrl+Enter, Alt+Enter and Shift+Enter break the line instead of sending it.
      if (isNewlineKey(raw)) {
        insertNewline();
        return;
      }
      // With the extended keyboard mode on, Ctrl+C, Esc, Ctrl+V... arrive as `CSI … u`: the usual keys again.
      let str = normalizeKey(raw);
      // The answer to the terminal-width query is not a key (it is usually swallowed by the probe,
      // but may arrive after it gave up).
      if (probeInFlight() || /\x1b\[\d+;\d+R/.test(str)) str = str.replace(/\x1b\[\d+;\d+R/g, '');
      if (!str) return;

      // Bracketed paste mode handling
      if (str.includes('\x1b[200~')) {
        inBracketedPaste = true;
        bracketedBuffer = '';
        const afterTag = str.split('\x1b[200~')[1] || '';
        if (afterTag.includes('\x1b[201~')) {
          const content = afterTag.split('\x1b[201~')[0];
          inBracketedPaste = false;
          handlePaste(content);
          return;
        } else {
          bracketedBuffer += afterTag;
          return;
        }
      }

      if (inBracketedPaste) {
        if (str.includes('\x1b[201~')) {
          const beforeTag = str.split('\x1b[201~')[0];
          bracketedBuffer += beforeTag;
          inBracketedPaste = false;
          handlePaste(bracketedBuffer);
          return;
        } else {
          bracketedBuffer += str;
          return;
        }
      }

      // Ctrl+P and Ctrl+O: fold or unfold the reasoning / the tool output of the whole chat.
      const viewKey = str === '\x10' || str === '\x1b[112;5u' ? 'thinking' : str === '\x0f' || str === '\x1b[111;5u' ? 'output' : null;
      if (viewKey && opts.onViewToggle) {
        eraseFrame();
        opts.onViewToggle(viewKey);
        render();
        return;
      }

      // Ctrl+V and Alt+V (also as the sequences of terminals with an enhanced keyboard mode).
      if (str === '\x16' || str === '\x1bv' || str === '\x1bV' || str === '\x1b[118;5u' || str === '\x1b[118;3u') {
        void pasteFromClipboard();
        return;
      }

      // Check for raw multi-character paste with newlines or large size
      if (str.length > 1 && (str.includes('\n') || str.includes('\r') || str.length > 80)) {
        handlePaste(str);
        return;
      }

      // Ignore EOF / Ctrl+D (\x04)
      if (str === '\x04') {
        return;
      }

      // Ctrl+C / SIGINT
      if (str === '\x03') {
        eraseFrame();
        cleanup();
        resolve('__CANCEL__');
        return;
      }

      const items = getDropdownItems();

      // Esc with the command list (or the file list of an @) open: that entry is cancelled, the line is cleared.
      if (str === '\x1b' && items.length > 0) {
        input = '';
        cursorPos = 0;
        selectedIndex = 0;
        render();
        return;
      }

      // Enter / Return
      if (
        str === '\r' ||
        str === '\n' ||
        (str.length === 1 && (str.charCodeAt(0) === 13 || str.charCodeAt(0) === 10))
      ) {
        // A backslash right before the cursor turns Enter into a line break (a terminal that cannot
        // tell Ctrl+Enter from Enter, a phone keyboard for one).
        if (items.length === 0 && cursorPos > 0 && input[cursorPos - 1] === '\\') {
          input = input.slice(0, cursorPos - 1) + input.slice(cursorPos);
          cursorPos--;
          insertNewline();
          return;
        }

        // Direct /image command
        if (
          input.trim() === '/image' ||
          (items.length > 0 &&
            selectedIndex >= 0 &&
            selectedIndex < items.length &&
            items[selectedIndex].label === '/image')
        ) {
          input = '';
          cursorPos = 0;
          void pasteFromClipboard();
          return;
        }

        if (items.length > 0 && selectedIndex >= 0 && selectedIndex < items.length) {
          const selected = items[selectedIndex];
          if (input.startsWith('/') && !startsWithPath(input)) {
            input = selected.replacement;
            clearBoxAndExit(input);
            return;
          } else {
            // @ mention autocomplete on Enter
            input =
              input.slice(0, selected.replaceStart) +
              selected.replacement +
              input.slice(selected.replaceStart + selected.replaceLen);
            cursorPos = selected.replaceStart + selected.replacement.length;
            render();
            return;
          }
        }
        clearBoxAndExit(input);
        return;
      }

      // Ctrl+O: inspect subagents when idle if available
      if (str === '\x0f' && opts.subagents && (opts.subagents().total ?? 0) > 0) {
        eraseFrame();
        cleanup();
        resolve(`__INSPECT_SUBAGENTS__:${input}`);
        return;
      }

      // Tab
      if (str === '\t' || (str.length === 1 && str.charCodeAt(0) === 9)) {
        if (items.length > 0 && selectedIndex >= 0 && selectedIndex < items.length) {
          const selected = items[selectedIndex];
          if (input.startsWith('/') && !startsWithPath(input)) {
            input = selected.replacement + ' ';
            cursorPos = input.length;
            render();
            return;
          } else {
            input =
              input.slice(0, selected.replaceStart) +
              selected.replacement +
              input.slice(selected.replaceStart + selected.replaceLen);
            cursorPos = selected.replaceStart + selected.replacement.length;
            render();
            return;
          }
        } else {
          eraseFrame();
          cleanup();
          resolve(`__TOGGLE_MODE__:${input}`);
        }
        return;
      }

      // Up Arrow
      if (str === '\x1b[A' || str === '\x1bOA') {
        if (items.length > 0) {
          selectedIndex = Math.max(0, selectedIndex - 1); // stops at the first item
          render();
        } else if (moveInInput(-1)) {
          render();
        } else {
          const prev = historyNav.navigateUp(input);
          if (prev !== null) {
            input = prev;
            cursorPos = input.length;
            render();
          }
        }
        return;
      }

      // Down Arrow
      if (str === '\x1b[B' || str === '\x1bOB') {
        if (items.length > 0) {
          selectedIndex = Math.min(items.length - 1, selectedIndex + 1); // stops at the last item
          render();
        } else if (moveInInput(1)) {
          render();
        } else {
          const next = historyNav.navigateDown();
          if (next !== null) {
            input = next;
            cursorPos = input.length;
            render();
          }
        }
        return;
      }

      // Left Arrow
      if (str === '\x1b[D' || str === '\x1bOD') {
        if (cursorPos > 0) {
          const spans = getTagSpans();
          const endingSpan = spans.find((s) => s.end === cursorPos);
          if (endingSpan) {
            cursorPos = endingSpan.start;
          } else {
            cursorPos--;
            const inside = spans.find((s) => cursorPos > s.start && cursorPos < s.end);
            if (inside) cursorPos = inside.start;
          }
          render();
        }
        return;
      }

      // Right Arrow
      if (str === '\x1b[C' || str === '\x1bOC') {
        if (cursorPos < input.length) {
          const spans = getTagSpans();
          const startingSpan = spans.find((s) => s.start === cursorPos);
          if (startingSpan) {
            cursorPos = startingSpan.end;
          } else {
            cursorPos++;
            const inside = spans.find((s) => cursorPos > s.start && cursorPos < s.end);
            if (inside) cursorPos = inside.end;
          }
          render();
        }
        return;
      }

      // Home
      if (str === '\x1b[H' || str === '\x1b[1~') {
        cursorPos = 0;
        render();
        return;
      }

      // End
      if (str === '\x1b[F' || str === '\x1b[4~') {
        cursorPos = input.length;
        render();
        return;
      }

      // Delete key
      if (str === '\x1b[3~') {
        if (cursorPos < input.length) {
          const spans = getTagSpans();
          const startingSpan = spans.find((s) => s.start === cursorPos);
          if (startingSpan) {
            input = input.slice(0, startingSpan.start) + input.slice(startingSpan.end);
          } else {
            input = input.slice(0, cursorPos) + input.slice(cursorPos + 1);
          }
          selectedIndex = 0;
          render();
        }
        return;
      }

      // Ctrl+Backspace (0x08 in most terminals), Alt+Backspace (ESC DEL) and Ctrl+W: erase a word.
      // A pasted-text badge counts as one word.
      if (str === '\x08' || str === '\x1b\x7f' || str === '\x17') {
        if (cursorPos > 0) {
          const spans = getTagSpans();
          const endingSpan = spans.find((s) => s.end === cursorPos);
          let start = cursorPos;
          if (endingSpan) {
            start = endingSpan.start;
          } else {
            const isWordChar = (c: string) => /[\p{L}\p{N}_]/u.test(c);
            while (start > 0 && !isWordChar(input[start - 1])) start--;
            while (start > 0 && isWordChar(input[start - 1])) start--;
            const inside = spans.find((s) => start > s.start && start < s.end);
            if (inside) start = inside.end;
          }
          input = input.slice(0, start) + input.slice(cursorPos);
          cursorPos = start;
          selectedIndex = 0;
          render();
        }
        return;
      }

      // Backspace / DEL handling
      if (str.includes('\x08') || str.includes('\x7f')) {
        for (let i = 0; i < str.length; i++) {
          const ch = str[i];
          if (ch === '\x08' || ch === '\x7f') {
            if (cursorPos > 0) {
              const spans = getTagSpans();
              const endingSpan = spans.find((s) => s.end === cursorPos);
              if (endingSpan) {
                input = input.slice(0, endingSpan.start) + input.slice(endingSpan.end);
                cursorPos = endingSpan.start;
              } else {
                // Handle surrogate pairs (emoji)
                const prevChar = input.charCodeAt(cursorPos - 1);
                const deleteCount = (prevChar >= 0xDC00 && prevChar <= 0xDFFF && cursorPos >= 2) ? 2 : 1;
                input = input.slice(0, cursorPos - deleteCount) + input.slice(cursorPos);
                cursorPos -= deleteCount;
              }
            }
          } else if (ch.charCodeAt(0) >= 32) {
            const spans = getTagSpans();
            const inside = spans.find((s) => cursorPos > s.start && cursorPos < s.end);
            if (inside) cursorPos = inside.end;
            input = input.slice(0, cursorPos) + ch + input.slice(cursorPos);
            cursorPos++;
          }
        }
        selectedIndex = 0;
        render();
        return;
      }

      // Ignore unknown escape sequences
      if (str.startsWith('\x1b')) {
        return;
      }

      // Normal character input - clean control characters
      const cleanStr = str.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
      if (!cleanStr) return;

      const spans = getTagSpans();
      const inside = spans.find((s) => cursorPos > s.start && cursorPos < s.end);
      if (inside) {
        cursorPos = inside.end;
      }

      input = input.slice(0, cursorPos) + cleanStr + input.slice(cursorPos);
      cursorPos += cleanStr.length;
      selectedIndex = 0;
      render();
    }

    // A prompt that was closed while it was being built takes no keys (its listener would otherwise stay for good).
    if (!disposed) process.stdin.on('data', onData);
  });
}
