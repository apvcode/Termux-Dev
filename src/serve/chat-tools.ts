import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { ToolDefinition } from '../core/types.js';
import { fetchUrlTool } from '../tools/web.js';
import type { ChatStore } from './chat-store.js';
import type { NotebookStore } from './notebook-store.js';
import type { PersonalStore } from './personal-store.js';
import { getGuideTopicText } from './system-prompt.js';

export interface ChatToolContext {
  chatId: string;
  spaceId: string | null;
  spaceKind: string | null;
  terminalEnabled?: boolean;
  chatStore: ChatStore;
  notebookStore?: NotebookStore;
  personalStore?: PersonalStore;
  broadcast: (event: any) => void;
}

export function buildChatTools(ctx: ChatToolContext): ToolDefinition[] {
  const defs: ToolDefinition[] = [];

  if (ctx.personalStore) {
    defs.push(
      {
        name: 'memory_save',
        description: 'Save a useful lasting fact about the user or project to memory.',
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'Fact to remember (up to 4000 chars)' },
            scope: { type: 'string', enum: ['person', 'project', 'notebook'] },
            valid_days: { type: 'number', description: 'Optional expiration in days' },
          },
          required: ['text'],
        },
      },
      {
        name: 'memory_update',
        description: 'Update an existing memory note by id.',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            text: { type: 'string' },
          },
          required: ['id', 'text'],
        },
      },
      {
        name: 'memory_delete',
        description: 'Delete a memory note by id, or "all" to clear notes.',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
          required: ['id'],
        },
      },
      {
        name: 'memory_list',
        description: 'List or search saved memory notes.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
          },
        },
      },
      {
        name: 'library_search',
        description: 'Search files and artifacts in the user library.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            limit: { type: 'number' },
          },
          required: ['query'],
        },
      },
      {
        name: 'library_read',
        description: 'Read a file from the user library by id or name.',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Library item id (from library_search)' },
            name: { type: 'string', description: 'Optional filename if id is unknown' },
          },
        },
      },
      {
        name: 'skill_read',
        description: 'Read full instructions markdown for an enabled skill by name or slug.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
          required: ['name'],
        },
      },
    );
  }

  defs.push(
    {
      name: 'search_chats',
      description: 'Search past conversations by keyword.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: { type: 'number' },
        },
        required: ['query'],
      },
    },
    {
      name: 'read_chat',
      description: 'Read recent messages from another chat by chat_id.',
      parameters: {
        type: 'object',
        properties: {
          chat_id: { type: 'string' },
          count: { type: 'number' },
        },
        required: ['chat_id'],
      },
    },
  );

  if (ctx.terminalEnabled !== false) {
    defs.push({
      name: 'run_terminal',
      description: 'Run a quick shell command or Python snippet inside the sandboxed app workspace folder.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command (e.g. python3 -c "...")' },
        },
        required: ['command'],
      },
    });
  }

  if (ctx.notebookStore && ctx.spaceId && (ctx.spaceKind === 'study' || ctx.spaceKind === 'ideas' || ctx.spaceKind === 'notebook')) {
    defs.push(
      {
        name: 'project_update',
        description: 'Update current notebook title, description, goal, deadline (YYYY-MM-DD or none), or instructions.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            goal: { type: 'string' },
            deadline: { type: 'string' },
            instructions: { type: 'string' },
          },
        },
      },
      {
        name: 'source_add_sites',
        description: 'Fetch URLs from the web and add them as sources in the current notebook.',
        parameters: {
          type: 'object',
          properties: {
            urls: { type: 'array', items: { type: 'string' } },
          },
          required: ['urls'],
        },
      },
      {
        name: 'source_add_text',
        description: 'Save a text note as a source in the current notebook.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            text: { type: 'string' },
          },
          required: ['title', 'text'],
        },
      },
      {
        name: 'sources_search',
        description: 'Search inside enabled sources of the current notebook.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            limit: { type: 'number' },
          },
          required: ['query'],
        },
      },
      {
        name: 'cheatsheet_update',
        description: 'Append or replace Markdown/LaTeX content in the notebook cheatsheet.',
        parameters: {
          type: 'object',
          properties: {
            mode: { type: 'string', enum: ['append', 'replace'] },
            content: { type: 'string' },
          },
          required: ['mode', 'content'],
        },
      },
      {
        name: 'study_graph',
        description: 'Update the notebook concept map (add/update concepts or add links).',
        parameters: {
          type: 'object',
          properties: {
            concepts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  note: { type: 'string' },
                },
                required: ['name'],
              },
            },
            links: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  from: { type: 'string' },
                  to: { type: 'string' },
                  label: { type: 'string' },
                },
                required: ['from', 'to'],
              },
            },
          },
        },
      },
      {
        name: 'study_plan',
        description: 'Set ordered study lessons plan (5-12 titles) and optional goal.',
        parameters: {
          type: 'object',
          properties: {
            lessons: { type: 'array', items: { type: 'string' } },
            goal: { type: 'string' },
          },
          required: ['lessons'],
        },
      },
      {
        name: 'study_progress',
        description: 'Update lesson status (todo/doing/done) by lesson index (1-based) or title.',
        parameters: {
          type: 'object',
          properties: {
            lesson: { type: 'string' },
            status: { type: 'string', enum: ['todo', 'doing', 'done'] },
            note: { type: 'string' },
          },
          required: ['lesson', 'status'],
        },
      },
      {
        name: 'cards_add',
        description: 'Add flashcards to the current notebook.',
        parameters: {
          type: 'object',
          properties: {
            cards: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  front: { type: 'string' },
                  back: { type: 'string' },
                  topic: { type: 'string' },
                },
                required: ['front', 'back'],
              },
            },
          },
          required: ['cards'],
        },
      },
      {
        name: 'cards_due',
        description: 'List due flashcards for review.',
        parameters: {
          type: 'object',
          properties: {
            limit: { type: 'number' },
          },
        },
      },
      {
        name: 'cards_review',
        description: 'Record SRS review rating for a flashcard.',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            result: { type: 'string', enum: ['again', 'hard', 'good', 'easy'] },
          },
          required: ['id', 'result'],
        },
      },
      {
        name: 'study_today',
        description: 'Get today study status: goal, deadline, lessons, due cards, streak.',
        parameters: { type: 'object', properties: {} },
      },
    );
  }

  defs.push({
    name: 'guide',
    description:
      'Get the exact format guide for rich answer blocks before using them: cards (forms/quizzes), pictures (svg/mermaid), study (column, given, numberline, element, morpheme, callout, steps, flashcard), or blocks (map, image, chart, timeline, compare, bars, collapse, quote, weather, timer, checklist, table, contact, link, apps, shop).',
    parameters: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          description: 'Topic name: cards | pictures | study | blocks',
        },
      },
      required: ['topic'],
    },
  });

  return defs;
}

export async function executeChatTool(
  name: string,
  args: any,
  ctx: ChatToolContext,
): Promise<string | null> {
  const nbStore = ctx.notebookStore;
  const pStore = ctx.personalStore;

  if (name === 'guide') {
    return getGuideTopicText(String(args?.topic ?? ''));
  }

  if (name === 'memory_save' && pStore) {
    const scope =
      args?.scope === 'project' || args?.scope === 'notebook'
        ? args.scope
        : ctx.spaceId
          ? 'project'
          : 'person';
    const expiresAt =
      typeof args?.valid_days === 'number' && args.valid_days > 0
        ? Date.now() + args.valid_days * 86_400_000
        : null;
    const note = pStore.createMemory({
      text: String(args?.text ?? ''),
      scope,
      spaceId: scope === 'person' ? null : ctx.spaceId,
      expiresAt,
    });
    ctx.broadcast({ e: 'memory.updated' });
    return `Saved memory note [${note.shortId}].`;
  }

  if (name === 'memory_update' && pStore) {
    const updated = pStore.updateMemory(String(args?.id ?? ''), { text: String(args?.text ?? '') });
    if (!updated) return 'Memory note not found.';
    ctx.broadcast({ e: 'memory.updated' });
    return `Updated memory note [${updated.shortId}].`;
  }

  if (name === 'memory_delete' && pStore) {
    if (String(args?.id) === 'all') {
      const n = pStore.clearMemoryNotes();
      ctx.broadcast({ e: 'memory.updated' });
      return `Cleared ${n} memory notes.`;
    }
    const ok = pStore.deleteMemory(String(args?.id ?? ''));
    if (ok) ctx.broadcast({ e: 'memory.updated' });
    return ok ? 'Deleted.' : 'Not found.';
  }

  if (name === 'memory_list' && pStore) {
    const notes = pStore.listMemory({ search: args?.query ? String(args.query) : undefined });
    if (!notes.length) return 'No saved memory notes.';
    return notes.map((n) => `[${n.id} / ${n.shortId}] (${n.scope}) ${n.text}`).join('\n');
  }

  if (name === 'library_search' && pStore) {
    const files = pStore
      .listLibrary({ search: String(args?.query ?? '') })
      .slice(0, Math.min(20, Number(args?.limit) || 10));
    if (!files.length) return 'No matching library files.';
    return files
      .map((f) => `- ${f.name} (${f.kind}, ${f.size} bytes, id=${f.id})${f.summary ? `: ${f.summary}` : ''}`)
      .join('\n');
  }

  if (name === 'library_read' && pStore) {
    const reqId = typeof args?.id === 'string' ? args.id.trim() : '';
    const reqName = typeof args?.name === 'string' ? args.name.trim().toLowerCase() : '';
    const all = pStore.listLibrary();
    const entry = reqId
      ? all.find((f) => f.id === reqId)
      : reqName
        ? all.find((f) => f.name.toLowerCase() === reqName || f.name.toLowerCase().includes(reqName))
        : undefined;
    if (!entry) return 'Library file not found.';
    try {
      const read = pStore.readLibraryFile({ id: entry.id });
      if (read.kind === 'text' && typeof read.text === 'string') {
        const truncated =
          read.text.length > 32_000
            ? `${read.text.slice(0, 32_000)}\n\n...[truncated ${read.text.length - 32_000} chars]`
            : read.text;
        return `File: ${entry.name} (${entry.mime}, ${entry.size} bytes)\n\n${truncated}`;
      }
      if (read.kind === 'image') {
        return `Image file: ${entry.name} (${read.mime}, ${read.size} bytes).`;
      }
      const blobPath = entry.blobHash ? path.join(ctx.chatStore.blobsDir, entry.blobHash) : '';
      if (entry.mime === 'application/pdf' || entry.name.toLowerCase().endsWith('.pdf')) {
        const extracted = await new Promise<string>((resolve) => {
          if (!blobPath || !fs.existsSync(blobPath)) {
            resolve('');
            return;
          }
          execFile('pdftotext', ['-layout', blobPath, '-'], { timeout: 10_000, maxBuffer: 512 * 1024 }, (err, stdout) => {
            resolve(!err && stdout ? stdout.trim() : '');
          });
        });
        if (extracted) {
          const text =
            extracted.length > 24_000
              ? `${extracted.slice(0, 24_000)}\n\n...[truncated ${extracted.length - 24_000} chars]`
              : extracted;
          return `PDF file: ${entry.name} (${entry.size} bytes)\n\n${text}`;
        }
      }
      return `Binary file: ${entry.name} (${read.mime}, ${read.size} bytes${blobPath ? `, path=${blobPath}` : ''}).${entry.summary ? ` Summary: ${entry.summary}` : ''}`;
    } catch (err: any) {
      return `Failed to read library file "${entry.name}": ${err?.message || 'error'}`;
    }
  }

  if (name === 'skill_read' && pStore) {
    const q = String(args?.name ?? '').trim().toLowerCase();
    const sk = pStore
      .listSkills()
      .find((s) => s.enabled && (s.name.toLowerCase() === q || s.slug.toLowerCase() === q));
    if (!sk) return `Skill "${args?.name}" not found or disabled.`;
    return `# ${sk.name}\n${sk.description}\n\n${sk.instructionsMarkdown}`;
  }

  if (name === 'search_chats') {
    const q = String(args?.query ?? '').trim();
    const hits = ctx.chatStore
      .listChats({ search: q, archived: false })
      .filter((c) => c.id !== ctx.chatId)
      .slice(0, Math.min(20, Number(args?.limit) || 8));
    if (!hits.length) return 'No matching chats found.';
    return hits.map((c) => `- ${c.title || 'Новый чат'} (id=${c.id})`).join('\n');
  }

  if (name === 'read_chat') {
    const full = ctx.chatStore.getChatData(String(args?.chat_id ?? ''));
    if (!full) return 'Chat not found.';
    const count = Math.min(25, Math.max(1, Number(args?.count) || 12));
    const slice = full.messages.filter((m) => !m.deletedAt).slice(-count);
    let out = `Chat: ${full.chat.title}\n\n`;
    for (const m of slice) {
      out += `[${m.role}]: ${m.content.slice(0, 1800)}\n\n`;
      if (out.length > 14_000) break;
    }
    return out.slice(0, 14_000);
  }

  if (name === 'run_terminal') {
    const command = String(args?.command ?? '').trim();
    if (!command) throw new Error('command is required');
    const sandboxDir = path.join(ctx.chatStore.devxDir, 'sandbox');
    fs.mkdirSync(sandboxDir, { recursive: true });
    return await new Promise<string>((resolve) => {
      execFile(
        '/bin/bash',
        ['-lc', command],
        { cwd: sandboxDir, timeout: 15_000, maxBuffer: 256 * 1024 },
        (err, stdout, stderr) => {
          const out = [stdout, stderr, err ? `Exit: ${err.message}` : '']
            .filter(Boolean)
            .join('\n')
            .slice(0, 16_000);
          resolve(out || '(no output)');
        },
      );
    });
  }

  if (!nbStore || !ctx.spaceId) return null;
  const nbId = ctx.spaceId;
  const nb = nbStore.getNotebook(nbId);
  if (!nb) return null;

  if (name === 'project_update') {
    const updated = nbStore.updateNotebook(nbId, {
      name: args?.title !== undefined ? String(args.title) : undefined,
      description: args?.description !== undefined ? String(args.description) : undefined,
      goal: args?.goal !== undefined ? String(args.goal) : undefined,
      deadline:
        args?.deadline !== undefined
          ? String(args.deadline).toLowerCase() === 'none'
            ? null
            : String(args.deadline)
          : undefined,
      instructions: args?.instructions !== undefined ? String(args.instructions) : undefined,
    });
    if (updated) {
      ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
      ctx.broadcast({ e: 'notebook.list.updated' });
    }
    return 'Notebook updated.';
  }

  if (name === 'source_add_sites') {
    const urls: string[] = Array.isArray(args?.urls) ? args.urls.slice(0, 10) : [];
    const added: string[] = [];
    for (const rawUrl of urls) {
      let u = String(rawUrl || '').trim();
      if (!u) continue;
      if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
      try {
        const text = await fetchUrlTool.execute({ url: u });
        const title = new URL(u).hostname;
        nbStore.addSource(nbId, { kind: 'web', title, text, mime: 'text/plain', url: u });
        added.push(u);
      } catch {}
    }
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    return added.length ? `Added ${added.length} web sources.` : 'Failed to fetch sites.';
  }

  if (name === 'source_add_text') {
    const s = nbStore.addSource(nbId, {
      kind: 'text',
      title: String(args?.title ?? 'Заметка'),
      text: String(args?.text ?? ''),
      mime: 'text/plain',
    });
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    return `Added source "${s.title}".`;
  }

  if (name === 'sources_search') {
    const q = String(args?.query ?? '').toLowerCase().trim();
    const limit = Math.min(12, Math.max(1, Number(args?.limit) || 6));
    const sources = nbStore.listSources(nbId).filter((s) => s.enabled);
    const hits: string[] = [];
    for (const s of sources) {
      const { text } = nbStore.readSourceText(nbId, s.id);
      const idx = text.toLowerCase().indexOf(q);
      if (s.title.toLowerCase().includes(q) || idx >= 0) {
        const start = Math.max(0, idx - 120);
        const excerpt = text.slice(start, start + 500).replace(/\s+/g, ' ');
        hits.push(`### ${s.title}\n${excerpt}`);
        if (hits.length >= limit) break;
      }
    }
    return hits.length ? hits.join('\n\n') : 'No matching passages in sources.';
  }

  if (name === 'cheatsheet_update') {
    const content = String(args?.content ?? '');
    const next =
      args?.mode === 'replace'
        ? content
        : `${nb.cheatsheet ? `${nb.cheatsheet.trim()}\n\n` : ''}${content}`;
    nbStore.updateNotebook(nbId, { cheatsheet: next });
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    return 'Cheatsheet updated.';
  }

  if (name === 'study_graph') {
    const cur = nbStore.getConceptMap(nbId);
    const concepts = [...cur.concepts];
    for (const c of Array.isArray(args?.concepts) ? args.concepts : []) {
      const cName = String(c?.name ?? '').trim();
      if (!cName) continue;
      const existing = concepts.find((x) => x.name.toLowerCase() === cName.toLowerCase());
      if (existing) {
        if (c?.note !== undefined) existing.note = String(c.note).trim();
      } else {
        concepts.push({
          id: `c-${Date.now().toString(36)}-${concepts.length}`,
          name: cName,
          note: String(c?.note ?? '').trim(),
        });
      }
    }
    const links = [...cur.links];
    for (const l of Array.isArray(args?.links) ? args.links : []) {
      const fromNode = concepts.find((x) => x.name.toLowerCase() === String(l?.from ?? '').toLowerCase());
      const toNode = concepts.find((x) => x.name.toLowerCase() === String(l?.to ?? '').toLowerCase());
      if (fromNode && toNode && fromNode.id !== toNode.id) {
        links.push({ fromId: fromNode.id, toId: toNode.id, label: String(l?.label ?? '').trim() });
      }
    }
    nbStore.saveConceptMap(nbId, concepts, links);
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    return `Concept map updated: ${concepts.length} concepts, ${links.length} links.`;
  }

  if (name === 'study_plan') {
    const prevByTitle = new Map((nb.lessons ?? []).map((l) => [l.title.toLowerCase(), l]));
    const titles: string[] = Array.isArray(args?.lessons) ? args.lessons.slice(0, 20) : [];
    const lessons = titles.map((raw, i) => {
      const title = String(raw).trim();
      const prev = prevByTitle.get(title.toLowerCase());
      return {
        id: prev?.id || `lesson-${i + 1}`,
        title,
        status: prev?.status || ('todo' as const),
        note: prev?.note,
      };
    });
    nbStore.updateNotebook(nbId, {
      lessons,
      goal: args?.goal !== undefined ? String(args.goal) : undefined,
    });
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    return `Saved study plan with ${lessons.length} lessons.`;
  }

  if (name === 'study_progress') {
    const lessons = [...(nb.lessons ?? [])];
    const query = String(args?.lesson ?? '').trim();
    const num = Number(query);
    const idx =
      Number.isInteger(num) && num >= 1 && num <= lessons.length
        ? num - 1
        : lessons.findIndex((l) => l.title.toLowerCase().includes(query.toLowerCase()));
    if (idx < 0) return 'Lesson not found.';
    const status = args?.status === 'done' || args?.status === 'doing' ? args.status : 'todo';
    lessons[idx] = {
      ...lessons[idx],
      status,
      ...(args?.note !== undefined ? { note: String(args.note) } : {}),
    };
    nbStore.updateNotebook(nbId, { lessons });
    if (status === 'done') nbStore.logStudyMinutes(nbId, 10);
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    return `Updated lesson "${lessons[idx].title}" -> ${status}.`;
  }

  if (name === 'cards_add') {
    const list = Array.isArray(args?.cards) ? args.cards : [];
    const added = nbStore.createCardsBatch(nbId, list);
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    return `Added ${added.length} flashcards.`;
  }

  if (name === 'cards_due') {
    const now = Date.now();
    const limit = Math.min(20, Math.max(1, Number(args?.limit) || 10));
    const due = nbStore
      .listCards(nbId)
      .filter((c) => c.srs.dueAt <= now)
      .sort((a, b) => a.srs.dueAt - b.srs.dueAt)
      .slice(0, limit);
    if (!due.length) return 'No flashcards due right now.';
    return due.map((c) => `[id=${c.id}] (${c.topic || 'Общее'}) Q: ${c.front} | A: ${c.back}`).join('\n');
  }

  if (name === 'cards_review') {
    const card = nbStore.reviewCard(nbId, String(args?.id ?? ''), args?.result);
    nbStore.logStudyMinutes(nbId, 2);
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    return `Reviewed card "${card.front}" (${args?.result}).`;
  }

  if (name === 'study_today') {
    const cards = nbStore.listCards(nbId);
    const dueCount = cards.filter((c) => c.srs.dueAt <= Date.now()).length;
    const lessons = nb.lessons ?? [];
    const done = lessons.filter((l) => l.status === 'done').length;
    const next = lessons.find((l) => l.status !== 'done')?.title ?? 'Все уроки завершены';
    return JSON.stringify({
      goal: nb.goal,
      deadline: nb.deadline ?? null,
      lessonsDone: done,
      lessonsTotal: lessons.length,
      nextLesson: next,
      dueCards: dueCount,
      totalCards: cards.length,
    });
  }

  return null;
}
