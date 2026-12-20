import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  convertDocumentBuffer,
  createCheatsheetPdfBuffer,
  createDocxBuffer,
  createPdfBuffer,
  createPptxBuffer,
  createXlsxBuffer,
  diffDocuments,
  editDocxBuffer,
  editPdfBuffer,
  parsePageRanges,
} from '../../../../../src/serve/doc-tools';
import {
  evaluateSimpleSheetFormulas,
  extractOfficePreview,
  inspectDocumentBuffer,
} from '../../../../../src/serve/file-text';

describe('doc-tools extended suite', () => {
  it('parses page ranges accurately', () => {
    expect(parsePageRanges('1-3, 5, 3, 99', 6)).toEqual([1, 2, 3, 5]);
    expect(parsePageRanges('', 4)).toEqual([1, 2, 3, 4]);
    expect(parsePageRanges('4-2', 5)).toEqual([4, 3, 2]);
  });

  it('edits an existing DOCX (replacements + append)', async () => {
    const base = await createDocxBuffer({
      title: 'Договор {{NUM}}',
      blocks: [{ type: 'paragraph', text: 'Клиент: {{NAME}}' }],
    });
    const edited = await editDocxBuffer(base, {
      replacements: { '{{NUM}}': '42', '{{NAME}}': 'Илья' },
      append_paragraphs: [{ text: 'Дополнение', heading: 2 }, { text: 'Пункт один', bullet: true }],
      append_table: { headers: ['A', 'B'], rows: [['1', '2']] },
    });
    expect(edited.replacementsCount).toBeGreaterThanOrEqual(2);
    expect(edited.appendedCount).toBe(3);
    expect(edited.buffer.length).toBeGreaterThan(base.length);
  });

  it('merges, extracts, deletes, and rotates PDF pages', async () => {
    const pdf1 = await createPdfBuffer({
      title: 'One',
      blocks: [
        { type: 'paragraph', text: 'Page 1' },
        { type: 'pageBreak' },
        { type: 'paragraph', text: 'Page 2' },
      ],
    });
    const pdf2 = await createPdfBuffer({
      title: 'Two',
      blocks: [{ type: 'paragraph', text: 'Page 3' }],
    });

    const merged = await editPdfBuffer({ action: 'merge', sourceBuffers: [pdf1.buffer, pdf2.buffer] });
    expect(merged.pageCount).toBe(3);

    const extracted = await editPdfBuffer({ action: 'extract', sourceBuffer: merged.buffer, pages: '1,3' });
    expect(extracted.pageCount).toBe(2);

    const deleted = await editPdfBuffer({ action: 'delete', sourceBuffer: merged.buffer, pages: '2' });
    expect(deleted.pageCount).toBe(2);

    const rotated = await editPdfBuffer({ action: 'rotate', sourceBuffer: merged.buffer, pages: '1', angle: 90 });
    expect(rotated.pageCount).toBe(3);
  });

  it('diffs two Excel workbooks and detects changed cells', async () => {
    const wbA = await createXlsxBuffer({
      sheets: [{ name: 'Data', columns: ['Item', 'Price'], rows: [['Apple', 100]] }],
    });
    const wbB = await createXlsxBuffer({
      sheets: [{ name: 'Data', columns: ['Item', 'Price'], rows: [['Apple', 125]] }],
    });
    const diff = await diffDocuments(
      { buffer: wbA.buffer, filename: 'a.xlsx' },
      { buffer: wbB.buffer, filename: 'b.xlsx' },
    );
    expect(diff).toContain('B2');
    expect(diff).toContain('100');
    expect(diff).toContain('125');
  });

  it('converts CSV <-> XLSX and Markdown -> PDF', async () => {
    const csv = Buffer.from('Name,Score\nAlice,95\nBob,88\n', 'utf8');
    const xlsx = await convertDocumentBuffer({ buffer: csv, filename: 'grades.csv' }, 'xlsx');
    expect(xlsx.ext).toBe('xlsx');
    expect(xlsx.buffer.length).toBeGreaterThan(100);

    const backCsv = await convertDocumentBuffer({ buffer: xlsx.buffer, filename: 'grades.xlsx' }, 'csv');
    expect(backCsv.ext).toBe('csv');
    expect(backCsv.buffer.toString('utf8')).toContain('Alice');

    const md = Buffer.from('# Формулы\n- $E = mc^2$\n- $F = ma$\n', 'utf8');
    const pdf = await convertDocumentBuffer({ buffer: md, filename: 'notes.md' }, 'pdf');
    expect(pdf.ext).toBe('pdf');
    expect(pdf.buffer.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('generates a 1-page printable PDF cheatsheet', async () => {
    const out = await createCheatsheetPdfBuffer('Физика', '# Механика\n- F = ma\n- E = mv^2 / 2\n');
    expect(out.pageCount).toBe(1);
    expect(out.buffer.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('decodes numeric XML character entities (Cyrillic and ₽) in XLSX previews', async () => {
    const zip = new JSZip();
    zip.file(
      'xl/workbook.xml',
      '<?xml version="1.0"?><workbook><sheets><sheet name="&#1050;&#1086;&#1092;&#1077;" sheetId="1"/></sheets></workbook>',
    );
    zip.file(
      'xl/worksheets/sheet1.xml',
      '<?xml version="1.0"?><worksheet><sheetData><row r="1">' +
        '<c r="A1" t="inlineStr"><is><t>&#1053;&#1072;&#1087;&#1080;&#1090;&#1086;&#1082;</t></is></c>' +
        '<c r="B1" t="inlineStr"><is><t>&#1062;&#1077;&#1085;&#1072;, &#8381;</t></is></c>' +
        '<c r="C1" t="inlineStr"><is><t>&#x0421;&#x0443;&#x043C;&#x043C;&#x0430;</t></is></c>' +
        '</row></sheetData></worksheet>',
    );
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    const inspected = await inspectDocumentBuffer(buf, 'test.xlsx');
    expect(inspected).toContain('Кофе');
    expect(inspected).toContain('Напиток');
    expect(inspected).toContain('Цена, ₽');
    expect(inspected).toContain('Сумма');
  });

  it('embeds real pie/bar charts into XLSX and parses them back in extractOfficePreview', async () => {
    const out = await createXlsxBuffer({
      sheets: [
        {
          name: 'Бюджет',
          columns: ['Категория', 'Цена'],
          rows: [
            ['GPU', 95000],
            ['CPU', 42000],
            ['RAM', null],
          ],
          formulas: {
            B4: '=16*750',
          },
          charts: [
            {
              type: 'pie',
              title: 'Расходы на железо',
              categoriesRange: 'A2:A4',
              valuesRange: 'B2:B4',
            },
            {
              type: 'bar',
              title: 'Сравнение',
              categoriesRange: 'A2:A4',
              valuesRange: 'B2:B4',
            },
          ],
        },
      ],
    });
    expect(out.chartCount).toBe(2);
    const preview = extractOfficePreview(out.buffer, 'xlsx');
    expect(preview?.format).toBe('sheets');
    if (preview?.format === 'sheets') {
      expect(preview.sheets[0].charts?.length).toBe(2);
      const pie = preview.sheets[0].charts![0];
      expect(pie.type).toBe('pie');
      expect(pie.title).toBe('Расходы на железо');
      expect(pie.categories).toEqual(['GPU', 'CPU', 'RAM']);
      expect(pie.series[0].values).toEqual([95000, 42000, 12000]);
    }
  });

  it('evaluates uncached Excel formulas in preview fallback', () => {
    const rows = [
      ['Item', 'Qty', 'Price', 'Total'],
      ['DDR5', '64', '750', '=B2*C2'],
      ['SSD', '1', '18000', '=B3*C3'],
      ['Sum', '', '', '=SUM(D2:D3)'],
    ];
    const formulas = { '1,3': '=B2*C2', '2,3': '=B3*C3', '3,3': '=SUM(D2:D3)' };
    evaluateSimpleSheetFormulas(rows, formulas);
    expect(rows[1][3]).toBe('48000');
    expect(rows[2][3]).toBe('18000');
    expect(rows[3][3]).toBe('66000');
  });

  it('extracts charts and tables from PPTX slides', async () => {
    const pptx = await createPptxBuffer({
      title: 'Тест',
      slides: [
        {
          layout: 'chart',
          title: 'Продажи',
          chart: {
            type: 'pie',
            categories: ['Q1', 'Q2'],
            series: [{ name: 'Выручка', values: [120, 180] }],
          },
        },
        {
          layout: 'table',
          title: 'Таблица',
          table: { headers: ['A', 'B'], rows: [['1', '2']] },
        },
      ],
    });
    const preview = extractOfficePreview(pptx.buffer, 'pptx');
    expect(preview?.format).toBe('slides');
    if (preview?.format === 'slides') {
      expect(preview.slides[0].charts?.length).toBe(1);
      expect(preview.slides[0].charts![0].type).toBe('pie');
      expect(preview.slides[0].charts![0].categories).toEqual(['Q1', 'Q2']);
      expect(preview.slides[1].tables?.length).toBe(1);
      expect(preview.slides[1].tables![0].rows).toEqual([
        ['A', 'B'],
        ['1', '2'],
      ]);
    }
  });
});
