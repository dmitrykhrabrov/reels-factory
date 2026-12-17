export interface MultipartFile {
  fieldName: string;
  filename: string;
  contentType: string;
  buffer: Buffer;
}

export interface MultipartBody {
  fields: Record<string, string[]>;
  file?: MultipartFile;
}

export class MultipartError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MultipartError';
  }
}

function parseDisposition(value: string): { name?: string; filename?: string } {
  const result: { name?: string; filename?: string } = {};
  const re = /([A-Za-z0-9_*-]+)=("([^"]*)"|([^;\s]*))/g;
  for (const match of value.matchAll(re)) {
    const key = match[1]!.toLowerCase();
    const val = match[3] !== undefined ? match[3] : (match[4] ?? '');
    if (key === 'name') result.name = val;
    else if (key === 'filename' || key === 'filename*') result.filename = val;
  }
  return result;
}

/**
 * Минимальный multipart/form-data парсер (без внешних зависимостей).
 * Работает с Buffer, не декодирует бинарный файл через строку.
 */
export function parseMultipart(body: Buffer, contentTypeHeader: string): MultipartBody {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentTypeHeader);
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (!boundary) throw new MultipartError('Не найден boundary multipart-запроса');
  if (!/^[0-9A-Za-z'()+_,\-./:=? ]{1,200}$/.test(boundary)) {
    throw new MultipartError('Некорректный boundary multipart-запроса');
  }
  const delimiter = Buffer.from(`--${boundary}`, 'latin1');
  const fields: Record<string, string[]> = {};
  let file: MultipartFile | undefined;
  let pos = body.indexOf(delimiter);
  if (pos < 0) throw new MultipartError('Пустое multipart-тело');
  let parts = 0;
  while (pos >= 0) {
    pos += delimiter.length;
    if (body[pos] === 0x2d && body[pos + 1] === 0x2d) break; // --boundary--
    if (body[pos] === 0x0d && body[pos + 1] === 0x0a) pos += 2;
    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n', 'latin1'), pos);
    if (headerEnd < 0) throw new MultipartError('Некорректные заголовки multipart-части');
    const headersText = body.subarray(pos, headerEnd).toString('utf8');
    const nextDelimiter = body.indexOf(Buffer.from(`\r\n--${boundary}`, 'latin1'), headerEnd + 4);
    if (nextDelimiter < 0) throw new MultipartError('Не найдено завершение multipart-части');
    const content = body.subarray(headerEnd + 4, nextDelimiter);
    parts += 1;
    if (parts > 100) throw new MultipartError('Слишком много частей multipart-запроса');

    let disposition = '';
    let partContentType = 'application/octet-stream';
    for (const line of headersText.split('\r\n')) {
      const colon = line.indexOf(':');
      if (colon <= 0) continue;
      const name = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      if (name === 'content-disposition') disposition = value;
      else if (name === 'content-type') partContentType = value;
    }
    const parsed = parseDisposition(disposition);
    if (parsed.filename !== undefined) {
      if (file) throw new MultipartError('Ожидается не более одного файла');
      file = {
        fieldName: parsed.name ?? 'file',
        filename: parsed.filename,
        contentType: partContentType,
        buffer: Buffer.from(content),
      };
    } else if (parsed.name) {
      const key = parsed.name;
      const list = fields[key] ?? [];
      list.push(content.toString('utf8'));
      fields[key] = list;
    }
    pos = nextDelimiter + 2; // указывает на --boundary
    pos = body.indexOf(delimiter, pos);
  }
  return { fields, file };
}

export function firstField(fields: Record<string, string[]>, name: string): string | undefined {
  return fields[name]?.[0];
}
