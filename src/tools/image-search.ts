/**
 * Free & API-backed image search for DevX CLI, Remote and Desktop.
 *
 * Never attempts to bypass CAPTCHAs: if a scraped search page shows a bot check,
 * it is skipped immediately and the chain falls through to official JSON APIs
 * (Wikimedia Commons, Wikipedia page images) or page-level image extraction.
 */
import { currentWebSearch, webSearchReady, type WebSearchSettings } from '../core/web-search.js';
import type { Tool } from '../core/types.js';
import { searchWeb } from './search-backends.js';

export interface ImageHit {
  imageUrl: string;
  sourceUrl: string;
  title: string;
  source: string;
  width?: number;
  height?: number;
  via: string;
}

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
const hasCyrillic = (s: string) => /[\u0400-\u04ff]/.test(s);

const isBlocked = (html: string) =>
  /anomaly(?:-modal|\.js)|id="challenge-form"|g-recaptcha|hcaptcha|cf-challenge|unusual traffic/i.test(html);

const NOISE_URL_RE =
  /(?:1x1|spacer|pixel|blank\.gif|transparent\.png|favicon|sprite|badge|emoji|twemoji|avatar|gravatar|tracking|analytics|doubleclick|googlesyndication|adservice|\.svg(?:[?#]|$)|\.ico(?:[?#]|$))/i;

const htmlEntities: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&nbsp;': ' ',
  '&#x2F;': '/',
};

function decodeHtml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      try {
        return String.fromCodePoint(parseInt(h, 16));
      } catch {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_, d) => {
      try {
        return String.fromCodePoint(Number(d));
      } catch {
        return '';
      }
    })
    .replace(/&(?:amp|lt|gt|quot|nbsp|#39|#x27|#x2F);/gi, (m) => htmlEntities[m.toLowerCase()] ?? m)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function hostOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function resolvePublicHttpUrl(raw: string, baseUrl: string): string | null {
  const trimmed = decodeHtml(raw).trim();
  if (!trimmed || /^data:|^blob:|^javascript:/i.test(trimmed)) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function attrValue(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

function isUsefulImageUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (NOISE_URL_RE.test(url)) return false;
  return true;
}

function parseSizeAttr(val: string | null): number | undefined {
  if (!val) return undefined;
  const n = parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Extracts prominent, clean photo URLs from an HTML page (OpenGraph, Twitter Card,
 * <figure>, and content <img> tags) resolved against `baseUrl`.
 */
export function extractPageImages(html: string, baseUrl: string, limit = 6): ImageHit[] {
  const source = hostOf(baseUrl) || 'web';
  const pageTitleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const pageTitle = pageTitleMatch ? decodeHtml(pageTitleMatch[1]).slice(0, 140) : source;
  const seen = new Set<string>();
  const hits: ImageHit[] = [];

  const push = (rawUrl: string | null, title: string | null, width?: number, height?: number) => {
    if (!rawUrl || hits.length >= limit) return;
    if (width !== undefined && width > 0 && width < 140) return;
    if (height !== undefined && height > 0 && height < 100) return;
    const url = resolvePublicHttpUrl(rawUrl, baseUrl);
    if (!url || !isUsefulImageUrl(url)) return;
    const key = url.split('#')[0];
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({
      imageUrl: url,
      sourceUrl: baseUrl,
      title: (title ? decodeHtml(title) : pageTitle).slice(0, 160) || source,
      source,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      via: 'page',
    });
  };

  // 1. OpenGraph & Twitter meta images (usually the best hero photo)
  for (const m of html.matchAll(/<meta\b([^>]+)>/gi)) {
    const tag = m[1];
    const prop = (attrValue(tag, 'property') ?? attrValue(tag, 'name') ?? '').toLowerCase();
    if (prop === 'og:image' || prop === 'og:image:secure_url' || prop === 'twitter:image' || prop === 'twitter:image:src') {
      push(attrValue(tag, 'content'), pageTitle);
    }
  }

  // 2. <figure> images (with figcaption if available)
  for (const m of html.matchAll(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi)) {
    const inner = m[1];
    const imgMatch = /<img\b([^>]+)>/i.exec(inner);
    if (!imgMatch) continue;
    const tag = imgMatch[1];
    const capMatch = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(inner);
    const caption = capMatch ? decodeHtml(capMatch[1]) : attrValue(tag, 'alt');
    const src = attrValue(tag, 'data-src') ?? attrValue(tag, 'data-lazy-src') ?? attrValue(tag, 'src');
    push(src, caption, parseSizeAttr(attrValue(tag, 'width')), parseSizeAttr(attrValue(tag, 'height')));
  }

  // 3. Regular <img> tags
  for (const m of html.matchAll(/<img\b([^>]+)>/gi)) {
    if (hits.length >= limit) break;
    const tag = m[1];
    const cls = (attrValue(tag, 'class') ?? '').toLowerCase();
    if (/\b(logo|icon|avatar|emoji|sprite|badge|flag)\b/.test(cls)) continue;
    const src =
      attrValue(tag, 'data-original') ??
      attrValue(tag, 'data-src') ??
      attrValue(tag, 'data-lazy-src') ??
      attrValue(tag, 'src');
    const alt = attrValue(tag, 'alt') ?? attrValue(tag, 'title');
    push(src, alt, parseSizeAttr(attrValue(tag, 'width')), parseSizeAttr(attrValue(tag, 'height')));
  }

  return hits;
}

/**
 * Parses Bing Images async HTML (`a.iusc` with `m` JSON attribute containing `murl`, `purl`, `t`).
 */
export function parseBingImages(html: string, limit = 10): ImageHit[] {
  if (isBlocked(html)) return [];
  const seen = new Set<string>();
  const hits: ImageHit[] = [];

  for (const m of html.matchAll(/<a\b[^>]*class="[^"]*\biusc\b[^"]*"[^>]*\bm="([^"]+)"[^>]*>/gi)) {
    const rawJson = decodeHtml(m[1]);
    try {
      const obj = JSON.parse(rawJson) as Record<string, any>;
      const imageUrl = String(obj.murl ?? '').trim();
      const sourceUrl = String(obj.purl ?? imageUrl).trim();
      const title = decodeHtml(String(obj.t ?? '')).slice(0, 160);
      if (!isUsefulImageUrl(imageUrl)) continue;
      if (seen.has(imageUrl)) continue;
      seen.add(imageUrl);
      hits.push({
        imageUrl,
        sourceUrl: /^https?:\/\//i.test(sourceUrl) ? sourceUrl : imageUrl,
        title: title || hostOf(sourceUrl) || 'Bing Images',
        source: hostOf(sourceUrl) || hostOf(imageUrl) || 'web',
        via: 'Bing Images',
      });
      if (hits.length >= limit) break;
    } catch {
      // skip malformed item
    }
  }
  return hits;
}

/**
 * Parses DuckDuckGo `i.js` JSON image results.
 */
export function parseDuckDuckGoImages(json: unknown, limit = 10): ImageHit[] {
  const results = (json as { results?: unknown })?.results;
  if (!Array.isArray(results)) return [];
  const seen = new Set<string>();
  const hits: ImageHit[] = [];
  for (const row of results) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, any>;
    const imageUrl = String(item.image ?? '').trim();
    if (!isUsefulImageUrl(imageUrl) || seen.has(imageUrl)) continue;
    seen.add(imageUrl);
    const sourceUrl = String(item.url ?? imageUrl).trim();
    const width = Number(item.width) || undefined;
    const height = Number(item.height) || undefined;
    hits.push({
      imageUrl,
      sourceUrl: /^https?:\/\//i.test(sourceUrl) ? sourceUrl : imageUrl,
      title: decodeHtml(String(item.title ?? '')).slice(0, 160) || hostOf(sourceUrl),
      source: String(item.source ?? '').trim() || hostOf(sourceUrl) || 'web',
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      via: 'DuckDuckGo Images',
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

/**
 * Parses Wikimedia Commons `generator=search&gsrnamespace=6&prop=imageinfo` response.
 */
export function parseWikimediaImages(json: unknown, limit = 10): ImageHit[] {
  const pages = (json as { query?: { pages?: Record<string, any> } })?.query?.pages;
  if (!pages || typeof pages !== 'object') return [];
  const hits: ImageHit[] = [];
  for (const page of Object.values(pages)) {
    const info = Array.isArray(page?.imageinfo) ? page.imageinfo[0] : null;
    if (!info) continue;
    const mime = String(info.mime ?? '').toLowerCase();
    if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') continue;
    const imageUrl = String(info.thumburl || info.url || '').trim();
    if (!isUsefulImageUrl(imageUrl)) continue;
    const rawTitle = String(page.title ?? '')
      .replace(/^File:/i, '')
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/_/g, ' ')
      .trim();
    const sourceUrl = String(info.descriptionurl || imageUrl).trim();
    hits.push({
      imageUrl,
      sourceUrl,
      title: rawTitle.slice(0, 160) || 'Wikimedia Commons',
      source: 'Wikimedia Commons',
      width: Number(info.thumbwidth || info.width) || undefined,
      height: Number(info.thumbheight || info.height) || undefined,
      via: 'Wikimedia Commons',
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

/**
 * Parses Wikipedia `generator=search&prop=pageimages|info` response.
 */
export function parseWikipediaImages(json: unknown, langSub: 'ru' | 'en', limit = 10): ImageHit[] {
  const pages = (json as { query?: { pages?: Record<string, any> } })?.query?.pages;
  if (!pages || typeof pages !== 'object') return [];
  const ordered = Object.values(pages).sort((a: any, b: any) => (a.index ?? 99) - (b.index ?? 99));
  const hits: ImageHit[] = [];
  for (const page of ordered) {
    const imageUrl = String(page?.thumbnail?.source || page?.original?.source || '').trim();
    if (!isUsefulImageUrl(imageUrl)) continue;
    const title = String(page?.title ?? '').trim();
    const sourceUrl =
      String(page?.fullurl ?? '').trim() ||
      `https://${langSub}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
    hits.push({
      imageUrl,
      sourceUrl,
      title: title.slice(0, 160) || 'Wikipedia',
      source: langSub === 'ru' ? 'Википедия' : 'Wikipedia',
      width: Number(page?.thumbnail?.width || page?.original?.width) || undefined,
      height: Number(page?.thumbnail?.height || page?.original?.height) || undefined,
      via: 'Wikipedia',
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

async function fetchText(url: string, lang: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': FIREFOX,
      'Accept-Language': lang,
      Accept: 'text/html,application/xhtml+xml,application/json',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.text();
}

async function fetchJson(url: string, headers: Record<string, string> = {}, init?: { method?: string; body?: unknown }): Promise<unknown> {
  const body = init?.body === undefined ? undefined : JSON.stringify(init.body);
  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    headers: {
      'User-Agent': FIREFOX,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}

async function askConfiguredImageProvider(query: string, limit: number, settings: WebSearchSettings): Promise<ImageHit[]> {
  if (!webSearchReady(settings)) return [];
  const key = settings.keys[settings.provider] ?? '';
  switch (settings.provider) {
    case 'serper': {
      const json: any = await fetchJson(
        'https://google.serper.dev/images',
        { 'X-API-KEY': key },
        { method: 'POST', body: { q: query, num: Math.min(limit * 2, 16) } },
      );
      const list = Array.isArray(json?.images) ? json.images : [];
      return list
        .map((it: any): ImageHit | null => {
          const imageUrl = String(it?.imageUrl ?? '').trim();
          if (!isUsefulImageUrl(imageUrl)) return null;
          const sourceUrl = String(it?.link ?? imageUrl).trim();
          return {
            imageUrl,
            sourceUrl,
            title: decodeHtml(String(it?.title ?? '')).slice(0, 160) || hostOf(sourceUrl),
            source: String(it?.source ?? '').trim() || hostOf(sourceUrl),
            width: Number(it?.imageWidth) || undefined,
            height: Number(it?.imageHeight) || undefined,
            via: 'Serper Images',
          };
        })
        .filter((x: ImageHit | null): x is ImageHit => Boolean(x))
        .slice(0, limit * 2);
    }
    case 'brave': {
      const json: any = await fetchJson(
        `https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(query)}&count=${Math.min(limit * 2, 16)}`,
        { 'X-Subscription-Token': key },
      );
      const list = Array.isArray(json?.results) ? json.results : [];
      return list
        .map((it: any): ImageHit | null => {
          const imageUrl = String(it?.properties?.url ?? it?.thumbnail?.src ?? '').trim();
          if (!isUsefulImageUrl(imageUrl)) return null;
          const sourceUrl = String(it?.url ?? imageUrl).trim();
          return {
            imageUrl,
            sourceUrl,
            title: decodeHtml(String(it?.title ?? '')).slice(0, 160) || hostOf(sourceUrl),
            source: String(it?.source ?? '').trim() || hostOf(sourceUrl),
            width: Number(it?.properties?.width) || undefined,
            height: Number(it?.properties?.height) || undefined,
            via: 'Brave Images',
          };
        })
        .filter((x: ImageHit | null): x is ImageHit => Boolean(x))
        .slice(0, limit * 2);
    }
    case 'tavily': {
      const json: any = await fetchJson(
        'https://api.tavily.com/search',
        { Authorization: `Bearer ${key}` },
        {
          method: 'POST',
          body: { query, max_results: 5, include_images: true, include_image_descriptions: true },
        },
      );
      const list = Array.isArray(json?.images) ? json.images : [];
      return list
        .map((it: any): ImageHit | null => {
          const imageUrl = typeof it === 'string' ? it.trim() : String(it?.url ?? '').trim();
          if (!isUsefulImageUrl(imageUrl)) return null;
          const title = typeof it === 'object' ? decodeHtml(String(it?.description ?? '')).slice(0, 160) : '';
          return {
            imageUrl,
            sourceUrl: imageUrl,
            title: title || hostOf(imageUrl),
            source: hostOf(imageUrl) || 'Tavily',
            via: 'Tavily Images',
          };
        })
        .filter((x: ImageHit | null): x is ImageHit => Boolean(x))
        .slice(0, limit * 2);
    }
    default:
      return [];
  }
}

async function askBingImages(query: string, limit: number): Promise<ImageHit[]> {
  const cyr = hasCyrillic(query);
  const lang = cyr ? 'ru-RU,ru;q=0.9,en;q=0.5' : 'en-US,en;q=0.9';
  const url = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=15&mmasync=1&setlang=${cyr ? 'ru' : 'en'}`;
  const html = await fetchText(url, lang);
  return parseBingImages(html, limit * 2);
}

async function askDuckDuckGoImages(query: string, limit: number): Promise<ImageHit[]> {
  const cyr = hasCyrillic(query);
  const lang = cyr ? 'ru-RU,ru;q=0.9,en;q=0.5' : 'en-US,en;q=0.9';
  const q = encodeURIComponent(query);
  const landing = await fetchText(`https://duckduckgo.com/?q=${q}&iax=images&ia=images`, lang);
  if (isBlocked(landing)) return [];
  const vqdMatch = /vqd=['"]?([\w-]+)/i.exec(landing);
  if (!vqdMatch) return [];
  const l = cyr ? 'ru-ru' : 'us-en';
  const json = await fetchJson(
    `https://duckduckgo.com/i.js?l=${l}&o=json&q=${q}&vqd=${encodeURIComponent(vqdMatch[1])}&f=,,,&p=1`,
    { Referer: 'https://duckduckgo.com/', 'Accept-Language': lang },
  );
  return parseDuckDuckGoImages(json, limit * 2);
}

async function askWikimediaImages(query: string, limit: number): Promise<ImageHit[]> {
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6' +
    `&gsrsearch=${encodeURIComponent(query)}&gsrlimit=10&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1200&format=json&origin=*`;
  const json = await fetchJson(url);
  return parseWikimediaImages(json, limit * 2);
}

async function askWikipediaImages(query: string, limit: number): Promise<ImageHit[]> {
  const langSub: 'ru' | 'en' = hasCyrillic(query) ? 'ru' : 'en';
  const url =
    `https://${langSub}.wikipedia.org/w/api.php?action=query&generator=search` +
    `&gsrsearch=${encodeURIComponent(query)}&gsrlimit=8&prop=pageimages|info&piprop=thumbnail|original&pithumbsize=1000&inprop=url&format=json`;
  const json = await fetchJson(url);
  return parseWikipediaImages(json, langSub, limit * 2);
}

async function validateSingleImageUrl(url: string): Promise<boolean> {
  if (/upload\.wikimedia\.org/i.test(url)) return true;
  const headers = { 'User-Agent': FIREFOX };
  try {
    const head = await fetch(url, { method: 'HEAD', headers, signal: AbortSignal.timeout(2500) });
    if (head.ok) {
      const ct = (head.headers.get('content-type') ?? '').toLowerCase();
      return ct.startsWith('image/') && !ct.includes('svg');
    }
    if (head.status === 405 || head.status === 403) {
      const get = await fetch(url, {
        method: 'GET',
        headers: { ...headers, Range: 'bytes=0-0' },
        signal: AbortSignal.timeout(2500),
      });
      try {
        await get.body?.cancel();
      } catch {}
      if (get.ok || get.status === 206) {
        const ct = (get.headers.get('content-type') ?? '').toLowerCase();
        return ct.startsWith('image/') && !ct.includes('svg');
      }
    }
    return false;
  } catch {
    return false;
  }
}

async function validateImageUrls(hits: ImageHit[], maxKeep: number): Promise<ImageHit[]> {
  if (hits.length === 0) return [];
  const checks = await Promise.all(hits.map((h) => validateSingleImageUrl(h.imageUrl)));
  const valid = hits.filter((_, i) => checks[i]);
  return (valid.length > 0 ? valid : hits).slice(0, maxKeep);
}

export async function searchImages(
  query: string,
  limit = 6,
  pageUrl?: string,
  settings: WebSearchSettings = currentWebSearch(),
): Promise<{ hits: ImageHit[]; via: string }> {
  const safeLimit = Math.max(1, Math.min(10, Math.floor(limit) || 6));

  if (pageUrl && pageUrl.trim()) {
    const { fetchPublic } = await import('./web.js');
    const normalized = /^https?:\/\//i.test(pageUrl.trim()) ? pageUrl.trim() : `https://${pageUrl.trim()}`;
    const res = await fetchPublic(normalized, { 'User-Agent': FIREFOX }, 10000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const extracted = extractPageImages(html, normalized, safeLimit * 2);
    const valid = await validateImageUrls(extracted, safeLimit);
    return { hits: valid, via: hostOf(normalized) || 'page' };
  }

  const attempts: Array<{ via: string; run: () => Promise<ImageHit[]> }> = [
    ...(webSearchReady(settings)
      ? [{ via: settings.provider, run: () => askConfiguredImageProvider(query, safeLimit, settings) }]
      : []),
    { via: 'Bing Images', run: () => askBingImages(query, safeLimit) },
    { via: 'DuckDuckGo Images', run: () => askDuckDuckGoImages(query, safeLimit) },
    { via: 'Wikimedia Commons', run: () => askWikimediaImages(query, safeLimit) },
    { via: 'Wikipedia', run: () => askWikipediaImages(query, safeLimit) },
  ];

  for (const attempt of attempts) {
    try {
      const raw = await attempt.run();
      if (raw.length === 0) continue;
      const valid = await validateImageUrls(raw, safeLimit);
      if (valid.length > 0) {
        return { hits: valid, via: valid[0].via || attempt.via };
      }
    } catch {
      // try next provider
    }
  }

  // Final fallback: search the web and extract images from the top 3 pages
  try {
    const webFound = await searchWeb(query, settings);
    if (webFound && webFound.hits.length > 0) {
      const { fetchPublic } = await import('./web.js');
      const pages = await Promise.all(
        webFound.hits.slice(0, 3).map(async (hit) => {
          try {
            const res = await fetchPublic(hit.link, { 'User-Agent': FIREFOX }, 6000);
            if (!res.ok) return [];
            const html = await res.text();
            return extractPageImages(html, hit.link, 3);
          } catch {
            return [];
          }
        }),
      );
      const merged = pages.flat();
      const valid = await validateImageUrls(merged, safeLimit);
      if (valid.length > 0) return { hits: valid, via: `${webFound.via} (pages)` };
    }
  } catch {
    // ignore
  }

  return { hits: [], via: 'none' };
}

export const imageSearchTool: Tool = {
  name: 'image_search',
  definition: {
    name: 'image_search',
    description:
      'Search the web for real photographs and pictures (or extract photos from a specific webpage URL). ' +
      'Returns direct image URLs with source links and titles so you can embed them cleanly in your answer using a ```devx-image block.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Short descriptive image search query (e.g. "Saturn rings NASA", "Eiffel Tower night"). Required unless url is provided.' },
        limit: { type: 'number', description: 'Maximum number of images to return (default 6, max 10).' },
        url: { type: 'string', description: 'Optional public webpage URL to extract images from directly.' },
      },
      required: ['query'],
    },
  },
  validateArgs(args: any) {
    if ((!args?.query || typeof args.query !== 'string' || !args.query.trim()) && (!args?.url || typeof args.url !== 'string')) {
      throw new Error('query or url is required');
    }
  },
  async execute(args: { query?: string; limit?: number; url?: string }) {
    try {
      const q = String(args.query ?? '').trim();
      const pageUrl = args.url ? String(args.url).trim() : undefined;
      const limit = typeof args.limit === 'number' ? args.limit : 6;
      const { hits, via } = await searchImages(q, limit, pageUrl);
      if (hits.length === 0) {
        return `No images found for "${pageUrl || q}". Try shorter or English keywords, or pass a specific webpage url.`;
      }
      const lines = hits.map((h, i) => {
        const size = h.width && h.height ? `\nSize: ${h.width}x${h.height}` : '';
        return `[${i + 1}] ${h.title}\nImage URL: ${h.imageUrl}\nSource: ${h.source} (${h.sourceUrl})${size}`;
      });
      return (
        `${lines.join('\n\n')}\n\n` +
        `Source: ${via} (${hits.length} images).\n` +
        `Embed chosen photo(s) using a \`\`\`devx-image block with {"src":"<Image URL>","caption":"...","sourceUrl":"<Source URL>","sourceTitle":"<Source>"} (or {"images":[...]} for multiple).`
      );
    } catch (err: any) {
      return `Image search failed: ${err?.message ?? err}`;
    }
  },
};
