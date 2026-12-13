import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  askBrave, askCustom, askDeepSeek, askExa, askMdn, askProvider, askSerper, askStackExchange, askTavily,
  isRelevant, mapMdn, mapStackExchange, mapWikipedia, normalizeResults, parseBing, parseDuckDuckGo, queryWords, searchWeb,
} from '../../src/tools/search-backends.js';
import {
  configureWebSearch, EMPTY_WEB_SEARCH, webSearchReady, webSearchSettings, withWebProvider, withWebSearchKey, withWebSearchUrl,
} from '../../src/core/web-search.js';
import { webSearchTool } from '../../src/tools/web.js';

afterEach(() => {
  vi.unstubAllGlobals();
  configureWebSearch(undefined);
});

const baseball = [
  { title: 'Ole Miss Baseball Roster', link: 'https://olemisssports.com/sports/baseball/roster', snippet: 'Tickets and schedule for the 2026 season.' },
  { title: 'Cheerleader tickets', link: 'https://example.com/tickets', snippet: 'Buy tickets for the game tonight.' },
];

const vitest = [
  { title: 'Fake Timers – Vitest', link: 'https://vitest.dev/api/vi.html#vi-usesFakeTimers', snippet: 'setSystemTime sets the mocked current time.' },
  { title: 'vi.setSystemTime', link: 'https://vitest.dev/api/vi.html#vi-setsystemtime', snippet: 'Use with fake timers in your test.' },
];

describe('web search pages', () => {
  it('reads DuckDuckGo results whatever order the attributes come in, and drops advertisements', () => {
    const html = `
      <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnodejs.org%2F&amp;rut=abc">Node.js &#8212; Run it</a>
      <a class="result__snippet" href="x">A free &amp; open <b>runtime</b> for caf&#233;s</a>
      <a class="result__a" href="https://duckduckgo.com/y.js?ad_domain=shop.example">An ad</a>
      <a class="result__snippet" href="x">Buy now</a>
      <a class="result__a" href="https://example.org/doc">Docs</a>
      <a class="result__snippet" href="x">Second</a>`;
    const hits = parseDuckDuckGo(html);
    expect(hits.map((h) => h.link)).toEqual(['https://nodejs.org/', 'https://example.org/doc']);
    expect(hits[0].title).toBe('Node.js — Run it');
    expect(hits[0].snippet).toBe('A free & open runtime for cafés');
  });

  it('reads Bing results and finds the address in its redirect', () => {
    const target = 'https://developer.mozilla.org/en-US/docs/Web/API/fetch';
    const u = 'a1' + Buffer.from(target).toString('base64url');
    const html = `<ol><li class="b_algo" data-id><h2><a href="https://www.bing.com/ck/a?!&amp;&amp;p=1&amp;u=${u}&amp;ntb=1">Fetch API &#8211; MDN</a></h2><div class="b_caption"><p class="b_lineclamp2">Fetch is <strong>great</strong>.</p></div></li>
      <li class="b_algo"><h2><a href="https://example.com/">Plain</a></h2></li></ol>`;
    const hits = parseBing(html);
    expect(hits[0]).toEqual({ title: 'Fetch API – MDN', link: target, snippet: 'Fetch is great.' });
    expect(hits[1].link).toBe('https://example.com/');
  });

  it('gives nothing for a page without results', () => {
    expect(parseDuckDuckGo('<html>anomaly-modal</html>')).toEqual([]);
    expect(parseBing('<html></html>')).toEqual([]);
  });
});

describe('query words', () => {
  it('keeps the words that matter and drops short ones and stop words', () => {
    expect(queryWords('How do I use fake timers in vitest?')).toEqual(['fake', 'timers', 'vitest']);
    expect(queryWords('Как работает git rebase')).toEqual(['работает', 'git', 'rebase']);
    expect(queryWords('a an to')).toEqual([]);
  });

  it('keeps words with dots and plus signs that name code, and drops the # in front of include', () => {
    expect(queryWords('mdn Array.prototype.map C++ #include')).toEqual(['mdn', 'array.prototype.map', 'c++', 'include']);
  });
});

describe('isRelevant', () => {
  it('rejects a vitest query answered with baseball links', () => {
    expect(isRelevant('vitest fake timers setSystemTime', baseball)).toBe(false);
  });

  it('rejects a junk answer that has a single vague hit', () => {
    expect(isRelevant('vitest fake timers setSystemTime', [vitest[0]])).toBe(false);
  });

  it('accepts an answer that names the query subject', () => {
    expect(isRelevant('vitest fake timers setSystemTime', vitest)).toBe(true);
  });

  it('accepts a Cyrillic query answered with the right pages', () => {
    const hits = [
      { title: 'Git rebase: что это и как работает', link: 'https://habr.com/ru/articles/1/', snippet: 'Разбор git rebase по шагам.' },
      { title: 'Git rebase, Atlassian', link: 'https://www.atlassian.com/ru/git/tutorials/rewriting-history/git-rebase', snippet: 'Как переписать историю.' },
    ];
    expect(isRelevant('как работает git rebase', hits)).toBe(true);
    expect(isRelevant('как работает git rebase', baseball)).toBe(false);
  });

  it('accepts any answer to a query made only of stop words', () => {
    expect(isRelevant('how to', vitest)).toBe(true);
  });
});

describe('search chain', () => {
  const ddgPage = (title: string, link: string) =>
    `<a class="result__a" href="${link}">${title}</a><a class="result__snippet" href="x">vitest fake timers, docs</a>
     <a class="result__a" href="${link}/two">${title} two</a><a class="result__snippet" href="x">vitest fake timers</a>`;

  const junkBingPage = `<ol>
    <li class="b_algo"><h2><a href="https://olemisssports.com/roster">Ole Miss Baseball Roster</a></h2></li>
    <li class="b_algo"><h2><a href="https://example.com/tickets">Cheerleader tickets</a></h2></li></ol>`;

  it('takes the results of DuckDuckGo over GET when its POST answers a bot check', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url: String(url), method });
      if (method === 'POST') return new Response('<html>anomaly-modal</html>', { status: 202 });
      return new Response(ddgPage('Fake Timers – Vitest', 'https://vitest.dev/api/vi.html'), { status: 200 });
    }));

    const found = await searchWeb('vitest fake timers');
    expect(found?.via).toBe('DuckDuckGo');
    expect(found?.hitCount).toBe(2);
    expect(found?.hits[0].link).toBe('https://vitest.dev/api/vi.html');
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toContain('kl=us-en');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('asks for the Russian interface when the query is Russian', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url));
      return new Response(ddgPage('Git rebase — Atlassian', 'https://www.atlassian.com/ru/git-rebase'), { status: 200 });
    }));
    await searchWeb('как работает git rebase');
    expect(urls[0]).toContain('kl=ru-ru');
  });

  it('throws away a junk Bing page and falls back to the keyless APIs', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url));
      if (String(url).includes('duckduckgo')) return new Response('<html>anomaly-modal</html>', { status: 202 });
      if (String(url).includes('api.stackexchange.com')) {
        return new Response(JSON.stringify({
          items: [
            { title: 'vitest fake timers and setSystemTime', link: 'https://stackoverflow.com/questions/1', body_markdown: 'Use vi.useFakeTimers and setSystemTime.' },
            { title: 'vitest fake timers in a loop', link: 'https://stackoverflow.com/questions/2', body_markdown: 'Run the timers by hand.' },
          ],
        }), { status: 200 });
      }
      if (String(url).includes('developer.mozilla.org')) return new Response(JSON.stringify({ documents: [] }), { status: 200 });
      return new Response(junkBingPage, { status: 200 });
    }));

    const found = await searchWeb('vitest fake timers setSystemTime');
    expect(found?.via).toBe('Stack Exchange');
    expect(found?.hitCount).toBe(2);
    expect(found?.hits[0].via).toBe('Stack Exchange');
    expect(urls.some((u) => u.includes('bing.com'))).toBe(true); // Bing was tried, and thrown away
    expect(urls.some((u) => u.includes('site=stackoverflow'))).toBe(true);
  });

  it('returns null when nothing relevant comes back at all', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('api.stackexchange.com')) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (u.includes('developer.mozilla.org')) return new Response(JSON.stringify({ documents: [] }), { status: 200 });
      return new Response(junkBingPage, { status: 200 });
    }));
    expect(await searchWeb('vitest fake timers setSystemTime')).toBeNull();
  });

  it('rejects off-topic MDN fallback results and batches where only a single hit matches', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('developer.mozilla.org')) {
        return new Response(JSON.stringify({
          documents: [
            { mdn_url: '/en-US/docs/Web/API/WebGL_API', title: 'WebGL API', summary: 'Render 2D and 3D graphics in canvas.' },
            { mdn_url: '/en-US/docs/Web/API/Navigator', title: 'Navigator', summary: 'Browser user agent state.' },
          ],
        }), { status: 200 });
      }
      if (u.includes('api.stackexchange.com')) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (u.includes('wikipedia.org')) return new Response(JSON.stringify({ query: { search: [] } }), { status: 200 });
      return new Response('<html>anomaly-modal</html>', { status: 202 });
    }));
    expect(await searchWeb('Kerbal Space Program 1.12.5 graphics mods')).toBeNull();
    expect(isRelevant('vitest fake timers', [vitest[0], baseball[0]])).toBe(false);
  });

  it('survives every backend failing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await searchWeb('vitest fake timers')).toBeNull();
  });

  it('maps Wikipedia search hits cleanly', () => {
    const hits = mapWikipedia({
      query: { search: [{ title: 'Kerbal Space Program', snippet: 'Space flight <span class="searchmatch">simulation</span>.' }] },
    }, 'en');
    expect(hits[0]).toEqual({
      title: 'Kerbal Space Program',
      link: 'https://en.wikipedia.org/wiki/Kerbal_Space_Program',
      snippet: 'Space flight simulation.',
      via: 'Wikipedia',
    });
  });
});

describe('keyless APIs', () => {
  it('maps the Stack Exchange answer to hits', async () => {
    const body = {
      items: [
        { title: 'Undoing a git rebase &#8211; Stack Overflow', link: 'https://stackoverflow.com/questions/134882', body_markdown: 'Run <code>git reflog</code>.' },
        { title: 'Broken link', link: 'not-a-url' },
      ],
    };
    const hits = mapStackExchange(body);
    expect(hits).toHaveLength(1);
    expect(hits[0].title).toBe('Undoing a git rebase – Stack Overflow');
    expect(hits[0].snippet).toBe('Run git reflog.');
    expect(hits[0].via).toBe('Stack Exchange');
    expect(mapStackExchange({})).toEqual([]);
    expect(mapStackExchange(null)).toEqual([]);
  });

  it('asks the Russian Stack Overflow for a Russian query, and ignores the abuse quota answer', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ error_message: 'throttled', items: [] }), { status: 200 });
    }));
    expect(await askStackExchange('как работает git rebase')).toEqual([]);
    expect(urls[0]).toContain('site=ru.stackoverflow');
  });

  it('maps the MDN answer to hits with full addresses', () => {
    const body = { documents: [{ mdn_url: '/en-US/docs/Web/API/Fetch_API', title: 'Fetch API', summary: 'Fetch resources <b>across</b> the network.' }] };
    const hits = mapMdn(body);
    expect(hits[0]).toEqual({
      title: 'Fetch API',
      link: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API',
      snippet: 'Fetch resources across the network.',
      via: 'MDN',
    });
    expect(mapMdn({ documents: null })).toEqual([]);
  });

  it('asks MDN in Russian for a Russian query', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }));
    await askMdn('что такое fetch');
    expect(urls[0]).toContain('locale=ru');
  });
});

// ───────────── the services that take a key ─────────────

const braveBody = {
  web: {
    results: [
      { title: 'Fake Timers | Vitest', url: 'https://vitest.dev/api/vi.html', description: 'Set the mocked time of the test.' },
      { title: 'Fake timers guide', url: 'https://example.com/timers', description: 'Timers in vitest.' },
      { title: 'No address', description: 'dropped' },
    ],
  },
};
const tavilyBody = {
  results: [
    { title: 'Vitest fake timers', url: 'https://vitest.dev/guide/mocking', content: 'How to fake timers in vitest.' },
    { title: 'Another', url: 'https://example.com/v', content: 'Timers, fake ones.' },
  ],
};
const serperBody = {
  organic: [
    { title: 'Fake timers in Vitest', link: 'https://vitest.dev/api', snippet: 'vi.useFakeTimers() for vitest.' },
    { title: 'Timers', link: 'https://example.com/t', snippet: 'Fake timers elsewhere.' },
  ],
};
const deepseekBody = {
  results: [
    { title: 'Vitest fake timers', url: 'https://vitest.dev/api/vi', snippet: 'fejk', summary: 'Fake timers in vitest, in a sentence.' },
    { title: 'Docs', url: 'https://example.com/d', snippet: 'Timers.' },
  ],
};
const exaBody = {
  results: [
    { title: 'Fake timers with Vitest', url: 'https://vitest.dev/guide', text: 'Fake timers are a vitest feature.' },
    { title: 'More', url: 'https://example.com/e', text: 'Timers, again.' },
  ],
};

function stubReply(body: unknown, status = 200) {
  const calls: Array<{ url: string; init: any }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status });
  }));
  return calls;
}

describe('search services that take a key', () => {
  it('reads every shape of reply through one reader', () => {
    expect(normalizeResults(braveBody).map((h) => h.link)).toEqual(['https://vitest.dev/api/vi.html', 'https://example.com/timers']);
    expect(normalizeResults(braveBody)[0].snippet).toBe('Set the mocked time of the test.');
    expect(normalizeResults(tavilyBody)[0]).toMatchObject({ title: 'Vitest fake timers', snippet: 'How to fake timers in vitest.' });
    expect(normalizeResults(serperBody)[0]).toMatchObject({ link: 'https://vitest.dev/api', snippet: 'vi.useFakeTimers() for vitest.' });
    expect(normalizeResults(deepseekBody)[0].snippet).toBe('Fake timers in vitest, in a sentence.');
    expect(normalizeResults(exaBody)[0].snippet).toBe('Fake timers are a vitest feature.');
    // an empty list, a list of junk, and something that is not an object at all
    expect(normalizeResults({})).toEqual([]);
    expect(normalizeResults({ results: 'nope' })).toEqual([]);
    expect(normalizeResults(null)).toEqual([]);
  });

  it('asks Brave with its own header and Tavily with a bearer token', async () => {
    const brave = stubReply(braveBody);
    const hits = await askBrave('vitest fake timers', 'BSA-key');
    expect(hits).toHaveLength(2);
    expect(brave[0].url).toContain('api.search.brave.com/res/v1/web/search');
    expect(brave[0].init.headers['X-Subscription-Token']).toBe('BSA-key');

    const tavily = stubReply(tavilyBody);
    await askTavily('vitest fake timers', 'tvly-key');
    expect(tavily[0].url).toBe('https://api.tavily.com/search');
    expect(tavily[0].init.method).toBe('POST');
    expect(tavily[0].init.headers.Authorization).toBe('Bearer tvly-key');
    expect(JSON.parse(tavily[0].init.body)).toMatchObject({ query: 'vitest fake timers' });
  });

  it('asks Serper, DeepSeek and Exa the way their docs show', async () => {
    const serper = stubReply(serperBody);
    await askSerper('vitest fake timers', 'serper-key');
    expect(serper[0].url).toBe('https://google.serper.dev/search');
    expect(serper[0].init.headers['X-API-KEY']).toBe('serper-key');
    expect(JSON.parse(serper[0].init.body)).toMatchObject({ q: 'vitest fake timers' });

    const deepseek = stubReply(deepseekBody);
    await askDeepSeek('vitest fake timers', 'ds-key');
    expect(deepseek[0].url).toBe('https://api.deepseek.com/v1/tools/search');
    expect(deepseek[0].init.headers.Authorization).toBe('Bearer ds-key');
    expect(JSON.parse(deepseek[0].init.body)).toMatchObject({ query: 'vitest fake timers' });

    const exa = stubReply(exaBody);
    await askExa('vitest fake timers', 'exa-key');
    expect(exa[0].url).toBe('https://api.exa.ai/search');
    expect(exa[0].init.headers['x-api-key']).toBe('exa-key');
    expect(JSON.parse(exa[0].init.body)).toMatchObject({ query: 'vitest fake timers', numResults: 8 });
  });

  it('asks the service of the user and reads whatever the docs of the others would answer', async () => {
    const custom = stubReply(tavilyBody);
    const hits = await askCustom('vitest fake timers', 'https://search.example.com/api', 'own-key');
    expect(hits).toHaveLength(2);
    expect(custom[0].url).toBe('https://search.example.com/api');
    expect(custom[0].init.headers.Authorization).toBe('Bearer own-key');
    expect(JSON.parse(custom[0].init.body)).toMatchObject({ query: 'vitest fake timers', count: 8 });

    // without a key the header is left out (a local service does not want one)
    const noKey = stubReply(tavilyBody);
    await askCustom('q', 'http://127.0.0.1:8080/search', '');
    expect(noKey[0].init.headers.Authorization).toBeUndefined();
  });
});

describe('which service answers', () => {
  const settings = (provider: string, keys: Record<string, string> = {}, urls: Record<string, string> = {}) =>
    ({ provider, keys, urls } as any);
  const ddgPage = (title: string, link: string) =>
    `<a class="result__a" href="${link}">${title}</a><a class="result__snippet" href="x">vitest fake timers, docs</a>
     <a class="result__a" href="${link}/two">${title} two</a><a class="result__snippet" href="x">vitest fake timers</a>`;

  it('uses the chosen service first and says so', async () => {
    const calls = stubReply(braveBody);
    configureWebSearch({ webSearch: { provider: 'brave', keys: { brave: 'BSA-key' } } });
    const found = await searchWeb('vitest fake timers');
    expect(found?.via).toBe('Brave');
    expect(found?.hitCount).toBe(2);
    expect(found?.fellBack).toBeUndefined();
    expect(calls).toHaveLength(1);                       // nothing free was tried
    expect(calls[0].url).toContain('api.search.brave.com');
  });

  it('falls back to the free search when the service says 401, and names both', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url));
      if (String(url).includes('api.exa.ai')) return new Response('{"error":"bad key"}', { status: 401 });
      return new Response(ddgPage('Fake Timers – Vitest', 'https://vitest.dev/api/vi.html'), { status: 200 });
    }));
    configureWebSearch({ webSearch: { provider: 'exa', keys: { exa: 'wrong' } } });
    const found = await searchWeb('vitest fake timers');
    expect(found?.via).toBe('DuckDuckGo');
    expect(found?.fellBack).toEqual({ provider: 'Exa', reason: 'status 401' });
    expect(urls[0]).toContain('api.exa.ai');
    expect(urls.some((u) => u.includes('duckduckgo.com'))).toBe(true);
  });

  it('falls back when the service answers a page of unrelated links', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('google.serper.dev')) {
        return new Response(JSON.stringify({ organic: [{ title: 'Ole Miss Baseball Roster', link: 'https://olemisssports.com/roster', snippet: 'Tickets.' }, { title: 'Cheerleader tickets', link: 'https://example.com/tickets', snippet: 'Buy tickets.' }] }), { status: 200 });
      }
      return new Response(ddgPage('Fake Timers – Vitest', 'https://vitest.dev/api/vi.html'), { status: 200 });
    }));
    configureWebSearch({ webSearch: { provider: 'serper', keys: { serper: 'k' } } });
    const found = await searchWeb('vitest fake timers');
    expect(found?.via).toBe('DuckDuckGo');
    expect(found?.fellBack).toMatchObject({ provider: 'Serper', reason: 'the results were not about the query' });
  });

  it('keeps to the free way when the chosen service has no key', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url));
      return new Response(ddgPage('Fake Timers – Vitest', 'https://vitest.dev/api/vi.html'), { status: 200 });
    }));
    configureWebSearch({ webSearch: { provider: 'tavily', keys: {} } });
    const found = await searchWeb('vitest fake timers');
    expect(found?.via).toBe('DuckDuckGo');
    expect(found?.fellBack).toBeUndefined();
    expect(urls.every((u) => !u.includes('tavily'))).toBe(true);
  });

  it('routes every service id to its own call, and asks nobody for auto', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      seen.push(String(url));
      return new Response(JSON.stringify(tavilyBody), { status: 200 });
    }));
    for (const id of ['brave', 'tavily', 'serper', 'deepseek', 'exa']) {
      await askProvider(settings(id, { [id]: 'k' }), 'q');
    }
    await askProvider(settings('custom', {}, { custom: 'https://own.example/search' }), 'q');
    expect(await askProvider(settings('auto'), 'q')).toEqual([]);
    expect(seen.map((u) => new URL(u).host)).toEqual([
      'api.search.brave.com', 'api.tavily.com', 'google.serper.dev', 'api.deepseek.com', 'api.exa.ai', 'own.example',
    ]);
  });

  it('shows the source and the fallback in the tool answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('api.deepseek.com')) return new Response('{}', { status: 429 });
      return new Response(ddgPage('Fake Timers – Vitest', 'https://vitest.dev/api/vi.html'), { status: 200 });
    }));
    configureWebSearch({ webSearch: { provider: 'deepseek', keys: { deepseek: 'k' } } });
    const answer = await webSearchTool.execute({ query: 'vitest fake timers' });
    expect(answer).toContain('Source: DuckDuckGo (2 results).');
    expect(answer).toContain('DeepSeek was not used (status 429)');
    expect(answer).toContain('https://vitest.dev/api/vi.html');
  });
});

describe('the web search setting', () => {
  it('reads the block, a bare provider name, and a single key of an early version', () => {
    const block = webSearchSettings({ webSearch: { provider: 'brave', keys: { brave: 'k1', tavily: 'k2' }, urls: { custom: 'https://x.example/ s ' } } });
    expect(block).toMatchObject({ provider: 'brave', keys: { brave: 'k1', tavily: 'k2' } });
    expect(block.urls.custom).toBe('https://x.example/s');
    expect(webSearchSettings({ webSearch: 'deepseek' })).toMatchObject({ provider: 'deepseek', keys: {} });
    expect(webSearchSettings({ webSearch: { provider: 'serper', apiKey: 'old' } }).keys).toEqual({ serper: 'old' });
    // a typo, an empty block, no block: the free way
    expect(webSearchSettings({ webSearch: { provider: 'nope' } }).provider).toBe('auto');
    expect(webSearchSettings({})).toEqual(EMPTY_WEB_SEARCH);
    expect(webSearchSettings({ webSearch: { keys: 'nonsense' } }).keys).toEqual({});
  });

  it('knows what a service needs before it can be asked', () => {
    const s = (provider: any, keys: any = {}, urls: any = {}) => ({ provider, keys, urls });
    expect(webSearchReady(s('auto'))).toBe(false);
    expect(webSearchReady(s('brave'))).toBe(false);
    expect(webSearchReady(s('brave', { brave: 'k' }))).toBe(true);
    expect(webSearchReady(s('custom', {}, {}))).toBe(false);
    expect(webSearchReady(s('custom', {}, { custom: 'https://x' }))).toBe(true);
  });

  it('changes only what it is asked: the key of one service, the address, the provider', () => {
    const start = webSearchSettings({ webSearch: { provider: 'brave', keys: { brave: 'b' } } });
    const withKey = withWebSearchKey(start, 'tavily', ' t ');
    expect(withKey.keys).toEqual({ brave: 'b', tavily: 't' });
    expect(withWebSearchKey(withKey, 'tavily', ' ').keys).toEqual({ brave: 'b' });
    expect(withWebSearchUrl(start, 'https://own.example/search').urls).toEqual({ custom: 'https://own.example/search' });
    expect(withWebSearchUrl(start, '').urls).toEqual({});
    expect(withWebProvider(start, 'exa').provider).toBe('exa');
    expect(start.keys).toEqual({ brave: 'b' });   // the input object is not touched
  });
});
