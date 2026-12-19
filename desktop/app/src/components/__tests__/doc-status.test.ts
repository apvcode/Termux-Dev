import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { classifyToolStep, LiveAssistantStatus, ThinkingSidePanel } from '../../features/chat/ChatMessageParts';
import { FileTypeIcon } from '../FileTypeIcon';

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
    expect(panelHtml).toContain('<linearGradient');
    const stepIconHtml = renderToStaticMarkup(
      React.createElement(classifyToolStep('', 'doc_excel', 'budget.xlsx', 'xlsx_create').icon, { size: 18 }),
    );
    expect(stepIconHtml).toContain('<linearGradient');
  });

  it('detects specific document actions and renders colored Fluent SVG icons', () => {
    expect(classifyToolStep('', 'doc_excel', 'report.xlsx', 'xlsx_edit').label).toBe('Редактирую таблицу');
    expect(classifyToolStep('', 'doc_word', 'brief.docx', 'docx_edit').label).toBe('Редактирую документ');
    expect(classifyToolStep('', 'doc_inspect', 'LLM-benchmarks-dec-2026.xlsx').label).toBe('Анализирую таблицу');
    expect(classifyToolStep('', 'doc_inspect', 'report.docx').label).toBe('Анализирую документ Word');
    expect(classifyToolStep('', 'doc_inspect', 'deck.pptx').label).toBe('Анализирую презентацию');
    expect(classifyToolStep('', 'doc_inspect', 'spec.pdf').label).toBe('Анализирую PDF');
    expect(classifyToolStep('', 'file', 'metrics.xlsx').label).toBe('Читаю таблицу');
    expect(classifyToolStep('', 'file', 'notes.docx').label).toBe('Читаю документ Word');
    expect(classifyToolStep('', 'file', 'pitch.pptx').label).toBe('Читаю презентацию');
    expect(classifyToolStep('', 'file', 'manual.pdf').label).toBe('Читаю PDF');

    const docxSvg = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: 'report.docx', size: 32 }));
    const xlsxSvg = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: 'LLM-benchmarks-dec-2026.xlsx', size: 32 }));
    const pptxSvg = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: 'slides.pptx', size: 32 }));
    const pdfSvg = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: 'manual.pdf', size: 32 }));
    const csvSvg = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: 'data.csv', size: 32 }));
    const epubSvg = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: 'book.epub', size: 32 }));

    for (const svg of [docxSvg, xlsxSvg, pptxSvg, pdfSvg, csvSvg, epubSvg]) {
      expect(svg).toContain('<linearGradient');
      expect(svg).toContain('viewBox="0 0 32 32"');
    }
    expect(pdfSvg).toContain('>PDF<');
    expect(docxSvg).toContain('#3A7BFF');
    expect(xlsxSvg).toContain('#28A964');
    expect(pptxSvg).toContain('#F25E32');
  });
});
