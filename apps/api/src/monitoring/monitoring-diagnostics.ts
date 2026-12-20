/**
 * F-04 (fix-03a): безопасная диагностика для monitoring/per-request detail.
 *
 * Наружу отдаются только whitelist-поля: issues (path/message/scene/slot),
 * причина retry по закрытому коду ошибки и безопасные числовые/строковые
 * контексты. Полные промпты, сырые ответы, payload событий, тексты job и
 * секреты сюда не попадают.
 */

const MAX_ISSUES = 30;
const MAX_PATH_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 300;
const MAX_SLOT_LENGTH = 64;
const MAX_STAGE_LENGTH = 32;

const RETRY_REASONS: Record<string, string> = {
  AI_INVALID_OUTPUT: 'Ответ модели не прошёл валидацию',
  AI_PROVIDER_ERROR: 'Ошибка AI-провайдера',
  AI_TIMEOUT: 'Таймаут стадии AI',
  BUDGET_EXCEEDED: 'Превышен лимит бюджета AI',
  WORKER_ERROR: 'Внутренняя ошибка обработки job',
  RAG_TIMEOUT: 'Таймаут индексации документа',
  RAG_EMBEDDING_ERROR: 'Ошибка эмбеддингов',
  RAG_NO_TEXT: 'В документе нет текста',
  RAG_INDEX_ERROR: 'Ошибка индексации документа',
};

export interface MonitoringIssueView {
  path: string;
  message: string;
  scene: number | null;
  slot: string | null;
}

/** Строка для whitelist-поля: без управляющих символов, с ограничением длины. */
function safeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  const normalized = [...value]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code < 0x20 || code === 0x7f ? ' ' : char;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength)}…`;
}

function positiveInt(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10_000) return null;
  return parsed;
}

/** Закрытый код ошибки (верхний регистр + цифры/подчёркивания), иначе null. */
export function safeMonitoringErrorCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(trimmed)) return null;
  return trimmed;
}

/** Безопасное имя стадии (idea/script/storyboard/assistant/rag_*). */
export function safeMonitoringStage(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length > MAX_STAGE_LENGTH || !/^[a-z][a-z0-9_]*$/.test(trimmed)) return null;
  return trimmed;
}

export function safeMonitoringAttempt(value: unknown): number | null {
  return positiveInt(value);
}

export function safeMonitoringNextAttempt(value: unknown): number | null {
  return positiveInt(value);
}

/** F-14: закрытый код причины ошибки провайдера (как fix-01). */
const PROVIDER_CODES = new Set([
  'missing_api_key',
  'network',
  'http_error',
  'invalid_response',
  'empty_response',
  'fake_error',
  'unexpected',
]);
const PROVIDER_TYPES = new Set(['config', 'network', 'http', 'response', 'fake', 'unknown']);
const PROVIDER_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;

export function safeMonitoringProvider(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return PROVIDER_NAME_RE.test(trimmed) ? trimmed : null;
}

export function safeMonitoringProviderCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return PROVIDER_CODES.has(trimmed) ? trimmed : null;
}

export function safeMonitoringProviderType(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return PROVIDER_TYPES.has(trimmed) ? trimmed : null;
}

export function safeMonitoringProviderStatus(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 100 || parsed > 599) return null;
  return parsed;
}

export function safeMonitoringBackoffMs(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 3_600_000) return null;
  return Math.round(parsed);
}

/** Человекочитаемая причина retry по закрытому коду; сам код наружу не подменяется. */
export function monitoringRetryReason(code: string | null | undefined): string {
  if (!code) return 'Причина не указана';
  return RETRY_REASONS[code] ?? 'Ошибка обработки запроса';
}

function issueLocation(path: string, message: string): { scene: number | null; slot: string | null } {
  let scene: number | null = null;
  let slot: string | null = null;

  const sceneFromMessage = /\(сцена\s+(\d+)\)/i.exec(message) ?? /сцена\s+(\d+)/i.exec(message);
  if (sceneFromMessage) scene = positiveInt(sceneFromMessage[1]);
  const sceneFromPath = /^\/scenes\/(\d+)(?:\/|$)/.exec(path);
  if (scene === null && sceneFromPath) scene = Number(sceneFromPath[1]) + 1;

  const slotFromMessage = /\(слот\s+([^)]+)\)/i.exec(message) ?? /слот[а-яё]*\s+([A-Za-z0-9_.-]+)/i.exec(message);
  if (slotFromMessage) {
    slot = safeText(slotFromMessage[1], MAX_SLOT_LENGTH) || null;
  }
  return { scene, slot };
}

/**
 * Whitelist-маппер issues: только path/message/scene/slot. Любые другие поля
 * (сырой ответ, значения, payload, секреты) отбрасываются.
 */
export function sanitizeMonitoringIssues(rawIssues: unknown): MonitoringIssueView[] {
  if (!Array.isArray(rawIssues)) return [];
  const result: MonitoringIssueView[] = [];
  const seen = new Set<string>();
  for (const raw of rawIssues.slice(0, 50)) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const path = safeText(record.path, MAX_PATH_LENGTH);
    const message = safeText(record.message, MAX_MESSAGE_LENGTH);
    if (!path && !message) continue;
    const { scene, slot } = issueLocation(path, message);
    const issue: MonitoringIssueView = { path, message, scene, slot };
    const key = `${path}\u0000${message}\u0000${scene ?? ''}\u0000${slot ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(issue);
    if (result.length >= MAX_ISSUES) break;
  }
  return result;
}

/** Добавляет issues в общий whitelist-список без дублей. */
export function mergeMonitoringIssues(target: MonitoringIssueView[], source: MonitoringIssueView[]): void {
  const seen = new Set(
    target.map((issue) => `${issue.path}\u0000${issue.message}\u0000${issue.scene ?? ''}\u0000${issue.slot ?? ''}`),
  );
  for (const issue of source) {
    const key = `${issue.path}\u0000${issue.message}\u0000${issue.scene ?? ''}\u0000${issue.slot ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    target.push(issue);
    if (target.length >= MAX_ISSUES) break;
  }
}
