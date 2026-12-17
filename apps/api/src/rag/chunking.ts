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
