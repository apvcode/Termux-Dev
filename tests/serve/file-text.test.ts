import * as zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractOfficeText, listZipEntries } from '../../src/serve/file-text.js';
import { ChatStore } from '../../src/serve/chat-store.js';
import { PersonalStore } from '../../src/serve/personal-store.js';

/** Builds a minimal valid ZIP buffer from `{ name, data }` entries for testing. */
function makeZip(entries: Array<{ name: string; data: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const rawBuf = Buffer.from(e.data, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    localParts.push(local, compBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10); // deflate
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe('file-text & library artifact lookup', () => {
  it('extracts text from docx, pptx, xlsx, and odt zip buffers', () => {
    const docx = makeZip([
      {
        name: 'word/document.xml',
        data: '<w:document><w:body><w:p><w:r><w:t>Hello &amp; World</w:t></w:r></w:p><w:p><w:r><w:t>Second line</w:t></w:r></w:p></w:body></w:document>',
      },
    ]);
    expect(extractOfficeText(docx, 'docx', 10_000)).toBe('Hello & World\nSecond line');

    const pptx = makeZip([
      { name: 'ppt/slides/slide2.xml', data: '<p:sld><a:t>Two</a:t></p:sld>' },
      { name: 'ppt/slides/slide1.xml', data: '<p:sld><a:t>One</a:t></p:sld>' },
    ]);
    expect(extractOfficeText(pptx, 'pptx', 10_000)).toBe('-- Slide 1\nOne\n\n-- Slide 2\nTwo');

    const xlsx = makeZip([
      { name: 'xl/sharedStrings.xml', data: '<sst><si><t>Name</t></si><si><t>Alice</t></si></sst>' },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: '<worksheet><sheetData><row><c t="s"><v>0</v></c><c><v>42</v></c></row><row><c t="s"><v>1</v></c><c><v>99</v></c></row></sheetData></worksheet>',
      },
    ]);
    expect(extractOfficeText(xlsx, 'xlsx', 10_000)).toBe('-- Sheet 1\nName\t42\nAlice\t99');

    const odt = makeZip([
      { name: 'content.xml', data: '<office:text><text:h>Title</text:h><text:p>Body</text:p></office:text>' },
    ]);
    expect(extractOfficeText(odt, 'odt', 10_000)).toBe('Title\nBody');
  });

  it('lists entries in a zip archive', () => {
    const zip = makeZip([
      { name: 'docs/readme.txt', data: 'abc' },
      { name: 'index.html', data: '<h1>Hi</h1>' },
    ]);
    expect(listZipEntries(zip)).toEqual([
      { name: 'docs/readme.txt', size: 3 },
      { name: 'index.html', size: 11 },
    ]);
  });

  it('resolves synced Android art-<id> LibraryFile records via getLibraryFile', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-file-test-'));
    try {
      const chatStore = new ChatStore(dir);
      const personal = new PersonalStore(dir, chatStore);
      const { hash, size } = chatStore.saveBlob(Buffer.from('docx-bytes'));
      personal.importLibraryFile({
        schemaVersion: 1,
        type: 'LibraryFile',
        id: 'art-01941f2a-6000-7000-8000-000000000001',
        name: 'Доклад об Астафьеве.docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size,
        kind: 'word',
        origin: 'made',
        blobHash: hash,
        url: null,
        summary: '',
        summaryState: 'none',
        uses: [],
        spaceIds: [],
        firstSeenAt: 1000,
        updatedAt: 1000,
        deletedAt: null,
      });

      const byRawId = personal.getLibraryFile('01941f2a-6000-7000-8000-000000000001');
      expect(byRawId?.name).toBe('Доклад об Астафьеве.docx');
      expect(byRawId?.blobHash).toBe(hash);

      const byPrefixedId = personal.getLibraryFile('art-01941f2a-6000-7000-8000-000000000001');
      expect(byPrefixedId?.id).toBe('art-01941f2a-6000-7000-8000-000000000001');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
