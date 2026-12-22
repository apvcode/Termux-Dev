import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { Tool } from './types.js';

// Looked up when used, not when the module loads: the memory belongs to the folder devx works in.
const memoryDir = (cwd?: string) => path.join(cwd || process.cwd(), '.devx');
const memoryFile = (cwd?: string) => path.join(memoryDir(cwd), 'memory.md');

export const MEMORY_PROMPT_MAX_CHARS = 12000;

const RULE_PATTERNS =
  /(^|[^a-zA-Z0-9а-яА-ЯёЁ_])(всегда|никогда|не используй|используй|использовать|предпочита|тире|дефис|стиль|формат|тон|отвечай|пиши|обращайся|правил|запрещ|обязательн|вместо|без\s+эмодзи|не\s+ставь|always|never|don't|do not|avoid|prefer|use\s|instead of|em-dash|em dash|hyphen|dash|style|format|tone|respond|reply|rule|must not|must use|no emoji)/i;

function isRuleLine(line: string): boolean {
  return RULE_PATTERNS.test(line);
}

/**
 * The memory for the system prompt: all of it when it fits within `max`.
 * When it exceeds `max`, explicit rules/preferences are prioritized first (up to 45% of budget),
 * then the newest remaining facts (facts are appended, so the end is the newest),
 * with a line stating how many were left out.
 */
export function memoryForPrompt(text: string, max: number = MEMORY_PROMPT_MAX_CHARS): { text: string; omitted: number } {
  if (text.length <= max) return { text, omitted: 0 };
  const lines = text.split('\n');
  const firstFact = lines.findIndex((l) => l.startsWith('•'));
  const header = firstFact === -1 ? [] : lines.slice(0, firstFact);
  const facts = (firstFact === -1 ? lines : lines.slice(firstFact)).filter((l) => l.trim().length > 0);
  const note = (n: number) => `(${n} older facts left out: /memory shows all of them)`;
  const headerUsed = header.join('\n').length + note(facts.length).length + 2;
  const keptIndices = new Set<number>();
  let used = headerUsed;

  // Tier 1: Keep explicit rules/preferences first so they are never evicted by newer facts.
  const ruleBudget = Math.max(0, Math.floor((max - headerUsed) * 0.45));
  let ruleUsed = 0;
  for (let i = 0; i < facts.length; i++) {
    const line = facts[i];
    if (!isRuleLine(line)) continue;
    const cost = line.length + 1;
    if (ruleUsed + cost > ruleBudget && keptIndices.size > 0) continue;
    if (used + cost > max && keptIndices.size > 0) continue;
    keptIndices.add(i);
    used += cost;
    ruleUsed += cost;
  }

  // Tier 2: Fill remaining budget with newest facts first.
  for (let i = facts.length - 1; i >= 0; i--) {
    if (keptIndices.has(i)) continue;
    const cost = facts[i].length + 1;
    if (used + cost > max && keptIndices.size > 0) break;
    keptIndices.add(i);
    used += cost;
  }

  const kept = facts.filter((_, i) => keptIndices.has(i));
  const omitted = facts.length - kept.length;
  return { text: [...header, ...(omitted > 0 ? [note(omitted)] : []), ...kept].join('\n'), omitted };
}

export class MemoryManager {
  /** The `Project memory` switch of the settings: off means the bank is not put into the prompt. */
  public static enabled = true;

  public static async loadMemory(cwd?: string): Promise<string> {
    const file = memoryFile(cwd);
    if (!fsSync.existsSync(file)) {
      return '';
    }
    try {
      return await fs.readFile(file, 'utf8');
    } catch {
      return '';
    }
  }

  public static async addFact(fact: string, cwd?: string): Promise<void> {
    const dir = memoryDir(cwd);
    const file = memoryFile(cwd);
    if (!fsSync.existsSync(dir)) {
      await fs.mkdir(dir, { recursive: true });
    }

    let current = '';
    if (fsSync.existsSync(file)) {
      current = await fs.readFile(file, 'utf8');
    }

    const trimmedFact = fact.trim();
    if (!trimmedFact) return;

    if (!current.includes(trimmedFact)) {
      const entry = `• ${trimmedFact}\n`;
      if (!current) {
        current = `# Project Memory Bank\n\n## Established Rules & Architecture\n`;
      }
      current += entry;
      await fs.writeFile(file, current, 'utf8');
    }
  }

  public static async clearMemory(cwd?: string): Promise<void> {
    const file = memoryFile(cwd);
    if (fsSync.existsSync(file)) {
      await fs.unlink(file);
    }
  }

  public static isMemoryPresent(): boolean {
    return fsSync.existsSync(memoryFile());
  }
}

export const saveMemoryTool: Tool = {
  name: 'save_memory',
  definition: {
    name: 'save_memory',
    description: 'Save an important project fact, architectural decision, user preference, or coding guideline into long-term project memory (.devx/memory.md) so you will remember it in future sessions.',
    parameters: {
      type: 'object',
      properties: {
        fact: { type: 'string', description: 'The concise fact, decision, or preference to remember' }
      },
      required: ['fact']
    }
  },
  validateArgs(args: any) {
    if (!args.fact || typeof args.fact !== 'string') throw new Error('fact is required');
  },
  async execute(args: { fact: string }, _config?: any, context?: { cwd?: string }) {
    await MemoryManager.addFact(args.fact, context?.cwd);
    return `Saved to project memory: "${args.fact}"`;
  }
};
