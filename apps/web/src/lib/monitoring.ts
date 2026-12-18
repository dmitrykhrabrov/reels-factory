/** Подписи и форматирование для owner-only мониторинга S3. */

const REQUEST_KIND_LABELS: Record<string, string> = {
  job: 'Job',
  assistant: 'Помощник',
  rag_chat: 'RAG-чат',
};

export function requestKindLabel(kind: string): string {
  return REQUEST_KIND_LABELS[kind] ?? kind;
}

const ALERT_RULE_LABELS: Record<string, string> = {
  error_spike: 'Всплеск ошибок',
  budget: 'Бюджет',
  worker_down: 'Worker недоступен',
  queue_backlog: 'Очередь растёт',
};

export function alertRuleLabel(rule: string): string {
  return ALERT_RULE_LABELS[rule] ?? rule;
}

const ALERT_STATUS_LABELS: Record<string, string> = {
  open: 'Открыт',
  resolved: 'Закрыт',
};

export function alertStatusLabel(status: string): string {
  return ALERT_STATUS_LABELS[status] ?? status;
}

const REPORT_TYPE_LABELS: Record<string, string> = {
  scheduled: 'По расписанию',
  alert: 'По алерту',
  manual: 'Ручной',
};

export function reportTypeLabel(type: string): string {
  return REPORT_TYPE_LABELS[type] ?? type;
}

const REPORT_STATUS_LABELS: Record<string, string> = {
  queued: 'В очереди',
  generated: 'Сформирован',
  delivered: 'Доставлен',
  failed: 'Ошибка',
};

export function reportStatusLabel(status: string): string {
  return REPORT_STATUS_LABELS[status] ?? status;
}

const DELIVERY_STATUS_LABELS: Record<string, string> = {
  pending: 'Ожидает',
  delivered: 'Доставлен',
  failed: 'Ошибка',
};

export function deliveryStatusLabel(status: string): string {
  return DELIVERY_STATUS_LABELS[status] ?? status;
}

const SOURCE_STATUS_LABELS: Record<string, string> = {
  ok: 'ok',
  error: 'ошибка',
  degraded: 'деградация',
  unavailable: 'недоступен',
};

export function sourceStatusLabel(status: string): string {
  return SOURCE_STATUS_LABELS[status] ?? status;
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(2)}%`;
}

export function formatRatio(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(2)}%`;
}

export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${Math.round(value)} мс`;
}

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toFixed(6)} USD`;
}

export function formatInt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString('ru-RU');
}

/** Пресет периода: последние N часов. Возвращает ISO-строки [from,to). */
export function periodLastHours(hours: number, now = new Date()): { from: string; to: string } {
  const to = new Date(now.getTime());
  const from = new Date(now.getTime() - hours * 3600 * 1000);
  return { from: from.toISOString(), to: to.toISOString() };
}

export function periodLabel(period: { from: string; to: string }): string {
  const format = (value: string): string => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });
  };
  return `${format(period.from)} — ${format(period.to)}`;
}
