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
    if (!nb) throw new Error('Notebook not found');

    const parts: string[] = [`Notebook: ${nb.name} (${nb.kind})`];
    if (nb.description) parts.push(`Description: ${nb.description}`);
    if (nb.goal) parts.push(`Goal: ${nb.goal}`);
    if (nb.instructions) parts.push(`Instructions: ${nb.instructions}`);
    const sourcesText = this.store.collectEnabledSourcesContext(notebookId, 28_000);
    if (sourcesText) parts.push(`Enabled Sources:\n${sourcesText}`);
    if (nb.cheatsheet.trim()) parts.push(`Cheatsheet:\n${nb.cheatsheet.trim().slice(0, 6000)}`);

    return { title: nb.name, material: parts.join('\n\n') };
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
