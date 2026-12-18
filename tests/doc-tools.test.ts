import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ChatStore } from '../src/serve/chat-store.js';
import { executeChatTool } from '../src/serve/chat-tools.js';
import {
  createDocxBuffer,
  createPdfBuffer,
  createPptxBuffer,
  createXlsxBuffer,
  editXlsxBuffer,
} from '../src/serve/doc-tools.js';
import { extractOfficePreview, inspectDocumentBuffer } from '../src/serve/file-text.js';
import { PersonalStore } from '../src/serve/personal-store.js';

describe('Structured document tools', () => {
  it('creates and edits XLSX workbooks with formula evaluation and error detection', async () => {
    const created = await createXlsxBuffer({
      sheets: [
        {
          name: 'Budget',
          columns: ['Item', 'Qty', 'Price', 'Total'],
          rows: [
            ['Server', 2, 150, '=B2*C2'],
            ['Storage', 4, 25, '=B3*C3'],
            ['All', '', '', '=SUM(D2:D3)'],
          ],
          boldRows: [4],
        },
      ],
    });

    expect(created.errors).toEqual([]);
    expect(created.formulaCount).toBe(3);
    expect(created.sheetNames).toEqual(['Budget']);

    const preview = extractOfficePreview(created.buffer, 'xlsx');
    expect(preview?.format).toBe('sheets');
    if (preview?.format === 'sheets') {
      expect(preview.sheets[0].name).toBe('Budget');
      expect(preview.sheets[0].rows[1][3]).toBe('300');
      expect(preview.sheets[0].rows[3][3]).toBe('400');
      expect(preview.sheets[0].formulas?.['3,3']).toBe('=SUM(D2:D3)');
    }

    const edited = await editXlsxBuffer(created.buffer, {
      setCells: [{ sheet: 'Budget', cell: 'C2', value: 200 }],
      appendRows: [{ sheet: 'Budget', rows: [['Bad', 1, 0, '=1/C5']] }],
    });
    expect(edited.errors.some((e) => e.includes('#DIV/0!'))).toBe(true);

    const summary = await inspectDocumentBuffer(edited.buffer, 'budget.xlsx');
    expect(summary).toContain('Sheet "Budget"');
    expect(summary).toContain('=SUM(D2:D3)');
  });

  it('creates PPTX presentations with themes and speaker notes and inspects them', async () => {
    const pptx = await createPptxBuffer({
      title: 'Q4 Review',
      theme: 'executive-dark',
      slides: [
        { layout: 'title', title: 'Q4 Review', subtitle: 'Revenue & Growth' },
        {
          layout: 'kpi-cards',
          title: 'Key Metrics',
          kpis: [
            { label: 'ARR', value: '$2.4M', delta: '+34%' },
            { label: 'NPS', value: '68', delta: '+6' },
          ],
          notes: 'Highlight enterprise expansion.',
        },
      ],
    });

    expect(pptx.slideCount).toBe(2);
    const summary = await inspectDocumentBuffer(pptx.buffer, 'q4.pptx');
    expect(summary).toContain('Presentation, 2 slide(s)');
    expect(summary).toContain('Highlight enterprise expansion.');
  });

  it('creates DOCX and Cyrillic-safe PDF documents and inspects them', async () => {
    const docxBuf = await createDocxBuffer({
      title: 'Отчёт за год',
      blocks: [
        { type: 'heading', level: 1, text: 'Итоги' },
        { type: 'bullets', items: ['Рост выручки', 'Запуск мобильной версии'] },
        { type: 'table', headers: ['Отдел', 'План'], rows: [['Разработка', '100%']] },
      ],
    });
    const docxSummary = await inspectDocumentBuffer(docxBuf, 'report.docx');
    expect(docxSummary).toContain('Document,');
    expect(docxSummary).toContain('1 tables');

    const pdf = await createPdfBuffer({
      title: 'Сводка проекта',
      blocks: [
        { type: 'heading', level: 1, text: 'Основные выводы' },
        { type: 'paragraph', text: 'Система полностью готова к работе на ПК и Android.' },
        { type: 'table', headers: ['Модуль', 'Статус'], rows: [['XLSX', 'Готово']] },
      ],
    });
    expect(pdf.pageCount).toBeGreaterThanOrEqual(1);
    const pdfSummary = await inspectDocumentBuffer(pdf.buffer, 'summary.pdf');
    expect(pdfSummary).toContain('PDF, 1 page');
  });

  it('executes document tools in regular chats when spaceId is null', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-doc-tool-test-'));
    try {
      const chatStore = new ChatStore(tmpDir);
      const personalStore = new PersonalStore(tmpDir, chatStore);
      const blocks: string[] = [];
      const res = await executeChatTool(
        'xlsx_create',
        {
          filename: 'regular-chat.xlsx',
          sheets: [{ name: 'Data', rows: [['A', 'B'], [1, 2]] }],
        },
        {
          chatId: 'test-chat',
          spaceId: null,
          spaceKind: null,
          chatStore,
          personalStore,
          onGeneratedFileBlock: (b) => blocks.push(b),
          broadcast: () => {},
        },
      );
      expect(res).not.toBeNull();
      expect(res).toContain('regular-chat.xlsx');
      expect(blocks.length).toBe(1);
      expect(personalStore.listLibrary().some((it) => it.name === 'regular-chat.xlsx')).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
