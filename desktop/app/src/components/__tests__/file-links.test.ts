import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarkdownView } from '../MarkdownView';
import { parseLocalFileHref, resolveFileOpenTarget } from '../../utils/fileLinks';

describe('file links and inline mentions', () => {
  it('parses file:// URIs (Unix and Windows) and ignores http(s)', () => {
    expect(parseLocalFileHref('https://example.com/a.ts')).toBeNull();
    expect(parseLocalFileHref('mailto:test@example.com')).toBeNull();
    expect(parseLocalFileHref('#heading')).toBeNull();

    expect(parseLocalFileHref('file:///home/user/project/src/index.ts#L10-L25')).toEqual({
      path: '/home/user/project/src/index.ts',
      line: 10,
      endLine: 25,
      basename: 'index.ts',
    });

    expect(parseLocalFileHref('file:///C:/Users/dev/app/main.rs#L42')).toEqual({
      path: 'C:/Users/dev/app/main.rs',
      line: 42,
      basename: 'main.rs',
    });

    expect(parseLocalFileHref('file:///home/user/app-release.apk')).toEqual({
      path: '/home/user/app-release.apk',
      basename: 'app-release.apk',
    });
  });

  it('resolves open target relative to cwd or parent directory', () => {
    expect(resolveFileOpenTarget('/home/user/repo/src/a.ts', '/home/user/repo')).toEqual({
      root: '/home/user/repo',
      rel: 'src/a.ts',
    });
    expect(resolveFileOpenTarget('/home/user/other/app.apk', '/home/user/repo')).toEqual({
      root: '/home/user/other',
      rel: 'app.apk',
    });
    expect(resolveFileOpenTarget('src/b.ts', '/home/user/repo')).toEqual({
      root: '/home/user/repo',
      rel: 'src/b.ts',
    });
  });

  it('preserves file:// links in MarkdownView and renders .devx-file-mention with icon', () => {
    const html = renderToStaticMarkup(
      React.createElement(MarkdownView, {
        text: 'Файл: [app-release.apk](file:///home/user/app-release.apk) и [index.ts](file:///home/user/src/index.ts#L10-L20)',
        onOpenFile: () => {},
      }),
    );

    expect(html).toContain('devx-file-mention');
    expect(html).toContain('<svg');
    expect(html).toContain('app-release.apk');
    expect(html).toContain('index.ts');
    expect(html).toContain(':10–20');
  });
});
