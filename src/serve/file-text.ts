import * as zlib from 'node:zlib';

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
          .map((n) => `-- Slide ${digitsOf(n)}\n${xmlToText(readText(n) ?? '', /<\/a:p>/g)}`)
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
      const sheets = matchingNames(/^xl\/worksheets\/sheet\d+\.xml$/);
      if (sheets.length > 0) {
        text = sheets
          .map((n) => {
            const sheetXml = readText(n) ?? '';
            const rows: string[] = [];
            for (const rowMatch of sheetXml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
              if (rows.length >= 2000) break;
              const cells: string[] = [];
              for (const cellMatch of rowMatch[1].matchAll(/<c(?:\s+([^>]*?))?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
                const attrs = cellMatch[1] ?? '';
                const body = cellMatch[2] ?? '';
                const vMatch = body.match(/<v>([\s\S]*?)<\/v>/);
                if (attrs.includes('t="s"')) {
                  const idx = vMatch ? Number.parseInt(vMatch[1], 10) : -1;
                  cells.push(Number.isFinite(idx) && idx >= 0 && idx < shared.length ? shared[idx] : '');
                } else if (vMatch) {
                  cells.push(unescapeXml(vMatch[1]));
                } else {
                  const tMatch = body.match(/<t[^>]*>([\s\S]*?)<\/t>/);
                  cells.push(tMatch ? unescapeXml(tMatch[1]) : '');
                }
              }
              rows.push(cells.join('\t'));
            }
            return `-- Sheet ${digitsOf(n)}\n${rows.join('\n')}`;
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
