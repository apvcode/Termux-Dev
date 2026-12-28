import { Tool } from '../core/types.js';
import { searchWeb, type SearchHit } from './search-backends.js';

export interface ShopSpec {
  id: string;
  label: string;
  hosts: string[];
  productPathPrefix: string;
  itemRegex: RegExp;
}

export interface ShopProduct {
  url: string;
  title: string;
  snippet: string;
  image?: string;
}

export const SHOPS: ShopSpec[] = [
  {
    id: 'wildberries',
    label: 'Wildberries',
    hosts: ['wildberries.ru', 'wb.ru'],
    productPathPrefix: 'wildberries.ru/catalog',
    itemRegex: /\/catalog\/\d+\/detail\.aspx/i,
  },
  {
    id: 'ozon',
    label: 'Ozon',
    hosts: ['ozon.ru'],
    productPathPrefix: 'ozon.ru/product',
    itemRegex: /\/product\/[^/?#]*\d{5,}/i,
  },
  {
    id: 'market',
    label: 'Yandex Market',
    hosts: ['market.yandex.ru', 'market.yandex.com'],
    productPathPrefix: 'market.yandex.ru/product',
    itemRegex: /\/(?:product(?:--[^/]+)?|card\/[^/]+)\/\d{5,}/i,
  },
  {
    id: 'avito',
    label: 'Avito',
    hosts: ['avito.ru'],
    productPathPrefix: 'avito.ru',
    itemRegex: /_\d{8,}(?:[?#]|$)/,
  },
  {
    id: 'aliexpress',
    label: 'AliExpress',
    hosts: ['aliexpress.com', 'aliexpress.ru'],
    productPathPrefix: 'aliexpress.com/item',
    itemRegex: /\/(?:item|i)\/\d{8,}\.html/i,
  },
  {
    id: 'amazon',
    label: 'Amazon',
    hosts: ['amazon.com'],
    productPathPrefix: 'amazon.com/dp',
    itemRegex: /\/(?:dp|gp\/product)\/[A-Z0-9]{10}/i,
  },
  {
    id: 'ebay',
    label: 'eBay',
    hosts: ['ebay.com'],
    productPathPrefix: 'ebay.com/itm',
    itemRegex: /\/itm\/(?:[^/?#]+\/)?\d{9,}/i,
  },
];

const SHOP_ALIASES: Record<string, string> = {
  wb: 'wildberries', 'вб': 'wildberries', 'вайлдберриз': 'wildberries', wildberries: 'wildberries',
  ozon: 'ozon', 'озон': 'ozon',
  market: 'market', yandexmarket: 'market', 'яндексмаркет': 'market', 'маркет': 'market', 'ям': 'market',
  avito: 'avito', 'авито': 'avito',
  ali: 'aliexpress', aliexpress: 'aliexpress', 'алиэкспресс': 'aliexpress', 'али': 'aliexpress',
  amazon: 'amazon', 'амазон': 'amazon',
  ebay: 'ebay', 'ибей': 'ebay',
};

export function findShop(word: string): ShopSpec | null {
  const w = word.trim().toLowerCase().replace(/[^a-z0-9а-яё.]/g, '');
  if (!w) return null;
  const aliasId = SHOP_ALIASES[w];
  if (aliasId) return SHOPS.find((s) => s.id === aliasId) ?? null;
  return SHOPS.find((s) => s.hosts.some((h) => w === h || w.endsWith(`.${h}`))) ?? null;
}

export function defaultShopsFor(query: string): ShopSpec[] {
  const ids = /[\u0400-\u04FF]/.test(query) ? ['wildberries', 'ozon', 'market'] : ['amazon', 'ebay', 'aliexpress'];
  return ids.map((id) => SHOPS.find((s) => s.id === id)!).filter(Boolean);
}

export function isShopProductUrl(shop: ShopSpec, rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const hostMatches = shop.hosts.some((h) => host === h || host.endsWith(`.${h}`));
    if (!hostMatches) return false;
    return shop.itemRegex.test(u.pathname + u.search);
  } catch {
    return false;
  }
}

export function canonicalShopUrl(shop: ShopSpec, rawUrl: string): string {
  if (shop.id === 'amazon') {
    const m = /(https?:\/\/[^/]+)\/(?:[^/]+\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})/i.exec(rawUrl);
    if (m) return `${m[1]}/dp/${m[2]}`;
  }
  if (shop.id === 'aliexpress') {
    const m = /\/(?:item|i)\/(\d{8,})\.html/i.exec(rawUrl);
    if (m) return `https://www.aliexpress.com/item/${m[1]}.html`;
  }
  return rawUrl.split('#')[0].split('?')[0].replace(/\/+$/, '');
}

/** Public Wildberries CDN image URL computed from product nm id. */
export function wbImageUrl(id: number): string {
  const vol = Math.floor(id / 100000);
  const part = Math.floor(id / 1000);
  let basket = '25';
  if (vol <= 143) basket = '01';
  else if (vol <= 287) basket = '02';
  else if (vol <= 431) basket = '03';
  else if (vol <= 719) basket = '04';
  else if (vol <= 1007) basket = '05';
  else if (vol <= 1061) basket = '06';
  else if (vol <= 1115) basket = '07';
  else if (vol <= 1169) basket = '08';
  else if (vol <= 1313) basket = '09';
  else if (vol <= 1601) basket = '10';
  else if (vol <= 1655) basket = '11';
  else if (vol <= 1919) basket = '12';
  else if (vol <= 2045) basket = '13';
  else if (vol <= 2189) basket = '14';
  else if (vol <= 2405) basket = '15';
  else if (vol <= 2621) basket = '16';
  else if (vol <= 2837) basket = '17';
  else if (vol <= 3053) basket = '18';
  else if (vol <= 3269) basket = '19';
  else if (vol <= 3485) basket = '20';
  else if (vol <= 3701) basket = '21';
  else if (vol <= 3917) basket = '22';
  else if (vol <= 4133) basket = '23';
  else if (vol <= 4349) basket = '24';
  return `https://basket-${basket}.wbbasket.ru/vol${vol}/part${part}/${id}/images/c516x688/1.webp`;
}

/** Strictly filter search hits to real product pages of the requested shop (never /search or /category). */
export function filterProductHits(shop: ShopSpec, hits: SearchHit[], limit: number): ShopProduct[] {
  const seen = new Set<string>();
  const out: ShopProduct[] = [];
  for (const h of hits) {
    if (!isShopProductUrl(shop, h.link)) continue;
    const url = canonicalShopUrl(shop, h.link);
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({
      url,
      title: h.title.trim() || shop.label,
      snippet: h.snippet.trim().slice(0, 260),
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchWbPublicCatalog(query: string, limit: number): Promise<ShopProduct[]> {
  const url = `https://search.wb.ru/exactmatch/ru/common/v13/search?appType=1&curr=rub&dest=-1257786&lang=ru&page=1&query=${encodeURIComponent(query)}&resultset=catalog&sort=popular&spp=30`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Accept: 'application/json' },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return [];
  const data: any = await res.json();
  const products: any[] = data?.data?.products ?? data?.products ?? [];
  const out: ShopProduct[] = [];
  for (const p of products) {
    const id = Number(p?.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    const kopecks = p?.sizes?.[0]?.price?.product || p?.salePriceU || p?.priceU || 0;
    const priceStr = kopecks > 0 ? `${Math.round(kopecks / 100).toLocaleString('ru-RU')} ₽` : '';
    const rating = p?.reviewRating > 0 ? `${Number(p.reviewRating).toFixed(1)}/5` : '';
    const reviews = p?.feedbacks > 0 ? `${p.feedbacks} отзывов` : '';
    const title = [p?.brand, p?.name].filter(Boolean).join(' ').trim() || `WB #${id}`;
    const snippet = [priceStr, rating, reviews].filter(Boolean).join(' · ');
    out.push({
      url: `https://www.wildberries.ru/catalog/${id}/detail.aspx`,
      title,
      snippet,
      image: wbImageUrl(id),
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function searchOneShop(shop: ShopSpec, query: string, limit: number): Promise<{ shop: ShopSpec; products: ShopProduct[]; via: string }> {
  if (shop.id === 'wildberries') {
    const wb = await fetchWbPublicCatalog(query, limit).catch(() => [] as ShopProduct[]);
    if (wb.length > 0) return { shop, products: wb, via: 'Wildberries public catalog' };
  }

  const first = await searchWeb(`${query} site:${shop.productPathPrefix}`).catch(() => null);
  let products = first ? filterProductHits(shop, first.hits, limit) : [];
  if (products.length > 0) return { shop, products, via: `${first!.via} index` };

  if (shop.productPathPrefix !== shop.hosts[0]) {
    const second = await searchWeb(`${query} site:${shop.hosts[0]}`).catch(() => null);
    products = second ? filterProductHits(shop, second.hits, limit) : [];
    if (products.length > 0) return { shop, products, via: `${second!.via} index` };
  }

  return { shop, products: [], via: '' };
}

export const shopSearchTool: Tool = {
  name: 'shop_search',
  definition: {
    name: 'shop_search',
    description:
      'Search online marketplaces (Wildberries, Ozon, Yandex Market, Avito, AliExpress, Amazon, eBay) for REAL product pages (never /search or /category links). Returns product titles, canonical URLs, snippets, and images when available. Render valid results as devx-shop cards.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Product name/model (2 to 6 words).' },
        store: { type: 'string', description: 'Optional comma-separated stores (wildberries, ozon, market, avito, aliexpress, amazon, ebay).' },
        limit: { type: 'number', description: 'Max products per store (default 5, max 10).' },
      },
      required: ['query'],
    },
  },
  validateArgs(args: any) {
    if (!args?.query || typeof args.query !== 'string' || !args.query.trim()) {
      throw new Error('query is required');
    }
  },
  async execute(args: { query: string; store?: string; limit?: number }) {
    const query = args.query.trim().replace(/\s+/g, ' ');
    const limit = Math.max(1, Math.min(10, Number(args.limit) || 5));
    const wantedRaw = (args.store ?? '')
      .split(/[,;/]|\band\b|\s+и\s+/i)
      .map((s) => s.trim())
      .filter((s) => s && s.toLowerCase() !== 'all');
    const shops = wantedRaw.length > 0
      ? [...new Set(wantedRaw.map(findShop).filter((s): s is ShopSpec => s !== null))].slice(0, 3)
      : defaultShopsFor(query);

    if (shops.length === 0) {
      return `Unknown store. Supported stores: ${SHOPS.map((s) => s.id).join(', ')}.`;
    }

    const sections = await Promise.all(shops.map((s) => searchOneShop(s, query, limit)));
    const anyFound = sections.some((sec) => sec.products.length > 0);
    const body = sections
      .map((sec) => {
        if (sec.products.length === 0) {
          return `${sec.shop.label} for "${query}": no indexed product pages found (the store may restrict automated access).`;
        }
        const rows = sec.products.map(
          (p, i) =>
            `${i + 1}. ${p.title}${p.snippet ? ` — ${p.snippet}` : ''}\n   ${p.url}${p.image ? `\n   image: ${p.image}` : ''}`,
        );
        return `${sec.shop.label} for "${query}" (from ${sec.via}):\n${rows.join('\n')}`;
      })
      .join('\n\n');

    const footer = anyFound
      ? 'Use ONLY the exact product URLs above inside devx-shop cards. Never invent prices, ratings, or images, and never put /search or /category links into devx-shop.'
      : 'No real product pages could be found right now. Tell the user clearly which stores did not return indexed products instead of creating fake cards or search-page links.';

    return `${body}\n\n${footer}`;
  },
};
