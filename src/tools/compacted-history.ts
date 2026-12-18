import fs from 'fs/promises';
import path from 'path';
import { Tool, Message } from '../core/types.js';
import { CompactedSegment, SessionManager, sessionsDir } from '../core/session.js';
import { queryWords, wordsOf } from '../core/chat-search.js';

const DEFAULT_READ_COUNT = 12;
const MAX_READ_COUNT = 40;
const DEFAULT_SEARCH_LIMIT = 10;
const MAX_SEARCH_LIMIT = 25;
const MAX_OUTPUT_CHARS = 14000;

interface FlattenedEntry {
  globalIdx: number;
  compactionNum: number;
  msg: Message;
}

async function loadArchive(): Promise<CompactedSegment[]> {
  const mem = SessionManager.getActiveArchive();
  if (mem.length > 0) return mem;
  const activeId = SessionManager.activeId;
  if (!activeId) return [];
  try {
    const raw = await fs.readFile(path.join(sessionsDir(), `${activeId}.json`), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.compactedArchive) ? parsed.compactedArchive : [];
  } catch {
    return [];
  }
}

function flattenArchive(archive: CompactedSegment[]): FlattenedEntry[] {
  const out: FlattenedEntry[] = [];
  let globalIdx = 0;
  for (let sIdx = 0; sIdx < archive.length; sIdx++) {
    const seg = archive[sIdx];
    const msgs = Array.isArray(seg.messages) ? seg.messages : [];
    for (const msg of msgs) {
      out.push({ globalIdx, compactionNum: sIdx + 1, msg });
      globalIdx++;
    }
  }
  return out;
}

function formatMessageLine(entry: FlattenedEntry, includeToolOutput: boolean): string {
  const { globalIdx, compactionNum, msg } = entry;
  const tag = `#${globalIdx} [compaction #${compactionNum}]`;
  if (msg.role === 'tool') {
    const cap = includeToolOutput ? 1500 : 300;
    const body = (msg.content || '').replace(/\s+/g, ' ').trim();
    const cut = body.length > cap ? `${body.slice(0, cap)}…` : body;
    return `${tag} tool(${msg.name ?? '?'}): ${cut}`;
  }
  const text = (msg.content || '').split('\n\n--- Attached Files ---')[0].trim();
  const calls = msg.tool_calls?.length
    ? ` [actions: ${msg.tool_calls
        .map((c) => {
          const argStr = JSON.stringify(c.arguments ?? {});
          return `${c.name}(${argStr.length > 100 ? `${argStr.slice(0, 100)}…` : argStr})`;
        })
        .join(', ')}]`
    : '';
  const maxText = includeToolOutput ? 2400 : 1400;
  const clipped = text.length > maxText ? `${text.slice(0, maxText)}…` : text;
  if (!clipped && !calls) return `${tag} ${msg.role}: (empty)`;
  return `${tag} ${msg.role}: ${clipped}${calls}`;
}

function searchableTextFor(msg: Message): string {
  const parts: string[] = [];
  if (msg.content) parts.push(msg.content.split('\n\n--- Attached Files ---')[0]);
  if (msg.tool_calls?.length) {
    for (const c of msg.tool_calls) {
      parts.push(c.name);
      if (c.arguments) parts.push(JSON.stringify(c.arguments));
    }
  }
  if (msg.name) parts.push(msg.name);
  return parts.join(' ');
}

function makeSnippet(text: string, query: string, qs: string[]): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= 260) return clean;
  const lower = clean.toLowerCase();
  let pos = lower.indexOf(query.toLowerCase());
  if (pos < 0) {
    for (const q of qs) {
      const idx = lower.indexOf(q);
      if (idx >= 0) {
        pos = idx;
        break;
      }
    }
  }
  if (pos < 0) return `${clean.slice(0, 260)}…`;
  const start = Math.max(0, pos - 90);
  const end = Math.min(clean.length, pos + 180);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

/**
 * `search_session_history`: lets the agent search or read messages from the current chat
 * that were compacted out of the active context window (across one or multiple compactions).
 */
export const searchSessionHistoryTool: Tool = {
  name: 'search_session_history',
  definition: {
    name: 'search_session_history',
    description:
      'Search or read earlier messages from THIS chat that were compacted out of your active context window (works across multiple compactions). ' +
      'Covers what the user asked, your replies, and what tools/actions were run. ' +
      "With 'query': searches all pre-compaction messages by keywords or exact code/file/symbol substring. " +
      "With 'from': reads sequentially from global message index #n. " +
      'With neither: lists all compaction segments and their index ranges.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords or exact filename/symbol/phrase to search in pre-compaction messages' },
        from: { type: 'integer', description: 'Global archived message index #n to start reading from' },
        count: { type: 'integer', description: `How many messages to read when using 'from' (default ${DEFAULT_READ_COUNT}, max ${MAX_READ_COUNT})` },
        role: { type: 'string', enum: ['all', 'user', 'assistant', 'tool'], description: 'Optional role filter when searching' },
        limit: { type: 'integer', description: `Max search hits (default ${DEFAULT_SEARCH_LIMIT}, max ${MAX_SEARCH_LIMIT})` },
        include_tool_output: { type: 'boolean', description: 'Include longer tool outputs when reading (default false)' },
      },
    },
  },
  validateArgs(args: any) {
    if (args === null || typeof args !== 'object') throw new Error('arguments must be an object');
    if (args.query !== undefined && typeof args.query !== 'string') throw new Error('query must be a string');
    if (args.role !== undefined && !['all', 'user', 'assistant', 'tool'].includes(args.role)) {
      throw new Error('role must be one of all, user, assistant, tool');
    }
    for (const k of ['from', 'count', 'limit']) {
      if (args[k] !== undefined && !Number.isFinite(Number(args[k]))) throw new Error(`${k} must be a number`);
    }
  },
  async execute(args: any) {
    const archive = await loadArchive();
    if (archive.length === 0) {
      return 'This chat has not been compacted yet; all messages are already in your current context.';
    }
    const flat = flattenArchive(archive);
    if (flat.length === 0) {
      return 'No pre-compaction messages are archived.';
    }

    const includeToolOutput = args.include_tool_output === true;

    if (args.from !== undefined) {
      const from = Math.max(0, Math.floor(Number(args.from)) || 0);
      const count = Math.min(MAX_READ_COUNT, Math.max(1, Math.floor(Number(args.count)) || DEFAULT_READ_COUNT));
      const lines: string[] = [];
      let used = 0;
      let lastCompaction = -1;
      let lastIdx = from - 1;
      for (let i = from; i < flat.length && lines.length < count; i++) {
        const entry = flat[i];
        if (entry.compactionNum !== lastCompaction) {
          lastCompaction = entry.compactionNum;
          const seg = archive[entry.compactionNum - 1];
          const marker = `--- Compaction #${entry.compactionNum} (${seg.count} messages) ---`;
          lines.push(marker);
          used += marker.length;
        }
        const line = formatMessageLine(entry, includeToolOutput);
        if (used + line.length > MAX_OUTPUT_CHARS && lines.length > 1) break;
        lines.push(line);
        used += line.length;
        lastIdx = i;
      }
      const more = lastIdx + 1 < flat.length ? ` More: from=${lastIdx + 1}.` : ' That is the end of the archived history.';
      return `Archived messages (${flat.length} total across ${archive.length} compaction(s)):\n${lines.join('\n')}\nShown #${from}-#${Math.max(lastIdx, from)}.${more}`;
    }

    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (query) {
      const roleFilter = typeof args.role === 'string' && args.role !== 'all' ? args.role : null;
      const limit = Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.floor(Number(args.limit)) || DEFAULT_SEARCH_LIMIT));
      const qs = queryWords(query);
      const qLower = query.toLowerCase();

      const scored: Array<{ entry: FlattenedEntry; score: number; snippet: string }> = [];
      for (const entry of flat) {
        if (roleFilter && entry.msg.role !== roleFilter) continue;
        const text = searchableTextFor(entry.msg);
        if (!text.trim()) continue;
        const lower = text.toLowerCase();
        let score = 0;
        if (lower.includes(qLower)) score += 6;
        if (qs.length > 0) {
          const words = wordsOf(text.slice(0, 6000));
          for (const q of qs) {
            for (const w of words) {
              if (w === q) {
                score += 2;
                break;
              }
              if (w.length >= 4 && q.length >= 4 && w.startsWith(q.slice(0, Math.min(q.length, 5)))) {
                score += 1;
                break;
              }
            }
          }
        }
        if (score > 0) {
          scored.push({ entry, score, snippet: makeSnippet(text, query, qs) });
        }
      }

      if (scored.length === 0) {
        return `No pre-compaction messages match "${query}". Try other keywords or call without arguments to list all compactions.`;
      }

      scored.sort((a, b) => b.score - a.score || b.entry.globalIdx - a.entry.globalIdx);
      const top = scored.slice(0, limit);
      const body = top
        .map(
          (h) =>
            `#${h.entry.globalIdx} [compaction #${h.entry.compactionNum}] ${h.entry.msg.role}: ${h.snippet}\n  read around: from=${Math.max(0, h.entry.globalIdx - 2)}, count=10`,
        )
        .join('\n');
      return `${top.length} match(es) for "${query}" across ${archive.length} compaction(s):\n${body}`;
    }

    // Overview of all compaction segments
    let offset = 0;
    const summaryLines = archive.map((seg, idx) => {
      const len = Array.isArray(seg.messages) ? seg.messages.length : 0;
      const start = offset;
      const end = Math.max(start, offset + len - 1);
      offset += len;
      const preview = seg.summary.replace(/\s+/g, ' ').trim().slice(0, 140);
      return `- Compaction #${idx + 1}: #${start}–#${end} (${len} items) · "${preview}${seg.summary.length > 140 ? '…' : ''}"`;
    });
    return `Pre-compaction history (${flat.length} archived items across ${archive.length} compaction(s)):\n${summaryLines.join('\n')}\nUse 'query' to search or 'from' to read messages.`;
  },
};
