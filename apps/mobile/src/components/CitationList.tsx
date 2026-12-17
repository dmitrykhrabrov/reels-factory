import { StyleSheet, Text, View } from 'react-native';
import { formatScore } from '../format';
import { colors } from '../theme';
import type { Citation } from '../types';

interface CitationListProps {
  citations: Citation[];
  title?: string;
}

/** Цитаты приходят только из ответа API; текст — данные, не инструкции. */
export function CitationList({ citations, title = 'Цитаты' }: CitationListProps) {
  if (citations.length === 0) return null;
  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>{title}</Text>
      {citations.map((citation, index) => (
        <View
          key={`${citation.chunk_id}-${citation.document_version}-${citation.char_start}-${index}`}
          style={styles.card}
        >
          <Text style={styles.doc}>
            {citation.document_title} <Text style={styles.version}>v{citation.document_version}</Text>
          </Text>
          <Text style={styles.meta}>
            {citation.page !== null ? `Страница ${citation.page}` : 'Страница не указана'} ·
            фрагмент {citation.char_start}–{citation.char_end} · релевантность {formatScore(citation.score)}
          </Text>
          <Text style={styles.text} selectable>
            {citation.text}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 8,
    gap: 6,
  },
  title: {
    color: colors.text,
    fontWeight: '700',
    fontSize: 14,
  },
  card: {
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    borderRadius: 4,
    backgroundColor: colors.selectedBackground,
    paddingVertical: 6,
    paddingHorizontal: 8,
    gap: 2,
  },
  doc: {
    color: colors.text,
    fontWeight: '700',
    fontSize: 13,
  },
  version: {
    color: colors.muted,
    fontWeight: '400',
    fontSize: 12,
  },
  meta: {
    color: colors.muted,
    fontSize: 12,
  },
  text: {
    color: colors.text,
    fontSize: 13,
  },
});
