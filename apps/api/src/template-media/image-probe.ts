/**
 * Определение формата и размеров изображения по заголовку (без декодирования
 * пикселей и без внешних библиотек). Поддерживаются только allowlist-форматы
 * Sprint 3.5: PNG, JPEG, WebP. Неизвестный/битый файл — null.
 */
export interface ImageProbeResult {
  format: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
}

function pngSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) return null;
  if (!buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return null;
  // Первый chunk обязан быть IHDR: длина (4) + 'IHDR' (4) + width (4) + height (4).
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function jpegSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let pos = 2;
  while (pos + 9 < buffer.length) {
    if (buffer[pos] !== 0xff) {
      pos += 1;
      continue;
    }
    let marker = buffer[pos + 1] ?? 0;
    // Заполняющие 0xFF перед маркером.
    while (marker === 0xff && pos + 2 < buffer.length) {
      pos += 1;
      marker = buffer[pos + 1] ?? 0;
    }
    pos += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return null; // EOI/начало данных сканирования без SOF
    if (pos + 2 > buffer.length) return null;
    const length = buffer.readUInt16BE(pos);
    if (length < 2 || pos + length > buffer.length) return null;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (pos + 7 > buffer.length) return null;
      const height = buffer.readUInt16BE(pos + 3);
      const width = buffer.readUInt16BE(pos + 5);
      if (width <= 0 || height <= 0) return null;
      return { width, height };
    }
    pos += length;
  }
  return null;
}

function webpSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 16) return null;
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') return null;
  let pos = 12;
  while (pos + 8 <= buffer.length) {
    const fourcc = buffer.toString('ascii', pos, pos + 4);
    const size = buffer.readUInt32LE(pos + 4);
    const data = pos + 8;
    if (data + size > buffer.length) return null;
    if (fourcc === 'VP8X') {
      if (size < 10) return null;
      const width = 1 + (buffer.readUIntLE(data + 4, 3) & 0xffffff);
      const height = 1 + (buffer.readUIntLE(data + 7, 3) & 0xffffff);
      if (width > 0 && height > 0) return { width, height };
    } else if (fourcc === 'VP8 ') {
      if (size < 10) return null;
      if (!(buffer[data + 3] === 0x9d && buffer[data + 4] === 0x01 && buffer[data + 5] === 0x2a)) return null;
      const width = buffer.readUInt16LE(data + 6) & 0x3fff;
      const height = buffer.readUInt16LE(data + 8) & 0x3fff;
      if (width > 0 && height > 0) return { width, height };
    } else if (fourcc === 'VP8L') {
      if (size < 5) return null;
      if (buffer[data] !== 0x2f) return null;
      const bits = buffer.readUInt32LE(data + 1);
      const width = 1 + (bits & 0x3fff);
      const height = 1 + ((bits >>> 14) & 0x3fff);
      if (width > 0 && height > 0) return { width, height };
    }
    pos = data + size + (size % 2);
  }
  return null;
}

export function probeImage(buffer: Buffer): ImageProbeResult | null {
  const png = pngSize(buffer);
  if (png) return { format: 'image/png', ...png };
  const jpeg = jpegSize(buffer);
  if (jpeg) return { format: 'image/jpeg', ...jpeg };
  const webp = webpSize(buffer);
  if (webp) return { format: 'image/webp', ...webp };
  return null;
}
