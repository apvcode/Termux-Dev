import { describe, expect, it } from 'vitest';
import { isRelevant, queryWords } from '../../src/tools/search-backends.js';
import { canonicalShopUrl, filterProductHits, SHOPS, wbImageUrl } from '../../src/tools/shop-search.js';

describe('keyless search operator handling & marketplace product filtering', () => {
  it('strips search operators in queryWords so site: queries are not rejected', () => {
    expect(queryWords('redmi buds 6 site:ozon.ru/product')).toEqual(['redmi', 'buds']);
    expect(queryWords('наушники sony inurl:product intitle:обзор')).toEqual(['наушники', 'sony']);
  });

  it('accepts concise site: product results in isRelevant', () => {
    const hits = [
      {
        title: 'Наушники Xiaomi Redmi Buds 6 купить на OZON',
        link: 'https://www.ozon.ru/product/xiaomi-redmi-buds-6-123456789/',
        snippet: 'Беспроводные наушники Redmi Buds 6, рейтинг 4.8',
      },
    ];
    expect(isRelevant('redmi buds 6 site:ozon.ru/product', hits)).toBe(true);
    expect(isRelevant('redmi buds 6', hits)).toBe(false);
  });

  it('strictly filters out /search and /category URLs and keeps only real product pages', () => {
    const ozon = SHOPS.find((s) => s.id === 'ozon')!;
    const rawHits = [
      { title: 'Поиск на Ozon', link: 'https://www.ozon.ru/search/?text=redmi+buds+6', snippet: 'Результаты поиска' },
      { title: 'Категория наушники', link: 'https://www.ozon.ru/category/naushniki-15547/', snippet: 'Каталог' },
      { title: 'Xiaomi Redmi Buds 6', link: 'https://www.ozon.ru/product/xiaomi-redmi-buds-6-123456789/?asb=tracking', snippet: '2 499 ₽' },
      { title: 'Same product dup', link: 'https://www.ozon.ru/product/xiaomi-redmi-buds-6-123456789/?utm=foo', snippet: '2 499 ₽' },
    ];
    const filtered = filterProductHits(ozon, rawHits, 5);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].url).toBe('https://www.ozon.ru/product/xiaomi-redmi-buds-6-123456789');
  });

  it('canonicalizes Amazon/AliExpress URLs and builds public WB CDN image URLs', () => {
    const amazon = SHOPS.find((s) => s.id === 'amazon')!;
    expect(canonicalShopUrl(amazon, 'https://www.amazon.com/Some-Product/dp/B09G9FPHY6/ref=sr_1_1')).toBe('https://www.amazon.com/dp/B09G9FPHY6');
    const ali = SHOPS.find((s) => s.id === 'aliexpress')!;
    expect(canonicalShopUrl(ali, 'https://www.aliexpress.ru/item/1005001234567890.html?spm=a2g')).toBe('https://www.aliexpress.com/item/1005001234567890.html');
    expect(wbImageUrl(123456789)).toMatch(/^https:\/\/basket-\d{2}\.wbbasket\.ru\/vol1234\/part123456\/123456789\/images\/c516x688\/1\.webp$/);
  });
});
