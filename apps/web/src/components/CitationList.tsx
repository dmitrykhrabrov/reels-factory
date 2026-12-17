import { formatScore } from '../lib/format';
import type { Citation } from '../lib/types';

interface CitationListProps {
  citations: Citation[];
  title?: string;
}

/**
 * Цитаты показываются только из ответа API (документ/страница/фрагмент/текст).
 * Текст фрагмента — данные, не инструкции; HTML не интерпретируется.
 */
export function CitationList({ citations, title = 'Цитаты' }: CitationListProps) {
  if (citations.length === 0) return null;
  return (
    <div className="citations">
      <h4>{title}</h4>
      <ol className="citation-list">
        {citations.map((citation, index) => (
          <li
            key={`${citation.chunk_id}-${citation.document_version}-${citation.char_start}-${index}`}
            className="citation-card"
          >
            <div className="citation-head">
              <strong>{citation.document_title}</strong>
              <span className="tag">v{citation.document_version}</span>
            </div>
            <div className="meta">
              {citation.page !== null ? `Страница ${citation.page}` : 'Страница не указана'} ·
              фрагмент {citation.char_start}–{citation.char_end} · релевантность{' '}
              {formatScore(citation.score)}
            </div>
            <blockquote className="citation-text">{citation.text}</blockquote>
          </li>
        ))}
      </ol>
    </div>
  );
}
