export interface ExtractedPage {
  /** Номер страницы PDF (1..N) или null для DOCX/TXT. */
  page: number | null;
  text: string;
  /** Смещение начала текста страницы в склеенном тексте документа. */
  charStart: number;
}

export interface ExtractedDocument {
  pages: ExtractedPage[];
  pageCount: number | null;
}

export interface ChunkDraft {
  page: number | null;
  charStart: number;
  charEnd: number;
  chunkIndex: number;
  text: string;
}

const PAGE_SEPARATOR = '\n';

/** Склеивает страницы, сохраняя char-позиции относительно полного текста. */
export function buildExtractedDocument(
  rawPages: Array<{ page: number | null; text: string }>,
  pageCount: number | null,
): ExtractedDocument {
  const pages: ExtractedPage[] = [];
  let offset = 0;
  for (const raw of rawPages) {
    const text = raw.text ?? '';
    pages.push({ page: raw.page, text, charStart: offset });
    offset += text.length + PAGE_SEPARATOR.length;
  }
  return { pages, pageCount };
}

export function hasMeaningfulText(doc: ExtractedDocument): boolean {
  return doc.pages.some((p) => p.text.trim().length > 0);
}

/**
 * Чанки по страницам: размер/перекрытие в символах, char-позиции глобальные
 * (относительно текста документа), page — номер страницы или null.
 */
/**
 * S2-amendment e5-base: token-aware разбиение уже нарезанных char-чанков.
 * Сохраняет page/char_start/char_end и порядок; новый chunkIndex — сквозной.
 * Для коротких чанков (в пределах лимита токенов) текст/границы не меняются.
 */
export function splitChunksByTokenLimit(
  chunks: ChunkDraft[],
  maxTokens: number,
  countTokens: (text: string) => number,
): ChunkDraft[] {
  if (maxTokens <= 2) return chunks;
  const out: ChunkDraft[] = [];
  let chunkIndex = 0;
  for (const chunk of chunks) {
    if (countTokens(chunk.text) <= maxTokens) {
      out.push({ ...chunk, chunkIndex: chunkIndex++ });
      continue;
    }
    let start = 0;
    while (start < chunk.text.length) {
      // Двоичный поиск максимального префикса, помещающегося в лимит токенов.
      let low = 1;
      let high = chunk.text.length - start;
      let best = 1;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        if (countTokens(chunk.text.slice(start, start + mid)) <= maxTokens) {
          best = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      let end = Math.min(start + best, chunk.text.length);
      if (end >= chunk.text.length) {
        const piece = chunk.text.slice(start);
        if (piece.trim().length > 0) {
          out.push({
            page: chunk.page,
            charStart: chunk.charStart + start,
            charEnd: chunk.charStart + end,
            chunkIndex: chunkIndex++,
            text: piece,
          });
        }
        break;
      }
      // Не разрываем слово, если можно сдвинуть границу назад до пробела/пунктуации.
      const slice = chunk.text.slice(start, end);
      const lastBreak = Math.max(
        slice.lastIndexOf(' '),
        slice.lastIndexOf('\n'),
        slice.lastIndexOf('\t'),
        slice.lastIndexOf('.'),
        slice.lastIndexOf(','),
      );
      if (lastBreak > Math.floor(best * 0.5)) end = start + lastBreak + 1;
      const piece = chunk.text.slice(start, end);
      if (piece.trim().length > 0) {
        out.push({
          page: chunk.page,
          charStart: chunk.charStart + start,
          charEnd: chunk.charStart + end,
          chunkIndex: chunkIndex++,
          text: piece,
        });
      }
      start = end;
      if (end >= chunk.text.length) break;
    }
  }
  return out;
}

export function chunkExtractedDocument(
  doc: ExtractedDocument,
  sizeChars: number,
  overlapChars: number,
): ChunkDraft[] {
  if (sizeChars <= 0) throw new Error('RAG_CHUNK_SIZE_CHARS должен быть положительным');
  if (overlapChars < 0 || overlapChars >= sizeChars) {
    throw new Error('RAG_CHUNK_OVERLAP_CHARS должен быть меньше RAG_CHUNK_SIZE_CHARS');
  }
  const step = sizeChars - overlapChars;
  const chunks: ChunkDraft[] = [];
  let chunkIndex = 0;
  for (const page of doc.pages) {
    const text = page.text;
    if (text.trim().length === 0) continue;
    let start = 0;
    while (start < text.length) {
      const end = Math.min(start + sizeChars, text.length);
      const chunkText = text.slice(start, end);
      if (chunkText.trim().length > 0) {
        chunks.push({
          page: page.page,
          charStart: page.charStart + start,
          charEnd: page.charStart + end,
          chunkIndex,
          text: chunkText,
        });
        chunkIndex += 1;
      }
      if (end >= text.length) break;
      start += step;
      if (start >= text.length) break;
    }
  }
  return chunks;
}
