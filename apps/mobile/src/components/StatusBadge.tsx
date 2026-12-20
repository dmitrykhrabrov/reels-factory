import type { JobStatus } from '@reels/api-client';
import { StyleSheet, Text, View } from 'react-native';
import { statusLabel } from '../format';

interface Palette {
  background: string;
  border: string;
  foreground: string;
}

const STATUS_COLORS: Record<string, Palette> = {
  queued: { background: '#eef1f6', border: '#dfe4ee', foreground: '#424c5e' },
  processing: { background: '#e8f0ff', border: '#b9d0ff', foreground: '#17428a' },
  awaiting_selection: { background: '#fff4d6', border: '#f1d28a', foreground: '#704a00' },
  awaiting_script: { background: '#fff4d6', border: '#f1d28a', foreground: '#704a00' },
  succeeded: { background: '#e7f6ec', border: '#b7e0c4', foreground: '#1a5c2e' },
  failed: { background: '#fdeceb', border: '#efbdb8', foreground: '#8f1d14' },
};

const FALLBACK: Palette = { background: '#eef1f6', border: '#dfe4ee', foreground: '#424c5e' };

export function StatusBadge({ status }: { status: JobStatus }) {
  const palette = STATUS_COLORS[status] ?? FALLBACK;
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: palette.background, borderColor: palette.border },
      ]}
    >
      <Text style={[styles.text, { color: palette.foreground }]} numberOfLines={1}>
        {statusLabel(status)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 2,
    paddingHorizontal: 8,
  },
  text: {
    fontSize: 12,
    fontWeight: '600',
  },
});
