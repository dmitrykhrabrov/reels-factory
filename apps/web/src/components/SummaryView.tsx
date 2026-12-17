import { pendingFieldLabel } from '../lib/format';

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

/**
 * Показывает summary заявки, полученной от API. Текст не интерпретируется
 * как HTML и не подменяет собой подтверждение пользователя.
 */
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
    <div className="summary-view">
      {text ? <p className="summary-text">{text}</p> : null}
      {action ? (
        <p className="meta">
          Операция: {ACTION_LABELS[action] ?? action}
        </p>
      ) : null}
      {template ? (
        <div className="summary-row">
          <span className="summary-label">Шаблон:</span>{' '}
          {typeof template.title === 'string' ? template.title : '—'}
          {typeof template.version !== 'undefined' ? (
            <span className="meta"> · v{textValue(template.version)}</span>
          ) : null}
          {typeof template.id === 'string' ? (
            <span className="meta">
              {' '}
              · id: <code>{template.id}</code>
            </span>
          ) : null}
        </div>
      ) : null}
      {topic ? (
        <div className="summary-row">
          <span className="summary-label">Тема:</span> {topic}
        </div>
      ) : null}
      {input ? (
        <div className="summary-row">
          <span className="summary-label">Входные данные:</span>
          <span className="meta">
            {' '}
            аудитория: {shortValue(input.audience)} · ссылка: {shortValue(input.link)} · свой текст:{' '}
            {shortValue(input.own_text)}
          </span>
        </div>
      ) : null}
      {parentJobId ? (
        <div className="summary-row">
          <span className="summary-label">Родительский job:</span> <code>{parentJobId}</code>
        </div>
      ) : null}
      {changes.length > 0 ? (
        <div className="summary-row">
          <span className="summary-label">Изменения:</span>
          <ul className="plain-list">
            {changes.map((change, index) => {
              const record = isRecord(change) ? change : {};
              const field = typeof record.field === 'string' ? record.field : 'поле';
              return (
                <li key={`${field}-${index}`}>
                  <strong>{pendingFieldLabel(field)}</strong>: было — {shortValue(record.before)};
                  станет — {shortValue(record.after)}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {settings ? (
        <details className="summary-details">
          <summary>Шкалы</summary>
          <pre className="json-block">{JSON.stringify(settings, null, 2)}</pre>
        </details>
      ) : null}
      {rest.length > 0 ? (
        <dl className="kv compact">
          {rest.map(([key, value]) => (
            <div key={key}>
              <dt>{pendingFieldLabel(key)}</dt>
              <dd>
                <span className="pre-line">{shortValue(value)}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
