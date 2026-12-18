import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { classifyToolStep, LiveAssistantStatus, ThinkingSidePanel } from '../../features/chat/ChatMessageParts';

describe('Document step classification and animated status bar', () => {
  it('maps all document step kinds to dedicated labels and icons', () => {
    expect(classifyToolStep('', 'doc_excel').label).toBe('Собираю таблицу');
    expect(classifyToolStep('', 'doc_slides').label).toBe('Создаю презентацию');
    expect(classifyToolStep('', 'doc_word').label).toBe('Готовлю документ');
    expect(classifyToolStep('', 'doc_pdf').label).toBe('Собираю PDF');
    expect(classifyToolStep('', 'doc_inspect').label).toBe('Анализирую документ');
  });

  it('guards useHeldStep against re-holding already dismissed completed steps', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../features/chat/ChatMessageParts.tsx'),
      'utf8',
    );
    expect(src).toContain('dismissedStepIdRef');
    expect(src).toContain('latestDone.id !== dismissedStepIdRef.current');
  });

  it('renders animated running classes on LiveAssistantStatus and step details in ThinkingSidePanel', () => {
    const steps = [
      {
        id: 's1',
        name: 'xlsx_create',
        kind: 'doc_excel' as const,
        label: 'Собираю таблицу',
        detail: 'budget.xlsx · 2 листов',
        status: 'running' as const,
        at: 10,
      },
    ];
    const html = renderToStaticMarkup(
      React.createElement(LiveAssistantStatus, {
        streaming: true,
        hasContent: false,
        reasoning: 'Собираю финансовую таблицу',
        steps,
        sources: [],
        onOpenThinking: () => {},
        onOpenSources: () => {},
      }),
    );

    expect(html).toContain('devx-live-status-btn clickable running');
    expect(html).not.toContain('devx-live-icon-stage running');
    expect(html).toContain('Собираю финансовую таблицу');

    const panelHtml = renderToStaticMarkup(
      React.createElement(ThinkingSidePanel, {
        open: true,
        onClose: () => {},
        reasoning: 'Собираю финансовую таблицу',
        steps,
        sources: [],
        streaming: true,
      }),
    );
    expect(panelHtml).toContain('Собираю таблицу');
    expect(panelHtml).toContain('budget.xlsx · 2 листов');
  });
});
