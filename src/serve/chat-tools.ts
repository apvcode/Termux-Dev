import { execFile } from 'child_process';
import { runShell } from '../tools/bash.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ToolDefinition } from '../core/types.js';
import { fetchUrlTool } from '../tools/web.js';
import type { ChatStore } from './chat-store.js';
import type { NotebookStore } from './notebook-store.js';
import type { PersonalStore } from './personal-store.js';
import { buildStudyTodayText, getGuideTopicText } from './system-prompt.js';
import {
  generateImageToLibrary,
  ImageGenSettings,
  ImageJobStore,
  isImageGenConfigured,
  readImageGenSettingsFromCfg,
  resolveLatestChatAttachedImages,
  resolveSourceImagesForChat,
  resolveTurnAttachedImages,
} from './image-gen.js';
import { buildDocTools, executeDocTool } from './doc-tools.js';
import {
  COMPUTER_USE_VISION_TOOLS,
  COMPUTER_USE_VISION_TOOL_NAMES,
  executeComputerUseTool,
  getComputerUseBridge,
  isComputerUseVisionAvailable,
} from '../tools/computer-use.js';
import { isWorkspaceStudioAvailable } from '../tools/workspace-studio.js';
import type { PhoneBridge } from '../remote/phone-bridge.js';

export interface ChatToolContext {
  chatId: string;
  messageId?: string;
  userMessageId?: string;
  spaceId: string | null;
  spaceKind: string | null;
  terminalEnabled?: boolean;
  chatStore: ChatStore;
  notebookStore?: NotebookStore;
  personalStore?: PersonalStore;
  imageJobStore?: ImageJobStore;
  imageGenSettings?: ImageGenSettings;
  phoneBridge?: PhoneBridge;
  onGeneratedImageBlock?: (blockMarkdown: string) => void;
  onGeneratedFileBlock?: (blockMarkdown: string) => void;
  attachImage?: (image: { path: string; dataUrl: string }) => void;
  signal?: AbortSignal;
  alreadyLoadedSkills?: Set<string>;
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
        name: 'library_use',
        description: 'Make a file from the user library available in this conversation or notebook.',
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
      {
        name: 'skill_install',
        description: 'Install or update a reusable user skill so it is available across Chat, Agent, CLI, and synced devices.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Skill name.' },
            description: { type: 'string', description: 'Short description of when to use this skill.' },
            instructions: { type: 'string', description: 'Full Markdown instructions for the skill.' },
          },
          required: ['name', 'instructions'],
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
    {
      name: 'search_chat_history',
      description:
        'Search or read earlier messages from THIS chat that were compacted out of your active context window (works across multiple compactions). ' +
        "Use 'query' to search by keywords/phrases, 'from' to read sequentially from message #n, or neither for an overview.",
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          from: { type: 'number' },
          count: { type: 'number' },
          limit: { type: 'number' },
        },
      },
    },
  );

  if (ctx.terminalEnabled !== false) {
    defs.push(
      {
        name: 'run_terminal',
        description:
          'Run a shell command or Python snippet inside this chat sandbox workspace. All files attached to this conversation are automatically placed in ./uploads/ inside the working directory. Any output file you create can be sent to the user as a card with attach_file.' +
          (process.platform === 'win32'
            ? " On Windows this runs in PowerShell: use ';' instead of '&&'/'||', no 2>/dev/null or heredocs, and use 'curl.exe' instead of 'curl'."
            : ''),
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: process.platform === 'win32' ? 'PowerShell command (e.g. python -c "...")' : 'Shell command (e.g. python3 -c "...")' },
          },
          required: ['command'],
        },
      },
      {
        name: 'attach_file',
        description:
          'Hand a file from the chat sandbox working directory (or an absolute path) to the user as an interactive file card in the chat.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path relative to the sandbox working directory (or absolute path).' },
            title: { type: 'string', description: 'Optional display filename with extension.' },
          },
          required: ['path'],
        },
      },
    );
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
        name: 'source_edit',
        description: 'Rename or update the text of an existing text/note source in the current notebook.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Exact source name or 1-based index from the list of sources.' },
            title: { type: 'string', description: 'Optional new title.' },
            text: { type: 'string', description: 'Optional new text content.' },
          },
          required: ['name'],
        },
      },
      {
        name: 'source_remove',
        description: 'Remove a source from the current notebook.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Exact source name or 1-based index from the list of sources.' },
          },
          required: ['name'],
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
      {
        name: 'study_exam',
        description: 'Record an exam result and create due flashcards for any mistakes.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            correct: { type: 'number' },
            total: { type: 'number' },
            mistakes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  answer: { type: 'string' },
                  topic: { type: 'string' },
                },
                required: ['question', 'answer'],
              },
            },
          },
          required: ['correct', 'total'],
        },
      },
    );
  }

  if (ctx.phoneBridge) {
    const r = ctx.phoneBridge.checkReachability();
    if (r.pcMessagesEnabled || r.pcCallsEnabled) {
      defs.push(
        {
          name: 'phone_check',
          description: "Checks whether the user's paired phone is reachable and allows messages or voice calls from the PC agent.",
          parameters: {
            type: 'object',
            properties: { did: { type: 'string', description: 'Optional specific phone DID' } },
          },
        },
        {
          name: 'phone_message',
          description: "Sends a notification message to the user's paired phone with optional inline reply.",
          parameters: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'Message text for the phone notification' },
              priority: { type: 'string', enum: ['normal', 'high'] },
              replyHint: { type: 'string' },
              waitForReplySec: { type: 'number' },
              did: { type: 'string' },
            },
            required: ['text'],
          },
        },
        {
          name: 'phone_call',
          description: "Calls the user's paired phone with PC-synthesized TTS audio. Write short natural spoken sentences without markdown or code.",
          parameters: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'Spoken text for the call' },
              reason: { type: 'string', description: 'Short call summary shown on the incoming call screen' },
              callId: { type: 'string', description: 'Active callId to continue an ongoing call' },
              endAfter: { type: 'boolean', description: 'Hang up after playing this turn' },
              did: { type: 'string' },
            },
            required: ['text'],
          },
        },
        {
          name: 'phone_call_end',
          description: 'Ends the active agent phone call.',
          parameters: {
            type: 'object',
            properties: {
              callId: { type: 'string' },
              reason: { type: 'string' },
            },
          },
        },
      );
    }
  }

  if (!ctx.spaceId && ctx.notebookStore) {
    defs.push({
      name: 'space_create',
      description: 'Create a new study notebook, ideas notebook, or project and move this chat into it.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['study', 'notebook', 'project'] },
          name: { type: 'string' },
          description: { type: 'string' },
          goal: { type: 'string' },
          icon: { type: 'string' },
          color: { type: 'string' },
        },
        required: ['kind', 'name'],
      },
    });
  }

  if (ctx.imageGenSettings && isImageGenConfigured(ctx.imageGenSettings)) {
    defs.push({
      name: 'generate_image',
      description:
        'Generate a new image from a text prompt, or edit/modify one or more attached or previously created photos in full uncompressed resolution. Prompt MUST be in English.',
      parameters: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description:
              'Precise image generation or editing prompt in English. For edits, state clearly what in the reference photo stays unchanged and what to add or modify.',
          },
          source_images: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Optional filenames or artifact:<id> references of attached or previously generated photos to use for image-to-image editing.',
          },
          aspect_ratio: {
            type: 'string',
            enum: ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'],
            description: 'Desired aspect ratio (use "auto" when editing an input image to preserve proportions).',
          },
        },
        required: ['prompt'],
      },
    });
  }

  defs.push(...buildDocTools());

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

  if (isComputerUseVisionAvailable()) {
    defs.push(...COMPUTER_USE_VISION_TOOLS.map((t) => t.definition));
  }

  if (isWorkspaceStudioAvailable() && Boolean(getComputerUseBridge())) {
    defs.push({
      name: 'workspace_preview',
      description:
        'Capture a read-only screenshot of ONLY the DevX Desktop window (action: "capture") or zoom into a region from the latest preview (action: "zoom") to visually inspect themes, SVG wallpapers, and custom widgets. Available in Chat mode even when full-screen vision is disabled. Never captures other apps or controls the mouse/keyboard.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['capture', 'zoom'],
            description: '"capture" takes a fresh screenshot of the DevX Desktop window; "zoom" crops a high-res region from the latest capture.',
          },
          maxDim: {
            type: 'number',
            description: 'Max image edge in px for "capture" (default 1280).',
          },
          png: {
            type: 'boolean',
            description: 'Use crisp lossless PNG mode (good for inspecting SVG/pixel art details).',
          },
          grid: {
            type: 'boolean',
            description: 'Overlay a coordinate grid to make picking zoom coordinates easy.',
          },
          x1: { type: 'number', description: 'Left X coordinate in image px (for action: "zoom").' },
          y1: { type: 'number', description: 'Top Y coordinate in image px (for action: "zoom").' },
          x2: { type: 'number', description: 'Right X coordinate in image px (for action: "zoom").' },
          y2: { type: 'number', description: 'Bottom Y coordinate in image px (for action: "zoom").' },
        },
        required: ['action'],
      },
    });
  }

  return defs;
}

export async function executeChatTool(
  name: string,
  args: any,
  ctx: ChatToolContext,
): Promise<string | null> {
  const nbStore = ctx.notebookStore;
  const pStore = ctx.personalStore;

  if (name === 'workspace_preview') {
    const action = String(args?.action || 'capture');
    if (action === 'zoom') {
      const res = await executeComputerUseTool(
        'computer_zoom',
        {
          x1: Number(args?.x1),
          y1: Number(args?.y1),
          x2: Number(args?.x2),
          y2: Number(args?.y2),
        },
        { allowControl: false },
      );
      if (res.images && ctx.attachImage) {
        for (const img of res.images) ctx.attachImage(img);
      }
      return res.text;
    }

    // Resolve the DevX Desktop window itself so we never capture unrelated apps.
    let targetWindow = 'DevX Desktop';
    const bridge = getComputerUseBridge();
    if (bridge) {
      try {
        const res = await bridge.call('list_windows', {}, { timeoutMs: 8000 });
        const wins: Array<{ title?: string; app?: string; isSelf?: boolean }> = Array.isArray(res?.windows)
          ? res.windows
          : [];
        const selfWin = wins.find((w) => w.isSelf) || wins.find((w) => /devx/i.test(w.title || '') || /devx/i.test(w.app || ''));
        if (selfWin?.title) targetWindow = selfWin.title;
      } catch {}
    }

    const res = await executeComputerUseTool(
      'computer_screenshot',
      {
        window: targetWindow,
        maxDim: typeof args?.maxDim === 'number' ? args.maxDim : 1280,
        png: args?.png === true,
        grid: args?.grid === true,
        cursor: false,
      },
      { allowControl: false },
    );
    if (res.images && ctx.attachImage) {
      for (const img of res.images) ctx.attachImage(img);
    }
    return res.text;
  }

  if (COMPUTER_USE_VISION_TOOL_NAMES.has(name)) {
    const res = await executeComputerUseTool(name, args, { allowControl: false });
    if (res.images && ctx.attachImage) {
      for (const img of res.images) {
        ctx.attachImage(img);
      }
    }
    return res.text;
  }

  if (name === 'guide') {
    return getGuideTopicText(String(args?.topic ?? ''));
  }

  if (name === 'generate_image') {
    const prompt = String(args?.prompt ?? '').trim();
    if (!prompt) throw new Error('prompt is required (in English).');
    const settings = ctx.imageGenSettings ?? readImageGenSettingsFromCfg();
    if (!isImageGenConfigured(settings)) {
      return 'Image generation is disabled or no provider/model is configured.';
    }
    const jobStore = ctx.imageJobStore ?? new ImageJobStore(path.dirname(ctx.chatStore.blobsDir));
    const rawRefs: string[] = Array.isArray(args?.source_images)
      ? args.source_images.map(String)
      : typeof args?.source_images === 'string' && args.source_images.trim()
        ? [args.source_images.trim()]
        : [];
    let sourceImages = resolveSourceImagesForChat({
      refs: rawRefs,
      chatId: ctx.chatId,
      chatStore: ctx.chatStore,
      personalStore: pStore,
    });
    if (rawRefs.length > 0 && sourceImages.length === 0) {
      sourceImages = resolveTurnAttachedImages({
        chatId: ctx.chatId,
        userMessageId: ctx.userMessageId,
        chatStore: ctx.chatStore,
      });
      if (sourceImages.length === 0) {
        sourceImages = resolveLatestChatAttachedImages({
          chatId: ctx.chatId,
          chatStore: ctx.chatStore,
        });
      }
      if (sourceImages.length === 0) {
        throw new Error(`Could not find attached or library image matching: ${rawRefs.join(', ')}`);
      }
    } else if (rawRefs.length === 0 && args?.ignore_attached_images !== true) {
      const turnImages = resolveTurnAttachedImages({
        chatId: ctx.chatId,
        userMessageId: ctx.userMessageId,
        chatStore: ctx.chatStore,
      });
      if (turnImages.length > 0) {
        sourceImages = turnImages;
      }
    }
    const aspectRatio = typeof args?.aspect_ratio === 'string' ? args.aspect_ratio : 'auto';
    const result = await generateImageToLibrary({
      prompt,
      aspectRatio,
      sourceImages,
      chatId: ctx.chatId,
      messageId: ctx.messageId || '',
      jobStore,
      chatStore: ctx.chatStore,
      personalStore: pStore,
      broadcast: ctx.broadcast,
      signal: ctx.signal,
      settings,
    });

    if (result.pendingDownload) {
      const pendingBlock = `\`\`\`devx-image\n${JSON.stringify({
        jobId: result.job.id,
        status: 'pending_download',
        model: result.job.model,
      })}\n\`\`\``;
      ctx.onGeneratedImageBlock?.(pendingBlock);
      return `The image was generated by "${result.job.model}" (jobId=${result.job.id}), but downloading the result failed due to a network interruption. A recovery card has been saved in the message so the user can retry downloading without regenerating.`;
    }

    const imgBlock = `\`\`\`devx-image\n${JSON.stringify({
      src: `artifact:${result.artifactId}`,
      jobId: result.job.id,
      model: result.job.model,
      width: result.job.width,
      height: result.job.height,
    })}\n\`\`\``;
    ctx.onGeneratedImageBlock?.(imgBlock);
    return `Image generated (${result.job.width}x${result.job.height}) with ${result.job.model} and ALREADY displayed to the user + saved to Library as artifact:${result.artifactId}. Do not insert another devx-image or image link for it; give a brief helpful reply.`;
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

  if (name === 'library_use' && pStore) {
    const reqId = typeof args?.id === 'string' ? args.id.trim() : '';
    const reqName = typeof args?.name === 'string' ? args.name.trim().toLowerCase() : '';
    const all = pStore.listLibrary();
    const entry = reqId
      ? all.find((f) => f.id === reqId)
      : reqName
        ? all.find((f) => f.name.toLowerCase() === reqName || f.name.toLowerCase().includes(reqName))
        : undefined;
    if (!entry) return 'Library file not found.';
    if (nbStore && ctx.spaceId && (ctx.spaceKind === 'study' || ctx.spaceKind === 'ideas' || ctx.spaceKind === 'notebook')) {
      const existing = nbStore.listSources(ctx.spaceId).find((s) => s.title === entry.name || (entry.blobHash && s.blobHash === entry.blobHash));
      if (existing) {
        if (!existing.enabled) nbStore.toggleSource(ctx.spaceId, existing.id, true);
        ctx.broadcast({ e: 'notebook.updated', notebookId: ctx.spaceId });
        return `"${entry.name}" is already in this notebook.`;
      }
      let textContent = '';
      if (entry.blobHash) {
        const buf = ctx.chatStore.readBlob(entry.blobHash);
        if (buf && (entry.kind === 'text' || entry.kind === 'code')) textContent = buf.toString('utf8');
      }
      const kindMap: Record<string, 'text' | 'web' | 'file' | 'image' | 'pdf' | 'video'> = {
        image: 'image',
        pdf: 'pdf',
        video: 'video',
        site: 'web',
        text: 'text',
        code: 'text',
      };
      nbStore.addSource(ctx.spaceId, {
        kind: kindMap[entry.kind] ?? 'file',
        title: entry.name,
        mime: entry.mime,
        url: entry.url ?? undefined,
        blobHash: entry.blobHash ?? undefined,
        text: textContent || undefined,
      });
      ctx.broadcast({ e: 'notebook.updated', notebookId: ctx.spaceId });
      return `Added "${entry.name}" from the library to this notebook.`;
    }
    return `Library file "${entry.name}" is ready to read with library_read (id=${entry.id}).`;
  }

  if (name === 'space_create' && nbStore && !ctx.spaceId) {
    const rawKind = String(args?.kind ?? 'notebook').trim().toLowerCase();
    const spaceName = String(args?.name ?? '').trim();
    if (!spaceName) return 'Name is required.';
    const description = typeof args?.description === 'string' ? args.description.trim() : '';
    const goal = typeof args?.goal === 'string' ? args.goal.trim() : '';
    const look = {
      icon: typeof args?.icon === 'string' && args.icon.trim() ? args.icon.trim() : 'notebook',
      color: typeof args?.color === 'string' && args.color.trim() ? args.color.trim() : 'blue',
    };
    if (rawKind === 'project') {
      const proj = ctx.chatStore.createProject({ name: spaceName, description, look });
      ctx.chatStore.updateChat(ctx.chatId, { spaceKind: 'project', spaceId: proj.id, spaceName: proj.name });
      ctx.broadcast({ e: 'project.list.updated' });
      ctx.broadcast({ e: 'chat.updated', chatId: ctx.chatId });
      return `Created project "${proj.name}" and moved this chat into it.`;
    }
    const nbKind = rawKind === 'study' ? 'study' : 'ideas';
    const nb = nbStore.createNotebook({ kind: nbKind, name: spaceName, description, goal, look });
    ctx.chatStore.updateChat(ctx.chatId, { spaceKind: nbKind, spaceId: nb.id, spaceName: nb.name });
    ctx.broadcast({ e: 'notebook.list.updated' });
    ctx.broadcast({ e: 'chat.updated', chatId: ctx.chatId });
    return `Created ${nbKind === 'study' ? 'study notebook' : 'notebook'} "${nb.name}" and moved this chat into it.`;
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
          execFile('pdftotext', ['-layout', blobPath, '-'], { timeout: 10_000, maxBuffer: 512 * 1024, windowsHide: true }, (err, stdout) => {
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
    ctx.chatStore.recordLoadedSkill(ctx.chatId, sk.slug || sk.name);
    return `# ${sk.name}\n${sk.description}\n\n${sk.instructionsMarkdown}`;
  }

  if (name === 'skill_install' && pStore) {
    const skillName = String(args?.name ?? '').trim();
    const desc = String(args?.description ?? '').trim() || skillName;
    const instructions = String(args?.instructions ?? '').trim();
    if (!skillName || !instructions) {
      return 'Both "name" and "instructions" are required to install a skill.';
    }
    const created = pStore.createSkill({
      name: skillName,
      description: desc,
      instructionsMarkdown: instructions,
      scope: 'user',
      enabled: true,
    });
    return `Installed skill "${created.name}" (${created.slug}) across Chat, Agent, CLI, and Sync.`;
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

  if (name === 'search_chat_history') {
    const full = ctx.chatStore.getChatData(ctx.chatId);
    if (!full || !full.chat.summaryUpTo) {
      return 'This chat has not been compacted yet; all messages are already in your current context.';
    }
    const pathMsgs = ctx.chatStore.resolveActivePath(full.chat, full.messages);
    const cutIdx = pathMsgs.findIndex((m) => m.id === full.chat.summaryUpTo);
    if (cutIdx < 0) {
      return 'No pre-compaction messages found on the active branch.';
    }
    const pre = pathMsgs.slice(0, cutIdx + 1).filter((m) => m.role === 'user' || m.role === 'assistant');
    if (pre.length === 0) {
      return 'No pre-compaction messages found.';
    }

    if (args?.from !== undefined && Number.isFinite(Number(args.from))) {
      const from = Math.max(0, Math.floor(Number(args.from)) || 0);
      const count = Math.min(30, Math.max(1, Math.floor(Number(args?.count)) || 12));
      const lines: string[] = [];
      let total = 0;
      let lastIdx = from - 1;
      for (let i = from; i < pre.length && lines.length < count; i++) {
        const m = pre[i];
        const stepNote = m.steps?.length
          ? ` [steps: ${m.steps.map((s) => `${s.label}${s.detail ? ` (${s.detail})` : ''}`).join('; ')}]`
          : '';
        const text = (m.content || '').trim();
        const clipped = text.length > 1400 ? `${text.slice(0, 1400)}…` : text;
        const line = `#${i} ${m.role}: ${clipped}${stepNote}`;
        if (total + line.length > 13_000 && lines.length > 0) break;
        lines.push(line);
        total += line.length;
        lastIdx = i;
      }
      const more = lastIdx + 1 < pre.length ? ` More: from=${lastIdx + 1}.` : ' End of pre-compaction history.';
      return `Pre-compaction messages (${pre.length} total):\n${lines.join('\n')}\nShown #${from}-#${Math.max(lastIdx, from)}.${more}`;
    }

    const q = String(args?.query ?? '').trim();
    if (q) {
      const qLower = q.toLowerCase();
      const words = qLower.split(/\s+/).filter((w) => w.length >= 2).slice(0, 8);
      const limit = Math.min(20, Math.max(1, Math.floor(Number(args?.limit)) || 10));
      const hits: Array<{ idx: number; score: number; role: string; snippet: string }> = [];
      for (let i = 0; i < pre.length; i++) {
        const m = pre[i];
        const stepText = m.steps?.map((s) => `${s.label} ${s.detail || ''}`).join(' ') || '';
        const combined = `${m.content || ''} ${stepText}`.trim();
        if (!combined) continue;
        const lower = combined.toLowerCase();
        let score = lower.includes(qLower) ? 5 : 0;
        for (const w of words) {
          if (lower.includes(w)) score += 2;
        }
        if (score > 0) {
          const clean = combined.replace(/\s+/g, ' ').trim();
          const pos = lower.indexOf(qLower) >= 0 ? lower.indexOf(qLower) : words.reduce((p, w) => (p >= 0 ? p : lower.indexOf(w)), -1);
          const start = pos > 90 ? pos - 90 : 0;
          const end = Math.min(clean.length, start + 260);
          const snippet = `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
          hits.push({ idx: i, score, role: m.role, snippet });
        }
      }
      if (hits.length === 0) return `No pre-compaction messages match "${q}".`;
      hits.sort((a, b) => b.score - a.score || b.idx - a.idx);
      const top = hits.slice(0, limit);
      return (
        `${top.length} match(es) for "${q}" in pre-compaction history:\n` +
        top.map((h) => `#${h.idx} ${h.role}: ${h.snippet}\n  read around: from=${Math.max(0, h.idx - 2)}, count=10`).join('\n')
      );
    }

    const compactions = Array.isArray(full.chat.compactions) && full.chat.compactions.length > 0
      ? full.chat.compactions
      : [{ upToMessageId: full.chat.summaryUpTo, summary: full.chat.summary || '', count: pre.length }];
    return (
      `Pre-compaction history: ${pre.length} messages (#0–#${pre.length - 1}) across ${compactions.length} compaction(s).\n` +
      compactions
        .map((c, idx) => `- Compaction #${idx + 1}: "${(c.summary || '').replace(/\s+/g, ' ').trim().slice(0, 140)}"`)
        .join('\n') +
      `\nUse 'query' to search or 'from' to read messages.`
    );
  }

  if (name === 'run_terminal') {
    const command = String(args?.command ?? '').trim();
    if (!command) throw new Error('command is required');
    const sandboxDir = path.join(ctx.chatStore.devxDir, 'sandbox', ctx.chatId);
    fs.mkdirSync(sandboxDir, { recursive: true });
    // Materialize chat attachments into ./uploads/ so shell/Python scripts can read them directly
    try {
      const full = ctx.chatStore.getChatData(ctx.chatId);
      if (full?.attachments) {
        const uploadsDir = path.join(sandboxDir, 'uploads');
        fs.mkdirSync(uploadsDir, { recursive: true });
        const usedNames = new Set<string>();
        for (const att of Object.values(full.attachments)) {
          if (!att?.blobHash || att.mime === 'text/x-devx-quote') continue;
          const rawBase = path.basename(att.name || att.id || 'file')
            .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
            .replace(/[. ]+$/, '') || 'file';
          let targetName = rawBase;
          let suffix = 1;
          while (usedNames.has(targetName.toLowerCase())) {
            const ext = path.extname(rawBase);
            const stem = ext ? rawBase.slice(0, -ext.length) : rawBase;
            targetName = `${stem}_${suffix}${ext}`;
            suffix += 1;
          }
          usedNames.add(targetName.toLowerCase());
          const destPath = path.join(uploadsDir, targetName);
          const buf = ctx.chatStore.readBlob(att.blobHash);
          if (!buf) continue;
          try {
            const st = fs.statSync(destPath);
            if (st.size === buf.length) continue;
          } catch {
            // file does not exist yet
          }
          try {
            fs.writeFileSync(destPath, buf);
          } catch {
            // ignore individual attachment errors so others still materialize
          }
        }
      }
    } catch {
      // ignore sync errors
    }
    const res = await runShell(command, {
      cwd: sandboxDir,
      timeoutSeconds: 60,
      signal: ctx.signal,
    });
    const parts: string[] = [];
    if (res.output) parts.push(res.output);
    if (res.stopReason) parts.push(`Exit: ${res.stopReason}`);
    else if (res.code !== 0 && res.code !== null) parts.push(`Exit: code ${res.code}`);
    const out = parts.filter(Boolean).join('\n').slice(0, 16_000);
    return out || '(no output)';
  }

  if (name === 'attach_file') {
    const rawPath = String(args?.path ?? '').trim();
    if (!rawPath) throw new Error('path is required');
    const sandboxDir = path.join(ctx.chatStore.devxDir, 'sandbox', ctx.chatId);
    const resolved = path.resolve(sandboxDir, rawPath.replace(/^~(?=[\\/]|$)/, os.homedir()));
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      return `File not found: ${resolved}`;
    }
    const stat = fs.statSync(resolved);
    const MAX_ATTACH_BYTES = 5 * 1024 * 1024 * 1024;
    if (stat.size > MAX_ATTACH_BYTES) {
      return `File is too large (${(stat.size / 1073741824).toFixed(2)} GB; max 5 GB).`;
    }
    const displayName = path.basename(String(args?.title || resolved).trim() || path.basename(resolved));
    const ext = path.extname(displayName).toLowerCase().slice(1);
    const mimeMap: Record<string, string> = {
      pdf: 'application/pdf',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      svg: 'image/svg+xml',
      csv: 'text/csv',
      txt: 'text/plain',
      json: 'application/json',
      zip: 'application/zip',
    };
    const mime = mimeMap[ext] || 'application/octet-stream';
    if (pStore) {
      fs.mkdirSync(ctx.chatStore.blobsDir, { recursive: true, mode: 0o700 });
      const tmpCopy = path.join(ctx.chatStore.blobsDir, `.attach-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.tmp`);
      let item;
      try {
        await fs.promises.copyFile(resolved, tmpCopy);
        const saved = ctx.chatStore.saveBlobFromFile(tmpCopy);
        item = pStore.uploadLibraryFile({
          name: displayName,
          mime,
          blobHash: saved.hash,
        });
      } catch (err) {
        try { fs.rmSync(tmpCopy, { force: true }); } catch {}
        throw err;
      }
      ctx.onGeneratedFileBlock?.(`\`\`\`devx-file\n${item.id}\n\`\`\``);
      return `Attached "${displayName}" (artifact:${item.id}, ${stat.size} bytes) as a file card in the chat.`;
    }
    return `File is ready at ${resolved} (${stat.size} bytes).`;
  }

  const docToolResult = await executeDocTool(name, args, {
    chatId: ctx.chatId,
    messageId: ctx.messageId,
    spaceId: ctx.spaceId,
    chatStore: ctx.chatStore,
    personalStore: ctx.personalStore,
    onGeneratedFileBlock: ctx.onGeneratedFileBlock,
  });
  if (docToolResult !== null) {
    return docToolResult;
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

  if (name === 'source_edit') {
    const ref = String(args?.name ?? '').trim();
    const sources = nbStore.listSources(nbId);
    const num = Number(ref);
    const target =
      Number.isInteger(num) && num >= 1 && num <= sources.length
        ? sources[num - 1]
        : sources.find((s) => s.title.toLowerCase() === ref.toLowerCase()) ??
          sources.find((s) => s.title.toLowerCase().includes(ref.toLowerCase()));
    if (!target) return `Source "${ref}" not found.`;
    const updated = nbStore.updateSourceContent(nbId, target.id, {
      ...(args?.title !== undefined ? { title: String(args.title) } : {}),
      ...(args?.text !== undefined ? { text: String(args.text) } : {}),
    });
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    return `Updated source "${updated.title}".`;
  }

  if (name === 'source_remove') {
    const ref = String(args?.name ?? '').trim();
    const sources = nbStore.listSources(nbId);
    const num = Number(ref);
    const target =
      Number.isInteger(num) && num >= 1 && num <= sources.length
        ? sources[num - 1]
        : sources.find((s) => s.title.toLowerCase() === ref.toLowerCase()) ??
          sources.find((s) => s.title.toLowerCase().includes(ref.toLowerCase()));
    if (!target) return `Source "${ref}" not found.`;
    nbStore.deleteSource(nbId, target.id);
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    return `Removed source "${target.title}".`;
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
    return buildStudyTodayText({
      lessons: nb.lessons ?? [],
      deadline: nb.deadline,
      cards: nbStore.listCards(nbId),
      studyLog: nb.studyLog,
      lastExam: nb.lastExam,
    });
  }

  if (name === 'study_exam') {
    const total = Math.max(1, Math.round(Number(args?.total) || 1));
    const correct = Math.max(0, Math.min(total, Math.round(Number(args?.correct) || 0)));
    const title = String(args?.title ?? 'Exam').trim() || 'Exam';
    nbStore.updateNotebook(nbId, {
      lastExam: { title, correct, total, at: Date.now() },
    });
    const mistakes = Array.isArray(args?.mistakes) ? args.mistakes : [];
    const cardInputs = mistakes
      .map((m: any) => ({
        front: String(m?.question ?? '').trim(),
        back: String(m?.answer ?? '').trim(),
        topic: String(m?.topic ?? '').trim(),
      }))
      .filter((c: { front: string; back: string }) => c.front && c.back);
    const added = cardInputs.length ? nbStore.createCardsBatch(nbId, cardInputs) : [];
    nbStore.logStudyMinutes(nbId, 5);
    ctx.broadcast({ e: 'notebook.updated', notebookId: nbId });
    const pct = Math.round((correct / total) * 100);
    return `Recorded exam "${title}": ${correct} of ${total} (${pct}%). Created ${added.length} review card(s) from mistakes.`;
  }

  if (ctx.phoneBridge) {
    if (name === 'phone_check') {
      return JSON.stringify(ctx.phoneBridge.checkReachability(args?.did));
    }
    if (name === 'phone_message') {
      return JSON.stringify(await ctx.phoneBridge.sendMessage(ctx.chatId, args ?? {}));
    }
    if (name === 'phone_call') {
      return JSON.stringify(await ctx.phoneBridge.callPhone(ctx.chatId, args ?? {}));
    }
    if (name === 'phone_call_end') {
      return JSON.stringify(await ctx.phoneBridge.endCall(args?.callId, args?.reason || 'agent_done'));
    }
  }

  return null;
}
