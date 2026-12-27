/**
 * Web search without a key: DuckDuckGo's HTML page over GET (its POST endpoint answers a bot check most of the time),
 * Bing last of all, and two small JSON APIs (Stack Exchange, MDN) for when the scraped pages hand back junk.
 * Every answer from a scraped page is checked for relevance, so a page of unrelated links is not passed off as a result.
 *
 * A key for a search service (see core/web-search.ts) puts that service first. When it refuses, the free way takes
 * over, and the Source line of the tool names what actually answered.
 */
import { currentWebSearch, providerLabel, webSearchReady, type WebSearchSettings } from '../core/web-search.js';

export interface SearchHit { title: string; link: string; snippet: string; via?: string }

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const entities: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ', '&#x2F;': '/' };
function clean(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch { return ''; } })
    .replace(/&(?:amp|lt|gt|quot|nbsp);/g, (m) => entities[m] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

const hasCyrillic = (s: string) => /[Ѐ-ӿ]/.test(s);

async function get(url: string, init: { method?: string; body?: string; ua: string; lang: string; timeoutMs?: number }): Promise<string> {
  const res = await fetch(url, {
    method: init.method ?? 'GET',
    headers: {
      'User-Agent': init.ua,
      'Accept-Language': init.lang,
      Accept: 'text/html,application/xhtml+xml',
      ...(init.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: init.body,
    signal: AbortSignal.timeout(init.timeoutMs ?? 7000),
  });
  const text = await res.text();
  if (!res.ok && res.status !== 202) throw new Error(`status ${res.status}`);
  return text;
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { 'User-Agent': FIREFOX, Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}

const attr = (tag: string, name: string): string | undefined => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1];

export function parseDuckDuckGo(html: string): SearchHit[] {
  const hits: SearchHit[] = [];
  const snippets = [...html.matchAll(/<a\b[^>]*class="[^"]*result__snippet[^"]*"[^>]*>(.*?)<\/a>/gs)].map((m) => clean(m[1]));
  for (const m of html.matchAll(/<a\b([^>]*class="[^"]*result__a[^"]*"[^>]*)>(.*?)<\/a>/gs)) {
    let link = (attr(m[1], 'href') ?? '').replace(/&amp;/g, '&');
    const uddg = /[?&]uddg=([^&]+)/.exec(link)?.[1];
    if (uddg) link = decodeURIComponent(uddg);
    if (link.startsWith('//')) link = 'https:' + link;
    // Advertisements go through a click tracker.
    if (!/^https?:\/\//.test(link) || /duckduckgo\.com\/y\.js/.test(link)) continue;
    hits.push({ title: clean(m[2]), link, snippet: snippets[hits.length] ?? '' });
    if (hits.length >= 8) break;
  }
  return hits;
}

/** Bing hides the address in a redirect: u=a1 followed by the address in base64. */
function bingLink(href: string): string {
  const h = href.replace(/&amp;/g, '&');
  const u = /[?&]u=a1([^&]+)/.exec(h)?.[1];
  if (!u) return h;
  try {
    const decoded = Buffer.from(u.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    return /^https?:\/\//i.test(decoded) ? decoded : h;
  } catch {
    return h;
  }
}

export function parseDuckDuckGoLite(html: string): SearchHit[] {
  const hits: SearchHit[] = [];
  const snippets = [...html.matchAll(/<td\b[^>]*class=['"][^'"]*result-snippet[^'"]*['"][^>]*>(.*?)<\/td>/gs)].map((m) => clean(m[1]));
  for (const m of html.matchAll(/<a\b([^>]*class=['"][^'"]*result-link[^'"]*['"][^>]*)>(.*?)<\/a>/gs)) {
    let link = (attr(m[1], 'href') ?? '').replace(/&amp;/g, '&');
    const uddg = /[?&]uddg=([^&]+)/.exec(link)?.[1];
    if (uddg) link = decodeURIComponent(uddg);
    if (link.startsWith('//')) link = 'https:' + link;
    if (!/^https?:\/\//.test(link) || /duckduckgo\.com\/y\.js/.test(link)) continue;
    hits.push({ title: clean(m[2]), link, snippet: snippets[hits.length] ?? '' });
    if (hits.length >= 8) break;
  }
  return hits;
}

export function parseBing(html: string): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const block of html.split(/<li class="b_algo"/).slice(1)) {
    const a = /<h2[^>]*>\s*<a\b([^>]*)>(.*?)<\/a>/s.exec(block);
    if (!a) continue;
    const link = bingLink(attr(a[1], 'href') ?? '');
    if (!/^https?:\/\//.test(link)) continue;
    const snippet = /<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>(.*?)<\/p>/s.exec(block)?.[1] ?? /<div class="b_caption[^"]*"[^>]*>.*?<p[^>]*>(.*?)<\/p>/s.exec(block)?.[1] ?? '';
    hits.push({ title: clean(a[2]), link, snippet: clean(snippet) });
    if (hits.length >= 8) break;
  }
  return hits;
}

const isBlocked = (html: string) =>
  /anomaly(?:-modal|\.js)|id="challenge-form"|g-recaptcha|unusual traffic|<li\b[^>]*class="[^"]*\bb_no\b/i.test(html);

// ───────────── relevance of a search page ─────────────
// Bing in particular answers a perfectly formed page of links that have nothing to do with the query.
// So the query words are looked for in the titles, addresses and snippets, by their stems.

const STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'what', 'when', 'how', 'why', 'does', 'did', 'not',
  'are', 'was', 'were', 'you', 'your', 'can', 'should', 'between', 'into', 'about', 'its', 'have',
  'use', 'using', 'via', 'get', 'out', 'all', 'any', 'one', 'two', 'set', 'put',
  'есть', 'это', 'как', 'для', 'при', 'что', 'чтобы', 'или', 'если', 'так', 'там', 'вот', 'мне', 'меня',
  'она', 'они', 'его', 'еще', 'ещё', 'над', 'под', 'без', 'про', 'чем', 'все', 'всё', 'где', 'когда',
  'почему', 'нужно', 'можно', 'нет', 'этот', 'эта', 'эти', 'был', 'была', 'было',
]);

/** Words of the query worth matching: three letters and more, no stop words, no search operators, no repeats. */
export function queryWords(query: string): string[] {
  const stripped = query.replace(/\b(?:site|inurl|intitle|allintitle|filetype|related|link|before|after):\S*/gi, ' ');
  const words: string[] = [];
  for (const raw of stripped.toLowerCase().split(/[^a-zа-яё0-9_+#.]+/)) {
    // "#include" and "C++" keep their meaning minus the markers, "Array.prototype.map" keeps its dots.
    const w = raw.replace(/^[.#]+/, '').replace(/\.+$/, '');
    if (w.length < 3 || STOP.has(w) || words.includes(w)) continue;
    words.push(w);
  }
  return words;
}

const stem = (w: string) => w.slice(0, 5);

/**
 * True when the page actually answers the query: at least half of the query words (two of four, both of two) appear
 * across at least two distinct hits, and the page has two results or more. For `site:` queries, a single exact hit
 * matching the requested domain and query words is accepted.
 */
export function isRelevant(query: string, hits: SearchHit[]): boolean {
  if (!Array.isArray(hits) || hits.length === 0) return false;
  const siteMatch = /\bsite:([^\s]+)/i.exec(query)?.[1]?.toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  const words = [...new Set(queryWords(query).map(stem))];
  if (words.length === 0) return hits.length >= (siteMatch ? 1 : 2);
  const take = words.length <= 2 ? words.length : Math.ceil(words.length / 2);
  const seen = new Set<string>();
  let matchedHits = 0;
  let siteMatched = false;
  for (const hit of hits.slice(0, 6)) {
    const text = `${hit.title} ${hit.link} ${hit.snippet}`.toLowerCase();
    const onSite = siteMatch ? hit.link.toLowerCase().includes(siteMatch) : false;
    let hitMatched = false;
    for (const w of words) {
      if (text.includes(w)) {
        seen.add(w);
        hitMatched = true;
      }
    }
    if (hitMatched) {
      matchedHits++;
      if (onSite) siteMatched = true;
    }
    if (seen.size >= take && matchedHits >= 2) return true;
  }
  if (siteMatch && siteMatched && seen.size >= take && matchedHits >= 1) return true;
  return false;
}

// ───────────── keyless APIs, as a reserve ─────────────

export function mapStackExchange(json: unknown): SearchHit[] {
  const items = (json as { items?: unknown })?.items;
  if (!Array.isArray(items)) return [];
  const hits: SearchHit[] = [];
  for (const item of items.slice(0, 6)) {
    const link = typeof item?.link === 'string' ? item.link : '';
    if (!/^https?:\/\//.test(link)) continue;
    const body = clean(String(item.body_markdown ?? item.excerpt ?? '')).slice(0, 300);
    hits.push({ title: clean(String(item.title ?? '')), link, snippet: body, via: 'Stack Exchange' });
  }
  return hits;
}

/** Stack Overflow questions, 300 calls a day without a key. Russian question site for Russian queries. */
export async function askStackExchange(query: string): Promise<SearchHit[]> {
  const site = hasCyrillic(query) ? 'ru.stackoverflow' : 'stackoverflow';
  const url = 'https://api.stackexchange.com/2.3/search/advanced'
    + `?order=desc&sort=relevance&q=${encodeURIComponent(query)}&site=${site}&pagesize=5&filter=default`;
  return mapStackExchange(await getJson(url));
}

export function mapMdn(json: unknown): SearchHit[] {
  const documents = (json as { documents?: unknown })?.documents;
  if (!Array.isArray(documents)) return [];
  const hits: SearchHit[] = [];
  for (const doc of documents.slice(0, 6)) {
    const path = typeof doc?.mdn_url === 'string' ? doc.mdn_url : '';
    if (!path.startsWith('/')) continue;
    hits.push({
      title: String(doc.title ?? '').trim(),
      link: `https://developer.mozilla.org${path}`,
      snippet: clean(String(doc.summary ?? '')).slice(0, 300),
      via: 'MDN',
    });
  }
  return hits;
}

/** MDN's own search: the right page for browser APIs, JavaScript and CSS. */
export async function askMdn(query: string): Promise<SearchHit[]> {
  const locale = hasCyrillic(query) ? 'ru' : 'en-US';
  const url = `https://developer.mozilla.org/api/v1/search?q=${encodeURIComponent(query)}&locale=${locale}&size=5`;
  return mapMdn(await getJson(url));
}

export function mapWikipedia(json: unknown, langSub: 'ru' | 'en' = 'en'): SearchHit[] {
  const list = (json as { query?: { search?: unknown } })?.query?.search;
  if (!Array.isArray(list)) return [];
  const hits: SearchHit[] = [];
  for (const item of list.slice(0, 6)) {
    const title = typeof item?.title === 'string' ? item.title.trim() : '';
    if (!title) continue;
    const slug = encodeURIComponent(title.replace(/ /g, '_'));
    hits.push({
      title,
      link: `https://${langSub}.wikipedia.org/wiki/${slug}`,
      snippet: clean(String(item.snippet ?? '')).slice(0, 300),
      via: 'Wikipedia',
    });
  }
  return hits;
}

/** Wikipedia's MediaWiki search API: clean factual fallback without a key. */
export async function askWikipedia(query: string): Promise<SearchHit[]> {
  const langSub: 'ru' | 'en' = hasCyrillic(query) ? 'ru' : 'en';
  const url = `https://${langSub}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&utf8=1&srlimit=5`;
  return mapWikipedia(await getJson(url), langSub);
}

// ───────────── search services that take a key ─────────────

async function jsonRequest(url: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<unknown> {
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  const res = await fetch(url, {
    method: init.method ?? 'GET',
    headers: {
      'User-Agent': FIREFOX,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
    body,
    signal: AbortSignal.timeout(12000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`status ${res.status}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('a reply that is not JSON');
  }
}

/**
 * One reader for the replies of every service, and for a service of the user's own: Brave hides its list in
 * `web.results`, Serper in `organic`, the rest in `results`, and Exa in `results` under `data` on older answers.
 */
export function normalizeResults(json: unknown): SearchHit[] {
  const root = json && typeof json === 'object' ? (json as Record<string, any>) : {};
  const lists: unknown[][] = [root.web?.results, root.organic, root.results, root.data?.results, root.items, root.data, root.hits]
    .filter((list): list is unknown[] => Array.isArray(list));
  const items = lists.find((list) => list.length > 0) ?? [];
  // The first field that has text: DeepSeek sends a short `snippet` for the screen and a long `summary` for a model.
  const text = (row: Record<string, any>, fields: string[]): string => {
    for (const field of fields) {
      const value = row[field];
      if (typeof value === 'string' && value.trim()) return value;
    }
    return '';
  };
  const hits: SearchHit[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, any>;
    const link = String(row.url ?? row.link ?? row.href ?? '').trim();
    if (!/^https?:\/\//.test(link)) continue;
    const title = clean(text(row, ['title', 'name', 'heading'])).slice(0, 300);
    const snippet = clean(text(row, ['summary', 'snippet', 'description', 'text', 'content', 'excerpt'])).slice(0, 400);
    hits.push({ title, link, snippet });
    if (hits.length >= 8) break;
  }
  return hits;
}

/** Brave: a key in X-Subscription-Token, the results under web.results. */
export async function askBrave(query: string, key: string): Promise<SearchHit[]> {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8`;
  return normalizeResults(await jsonRequest(url, { headers: { 'X-Subscription-Token': key } }));
}

/** Tavily: a JSON body with the key as a bearer token. */
export async function askTavily(query: string, key: string): Promise<SearchHit[]> {
  return normalizeResults(await jsonRequest('https://api.tavily.com/search', {
    method: 'POST',
    body: { query, max_results: 8 },
    headers: { Authorization: `Bearer ${key}` },
  }));
}

/** Serper: a Google answer for a key in X-API-KEY, the results under organic. */
export async function askSerper(query: string, key: string): Promise<SearchHit[]> {
  return normalizeResults(await jsonRequest('https://google.serper.dev/search', {
    method: 'POST',
    body: { q: query, num: 8 },
    headers: { 'X-API-KEY': key },
  }));
}

/** DeepSeek's Search API: a bearer token, the results with a title, an address and a snippet. */
export async function askDeepSeek(query: string, key: string): Promise<SearchHit[]> {
  return normalizeResults(await jsonRequest('https://api.deepseek.com/v1/tools/search', {
    method: 'POST',
    body: { query, count: 8 },
    headers: { Authorization: `Bearer ${key}` },
  }));
}

/** Exa: a key in x-api-key; the page text comes back as the snippet. */
export async function askExa(query: string, key: string): Promise<SearchHit[]> {
  return normalizeResults(await jsonRequest('https://api.exa.ai/search', {
    method: 'POST',
    body: { query, numResults: 8, type: 'auto', contents: { text: { maxCharacters: 400 } } },
    headers: { 'x-api-key': key },
  }));
}

/** A service of the user's own: the same kind of JSON call, read by normalizeResults. */
export async function askCustom(query: string, url: string, key: string): Promise<SearchHit[]> {
  return normalizeResults(await jsonRequest(url, {
    method: 'POST',
    body: { query, count: 8 },
    headers: key ? { Authorization: `Bearer ${key}` } : {},
  }));
}

/** Asks the service chosen in the settings. */
export async function askProvider(settings: WebSearchSettings, query: string): Promise<SearchHit[]> {
  const key = settings.keys[settings.provider] ?? '';
  switch (settings.provider) {
    case 'brave': return askBrave(query, key);
    case 'tavily': return askTavily(query, key);
    case 'serper': return askSerper(query, key);
    case 'deepseek': return askDeepSeek(query, key);
    case 'exa': return askExa(query, key);
    case 'custom': return askCustom(query, settings.urls.custom ?? '', key);
    default: return [];
  }
}

// ───────────── the chain ─────────────

interface Attempt { via: string; run: () => Promise<SearchHit[]> }

export interface SearchResult {
  hits: SearchHit[];
  via: string;
  hitCount: number;
  /** The service chosen in the settings did not answer: `reason` says why, and the free way was used. */
  fellBack?: { provider: string; reason: string };
}

/**
 * Tries the ways in turn and returns the first answer that is relevant to the query. When the scraped pages give
 * nothing worth having, the keyless APIs get a turn; if they fail too, null.
 *
 * A service chosen in the settings goes first. Every answer of it has to be relevant just like a scraped one;
 * when it refuses (401, 429, a timeout, a page of unrelated links) the free chain answers, and the result says
 * which service was tried and why it did not.
 */
export async function searchWeb(query: string, settings: WebSearchSettings = currentWebSearch()): Promise<SearchResult | null> {
  let fellBack: SearchResult['fellBack'];
  if (webSearchReady(settings)) {
    try {
      const hits = await askProvider(settings, query);
      if (hits.length > 0 && isRelevant(query, hits)) return { hits, via: providerLabel(settings.provider), hitCount: hits.length };
      fellBack = { provider: providerLabel(settings.provider), reason: hits.length === 0 ? 'no results' : 'the results were not about the query' };
    } catch (err: any) {
      fellBack = { provider: providerLabel(settings.provider), reason: String(err?.message ?? err) };
    }
  }
  const rest = await searchFree(query);
  if (!rest) return null;
  return fellBack ? { ...rest, fellBack } : rest;
}

/** The ways that need no key. */
async function searchFree(query: string): Promise<SearchResult | null> {
  const cyr = hasCyrillic(query);
  const kl = cyr ? 'ru-ru' : 'us-en';
  const lang = cyr ? 'ru-RU,ru;q=0.9,en;q=0.5' : 'en-US,en;q=0.9';
  const q = encodeURIComponent(query);

  const runDdgHtml = async (): Promise<SearchHit[]> => {
    const html = await get(`https://html.duckduckgo.com/html/?q=${q}&kl=${kl}`, { ua: FIREFOX, lang, timeoutMs: 7000 });
    const hits = isBlocked(html) ? [] : parseDuckDuckGo(html);
    return hits.length > 0 && isRelevant(query, hits) ? hits : [];
  };
  const runBing = async (): Promise<SearchHit[]> => {
    const html = await get(`https://www.bing.com/search?q=${q}&setlang=${cyr ? 'ru' : 'en'}`, { ua: FIREFOX, lang, timeoutMs: 7000 });
    const hits = isBlocked(html) ? [] : parseBing(html);
    return hits.length > 0 && isRelevant(query, hits) ? hits : [];
  };

  // Race DuckDuckGo HTML and Bing in parallel for speed; prefer DuckDuckGo ordering when both succeed.
  const [ddgRes, bingRes] = await Promise.all([
    runDdgHtml().catch(() => [] as SearchHit[]),
    runBing().catch(() => [] as SearchHit[]),
  ]);
  if (ddgRes.length > 0 && bingRes.length > 0) {
    const seen = new Set<string>();
    const merged: SearchHit[] = [];
    for (const h of [...ddgRes, ...bingRes]) {
      const key = h.link.split('#')[0].replace(/\/+$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(h);
      if (merged.length >= 8) break;
    }
    return { hits: merged, via: 'DuckDuckGo', hitCount: merged.length };
  }
  if (ddgRes.length > 0) return { hits: ddgRes, via: 'DuckDuckGo', hitCount: ddgRes.length };
  if (bingRes.length > 0) return { hits: bingRes, via: 'Bing', hitCount: bingRes.length };

  // Fallback once to DuckDuckGo Lite if neither primary engine answered.
  try {
    const html = await get(`https://lite.duckduckgo.com/lite/?q=${q}&kl=${kl}`, { ua: FIREFOX, lang, timeoutMs: 7000 });
    const hits = isBlocked(html) ? [] : parseDuckDuckGoLite(html);
    if (hits.length > 0 && isRelevant(query, hits)) return { hits, via: 'DuckDuckGo', hitCount: hits.length };
  } catch { /* fall through to JSON APIs */ }

  // Race keyless JSON reserves in parallel.
  const reserves: Attempt[] = [
    { via: 'Stack Exchange', run: () => askStackExchange(query) },
    { via: 'MDN', run: () => askMdn(query) },
    { via: 'Wikipedia', run: () => askWikipedia(query) },
  ];
  const reserveResults = await Promise.all(
    reserves.map(async (attempt) => {
      try {
        const hits = await attempt.run();
        return hits.length > 0 && isRelevant(query, hits) ? { hits, via: attempt.via, hitCount: hits.length } : null;
      } catch {
        return null;
      }
    }),
  );
  return reserveResults.find((r): r is SearchResult => r !== null) ?? null;
}
