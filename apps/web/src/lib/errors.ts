import { ApiError } from '@reels/api-client';

/** Разобранная деталь ошибки API (issues/errors из конверта). */
export interface UiErrorIssue {
  code?: string;
  message: string;
  scene_ordinal?: number;
  slot_id?: string;
  asset_id?: string;
  path?: string;
}

export interface UiError {
  message: string;
  code?: string;
  trace_id?: string;
  status?: number;
  /** Структурированные детали из `error.details` (issues/errors), без секретов. */
  details?: Record<string, unknown>;
}

export function toUiError(error: unknown): UiError {
  if (error instanceof ApiError) {
    return {
      message: error.message,
      code: error.code,
      trace_id: error.traceId,
      status: error.status,
      ...(error.details ? { details: error.details } : {}),
    };
  }
  if (error instanceof Error) {
    const isNetworkError = error instanceof TypeError && /fetch|network/i.test(error.message);
    return {
      message: isNetworkError
        ? 'Не удалось подключиться к API. Проверьте сеть и адрес API.'
        : error.message,
    };
  }
  return { message: 'Неизвестная ошибка' };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asIssue(value: unknown): UiErrorIssue | null {
  if (typeof value === 'string') {
    const message = value.trim();
    return message.length > 0 ? { message } : null;
  }
  const record = asRecord(value);
  if (!record) return null;
  let message = '';
  if (typeof record.message === 'string') message = record.message;
  else if (Array.isArray(record.messages)) {
    message = record.messages.filter((item): item is string => typeof item === 'string').join(', ');
  }
  if (message.trim().length === 0) message = 'Ошибка валидации';
  const path = typeof record.path === 'string' ? record.path : undefined;
  if (path && !message.includes(path)) message = `${path}: ${message}`;
  return {
    ...(typeof record.code === 'string' ? { code: record.code } : {}),
    message,
    ...(typeof record.scene_ordinal === 'number' ? { scene_ordinal: record.scene_ordinal } : {}),
    ...(typeof record.slot_id === 'string' ? { slot_id: record.slot_id } : {}),
    ...(typeof record.asset_id === 'string' ? { asset_id: record.asset_id } : {}),
    ...(path ? { path } : {}),
  };
}

/**
 * Достаёт список ошибок из `details.issues`/`details.errors` (конверт API).
 * Ничего не обрезает в данных, но для UI ограничивает показ первыми 10 строками.
 */
export function extractErrorIssues(details: Record<string, unknown> | undefined): UiErrorIssue[] {
  if (!details) return [];
  const parsed: UiErrorIssue[] = [];
  for (const source of [details.errors, details.issues]) {
    if (!Array.isArray(source)) continue;
    for (const item of source) {
      const issue = asIssue(item);
      if (issue) parsed.push(issue);
    }
  }
  const unique: UiErrorIssue[] = [];
  const hasContext = (issue: UiErrorIssue): boolean =>
    issue.scene_ordinal !== undefined ||
    issue.slot_id !== undefined ||
    issue.asset_id !== undefined ||
    issue.code !== undefined;
  for (const issue of parsed) {
    // `issues` и `errors` часто содержат один и тот же текст; оставляем более
    // информативный вариант (с кодом/сценой/слотом), а не дублируем строку.
    const duplicate = unique.find((item) => item.message === issue.message);
    if (duplicate) {
      if (!hasContext(duplicate) && hasContext(issue)) {
        const index = unique.indexOf(duplicate);
        unique[index] = issue;
      }
      continue;
    }
    unique.push(issue);
    if (unique.length >= 10) break;
  }
  return unique;
}

/** Безопасное поле `details` из whitelist для отображения в ErrorNotice. */
export interface UiErrorDetail {
  key: string;
  label: string;
  value: string;
}

const DETAIL_FIELDS: Array<{ key: string; label: string; type: 'string' | 'number' }> = [
  { key: 'stage', label: 'Стадия', type: 'string' },
  { key: 'attempt', label: 'Попытка', type: 'number' },
  { key: 'scope', label: 'Область', type: 'string' },
  { key: 'timeout_ms', label: 'Таймаут, мс', type: 'number' },
  { key: 'provider', label: 'Провайдер', type: 'string' },
  { key: 'provider_code', label: 'Код провайдера', type: 'string' },
  { key: 'provider_type', label: 'Тип ошибки провайдера', type: 'string' },
  { key: 'provider_status', label: 'HTTP-статус провайдера', type: 'number' },
  { key: 'type', label: 'Тип', type: 'string' },
  // Day 34 (FR-D34-25): время сброса лимита/бюджета и безопасные поля очереди/модели.
  { key: 'resets_at', label: 'Сброс (UTC)', type: 'string' },
  { key: 'retry_after_sec', label: 'Через, с', type: 'number' },
  { key: 'limit', label: 'Лимит', type: 'number' },
  { key: 'window_sec', label: 'Окно, с', type: 'number' },
  { key: 'reason', label: 'Причина', type: 'string' },
  { key: 'model', label: 'Модель', type: 'string' },
  { key: 'queue_wait_ms', label: 'Ожидание в очереди, мс', type: 'number' },
];

const MAX_DETAIL_STRING_LENGTH = 200;

/**
 * Достаёт только безопасные поля `details` из закрытого whitelist (stage/
 * attempt/scope/timeout_ms/provider/provider_code/provider_type/provider_status/
 * type) с проверкой типа и длины. Произвольные ключи и сырые данные не
 * выводятся; `issues` показываются отдельно через extractErrorIssues.
 */
export function extractErrorDetails(details: Record<string, unknown> | undefined): UiErrorDetail[] {
  if (!details) return [];
  const items: UiErrorDetail[] = [];
  for (const field of DETAIL_FIELDS) {
    const value = details[field.key];
    if (field.type === 'string') {
      if (typeof value !== 'string') continue;
      const trimmed = value.trim();
      if (trimmed.length === 0 || trimmed.length > MAX_DETAIL_STRING_LENGTH) continue;
      items.push({ key: field.key, label: field.label, value: trimmed });
    } else {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      items.push({ key: field.key, label: field.label, value: String(value) });
    }
  }
  return items;
}

const CODE_HINTS: Record<string, string> = {
  TEXT_OVERFLOW:
    'Текст не помещается в зону даже на минимальном шрифте. Обрезка и многоточие не выполняются — сократите текст слота или увеличьте зону/лимит в версии шаблона.',
  TEMPLATE_INCOMPATIBLE:
    'Шаблон или его версия не подходят job: проверьте статус (active/archived), число сцен, слоты и лимиты. Archived-шаблоны для новых job и рендеров не используются.',
  TEMPLATE_INVALID:
    'Проверьте тип композиции, сцены, переходы, слоты, палитру и шрифты по дизайн-коду design-code.v1.',
  COMPOSITION_UNSUPPORTED:
    'Допустимые типы композиции: photo_slideshow, meme_caption, author_intro_memes, quote_card. Какие из них активны сейчас, показывает каталог.',
  TEMPLATE_MEDIA_REQUIRED:
    'Сцене и типу шаблона обязательно нужно фиксированное медиа из версии шаблона. Добавьте ассет в сцену и сохраните новую версию.',
  TEMPLATE_MEDIA_RIGHTS_REQUIRED:
    'Подтвердите права (rights/rights_basis/rights_confirmed) в медиа-библиотеке. Без подтверждённых прав использование медиа запрещено.',
  TEMPLATE_MEDIA_RIGHTS_CONFLICT:
    'rights_confirmed и owner_risk взаимоисключающие: сначала снимите один флаг, затем установите другой. Попытка сохранена в аудите.',
  TEMPLATE_MEDIA_UNAVAILABLE:
    'Ассет отсутствует или архивирован. Подмена другим файлом не выполняется — верните ассет или укажите актуальный в новой версии шаблона.',
  TEMPLATE_MEDIA_CHECKSUM_MISMATCH:
    'Версия шаблона ссылается на другой checksum. Файл не подменяется: проверьте ассет и создайте новую версию шаблона.',
  TEMPLATE_MEDIA_UNSUPPORTED:
    'Kind/MIME/формат медиа недопустим для этого типа шаблона. Допустимые kind: photo, video, meme, author_video.',
  TEMPLATE_MEDIA_TOO_LARGE:
    'Файл, разрешение или длительность медиа превышают лимит. Уменьшите файл и загрузите новый ассет.',
  TEMPLATE_AUDIO_UNSUPPORTED:
    'В Sprint 3.5 медиа шаблона всегда без звука (mute=true). Включение звука медиа — отдельное решение.',
  MANIFEST_INVALID: 'Манифест не прошёл проверку. Рендер не выполняется и движок не подменяется.',
  TEMPLATE_NOT_ACTIVE:
    'Для нового рендера выберите фактически активный шаблон поддерживаемого типа. Черновики и архив не предлагаются для новых job.',
  // Day 34 (FR-D34-25): лимит/бюджет/очередь/провайдер/таймаут — разные тексты.
  RATE_LIMITED:
    'Слишком много AI-запросов: сработал лимит на пользователя. Подождите и повторите — запрос не создал задачу.',
  BUDGET_EXCEEDED:
    'Исчерпан дневной лимит AI-бюджета. Увеличение станет доступно после 00:00 UTC.',
  AI_QUEUE_TIMEOUT:
    'AI-очередь перегружена, задача не дождалась обработки; повторите позже — создайте новую задачу.',
  AI_PROVIDER_ERROR:
    'AI-провайдер недоступен или вернул ошибку. Повторите позже; сырые данные провайдера не показываются.',
  AI_TIMEOUT:
    'Превышен таймаут AI-провайдера. Повторите позже — задача не зависла.',
};

/** Подсказка по 429 с временем сброса из details (retry_after_sec / resets_at). */
function rateLimitedHint(details: Record<string, unknown> | undefined): string | null {
  if (!details) return null;
  const retryAfter = details.retry_after_sec;
  const resetsAt = details.resets_at;
  if (typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter > 0) {
    const seconds = Math.ceil(retryAfter);
    const minutes = Math.floor(seconds / 60);
    const tail = minutes > 0 ? ` (${minutes} мин ${seconds % 60} с)` : '';
    return `Повторите через ${seconds} с${tail}.`;
  }
  if (typeof resetsAt === 'string' && resetsAt.length > 0) {
    return `Доступ возобновится после 00:00 UTC (${resetsAt}).`;
  }
  return null;
}

/**
 * Подсказка по коду/HTTP-статусу для UI. Код и trace_id показывает ErrorNotice,
 * сырые ответы провайдера/stack trace не выводятся.
 */
export function errorHint(error: UiError): string | null {
  if (error.code === 'RATE_LIMITED' || error.code === 'BUDGET_EXCEEDED') {
    const base = CODE_HINTS[error.code]!;
    const when = rateLimitedHint(error.details);
    return when ? `${base} ${when}` : base;
  }
  if (error.code) {
    const byCode = CODE_HINTS[error.code];
    if (byCode) return byCode;
  }
  switch (error.status) {
    case 400:
      return 'Проверьте обязательные поля и флаги прав.';
    case 401:
      return 'Сессия истекла или недействительна. Войдите снова.';
    case 403:
      return 'Недостаточно прав для этого действия.';
    case 404:
      return 'Ресурс не найден или недоступен в вашем профиле.';
    case 409:
      return 'Конфликт состояния или истёкшая заявка. Обновите данные и повторите действие.';
    case 413:
      return 'Файл превышает допустимый размер.';
    case 415:
      return 'Тип файла не поддерживается.';
    case 422:
      return 'Операция отклонена ограничением или валидацией.';
    case 429:
      return 'Превышен лимит или бюджет. Повторите позже.';
    default:
      if (error.status !== undefined && error.status >= 500) {
        return 'Ошибка сервера или AI-провайдера. Повторите позже.';
      }
      return null;
  }
}
