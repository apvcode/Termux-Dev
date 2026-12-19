import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IDLE_COSMOS_TIMEOUT_MS, IdleCosmosCanvas } from '../IdleCosmosCanvas';

const APP_SRC = path.resolve(import.meta.dirname, '../..');

describe('IdleCosmosCanvas & HalftoneImageCard smooth transitions', () => {
  it('renders pure GPU CSS/SVG IdleCosmosCanvas with 5m timeout and no canvas element', () => {
    expect(IDLE_COSMOS_TIMEOUT_MS).toBe(5 * 60_000);

    const inactiveHtml = renderToStaticMarkup(React.createElement(IdleCosmosCanvas, { active: false }));
    expect(inactiveHtml).toContain('devx-idle-cosmos-layer');
    expect(inactiveHtml).not.toContain('devx-idle-cosmos-layer active');
    expect(inactiveHtml).not.toContain('<canvas');

    const activeHtml = renderToStaticMarkup(React.createElement(IdleCosmosCanvas, { active: true }));
    expect(activeHtml).toContain('devx-idle-cosmos-layer active');
    expect(activeHtml).toContain('devx-cosmos-stars-svg');
    expect(activeHtml).toContain('devx-cosmos-meteor');
    expect(activeHtml).not.toContain('<canvas');
  });

  it('keeps HalftoneImageCard transitions on explicit pixel width/height and smooth greeting idle hide', () => {
    const css = fs.readFileSync(path.join(APP_SRC, 'styles/global.css'), 'utf8');
    expect(css).toContain('transition: width 0.68s cubic-bezier(0.22, 1, 0.36, 1), height 0.68s cubic-bezier(0.22, 1, 0.36, 1);');
    expect(css).toContain('.devx-idle-cosmos-layer');
    expect(css).toContain('.devx-shell.is-idle-cosmos .devx-greeting-stage');
    expect(css).toContain('.devx-phrase-line.exiting');
    expect(css).toContain('.devx-phrase-line.entering');
    expect(css).not.toContain('.devx-shell.is-idle-cosmos .devx-home-center .devx-phrase-line');

    const cardSrc = fs.readFileSync(path.join(APP_SRC, 'components/HalftoneImageCard.tsx'), 'utf8');
    expect(cardSrc).toContain('width: `${targetW}px`');
    expect(cardSrc).toContain('height: `${targetH}px`');

    const wsSrc = fs.readFileSync(path.join(APP_SRC, 'features/chat/ChatWorkspace.tsx'), 'utf8');
    expect(wsSrc).toContain('(hadLiveImageGen && isInflight && !leadingImg.item)');
  });
});
