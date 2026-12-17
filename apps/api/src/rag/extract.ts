import { inflateRawSync, inflateSync } from 'node:zlib';
import { buildExtractedDocument, type ExtractedDocument } from './chunking';

/**
 * Извлечение текста из PDF/DOCX/TXT (S2). OCR нет: скан/пустой текст — не ошибка
 * экстрактора, а RAG_NO_TEXT на уровне индексации. PDF — постранично, DOCX/TXT —
 * page=null + char-позиции. Внешние библиотеки не используются.
 */

const CP1251_HIGH =
  'ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—\u0098™љ›њќћџ\u00a0ЎўЈ¤Ґ¦§Ё©Є«¬\u00ad®Ї°±Ііґµ¶·ё№є»јЅѕї';

function cp1251Decode(bytes: number[]): string {
  let out = '';
  for (const b of bytes) {
    if (b < 0x80) out += String.fromCharCode(b);
    else if (b >= 0xc0) out += String.fromCharCode(0x0410 + (b - 0xc0));
    else {
      const mapped = CP1251_HIGH[b - 0x80];
      out += mapped ?? '';
    }
  }
  return out;
}

function hexToBytes(hex: string): number[] {
  const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 2) {
    bytes.push(parseInt(clean.slice(i, i + 2).padEnd(2, '0'), 16));
  }
  return bytes;
}

function decodeUtf16BeHex(hex: string): string {
  const bytes = hexToBytes(hex);
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) bytes.splice(0, 2);
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    out += String.fromCharCode(((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0));
  }
  return out;
}

function decodeLiteralPdfString(raw: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch !== '\\') {
      bytes.push(ch.charCodeAt(0) & 0xff);
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) break;
    if (next === 'n') {
      bytes.push(0x0a);
      i += 1;
    } else if (next === 'r') {
      bytes.push(0x0d);
      i += 1;
    } else if (next === 't') {
      bytes.push(0x09);
      i += 1;
    } else if (next === 'b') {
      bytes.push(0x08);
      i += 1;
    } else if (next === 'f') {
      bytes.push(0x0c);
      i += 1;
    } else if (next === '(' || next === ')' || next === '\\') {
      bytes.push(next.charCodeAt(0));
      i += 1;
    } else if (next === '\r' || next === '\n') {
      // line continuation
      i += 1;
      if (next === '\r' && raw[i + 1] === '\n') i += 1;
    } else if (/[0-7]/.test(next)) {
      let oct = '';
      let j = i + 1;
      for (; j < raw.length && oct.length < 3 && /[0-7]/.test(raw[j]!); j++) oct += raw[j]!;
      bytes.push(parseInt(oct, 8) & 0xff);
      i = j - 1;
    } else {
      bytes.push(next.charCodeAt(0) & 0xff);
      i += 1;
    }
  }
  return bytes;
}

interface PdfObject {
  num: number;
  dict: string;
  stream: Buffer | null;
}

interface PdfCmap {
  map: Map<string, string>;
}

function parseToUnicodeMaps(streams: Buffer[]): PdfCmap['map'] {
  const map = new Map<string, string>();
  for (const stream of streams) {
    const text = stream.toString('latin1');
    if (!text.includes('beginbfchar') && !text.includes('beginbfrange')) continue;
    for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const pair of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
        map.set(pair[1]!.toLowerCase(), decodeUtf16BeHex(pair[2]!));
      }
    }
    for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      const body = block[1]!;
      for (const entry of body.matchAll(
        /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g,
      )) {
        const start = parseInt(entry[1]!, 16);
        const end = parseInt(entry[2]!, 16);
        const width = entry[1]!.length;
        if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 4096) continue;
        if (entry[3]) {
          const dst = entry[3];
          const dstBytes = hexToBytes(dst);
          if (dstBytes.length < 2) continue;
          const baseCode = (dstBytes[dstBytes.length - 2]! << 8) | dstBytes[dstBytes.length - 1]!;
          const prefix = dst.slice(0, Math.max(0, dst.length - 4));
          for (let code = start; code <= end; code++) {
            const mappedHex = prefix + (baseCode + (code - start)).toString(16).padStart(4, '0');
            map.set(code.toString(16).padStart(width, '0').toLowerCase(), decodeUtf16BeHex(mappedHex));
          }
        } else if (entry[4]) {
          const items = [...entry[4].matchAll(/<([0-9A-Fa-f]+)>/g)];
          items.forEach((item, index) => {
            map.set(
              (start + index).toString(16).padStart(width, '0').toLowerCase(),
              decodeUtf16BeHex(item[1]!),
            );
          });
        }
      }
    }
  }
  return map;
}

function decodePdfTextBytes(bytes: number[], cmap: Map<string, string>): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return decodeUtf16BeHex(bytes.map((b) => b.toString(16).padStart(2, '0')).join(''));
  }
  if (cmap.size > 0) {
    const tryWidth = (width: number): string | null => {
      if (bytes.length === 0 || bytes.length % width !== 0) return null;
      let out = '';
      for (let i = 0; i < bytes.length; i += width) {
        const key = bytes
          .slice(i, i + width)
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        const mapped = cmap.get(key);
        if (mapped === undefined) return null;
        out += mapped;
      }
      return out;
    };
    const two = tryWidth(2);
    if (two !== null) return two;
    const one = tryWidth(1);
    if (one !== null) return one;
  }
  return cp1251Decode(bytes);
}

function decodePdfStringToken(token: string, cmap: Map<string, string>): string {
  if (token.startsWith('<')) {
    return decodePdfTextBytes(hexToBytes(token.slice(1, -1)), cmap);
  }
  return decodePdfTextBytes(decodeLiteralPdfString(token.slice(1, -1)), cmap);
}

/** Достаёт текст из декодированного content stream PDF. */
export function extractPdfContentText(content: string, cmap: Map<string, string> = new Map()): string {
  const tokenRe = /\((?:\\[\s\S]|[^\\()])*\)|<[0-9A-Fa-f\s]*>|\[(?:[^[\]\\]|\\.)*\]|[A-Za-z*'"]+|-?\d+(?:\.\d+)?/g;
  let lastString = '';
  let lastArray = '';
  let out = '';
  for (const match of content.matchAll(tokenRe)) {
    const token = match[0];
    if (token.startsWith('(') || (token.startsWith('<') && token.length > 1)) {
      lastString = decodePdfStringToken(token, cmap);
      continue;
    }
    if (token.startsWith('[')) {
      let arr = '';
      const inner = token.slice(1, -1);
      for (const str of inner.matchAll(/\((?:\\[\s\S]|[^\\()])*\)|<[0-9A-Fa-f\s]*>/g)) {
        arr += decodePdfStringToken(str[0], cmap);
      }
      lastArray = arr;
      continue;
    }
    if (/^[A-Za-z*'"]+$/.test(token)) {
      if (token === 'Tj') out += lastString;
      else if (token === 'TJ') out += lastArray;
      else if (token === "'" || token === '"') out += `\n${lastString}`;
      else if (token === 'T*' || token === 'Td' || token === 'TD' || token === 'ET') out += '\n';
    }
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function decodePdfStream(obj: PdfObject): Buffer | null {
  if (!obj.stream) return null;
  const dict = obj.dict;
  const flate = /\/Filter\s*(?:\[\s*)?\/FlateDecode/.test(dict);
  if (!flate) {
    if (/\/Filter/.test(dict)) return null;
    return obj.stream;
  }
  try {
    return inflateSync(obj.stream);
  } catch {
    try {
      return inflateRawSync(obj.stream);
    } catch {
      return null;
    }
  }
}

function parsePdfObjects(buffer: Buffer): PdfObject[] {
  const text = buffer.toString('latin1');
  const objects: PdfObject[] = [];
  const re = /(\d+)\s+(\d+)\s+obj\b([\s\S]*?)endobj/g;
  for (const match of text.matchAll(re)) {
    const num = Number(match[1]);
    const body = match[3] ?? '';
    let dict = body;
    let stream: Buffer | null = null;
    const streamIndex = body.indexOf('stream');
    if (streamIndex >= 0 && /stream\r?\n/.test(body.slice(streamIndex, streamIndex + 8))) {
      dict = body.slice(0, streamIndex);
      let start = streamIndex + 'stream'.length;
      if (body[start] === '\r') start += 1;
      if (body[start] === '\n') start += 1;
      const end = body.indexOf('endstream', start);
      if (end >= 0) {
        let data = body.slice(start, end);
        if (data.endsWith('\r\n')) data = data.slice(0, -2);
        else if (data.endsWith('\n')) data = data.slice(0, -1);
        stream = Buffer.from(data, 'latin1');
      }
    }
    objects.push({ num, dict, stream });
  }
  return objects;
}

/** Быстрый подсчёт страниц PDF до индексации (лимит RAG_MAX_PAGES на загрузке). */
export function countPdfPages(buffer: Buffer): number {
  const text = buffer.toString('latin1');
  const matches = text.match(/\/Type\s*\/Page(?![s\w])/g);
  return matches ? matches.length : 0;
}

export function extractPdf(buffer: Buffer): ExtractedDocument {
  const objects = parsePdfObjects(buffer);
  const byNum = new Map(objects.map((o) => [o.num, o]));
  const decoded = objects.map((o) => ({ obj: o, data: decodePdfStream(o) }));
  const cmap = parseToUnicodeMaps(
    decoded.map((d) => d.data).filter((d): d is Buffer => d !== null && d !== undefined),
  );
  const pages = objects
    .filter((o) => /\/Type\s*\/Page(?![s\w])/.test(o.dict))
    .sort((a, b) => a.num - b.num);
  const rawPages: Array<{ page: number | null; text: string }> = [];

  for (const page of pages) {
    const contentsMatch = /\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(page.dict);
    const refs: number[] = [];
    if (contentsMatch) {
      for (const ref of contentsMatch[1]!.matchAll(/(\d+)\s+\d+\s+R/g)) refs.push(Number(ref[1]));
    }
    let pageText = '';
    for (const ref of refs) {
      const object = byNum.get(ref);
      if (!object) continue;
      const stream = decodePdfStream(object);
      if (!stream) continue;
      pageText += `\n${extractPdfContentText(stream.toString('latin1'), cmap)}`;
    }
    rawPages.push({ page: rawPages.length + 1, text: pageText.trim() });
  }

  if (rawPages.length === 0) {
    // Fallback: PDF без распознанных page-объектов — пробуем content streams целиком.
    let text = '';
    for (const d of decoded) {
      if (d.data && d.data.toString('latin1').includes('BT')) {
        text += `\n${extractPdfContentText(d.data.toString('latin1'), cmap)}`;
      }
    }
    if (text.trim().length > 0) {
      rawPages.push({ page: null, text: text.trim() });
      return buildExtractedDocument(rawPages, null);
    }
    return buildExtractedDocument([], 0);
  }
  return buildExtractedDocument(rawPages, rawPages.length);
}

// ---------------------------------------------------------------- DOCX

function findEocd(buffer: Buffer): number {
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65_557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

/** Минимальный unzip (central directory + local headers); достаточно для DOCX. */
export function unzipEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  const eocd = findEocd(buffer);
  if (eocd < 0) throw new Error('ZIP: EOCD не найден');
  const total = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  let pos = centralOffset;
  for (let i = 0; i < total; i++) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const name = buffer.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = buffer.subarray(dataStart, dataStart + compressedSize);
    try {
      if (method === 0) entries.set(name, Buffer.from(data));
      else if (method === 8) entries.set(name, inflateRawSync(data));
    } catch {
      // повреждённая/неподдерживаемая запись пропускается
    }
  }
  return entries;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&');
}

/** Текст DOCX: word/document.xml, абзацы → переводы строк, без page. */
export function extractDocxXml(xml: string): string {
  let out = '';
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<\/w:p>/g;
  for (const match of xml.matchAll(re)) {
    if (match[1] !== undefined) out += decodeXmlEntities(match[1]);
    else if (match[0].startsWith('<w:tab')) out += '\t';
    else if (match[0].startsWith('<w:br')) out += '\n';
    else out += '\n';
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export function extractDocx(buffer: Buffer): ExtractedDocument {
  const entries = unzipEntries(buffer);
  const documentXml = entries.get('word/document.xml');
  if (!documentXml) return buildExtractedDocument([], null);
  const text = extractDocxXml(documentXml.toString('utf8'));
  return buildExtractedDocument([{ page: null, text }], null);
}

export function extractTxt(buffer: Buffer): ExtractedDocument {
  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return buildExtractedDocument([{ page: null, text }], null);
}

export function extractDocument(buffer: Buffer, kind: 'pdf' | 'docx' | 'txt'): ExtractedDocument {
  if (kind === 'pdf') return extractPdf(buffer);
  if (kind === 'docx') return extractDocx(buffer);
  return extractTxt(buffer);
}
