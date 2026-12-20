import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { errorHint, extractErrorDetails, type UiError } from '../errors';
import { colors } from '../theme';

interface ErrorNoticeProps {
  error: UiError;
  children?: ReactNode;
}

export function ErrorNotice({ error, children }: ErrorNoticeProps) {
  const hint = errorHint(error);
  const details = extractErrorDetails(error.details);
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Text style={styles.title}>Ошибка</Text>
      <Text style={styles.text}>{error.message}</Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {details.map((detail) => (
        <Text key={detail.key} style={styles.meta}>
          {detail.label}: {detail.value}
        </Text>
      ))}
      {error.code ? <Text style={styles.meta}>Код: {error.code}</Text> : null}
      {error.trace_id ? (
        <Text style={styles.meta} selectable>
          trace_id: {error.trace_id}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.dangerBackground,
    borderRadius: 8,
    padding: 12,
    gap: 4,
  },
  title: {
    color: colors.danger,
    fontWeight: '700',
    fontSize: 14,
  },
  text: {
    color: colors.danger,
    fontSize: 14,
  },
  hint: {
    color: colors.muted,
    fontSize: 13,
  },
  meta: {
    color: colors.muted,
    fontSize: 12,
  },
});
