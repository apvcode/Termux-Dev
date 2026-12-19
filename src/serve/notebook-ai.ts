import { execFile } from 'child_process';
import { promisify } from 'util';
import type { LLMProvider } from '../core/types.js';
import { createProvider } from '../providers/index.js';
import { fetchUrlTool } from '../tools/web.js';
import { loadServeRuntimeConfig } from './chat-engine.js';
import {
  ConceptLink,
  ConceptMapRecord,
  ConceptNode,
  FlashcardRecord,
  NotebookStore,
  SourceRecord,
} from './notebook-store.js';

const execFileAsync = promisify(execFile);

export interface NotebookAIOptions {
  store: NotebookStore;
  loadConfig?: (provider?: string, model?: string) => any;
  providerFactory?: (config: any) => LLMProvider;
}

function extractJsonPayload(raw: string): any {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const arrStart = candidate.indexOf('[');
    const objStart = candidate.indexOf('{');
    const start =
      arrStart >= 0 && (objStart < 0 || arrStart < objStart) ? arrStart : objStart;
    if (start < 0) throw new Error('Model response did not contain JSON');
    const isArr = start === arrStart;
    const end = candidate.lastIndexOf(isArr ? ']' : '}');
    if (end <= start) throw new Error('Model response contained truncated JSON');
    return JSON.parse(candidate.slice(start, end + 1));
  }
}

export class NotebookAI {
  private store: NotebookStore;
  private loadConfig: (provider?: string, model?: string) => any;
  private providerFactory: (config: any) => LLMProvider;

  constructor(opts: NotebookAIOptions) {
    this.store = opts.store;
    this.loadConfig = opts.loadConfig ?? loadServeRuntimeConfig;
    this.providerFactory = opts.providerFactory ?? ((cfg) => createProvider(cfg, { light: true }));
  }

  async addWebSource(notebookId: string, url: string, title?: string): Promise<SourceRecord> {
    let normalized = String(url ?? '').trim();
    if (!normalized) throw new Error('URL is required');
    if (!normalized.startsWith('http://') && !normalized.startsWith('https://')) {
      normalized = `https://${normalized}`;
    }
    const fetchedText = await fetchUrlTool.execute({ url: normalized });
    const derivedTitle =
      (title && title.trim()) ||
      (() => {
        try {
          const u = new URL(normalized);
          return `${u.hostname}${u.pathname !== '/' ? u.pathname : ''}`.slice(0, 120);
        } catch {
          return normalized.slice(0, 120);
        }
      })();

    return this.store.addSource(notebookId, {
      kind: 'web',
      title: derivedTitle,
      text: fetchedText,
      mime: 'text/plain',
      url: normalized,
    });
  }

  private buildMaterialContext(notebookId: string): { title: string; material: string } {
    const nb = this.store.getNotebook(notebookId);
    const space = nb ? null : this.store.getSpaceMeta(notebookId);
    if (!nb && !space) throw new Error('Notebook not found');

    const title = nb?.name ?? space!.name;
    const kind = nb?.kind ?? space!.kind;
    const desc = nb?.description ?? space!.description;
    const goal = nb?.goal ?? '';
    const instructions = nb?.instructions ?? space!.instructions;
    const cheatsheet = nb?.cheatsheet ?? space!.cheatsheet;

    const parts: string[] = [`Space: ${title} (${kind})`];
    if (desc) parts.push(`Description: ${desc}`);
    if (goal) parts.push(`Goal: ${goal}`);
    if (instructions) parts.push(`Instructions: ${instructions}`);
    const sourcesText = this.store.collectEnabledSourcesContext(notebookId, 28_000);
    if (sourcesText) parts.push(`Enabled Sources:\n${sourcesText}`);
    if (cheatsheet.trim()) parts.push(`Cheatsheet:\n${cheatsheet.trim().slice(0, 6000)}`);

    return { title, material: parts.join('\n\n') };
  }

  async refreshSiteSource(spaceId: string, sourceId: string): Promise<SourceRecord> {
    const { source } = this.store.readSourceText(spaceId, sourceId);
    if (!source.url) throw new Error('Source has no URL');
    const fetchedText = await fetchUrlTool.execute({ url: source.url });
    return this.store.updateSourceContent(spaceId, sourceId, { text: fetchedText });
  }

  async summarizeSource(spaceId: string, sourceId: string): Promise<SourceRecord> {
    const space = this.store.getSpaceMeta(spaceId);
    const { source, text } = this.store.readSourceText(spaceId, sourceId);
    let sample = text.trim();
    if (source.kind === 'pdf' && source.blobHash) {
      const pdfFile = this.store.blobPath(source.blobHash);
      if (pdfFile) {
        try {
          const { stdout } = await execFileAsync('pdftotext', ['-f', '1', '-l', '4', pdfFile, '-'], {
            timeout: 10_000,
            maxBuffer: 512 * 1024,
            windowsHide: true,
          });
          if (stdout.trim()) sample = stdout.trim();
        } catch {}
      }
    }
    const snippet = sample.slice(0, 6000);
    const cfg = this.loadConfig(space?.defaultModel?.provider, space?.defaultModel?.model);
    const provider = this.providerFactory(cfg);
    const resp = await provider.chat({
      messages: [
        {
          role: 'system',
          content:
            'Write a crisp, factual 1-2 sentence summary (max 240 chars) describing what this source contains. Match the language of the source/title (Russian if unclear). No markdown or bullet points.',
        },
        {
          role: 'user',
          content: `Title: ${source.title}\nKind: ${source.kind}${source.url ? `\nURL: ${source.url}` : ''}\n\nExcerpt:\n${snippet}`,
        },
      ],
    });
    const summary = String(resp.content || '').trim().replace(/\s+/g, ' ').slice(0, 260);
    if (!summary) return source;
    return this.store.updateSourceSummary(spaceId, sourceId, summary);
  }

  async refreshSpaceSummary(spaceId: string, extraNotes: string[] = []): Promise<string> {
    const space = this.store.getSpaceMeta(spaceId);
    if (!space) throw new Error('Space not found');
    const { material } = this.buildMaterialContext(spaceId);
    const notesBlock = extraNotes.length > 0 ? `\n\nKnowledge Notes:\n${extraNotes.join('\n')}` : '';
    const cfg = this.loadConfig(space.defaultModel?.provider, space.defaultModel?.model);
    const provider = this.providerFactory(cfg);
    const resp = await provider.chat({
      messages: [
        {
          role: 'system',
          content:
            'Synthesize a concise overview (max 900 chars, plain Markdown) of this workspace/notebook: main goal, covered topics, key sources, and current focus. Use Russian if the content is in Russian, otherwise match content language.',
        },
        {
          role: 'user',
          content: `${material}${notesBlock}`,
        },
      ],
    });
    return String(resp.content || '').trim().slice(0, 1200);
  }

  async generateFlashcards(notebookId: string, count = 8): Promise<FlashcardRecord[]> {
    const nb = this.store.getNotebook(notebookId);
    if (!nb) throw new Error('Notebook not found');
    const targetCount = Math.max(1, Math.min(20, Math.round(Number(count) || 8)));
    const { material } = this.buildMaterialContext(notebookId);

    const cfg = this.loadConfig(nb.defaultModel?.provider, nb.defaultModel?.model);
    const provider = this.providerFactory(cfg);
    const resp = await provider.chat({
      messages: [
        {
          role: 'system',
          content:
            'You create concise study flashcards. Respond ONLY with a valid JSON array of objects, each having "front" (question/term, <=400 chars), "back" (clear answer, <=1200 chars), and "topic" (short tag, <=40 chars). No markdown outside JSON.',
        },
        {
          role: 'user',
          content: `Create ${targetCount} flashcards from this notebook material (use the same language as the material):\n\n${material}`,
        },
      ],
    });

    const parsed = extractJsonPayload(resp.content || '');
    const items: any[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.cards)
        ? parsed.cards
        : [];
    const normalized = items
      .map((item) => ({
        front: String(item?.front ?? '').trim(),
        back: String(item?.back ?? '').trim(),
        topic: String(item?.topic ?? '').trim(),
      }))
      .filter((c) => c.front && c.back);

    if (normalized.length === 0) {
      throw new Error('Model returned no valid flashcards');
    }
    return this.store.createCardsBatch(notebookId, normalized);
  }

  async generateConceptMap(notebookId: string): Promise<ConceptMapRecord> {
    const nb = this.store.getNotebook(notebookId);
    if (!nb) throw new Error('Notebook not found');
    const { material } = this.buildMaterialContext(notebookId);

    const cfg = this.loadConfig(nb.defaultModel?.provider, nb.defaultModel?.model);
    const provider = this.providerFactory(cfg);
    const resp = await provider.chat({
      messages: [
        {
          role: 'system',
          content:
            'You extract a concept map (knowledge graph). Respond ONLY with valid JSON: {"concepts":[{"id":"c1","name":"Short concept (<=50 chars)","note":"Concise explanation (<=300 chars)"}],"links":[{"fromId":"c1","toId":"c2","label":"relation (<=30 chars)"}]}. Keep between 4 and 18 key concepts.',
        },
        {
          role: 'user',
          content: `Build a concept map for this notebook material (match the material language):\n\n${material}`,
        },
      ],
    });

    const parsed = extractJsonPayload(resp.content || '');
    const rawConcepts = Array.isArray(parsed?.concepts) ? parsed.concepts : [];
    const rawLinks = Array.isArray(parsed?.links) ? parsed.links : [];

    const concepts: ConceptNode[] = rawConcepts.map((c: any, idx: number) => ({
      id: String(c?.id || `c${idx + 1}`).trim(),
      name: String(c?.name || '').trim(),
      note: String(c?.note || '').trim(),
    }));
    const links: ConceptLink[] = rawLinks.map((l: any) => ({
      fromId: String(l?.fromId || '').trim(),
      toId: String(l?.toId || '').trim(),
      label: String(l?.label || '').trim(),
    }));

    return this.store.saveConceptMap(notebookId, concepts, links);
  }
}
