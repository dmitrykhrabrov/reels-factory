import fs from 'node:fs';
import path from 'node:path';

/**
 * Минимальный парсер TrueType/OpenType (head/hhea/hmtx/cmap) для теста D-12:
 * фактическая ширина строки по закреплённому DejaVu Sans Bold/Regular или
 * Liberation Sans без Chrome/Canvas. Кернинг не применяется; поэтому это
 * нижняя оценка фактической ширины, а design-code.v1 даёт консервативный запас.
 */

const FONT_FILES: Record<string, { regular: string; bold: string }> = {
  'DejaVu Sans': { regular: 'DejaVuSans.ttf', bold: 'DejaVuSans-Bold.ttf' },
  'Liberation Sans': { regular: 'LiberationSans-Regular.ttf', bold: 'LiberationSans-Bold.ttf' },
};

interface TableDirectory {
  head: { offset: number };
  hhea: { offset: number };
  hmtx: { offset: number };
  cmap: { offset: number };
}

interface CmapFormat4 {
  format: 4;
  segCount: number;
  endCodes: number;
  startCodes: number;
  idDeltas: number;
  idRangeOffsets: number;
}

interface CmapFormat12 {
  format: 12;
  groups: number;
  groupCount: number;
}

type CmapSubtable = CmapFormat4 | CmapFormat12;

export interface TrueTypeMetrics {
  filePath: string;
  unitsPerEm: number;
  /** Advance-ширина глифа в единицах шрифта. */
  advanceWidthForCodePoint(codePoint: number): number;
  /** Фактическая (без design-code запасa) ширина строки в px по advance-таблицам. */
  measure(text: string, fontSizePx: number): number;
}

function findFontFile(fileName: string): string | null {
  const candidates = [
    process.env.REMOTION_FONTS_DIR ? path.join(process.env.REMOTION_FONTS_DIR, fileName) : null,
    path.resolve(process.cwd(), 'dist/bundle/public/fonts', fileName),
    path.resolve(process.cwd(), 'public/fonts', fileName),
    path.join('/usr/share/fonts/truetype/dejavu', fileName),
    path.join('/usr/share/fonts/truetype/liberation', fileName),
    path.join('C:/Windows/Fonts', fileName),
  ].filter((candidate): candidate is string => typeof candidate === 'string');
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function readTableDirectory(buffer: Buffer): TableDirectory {
  const numTables = buffer.readUInt16BE(4);
  const tables = new Map<string, { offset: number }>();
  for (let index = 0; index < numTables; index += 1) {
    const record = 12 + index * 16;
    const tag = buffer.toString('ascii', record, record + 4);
    tables.set(tag, { offset: buffer.readUInt32BE(record + 8) });
  }
  const required = ['head', 'hhea', 'hmtx', 'cmap'] as const;
  for (const tag of required) {
    if (!tables.has(tag)) throw new Error(`TTF: нет таблицы ${tag}`);
  }
  return {
    head: tables.get('head')!,
    hhea: tables.get('hhea')!,
    hmtx: tables.get('hmtx')!,
    cmap: tables.get('cmap')!,
  };
}

function parseCmap(buffer: Buffer, cmapOffset: number): CmapSubtable {
  const numTables = buffer.readUInt16BE(cmapOffset + 2);
  let format4: CmapFormat4 | null = null;
  let format12: CmapFormat12 | null = null;
  for (let index = 0; index < numTables; index += 1) {
    const record = cmapOffset + 4 + index * 8;
    const platformId = buffer.readUInt16BE(record);
    const encodingId = buffer.readUInt16BE(record + 2);
    const subtableOffset = cmapOffset + buffer.readUInt32BE(record + 4);
    const format = buffer.readUInt16BE(subtableOffset);
    const unicodeEncoding = platformId === 0 || (platformId === 3 && (encodingId === 1 || encodingId === 10));
    if (!unicodeEncoding) continue;
    if (format === 12 && !format12) {
      format12 = {
        format: 12,
        groups: subtableOffset + 16,
        groupCount: buffer.readUInt32BE(subtableOffset + 12),
      };
    } else if (format === 4 && !format4) {
      const segCount = buffer.readUInt16BE(subtableOffset + 6) / 2;
      const endCodes = subtableOffset + 14;
      const startCodes = endCodes + segCount * 2 + 2;
      const idDeltas = startCodes + segCount * 2;
      const idRangeOffsets = idDeltas + segCount * 2;
      format4 = { format: 4, segCount, endCodes, startCodes, idDeltas, idRangeOffsets };
    }
  }
  // Формат 12 покрывает весь Unicode (включая суррогатные пары), формат 4 — BMP.
  return format12 ?? format4 ?? (() => {
    throw new Error('TTF: нет Unicode cmap (format 4/12)');
  })();
}

function glyphIdForCodePoint(buffer: Buffer, cmap: CmapSubtable, codePoint: number): number {
  if (cmap.format === 12) {
    let low = 0;
    let high = cmap.groupCount - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const group = cmap.groups + mid * 12;
      const start = buffer.readUInt32BE(group);
      const end = buffer.readUInt32BE(group + 4);
      if (codePoint < start) high = mid - 1;
      else if (codePoint > end) low = mid + 1;
      else return buffer.readUInt32BE(group + 8) + (codePoint - start);
    }
    return 0;
  }
  for (let index = 0; index < cmap.segCount; index += 1) {
    const endCode = buffer.readUInt16BE(cmap.endCodes + index * 2);
    if (codePoint > endCode) continue;
    const startCode = buffer.readUInt16BE(cmap.startCodes + index * 2);
    if (codePoint < startCode) return 0;
    const idDelta = buffer.readInt16BE(cmap.idDeltas + index * 2);
    const idRangeOffset = buffer.readUInt16BE(cmap.idRangeOffsets + index * 2);
    if (idRangeOffset === 0) return (codePoint + idDelta) & 0xffff;
    const glyphAddress =
      cmap.idRangeOffsets + index * 2 + idRangeOffset + (codePoint - startCode) * 2;
    const glyph = buffer.readUInt16BE(glyphAddress);
    return glyph === 0 ? 0 : (glyph + idDelta) & 0xffff;
  }
  return 0;
}

function parseTrueType(filePath: string): TrueTypeMetrics {
  const file = fs.readFileSync(filePath);
  const tables = readTableDirectory(file);
  const unitsPerEm = file.readUInt16BE(tables.head.offset + 18);
  const numberOfHMetrics = file.readUInt16BE(tables.hhea.offset + 34);
  const cmap = parseCmap(file, tables.cmap.offset);
  const advanceForGlyph = (glyphId: number): number => {
    const metricIndex = Math.min(glyphId, numberOfHMetrics - 1);
    return file.readUInt16BE(tables.hmtx.offset + metricIndex * 4);
  };
  const advanceWidthForCodePoint = (codePoint: number): number =>
    advanceForGlyph(glyphIdForCodePoint(file, cmap, codePoint));
  return {
    filePath,
    unitsPerEm,
    advanceWidthForCodePoint,
    measure(text: string, fontSizePx: number): number {
      let units = 0;
      for (const char of text) {
        units += advanceWidthForCodePoint(char.codePointAt(0) ?? 0);
      }
      return (units / unitsPerEm) * fontSizePx;
    },
  };
}

const metricsCache = new Map<string, TrueTypeMetrics>();

/** null — если закреплённый шрифт недоступен в тестовой среде (тест честно skip). */
export function loadFontMetrics(family: string, weight: number): TrueTypeMetrics | null {
  const files = FONT_FILES[family];
  if (!files) return null;
  const filePath = findFontFile(weight >= 600 ? files.bold : files.regular);
  if (!filePath) return null;
  const cached = metricsCache.get(filePath);
  if (cached) return cached;
  const metrics = parseTrueType(filePath);
  metricsCache.set(filePath, metrics);
  return metrics;
}
