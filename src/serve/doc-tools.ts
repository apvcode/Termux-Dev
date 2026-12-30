import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import fontkit from '@pdf-lib/fontkit';
import {
  AlignmentType,
  BorderStyle,
  Document as DocxDocument,
  Footer,
  Header,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import PptxGenJS from 'pptxgenjs';
import type { ToolDefinition } from '../core/types.js';
import type { ChatStore } from './chat-store.js';
import { inspectDocumentBuffer } from './file-text.js';
import type { PersonalStore } from './personal-store.js';

const execFileAsync = promisify(execFile);

export interface DocToolContext {
  chatId: string;
  messageId?: string;
  spaceId: string | null;
  chatStore: ChatStore;
  personalStore?: PersonalStore;
  onGeneratedFileBlock?: (blockMarkdown: string) => void;
}

const MIME_MAP: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  csv: 'text/csv',
};

function ensureExt(filename: string, ext: string): string {
  const clean = path.basename(String(filename || `document.${ext}`).trim() || `document.${ext}`);
  return clean.toLowerCase().endsWith(`.${ext}`) ? clean : `${clean}.${ext}`;
}

function resolveDocumentBuffer(
  source: string,
  ctx: Pick<DocToolContext, 'chatId' | 'chatStore' | 'personalStore'>,
): { buffer: Buffer; filename: string } | null {
  const raw = String(source || '').trim();
  if (!raw) return null;

  // 1. artifact:<id> or library id/name
  if (ctx.personalStore) {
    const artId = raw.startsWith('artifact:') ? raw.slice('artifact:'.length).trim() : raw;
    const libById = ctx.personalStore.getLibraryFile(artId);
    if (libById && libById.blobHash) {
      const b = ctx.chatStore.readBlob(libById.blobHash);
      if (b) return { buffer: b, filename: libById.name };
    }
    const items = ctx.personalStore.listLibrary();
    const byName = items.find((it) => it.name.toLowerCase() === raw.toLowerCase());
    if (byName && byName.blobHash) {
      const b = ctx.chatStore.readBlob(byName.blobHash);
      if (b) return { buffer: b, filename: byName.name };
    }
  }

  // 2. Chat attachments
  try {
    const full = ctx.chatStore.getChatData(ctx.chatId);
    if (full) {
      for (const att of Object.values(full.attachments ?? {})) {
        if (
          att.id === raw ||
          att.name.toLowerCase() === raw.toLowerCase() ||
          att.name.toLowerCase().includes(raw.toLowerCase())
        ) {
          const b = ctx.chatStore.readBlob(att.blobHash);
          if (b) return { buffer: b, filename: att.name };
        }
      }
    }
  } catch {
    // ignore
  }

  // 3. Local file path
  const resolved = path.resolve(process.cwd(), raw.replace(/^~(?=[\\/]|$)/, os.homedir()));
  if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    return { buffer: fs.readFileSync(resolved), filename: path.basename(resolved) };
  }
  return null;
}

function saveArtifactAndEmit(
  buffer: Buffer,
  filename: string,
  ext: string,
  ctx: DocToolContext,
): { artifactId: string; path?: string } {
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  if (ctx.personalStore) {
    const item = ctx.personalStore.uploadLibraryFile({
      name: filename,
      mime,
      dataBase64: buffer.toString('base64'),
    });
    const block = `\`\`\`devx-file\n${item.id}\n\`\`\``;
    ctx.onGeneratedFileBlock?.(block);
    return { artifactId: item.id };
  }
  const outPath = path.resolve(process.cwd(), filename);
  fs.writeFileSync(outPath, buffer);
  return { artifactId: filename, path: outPath };
}

function parseA1Ref(ref: string): { row: number; col: number } | null {
  const m = String(ref || '').trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  let col = 0;
  for (let i = 0; i < m[1].length; i += 1) {
    col = col * 26 + (m[1].charCodeAt(i) - 64);
  }
  const row = Number.parseInt(m[2], 10);
  if (col < 1 || row < 1) return null;
  return { row, col };
}

function formatColLetter(col1Based: number): string {
  let n = col1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || 'A';
}

function normalizeCellPrimitive(v: any): string | number | boolean | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  const s = String(v);
  if (s.startsWith('=')) return s;
  if (s !== '' && !Number.isNaN(Number(s)) && /^-?\d+(\.\d+)?$/.test(s.trim())) {
    return Number(s);
  }
  return s;
}

function evalSingleExcelFormula(
  formula: string,
  sheetIdx: number,
  sheetsData: Array<{ name: string; grid: Array<Array<string | number | boolean | null>> }>,
  cache: Map<string, string | number | boolean | null>,
  visiting: Set<string>,
): string | number | boolean | null {
  const sheetMap = new Map<string, number>();
  sheetsData.forEach((s, i) => sheetMap.set(s.name.toLowerCase(), i));

  const getCell = (sIdx: number, r0: number, c0: number): string | number | boolean | null => {
    const key = `${sIdx}:${r0}:${c0}`;
    if (cache.has(key)) return cache.get(key) ?? null;
    const raw = sheetsData[sIdx]?.grid[r0]?.[c0] ?? null;
    if (typeof raw === 'string' && raw.startsWith('=')) {
      if (visiting.has(key)) return '#CYCLE!';
      visiting.add(key);
      const val = evalSingleExcelFormula(raw, sIdx, sheetsData, cache, visiting);
      visiting.delete(key);
      cache.set(key, val);
      return val;
    }
    return raw;
  };

  const resolveSheetAndRef = (token: string): { sIdx: number; row: number; col: number } | null => {
    const bangIdx = token.indexOf('!');
    let sIdx = sheetIdx;
    let refPart = token;
    if (bangIdx >= 0) {
      const shName = token.slice(0, bangIdx).replace(/^'|'$/g, '').trim().toLowerCase();
      const found = sheetMap.get(shName);
      if (found === undefined) return null;
      sIdx = found;
      refPart = token.slice(bangIdx + 1);
    }
    const parsed = parseA1Ref(refPart.replace(/\$/g, ''));
    if (!parsed) return null;
    return { sIdx, row: parsed.row - 1, col: parsed.col - 1 };
  };

  const expandRange = (a: string, b: string): Array<string | number | boolean | null> => {
    const p1 = resolveSheetAndRef(a);
    const p2 = resolveSheetAndRef(b);
    if (!p1 || !p2) return ['#REF!'];
    const sIdx = p1.sIdx;
    const r1 = Math.min(p1.row, p2.row);
    const r2 = Math.max(p1.row, p2.row);
    const c1 = Math.min(p1.col, p2.col);
    const c2 = Math.max(p1.col, p2.col);
    const out: Array<string | number | boolean | null> = [];
    for (let r = r1; r <= r2; r += 1) {
      for (let c = c1; c <= c2; c += 1) {
        out.push(getCell(sIdx, r, c));
      }
    }
    return out;
  };

  const toNumbers = (vals: Array<string | number | boolean | null>): number[] => {
    const out: number[] = [];
    for (const v of vals) {
      if (typeof v === 'string' && v.startsWith('#')) throw new Error(v);
      if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
    }
    return out;
  };

  const evalExpr = (rawExpr: string): string | number | boolean | null => {
    let work = rawExpr.trim();
    if (!work) return '';

    const fnRe = /\b(SUM|AVERAGE|MIN|MAX|COUNT|COUNTA|IF|IFERROR|ROUND|ABS|FLOOR|CEILING|POWER|SQRT|CONCAT|LEN|UPPER|LOWER)\s*\(([^()]*)\)/i;
    for (let pass = 0; pass < 32; pass += 1) {
      const m = work.match(fnRe);
      if (!m || m.index === undefined) break;
      const fn = m[1].toUpperCase();
      const rawArgs = m[2].trim() ? m[2].split(',').map((a) => a.trim()) : [];

      let fnVal: string | number | boolean | null;
      if (fn === 'IFERROR') {
        try {
          const primary = evalExpr(rawArgs[0] ?? '0');
          fnVal =
            typeof primary === 'string' && primary.startsWith('#')
              ? evalExpr(rawArgs[1] ?? '""')
              : primary;
        } catch {
          fnVal = evalExpr(rawArgs[1] ?? '""');
        }
      } else if (fn === 'IF') {
        const cond = evalExpr(rawArgs[0] ?? '0');
        if (typeof cond === 'string' && cond.startsWith('#')) {
          fnVal = cond;
        } else {
          fnVal = cond ? evalExpr(rawArgs[1] ?? 'TRUE') : evalExpr(rawArgs[2] ?? 'FALSE');
        }
      } else {
        const expanded: Array<string | number | boolean | null> = [];
        for (const a of rawArgs) {
          if (a.includes(':')) {
            const [left, right] = a.split(':', 2);
            expanded.push(...expandRange(left, right));
          } else {
            expanded.push(evalExpr(a));
          }
        }
        const errItem = expanded.find((x) => typeof x === 'string' && x.startsWith('#'));
        if (errItem !== undefined) {
          fnVal = errItem;
        } else {
          switch (fn) {
            case 'SUM':
              fnVal = toNumbers(expanded).reduce((a, b) => a + b, 0);
              break;
            case 'AVERAGE': {
              const nums = toNumbers(expanded);
              fnVal = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : '#DIV/0!';
              break;
            }
            case 'MIN': {
              const nums = toNumbers(expanded);
              fnVal = nums.length > 0 ? Math.min(...nums) : 0;
              break;
            }
            case 'MAX': {
              const nums = toNumbers(expanded);
              fnVal = nums.length > 0 ? Math.max(...nums) : 0;
              break;
            }
            case 'COUNT':
              fnVal = toNumbers(expanded).length;
              break;
            case 'COUNTA':
              fnVal = expanded.filter((x) => x !== null && x !== '').length;
              break;
            case 'ABS': {
              const nums = toNumbers(expanded.slice(0, 1));
              fnVal = nums.length > 0 ? Math.abs(nums[0]) : '#VALUE!';
              break;
            }
            case 'SQRT': {
              const nums = toNumbers(expanded.slice(0, 1));
              fnVal = nums.length > 0 ? (nums[0] < 0 ? '#NUM!' : Math.sqrt(nums[0])) : '#VALUE!';
              break;
            }
            case 'ROUND': {
              const nums = toNumbers(expanded);
              if (nums.length === 0) fnVal = '#VALUE!';
              else {
                const factor = Math.pow(10, Math.trunc(nums[1] ?? 0));
                fnVal = Math.round(nums[0] * factor) / factor;
              }
              break;
            }
            case 'FLOOR': {
              const nums = toNumbers(expanded);
              fnVal = nums.length > 0 ? Math.floor(nums[0] / (nums[1] || 1)) * (nums[1] || 1) : '#VALUE!';
              break;
            }
            case 'CEILING': {
              const nums = toNumbers(expanded);
              fnVal = nums.length > 0 ? Math.ceil(nums[0] / (nums[1] || 1)) * (nums[1] || 1) : '#VALUE!';
              break;
            }
            case 'POWER': {
              const nums = toNumbers(expanded);
              fnVal = nums.length >= 2 ? Math.pow(nums[0], nums[1]) : '#VALUE!';
              break;
            }
            case 'CONCAT':
              fnVal = expanded.map((x) => (x ?? '').toString()).join('');
              break;
            case 'LEN':
              fnVal = String(expanded[0] ?? '').length;
              break;
            case 'UPPER':
              fnVal = String(expanded[0] ?? '').toUpperCase();
              break;
            case 'LOWER':
              fnVal = String(expanded[0] ?? '').toLowerCase();
              break;
            default:
              fnVal = '#NAME?';
          }
        }
      }

      if (typeof fnVal === 'string' && fnVal.startsWith('#')) return fnVal;
      const lit = typeof fnVal === 'string' ? JSON.stringify(fnVal) : String(fnVal);
      work = `${work.slice(0, m.index)}${lit}${work.slice(m.index + m[0].length)}`;
    }

    // Replace cell references (Sheet!A1 or A1) outside string literals
    work = work.replace(/(?:"[^"]*"|(?:'[^']+'!|[A-Za-z0-9_]+!)?\$?[A-Za-z]{1,3}\$?\d+)/g, (tok) => {
      if (tok.startsWith('"')) return tok;
      const resolved = resolveSheetAndRef(tok);
      if (!resolved) return JSON.stringify('#REF!');
      const v = getCell(resolved.sIdx, resolved.row, resolved.col);
      if (typeof v === 'string' && v.startsWith('#')) throw new Error(v);
      if (v === null || v === '') return '0';
      return typeof v === 'string' ? JSON.stringify(v) : String(v);
    });

    const jsExpr = work
      .replace(/<>/g, '!==')
      .replace(/(?<![<>!=])=(?!=)/g, '===')
      .replace(/\^/g, '**');

    if (/[^0-9A-Za-z_+\-*/%().!<>=&|\s"',]/.test(jsExpr)) {
      return '#NAME?';
    }
    const evaluated = Function(`"use strict"; return (${jsExpr});`)();
    if (typeof evaluated === 'number') {
      if (Number.isNaN(evaluated)) return '#VALUE!';
      if (!Number.isFinite(evaluated)) return '#DIV/0!';
    }
    return evaluated ?? null;
  };

  try {
    return evalExpr(formula.slice(1));
  } catch (err: any) {
    const msg = String(err?.message || '');
    return msg.startsWith('#') ? msg : '#ERROR!';
  }
}

function evaluateWorkbookFormulas(
  sheetsData: Array<{ name: string; grid: Array<Array<string | number | boolean | null>> }>,
): {
  results: Map<string, string | number | boolean | null>;
  errors: string[];
} {
  const results = new Map<string, string | number | boolean | null>();
  const errors: string[] = [];
  const cache = new Map<string, string | number | boolean | null>();

  sheetsData.forEach((sh, sIdx) => {
    for (let r = 0; r < sh.grid.length; r += 1) {
      const row = sh.grid[r] || [];
      for (let c = 0; c < row.length; c += 1) {
        const raw = row[c];
        if (typeof raw === 'string' && raw.startsWith('=')) {
          const cacheKey = `${sIdx}:${r}:${c}`;
          const val = cache.has(cacheKey)
            ? cache.get(cacheKey)!
            : evalSingleExcelFormula(raw, sIdx, sheetsData, cache, new Set([cacheKey]));
          cache.set(cacheKey, val);
          const key = `${sh.name}!${r}:${c}`;
          results.set(key, val);
          if (typeof val === 'string' && val.startsWith('#')) {
            errors.push(`${sh.name}!${formatColLetter(c + 1)}${r + 1} (${raw}) -> ${val}`);
          }
        }
      }
    }
  });

  return { results, errors };
}

function applyStyledSheet(
  ws: ExcelJS.Worksheet,
  grid: Array<Array<string | number | boolean | null>>,
  evalResults: Map<string, string | number | boolean | null>,
  opts: {
    hasHeader?: boolean;
    freezeHeader?: boolean;
    autoFilter?: boolean;
    numberFormats?: Record<string, string>;
    columnWidths?: number[];
    boldRows?: number[];
  },
) {
  const maxCols = Math.max(1, ...grid.map((r) => r.length));
  const colWidths = Array.from({ length: maxCols }, (_, i) => opts.columnWidths?.[i] ?? 10);
  const boldSet = new Set(opts.boldRows ?? []);

  grid.forEach((rowArr, rIdx) => {
    const excelRow = ws.getRow(rIdx + 1);
    const isHeader = opts.hasHeader !== false && rIdx === 0;
    const isTotalRow = boldSet.has(rIdx + 1);

    for (let cIdx = 0; cIdx < maxCols; cIdx += 1) {
      const raw = rowArr[cIdx] ?? null;
      const cell = excelRow.getCell(cIdx + 1);
      if (typeof raw === 'string' && raw.startsWith('=')) {
        const computed = evalResults.get(`${ws.name}!${rIdx}:${cIdx}`);
        cell.value = {
          formula: raw.slice(1),
          result: typeof computed === 'number' || typeof computed === 'string' || typeof computed === 'boolean' ? computed : undefined,
        };
      } else {
        cell.value = raw;
      }

      const displayStr = String(
        typeof raw === 'string' && raw.startsWith('=')
          ? evalResults.get(`${ws.name}!${rIdx}:${cIdx}`) ?? raw
          : raw ?? '',
      );
      if (!opts.columnWidths?.[cIdx]) {
        colWidths[cIdx] = Math.min(48, Math.max(colWidths[cIdx], displayStr.length + 4));
      }

      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: isTotalRow ? 'double' : 'thin', color: { argb: isTotalRow ? 'FF334155' : 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };

      if (isHeader) {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11, name: 'Calibri' };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
        cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      } else {
        cell.font = { bold: isTotalRow, color: { argb: 'FF0F172A' }, size: 11, name: 'Calibri' };
        if (isTotalRow) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        } else if (rIdx % 2 === 0) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        }
        const isNum = typeof cell.value === 'number' || (typeof cell.value === 'object' && cell.value && 'result' in cell.value && typeof (cell.value as any).result === 'number');
        cell.alignment = { vertical: 'middle', horizontal: isNum ? 'right' : 'left', wrapText: true };
      }

      const colKey = formatColLetter(cIdx + 1);
      const cellKey = `${colKey}${rIdx + 1}`;
      const fmt = opts.numberFormats?.[cellKey] || opts.numberFormats?.[colKey];
      if (fmt && !isHeader) {
        cell.numFmt = fmt;
      }
    }
    excelRow.height = isHeader ? 26 : 20;
  });

  for (let cIdx = 0; cIdx < maxCols; cIdx += 1) {
    ws.getColumn(cIdx + 1).width = colWidths[cIdx];
  }

  if (opts.freezeHeader !== false && grid.length > 1) {
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  if (opts.autoFilter !== false && grid.length > 1 && maxCols > 0) {
    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: grid.length, column: maxCols },
    };
  }
}

export interface XlsxChartSpec {
  type: 'pie' | 'doughnut' | 'bar' | 'line';
  title?: string;
  categoriesRange: string;
  valuesRange?: string;
  series?: Array<{ name?: string; range: string }>;
  position?: string;
}

const CHART_PALETTE = ['3B82F6', '10B981', 'F59E0B', 'EF4444', '8B5CF6', '06B6D4', 'EC4899', 'F97316', '14B8A6', '6366F1'];

function quoteSheetName(name: string): string {
  const escaped = name.replace(/'/g, "''");
  return `'${escaped}'`;
}

function normalizeChartFormula(sheetName: string, rawRange: string): string {
  const trimmed = String(rawRange || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('!')) return trimmed;
  const parts = trimmed.replace(/\$/g, '').split(':');
  const formatRef = (p: string) => {
    const m = p.trim().match(/^([A-Za-z]{1,3})(\d+)$/);
    return m ? `$${m[1].toUpperCase()}$${m[2]}` : p.trim();
  };
  return `${quoteSheetName(sheetName)}!${parts.map(formatRef).join(':')}`;
}

function readRangeValuesFromGrid(
  sheetName: string,
  grid: Array<Array<string | number | boolean | null>>,
  evalResults: Map<string, any>,
  rawRange: string,
): Array<string | number> {
  let rangePart = rawRange.trim();
  if (rangePart.includes('!')) rangePart = rangePart.slice(rangePart.lastIndexOf('!') + 1).trim();
  rangePart = rangePart.replace(/\$/g, '');
  const parts = rangePart.split(':');
  const p1 = parseA1Ref(parts[0] || '');
  if (!p1) return [];
  const p2 = parts[1] ? parseA1Ref(parts[1]) ?? p1 : p1;
  const r1 = Math.min(p1.row, p2.row) - 1;
  const r2 = Math.max(p1.row, p2.row) - 1;
  const c1 = Math.min(p1.col, p2.col) - 1;
  const c2 = Math.max(p1.col, p2.col) - 1;
  const out: Array<string | number> = [];
  for (let r = r1; r <= r2; r += 1) {
    for (let c = c1; c <= c2; c += 1) {
      const raw = grid[r]?.[c];
      if (typeof raw === 'string' && raw.startsWith('=')) {
        const computed = evalResults.get(`${sheetName}!${r}:${c}`);
        if (typeof computed === 'number' && Number.isFinite(computed)) out.push(computed);
        else if (computed !== undefined && computed !== null) out.push(String(computed));
        else out.push(0);
      } else if (typeof raw === 'number' && Number.isFinite(raw)) {
        out.push(raw);
      } else if (raw !== null && raw !== undefined) {
        out.push(String(raw));
      } else {
        out.push('');
      }
    }
  }
  return out;
}

function buildStrCacheXml(values: Array<string | number>): string {
  const pts = values
    .map((v, i) => `<c:pt idx="${i}"><c:v>${xmlEscape(String(v ?? ''))}</c:v></c:pt>`)
    .join('');
  return `<c:strCache><c:ptCount val="${values.length}"/>${pts}</c:strCache>`;
}

function buildNumCacheXml(values: Array<string | number>): string {
  const nums = values.map((v) => {
    const n = typeof v === 'number' ? v : Number(String(v).replace(/\s+/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  });
  const pts = nums.map((n, i) => `<c:pt idx="${i}"><c:v>${n}</c:v></c:pt>`).join('');
  return `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${nums.length}"/>${pts}</c:numCache>`;
}

function buildChartXml(
  chart: XlsxChartSpec,
  sheetName: string,
  grid: Array<Array<string | number | boolean | null>>,
  evalResults: Map<string, any>,
): string {
  const catFormula = normalizeChartFormula(sheetName, chart.categoriesRange);
  const catVals = readRangeValuesFromGrid(sheetName, grid, evalResults, chart.categoriesRange);
  const serList: Array<{ name?: string; range: string }> =
    Array.isArray(chart.series) && chart.series.length > 0
      ? chart.series.filter((s) => s && s.range)
      : chart.valuesRange
        ? [{ name: chart.title || 'Значения', range: chart.valuesRange }]
        : [];
  const type = chart.type || 'pie';
  const isPieLike = type === 'pie' || type === 'doughnut';

  const seriesXml = serList
    .map((ser, sIdx) => {
      const valFormula = normalizeChartFormula(sheetName, ser.range);
      const valRaw = readRangeValuesFromGrid(sheetName, grid, evalResults, ser.range);
      const txXml = ser.name
        ? `<c:tx><c:v>${xmlEscape(String(ser.name))}</c:v></c:tx>`
        : '';
      const dPtsXml = isPieLike
        ? valRaw
            .map(
              (_, pi) =>
                `<c:dPt><c:idx val="${pi}"/><c:spPr><a:solidFill><a:srgbClr val="${CHART_PALETTE[pi % CHART_PALETTE.length]}"/></a:solidFill></c:spPr></c:dPt>`,
            )
            .join('')
        : `<c:spPr><a:solidFill><a:srgbClr val="${CHART_PALETTE[sIdx % CHART_PALETTE.length]}"/></a:solidFill></c:spPr>`;
      const catXml = catFormula
        ? `<c:cat><c:strRef><c:f>${xmlEscape(catFormula)}</c:f>${buildStrCacheXml(catVals)}</c:strRef></c:cat>`
        : '';
      const valXml = `<c:val><c:numRef><c:f>${xmlEscape(valFormula)}</c:f>${buildNumCacheXml(valRaw)}</c:numRef></c:val>`;
      return `<c:ser><c:idx val="${sIdx}"/><c:order val="${sIdx}"/>${txXml}${dPtsXml}${catXml}${valXml}</c:ser>`;
    })
    .join('');

  const titleXml = chart.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr b="1" sz="1200"/></a:pPr><a:r><a:rPr lang="ru-RU" b="1" sz="1200"/><a:t>${xmlEscape(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
    : '<c:autoTitleDeleted val="1"/>';

  let plotInner = '';
  if (type === 'pie') {
    plotInner = `<c:pieChart><c:varyColors val="1"/>${seriesXml}<c:dLbls><c:showPercent val="1"/><c:showCatName val="0"/><c:showVal val="0"/><c:showSerName val="0"/></c:dLbls><c:firstSliceAng val="0"/></c:pieChart>`;
  } else if (type === 'doughnut') {
    plotInner = `<c:doughnutChart><c:varyColors val="1"/>${seriesXml}<c:dLbls><c:showPercent val="1"/><c:showCatName val="0"/><c:showVal val="0"/><c:showSerName val="0"/></c:dLbls><c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>`;
  } else if (type === 'bar') {
    plotInner = `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${seriesXml}<c:axId val="111"/><c:axId val="222"/></c:barChart><c:catAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="222"/></c:catAx><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="111"/></c:valAx>`;
  } else {
    plotInner = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${seriesXml}<c:smooth val="1"/><c:axId val="111"/><c:axId val="222"/></c:lineChart><c:catAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="222"/></c:catAx><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="111"/></c:valAx>`;
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:chart>
    ${titleXml}
    <c:plotArea>
      <c:layout/>
      ${plotInner}
    </c:plotArea>
    <c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>
    <c:plotVisOnly val="1"/>
  </c:chart>
</c:chartSpace>`;
}

async function injectXlsxCharts(
  xlsxBuffer: Buffer,
  sheetCharts: Array<{
    sheetNumber: number; // 1-based sheet{n}.xml
    sheetName: string;
    grid: Array<Array<string | number | boolean | null>>;
    evalResults: Map<string, any>;
    charts: XlsxChartSpec[];
  }>,
): Promise<Buffer> {
  const valid = sheetCharts.filter((s) => s.charts && s.charts.length > 0);
  if (valid.length === 0) return xlsxBuffer;

  const zip = await JSZip.loadAsync(xlsxBuffer);
  const ctFile = zip.file('[Content_Types].xml');
  if (!ctFile) return xlsxBuffer;
  let ctXml = await ctFile.async('string');

  let nextChartNum = 1;
  while (zip.file(`xl/charts/chart${nextChartNum}.xml`)) nextChartNum += 1;
  let nextDrawingNum = 1;
  while (zip.file(`xl/drawings/drawing${nextDrawingNum}.xml`)) nextDrawingNum += 1;

  for (const sc of valid) {
    const sheetPath = `xl/worksheets/sheet${sc.sheetNumber}.xml`;
    const sheetFile = zip.file(sheetPath);
    if (!sheetFile) continue;

    const drawingNum = nextDrawingNum;
    nextDrawingNum += 1;
    const drawingPath = `xl/drawings/drawing${drawingNum}.xml`;
    const drawingRelsPath = `xl/drawings/_rels/drawing${drawingNum}.xml.rels`;
    const sheetRelsPath = `xl/worksheets/_rels/sheet${sc.sheetNumber}.xml.rels`;

    const drawingRelsEntries: string[] = [];
    const anchors: string[] = [];

    const dataCols = Math.max(2, ...sc.grid.map((r) => r.length));
    sc.charts.forEach((ch, ci) => {
      const chartNum = nextChartNum;
      nextChartNum += 1;
      const chartPath = `xl/charts/chart${chartNum}.xml`;
      const chartXml = buildChartXml(ch, sc.sheetName, sc.grid, sc.evalResults);
      zip.file(chartPath, chartXml);

      const override = `<Override PartName="/${chartPath}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`;
      if (!ctXml.includes(`/${chartPath}`)) {
        ctXml = ctXml.replace('</Types>', `${override}</Types>`);
      }

      const rid = `rId${ci + 1}`;
      drawingRelsEntries.push(
        `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartNum}.xml"/>`,
      );

      let fromCol = dataCols + 1;
      let fromRow = 1 + ci * 16;
      if (ch.position) {
        const parsed = parseA1Ref(ch.position);
        if (parsed) {
          fromCol = parsed.col - 1;
          fromRow = parsed.row - 1;
        }
      }
      const toCol = fromCol + 8;
      const toRow = fromRow + 15;
      anchors.push(
        `<xdr:twoCellAnchor>` +
          `<xdr:from><xdr:col>${fromCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${fromRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
          `<xdr:to><xdr:col>${toCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${toRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
          `<xdr:graphicFrame macro="">` +
          `<xdr:nvGraphicFramePr><xdr:cNvPr id="${ci + 2}" name="${xmlEscape(ch.title || `Chart ${ci + 1}`)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
          `<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
          `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">` +
          `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${rid}"/>` +
          `</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`,
      );
    });

    const drawingXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
      anchors.join('') +
      `</xdr:wsDr>`;
    zip.file(drawingPath, drawingXml);

    const drawingRelsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      drawingRelsEntries.join('') +
      `</Relationships>`;
    zip.file(drawingRelsPath, drawingRelsXml);

    const dOverride = `<Override PartName="/${drawingPath}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`;
    if (!ctXml.includes(`/${drawingPath}`)) {
      ctXml = ctXml.replace('</Types>', `${dOverride}</Types>`);
    }

    // Link drawing from worksheet rels & worksheet XML
    const existingRelsFile = zip.file(sheetRelsPath);
    let sheetRelsXml = existingRelsFile
      ? await existingRelsFile.async('string')
      : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
    const dRid = `rIdDraw${drawingNum}`;
    if (!sheetRelsXml.includes(`drawing${drawingNum}.xml`)) {
      const relTag = `<Relationship Id="${dRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawingNum}.xml"/>`;
      sheetRelsXml = sheetRelsXml.replace('</Relationships>', `${relTag}</Relationships>`);
    }
    zip.file(sheetRelsPath, sheetRelsXml);

    let sheetXml = await sheetFile.async('string');
    if (!sheetXml.includes(`r:id="${dRid}"`)) {
      sheetXml = sheetXml.replace('</worksheet>', `<drawing r:id="${dRid}"/></worksheet>`);
    }
    zip.file(sheetPath, sheetXml);
  }

  zip.file('[Content_Types].xml', ctXml);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function createXlsxBuffer(spec: {
  sheets: Array<{
    name?: string;
    columns?: string[];
    rows?: any[][];
    formulas?: Record<string, string>;
    freezeHeader?: boolean;
    autoFilter?: boolean;
    numberFormats?: Record<string, string>;
    columnWidths?: number[];
    boldRows?: number[];
    charts?: XlsxChartSpec[];
  }>;
}): Promise<{ buffer: Buffer; formulaCount: number; errors: string[]; sheetNames: string[]; chartCount: number }> {
  const WorkbookCtor = (ExcelJS as any).Workbook ?? ExcelJS;
  const wb: ExcelJS.Workbook = new WorkbookCtor();
  wb.creator = 'DevX';
  wb.created = new Date();

  const preparedSheets = (spec.sheets || []).map((sh, idx) => {
    const name = String(sh.name || `Sheet ${idx + 1}`).slice(0, 31).replace(/[\\/*?:[\]]/g, '_');
    const grid: Array<Array<string | number | boolean | null>> = [];
    if (Array.isArray(sh.columns) && sh.columns.length > 0) {
      grid.push(sh.columns.map((c) => normalizeCellPrimitive(c)));
    }
    for (const r of sh.rows ?? []) {
      grid.push(Array.isArray(r) ? r.map((c) => normalizeCellPrimitive(c)) : [normalizeCellPrimitive(r)]);
    }
    if (sh.formulas) {
      for (const [ref, formula] of Object.entries(sh.formulas)) {
        const parsed = parseA1Ref(ref);
        if (!parsed) continue;
        while (grid.length < parsed.row) grid.push([]);
        const rowArr = grid[parsed.row - 1];
        while (rowArr.length < parsed.col) rowArr.push(null);
        const fStr = String(formula).trim();
        rowArr[parsed.col - 1] = fStr.startsWith('=') ? fStr : `=${fStr}`;
      }
    }
    return { name, grid, spec: sh };
  });

  const { results, errors } = evaluateWorkbookFormulas(preparedSheets);
  let formulaCount = 0;
  let chartCount = 0;
  for (const sh of preparedSheets) {
    for (const r of sh.grid) {
      for (const c of r) {
        if (typeof c === 'string' && c.startsWith('=')) formulaCount += 1;
      }
    }
    if (Array.isArray(sh.spec.charts)) chartCount += sh.spec.charts.length;
    const ws = wb.addWorksheet(sh.name);
    applyStyledSheet(ws, sh.grid, results, {
      hasHeader: Boolean(sh.spec.columns?.length || sh.grid.length > 1),
      freezeHeader: sh.spec.freezeHeader,
      autoFilter: sh.spec.autoFilter,
      numberFormats: sh.spec.numberFormats,
      columnWidths: sh.spec.columnWidths,
      boldRows: sh.spec.boldRows,
    });
  }

  const ab = await wb.xlsx.writeBuffer();
  let buffer: Buffer = Buffer.from(ab);
  if (chartCount > 0) {
    buffer = await injectXlsxCharts(
      buffer,
      preparedSheets.map((sh, idx) => ({
        sheetNumber: idx + 1,
        sheetName: sh.name,
        grid: sh.grid,
        evalResults: results,
        charts: sh.spec.charts ?? [],
      })),
    );
  }
  return {
    buffer,
    formulaCount,
    errors,
    sheetNames: preparedSheets.map((s) => s.name),
    chartCount,
  };
}

export async function editXlsxBuffer(
  inputBuffer: Buffer,
  ops: {
    setCells?: Array<{ sheet?: string; cell: string; value: any }>;
    appendRows?: Array<{ sheet?: string; rows: any[][] }>;
    addSheets?: Array<{ name: string; columns?: string[]; rows?: any[][] }>;
    addCharts?: Array<XlsxChartSpec & { sheet?: string }>;
  },
): Promise<{ buffer: Buffer; errors: string[]; sheetNames: string[] }> {
  const WorkbookCtor = (ExcelJS as any).Workbook ?? ExcelJS;
  const wb: ExcelJS.Workbook = new WorkbookCtor();
  await wb.xlsx.load(inputBuffer as any);

  const findSheet = (name?: string) =>
    (name ? wb.getWorksheet(name) : undefined) ?? wb.worksheets[0];

  for (const item of ops.setCells ?? []) {
    const ws = findSheet(item.sheet);
    if (!ws) continue;
    const cell = ws.getCell(item.cell);
    const val = normalizeCellPrimitive(item.value);
    if (typeof val === 'string' && val.startsWith('=')) {
      cell.value = { formula: val.slice(1) };
    } else {
      cell.value = val;
    }
  }

  for (const item of ops.appendRows ?? []) {
    const ws = findSheet(item.sheet);
    if (!ws) continue;
    for (const r of item.rows ?? []) {
      ws.addRow(
        r.map((c) => {
          const val = normalizeCellPrimitive(c);
          return typeof val === 'string' && val.startsWith('=') ? { formula: val.slice(1) } : val;
        }),
      );
    }
  }

  for (const sh of ops.addSheets ?? []) {
    const ws = wb.addWorksheet(String(sh.name || 'New Sheet').slice(0, 31));
    if (sh.columns?.length) ws.addRow(sh.columns);
    for (const r of sh.rows ?? []) ws.addRow(r.map(normalizeCellPrimitive));
  }

  // Re-evaluate all formulas across workbook via HyperFormula
  const sheetsData = wb.worksheets.map((ws) => {
    const grid: Array<Array<string | number | boolean | null>> = [];
    for (let r = 1; r <= ws.rowCount; r += 1) {
      const row = ws.getRow(r);
      const arr: Array<string | number | boolean | null> = [];
      for (let c = 1; c <= ws.columnCount; c += 1) {
        const v = row.getCell(c).value as any;
        if (v && typeof v === 'object' && 'formula' in v && v.formula) {
          arr.push(`=${v.formula}`);
        } else if (v && typeof v === 'object' && 'richText' in v && Array.isArray(v.richText)) {
          arr.push(v.richText.map((rt: any) => rt.text || '').join(''));
        } else if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') {
          arr.push(v);
        } else {
          arr.push(null);
        }
      }
      grid.push(arr);
    }
    return { name: ws.name, grid };
  });

  const { results, errors } = evaluateWorkbookFormulas(sheetsData);
  wb.worksheets.forEach((ws, idx) => {
    const grid = sheetsData[idx]?.grid ?? [];
    for (let r = 0; r < grid.length; r += 1) {
      for (let c = 0; c < (grid[r]?.length ?? 0); c += 1) {
        const raw = grid[r][c];
        if (typeof raw === 'string' && raw.startsWith('=')) {
          const computed = results.get(`${ws.name}!${r}:${c}`);
          ws.getRow(r + 1).getCell(c + 1).value = {
            formula: raw.slice(1),
            result: typeof computed === 'number' || typeof computed === 'string' || typeof computed === 'boolean' ? computed : undefined,
          };
        }
      }
    }
  });

  const ab = await wb.xlsx.writeBuffer();
  let buffer: Buffer = Buffer.from(ab);
  if (Array.isArray(ops.addCharts) && ops.addCharts.length > 0) {
    const bySheet = new Map<number, XlsxChartSpec[]>();
    for (const ch of ops.addCharts) {
      const idx = ch.sheet
        ? wb.worksheets.findIndex((w) => w.name === ch.sheet)
        : 0;
      const targetIdx = idx >= 0 ? idx : 0;
      const list = bySheet.get(targetIdx) ?? [];
      list.push(ch);
      bySheet.set(targetIdx, list);
    }
    buffer = await injectXlsxCharts(
      buffer,
      Array.from(bySheet.entries()).map(([idx, charts]) => ({
        sheetNumber: idx + 1,
        sheetName: wb.worksheets[idx].name,
        grid: sheetsData[idx]?.grid ?? [],
        evalResults: results,
        charts,
      })),
    );
  }
  return {
    buffer,
    errors,
    sheetNames: wb.worksheets.map((w) => w.name),
  };
}

interface SlideTheme {
  bg: string;
  cardBg: string;
  text: string;
  muted: string;
  accent: string;
  accent2: string;
  border: string;
}

const PPTX_THEMES: Record<string, SlideTheme> = {
  'executive-dark': {
    bg: '0F172A',
    cardBg: '1E293B',
    text: 'F8FAFC',
    muted: '94A3B8',
    accent: '38BDF8',
    accent2: '818CF8',
    border: '334155',
  },
  'minimal-light': {
    bg: 'FFFFFF',
    cardBg: 'F1F5F9',
    text: '0F172A',
    muted: '64748B',
    accent: '2563EB',
    accent2: '0EA5E9',
    border: 'CBD5E1',
  },
  'corporate-blue': {
    bg: 'F8FAFC',
    cardBg: 'FFFFFF',
    text: '1E293B',
    muted: '64748B',
    accent: '1D4ED8',
    accent2: '0284C7',
    border: 'DBEAFE',
  },
  'warm-editorial': {
    bg: 'FAF7F2',
    cardBg: 'F2ECE1',
    text: '292524',
    muted: '78716C',
    accent: 'C2410C',
    accent2: 'D97706',
    border: 'E7E0D3',
  },
  'tech-neon': {
    bg: '09090B',
    cardBg: '18181B',
    text: 'FAFAFA',
    muted: 'A1A1AA',
    accent: '10B981',
    accent2: '06B6D4',
    border: '27272A',
  },
  'academic-classic': {
    bg: 'FDFCF8',
    cardBg: 'F4F1EA',
    text: '1C1917',
    muted: '57534E',
    accent: '7F1D1D',
    accent2: 'B45309',
    border: 'D6D3D1',
  },
};

export async function createPptxBuffer(spec: {
  title?: string;
  theme?: string;
  aspectRatio?: '16:9' | '4:3';
  slides: Array<{
    layout?: string;
    title?: string;
    subtitle?: string;
    bullets?: string[];
    left?: { title?: string; bullets?: string[] };
    right?: { title?: string; bullets?: string[] };
    kpis?: Array<{ label: string; value: string; delta?: string }>;
    table?: { headers?: string[]; rows: string[][] };
    chart?: {
      type?: 'bar' | 'line' | 'pie' | 'doughnut';
      title?: string;
      categories: string[];
      series: Array<{ name: string; values: number[] }>;
    };
    steps?: Array<{ title: string; detail?: string }>;
    quote?: string;
    author?: string;
    notes?: string;
  }>;
}): Promise<{ buffer: Buffer; slideCount: number }> {
  const PptxCtor = (PptxGenJS as any).default ?? PptxGenJS;
  const pptx = new PptxCtor();
  pptx.layout = spec.aspectRatio === '4:3' ? 'LAYOUT_4x3' : 'LAYOUT_16x9';
  pptx.title = spec.title || 'Presentation';
  const theme = PPTX_THEMES[spec.theme || 'executive-dark'] || PPTX_THEMES['executive-dark'];

  const W = spec.aspectRatio === '4:3' ? 10 : 13.33;
  const H = spec.aspectRatio === '4:3' ? 7.5 : 7.5;
  const slides = spec.slides || [];

  slides.forEach((sl, idx) => {
    const slide = pptx.addSlide();
    slide.background = { color: theme.bg };
    const layout = sl.layout || (idx === 0 ? 'title' : 'bullets');

    if (layout === 'title') {
      slide.addShape(pptx.ShapeType.rect, { x: 0.8, y: 2.0, w: 0.9, h: 0.08, fill: { color: theme.accent } });
      slide.addText(sl.title || spec.title || 'Presentation', {
        x: 0.8,
        y: 2.25,
        w: W - 1.6,
        h: 1.5,
        fontSize: 36,
        bold: true,
        color: theme.text,
        fontFace: 'Arial',
      });
      if (sl.subtitle) {
        slide.addText(sl.subtitle, {
          x: 0.8,
          y: 3.85,
          w: W - 1.8,
          h: 1.0,
          fontSize: 18,
          color: theme.muted,
          fontFace: 'Arial',
        });
      }
    } else {
      // Header bar + title
      slide.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.45, w: 0.08, h: 0.55, fill: { color: theme.accent } });
      slide.addText(sl.title || `Slide ${idx + 1}`, {
        x: 0.82,
        y: 0.42,
        w: W - 1.8,
        h: 0.62,
        fontSize: 24,
        bold: true,
        color: theme.text,
        fontFace: 'Arial',
      });
      slide.addText(`${idx + 1} / ${slides.length}`, {
        x: W - 1.3,
        y: H - 0.45,
        w: 0.8,
        h: 0.3,
        fontSize: 10,
        color: theme.muted,
        align: 'right',
      });

      if (layout === 'two-column' && (sl.left || sl.right)) {
        const colW = (W - 1.6) / 2;
        [
          { data: sl.left, x: 0.6 },
          { data: sl.right, x: 0.6 + colW + 0.4 },
        ].forEach(({ data, x }) => {
          slide.addShape(pptx.ShapeType.roundRect, {
            x,
            y: 1.3,
            w: colW,
            h: H - 2.0,
            fill: { color: theme.cardBg },
            line: { color: theme.border, width: 1 },
            rectRadius: 0.08,
          });
          if (data?.title) {
            slide.addText(data.title, {
              x: x + 0.25,
              y: 1.5,
              w: colW - 0.5,
              h: 0.45,
              fontSize: 16,
              bold: true,
              color: theme.accent,
            });
          }
          const lines = (data?.bullets ?? []).map((b) => ({ text: b, options: { bullet: true, breakLine: true } }));
          if (lines.length > 0) {
            slide.addText(lines, {
              x: x + 0.25,
              y: 2.05,
              w: colW - 0.5,
              h: H - 2.9,
              fontSize: lines.length > 6 ? 13 : 15,
              color: theme.text,
              valign: 'top',
            });
          }
        });
      } else if (layout === 'kpi-cards' && sl.kpis?.length) {
        const items = sl.kpis.slice(0, 4);
        const gap = 0.28;
        const cardW = (W - 1.2 - gap * (items.length - 1)) / items.length;
        items.forEach((kpi, kIdx) => {
          const x = 0.6 + kIdx * (cardW + gap);
          slide.addShape(pptx.ShapeType.roundRect, {
            x,
            y: 1.55,
            w: cardW,
            h: 2.35,
            fill: { color: theme.cardBg },
            line: { color: theme.border, width: 1 },
            rectRadius: 0.08,
          });
          slide.addText(kpi.label, {
            x: x + 0.2,
            y: 1.75,
            w: cardW - 0.4,
            h: 0.4,
            fontSize: 13,
            color: theme.muted,
          });
          slide.addText(kpi.value, {
            x: x + 0.2,
            y: 2.25,
            w: cardW - 0.4,
            h: 0.85,
            fontSize: 28,
            bold: true,
            color: theme.accent,
          });
          if (kpi.delta) {
            slide.addText(kpi.delta, {
              x: x + 0.2,
              y: 3.2,
              w: cardW - 0.4,
              h: 0.4,
              fontSize: 13,
              color: theme.accent2,
            });
          }
        });
        if (sl.bullets?.length) {
          slide.addText(
            sl.bullets.map((b) => ({ text: b, options: { bullet: true, breakLine: true } })),
            { x: 0.6, y: 4.2, w: W - 1.2, h: H - 4.7, fontSize: 15, color: theme.text, valign: 'top' },
          );
        }
      } else if (layout === 'table' && sl.table) {
        const rows: any[][] = [];
        if (sl.table.headers?.length) {
          rows.push(
            sl.table.headers.map((h) => ({
              text: h,
              options: { bold: true, fill: { color: theme.accent }, color: 'FFFFFF' },
            })),
          );
        }
        for (const r of sl.table.rows ?? []) {
          rows.push(
            r.map((cell) => ({
              text: String(cell ?? ''),
              options: { fill: { color: theme.cardBg }, color: theme.text },
            })),
          );
        }
        slide.addTable(rows, {
          x: 0.6,
          y: 1.35,
          w: W - 1.2,
          fontSize: 13,
          border: { pt: 0.75, color: theme.border },
          autoPage: false,
        });
      } else if (layout === 'chart' && sl.chart) {
        const chartMap: Record<string, any> = {
          bar: pptx.ChartType.bar,
          line: pptx.ChartType.line,
          pie: pptx.ChartType.pie,
          doughnut: pptx.ChartType.doughnut,
        };
        const chartData = sl.chart.series.map((s) => ({
          name: s.name,
          labels: sl.chart!.categories,
          values: s.values,
        }));
        slide.addChart(chartMap[sl.chart.type || 'bar'] || pptx.ChartType.bar, chartData, {
          x: 0.6,
          y: 1.3,
          w: sl.bullets?.length ? W * 0.56 : W - 1.2,
          h: H - 1.9,
          showLegend: true,
          legendPos: 'b',
          chartColors: [theme.accent, theme.accent2, 'F59E0B', 'EC4899'],
          catAxisLabelColor: theme.muted,
          valAxisLabelColor: theme.muted,
        });
        if (sl.bullets?.length) {
          slide.addText(
            sl.bullets.map((b) => ({ text: b, options: { bullet: true, breakLine: true } })),
            { x: W * 0.62 + 0.2, y: 1.4, w: W * 0.34, h: H - 2.1, fontSize: 14, color: theme.text, valign: 'top' },
          );
        }
      } else if (layout === 'timeline' && sl.steps?.length) {
        const items = sl.steps.slice(0, 5);
        const stepW = (W - 1.2) / items.length;
        items.forEach((st, sIdx) => {
          const x = 0.6 + sIdx * stepW;
          slide.addShape(pptx.ShapeType.ellipse, {
            x: x + 0.15,
            y: 1.7,
            w: 0.55,
            h: 0.55,
            fill: { color: theme.accent },
          });
          slide.addText(String(sIdx + 1), {
            x: x + 0.15,
            y: 1.7,
            w: 0.55,
            h: 0.55,
            fontSize: 14,
            bold: true,
            color: 'FFFFFF',
            align: 'center',
            valign: 'middle',
          });
          slide.addText(st.title, {
            x: x + 0.1,
            y: 2.45,
            w: stepW - 0.2,
            h: 0.6,
            fontSize: 15,
            bold: true,
            color: theme.text,
          });
          if (st.detail) {
            slide.addText(st.detail, {
              x: x + 0.1,
              y: 3.1,
              w: stepW - 0.2,
              h: 2.2,
              fontSize: 13,
              color: theme.muted,
              valign: 'top',
            });
          }
        });
      } else if (layout === 'quote' && sl.quote) {
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.9,
          y: 1.7,
          w: W - 1.8,
          h: H - 2.9,
          fill: { color: theme.cardBg },
          line: { color: theme.accent, width: 1.5 },
          rectRadius: 0.1,
        });
        slide.addText(`“${sl.quote}”`, {
          x: 1.3,
          y: 2.1,
          w: W - 2.6,
          h: H - 4.0,
          fontSize: 22,
          italic: true,
          color: theme.text,
          valign: 'middle',
          align: 'center',
        });
        if (sl.author) {
          slide.addText(`— ${sl.author}`, {
            x: 1.3,
            y: H - 1.7,
            w: W - 2.6,
            h: 0.45,
            fontSize: 14,
            color: theme.accent,
            align: 'center',
          });
        }
      } else {
        const bullets = sl.bullets ?? [];
        const totalChars = bullets.reduce((acc, s) => acc + s.length, 0);
        const fontSize = totalChars > 520 || bullets.length > 7 ? 14 : totalChars > 300 ? 16 : 18;
        slide.addText(
          bullets.map((b) => ({ text: b, options: { bullet: true, breakLine: true } })),
          {
            x: 0.75,
            y: 1.35,
            w: W - 1.5,
            h: H - 2.0,
            fontSize,
            color: theme.text,
            valign: 'top',
          },
        );
      }
    }

    if (sl.notes) {
      slide.addNotes(sl.notes);
    }
  });

  const rawOut = await pptx.write({ outputType: 'nodebuffer' });
  const buffer = Buffer.isBuffer(rawOut) ? rawOut : Buffer.from(rawOut as ArrayBuffer);
  return { buffer, slideCount: slides.length };
}

export async function createDocxBuffer(spec: {
  title?: string;
  subtitle?: string;
  author?: string;
  header?: string;
  footer?: string;
  pageNumbers?: boolean;
  blocks: Array<{
    type: string;
    level?: number;
    text?: string;
    items?: string[];
    headers?: string[];
    rows?: string[][];
    tone?: string;
  }>;
}): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [];

  if (spec.title) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.TITLE,
        spacing: { before: 0, after: 120 },
        children: [new TextRun({ text: spec.title, bold: true, size: 44, font: 'Calibri', color: '0F172A' })],
      }),
    );
  }
  if (spec.subtitle) {
    children.push(
      new Paragraph({
        spacing: { before: 0, after: 240 },
        children: [new TextRun({ text: spec.subtitle, size: 24, font: 'Calibri', color: '64748B' })],
      }),
    );
  }

  const headingMap: Record<number, any> = {
    1: HeadingLevel.HEADING_1,
    2: HeadingLevel.HEADING_2,
    3: HeadingLevel.HEADING_3,
  };

  for (const blk of spec.blocks || []) {
    if (blk.type === 'heading') {
      const lvl = Math.min(3, Math.max(1, blk.level ?? 1));
      children.push(
        new Paragraph({
          heading: headingMap[lvl],
          spacing: { before: lvl === 1 ? 280 : 200, after: 100 },
          keepNext: true,
          children: [
            new TextRun({
              text: blk.text || '',
              bold: true,
              size: lvl === 1 ? 32 : lvl === 2 ? 26 : 22,
              font: 'Calibri',
              color: '1E3A5F',
            }),
          ],
        }),
      );
    } else if (blk.type === 'bullets' || blk.type === 'numbered') {
      for (const item of blk.items ?? []) {
        children.push(
          new Paragraph({
            numbering: { reference: blk.type === 'numbered' ? 'devx-numbered' : 'devx-bullets', level: 0 },
            spacing: { before: 40, after: 60 },
            children: [new TextRun({ text: item, size: 22, font: 'Calibri', color: '1E293B' })],
          }),
        );
      }
    } else if (blk.type === 'table') {
      const allRows: string[][] = [];
      if (blk.headers?.length) allRows.push(blk.headers);
      for (const r of blk.rows ?? []) allRows.push(r);
      const colCount = Math.max(1, ...allRows.map((r) => r.length));
      const totalDxa = 9360;
      const colW = Math.floor(totalDxa / colCount);
      const colWidths = Array.from({ length: colCount }, () => colW);
      const hasHeader = Boolean(blk.headers?.length);

      children.push(
        new Table({
          columnWidths: colWidths,
          width: { size: totalDxa, type: WidthType.DXA },
          rows: allRows.map(
            (r, rIdx) =>
              new TableRow({
                children: Array.from({ length: colCount }, (_, cIdx) => {
                  const isHead = hasHeader && rIdx === 0;
                  return new TableCell({
                    width: { size: colW, type: WidthType.DXA },
                    shading: {
                      type: ShadingType.CLEAR,
                      fill: isHead ? '1E3A5F' : rIdx % 2 === 1 ? 'F8FAFC' : 'FFFFFF',
                    },
                    children: [
                      new Paragraph({
                        spacing: { before: 60, after: 60 },
                        children: [
                          new TextRun({
                            text: String(r[cIdx] ?? ''),
                            bold: isHead,
                            size: 20,
                            font: 'Calibri',
                            color: isHead ? 'FFFFFF' : '0F172A',
                          }),
                        ],
                      }),
                    ],
                  });
                }),
              }),
          ),
        }),
      );
      children.push(new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }));
    } else if (blk.type === 'callout') {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 120 },
          shading: { type: ShadingType.CLEAR, fill: 'EFF6FF' },
          border: { left: { style: BorderStyle.SINGLE, size: 18, color: '2563EB', space: 10 } },
          children: [new TextRun({ text: blk.text || '', size: 22, font: 'Calibri', color: '1E3A5F' })],
        }),
      );
    } else if (blk.type === 'divider') {
      children.push(
        new Paragraph({
          spacing: { before: 100, after: 100 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1', space: 4 } },
          children: [],
        }),
      );
    } else if (blk.type === 'pageBreak') {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    } else {
      children.push(
        new Paragraph({
          spacing: { before: 60, after: 120 },
          children: [new TextRun({ text: blk.text || '', size: 22, font: 'Calibri', color: '1E293B' })],
        }),
      );
    }
  }

  const doc = new DocxDocument({
    creator: spec.author || 'DevX',
    title: spec.title || 'Document',
    numbering: {
      config: [
        {
          reference: 'devx-bullets',
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: '•',
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 720, hanging: 360 } } },
            },
          ],
        },
        {
          reference: 'devx-numbered',
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: '%1.',
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 720, hanging: 360 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        headers: spec.header
          ? {
              default: new Header({
                children: [new Paragraph({ children: [new TextRun({ text: spec.header, size: 18, color: '64748B' })] })],
              }),
            }
          : undefined,
        footers:
          spec.footer || spec.pageNumbers !== false
            ? {
                default: new Footer({
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.RIGHT,
                      children: [
                        ...(spec.footer ? [new TextRun({ text: `${spec.footer}   `, size: 18, color: '64748B' })] : []),
                        ...(spec.pageNumbers !== false ? [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '64748B' })] : []),
                      ],
                    }),
                  ],
                }),
              }
            : undefined,
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

function findUnicodeFontPaths(): { regular?: string; bold?: string } {
  const candidates = [
    ['/usr/share/fonts/TTF/DejaVuSans.ttf', '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf'],
    ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],
    ['/usr/share/fonts/noto/NotoSans-Regular.ttf', '/usr/share/fonts/noto/NotoSans-Bold.ttf'],
    ['/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf', '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf'],
    ['/usr/share/fonts/liberation/LiberationSans-Regular.ttf', '/usr/share/fonts/liberation/LiberationSans-Bold.ttf'],
    ...(process.env.PREFIX
      ? [[`${process.env.PREFIX}/share/fonts/TTF/DejaVuSans.ttf`, `${process.env.PREFIX}/share/fonts/TTF/DejaVuSans-Bold.ttf`]]
      : []),
    ['/system/fonts/Roboto-Regular.ttf', '/system/fonts/Roboto-Bold.ttf'],
    ['/system/fonts/NotoSans-Regular.ttf', '/system/fonts/NotoSans-Bold.ttf'],
    ['/system/fonts/DroidSans.ttf', '/system/fonts/DroidSans-Bold.ttf'],
    ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf'],
    ['C:\\Windows\\Fonts\\arial.ttf', 'C:\\Windows\\Fonts\\arialbd.ttf'],
  ];
  for (const [reg, bold] of candidates) {
    if (fs.existsSync(reg)) {
      return { regular: reg, bold: fs.existsSync(bold) ? bold : reg };
    }
  }
  return {};
}

function wrapTextLines(text: string, maxWidth: number, font: any, fontSize: number): string[] {
  const out: string[] = [];
  for (const rawLine of String(text || '').split('\n')) {
    const words = rawLine.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const next = `${current} ${words[i]}`;
      if (font.widthOfTextAtSize(next, fontSize) <= maxWidth) {
        current = next;
      } else {
        out.push(current);
        current = words[i];
      }
    }
    out.push(current);
  }
  return out;
}

export async function createPdfBuffer(spec: {
  title?: string;
  subtitle?: string;
  author?: string;
  pageSize?: 'A4' | 'Letter';
  blocks: Array<{
    type: string;
    level?: number;
    text?: string;
    items?: string[];
    headers?: string[];
    rows?: string[][];
  }>;
}): Promise<{ buffer: Buffer; pageCount: number }> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  if (spec.title) pdf.setTitle(spec.title);
  if (spec.author) pdf.setAuthor(spec.author);

  const fontPaths = findUnicodeFontPaths();
  const regularFont = fontPaths.regular
    ? await pdf.embedFont(fs.readFileSync(fontPaths.regular))
    : await pdf.embedFont(StandardFonts.Helvetica);
  const boldFont = fontPaths.bold
    ? await pdf.embedFont(fs.readFileSync(fontPaths.bold))
    : await pdf.embedFont(StandardFonts.HelveticaBold);

  const dims: [number, number] = spec.pageSize === 'Letter' ? [612, 792] : [595.28, 841.89];
  const margin = 48;
  const contentW = dims[0] - margin * 2;
  let page = pdf.addPage(dims);
  let y = dims[1] - margin;

  const newPage = () => {
    page = pdf.addPage(dims);
    y = dims[1] - margin;
  };
  const ensureSpace = (needed: number) => {
    if (y - needed < margin + 20) newPage();
  };

  if (spec.title) {
    for (const line of wrapTextLines(spec.title, contentW, boldFont, 20)) {
      ensureSpace(28);
      page.drawText(line, { x: margin, y, size: 20, font: boldFont, color: rgb(0.06, 0.09, 0.16) });
      y -= 26;
    }
    y -= 4;
  }
  if (spec.subtitle) {
    for (const line of wrapTextLines(spec.subtitle, contentW, regularFont, 12)) {
      ensureSpace(18);
      page.drawText(line, { x: margin, y, size: 12, font: regularFont, color: rgb(0.39, 0.45, 0.55) });
      y -= 17;
    }
    y -= 10;
  }

  for (const blk of spec.blocks || []) {
    if (blk.type === 'pageBreak') {
      newPage();
    } else if (blk.type === 'divider') {
      ensureSpace(16);
      page.drawLine({
        start: { x: margin, y },
        end: { x: dims[0] - margin, y },
        thickness: 0.75,
        color: rgb(0.8, 0.84, 0.88),
      });
      y -= 14;
    } else if (blk.type === 'heading') {
      const size = blk.level === 1 ? 15 : blk.level === 2 ? 13 : 11.5;
      y -= 6;
      for (const line of wrapTextLines(blk.text || '', contentW, boldFont, size)) {
        ensureSpace(size + 8);
        page.drawText(line, { x: margin, y, size, font: boldFont, color: rgb(0.12, 0.23, 0.37) });
        y -= size + 6;
      }
      y -= 4;
    } else if (blk.type === 'bullets' || blk.type === 'numbered') {
      (blk.items ?? []).forEach((item, idx) => {
        const prefix = blk.type === 'numbered' ? `${idx + 1}. ` : '• ';
        const lines = wrapTextLines(`${prefix}${item}`, contentW - 14, regularFont, 10.5);
        for (const line of lines) {
          ensureSpace(16);
          page.drawText(line, { x: margin + 10, y, size: 10.5, font: regularFont, color: rgb(0.12, 0.16, 0.23) });
          y -= 15;
        }
      });
      y -= 6;
    } else if (blk.type === 'table') {
      const allRows: string[][] = [];
      if (blk.headers?.length) allRows.push(blk.headers);
      for (const r of blk.rows ?? []) allRows.push(r);
      const colCount = Math.max(1, ...allRows.map((r) => r.length));
      const colW = contentW / colCount;
      const rowH = 22;
      allRows.forEach((r, rIdx) => {
        ensureSpace(rowH + 4);
        const isHead = Boolean(blk.headers?.length) && rIdx === 0;
        page.drawRectangle({
          x: margin,
          y: y - rowH + 6,
          width: contentW,
          height: rowH,
          color: isHead ? rgb(0.12, 0.23, 0.37) : rIdx % 2 === 1 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
          borderColor: rgb(0.85, 0.88, 0.92),
          borderWidth: 0.5,
        });
        for (let c = 0; c < colCount; c += 1) {
          const txt = String(r[c] ?? '').slice(0, 40);
          page.drawText(txt, {
            x: margin + c * colW + 6,
            y: y - 9,
            size: 9.5,
            font: isHead ? boldFont : regularFont,
            color: isHead ? rgb(1, 1, 1) : rgb(0.06, 0.09, 0.16),
          });
        }
        y -= rowH;
      });
      y -= 10;
    } else if (blk.type === 'callout') {
      const lines = wrapTextLines(blk.text || '', contentW - 20, regularFont, 10.5);
      const boxH = Math.max(26, lines.length * 15 + 12);
      ensureSpace(boxH + 8);
      page.drawRectangle({
        x: margin,
        y: y - boxH + 10,
        width: contentW,
        height: boxH,
        color: rgb(0.94, 0.96, 1),
        borderColor: rgb(0.15, 0.39, 0.92),
        borderWidth: 1,
      });
      let cy = y - 4;
      for (const line of lines) {
        page.drawText(line, { x: margin + 10, y: cy, size: 10.5, font: regularFont, color: rgb(0.12, 0.23, 0.37) });
        cy -= 15;
      }
      y -= boxH + 8;
    } else {
      for (const line of wrapTextLines(blk.text || '', contentW, regularFont, 10.5)) {
        ensureSpace(16);
        page.drawText(line, { x: margin, y, size: 10.5, font: regularFont, color: rgb(0.12, 0.16, 0.23) });
        y -= 15;
      }
      y -= 6;
    }
  }

  const pages = pdf.getPages();
  pages.forEach((p, idx) => {
    p.drawText(`${idx + 1} / ${pages.length}`, {
      x: dims[0] - margin - 32,
      y: 24,
      size: 9,
      font: regularFont,
      color: rgb(0.45, 0.5, 0.58),
    });
  });

  const bytes = await pdf.save();
  return { buffer: Buffer.from(bytes), pageCount: pages.length };
}

function xmlEscape(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlUnescape(text: string): string {
  return String(text ?? '')
    .replace(/&#(\d+);/g, (m, dec) => {
      const code = Number.parseInt(dec, 10);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => {
      const code = Number.parseInt(hex, 16);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function parsePageRanges(spec: string, totalPages: number): number[] {
  if (!totalPages || totalPages < 1) return [];
  const raw = String(spec || '').trim();
  if (!raw) return Array.from({ length: totalPages }, (_, i) => i + 1);
  const out: number[] = [];
  const seen = new Set<number>();
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const a = Math.max(1, Math.min(totalPages, Number(rangeMatch[1])));
      const b = Math.max(1, Math.min(totalPages, Number(rangeMatch[2])));
      const step = a <= b ? 1 : -1;
      for (let i = a; step > 0 ? i <= b : i >= b; i += step) {
        if (!seen.has(i)) {
          seen.add(i);
          out.push(i);
        }
      }
      continue;
    }
    const single = Number(token);
    if (Number.isInteger(single) && single >= 1 && single <= totalPages && !seen.has(single)) {
      seen.add(single);
      out.push(single);
    }
  }
  return out;
}

function replaceInXmlTagParagraphs(
  xml: string,
  paragraphTag: string,
  textTag: string,
  replacements: Record<string, string>,
): { xml: string; count: number } {
  const entries = Object.entries(replacements).filter(([k]) => k.length > 0);
  if (entries.length === 0) return { xml, count: 0 };
  let totalCount = 0;

  const pRegex = new RegExp(`<${paragraphTag}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${paragraphTag}>`, 'g');
  const tRegex = new RegExp(`(<${textTag}(?:\\s[^>]*)?>)([\\s\\S]*?)(<\\/${textTag}>)`, 'g');

  const updated = xml.replace(pRegex, (pBlock) => {
    const matches: Array<{ start: number; end: number; open: string; text: string; close: string }> = [];
    let m: RegExpExecArray | null;
    tRegex.lastIndex = 0;
    while ((m = tRegex.exec(pBlock)) !== null) {
      matches.push({
        start: m.index,
        end: m.index + m[0].length,
        open: m[1],
        text: xmlUnescape(m[2]),
        close: m[3],
      });
    }
    if (matches.length === 0) return pBlock;

    const fullText = matches.map((x) => x.text).join('');
    let nextText = fullText;
    let pReplacements = 0;
    for (const [find, replaceWith] of entries) {
      if (nextText.includes(find)) {
        const parts = nextText.split(find);
        pReplacements += parts.length - 1;
        nextText = parts.join(String(replaceWith ?? ''));
      }
    }
    if (pReplacements === 0) return pBlock;
    totalCount += pReplacements;

    // Fast path: replace inside each text node directly if every replacement happened inside single nodes
    let directHits = 0;
    const directCandidate = pBlock.replace(tRegex, (_, open, body, close) => {
      let nodeText = xmlUnescape(body);
      for (const [find, replaceWith] of entries) {
        if (nodeText.includes(find)) {
          const parts = nodeText.split(find);
          directHits += parts.length - 1;
          nodeText = parts.join(String(replaceWith ?? ''));
        }
      }
      return `${open}${xmlEscape(nodeText)}${close}`;
    });
    if (directHits === pReplacements) return directCandidate;

    // Split-run path: put collapsed text into the first text node and clear the rest
    let nodeIdx = 0;
    return pBlock.replace(tRegex, (_, open, _body, close) => {
      const idx = nodeIdx++;
      if (idx === 0) {
        const preserve = open.includes('xml:space=') ? open : open.replace('>', ' xml:space="preserve">');
        return `${preserve}${xmlEscape(nextText)}${close}`;
      }
      return `${open}${close}`;
    });
  });

  return { xml: updated, count: totalCount };
}

function buildDocxParagraphXml(item: { text: string; heading?: number; bullet?: boolean }): string {
  const escaped = xmlEscape(item.text);
  const heading = Number(item.heading) || 0;
  if (heading >= 1 && heading <= 3) {
    const size = heading === 1 ? 32 : heading === 2 ? 26 : 22;
    return `<w:p><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${escaped}</w:t></w:r></w:p>`;
  }
  const prefix = item.bullet ? '• ' : '';
  const indent = item.bullet ? '<w:ind w:left="360"/>' : '';
  return `<w:p><w:pPr>${indent}<w:spacing w:after="100"/></w:pPr><w:r><w:t xml:space="preserve">${prefix}${escaped}</w:t></w:r></w:p>`;
}

function buildDocxTableXml(table: { headers: string[]; rows: string[][] }): string {
  const headers = Array.isArray(table.headers) ? table.headers : [];
  const rows = Array.isArray(table.rows) ? table.rows : [];
  const makeCell = (text: string, isHeader: boolean) => {
    const shading = isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF2F7"/>' : '';
    const b = isHeader ? '<w:b/>' : '';
    return `<w:tc><w:tcPr>${shading}<w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr><w:p><w:r><w:rPr>${b}</w:rPr><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p></w:tc>`;
  };
  const headerXml = headers.length > 0 ? `<w:tr>${headers.map((h) => makeCell(String(h ?? ''), true)).join('')}</w:tr>` : '';
  const bodyXml = rows.map((r) => `<w:tr>${(Array.isArray(r) ? r : []).map((c) => makeCell(String(c ?? ''), false)).join('')}</w:tr>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:color="E2E8F0"/><w:insideV w:val="single" w:sz="4" w:color="E2E8F0"/></w:tblBorders></w:tblPr>${headerXml}${bodyXml}</w:tbl>`;
}

export async function editDocxBuffer(
  sourceBuffer: Buffer,
  ops: {
    replacements?: Record<string, string>;
    append_paragraphs?: Array<{ text: string; heading?: number; bullet?: boolean }>;
    append_table?: { headers: string[]; rows: string[][] };
  },
): Promise<{ buffer: Buffer; replacementsCount: number; appendedCount: number }> {
  const zip = await JSZip.loadAsync(sourceBuffer);
  let replacementsCount = 0;

  if (ops.replacements && Object.keys(ops.replacements).length > 0) {
    const xmlFiles = Object.keys(zip.files).filter(
      (p) =>
        p === 'word/document.xml' ||
        /^word\/header\d*\.xml$/.test(p) ||
        /^word\/footer\d*\.xml$/.test(p),
    );
    for (const filePath of xmlFiles) {
      const f = zip.file(filePath);
      if (!f) continue;
      const content = await f.async('string');
      const res = replaceInXmlTagParagraphs(content, 'w:p', 'w:t', ops.replacements);
      if (res.count > 0) {
        replacementsCount += res.count;
        zip.file(filePath, res.xml);
      }
    }
  }

  let appendedCount = 0;
  const appendXmlParts: string[] = [];
  if (Array.isArray(ops.append_paragraphs)) {
    for (const p of ops.append_paragraphs) {
      if (p && typeof p.text === 'string') {
        appendXmlParts.push(buildDocxParagraphXml(p));
        appendedCount += 1;
      }
    }
  }
  if (ops.append_table && (ops.append_table.headers?.length || ops.append_table.rows?.length)) {
    appendXmlParts.push(buildDocxTableXml(ops.append_table));
    appendedCount += 1;
  }

  if (appendXmlParts.length > 0) {
    const docFile = zip.file('word/document.xml');
    if (docFile) {
      const docXml = await docFile.async('string');
      const insertion = appendXmlParts.join('');
      const sectIdx = docXml.lastIndexOf('<w:sectPr');
      const bodyCloseIdx = docXml.lastIndexOf('</w:body>');
      let nextXml = docXml;
      if (sectIdx > 0 && sectIdx < bodyCloseIdx) {
        nextXml = `${docXml.slice(0, sectIdx)}${insertion}${docXml.slice(sectIdx)}`;
      } else if (bodyCloseIdx > 0) {
        nextXml = `${docXml.slice(0, bodyCloseIdx)}${insertion}${docXml.slice(bodyCloseIdx)}`;
      }
      zip.file('word/document.xml', nextXml);
    }
  }

  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { buffer: out, replacementsCount, appendedCount };
}

function extractTextFromSlideXml(xml: string): { title: string; lines: string[] } {
  const lines: string[] = [];
  const pRegex = /<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g;
  const tRegex = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g;
  let pm: RegExpExecArray | null;
  while ((pm = pRegex.exec(xml)) !== null) {
    const parts: string[] = [];
    let tm: RegExpExecArray | null;
    tRegex.lastIndex = 0;
    while ((tm = tRegex.exec(pm[1])) !== null) {
      const txt = xmlUnescape(tm[1]);
      if (txt) parts.push(txt);
    }
    const line = parts.join('').trim();
    if (line) lines.push(line);
  }
  return {
    title: lines[0] || '',
    lines: lines.slice(1),
  };
}

export async function editPptxBuffer(
  sourceBuffer: Buffer,
  ops: {
    replacements?: Record<string, string>;
    update_notes?: Array<{ slide: number; notes: string }>;
    delete_slides?: number[];
    add_slides?: Array<{ title: string; bullets?: string[]; body?: string; notes?: string }>;
  },
): Promise<{ buffer: Buffer; slideCount: number; replacementsCount: number; mode: 'in-place' | 'rebuilt' }> {
  const zip = await JSZip.loadAsync(sourceBuffer);
  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml$/)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)\.xml$/)?.[1] || 0);
      return na - nb;
    });

  let replacementsCount = 0;
  if (ops.replacements && Object.keys(ops.replacements).length > 0) {
    for (const sp of slidePaths) {
      const f = zip.file(sp);
      if (!f) continue;
      const content = await f.async('string');
      const res = replaceInXmlTagParagraphs(content, 'a:p', 'a:t', ops.replacements);
      if (res.count > 0) {
        replacementsCount += res.count;
        zip.file(sp, res.xml);
      }
    }
  }

  if (Array.isArray(ops.update_notes)) {
    for (const n of ops.update_notes) {
      const idx = Math.floor(Number(n?.slide) || 0);
      if (idx < 1) continue;
      const notePath = `ppt/notesSlides/notesSlide${idx}.xml`;
      const nf = zip.file(notePath);
      if (!nf) continue;
      const content = await nf.async('string');
      const escaped = xmlEscape(String(n.notes ?? ''));
      const updated = content.replace(
        /(<a:p(?:\s[^>]*)?>)([\s\S]*?)(<\/a:p>)/,
        `$1<a:r><a:t xml:space="preserve">${escaped}</a:t></a:r>$3`,
      );
      zip.file(notePath, updated);
    }
  }

  const hasDelete = Array.isArray(ops.delete_slides) && ops.delete_slides.length > 0;
  const hasAdd = Array.isArray(ops.add_slides) && ops.add_slides.length > 0;

  if (!hasDelete && !hasAdd) {
    const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    return { buffer: out, slideCount: slidePaths.length, replacementsCount, mode: 'in-place' };
  }

  const deleteSet = new Set((ops.delete_slides ?? []).map((n) => Math.floor(Number(n))));
  const slidesSpec: Array<{
    layout: string;
    title: string;
    bullets?: string[];
    notes?: string;
  }> = [];

  for (let i = 0; i < slidePaths.length; i += 1) {
    const slideNum = i + 1;
    if (deleteSet.has(slideNum)) continue;
    const f = zip.file(slidePaths[i]);
    if (!f) continue;
    const xml = await f.async('string');
    const extracted = extractTextFromSlideXml(xml);
    const noteUpdate = ops.update_notes?.find((u) => Math.floor(Number(u.slide)) === slideNum);
    slidesSpec.push({
      layout: i === 0 ? 'title' : 'bullets',
      title: extracted.title || `Slide ${slideNum}`,
      bullets: extracted.lines,
      notes: noteUpdate?.notes,
    });
  }

  if (Array.isArray(ops.add_slides)) {
    for (const s of ops.add_slides) {
      if (!s) continue;
      const bullets = Array.isArray(s.bullets)
        ? s.bullets.map(String)
        : s.body
          ? String(s.body)
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean)
          : [];
      slidesSpec.push({
        layout: 'bullets',
        title: String(s.title || 'New slide'),
        bullets,
        notes: s.notes ? String(s.notes) : undefined,
      });
    }
  }

  if (slidesSpec.length === 0) {
    slidesSpec.push({ layout: 'title', title: 'Presentation' });
  }

  const rebuilt = await createPptxBuffer({
    theme: 'minimal-light',
    slides: slidesSpec,
  });
  return {
    buffer: rebuilt.buffer,
    slideCount: rebuilt.slideCount,
    replacementsCount,
    mode: 'rebuilt',
  };
}

export async function editPdfBuffer(ops: {
  action: 'merge' | 'extract' | 'delete' | 'rotate';
  sourceBuffer?: Buffer;
  sourceBuffers?: Buffer[];
  pages?: string;
  angle?: number;
}): Promise<{ buffer: Buffer; pageCount: number }> {
  const action = ops.action;

  if (action === 'merge') {
    const list = ops.sourceBuffers ?? [];
    if (list.length < 2) throw new Error('merge requires at least 2 PDF sources');
    const out = await PDFDocument.create();
    for (const buf of list) {
      const src = await PDFDocument.load(buf, { ignoreEncryption: true });
      const indices = src.getPageIndices();
      const copied = await out.copyPages(src, indices);
      for (const p of copied) out.addPage(p);
    }
    const bytes = await out.save();
    return { buffer: Buffer.from(bytes), pageCount: out.getPageCount() };
  }

  if (!ops.sourceBuffer) throw new Error(`${action} requires a PDF source`);
  const src = await PDFDocument.load(ops.sourceBuffer, { ignoreEncryption: true });
  const total = src.getPageCount();
  const targetPages1Based = parsePageRanges(ops.pages || '', total);

  if (action === 'extract') {
    if (targetPages1Based.length === 0) throw new Error('No valid pages selected to extract');
    const out = await PDFDocument.create();
    const copied = await out.copyPages(
      src,
      targetPages1Based.map((p) => p - 1),
    );
    for (const p of copied) out.addPage(p);
    const bytes = await out.save();
    return { buffer: Buffer.from(bytes), pageCount: out.getPageCount() };
  }

  if (action === 'delete') {
    const delSet = new Set(targetPages1Based);
    const keepIndices: number[] = [];
    for (let i = 1; i <= total; i += 1) {
      if (!delSet.has(i)) keepIndices.push(i - 1);
    }
    if (keepIndices.length === 0) throw new Error('Cannot delete all pages from a PDF');
    const out = await PDFDocument.create();
    const copied = await out.copyPages(src, keepIndices);
    for (const p of copied) out.addPage(p);
    const bytes = await out.save();
    return { buffer: Buffer.from(bytes), pageCount: out.getPageCount() };
  }

  if (action === 'rotate') {
    const angle = Number(ops.angle) || 90;
    const pagesToRotate = targetPages1Based.length > 0 ? targetPages1Based : Array.from({ length: total }, (_, i) => i + 1);
    for (const p1 of pagesToRotate) {
      const page = src.getPage(p1 - 1);
      const current = page.getRotation().angle || 0;
      page.setRotation(degrees((current + angle) % 360));
    }
    const bytes = await src.save();
    return { buffer: Buffer.from(bytes), pageCount: total };
  }

  throw new Error(`Unsupported pdf_edit action: ${String(action)}`);
}

function diffLinesCompact(aLines: string[], bLines: string[], maxLines: number): {
  lines: string[];
  added: number;
  removed: number;
} {
  const out: string[] = [];
  let added = 0;
  let removed = 0;

  // Bounded LCS for reasonable files, fallback to set-based line diff for huge inputs
  const m = aLines.length;
  const n = bLines.length;
  if (m * n <= 160_000) {
    const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        dp[i][j] = aLines[i] === bLines[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m || j < n) {
      if (i < m && j < n && aLines[i] === bLines[j]) {
        i += 1;
        j += 1;
      } else if (i < m && (j === n || dp[i + 1][j] >= dp[i][j + 1])) {
        removed += 1;
        if (out.length < maxLines) out.push(`- ${aLines[i]}`);
        i += 1;
      } else if (j < n) {
        added += 1;
        if (out.length < maxLines) out.push(`+ ${bLines[j]}`);
        j += 1;
      }
    }
  } else {
    const setA = new Set(aLines);
    const setB = new Set(bLines);
    for (const line of aLines) {
      if (!setB.has(line)) {
        removed += 1;
        if (out.length < maxLines) out.push(`- ${line}`);
      }
    }
    for (const line of bLines) {
      if (!setA.has(line)) {
        added += 1;
        if (out.length < maxLines) out.push(`+ ${line}`);
      }
    }
  }
  return { lines: out, added, removed };
}

export async function diffDocuments(
  a: { buffer: Buffer; filename: string },
  b: { buffer: Buffer; filename: string },
  maxLines = 120,
): Promise<string> {
  const extA = path.extname(a.filename).toLowerCase();
  const extB = path.extname(b.filename).toLowerCase();
  const limit = Math.max(10, Math.min(500, Number(maxLines) || 120));

  if ((extA === '.xlsx' || extA === '.xlsm') && (extB === '.xlsx' || extB === '.xlsm')) {
    const wbA = new ExcelJS.Workbook();
    const wbB = new ExcelJS.Workbook();
    await wbA.xlsx.load(a.buffer as any);
    await wbB.xlsx.load(b.buffer as any);

    const sheetNames = Array.from(
      new Set([...wbA.worksheets.map((s) => s.name), ...wbB.worksheets.map((s) => s.name)]),
    );
    const diffs: string[] = [];
    let totalChanged = 0;

    for (const sName of sheetNames) {
      const wsA = wbA.getWorksheet(sName);
      const wsB = wbB.getWorksheet(sName);
      if (!wsA) {
        diffs.push(`+ Sheet added: "${sName}"`);
        totalChanged += 1;
        continue;
      }
      if (!wsB) {
        diffs.push(`- Sheet removed: "${sName}"`);
        totalChanged += 1;
        continue;
      }
      const maxRow = Math.max(wsA.rowCount, wsB.rowCount);
      const maxCol = Math.max(wsA.columnCount, wsB.columnCount);
      const sheetChanges: string[] = [];
      for (let r = 1; r <= maxRow; r += 1) {
        for (let c = 1; c <= maxCol; c += 1) {
          const valA = wsA.getRow(r).getCell(c).value;
          const valB = wsB.getRow(r).getCell(c).value;
          const strA = valA && typeof valA === 'object' && 'formula' in valA
            ? `=${(valA as any).formula}`
            : String(valA ?? '');
          const strB = valB && typeof valB === 'object' && 'formula' in valB
            ? `=${(valB as any).formula}`
            : String(valB ?? '');
          if (strA !== strB) {
            totalChanged += 1;
            if (diffs.length + sheetChanges.length < limit) {
              const ref = `${formatColLetter(c)}${r}`;
              sheetChanges.push(`  ${ref}: "${strA}" -> "${strB}"`);
            }
          }
        }
      }
      if (sheetChanges.length > 0) {
        diffs.push(`[Sheet: ${sName}]`);
        diffs.push(...sheetChanges);
      }
    }

    if (totalChanged === 0) {
      return `No differences found between "${a.filename}" and "${b.filename}".`;
    }
    const truncated = diffs.length >= limit ? `\n...(showing first ${limit} lines of ${totalChanged} total changes)` : '';
    return `Excel diff: "${a.filename}" vs "${b.filename}" (${totalChanged} change(s)):\n${diffs.join('\n')}${truncated}`;
  }

  const textA = await inspectDocumentBuffer(a.buffer, a.filename);
  const textB = await inspectDocumentBuffer(b.buffer, b.filename);
  const linesA = textA.split('\n').map((l) => l.trimEnd());
  const linesB = textB.split('\n').map((l) => l.trimEnd());
  const res = diffLinesCompact(linesA, linesB, limit);
  if (res.added === 0 && res.removed === 0) {
    return `No textual differences found between "${a.filename}" and "${b.filename}".`;
  }
  const truncated = res.added + res.removed > limit ? `\n...(truncated to ${limit} diff lines)` : '';
  return `Diff: "${a.filename}" -> "${b.filename}" (+${res.added} added, -${res.removed} removed):\n${res.lines.join('\n')}${truncated}`;
}

function parseCsvText(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const text = csv.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

function markdownToDocBlocks(markdown: string): Array<{
  type: string;
  level?: number;
  text?: string;
  items?: string[];
}> {
  const blocks: Array<{ type: string; level?: number; text?: string; items?: string[] }> = [];
  let bullets: string[] = [];
  const flushBullets = () => {
    if (bullets.length > 0) {
      blocks.push({ type: 'bullets', items: bullets });
      bullets = [];
    }
  };
  for (const raw of String(markdown || '').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flushBullets();
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      flushBullets();
      blocks.push({ type: 'heading', level: h[1].length, text: h[2].trim() });
      continue;
    }
    const b = line.match(/^[-*•]\s+(.*)$/);
    if (b) {
      bullets.push(b[1].trim());
      continue;
    }
    flushBullets();
    if (/^---+$/.test(line)) {
      blocks.push({ type: 'divider' });
    } else {
      blocks.push({ type: 'paragraph', text: line.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1') });
    }
  }
  flushBullets();
  return blocks.length > 0 ? blocks : [{ type: 'paragraph', text: markdown || '' }];
}

export async function convertDocumentBuffer(
  source: { buffer: Buffer; filename: string },
  targetFormat: 'pdf' | 'docx' | 'pptx' | 'csv' | 'xlsx' | 'md' | 'txt',
): Promise<{ buffer: Buffer; ext: string }> {
  const ext = path.extname(source.filename).toLowerCase();
  const target = targetFormat.toLowerCase().replace(/^\./, '') as typeof targetFormat;

  if ((ext === '.xlsx' || ext === '.xlsm') && target === 'csv') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(source.buffer as any);
    const ws = wb.worksheets[0];
    const lines: string[] = [];
    ws?.eachRow((row) => {
      const vals = (row.values as any[]).slice(1).map((v) => {
        const s = v && typeof v === 'object' && 'result' in v ? String((v as any).result ?? '') : String(v ?? '');
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      });
      lines.push(vals.join(','));
    });
    return { buffer: Buffer.from(lines.join('\n'), 'utf8'), ext: 'csv' };
  }

  if (ext === '.csv' && target === 'xlsx') {
    const rows = parseCsvText(source.buffer.toString('utf8'));
    const headers = rows[0] || ['Column 1'];
    const dataRows = rows.slice(1);
    const out = await createXlsxBuffer({
      sheets: [{ name: 'Sheet1', columns: headers, rows: dataRows, freezeHeader: true, autoFilter: true }],
    });
    return { buffer: out.buffer, ext: 'xlsx' };
  }

  const isTextSource = ext === '.md' || ext === '.txt' || ext === '.csv';
  const extractedText = isTextSource
    ? source.buffer.toString('utf8')
    : await inspectDocumentBuffer(source.buffer, source.filename);

  if (target === 'md' || target === 'txt') {
    return { buffer: Buffer.from(extractedText, 'utf8'), ext: target };
  }

  const blocks = markdownToDocBlocks(extractedText);
  const title = path.basename(source.filename, ext);

  if (target === 'docx') {
    const buffer = await createDocxBuffer({ title, blocks });
    return { buffer, ext: 'docx' };
  }

  if (target === 'pdf') {
    const out = await createPdfBuffer({ title, blocks, pageSize: 'A4' });
    return { buffer: out.buffer, ext: 'pdf' };
  }

  if (target === 'pptx') {
    const slides: Array<{ layout: string; title: string; bullets?: string[] }> = [];
    let currentTitle = title;
    let currentBullets: string[] = [];
    const pushSlide = () => {
      if (currentBullets.length > 0 || slides.length === 0) {
        slides.push({
          layout: slides.length === 0 ? 'title' : 'bullets',
          title: currentTitle,
          bullets: currentBullets.slice(0, 8),
        });
      }
      currentBullets = [];
    };
    for (const b of blocks) {
      if (b.type === 'heading' && b.text) {
        if (currentBullets.length > 0) pushSlide();
        currentTitle = b.text;
      } else if (b.type === 'bullets' && b.items) {
        currentBullets.push(...b.items);
      } else if (b.text) {
        currentBullets.push(b.text);
      }
    }
    pushSlide();
    const out = await createPptxBuffer({ title, theme: 'minimal-light', slides });
    return { buffer: out.buffer, ext: 'pptx' };
  }

  throw new Error(`Unsupported conversion: ${ext} -> .${target}`);
}

export async function createCheatsheetPdfBuffer(
  title: string,
  markdown: string,
): Promise<{ buffer: Buffer; pageCount: number }> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fontPaths = findUnicodeFontPaths();
  let font: any;
  let boldFont: any;
  if (fontPaths.regular) {
    font = await pdf.embedFont(fs.readFileSync(fontPaths.regular), { subset: true });
    boldFont = fontPaths.bold
      ? await pdf.embedFont(fs.readFileSync(fontPaths.bold), { subset: true })
      : font;
  } else {
    font = await pdf.embedFont(StandardFonts.Helvetica);
    boldFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  }

  const pageW = 595.28;
  const pageH = 841.89;
  const margin = 28;
  const colGap = 16;
  const colW = (pageW - margin * 2 - colGap) / 2;

  const page = pdf.addPage([pageW, pageH]);
  // Crisp header strip
  page.drawRectangle({ x: 0, y: pageH - 52, width: pageW, height: 52, color: rgb(0.09, 0.12, 0.18) });
  page.drawText(String(title || 'Шпаргалка').slice(0, 72), {
    x: margin,
    y: pageH - 33,
    size: 16,
    font: boldFont,
    color: rgb(0.98, 0.99, 1),
  });
  page.drawText('DevX · 1-page Cheatsheet', {
    x: pageW - margin - 115,
    y: pageH - 31,
    size: 8.5,
    font,
    color: rgb(0.68, 0.74, 0.84),
  });

  const bodyLines = String(markdown || '')
    .split('\n')
    .map((l) => l.trimEnd());

  let col = 0;
  let y = pageH - 72;
  const lineHeight = 10.8;
  const minY = margin + 12;

  for (const raw of bodyLines) {
    const line = raw.trim();
    if (!line) {
      y -= 4;
      continue;
    }
    const isHeading = /^#{1,3}\s+/.test(line);
    const clean = line
      .replace(/^#{1,3}\s+/, '')
      .replace(/^[-*]\s+/, '• ')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1');
    const useFont = isHeading ? boldFont : font;
    const fontSize = isHeading ? 9.5 : 8.2;
    const wrapped = wrapTextLines(clean, colW, useFont, fontSize);

    for (const wLine of wrapped) {
      if (y - lineHeight < minY) {
        if (col === 0) {
          col = 1;
          y = pageH - 72;
          page.drawLine({
            start: { x: margin + colW + colGap / 2, y: pageH - 64 },
            end: { x: margin + colW + colGap / 2, y: minY },
            thickness: 0.6,
            color: rgb(0.84, 0.87, 0.91),
          });
        } else {
          break;
        }
      }
      const x = margin + col * (colW + colGap);
      page.drawText(wLine, {
        x,
        y,
        size: fontSize,
        font: useFont,
        color: isHeading ? rgb(0.11, 0.24, 0.48) : rgb(0.14, 0.17, 0.22),
      });
      y -= isHeading ? lineHeight + 2 : lineHeight;
    }
    if (isHeading) y -= 1;
  }

  const bytes = await pdf.save();
  return { buffer: Buffer.from(bytes), pageCount: 1 };
}

export function buildDocTools(): ToolDefinition[] {
  return [
    {
      name: 'doc_inspect',
      description:
        'Inspect the structure of a document (XLSX/XLSM sheets, dimensions, formulas; PPTX slides & speaker notes; DOCX headings & tables; PDF page count & form fields). Accepts an attachment name, artifact:<id>, or file path.',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Attachment name, library item / artifact:<id>, or file path.' },
        },
        required: ['source'],
      },
    },
    {
      name: 'xlsx_create',
      description:
        'Create a professionally styled Excel (.xlsx) workbook with multiple sheets, formulas (automatically evaluated and checked for #DIV/0!/#REF!/#NAME? errors), number formats, freeze panes, and auto-filters. Displays a downloadable/viewable file card in the chat.',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Output filename, e.g. "budget-2026.xlsx".' },
          sheets: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                columns: { type: 'array', items: { type: 'string' } },
                rows: { type: 'array', items: { type: 'array' } },
                formulas: { type: 'object', description: 'Optional map of A1 cell ref -> Excel formula, e.g. {"B10": "=SUM(B2:B9)"}.' },
                numberFormats: { type: 'object', description: 'Optional map of column letter or A1 ref -> Excel format, e.g. {"B": "#,##0.00"}.' },
                boldRows: { type: 'array', items: { type: 'number' }, description: '1-based row numbers to highlight as total/summary rows.' },
                freezeHeader: { type: 'boolean' },
                autoFilter: { type: 'boolean' },
                charts: {
                  type: 'array',
                  description: 'Optional embedded native Excel charts (pie, doughnut, bar, line). Example: [{"type":"pie","title":"Costs","categoriesRange":"A4:A10","valuesRange":"C4:C10"}].',
                  items: {
                    type: 'object',
                    properties: {
                      type: { type: 'string', enum: ['pie', 'doughnut', 'bar', 'line'] },
                      title: { type: 'string' },
                      categoriesRange: { type: 'string', description: 'e.g. "A2:A8"' },
                      valuesRange: { type: 'string', description: 'e.g. "C2:C8"' },
                      series: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: { name: { type: 'string' }, range: { type: 'string' } },
                          required: ['range'],
                        },
                      },
                      position: { type: 'string', description: 'Optional top-left anchor cell like "E2".' },
                    },
                    required: ['type', 'categoriesRange'],
                  },
                },
              },
            },
          },
        },
        required: ['filename', 'sheets'],
      },
    },
    {
      name: 'xlsx_edit',
      description:
        'Edit an existing .xlsx workbook (set cells/formulas, append rows, or add sheets), recalculate all formulas, and save as an updated artifact.',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Existing .xlsx attachment name, artifact:<id>, or file path.' },
          filename: { type: 'string', description: 'Output filename (defaults to original name).' },
          setCells: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                sheet: { type: 'string' },
                cell: { type: 'string' },
                value: {},
              },
              required: ['cell', 'value'],
            },
          },
          appendRows: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                sheet: { type: 'string' },
                rows: { type: 'array', items: { type: 'array' } },
              },
              required: ['rows'],
            },
          },
          addSheets: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                columns: { type: 'array', items: { type: 'string' } },
                rows: { type: 'array', items: { type: 'array' } },
              },
              required: ['name'],
            },
          },
          addCharts: {
            type: 'array',
            description: 'Optional charts (pie, doughnut, bar, line) to embed into sheets.',
            items: {
              type: 'object',
              properties: {
                sheet: { type: 'string' },
                type: { type: 'string', enum: ['pie', 'doughnut', 'bar', 'line'] },
                title: { type: 'string' },
                categoriesRange: { type: 'string' },
                valuesRange: { type: 'string' },
                series: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { name: { type: 'string' }, range: { type: 'string' } },
                    required: ['range'],
                  },
                },
                position: { type: 'string' },
              },
              required: ['type', 'categoriesRange'],
            },
          },
        },
        required: ['source'],
      },
    },
    {
      name: 'pptx_create',
      description:
        'Create a designer-quality PowerPoint (.pptx) presentation using curated themes and layouts (title, bullets, two-column, kpi-cards, table, chart, timeline, quote) with automatic typography and speaker notes.',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Output filename, e.g. "deck.pptx".' },
          title: { type: 'string' },
          theme: {
            type: 'string',
            enum: ['executive-dark', 'minimal-light', 'corporate-blue', 'warm-editorial', 'tech-neon', 'academic-classic'],
          },
          aspectRatio: { type: 'string', enum: ['16:9', '4:3'] },
          slides: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                layout: {
                  type: 'string',
                  enum: ['title', 'bullets', 'two-column', 'kpi-cards', 'table', 'chart', 'timeline', 'quote'],
                },
                title: { type: 'string' },
                subtitle: { type: 'string' },
                bullets: { type: 'array', items: { type: 'string' } },
                left: { type: 'object' },
                right: { type: 'object' },
                kpis: { type: 'array', items: { type: 'object' } },
                table: { type: 'object' },
                chart: { type: 'object' },
                steps: { type: 'array', items: { type: 'object' } },
                quote: { type: 'string' },
                author: { type: 'string' },
                notes: { type: 'string' },
              },
            },
          },
        },
        required: ['filename', 'slides'],
      },
    },
    {
      name: 'docx_create',
      description:
        'Create a formatted Word (.docx) document with headings, paragraphs, bullet/numbered lists, styled tables, callouts, headers/footers, and page numbers.',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Output filename, e.g. "report.docx".' },
          title: { type: 'string' },
          subtitle: { type: 'string' },
          author: { type: 'string' },
          header: { type: 'string' },
          footer: { type: 'string' },
          pageNumbers: { type: 'boolean' },
          blocks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: {
                  type: 'string',
                  enum: ['heading', 'paragraph', 'bullets', 'numbered', 'table', 'callout', 'divider', 'pageBreak'],
                },
                level: { type: 'number' },
                text: { type: 'string' },
                items: { type: 'array', items: { type: 'string' } },
                headers: { type: 'array', items: { type: 'string' } },
                rows: { type: 'array', items: { type: 'array' } },
              },
              required: ['type'],
            },
          },
        },
        required: ['filename', 'blocks'],
      },
    },
    {
      name: 'pdf_create',
      description:
        'Create a clean, Unicode/Cyrillic-safe PDF document with headings, wrapped paragraphs, bullet/numbered lists, tables, callouts, and page numbers.',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Output filename, e.g. "summary.pdf".' },
          title: { type: 'string' },
          subtitle: { type: 'string' },
          author: { type: 'string' },
          pageSize: { type: 'string', enum: ['A4', 'Letter'] },
          blocks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: {
                  type: 'string',
                  enum: ['heading', 'paragraph', 'bullets', 'numbered', 'table', 'callout', 'divider', 'pageBreak'],
                },
                level: { type: 'number' },
                text: { type: 'string' },
                items: { type: 'array', items: { type: 'string' } },
                headers: { type: 'array', items: { type: 'string' } },
                rows: { type: 'array', items: { type: 'array' } },
              },
              required: ['type'],
            },
          },
        },
        required: ['filename', 'blocks'],
      },
    },
    {
      name: 'docx_edit',
      description:
        'Edit an existing Word (.docx) document in place: replace {{placeholders}} or text across body/headers/footers, append paragraphs/headings/bullets, or append a table.',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Existing .docx attachment name, artifact:<id>, or file path.' },
          filename: { type: 'string', description: 'Output filename (defaults to original name).' },
          replacements: { type: 'object', description: 'Map of text/placeholder -> replacement, e.g. {"{{NAME}}": "Иван"}.' },
          append_paragraphs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string' },
                heading: { type: 'number' },
                bullet: { type: 'boolean' },
              },
              required: ['text'],
            },
          },
          append_table: {
            type: 'object',
            properties: {
              headers: { type: 'array', items: { type: 'string' } },
              rows: { type: 'array', items: { type: 'array' } },
            },
          },
        },
        required: ['source'],
      },
    },
    {
      name: 'pptx_edit',
      description:
        'Edit an existing PowerPoint (.pptx) presentation: replace text across slides, update speaker notes, delete slides by 1-based number, or append new slides.',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Existing .pptx attachment name, artifact:<id>, or file path.' },
          filename: { type: 'string', description: 'Output filename (defaults to original name).' },
          replacements: { type: 'object', description: 'Map of find -> replace across slide text.' },
          update_notes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                slide: { type: 'number' },
                notes: { type: 'string' },
              },
              required: ['slide', 'notes'],
            },
          },
          delete_slides: { type: 'array', items: { type: 'number' }, description: '1-based slide numbers to remove.' },
          add_slides: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                bullets: { type: 'array', items: { type: 'string' } },
                body: { type: 'string' },
                notes: { type: 'string' },
              },
              required: ['title'],
            },
          },
        },
        required: ['source'],
      },
    },
    {
      name: 'pdf_edit',
      description:
        'Manipulate PDF files: merge multiple PDFs, extract selected pages, delete pages, or rotate pages.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['merge', 'extract', 'delete', 'rotate'] },
          source: { type: 'string', description: 'Single PDF source for extract/delete/rotate.' },
          sources: { type: 'array', items: { type: 'string' }, description: 'List of PDF sources for merge.' },
          pages: { type: 'string', description: '1-based page ranges, e.g. "1-3,5".' },
          angle: { type: 'number', description: 'Rotation angle in degrees (90, 180, 270).' },
          filename: { type: 'string', description: 'Output PDF filename.' },
        },
        required: ['action'],
      },
    },
    {
      name: 'doc_diff',
      description:
        'Compare two documents (DOCX, PDF, PPTX, XLSX, TXT, MD) and return a structured diff of added/removed text lines or changed Excel cells/formulas.',
      parameters: {
        type: 'object',
        properties: {
          source_a: { type: 'string', description: 'First document name, artifact:<id>, or path.' },
          source_b: { type: 'string', description: 'Second document name, artifact:<id>, or path.' },
          max_lines: { type: 'number', description: 'Maximum diff lines to return (default 120).' },
        },
        required: ['source_a', 'source_b'],
      },
    },
    {
      name: 'doc_convert',
      description:
        'Convert a document between formats (.xlsx <-> .csv, .md/.txt -> .docx/.pdf/.pptx, .docx/.pdf/.pptx -> .md/.txt).',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Source document name, artifact:<id>, or path.' },
          target_format: { type: 'string', enum: ['pdf', 'docx', 'pptx', 'csv', 'xlsx', 'md', 'txt'] },
          filename: { type: 'string', description: 'Optional output filename.' },
        },
        required: ['source', 'target_format'],
      },
    },
    {
      name: 'doc_render_preview',
      description:
        'Render pages of a PDF (or Office file if LibreOffice is available) into PNG previews to verify layout and page count.',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Attachment name, artifact:<id>, or file path.' },
          maxPages: { type: 'number', description: 'Maximum pages to render (default 4).' },
        },
        required: ['source'],
      },
    },
  ];
}

export async function executeDocTool(
  name: string,
  args: any,
  ctx: DocToolContext,
): Promise<string | null> {
  if (name === 'doc_inspect') {
    const resolved = resolveDocumentBuffer(String(args?.source ?? ''), ctx);
    if (!resolved) {
      return `Document not found: "${String(args?.source ?? '')}". Check attachment name, artifact:<id>, or file path.`;
    }
    return inspectDocumentBuffer(resolved.buffer, resolved.filename);
  }

  if (name === 'xlsx_create') {
    const filename = ensureExt(args?.filename, 'xlsx');
    const sheets = Array.isArray(args?.sheets) ? args.sheets : [];
    if (sheets.length === 0) throw new Error('sheets array is required and must not be empty');
    const out = await createXlsxBuffer({ sheets });
    const saved = saveArtifactAndEmit(out.buffer, filename, 'xlsx', ctx);
    const errNote =
      out.errors.length > 0
        ? `\nWarning: Formula errors detected (fix with xlsx_edit or recreate):\n${out.errors.join('\n')}`
        : '\nAll formulas evaluated cleanly with 0 errors.';
    return `Created Excel workbook "${filename}" (artifact:${saved.artifactId}, sheets: ${out.sheetNames.join(', ')}, formulas: ${out.formulaCount}${out.chartCount > 0 ? `, charts: ${out.chartCount}` : ''}) and attached a file card in the chat.${errNote}`;
  }

  if (name === 'xlsx_edit') {
    const resolved = resolveDocumentBuffer(String(args?.source ?? ''), ctx);
    if (!resolved) {
      return `Workbook not found: "${String(args?.source ?? '')}".`;
    }
    const filename = ensureExt(args?.filename || resolved.filename, 'xlsx');
    const out = await editXlsxBuffer(resolved.buffer, {
      setCells: args?.setCells,
      appendRows: args?.appendRows,
      addSheets: args?.addSheets,
      addCharts: args?.addCharts,
    });
    const saved = saveArtifactAndEmit(out.buffer, filename, 'xlsx', ctx);
    const errNote =
      out.errors.length > 0
        ? `\nWarning: Formula errors detected:\n${out.errors.join('\n')}`
        : '\nAll formulas recalculated with 0 errors.';
    return `Updated workbook "${filename}" (artifact:${saved.artifactId}, sheets: ${out.sheetNames.join(', ')}) and attached a file card in the chat.${errNote}`;
  }

  if (name === 'pptx_create') {
    const filename = ensureExt(args?.filename, 'pptx');
    const slides = Array.isArray(args?.slides) ? args.slides : [];
    if (slides.length === 0) throw new Error('slides array is required and must not be empty');
    const out = await createPptxBuffer({
      title: args?.title,
      theme: args?.theme,
      aspectRatio: args?.aspectRatio,
      slides,
    });
    const saved = saveArtifactAndEmit(out.buffer, filename, 'pptx', ctx);
    return `Created PowerPoint presentation "${filename}" (${out.slideCount} slides, artifact:${saved.artifactId}) and attached a file card in the chat.`;
  }

  if (name === 'docx_create') {
    const filename = ensureExt(args?.filename, 'docx');
    const blocks = Array.isArray(args?.blocks) ? args.blocks : [];
    if (blocks.length === 0) throw new Error('blocks array is required and must not be empty');
    const buffer = await createDocxBuffer({
      title: args?.title,
      subtitle: args?.subtitle,
      author: args?.author,
      header: args?.header,
      footer: args?.footer,
      pageNumbers: args?.pageNumbers,
      blocks,
    });
    const saved = saveArtifactAndEmit(buffer, filename, 'docx', ctx);
    return `Created Word document "${filename}" (artifact:${saved.artifactId}) and attached a file card in the chat.`;
  }

  if (name === 'pdf_create') {
    const filename = ensureExt(args?.filename, 'pdf');
    const blocks = Array.isArray(args?.blocks) ? args.blocks : [];
    if (blocks.length === 0) throw new Error('blocks array is required and must not be empty');
    const out = await createPdfBuffer({
      title: args?.title,
      subtitle: args?.subtitle,
      author: args?.author,
      pageSize: args?.pageSize,
      blocks,
    });
    const saved = saveArtifactAndEmit(out.buffer, filename, 'pdf', ctx);
    return `Created PDF document "${filename}" (${out.pageCount} page(s), artifact:${saved.artifactId}) and attached a file card in the chat.`;
  }

  if (name === 'docx_edit') {
    const resolved = resolveDocumentBuffer(String(args?.source ?? ''), ctx);
    if (!resolved) {
      return `Document not found: "${String(args?.source ?? '')}".`;
    }
    const filename = ensureExt(args?.filename || resolved.filename, 'docx');
    const out = await editDocxBuffer(resolved.buffer, {
      replacements: args?.replacements,
      append_paragraphs: args?.append_paragraphs,
      append_table: args?.append_table,
    });
    const saved = saveArtifactAndEmit(out.buffer, filename, 'docx', ctx);
    return `Updated Word document "${filename}" (artifact:${saved.artifactId}, replacements: ${out.replacementsCount}, appended: ${out.appendedCount}) and attached a file card in the chat.`;
  }

  if (name === 'pptx_edit') {
    const resolved = resolveDocumentBuffer(String(args?.source ?? ''), ctx);
    if (!resolved) {
      return `Presentation not found: "${String(args?.source ?? '')}".`;
    }
    const filename = ensureExt(args?.filename || resolved.filename, 'pptx');
    const out = await editPptxBuffer(resolved.buffer, {
      replacements: args?.replacements,
      update_notes: args?.update_notes,
      delete_slides: args?.delete_slides,
      add_slides: args?.add_slides,
    });
    const saved = saveArtifactAndEmit(out.buffer, filename, 'pptx', ctx);
    return `Updated presentation "${filename}" (${out.slideCount} slides, mode: ${out.mode}, replacements: ${out.replacementsCount}, artifact:${saved.artifactId}) and attached a file card in the chat.`;
  }

  if (name === 'pdf_edit') {
    const action = String(args?.action || '').toLowerCase() as 'merge' | 'extract' | 'delete' | 'rotate';
    if (!['merge', 'extract', 'delete', 'rotate'].includes(action)) {
      throw new Error(`Invalid pdf_edit action: "${action}"`);
    }
    let out: { buffer: Buffer; pageCount: number };
    let defaultName = `edited-${action}.pdf`;
    if (action === 'merge') {
      const list = Array.isArray(args?.sources) ? args.sources : [];
      const buffers: Buffer[] = [];
      for (const s of list) {
        const res = resolveDocumentBuffer(String(s ?? ''), ctx);
        if (!res) return `PDF source not found: "${String(s ?? '')}".`;
        buffers.push(res.buffer);
      }
      out = await editPdfBuffer({ action: 'merge', sourceBuffers: buffers });
      defaultName = 'merged.pdf';
    } else {
      const res = resolveDocumentBuffer(String(args?.source ?? ''), ctx);
      if (!res) return `PDF not found: "${String(args?.source ?? '')}".`;
      defaultName = res.filename;
      out = await editPdfBuffer({
        action,
        sourceBuffer: res.buffer,
        pages: args?.pages,
        angle: args?.angle,
      });
    }
    const filename = ensureExt(args?.filename || defaultName, 'pdf');
    const saved = saveArtifactAndEmit(out.buffer, filename, 'pdf', ctx);
    return `Completed PDF ${action} -> "${filename}" (${out.pageCount} page(s), artifact:${saved.artifactId}) and attached a file card in the chat.`;
  }

  if (name === 'doc_diff') {
    const a = resolveDocumentBuffer(String(args?.source_a ?? ''), ctx);
    if (!a) return `Document A not found: "${String(args?.source_a ?? '')}".`;
    const b = resolveDocumentBuffer(String(args?.source_b ?? ''), ctx);
    if (!b) return `Document B not found: "${String(args?.source_b ?? '')}".`;
    return diffDocuments(a, b, Number(args?.max_lines) || 120);
  }

  if (name === 'doc_convert') {
    const resolved = resolveDocumentBuffer(String(args?.source ?? ''), ctx);
    if (!resolved) return `Document not found: "${String(args?.source ?? '')}".`;
    const targetFormat = String(args?.target_format || '').toLowerCase() as
      | 'pdf'
      | 'docx'
      | 'pptx'
      | 'csv'
      | 'xlsx'
      | 'md'
      | 'txt';
    const out = await convertDocumentBuffer(resolved, targetFormat);
    const baseName = path.basename(resolved.filename, path.extname(resolved.filename));
    const filename = ensureExt(args?.filename || `${baseName}.${out.ext}`, out.ext);
    const saved = saveArtifactAndEmit(out.buffer, filename, out.ext, ctx);
    return `Converted "${resolved.filename}" -> "${filename}" (artifact:${saved.artifactId}) and attached a file card in the chat.`;
  }

  if (name === 'doc_render_preview') {
    const resolved = resolveDocumentBuffer(String(args?.source ?? ''), ctx);
    if (!resolved) {
      return `Document not found: "${String(args?.source ?? '')}".`;
    }
    const maxPages = Math.min(8, Math.max(1, Number(args?.maxPages) || 4));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-doc-preview-'));
    try {
      const safeFilename = resolved.filename
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
        .replace(/[. ]+$/, '') || 'document';
      const inPath = path.join(tmpDir, safeFilename);
      fs.writeFileSync(inPath, resolved.buffer);
      let pdfPath = inPath;
      const ext = path.extname(safeFilename).toLowerCase();
      if (ext !== '.pdf') {
        try {
          await execFileAsync('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', tmpDir, inPath], {
            timeout: 20_000,
            windowsHide: true,
          });
          const candidate = path.join(tmpDir, `${path.basename(safeFilename, ext)}.pdf`);
          if (fs.existsSync(candidate)) pdfPath = candidate;
        } catch {
          return `LibreOffice (soffice) is not installed for rendering ${ext}; use doc_inspect to verify structure.`;
        }
      }
      await execFileAsync('pdftoppm', ['-png', '-r', '110', '-f', '1', '-l', String(maxPages), pdfPath, path.join(tmpDir, 'page')], {
        timeout: 20_000,
        windowsHide: true,
      });
      const images = fs
        .readdirSync(tmpDir)
        .filter((f) => f.startsWith('page') && f.endsWith('.png'))
        .sort();
      return `Rendered ${images.length} preview page(s) for "${resolved.filename}": ${images.join(', ')}`;
    } catch (err: any) {
      return `Preview render failed for "${resolved.filename}": ${err?.message || String(err)}`;
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  return null;
}
