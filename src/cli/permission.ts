import { splitKeys } from './keys.js';
import { clipLines, columnsOf, noWrap } from './width.js';
import {
  PermissionAnswer,
  PermissionOffer,
  PermissionRequest,
  exclusiveUi,
  pauseSpinners,
  renderNotice,
  renderPermissionCard,
  renderPermissionChoice,
} from './ui.js';
import { PERMISSION_TIMEOUT_MS } from '../permissions/timeout.js';

export interface PermissionInput {
  isRaw?: boolean;
  setRawMode?(mode: boolean): unknown;
  resume(): unknown;
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  off(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
}

export interface PermissionOutput {
  write(chunk: string): unknown;
  columns?: number;
}

/** The answers in the order the arrow keys go through them. */
function choices(offer: PermissionOffer): PermissionAnswer[] {
  return ['allow', ...(offer.session ? ['session' as const] : []), ...(offer.always ? ['always' as const] : []), 'deny'];
}

/** How long the card waits. */
export interface PermissionWaits {
  /**
   * Milliseconds before an unanswered card denies itself. `0` (or less) waits as long as it takes;
   * the default is [PERMISSION_TIMEOUT_MS], one minute, the same as on the phone.
   */
  timeoutMs?: number;
}

/**
 * Shows the approval card and waits for a decision:
 *   y / Enter on Allow  → allow once     n / Esc / Ctrl+C → deny
 *   s → allow for this session           a → allow always (only when the card offers them)
 *   ← → Tab h l ↑ ↓     → move the selection
 * The card counts down in its frame; when nobody answers in time it is denied, never allowed.
 * The card is erased once the answer is given (the tool line above stays), and any
 * running spinner is silenced meanwhile so the two never draw over each other.
 *
 * @param defaultAnswer preselected answer; risky requests should start on Deny.
 */
export function askPermissionDecision(
  request: PermissionRequest,
  defaultAnswer: PermissionAnswer = 'allow',
  io: { input: PermissionInput; output: PermissionOutput } = { input: process.stdin, output: process.stdout },
  offer: PermissionOffer = {},
  waits: PermissionWaits = {}
): Promise<PermissionAnswer> {
  // A panel the user has open on the real terminal (a command typed while the agent works) is finished first.
  if (io.input !== process.stdin) return showPermissionCard(request, defaultAnswer, io, offer, waits);
  return exclusiveUi(() => showPermissionCard(request, defaultAnswer, io, offer, waits));
}

function showPermissionCard(
  request: PermissionRequest,
  defaultAnswer: PermissionAnswer,
  io: { input: PermissionInput; output: PermissionOutput },
  offer: PermissionOffer,
  waits: PermissionWaits
): Promise<PermissionAnswer> {
  return new Promise((resolve) => {
    const { input, output } = io;
    const resumeSpinner = pauseSpinners();
    const cols = columnsOf(output.columns);
    const timeoutMs = Math.max(0, waits.timeoutMs ?? PERMISSION_TIMEOUT_MS);
    const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : 0;
    // From the deadline, not from a tick count: a busy event loop must not make the card live longer.
    const secondsLeft = () => (deadline ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : 0);
    const card = clipLines(renderPermissionCard(request, cols, deadline ? { secondsLeft: secondsLeft() } : undefined), cols);
    const order = choices(offer);
    let selected: PermissionAnswer = order.includes(defaultAnswer) ? defaultAnswer : 'deny';

    const wasRaw = !!input.isRaw;
    input.setRawMode?.(true);
    input.resume();

    // The card is a block of rows that is erased as a whole: with autowrap off, a row that is a
    // cell too wide is cut instead of taking two rows (which would leave its second row on screen).
    output.write(noWrap('\x1b[?25l' + card.join('\n') + '\n' + renderPermissionChoice(selected, cols, offer)));

    const redraw = () => output.write(noWrap('\r\x1b[2K' + renderPermissionChoice(selected, cols, offer)));

    let timer: ReturnType<typeof setInterval> | null = null;
    const finish = (answer: PermissionAnswer, note?: string) => {
      if (timer) { clearInterval(timer); timer = null; }
      input.off('data', onData);
      // Back to the first row of the card and wipe everything below it.
      output.write(`\r\x1b[2K${card.length > 0 ? `\x1b[${card.length}A` : ''}\r\x1b[J\x1b[?25h`);
      if (note) output.write(note + '\n');
      if (!wasRaw) input.setRawMode?.(false);
      resumeSpinner();
      resolve(answer);
    };

    let done = false;
    const handleKey = (key: string) => {
      if (key === '\r' || key === '\n') { done = true; return finish(selected); }
      if (key === 'y' || key === 'Y') { done = true; return finish('allow'); }
      if ((key === 's' || key === 'S') && offer.session) { done = true; return finish('session'); }
      if ((key === 'a' || key === 'A') && offer.always) { done = true; return finish('always'); }
      if (key === 'n' || key === 'N' || key === 'q' || key === '\x1b' || key === '\x03') { done = true; return finish('deny'); }

      const back = key === '\x1b[D' || key === '\x1bOD' || key === 'h' || key === '\x1b[A' || key === '\x1bOA';
      const forward = key === '\t' || key === 'l' || key === '\x1b[C' || key === '\x1bOC' || key === '\x1b[B' || key === '\x1bOB';
      if (back || forward) {
        const i = order.indexOf(selected);
        selected = order[(i + (back ? -1 : 1) + order.length) % order.length];
        redraw();
      }
    };

    // Several key presses can arrive in one chunk (key repeat, batched input); the first
    // decisive key wins and the rest of the chunk is dropped.
    const onData = (chunk: Buffer | string) => {
      for (const key of splitKeys(chunk.toString())) {
        if (done) return;
        handleKey(key);
      }
    };

    input.on('data', onData);

    if (deadline) {
      let shown = secondsLeft();
      // A tick rewrites the first row of the card only: the frame does not blink, the choice line under
      // the cursor is not touched, and the card is not drawn again a whole block at a time.
      const showTimer = (left: number) => {
        const row = clipLines(renderPermissionCard(request, cols, { secondsLeft: left }), cols)[0];
        output.write(noWrap(`\x1b[${card.length}A\r\x1b[2K${row}\x1b[${card.length}B\r`));
      };
      timer = setInterval(() => {
        const left = secondsLeft();
        if (left <= 0) {
          finish('deny', renderNotice('warn', `no answer in ${Math.round(timeoutMs / 1000)}s: the action was denied`, cols));
          return;
        }
        if (left !== shown) {
          shown = left;
          showTimer(left);
        }
      }, 1000);
      // The countdown must never be the reason the process stays alive.
      timer.unref?.();
    }
  });
}

/** The two-answer form: true when the action is allowed (once). */
export function askPermission(
  request: PermissionRequest,
  defaultAllow = true,
  io: { input: PermissionInput; output: PermissionOutput } = { input: process.stdin, output: process.stdout }
): Promise<boolean> {
  return askPermissionDecision(request, defaultAllow ? 'allow' : 'deny', io).then((answer) => answer !== 'deny');
}
