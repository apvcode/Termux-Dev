import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CompressedContextCard,
  CompressingCard,
  CompressingCardSlot,
} from '../ContextCompactionCard';

const APP_SRC = path.resolve(import.meta.dirname, '../..');

describe('ContextCompactionCard Android parity', () => {
  it('renders CompressedContextCard collapsed by default even when fresh is true', () => {
    const html = renderToStaticMarkup(
      React.createElement(CompressedContextCard, {
        summary: 'Short summary of previous turns',
        before: 12000,
        after: 2400,
        seconds: 4,
        summaryCount: 10,
        originals: [
          { id: 'u1', role: 'user', content: 'Hello' },
          { id: 'a1', role: 'assistant', content: 'Hi there' },
        ],
        fresh: true,
      }),
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('devx-compress-collapse open');
    expect(html).toContain('devx-compress-stage');
    expect(html).toContain('≈12k → ≈12k');
  });

  it('renders CompressingCard live preview, char count, clock, and CompressingCardSlot stage', () => {
    const html = renderToStaticMarkup(
      React.createElement(CompressingCardSlot, {
        active: true,
        text: 'Streaming summary text',
        startedAt: Date.now() - 3000,
        count: 8,
        tokens: 9500,
        onCancel: () => {},
      }),
    );

    expect(html).toContain('devx-compress-stage');
    expect(html).toContain('devx-compressing-card');
    expect(html).toContain('Streaming summary text');
    expect(html).toContain('22');
    expect(html).toContain('devx-compressing-clock');
    expect(html).toContain('devx-compressing-cancel');

    const directHtml = renderToStaticMarkup(
      React.createElement(CompressingCard, {
        text: '',
        startedAt: Date.now(),
        count: 5,
        tokens: 4000,
        onCancel: () => {},
      }),
    );
    expect(directHtml).toContain('devx-compressing-icon');
    expect(directHtml).not.toContain('devx-compress-collapse open');
  });

  it('scrolls live preview tail instead of line-clamping in CSS', () => {
    const css = fs.readFileSync(path.join(APP_SRC, 'styles/global.css'), 'utf8');
    const previewMatch = css.match(/\.devx-compressing-preview\s*\{[^}]*\}/);
    expect(previewMatch).toBeTruthy();
    expect(previewMatch![0]).not.toContain('-webkit-line-clamp');
    expect(previewMatch![0]).toContain('max-height: 150px;');
    expect(css).toContain('.devx-compress-stage');
    expect(css).toContain('devx-compress-icon-pulse');
  });
});
