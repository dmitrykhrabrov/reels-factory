import { StyleSheet, Text, View } from 'react-native';
import { pendingFieldLabel } from '../format';
import { colors } from '../theme';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function textValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value.length > 0 ? value : '—';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    return value.map((item) => textValue(item)).join(' · ');
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return '—';
  }
}

function shortValue(value: unknown): string {
  const text = textValue(value);
  return text.length > 600 ? `${text.slice(0, 600)}…` : text;
}

const HANDLED_KEYS = new Set([
  'text',
  'action',
  'template',
  'topic',
  'input',
  'settings',
  'parent_job_id',
  'changes',
]);

const ACTION_LABELS: Record<string, string> = {
  'jobs.create': 'создание задачи',
  'jobs.revise': 'создание новой версии задачи',
};

/** Summary заявки из API; текст показывается как данные, без интерпретации. */
export function SummaryView({ summary }: { summary: Record<string, unknown> }) {
  const text = typeof summary.text === 'string' ? summary.text : null;
  const action = typeof summary.action === 'string' ? summary.action : null;
  const template = isRecord(summary.template) ? summary.template : null;
  const topic = typeof summary.topic === 'string' ? summary.topic : null;
  const input = isRecord(summary.input) ? summary.input : null;
  const settings = isRecord(summary.settings) ? summary.settings : null;
  const parentJobId = typeof summary.parent_job_id === 'string' ? summary.parent_job_id : null;
  const changes = Array.isArray(summary.changes) ? summary.changes : [];
  const rest = Object.entries(summary).filter(([key]) => !HANDLED_KEYS.has(key));

  return (
    <View style={styles.box}>
      {text ? <Text style={styles.text}>{text}</Text> : null}
      {action ? <Text style={styles.muted}>Операция: {ACTION_LABELS[action] ?? action}</Text> : null}
      {template ? (
        <Text style={styles.muted}>
          Шаблон: {typeof template.title === 'string' ? template.title : '—'}
          {typeof template.version !== 'undefined' ? ` · v${textValue(template.version)}` : ''}
          {typeof template.id === 'string' ? ` · id: ${template.id}` : ''}
        </Text>
      ) : null}
      {topic ? (
        <Text style={styles.line}>
          <Text style={styles.label}>Тема: </Text>
          {topic}
        </Text>
      ) : null}
      {input ? (
        <Text style={styles.muted}>
          Аудитория: {shortValue(input.audience)} · ссылка: {shortValue(input.link)} · свой текст:{' '}
          {shortValue(input.own_text)}
        </Text>
      ) : null}
      {parentJobId ? (
        <Text style={styles.muted} selectable>
          Родительский job: {parentJobId}
        </Text>
      ) : null}
      {changes.length > 0 ? (
        <View style={styles.block}>
          <Text style={styles.label}>Изменения:</Text>
          {changes.map((change, index) => {
            const record = isRecord(change) ? change : {};
            const field = typeof record.field === 'string' ? record.field : 'поле';
            return (
              <Text key={`${field}-${index}`} style={styles.muted}>
                {pendingFieldLabel(field)}: было — {shortValue(record.before)}; станет —{' '}
                {shortValue(record.after)}
              </Text>
            );
          })}
        </View>
      ) : null}
      {settings ? (
        <Text style={styles.muted} selectable>
          Шкалы: {shortValue(settings)}
        </Text>
      ) : null}
      {rest.map(([key, value]) => (
        <Text key={key} style={styles.muted} selectable>
          {pendingFieldLabel(key)}: {shortValue(value)}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: 4,
    marginTop: 4,
  },
  text: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  line: {
    color: colors.text,
    fontSize: 14,
  },
  label: {
    fontWeight: '700',
    color: colors.text,
    fontSize: 14,
  },
  block: {
    gap: 3,
  },
  muted: {
    color: colors.muted,
    fontSize: 13,
  },
});
