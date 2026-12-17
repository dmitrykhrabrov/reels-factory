import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import {
  buildExtractedDocument,
  chunkExtractedDocument,
  hasMeaningfulText,
} from '../../src/rag/chunking';
import { countPdfPages, extractDocx, extractPdf, extractTxt, unzipEntries } from '../../src/rag/extract';

function buildStoredZip(files: Record<string, string>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function pdfObject(num: number, dict: string, stream?: Buffer): string {
  if (!stream) return `${num} 0 obj\n${dict}\nendobj\n`;
  return `${num} 0 obj\n${dict}\nstream\n${stream.toString('latin1')}\nendstream\nendobj\n`;
}

function makePdf(pages: Array<{ text: string; compress?: boolean }>): Buffer {
  const objects: string[] = [];
  const pageObjNums = pages.map((_, index) => 3 + index * 2);
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`);
  pages.forEach((page, index) => {
    const pageNum = pageObjNums[index]!;
    const contentNum = pageNum + 1;
    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentNum} 0 R >>\nendobj\n`,
    );
    const content = Buffer.from(`BT /F1 12 Tf 72 720 Td (${page.text}) Tj ET`, 'latin1');
    if (page.compress) {
      const compressed = deflateSync(content);
      objects.push(
        pdfObject(contentNum, `<< /Length ${compressed.length} /Filter /FlateDecode >>`, compressed),
      );
    } else {
      objects.push(pdfObject(contentNum, `<< /Length ${content.length} >>`, content));
    }
  });
  return Buffer.from(`%PDF-1.4\n${objects.join('')}\ntrailer << /Root 1 0 R >>\n%%EOF\n`, 'latin1');
}

test('TXT: BOM, CRLF, page=null и char-позиции с 0', () => {
  const doc = extractTxt(Buffer.from('\uFEFFпервая строка\r\nвторая строка', 'utf8'));
  assert.equal(doc.pageCount, null);
  assert.equal(doc.pages.length, 1);
  assert.equal(doc.pages[0]!.page, null);
  assert.equal(doc.pages[0]!.charStart, 0);
  assert.ok(doc.pages[0]!.text.includes('первая строка\nвторая строка'));
  assert.equal(hasMeaningfulText(doc), true);
});

test('PDF: постраничное извлечение, page=1..N, countPdfPages', () => {
  const pdf = makePdf([{ text: 'Hello PDF first page' }, { text: 'Second page text' }]);
  assert.equal(countPdfPages(pdf), 2);
  const doc = extractPdf(pdf);
  assert.equal(doc.pageCount, 2);
  assert.equal(doc.pages.length, 2);
  assert.equal(doc.pages[0]!.page, 1);
  assert.equal(doc.pages[1]!.page, 2);
  assert.ok(doc.pages[0]!.text.includes('Hello PDF first page'));
  assert.ok(doc.pages[1]!.text.includes('Second page text'));
});

test('PDF: FlateDecode content stream декодируется', () => {
  const pdf = makePdf([{ text: 'Compressed pdf text', compress: true }]);
  const doc = extractPdf(pdf);
  assert.equal(doc.pages.length, 1);
  assert.ok(doc.pages[0]!.text.includes('Compressed pdf text'));
});

test('DOCX: unzip + word/document.xml, абзацы и XML-сущности, page=null', () => {
  const xml =
    '<w:document><w:body><w:p><w:r><w:t>Первый абзац</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t xml:space="preserve">Второй &amp; абзац</w:t></w:r></w:p></w:body></w:document>';
  const zip = buildStoredZip({ 'word/document.xml': xml });
  assert.ok(unzipEntries(zip).get('word/document.xml'));
  const doc = extractDocx(zip);
  assert.equal(doc.pageCount, null);
  assert.equal(doc.pages[0]!.page, null);
  assert.equal(doc.pages[0]!.text, 'Первый абзац\nВторой & абзац');
});

test('пустой текст/скан: hasMeaningfulText=false (RAG_NO_TEXT на индексации)', () => {
  const doc = buildExtractedDocument([{ page: 1, text: '   \n\t ' }], 1);
  assert.equal(hasMeaningfulText(doc), false);

  const pdf = makePdf([{ text: '   ' }]);
  const extracted = extractPdf(pdf);
  assert.equal(hasMeaningfulText(extracted), false);
});

test('чанки: size/overlap, page, глобальные char_start/char_end, уникальные chunk_index', () => {
  const text = '0123456789ABCDEFGHIJ';
  const doc = buildExtractedDocument(
    [
      { page: 1, text },
      { page: 2, text: 'Вторая страница' },
    ],
    2,
  );
  assert.equal(doc.pages[1]!.charStart, text.length + 1);
  const chunks = chunkExtractedDocument(doc, 10, 2);
  const firstPage = chunks.filter((c) => c.page === 1);
  assert.equal(firstPage[0]!.charStart, 0);
  assert.equal(firstPage[0]!.charEnd, 10);
  assert.equal(firstPage[0]!.text, '0123456789');
  assert.equal(firstPage[1]!.charStart, 8);
  assert.equal(firstPage[1]!.charEnd, 18);
  assert.equal(firstPage[1]!.text, '89ABCDEFGH');
  assert.deepEqual(
    chunks.map((c) => c.chunkIndex),
    chunks.map((_, index) => index),
  );
  const second = chunks.find((c) => c.page === 2)!;
  assert.equal(second.charStart, doc.pages[1]!.charStart);
  assert.equal(second.charEnd, doc.pages[1]!.charStart + Math.min(10, doc.pages[1]!.text.length));
  assert.ok(doc.pages[1]!.text.startsWith(second.text));
});

test('чанки: overlap >= size и пустые страницы не создают чанков', () => {
  const doc = buildExtractedDocument([{ page: null, text: 'text' }], null);
  assert.throws(() => chunkExtractedDocument(doc, 10, 10));
  const empty = chunkExtractedDocument(buildExtractedDocument([{ page: 1, text: '   ' }], 1), 10, 2);
  assert.deepEqual(empty, []);
});
