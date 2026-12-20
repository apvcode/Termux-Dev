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

export type OfficeChartType = 'pie' | 'doughnut' | 'bar' | 'line';

export interface OfficeChartSeries {
  name: string;
  values: number[];
}

export interface OfficeChart {
  type: OfficeChartType;
  title?: string;
  categories: string[];
  series: OfficeChartSeries[];
}

export interface DocRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  highlight?: string;
  href?: string;
}

export interface SlideTransition {
  kind: 'fade' | 'push' | 'wipe' | 'zoom' | 'cover' | 'split' | 'none';
  dir?: 'l' | 'r' | 'u' | 'd';
  durationMs?: number;
}

export type OfficePreviewPayload =
  | {
      format: 'slides';
      slides: Array<{
        index: number;
        title: string;
        background?: string;
        accent?: string;
        transition?: SlideTransition;
        hasAnimations?: boolean;
        blocks: Array<{ text: string; runs?: DocRun[]; level: number; isBullet: boolean }>;
        images?: Array<{ dataUrl: string; alt?: string }>;
        tables?: Array<{ rows: string[][] }>;
        charts?: OfficeChart[];
        notes?: string;
      }>;
    }
  | {
      format: 'document';
      blocks: Array<
        | { type: 'heading'; level: number; text: string; runs?: DocRun[]; align?: 'left' | 'center' | 'right' | 'justify' }
        | { type: 'paragraph'; text: string; runs?: DocRun[]; align?: 'left' | 'center' | 'right' | 'justify' }
        | { type: 'list-item'; text: string; runs?: DocRun[]; level?: number; ordered?: boolean; align?: 'left' | 'center' | 'right' | 'justify' }
        | { type: 'callout'; text: string; runs?: DocRun[]; accent?: string }
        | { type: 'image'; dataUrl: string; alt?: string }
        | { type: 'divider' }
        | { type: 'table'; rows: string[][] }
      >;
    }
  | {
      format: 'sheets';
      sheets: Array<{
        name: string;
        rows: string[][];
        formulas?: Record<string, string>;
        charts?: OfficeChart[];
        images?: Array<{ dataUrl: string; alt?: string }>;
      }>;
    };

const MAX_PREVIEW_IMAGE_BYTES = 1_500_000;
const MAX_PREVIEW_IMAGES = 12;

const HIGHLIGHT_COLOR_MAP: Record<string, string> = {
  yellow: '#fef08a',
  green: '#bbf7d0',
  cyan: '#a5f3fc',
  magenta: '#f5d0fe',
  blue: '#bfdbfe',
  red: '#fecaca',
  darkBlue: '#1e3a8a',
  darkCyan: '#155e75',
  darkGreen: '#14532d',
  darkMagenta: '#701a75',
  darkRed: '#7f1d1d',
  darkYellow: '#713f12',
  darkGray: '#52525b',
  lightGray: '#e4e4e7',
};

function normalizeHexColor(val?: string | null): string | undefined {
  if (!val) return undefined;
  const cleaned = val.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return undefined;
  return `#${cleaned.toUpperCase()}`;
}

function parseRels(xml: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!xml) return map;
  for (const m of xml.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const attrs = m[1];
    const id = attrs.match(/\bId="([^"]+)"/)?.[1];
    const target = attrs.match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) map.set(id, unescapeXml(target));
  }
  return map;
}

function resolveZipPath(baseDir: string, target: string): string {
  const raw = target.replace(/\\/g, '/');
  if (raw.startsWith('/')) return raw.replace(/^\/+/, '');
  const parts = (baseDir ? `${baseDir}/${raw}` : raw).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

function imageMimeFromPath(entryPath: string): string | null {
  const lower = entryPath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return null;
}

function readImageDataUrl(
  buf: Buffer,
  byName: Map<string, ZipEntryMeta>,
  entryPath: string,
  maxBytes = MAX_PREVIEW_IMAGE_BYTES,
): string | null {
  const mime = imageMimeFromPath(entryPath);
  if (!mime) return null;
  const entry = byName.get(entryPath);
  if (!entry || entry.uncompressedSize > maxBytes) return null;
  const data = readZipEntryBuffer(buf, entry);
  if (!data || data.length === 0 || data.length > maxBytes) return null;
  return `data:${mime};base64,${data.toString('base64')}`;
}

function mergeAdjacentRuns(runs: DocRun[]): DocRun[] {
  const out: DocRun[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const prev = out[out.length - 1];
    if (
      prev &&
      Boolean(prev.bold) === Boolean(r.bold) &&
      Boolean(prev.italic) === Boolean(r.italic) &&
      Boolean(prev.underline) === Boolean(r.underline) &&
      Boolean(prev.strike) === Boolean(r.strike) &&
      Boolean(prev.code) === Boolean(r.code) &&
      (prev.color ?? '') === (r.color ?? '') &&
      (prev.highlight ?? '') === (r.highlight ?? '') &&
      (prev.href ?? '') === (r.href ?? '')
    ) {
      prev.text += r.text;
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

function hasAnyRunFormatting(runs: DocRun[]): boolean {
  return runs.some(
    (r) => r.bold || r.italic || r.underline || r.strike || r.code || r.color || r.highlight || r.href,
  );
}

function parseWordRuns(pInner: string, rels: Map<string, string>): DocRun[] {
  const runs: DocRun[] = [];
  const parseSingleRun = (rXml: string, href?: string) => {
    const rPr = rXml.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/)?.[1] ?? '';
    const bold = /<w:b(?:\s+w:val="(?:1|true|on)")?\s*\/>/i.test(rPr) && !/<w:b\s+w:val="(?:0|false|off)"/i.test(rPr);
    const italic = /<w:i(?:\s+w:val="(?:1|true|on)")?\s*\/>/i.test(rPr) && !/<w:i\s+w:val="(?:0|false|off)"/i.test(rPr);
    const underline = /<w:u\b(?![^>]*w:val="none")/i.test(rPr);
    const strike = /<w:strike(?:\s+w:val="(?:1|true|on)")?\s*\/>/i.test(rPr) && !/<w:strike\s+w:val="(?:0|false|off)"/i.test(rPr);
    const fontMatch = rPr.match(/<w:rFonts\b[^>]*w:ascii="([^"]+)"/i)?.[1] ?? '';
    const code = /consolas|courier|mono|menlo|fira code|jetbrains/i.test(fontMatch);
    const colorRaw = rPr.match(/<w:color\b[^>]*w:val="([^"]+)"/i)?.[1];
    const color = colorRaw && colorRaw.toLowerCase() !== 'auto' ? normalizeHexColor(colorRaw) : undefined;
    const hlRaw = rPr.match(/<w:highlight\b[^>]*w:val="([^"]+)"/i)?.[1];
    const shdRaw = rPr.match(/<w:shd\b[^>]*w:fill="([^"]+)"/i)?.[1];
    const highlight = hlRaw
      ? HIGHLIGHT_COLOR_MAP[hlRaw] ?? undefined
      : shdRaw && shdRaw.toLowerCase() !== 'auto' && shdRaw.toUpperCase() !== 'FFFFFF'
        ? normalizeHexColor(shdRaw)
        : undefined;

    let text = '';
    const inner = rXml.replace(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/g, '');
    for (const tok of inner.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br(?:\s[^>]*)?\/>/g)) {
      if (tok[0].startsWith('<w:tab')) text += '  ';
      else if (tok[0].startsWith('<w:br')) text += '\n';
      else if (tok[1] !== undefined) text += unescapeXml(tok[1]);
    }
    if (!text) return;
    runs.push({
      text,
      ...(bold ? { bold: true } : {}),
      ...(italic ? { italic: true } : {}),
      ...(underline || href ? { underline: true } : {}),
      ...(strike ? { strike: true } : {}),
      ...(code ? { code: true } : {}),
      ...(color ? { color } : {}),
      ...(highlight ? { highlight } : {}),
      ...(href ? { href } : {}),
    });
  };

  const tokenRe = /(<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>)|(<w:r\b[^>]*>[\s\S]*?<\/w:r>)/g;
  for (const m of pInner.matchAll(tokenRe)) {
    if (m[1]) {
      const rid = m[2].match(/\br:id="([^"]+)"/)?.[1];
      const target = rid ? rels.get(rid) : undefined;
      const href = target && /^https?:\/\//i.test(target) ? target : undefined;
      for (const rm of m[3].matchAll(/<w:r\b[^>]*>[\s\S]*?<\/w:r>/g)) {
        parseSingleRun(rm[0], href);
      }
    } else if (m[4]) {
      parseSingleRun(m[4]);
    }
  }
  return mergeAdjacentRuns(runs);
}

function parseDrawingRuns(pInner: string, rels: Map<string, string>): DocRun[] {
  const runs: DocRun[] = [];
  for (const tok of pInner.matchAll(/<a:r\b[^>]*>([\s\S]*?)<\/a:r>|<a:br\b[^>]*\/>/g)) {
    if (tok[0].startsWith('<a:br')) {
      runs.push({ text: '\n' });
      continue;
    }
    const rXml = tok[1];
    const rPrMatch = rXml.match(/<a:rPr\b([^>]*?)(?:\/>|>([\s\S]*?)<\/a:rPr>)/);
    const rPrAttrs = rPrMatch?.[1] ?? '';
    const rPrBody = rPrMatch?.[2] ?? '';
    const bold = /\bb="(?:1|true)"/i.test(rPrAttrs);
    const italic = /\bi="(?:1|true)"/i.test(rPrAttrs);
    const underline = /\bu="(?!none")[^"]+"/i.test(rPrAttrs);
    const strike = /\bstrike="(?!noStrike")[^"]+"/i.test(rPrAttrs);
    const colorRaw = rPrBody.match(/<a:solidFill\b[^>]*>[\s\S]*?<a:srgbClr\b[^>]*val="([^"]+)"/i)?.[1];
    const color = normalizeHexColor(colorRaw);
    const hlinkRid = rPrBody.match(/<a:hlinkClick\b[^>]*r:id="([^"]+)"/)?.[1];
    const target = hlinkRid ? rels.get(hlinkRid) : undefined;
    const href = target && /^https?:\/\//i.test(target) ? target : undefined;
    const tMatch = rXml.match(/<a:t[^>]*>([\s\S]*?)<\/a:t>/);
    const text = tMatch ? unescapeXml(tMatch[1]) : '';
    if (!text) continue;
    runs.push({
      text,
      ...(bold ? { bold: true } : {}),
      ...(italic ? { italic: true } : {}),
      ...(underline || href ? { underline: true } : {}),
      ...(strike ? { strike: true } : {}),
      ...(color ? { color } : {}),
      ...(href ? { href } : {}),
    });
  }
  return mergeAdjacentRuns(runs);
}

function parseSlideTransition(slideXml: string): SlideTransition | undefined {
  const m = slideXml.match(/<p:transition\b([^>]*?)(?:\/>|>([\s\S]*?)<\/p:transition>)/);
  if (!m) return undefined;
  const attrs = m[1] ?? '';
  const body = m[2] ?? '';
  const durAttr = attrs.match(/\bp14:dur="(\d+)"/)?.[1];
  const spdAttr = attrs.match(/\bspd="(slow|med|fast)"/)?.[1];
  const durationMs = durAttr
    ? Math.max(180, Math.min(2000, Number.parseInt(durAttr, 10)))
    : spdAttr === 'slow'
      ? 900
      : spdAttr === 'fast'
        ? 260
        : 480;
  const dirMatch = body.match(/\bdir="(l|r|u|d)"/)?.[1] as 'l' | 'r' | 'u' | 'd' | undefined;
  if (/<p:fade\b/.test(body)) return { kind: 'fade', durationMs };
  if (/<p:push\b/.test(body)) return { kind: 'push', dir: dirMatch ?? 'l', durationMs };
  if (/<p:wipe\b/.test(body)) return { kind: 'wipe', dir: dirMatch ?? 'l', durationMs };
  if (/<p:zoom\b/.test(body)) return { kind: 'zoom', durationMs };
  if (/<p:cover\b/.test(body)) return { kind: 'cover', dir: dirMatch ?? 'l', durationMs };
  if (/<p:split\b/.test(body)) return { kind: 'split', durationMs };
  return { kind: 'fade', durationMs };
}

function formatEvalNumber(n: number): string {
  if (!Number.isFinite(n)) return '';
  const rounded = Math.round(n * 1_000_000) / 1_000_000;
  return String(rounded);
}

function parseRangeRef(
  rawRange: string,
  defaultSheetIdx: number,
  sheetNames: string[],
): { sheetIdx: number; r1: number; c1: number; r2: number; c2: number } | null {
  let text = rawRange.trim();
  let sheetIdx = defaultSheetIdx;
  const bangIdx = text.lastIndexOf('!');
  if (bangIdx >= 0) {
    const rawName = text.slice(0, bangIdx).trim().replace(/^'+|'+$/g, '').replace(/''/g, "'");
    text = text.slice(bangIdx + 1).trim();
    const found = sheetNames.findIndex((s) => s.toLowerCase() === rawName.toLowerCase());
    if (found >= 0) sheetIdx = found;
  }
  const clean = text.replace(/\$/g, '');
  const parts = clean.split(':');
  const m1 = parts[0]?.match(/^([A-Za-z]{1,3})(\d+)$/);
  if (!m1) return null;
  const c1 = colRefToIndex(m1[1]);
  const r1 = Number.parseInt(m1[2], 10) - 1;
  let r2 = r1;
  let c2 = c1;
  if (parts[1]) {
    const m2 = parts[1].match(/^([A-Za-z]{1,3})(\d+)$/);
    if (!m2) return null;
    c2 = colRefToIndex(m2[1]);
    r2 = Number.parseInt(m2[2], 10) - 1;
  }
  return {
    sheetIdx,
    r1: Math.min(r1, r2),
    c1: Math.min(c1, c2),
    r2: Math.max(r1, r2),
    c2: Math.max(c1, c2),
  };
}

function evalSimpleFormulaExpr(
  expr: string,
  getCell: (row: number, col: number) => string,
  getRangeNums: (r1: number, c1: number, r2: number, c2: number) => number[],
): number | null {
  const s = expr.replace(/^=/, '').trim();
  if (!s) return null;

  const replaceRefs = (raw: string): string => {
    // Functions over ranges: SUM(A1:A5), AVERAGE(A1:A5), MIN, MAX, COUNT, ROUND(expr, n)
    let out = raw.replace(
      /\b(SUM|AVERAGE|AVG|MIN|MAX|COUNT)\s*\(\s*\$?([A-Za-z]{1,3})\$?(\d+)\s*:\s*\$?([A-Za-z]{1,3})\$?(\d+)\s*\)/gi,
      (_m, fn: string, cs1: string, rs1: string, cs2: string, rs2: string) => {
        const nums = getRangeNums(
          Number.parseInt(rs1, 10) - 1,
          colRefToIndex(cs1),
          Number.parseInt(rs2, 10) - 1,
          colRefToIndex(cs2),
        );
        const f = fn.toUpperCase();
        if (f === 'COUNT') return String(nums.length);
        if (nums.length === 0) return '0';
        if (f === 'SUM') return String(nums.reduce((a, b) => a + b, 0));
        if (f === 'AVERAGE' || f === 'AVG') return String(nums.reduce((a, b) => a + b, 0) / nums.length);
        if (f === 'MIN') return String(Math.min(...nums));
        if (f === 'MAX') return String(Math.max(...nums));
        return 'NaN';
      },
    );
    // Replace single cell refs like $C$3 or B6
    out = out.replace(/\$?([A-Za-z]{1,3})\$?(\d+)/g, (_m, cs: string, rs: string) => {
      const val = getCell(Number.parseInt(rs, 10) - 1, colRefToIndex(cs)).trim();
      if (!val || val.startsWith('=')) return 'NaN';
      const cleaned = val.replace(/\s+/g, '').replace(',', '.');
      const n = Number(cleaned);
      return Number.isFinite(n) ? String(n) : 'NaN';
    });
    return out;
  };

  // Recursive descent arithmetic evaluator for +, -, *, /, ^, (), ROUND(a,b)
  const replaced = replaceRefs(s);
  if (/[^0-9+\-*/().\s,eERroundROUND]/i.test(replaced) && /NaN/i.test(replaced)) return null;
  let pos = 0;
  const skipWs = () => {
    while (pos < replaced.length && /\s/.test(replaced[pos])) pos += 1;
  };
  const parseExpr = (): number => {
    let left = parseTerm();
    while (true) {
      skipWs();
      const ch = replaced[pos];
      if (ch === '+') {
        pos += 1;
        left += parseTerm();
      } else if (ch === '-') {
        pos += 1;
        left -= parseTerm();
      } else break;
    }
    return left;
  };
  const parseTerm = (): number => {
    let left = parseFactor();
    while (true) {
      skipWs();
      const ch = replaced[pos];
      if (ch === '*') {
        pos += 1;
        left *= parseFactor();
      } else if (ch === '/') {
        pos += 1;
        const right = parseFactor();
        left = right === 0 ? NaN : left / right;
      } else break;
    }
    return left;
  };
  const parseFactor = (): number => {
    skipWs();
    const ch = replaced[pos];
    if (ch === '+') {
      pos += 1;
      return parseFactor();
    }
    if (ch === '-') {
      pos += 1;
      return -parseFactor();
    }
    if (ch === '(') {
      pos += 1;
      const v = parseExpr();
      skipWs();
      if (replaced[pos] !== ')') return NaN;
      pos += 1;
      return v;
    }
    if (replaced.slice(pos, pos + 6).toUpperCase() === 'ROUND(') {
      pos += 6;
      const v = parseExpr();
      skipWs();
      let digits = 0;
      if (replaced[pos] === ',') {
        pos += 1;
        digits = Math.max(0, Math.min(10, Math.round(parseExpr())));
      }
      skipWs();
      if (replaced[pos] !== ')') return NaN;
      pos += 1;
      const f = 10 ** digits;
      return Math.round(v * f) / f;
    }
    const m = replaced.slice(pos).match(/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i);
    if (!m) return NaN;
    pos += m[0].length;
    return Number(m[0]);
  };

  try {
    const val = parseExpr();
    skipWs();
    if (pos !== replaced.length || !Number.isFinite(val)) return null;
    return val;
  } catch {
    return null;
  }
}

export function evaluateSimpleSheetFormulas(
  rows: string[][],
  formulas: Record<string, string>,
): void {
  const entries = Object.entries(formulas);
  if (entries.length === 0) return;
  const getCell = (r: number, c: number) => rows[r]?.[c] ?? '';
  const getRangeNums = (r1: number, c1: number, r2: number, c2: number): number[] => {
    const out: number[] = [];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r += 1) {
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c += 1) {
        const raw = getCell(r, c).trim();
        if (!raw || raw.startsWith('=')) continue;
        const n = Number(raw.replace(/\s+/g, '').replace(',', '.'));
        if (Number.isFinite(n)) out.push(n);
      }
    }
    return out;
  };
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (const [key, formula] of entries) {
      const [rs, cs] = key.split(',');
      const r = Number.parseInt(rs, 10);
      const c = Number.parseInt(cs, 10);
      const cur = rows[r]?.[c] ?? '';
      if (cur && !cur.startsWith('=')) continue;
      const evaluated = evalSimpleFormulaExpr(formula, getCell, getRangeNums);
      if (evaluated !== null) {
        if (!rows[r]) rows[r] = [];
        rows[r][c] = formatEvalNumber(evaluated);
        changed = true;
      }
    }
    if (!changed) break;
  }
}

function parseChartCacheValues(blockXml: string, numeric: boolean): string[] {
  const pts: Array<{ idx: number; val: string }> = [];
  for (const pm of blockXml.matchAll(/<c:pt\b[^>]*idx="(\d+)"[^>]*>([\s\S]*?)<\/c:pt>/g)) {
    const idx = Number.parseInt(pm[1], 10);
    const vMatch = pm[2].match(/<c:v>([\s\S]*?)<\/c:v>/);
    const val = vMatch ? unescapeXml(vMatch[1].trim()) : '';
    if (numeric && !Number.isFinite(Number(val))) continue;
    pts.push({ idx, val });
  }
  pts.sort((a, b) => a.idx - b.idx);
  return pts.map((p) => p.val);
}

export function parseOoxmlChart(
  chartXml: string,
  resolveRange?: (formula: string) => Array<string | number>,
): OfficeChart | null {
  let type: OfficeChartType | null = null;
  if (/<c:pie(?:3D)?Chart\b/.test(chartXml)) type = 'pie';
  else if (/<c:doughnutChart\b/.test(chartXml)) type = 'doughnut';
  else if (/<c:bar(?:3D)?Chart\b/.test(chartXml)) type = 'bar';
  else if (/<c:line(?:3D)?Chart\b|<c:area(?:3D)?Chart\b/.test(chartXml)) type = 'line';
  if (!type) return null;

  let title: string | undefined;
  const titleMatch = chartXml.match(/<c:title\b[^>]*>([\s\S]*?)<\/c:title>/);
  if (titleMatch) {
    const aTexts = Array.from(titleMatch[1].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) => unescapeXml(m[1]));
    const vText = titleMatch[1].match(/<c:v>([\s\S]*?)<\/c:v>/)?.[1];
    const joined = (aTexts.length > 0 ? aTexts.join('') : vText ? unescapeXml(vText) : '').trim();
    if (joined) title = joined;
  }

  let categories: string[] = [];
  const series: OfficeChartSeries[] = [];

  for (const sm of chartXml.matchAll(/<c:ser\b[^>]*>([\s\S]*?)<\/c:ser>/g)) {
    const serXml = sm[1];
    let name = '';
    const txMatch = serXml.match(/<c:tx\b[^>]*>([\s\S]*?)<\/c:tx>/);
    if (txMatch) {
      const cached = parseChartCacheValues(txMatch[1], false);
      if (cached.length > 0) name = cached[0];
      else {
        const vMatch = txMatch[1].match(/<c:v>([\s\S]*?)<\/c:v>/);
        if (vMatch) name = unescapeXml(vMatch[1].trim());
        else {
          const fMatch = txMatch[1].match(/<c:f>([\s\S]*?)<\/c:f>/);
          if (fMatch && resolveRange) {
            const vals = resolveRange(unescapeXml(fMatch[1]));
            if (vals.length > 0) name = String(vals[0]);
          }
        }
      }
    }

    if (categories.length === 0) {
      const catMatch = serXml.match(/<c:cat\b[^>]*>([\s\S]*?)<\/c:cat>/);
      if (catMatch) {
        let cats = parseChartCacheValues(catMatch[1], false);
        if (cats.length === 0 && resolveRange) {
          const fMatch = catMatch[1].match(/<c:f>([\s\S]*?)<\/c:f>/);
          if (fMatch) cats = resolveRange(unescapeXml(fMatch[1])).map((v) => String(v));
        }
        if (cats.length > 0) categories = cats;
      }
    }

    const valMatch = serXml.match(/<c:val\b[^>]*>([\s\S]*?)<\/c:val>/);
    let values: number[] = [];
    if (valMatch) {
      const cachedNums = parseChartCacheValues(valMatch[1], true).map((v) => Number(v));
      if (cachedNums.length > 0) {
        values = cachedNums;
      } else if (resolveRange) {
        const fMatch = valMatch[1].match(/<c:f>([\s\S]*?)<\/c:f>/);
        if (fMatch) {
          values = resolveRange(unescapeXml(fMatch[1]))
            .map((v) => (typeof v === 'number' ? v : Number(String(v).replace(/\s+/g, '').replace(',', '.'))))
            .map((n) => (Number.isFinite(n) ? n : 0));
        }
      }
    }
    if (values.length > 0) {
      series.push({ name: name || `Серия ${series.length + 1}`, values });
    }
  }

  if (series.length === 0) return null;
  if (categories.length === 0) {
    categories = series[0].values.map((_, i) => String(i + 1));
  }
  return { type, ...(title ? { title } : {}), categories, series };
}

function parseDrawingTable(tblXml: string): string[][] {
  const rows: string[][] = [];
  for (const tr of tblXml.matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g)) {
    const row: string[] = [];
    for (const tc of tr[1].matchAll(/<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g)) {
      const text = Array.from(tc[1].matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g))
        .map((pm) => extractParagraphText(pm[1]))
        .filter(Boolean)
        .join(' ');
      row.push(text);
    }
    if (row.some(Boolean)) rows.push(row);
  }
  return rows;
}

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
      const themeXml = readText('ppt/theme/theme1.xml');
      const themeAccentRaw = themeXml?.match(/<a:accent1\b[^>]*>[\s\S]*?<a:srgbClr\b[^>]*val="([^"]+)"/i)?.[1];
      const themeAccent = normalizeHexColor(themeAccentRaw);
      let imageCount = 0;

      const slides = slideNames.map((n) => {
        const index = digitsOf(n);
        const xml = readText(n) ?? '';
        const rels = parseRels(readText(`ppt/slides/_rels/slide${index}.xml.rels`));
        const bgRaw = xml.match(/<p:bg\b[^>]*>[\s\S]*?<a:srgbClr\b[^>]*val="([^"]+)"/i)?.[1];
        const background = normalizeHexColor(bgRaw);
        const transition = parseSlideTransition(xml);
        const hasAnimations = /<p:timing\b/.test(xml) && /<p:par\b|<p:set\b|<p:anim/.test(xml);

        let title = '';
        const blocks: Array<{ text: string; runs?: DocRun[]; level: number; isBullet: boolean }> = [];
        const images: Array<{ dataUrl: string; alt?: string }> = [];
        const tables: Array<{ rows: string[][] }> = [];
        const charts: OfficeChart[] = [];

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
            const runs = parseDrawingRuns(pInner, rels);
            const lvlMatch = pInner.match(/<a:pPr\b[^>]*lvl="(\d)"/);
            const level = lvlMatch ? Number.parseInt(lvlMatch[1], 10) : 0;
            const hasNoBullet = /<a:buNone\b/.test(pInner);
            const hasBullet = /<a:buChar\b|<a:buAutoNum\b/.test(pInner);
            blocks.push({
              text,
              ...(hasAnyRunFormatting(runs) ? { runs } : {}),
              level,
              isBullet: !isTitleShape && !hasNoBullet && (hasBullet || level > 0 || blocks.length > 0),
            });
          }
        }
        if (!title && blocks.length > 0) {
          title = blocks.shift()!.text;
        }

        // Slide tables (<a:tbl>)
        for (const tbl of xml.matchAll(/<a:tbl\b[^>]*>[\s\S]*?<\/a:tbl>/g)) {
          const rows = parseDrawingTable(tbl[0]);
          if (rows.length > 0) tables.push({ rows });
        }

        // Slide images (<p:pic>)
        for (const pic of xml.matchAll(/<p:pic\b[^>]*>([\s\S]*?)<\/p:pic>/g)) {
          if (imageCount >= MAX_PREVIEW_IMAGES) break;
          const embedId = pic[1].match(/<a:blip\b[^>]*r:embed="([^"]+)"/)?.[1];
          const target = embedId ? rels.get(embedId) : undefined;
          if (!target) continue;
          const entryPath = resolveZipPath('ppt/slides', target);
          const dataUrl = readImageDataUrl(buf, byName, entryPath);
          if (dataUrl) {
            const alt = pic[1].match(/<p:cNvPr\b[^>]*descr="([^"]+)"/)?.[1];
            images.push({ dataUrl, ...(alt ? { alt: unescapeXml(alt) } : {}) });
            imageCount += 1;
          }
        }

        // Slide charts (<c:chart r:id="..."/>)
        for (const ch of xml.matchAll(/<c:chart\b[^>]*r:id="([^"]+)"/g)) {
          const target = rels.get(ch[1]);
          if (!target) continue;
          const chartPath = resolveZipPath('ppt/slides', target);
          const chartXml = readText(chartPath);
          if (!chartXml) continue;
          const parsed = parseOoxmlChart(chartXml);
          if (parsed) charts.push(parsed);
        }

        const notesXml = readText(`ppt/notesSlides/notesSlide${index}.xml`);
        const notes = notesXml
          ? Array.from(notesXml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g))
              .map((m) => extractParagraphText(m[1]))
              .filter((t) => t && !/^\d+$/.test(t))
              .join('\n')
          : undefined;
        return {
          index,
          title: title || `Слайд ${index}`,
          ...(background ? { background } : {}),
          ...(themeAccent ? { accent: themeAccent } : {}),
          ...(transition ? { transition } : {}),
          ...(hasAnimations ? { hasAnimations: true } : {}),
          blocks,
          ...(images.length > 0 ? { images } : {}),
          ...(tables.length > 0 ? { tables } : {}),
          ...(charts.length > 0 ? { charts } : {}),
          ...(notes ? { notes } : {}),
        };
      });
      return { format: 'slides', slides };
    }

    if (ext === 'docx' || ext === 'docm') {
      const xml = readText('word/document.xml');
      if (!xml) return null;
      const rels = parseRels(readText('word/_rels/document.xml.rels'));
      const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*)<\/w:body>/);
      const body = bodyMatch ? bodyMatch[1] : xml;
      const blocks: Extract<OfficePreviewPayload, { format: 'document' }>['blocks'] = [];
      let imageCount = 0;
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
          // Inline embedded images inside paragraph
          if (imageCount < MAX_PREVIEW_IMAGES) {
            for (const bm of pXml.matchAll(/<a:blip\b[^>]*r:embed="([^"]+)"/g)) {
              if (imageCount >= MAX_PREVIEW_IMAGES) break;
              const target = rels.get(bm[1]);
              if (!target) continue;
              const entryPath = resolveZipPath('word', target);
              const dataUrl = readImageDataUrl(buf, byName, entryPath);
              if (dataUrl) {
                const alt = pXml.match(/<wp:docPr\b[^>]*descr="([^"]+)"/)?.[1];
                blocks.push({ type: 'image', dataUrl, ...(alt ? { alt: unescapeXml(alt) } : {}) });
                imageCount += 1;
              }
            }
          }
          // Page break divider
          if (/<w:br\b[^>]*w:type="page"/.test(pXml)) {
            blocks.push({ type: 'divider' });
          }

          const text = extractParagraphText(pXml);
          if (!text) {
            if (/<w:pBdr\b[^>]*>[\s\S]*?<w:bottom\b/.test(pXml)) {
              blocks.push({ type: 'divider' });
            }
            continue;
          }
          const styleMatch = pXml.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/i);
          const style = styleMatch?.[1] ?? '';
          const pPr = pXml.match(/<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/)?.[1] ?? '';
          const jcRaw = pPr.match(/<w:jc\b[^>]*w:val="([^"]+)"/i)?.[1]?.toLowerCase();
          const align: 'left' | 'center' | 'right' | 'justify' | undefined =
            jcRaw === 'center'
              ? 'center'
              : jcRaw === 'right' || jcRaw === 'end'
                ? 'right'
                : jcRaw === 'both' || jcRaw === 'justify'
                  ? 'justify'
                  : undefined;
          const runs = parseWordRuns(pXml, rels);
          const runsProp = hasAnyRunFormatting(runs) ? { runs } : {};
          const alignProp = align ? { align } : {};
          const hMatch = style.match(/(?:Heading|Заголовок)\s*(\d)/i);
          const leftBorderColor = pPr.match(/<w:left\b[^>]*w:color="([^"]+)"/i)?.[1];
          const shdFill = pPr.match(/<w:shd\b[^>]*w:fill="([^"]+)"/i)?.[1];
          const isCallout =
            (Boolean(leftBorderColor) && leftBorderColor!.toLowerCase() !== 'auto' && !/<w:numPr\b/.test(pPr)) ||
            (Boolean(shdFill) && shdFill!.toLowerCase() !== 'auto' && shdFill!.toUpperCase() !== 'FFFFFF');

          if (hMatch) {
            blocks.push({
              type: 'heading',
              level: Math.min(4, Math.max(1, Number.parseInt(hMatch[1], 10))),
              text,
              ...runsProp,
              ...alignProp,
            });
          } else if (/^Title$/i.test(style)) {
            blocks.push({ type: 'heading', level: 1, text, ...runsProp, ...alignProp });
          } else if (/^Subtitle$/i.test(style)) {
            blocks.push({ type: 'heading', level: 2, text, ...runsProp, ...alignProp });
          } else if (/<w:numPr\b/.test(pXml)) {
            const ilvlRaw = pPr.match(/<w:ilvl\b[^>]*w:val="(\d+)"/)?.[1];
            const level = ilvlRaw ? Math.min(3, Number.parseInt(ilvlRaw, 10)) : 0;
            blocks.push({ type: 'list-item', text, level, ...runsProp, ...alignProp });
          } else if (isCallout) {
            blocks.push({
              type: 'callout',
              text,
              ...runsProp,
              ...(normalizeHexColor(leftBorderColor) ? { accent: normalizeHexColor(leftBorderColor) } : {}),
            });
          } else {
            blocks.push({ type: 'paragraph', text, ...runsProp, ...alignProp });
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
      const sheets: Extract<OfficePreviewPayload, { format: 'sheets' }>['sheets'] = sheetPaths.map((n, idx) => {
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
        evaluateSimpleSheetFormulas(rows, formulas);
        return {
          name: sheetTitles[idx] || `Sheet ${idx + 1}`,
          rows,
          ...(Object.keys(formulas).length > 0 ? { formulas } : {}),
        };
      });

      // Resolve charts & images referenced by each worksheet's drawing XML
      const sheetNames = sheets.map((s) => s.name);
      let imageCount = 0;
      const makeResolver = (defaultSheetIdx: number) => (formula: string): Array<string | number> => {
        const parsed = parseRangeRef(formula, defaultSheetIdx, sheetNames);
        if (!parsed) return [];
        const target = sheets[parsed.sheetIdx];
        if (!target) return [];
        const out: Array<string | number> = [];
        for (let r = parsed.r1; r <= parsed.r2; r += 1) {
          for (let c = parsed.c1; c <= parsed.c2; c += 1) {
            const raw = target.rows[r]?.[c] ?? '';
            const n = Number(raw.replace(/\s+/g, '').replace(',', '.'));
            out.push(raw !== '' && Number.isFinite(n) ? n : raw);
          }
        }
        return out;
      };

      sheetPaths.forEach((sheetPath, idx) => {
        const fileName = sheetPath.split('/').pop() ?? '';
        const relsPath = `xl/worksheets/_rels/${fileName}.rels`;
        const sheetRels = parseRels(readText(relsPath));
        const charts: OfficeChart[] = [];
        const images: Array<{ dataUrl: string; alt?: string }> = [];
        const seenChartPaths = new Set<string>();
        const seenImagePaths = new Set<string>();
        const sheetXml = readText(sheetPath) ?? '';

        const drawingRids = Array.from(sheetXml.matchAll(/<drawing\b[^>]*r:id="([^"]+)"/g)).map((m) => m[1]);
        const drawingPaths = new Set<string>();
        for (const rid of drawingRids) {
          const target = sheetRels.get(rid);
          if (target) drawingPaths.add(resolveZipPath('xl/worksheets', target));
        }
        for (const target of sheetRels.values()) {
          if (/drawing/i.test(target)) drawingPaths.add(resolveZipPath('xl/worksheets', target));
        }

        const resolveRange = makeResolver(idx);
        for (const dPath of drawingPaths) {
          const dName = dPath.split('/').pop() ?? '';
          const dDir = dPath.slice(0, Math.max(0, dPath.lastIndexOf('/')));
          const dRels = parseRels(readText(`${dDir}/_rels/${dName}.rels`));
          const dXml = readText(dPath) ?? '';

          for (const cm of dXml.matchAll(/<c:chart\b[^>]*r:id="([^"]+)"/g)) {
            const target = dRels.get(cm[1]);
            if (!target) continue;
            const cPath = resolveZipPath(dDir, target);
            if (seenChartPaths.has(cPath)) continue;
            seenChartPaths.add(cPath);
            const cXml = readText(cPath);
            if (!cXml) continue;
            const parsed = parseOoxmlChart(cXml, resolveRange);
            if (parsed) charts.push(parsed);
          }

          for (const bm of dXml.matchAll(/<a:blip\b[^>]*r:embed="([^"]+)"/g)) {
            if (imageCount >= MAX_PREVIEW_IMAGES) break;
            const target = dRels.get(bm[1]);
            if (!target) continue;
            const imgPath = resolveZipPath(dDir, target);
            if (seenImagePaths.has(imgPath)) continue;
            seenImagePaths.add(imgPath);
            const dataUrl = readImageDataUrl(buf, byName, imgPath);
            if (dataUrl) {
              images.push({ dataUrl });
              imageCount += 1;
            }
          }
        }

        if (charts.length > 0) sheets[idx].charts = charts;
        if (images.length > 0) sheets[idx].images = images;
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
    else if (b.type === 'image') out.push(`[Image${b.alt ? `: ${b.alt}` : ''}]`);
    else if (b.type === 'divider') out.push('---');
    else out.push(b.text.slice(0, 160));
  }
  if (preview.blocks.length > 25) out.push(`... (${preview.blocks.length - 25} more blocks)`);
  return out.join('\n');
}
