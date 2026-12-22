export const ALLOWED_REACTIONS = [
  '\u{1F44D}',
  '\u2764\uFE0F',
  '\u{1F525}',
  '\u{1F602}',
  '\u{1F62E}',
  '\u{1F389}',
  '\u{1F914}',
  '\u{1F44F}',
] as const;

export type AllowedReaction = (typeof ALLOWED_REACTIONS)[number];

const ALLOWED_SET = new Set<string>(ALLOWED_REACTIONS);

const REACTION_TAG_OPEN = '<devx-react>';
const REACTION_TAG_RE = /<devx-react>\s*([^<\n]+?)\s*<\/devx-react>/gi;

export const REACTION_PROMPT_SECTION = [
  '## Reactions (Built-in & Enabled)',
  `You DO have built-in emoji reactions — no tool call is needed. To react to the user's last message, simply append \`<devx-react>EMOJI</devx-react>\` at the very end of your reply (after all text), choosing ONLY one of: ${ALLOWED_REACTIONS.join(' ')}. Use it sparingly on your own (roughly 1 in 4 to 6 messages, only when it genuinely fits: a funny remark, great news, clever idea, warm thanks, milestone, or surprise; skip routine or dry questions). If the user explicitly asks you to react to a message, do it immediately with the tag instead of saying you cannot. The app strips the tag and animates the emoji onto their message automatically. Never explain or mention this tag.`,
].join('\n');

export function normalizeReaction(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let cleaned = String(raw).trim();
  if (!cleaned) return null;
  // Normalize U+2764 without variation selector to standard heart with VS16
  if (cleaned === '\u2764') cleaned = '\u2764\uFE0F';
  if (ALLOWED_SET.has(cleaned)) return cleaned;
  // Also tolerate extra variation selector stripping/normalizing single codepoint heart
  const stripped = cleaned.replace(/\uFE0F/g, '');
  if (stripped === '\u2764') return '\u2764\uFE0F';
  return ALLOWED_SET.has(stripped) ? stripped : null;
}

export function extractReaction(text: string): { cleanText: string; reaction: string | null } {
  if (!text) return { cleanText: '', reaction: null };
  let reaction: string | null = null;
  let hadTag = false;
  const replaced = text.replace(REACTION_TAG_RE, (_match, inner: string) => {
    hadTag = true;
    if (!reaction) {
      reaction = normalizeReaction(inner);
    }
    return '';
  });
  if (!hadTag) return { cleanText: text, reaction: null };
  return { cleanText: replaced.trimEnd(), reaction };
}

/**
 * Strips completed `<devx-react>...</devx-react>` tags as well as any trailing
 * partial opening tag prefix (e.g. `<`, `<d`, `<devx-react>...`) so raw tag
 * characters never flicker during streaming.
 */
export function stripStreamingReaction(text: string): string {
  if (!text) return '';
  let out = text.replace(REACTION_TAG_RE, '');

  const lower = out.toLowerCase();
  // Check for an unclosed `<devx-react>` tag at the end
  const openIdx = lower.lastIndexOf(REACTION_TAG_OPEN);
  if (openIdx >= 0) {
    const afterOpen = out.slice(openIdx);
    if (!/<\/devx-react>/i.test(afterOpen)) {
      return out.slice(0, openIdx).trimEnd();
    }
  }

  // Check if the very end of the text is a strict prefix of `<devx-react>`
  const maxCheck = Math.min(lower.length, REACTION_TAG_OPEN.length);
  for (let len = maxCheck; len >= 1; len--) {
    const tail = lower.slice(-len);
    if (REACTION_TAG_OPEN.startsWith(tail)) {
      return out.slice(0, -len);
    }
  }

  return out;
}
