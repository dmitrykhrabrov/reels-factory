import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, shared } from '../theme';
import type { ScaleDefinition } from '../types';

type ScaleOption = NonNullable<ScaleDefinition['options']>[number];

function buildNumericOptions(scale: ScaleDefinition): ScaleOption[] {
  const min = scale.min ?? 0;
  const max = scale.max ?? min;
  const step = scale.step ?? 1;
  if (
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    !Number.isFinite(step) ||
    step <= 0 ||
    max < min
  ) {
    return [];
  }
  const count = Math.min(51, Math.floor((max - min) / step + 1e-9) + 1);
  return Array.from({ length: count }, (_unused, index) => {
    const value = Number((min + index * step).toFixed(6));
    return { value, label: String(value) };
  });
}

interface ScaleFieldProps {
  scale: ScaleDefinition;
  value: string | number;
  onChange: (value: string | number) => void;
}

export function ScaleField({ scale, value, onChange }: ScaleFieldProps) {
  const options: ScaleOption[] = scale.options ?? buildNumericOptions(scale);

  return (
    <View style={styles.row}>
      <Text style={styles.label}>{scale.label}</Text>
      <Text style={shared.muted}>{scale.description}</Text>
      <View style={styles.options}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={String(option.value)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => onChange(option.value)}
              style={[shared.chip, selected && shared.chipSelected]}
            >
              <Text style={[shared.chipText, selected && shared.chipTextSelected]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {scale.minLabel || scale.midLabel || scale.maxLabel ? (
        <View style={styles.edges}>
          <Text style={styles.edgeText}>{scale.minLabel ?? ''}</Text>
          <Text style={[styles.edgeText, styles.edgeMid]}>{scale.midLabel ?? ''}</Text>
          <Text style={[styles.edgeText, styles.edgeRight]}>{scale.maxLabel ?? ''}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 4,
  },
  label: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  options: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  edges: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 2,
  },
  edgeText: {
    flex: 1,
    color: colors.muted,
    fontSize: 11,
  },
  edgeMid: {
    textAlign: 'center',
  },
  edgeRight: {
    textAlign: 'right',
  },
});
