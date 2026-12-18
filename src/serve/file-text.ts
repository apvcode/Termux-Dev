import * as zlib from 'node:zlib';
import { PDFDocument } from 'pdf-lib';

export const OFFICE_EXTENSIONS = new Set([
  'docx',
  'docm',
  'xlsx',
  'xlsm',
  'pptx',
  'odt',
  'ods',
  'odp',
]);

interface ZipEntryMeta {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function parseZipDirectory(buf: Buffer): ZipEntryMeta[] | null {
  if (buf.length < 22) return null;
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > eocdOffset) return null;

  const entries: ZipEntryMeta[] = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries && pos + 46 <= cdOffset + cdSize; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const nameStart = pos + 46;
    if (nameStart + nameLen > buf.length) break;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    pos = nameStart + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readZipEntryBuffer(buf: Buffer, entry: ZipEntryMeta): Buffer | null {
  const off = entry.localHeaderOffset;
  if (off + 30 > buf.length || buf.readUInt32LE(off) !== 0x04034b50) return null;
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) return null;
  const slice = buf.subarray(dataStart, dataEnd);
  if (entry.method === 0) return slice;
  if (entry.method === 8) return zlib.inflateRawSync(slice);
  return null;
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function xmlToText(xml: string, breaks: RegExp): string {
  return unescapeXml(xml.replace(breaks, '\n').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n');
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
  if (!letters) return -1;
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function indexToColLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || 'A';
}

function parseWorkbookSheetNames(workbookXml: string | null): string[] {
  if (!workbookXml) return [];
  return Array.from(workbookXml.matchAll(/<sheet\b[^>]*name="([^"]+)"/g)).map((m) =>
    unescapeXml(m[1]),
  );
}

function digitsOf(name: string): number {
  const digits = name.replace(/\D+/g, '');
  return digits ? Number.parseInt(digits, 10) : 0;
}

/**
 * Extracts readable text from Office/OpenDocument ZIP-XML files (`docx`, `docm`,
 * `xlsx`, `xlsm`, `pptx`, `odt`, `ods`, `odp`), matching Android's `FileText.office`.
 */
export function extractOfficeText(buf: Buffer, extension: string, limit: number): string | null {
  try {
    const ext = extension.toLowerCase();
    if (!OFFICE_EXTENSIONS.has(ext)) return null;
    const entries = parseZipDirectory(buf);
    if (!entries) return null;
    const byName = new Map(entries.map((e) => [e.name, e]));

    const readText = (name: string): string | null => {
      const entry = byName.get(name);
      if (!entry) return null;
      const data = readZipEntryBuffer(buf, entry);
      return data ? data.toString('utf8') : null;
    };

    const matchingNames = (re: RegExp): string[] =>
      entries
        .map((e) => e.name)
        .filter((n) => re.test(n))
        .sort((a, b) => digitsOf(a) - digitsOf(b));

    let text: string | null = null;
    if (ext === 'docx' || ext === 'docm') {
      const xml = readText('word/document.xml');
      if (xml) text = xmlToText(xml, /<\/w:p>|<w:br\/>|<w:tab\/>/g);
    } else if (ext === 'pptx') {
      const slides = matchingNames(/^ppt\/slides\/slide\d+\.xml$/);
      if (slides.length > 0) {
        text = slides
          .map((n) => {
            const idx = digitsOf(n);
            const body = xmlToText(readText(n) ?? '', /<\/a:p>/g);
            const notesXml = readText(`ppt/notesSlides/notesSlide${idx}.xml`);
            const notes = notesXml ? xmlToText(notesXml, /<\/a:p>/g).replace(/^\d+\s*$/gm, '').trim() : '';
            return `-- Slide ${idx}\n${body}${notes ? `\n[Notes: ${notes}]` : ''}`;
          })
          .join('\n\n');
      }
    } else if (ext === 'odt' || ext === 'ods' || ext === 'odp') {
      const xml = readText('content.xml');
      if (xml) text = xmlToText(xml, /<\/text:p>|<\/text:h>|<text:line-break\/>|<\/table:table-row>/g);
    } else if (ext === 'xlsx' || ext === 'xlsm') {
      const sharedXml = readText('xl/sharedStrings.xml');
      const shared: string[] = [];
      if (sharedXml) {
        for (const si of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
          let cellText = '';
          for (const t of si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)) {
            cellText += t[1];
          }
          shared.push(unescapeXml(cellText));
        }
      }
      const sheetTitles = parseWorkbookSheetNames(readText('xl/workbook.xml'));
      const sheets = matchingNames(/^xl\/worksheets\/sheet\d+\.xml$/);
      if (sheets.length > 0) {
        text = sheets
          .map((n, sIdx) => {
            const sheetXml = readText(n) ?? '';
            const rows: string[] = [];
            for (const rowMatch of sheetXml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
              if (rows.length >= 2000) break;
              const cells: string[] = [];
              for (const cellMatch of rowMatch[1].matchAll(/<c(?:\s+([^>]*?))?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
                const attrs = cellMatch[1] ?? '';
                const body = cellMatch[2] ?? '';
                const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
                const colIdx = refMatch ? colRefToIndex(refMatch[1]) : cells.length;
                while (colIdx > cells.length && cells.length < 128) cells.push('');
                const fMatch = body.match(/<f[^>]*>([\s\S]*?)<\/f>/);
                const vMatch = body.match(/<v>([\s\S]*?)<\/v>/);
                let val = '';
                if (attrs.includes('t="s"')) {
                  const idx = vMatch ? Number.parseInt(vMatch[1], 10) : -1;
                  val = Number.isFinite(idx) && idx >= 0 && idx < shared.length ? shared[idx] : '';
                } else if (attrs.includes('t="inlineStr"')) {
                  val = Array.from(body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g))
                    .map((m) => unescapeXml(m[1]))
                    .join('');
                } else if (vMatch) {
                  val = unescapeXml(vMatch[1]);
                } else {
                  const tMatch = body.match(/<t[^>]*>([\s\S]*?)<\/t>/);
                  val = tMatch ? unescapeXml(tMatch[1]) : '';
                }
                if (fMatch && fMatch[1].trim()) {
                  const formula = `=${unescapeXml(fMatch[1].trim())}`;
                  val = val ? `${val} [${formula}]` : formula;
                }
                if (colIdx >= 0 && colIdx < 128) cells[colIdx] = val;
                else cells.push(val);
              }
              rows.push(cells.join('\t'));
            }
            const title = sheetTitles[sIdx];
            return `${title ? `-- Sheet: ${title}` : `-- Sheet ${digitsOf(n)}`}\n${rows.join('\n')}`;
          })
          .join('\n\n');
      }
    }

    const trimmed = text?.trim();
    if (!trimmed) return null;
    return trimmed.slice(0, limit);
  } catch {
    return null;
  }
}

/** Lists non-directory entries of a ZIP archive so the model can see archive contents. */
export function listZipEntries(
  buf: Buffer,
  maxEntries = 200,
): Array<{ name: string; size: number }> | null {
  try {
    const entries = parseZipDirectory(buf);
    if (!entries) return null;
    return entries
      .filter((e) => !e.name.endsWith('/'))
      .slice(0, maxEntries)
      .map((e) => ({ name: e.name, size: e.uncompressedSize }));
  } catch {
    return null;
  }
}

export type OfficePreviewPayload =
  | {
      format: 'slides';
      slides: Array<{
        index: number;
        title: string;
        blocks: Array<{ text: string; level: number; isBullet: boolean }>;
        notes?: string;
      }>;
    }
  | {
      format: 'document';
      blocks: Array<
        | { type: 'heading'; level: number; text: string }
        | { type: 'paragraph'; text: string }
        | { type: 'list-item'; text: string }
        | { type: 'table'; rows: string[][] }
      >;
    }
  | {
      format: 'sheets';
      sheets: Array<{ name: string; rows: string[][]; formulas?: Record<string, string> }>;
    };

function extractParagraphText(xml: string): string {
  return unescapeXml(xml.replace(/<w:tab\/>/g, '  ').replace(/<w:br\/>|<a:br\/>/g, '\n').replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function extractOfficePreview(buf: Buffer, extension: string): OfficePreviewPayload | null {
  try {
    const ext = extension.toLowerCase();
    if (!OFFICE_EXTENSIONS.has(ext)) return null;
    const entries = parseZipDirectory(buf);
    if (!entries) return null;
    const byName = new Map(entries.map((e) => [e.name, e]));
    const readText = (name: string): string | null => {
      const entry = byName.get(name);
      if (!entry) return null;
      const data = readZipEntryBuffer(buf, entry);
      return data ? data.toString('utf8') : null;
    };
    const matchingNames = (re: RegExp): string[] =>
      entries
        .map((e) => e.name)
        .filter((n) => re.test(n))
        .sort((a, b) => digitsOf(a) - digitsOf(b));

    if (ext === 'pptx') {
      const slideNames = matchingNames(/^ppt\/slides\/slide\d+\.xml$/);
      if (slideNames.length === 0) return null;
      const slides = slideNames.map((n) => {
        const index = digitsOf(n);
        const xml = readText(n) ?? '';
        let title = '';
        const blocks: Array<{ text: string; level: number; isBullet: boolean }> = [];

        for (const sp of xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)) {
          const shapeXml = sp[0];
          const isTitleShape = /<p:ph\b[^>]*type="(?:title|ctrTitle|subTitle)"/i.test(shapeXml);
          const isCtrOrMainTitle = /<p:ph\b[^>]*type="(?:title|ctrTitle)"/i.test(shapeXml);
          for (const pMatch of shapeXml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
            const pInner = pMatch[1];
            const text = extractParagraphText(pInner);
            if (!text) continue;
            if (isCtrOrMainTitle && !title) {
              title = text;
              continue;
            }
            const lvlMatch = pInner.match(/<a:pPr\b[^>]*lvl="(\d)"/);
            const level = lvlMatch ? Number.parseInt(lvlMatch[1], 10) : 0;
            const hasNoBullet = /<a:buNone\b/.test(pInner);
            const hasBullet = /<a:buChar\b|<a:buAutoNum\b/.test(pInner);
            blocks.push({ text, level, isBullet: !isTitleShape && !hasNoBullet && (hasBullet || level > 0 || blocks.length > 0) });
          }
        }
        if (!title && blocks.length > 0) {
          title = blocks.shift()!.text;
        }
        const notesXml = readText(`ppt/notesSlides/notesSlide${index}.xml`);
        const notes = notesXml
          ? Array.from(notesXml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g))
              .map((m) => extractParagraphText(m[1]))
              .filter((t) => t && !/^\d+$/.test(t))
              .join('\n')
          : undefined;
        return { index, title: title || `Слайд ${index}`, blocks, ...(notes ? { notes } : {}) };
      });
      return { format: 'slides', slides };
    }

    if (ext === 'docx' || ext === 'docm') {
      const xml = readText('word/document.xml');
      if (!xml) return null;
      const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*)<\/w:body>/);
      const body = bodyMatch ? bodyMatch[1] : xml;
      const blocks: Extract<OfficePreviewPayload, { format: 'document' }>['blocks'] = [];
      let pos = 0;
      const tokenRe = /(<w:tbl\b[\s\S]*?<\/w:tbl>)|(<w:p\b[\s\S]*?<\/w:p>)/g;
      for (const m of body.matchAll(tokenRe)) {
        if ((m.index ?? 0) < pos) continue;
        pos = (m.index ?? 0) + m[0].length;
        if (m[1]) {
          const rows: string[][] = [];
          for (const tr of m[1].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)) {
            const row: string[] = [];
            for (const tc of tr[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)) {
              const cellText = Array.from(tc[0].matchAll(/<w:p\b[\s\S]*?<\/w:p>/g))
                .map((pm) => extractParagraphText(pm[0]))
                .filter(Boolean)
                .join(' ');
              row.push(cellText);
            }
            if (row.some(Boolean)) rows.push(row);
          }
          if (rows.length > 0) blocks.push({ type: 'table', rows });
        } else if (m[2]) {
          const pXml = m[2];
          const text = extractParagraphText(pXml);
          if (!text) continue;
          const styleMatch = pXml.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/i);
          const style = styleMatch?.[1] ?? '';
          const hMatch = style.match(/(?:Heading|Заголовок)\s*(\d)/i);
          if (hMatch) {
            blocks.push({ type: 'heading', level: Math.min(4, Math.max(1, Number.parseInt(hMatch[1], 10))), text });
          } else if (/^Title$/i.test(style)) {
            blocks.push({ type: 'heading', level: 1, text });
          } else if (/^Subtitle$/i.test(style)) {
            blocks.push({ type: 'heading', level: 2, text });
          } else if (/<w:numPr\b/.test(pXml)) {
            blocks.push({ type: 'list-item', text });
          } else {
            blocks.push({ type: 'paragraph', text });
          }
        }
      }
      return { format: 'document', blocks };
    }

    if (ext === 'xlsx' || ext === 'xlsm') {
      const sharedXml = readText('xl/sharedStrings.xml');
      const shared: string[] = [];
      if (sharedXml) {
        for (const si of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
          let cellText = '';
          for (const t of si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)) cellText += t[1];
          shared.push(unescapeXml(cellText));
        }
      }
      const workbookXml = readText('xl/workbook.xml') ?? '';
      const sheetTitles = parseWorkbookSheetNames(workbookXml);
      const sheetPaths = matchingNames(/^xl\/worksheets\/sheet\d+\.xml$/);
      if (sheetPaths.length === 0) return null;
      const sheets = sheetPaths.map((n, idx) => {
        const sheetXml = readText(n) ?? '';
        const rows: string[][] = [];
        const formulas: Record<string, string> = {};
        for (const rowMatch of sheetXml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
          if (rows.length >= 1000) break;
          const cells: string[] = [];
          const rowFormulas: Record<number, string> = {};
          for (const cellMatch of rowMatch[1].matchAll(/<c(?:\s+([^>]*?))?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const attrs = cellMatch[1] ?? '';
            const body = cellMatch[2] ?? '';
            const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
            const colIdx = refMatch ? colRefToIndex(refMatch[1]) : cells.length;
            while (colIdx > cells.length && cells.length < 128) cells.push('');
            const fMatch = body.match(/<f[^>]*>([\s\S]*?)<\/f>/);
            const vMatch = body.match(/<v>([\s\S]*?)<\/v>/);
            let val = '';
            if (attrs.includes('t="s"')) {
              const sIdx = vMatch ? Number.parseInt(vMatch[1], 10) : -1;
              val = Number.isFinite(sIdx) && sIdx >= 0 && sIdx < shared.length ? shared[sIdx] : '';
            } else if (attrs.includes('t="inlineStr"')) {
              val = Array.from(body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g))
                .map((m) => unescapeXml(m[1]))
                .join('');
            } else if (vMatch) {
              val = unescapeXml(vMatch[1]);
            } else {
              const tMatch = body.match(/<t[^>]*>([\s\S]*?)<\/t>/);
              val = tMatch ? unescapeXml(tMatch[1]) : '';
            }
            if (fMatch && fMatch[1].trim()) {
              const formula = `=${unescapeXml(fMatch[1].trim())}`;
              const targetCol = colIdx >= 0 && colIdx < 128 ? colIdx : cells.length;
              rowFormulas[targetCol] = formula;
              if (!val) val = formula;
            }
            if (colIdx >= 0 && colIdx < 128) cells[colIdx] = val;
            else cells.push(val);
          }
          if (cells.some((c) => c !== '')) {
            const rowIdx = rows.length;
            for (const [cStr, f] of Object.entries(rowFormulas)) {
              formulas[`${rowIdx},${cStr}`] = f;
            }
            rows.push(cells);
          }
        }
        return {
          name: sheetTitles[idx] || `Sheet ${idx + 1}`,
          rows,
          ...(Object.keys(formulas).length > 0 ? { formulas } : {}),
        };
      });
      return { format: 'sheets', sheets };
    }

    if (ext === 'odt' || ext === 'ods' || ext === 'odp') {
      const fallback = extractOfficeText(buf, ext, 200_000);
      if (!fallback) return null;
      if (ext === 'odp') {
        const slides = fallback.split(/\n{2,}/).map((chunk, i) => {
          const lines = chunk.split('\n').filter(Boolean);
          return {
            index: i + 1,
            title: lines[0] || `Слайд ${i + 1}`,
            blocks: lines.slice(1).map((text) => ({ text, level: 0, isBullet: true })),
          };
        });
        return { format: 'slides', slides };
      }
      return {
        format: 'document',
        blocks: fallback
          .split(/\n{2,}/)
          .filter(Boolean)
          .map((text) => ({ type: 'paragraph' as const, text })),
      };
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Produces a compact structural summary of a document (`.xlsx`, `.xlsm`, `.pptx`,
 * `.docx`, `.pdf`, `.csv`, `.tsv`) so the AI can inspect layout, sheets, formulas,
 * slide outlines, headings, or PDF form fields before editing.
 */
export async function inspectDocumentBuffer(buf: Buffer, filename: string): Promise<string> {
  const dot = filename.lastIndexOf('.');
  const ext = dot >= 0 ? filename.slice(dot + 1).toLowerCase() : '';

  if (ext === 'pdf') {
    try {
      const pdf = await PDFDocument.load(buf, { ignoreEncryption: true });
      const pages = pdf.getPages();
      const lines: string[] = [
        `Document: ${filename} (PDF, ${pages.length} page${pages.length === 1 ? '' : 's'})`,
      ];
      const title = pdf.getTitle();
      const author = pdf.getAuthor();
      if (title) lines.push(`Title: ${title}`);
      if (author) lines.push(`Author: ${author}`);
      pages.slice(0, 12).forEach((p, idx) => {
        const { width, height } = p.getSize();
        lines.push(`- Page ${idx + 1}: ${Math.round(width)}x${Math.round(height)} pt`);
      });
      if (pages.length > 12) lines.push(`... (${pages.length - 12} more pages)`);
      try {
        const form = pdf.getForm();
        const fields = form.getFields();
        if (fields.length > 0) {
          lines.push(`Form fields (${fields.length}): ${fields.slice(0, 25).map((f) => f.getName()).join(', ')}`);
        }
      } catch {
        // No AcroForm
      }
      return lines.join('\n');
    } catch (err: any) {
      return `Could not inspect PDF "${filename}": ${err?.message || String(err)}`;
    }
  }

  if (ext === 'csv' || ext === 'tsv') {
    const sep = ext === 'tsv' ? '\t' : ',';
    const raw = buf.toString('utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
    const sample = lines.slice(0, 8).map((l, i) => `  Row ${i + 1}: ${l.split(sep).slice(0, 12).join(' | ')}`);
    return [
      `Document: ${filename} (${ext.toUpperCase()}, ${lines.length} non-empty lines)`,
      ...sample,
    ].join('\n');
  }

  const preview = extractOfficePreview(buf, ext);
  if (!preview) {
    const fallback = extractOfficeText(buf, ext, 4000);
    if (fallback) return `Document: ${filename}\n\n${fallback}`;
    return `Could not inspect "${filename}" (${ext || 'unknown'}).`;
  }

  if (preview.format === 'sheets') {
    const out: string[] = [`Document: ${filename} (Workbook, ${preview.sheets.length} sheet(s))`];
    for (const sh of preview.sheets) {
      const colCount = Math.max(0, ...sh.rows.map((r) => r.length));
      const fEntries = Object.entries(sh.formulas ?? {});
      out.push(`\nSheet "${sh.name}": ${sh.rows.length} rows x ${colCount} cols, ${fEntries.length} formula(s)`);
      sh.rows.slice(0, 10).forEach((row, rIdx) => {
        const formatted = row
          .slice(0, 12)
          .map((val, cIdx) => {
            const f = sh.formulas?.[`${rIdx},${cIdx}`];
            const ref = `${indexToColLetters(cIdx)}${rIdx + 1}`;
            return f ? `${ref}=${val}[${f}]` : `${ref}=${val}`;
          })
          .join(' | ');
        out.push(`  ${formatted}`);
      });
      if (sh.rows.length > 10) out.push(`  ... (${sh.rows.length - 10} more rows)`);
      if (fEntries.length > 0) {
        out.push(
          `  Formulas sample: ${fEntries
            .slice(0, 12)
            .map(([k, f]) => {
              const [r, c] = k.split(',').map(Number);
              return `${indexToColLetters(c)}${r + 1}:${f}`;
            })
            .join(', ')}`,
        );
      }
    }
    return out.join('\n');
  }

  if (preview.format === 'slides') {
    const out: string[] = [`Document: ${filename} (Presentation, ${preview.slides.length} slide(s))`];
    for (const sl of preview.slides) {
      out.push(`\nSlide ${sl.index}: ${sl.title}`);
      for (const b of sl.blocks.slice(0, 6)) {
        out.push(`  ${'  '.repeat(Math.min(2, b.level))}${b.isBullet ? '- ' : ''}${b.text.slice(0, 160)}`);
      }
      if (sl.blocks.length > 6) out.push(`  ... (${sl.blocks.length - 6} more lines)`);
      if (sl.notes) out.push(`  [Notes]: ${sl.notes.slice(0, 200)}`);
    }
    return out.join('\n');
  }

  const headings = preview.blocks.filter((b) => b.type === 'heading');
  const tables = preview.blocks.filter((b) => b.type === 'table');
  const out: string[] = [
    `Document: ${filename} (Document, ${preview.blocks.length} blocks, ${headings.length} headings, ${tables.length} tables)`,
  ];
  for (const b of preview.blocks.slice(0, 25)) {
    if (b.type === 'heading') out.push(`${'#'.repeat(b.level)} ${b.text}`);
    else if (b.type === 'table') out.push(`[Table: ${b.rows.length}x${b.rows[0]?.length ?? 0}] ${b.rows[0]?.join(' | ') ?? ''}`);
    else if (b.type === 'list-item') out.push(`- ${b.text.slice(0, 140)}`);
    else out.push(b.text.slice(0, 160));
  }
  if (preview.blocks.length > 25) out.push(`... (${preview.blocks.length - 25} more blocks)`);
  return out.join('\n');
}
