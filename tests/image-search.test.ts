import { describe, it, expect } from 'vitest';
import {
  extractPageImages,
  parseBingImages,
  parseDuckDuckGoImages,
  parseWikimediaImages,
  parseWikipediaImages,
} from '../src/tools/image-search.js';

describe('image-search parsers', () => {
  it('extractPageImages picks og:image, figure, and content img while skipping noise', () => {
    const html = `
      <html>
        <head>
          <title>Saturn Guide</title>
          <meta property="og:image" content="/images/saturn-hero.jpg" />
        </head>
        <body>
          <img src="/assets/favicon.ico" alt="icon" />
          <img class="logo" src="/assets/site-logo.png" alt="logo" />
          <figure>
            <img data-src="https://cdn.example.com/rings.webp" width="800" height="600" alt="Rings" />
            <figcaption>Saturn rings close-up</figcaption>
          </figure>
          <img src="/images/pixel.gif" width="1" height="1" />
          <img src="https://cdn.example.com/enceladus.png" alt="Enceladus moon" />
        </body>
      </html>
    `;
    const hits = extractPageImages(html, 'https://space.example.com/saturn', 5);
    expect(hits.map((h) => h.imageUrl)).toEqual([
      'https://space.example.com/images/saturn-hero.jpg',
      'https://cdn.example.com/rings.webp',
      'https://cdn.example.com/enceladus.png',
    ]);
    expect(hits[1].title).toBe('Saturn rings close-up');
    expect(hits[0].source).toBe('space.example.com');
  });

  it('parseBingImages extracts m JSON attribute and skips blocked HTML', () => {
    const blocked = '<div id="challenge-form">Please solve captcha</div>';
    expect(parseBingImages(blocked)).toEqual([]);

    const html = `
      <a class="iusc" m="{&quot;murl&quot;:&quot;https://img.example.com/cat.jpg&quot;,&quot;purl&quot;:&quot;https://cats.example.com/page&quot;,&quot;t&quot;:&quot;Fluffy &lt;b&gt;Cat&lt;/b&gt;&quot;}"></a>
    `;
    const hits = parseBingImages(html);
    expect(hits).toHaveLength(1);
    expect(hits[0].imageUrl).toBe('https://img.example.com/cat.jpg');
    expect(hits[0].sourceUrl).toBe('https://cats.example.com/page');
    expect(hits[0].title).toBe('Fluffy Cat');
    expect(hits[0].source).toBe('cats.example.com');
  });

  it('parseDuckDuckGoImages filters svg/noise and returns sized hits', () => {
    const json = {
      results: [
        { image: 'https://a.example.com/icon.svg', url: 'https://a.example.com', title: 'SVG' },
        { image: 'https://b.example.com/nebula.jpg', url: 'https://nasa.gov/nebula', title: 'Orion Nebula', source: 'NASA', width: 1200, height: 800 },
      ],
    };
    const hits = parseDuckDuckGoImages(json);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      imageUrl: 'https://b.example.com/nebula.jpg',
      sourceUrl: 'https://nasa.gov/nebula',
      title: 'Orion Nebula',
      source: 'NASA',
      width: 1200,
      height: 800,
    });
  });

  it('parseWikimediaImages keeps jpeg/png/webp and uses thumburl', () => {
    const json = {
      query: {
        pages: {
          '1': {
            title: 'File:Eiffel_Tower_at_night.jpg',
            imageinfo: [{
              mime: 'image/jpeg',
              thumburl: 'https://upload.wikimedia.org/thumb/eiffel.jpg',
              url: 'https://upload.wikimedia.org/eiffel.jpg',
              descriptionurl: 'https://commons.wikimedia.org/wiki/File:Eiffel_Tower_at_night.jpg',
              thumbwidth: 1200,
              thumbheight: 800,
            }],
          },
          '2': {
            title: 'File:Diagram.svg',
            imageinfo: [{ mime: 'image/svg+xml', url: 'https://upload.wikimedia.org/diagram.svg' }],
          },
        },
      },
    };
    const hits = parseWikimediaImages(json);
    expect(hits).toHaveLength(1);
    expect(hits[0].title).toBe('Eiffel Tower at night');
    expect(hits[0].imageUrl).toBe('https://upload.wikimedia.org/thumb/eiffel.jpg');
  });

  it('parseWikipediaImages orders by index and localizes source name', () => {
    const json = {
      query: {
        pages: {
          '10': {
            index: 2,
            title: 'Марс',
            fullurl: 'https://ru.wikipedia.org/wiki/Марс',
            thumbnail: { source: 'https://upload.wikimedia.org/mars.jpg', width: 800, height: 800 },
          },
          '11': {
            index: 1,
            title: 'Сатурн',
            fullurl: 'https://ru.wikipedia.org/wiki/Сатурн',
            thumbnail: { source: 'https://upload.wikimedia.org/saturn.jpg', width: 1000, height: 600 },
          },
        },
      },
    };
    const hits = parseWikipediaImages(json, 'ru');
    expect(hits.map((h) => h.title)).toEqual(['Сатурн', 'Марс']);
    expect(hits[0].source).toBe('Википедия');
  });
});
