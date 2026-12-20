import type { JobStatus } from '@reels/api-client';
import type { ScaleDefinition } from './types';

const STATUS_LABELS: Record<JobStatus, string> = {
  queued: 'В очереди',
  processing: 'Обработка',
  awaiting_selection: 'Ожидает выбора идеи',
  awaiting_script: 'Ожидает выбора сценария',
  succeeded: 'Готово',
  failed: 'Ошибка',
};

export function statusLabel(status: string): string {
  return (STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function roleLabel(role: string): string {
  if (role === 'owner') return 'владелец';
  if (role === 'author') return 'автор';
  return role;
}

export function promptKindLabel(kind: string): string {
  switch (kind) {
    case 'system':
      return 'системный';
    case 'invariants':
      return 'инварианты';
    case 'profile':
      return 'профиль';
    case 'design_code':
      return 'дизайн-код';
    default:
      return kind;
  }
}

export function visualKindLabel(kind: string): string {
  switch (kind) {
    case 'text':
      return 'текст';
    case 'stock':
      return 'сток';
    case 'author_video':
      return 'видео автора';
    case 'none':
      return 'без визуала';
    default:
      return kind;
  }
}

const RAG_STATUS_LABELS: Record<string, string> = {
  uploaded: 'Загружен',
  indexing: 'Индексация',
  indexed: 'Проиндексирован',
  failed: 'Ошибка',
  archived: 'В архиве',
};

export function ragStatusLabel(status: string): string {
  return RAG_STATUS_LABELS[status] ?? status;
}

const TOOL_LABELS: Record<string, string> = {
  'templates.find': 'Поиск шаблонов',
  'templates.filter': 'Фильтр шаблонов',
  'templates.count': 'Подсчёт шаблонов',
  'jobs.count': 'Подсчёт задач',
  'jobs.get': 'Карточка задачи',
  'knowledge.search': 'Поиск по библиотеке',
  'jobs.create': 'Создание задачи (с подтверждением)',
  'jobs.revise': 'Новая версия задачи (с подтверждением)',
  search_music: 'Поиск музыки',
  search_video_memes: 'Поиск видео-мемов',
  search_photo_memes: 'Поиск фото-мемов',
  search_photo_images: 'Поиск фото',
};

export function toolNameLabel(name: string): string {
  return TOOL_LABELS[name] ?? name;
}

export function toolStatusLabel(status: string): string {
  if (status === 'succeeded') return 'выполнен';
  if (status === 'failed') return 'ошибка';
  return status;
}

const PENDING_STATUS_LABELS: Record<string, string> = {
  pending: 'Ожидает подтверждения',
  confirmed: 'Подтверждена',
  cancelled: 'Отменена',
  expired: 'Истекла',
  failed: 'Ошибка выполнения',
};

export function pendingStatusLabel(status: string): string {
  return PENDING_STATUS_LABELS[status] ?? status;
}

export function noAnswerReasonLabel(reason: string | null): string | null {
  switch (reason) {
    case 'not_found':
      return 'В библиотеке не найдено';
    case 'tool_error':
      return 'Инструмент недоступен; данные не выдуманы';
    case 'insufficient_data':
      return 'Недостаточно данных для ответа';
    default:
      return null;
  }
}

/** Поля summary заявки: подписи для полей jobs.create/jobs.revise. */
export function pendingFieldLabel(field: string): string {
  switch (field) {
    case 'template_id':
      return 'Шаблон';
    case 'template':
      return 'Шаблон';
    case 'topic':
      return 'Тема';
    case 'audience':
      return 'Аудитория';
    case 'link':
      return 'Ссылка';
    case 'own_text':
      return 'Свой текст';
    case 'settings':
      return 'Шкалы';
    case 'parent_job_id':
      return 'Родительский job';
    case 'input':
      return 'Входные данные';
    case 'changes':
      return 'Изменения';
    case 'action':
      return 'Операция';
    case 'text':
      return 'Описание';
    default:
      return field;
  }
}

export function toolArgLabel(name: string): string {
  switch (name) {
    case 'query':
      return 'Запрос';
    case 'limit':
      return 'Лимит';
    case 'category':
      return 'Категория';
    case 'style':
      return 'Стиль';
    case 'duration_min_sec':
      return 'Длительность от, с';
    case 'duration_max_sec':
      return 'Длительность до, с';
    case 'status':
      return 'Статус';
    case 'template_id':
      return 'Шаблон';
    case 'created_from':
      return 'Создан от';
    case 'created_to':
      return 'Создан до';
    case 'job_id':
      return 'job_id';
    case 'top_k':
      return 'top-k';
    case 'document_ids':
      return 'Документы';
    case 'topic':
      return 'Тема';
    case 'audience':
      return 'Аудитория';
    case 'link':
      return 'Ссылка';
    case 'own_text':
      return 'Свой текст';
    case 'settings':
      return 'Шкалы';
    case 'parent_job_id':
      return 'Родительский job';
    default:
      return name;
  }
}

export function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1024) return `${value} Б`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} КиБ`;
  return `${(value / (1024 * 1024)).toFixed(2)} МиБ`;
}

export function formatScore(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return value.toFixed(3);
}

export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });
}

export function formatCost(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return `${value.toFixed(6)} USD`;
}

/** Пустые и отсутствующие строки из ответа API показываем как «не задано». */
export function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function scaleValueLabel(scale: ScaleDefinition, value: string | number): string {
  if (scale.options) {
    const option = scale.options.find((candidate) => candidate.value === value);
    if (option) return `${option.label} (${String(value)})`;
  }
  return String(value);
}
