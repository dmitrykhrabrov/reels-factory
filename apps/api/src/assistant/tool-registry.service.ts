import { Injectable } from '@nestjs/common';
import Ajv, { type ErrorObject } from 'ajv';
import {
  ASSISTANT_TOOL_ARG_SCHEMAS,
  ASSISTANT_TOOL_NAMES,
  FORBIDDEN_TOOL_ARG_FIELDS,
  canonicalAssistantToolName,
  type AssistantToolName,
  type AssistantToolResult,
  type SearchResult,
} from '@reels/contracts';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AppConfigService } from '../config';
import {
  ForbiddenError,
  IdempotencyConflictError,
  NotFoundError,
  ValidationError,
} from '../common/errors';
import { BudgetExceededError } from '../ai/budget.service';
import type { LlmToolDefinition } from '../ai/llm.port';
import { EmbeddingError } from '../ai/embedding.port';
import type { JobStatus } from '@reels/contracts';
import { JobsService } from '../jobs/jobs.service';
import { RagSearchService } from '../rag/rag-search.service';
import { MediaSearchService, MediaSearchError } from '../media-rag/media-search.service';
import { TemplatesService } from '../templates/templates.service';
import type { MediaSearchToolName } from '@reels/contracts';
import { AssistantPendingService } from './assistant-pending.service';
import { ToolExecutionError, ToolTimeoutError } from './tool-errors';

const ajv = new Ajv({ allErrors: true, strict: false, useDefaults: true });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const TOOL_DESCRIPTIONS: Record<AssistantToolName, string> = {
  'templates.find': 'Найти активные шаблоны профиля по текстовому запросу (до 5).',
  'templates.filter': 'Отфильтровать активные шаблоны по категории/стилю/длительности (до 20 + total).',
  'templates.count': 'Посчитать активные шаблоны по фильтрам категории/стиля/длительности.',
  'jobs.count': 'Посчитать job текущего профиля; фильтры status/template_id/created_from/created_to.',
  'jobs.get': 'Получить снимок и производные job текущего профиля по job_id.',
  'knowledge.search': 'Поиск по RAG-библиотеке профиля; возвращает проверяемые цитаты (chunk_id/text/page/score).',
  'jobs.create': 'Создать ЗАЯВКУ (pending action) на новый job с идеями; требует подтверждения человеком.',
  'jobs.revise': 'Создать ЗАЯВКУ (pending action) на новый job с parent_job_id; старый job не меняется.',
  // Media-RAG (ADR-025): 4 read-only поисковых инструмента, результат — топ-5.
  search_music: 'Найти музыку/озвучку в пуле профиля по текстовому запросу (read-only, до 5).',
  search_video_memes: 'Найти видео-мемы в пуле профиля по текстовому запросу (read-only, до 5).',
  search_photo_memes: 'Найти фото-мемы в пуле профиля по текстовому запросу (read-only, до 5).',
  search_photo_images: 'Найти фото из пула изображений профиля по текстовому запросу (read-only, до 5).',
};

export interface ToolCallContext {
  userId: string;
  profileId: string;
  role: 'owner' | 'author';
  threadId: string;
  turnId: string;
  traceId: string;
  step: number;
  /** Абсолютный дедлайн turn (ms); запись после дедлайна запрещена. */
  deadlineAt: number;
}

export interface ToolExecutionOutcome {
  result: AssistantToolResult;
  embeddingTokens: number;
  embeddingCostUsd: number;
  search?: { succeeded: boolean; found: boolean; allowed: Map<string, SearchResult> };
  latencyMs: number;
}

function normalizeError(error: unknown): ToolExecutionError {
  if (error instanceof ToolExecutionError) return error;
  if (error instanceof ToolTimeoutError) return new ToolExecutionError('TOOL_TIMEOUT', 'Инструмент не ответил вовремя');
  if (error instanceof NotFoundError) return new ToolExecutionError('TOOL_NOT_FOUND', 'Ресурс не найден в вашем профиле');
  if (error instanceof ForbiddenError) return new ToolExecutionError('TOOL_FORBIDDEN', 'Недостаточно прав');
  if (error instanceof ValidationError) return new ToolExecutionError('TOOL_VALIDATION_ERROR', error.message);
  if (error instanceof IdempotencyConflictError) return new ToolExecutionError('TOOL_CONFLICT', 'Конфликт состояния');
  if (error instanceof EmbeddingError) {
    return new ToolExecutionError('TOOL_UNAVAILABLE', 'Сервис эмбеддингов недоступен');
  }
  return new ToolExecutionError('TOOL_INTERNAL_ERROR', 'Внутренняя ошибка инструмента');
}

/**
 * ToolRegistry: ровно 8 tools S2. Строгие JSON-схемы, allowlist, серверный профиль,
 * запрет служебных полей; read выполняются сразу, write — только через pending action.
 * Результат инструмента возвращается модели как данные {ok,data}|{ok,error}.
 */
@Injectable()
export class ToolRegistry {
  private readonly validators = new Map<AssistantToolName, ReturnType<typeof ajv.compile>>();

  constructor(
    private readonly config: AppConfigService,
    private readonly templates: TemplatesService,
    private readonly jobs: JobsService,
    private readonly search: RagSearchService,
    private readonly pending: AssistantPendingService,
    private readonly mediaSearch: MediaSearchService,
  ) {
    for (const name of ASSISTANT_TOOL_NAMES) {
      this.validators.set(name, ajv.compile(ASSISTANT_TOOL_ARG_SCHEMAS[name]));
    }
  }

  /** 12 определений для LLM: 8 прежних + 4 read-only поисковых (ADR-025, D-1.2=A). */
  definitions(): LlmToolDefinition[] {
    return ASSISTANT_TOOL_NAMES.map((name) => ({
      name,
      description: TOOL_DESCRIPTIONS[name],
      parameters: ASSISTANT_TOOL_ARG_SCHEMAS[name],
    }));
  }

  toolNames(): readonly AssistantToolName[] {
    return ASSISTANT_TOOL_NAMES;
  }

  /** F-15: внутренний алиас search-document канонизируется в knowledge.search. */
  isKnownTool(name: string): name is AssistantToolName {
    return (ASSISTANT_TOOL_NAMES as readonly string[]).includes(canonicalAssistantToolName(name));
  }

  validateArguments(name: AssistantToolName, rawArgs: string): { ok: true; args: Record<string, unknown> } | { ok: false; message: string } {
    const canonical = canonicalAssistantToolName(name) as AssistantToolName;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawArgs || '{}');
    } catch {
      return { ok: false, message: 'Аргументы инструмента должны быть JSON-объектом' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, message: 'Аргументы инструмента должны быть JSON-объектом' };
    }
    const args = parsed as Record<string, unknown>;
    for (const forbidden of FORBIDDEN_TOOL_ARG_FIELDS) {
      if (oforbiddenPresent(args, forbidden)) {
        return { ok: false, message: `Поле ${forbidden} запрещено в аргументах инструмента` };
      }
    }
    // additionalProperties:false также отклоняет любые неизвестные поля.
    const schemaErrors = this.semanticValidation(canonical, args);
    if (schemaErrors) return { ok: false, message: schemaErrors };
    const validator = this.validators.get(canonical);
    if (!validator) return { ok: false, message: 'Инструмент не разрешён' };
    if (!validator(args)) {
      return { ok: false, message: formatAjvErrors(validator.errors) };
    }
    return { ok: true, args };
  }

  private semanticValidation(name: AssistantToolName, args: Record<string, unknown>): string | null {
    if (name === 'templates.filter' || name === 'templates.count') {
      const min = args.duration_min_sec;
      const max = args.duration_max_sec;
      if (typeof min === 'number' && typeof max === 'number' && min > max) {
        return 'duration_min_sec не может быть больше duration_max_sec';
      }
    }
    if (name === 'jobs.count') {
      const from = args.created_from;
      const to = args.created_to;
      if (from !== undefined) {
        if (typeof from !== 'string' || !ISO_RE.test(from) || Number.isNaN(new Date(from).getTime())) {
          return 'created_from должен быть ISO 8601 UTC';
        }
      }
      if (to !== undefined) {
        if (typeof to !== 'string' || !ISO_RE.test(to) || Number.isNaN(new Date(to).getTime())) {
          return 'created_to должен быть ISO 8601 UTC';
        }
      }
      if (typeof from === 'string' && typeof to === 'string' && new Date(from).getTime() > new Date(to).getTime()) {
        return 'created_from не может быть позже created_to';
      }
    }
    if (name === 'knowledge.search') {
      if (typeof args.query === 'string' && args.query.trim().length === 0) {
        return 'query не может быть пустым';
      }
      const ids = args.document_ids;
      if (Array.isArray(ids)) {
        for (const id of ids) {
          if (typeof id !== 'string' || !UUID_RE.test(id)) return 'document_ids должны быть UUID';
        }
      }
    }
    for (const field of ['job_id', 'parent_job_id', 'template_id'] as const) {
      const value = args[field];
      if (typeof value === 'string' && value.length > 0 && !UUID_RE.test(value)) {
        return `Поле ${field} должно быть UUID`;
      }
    }
    if (name === 'jobs.create' || name === 'jobs.revise') {
      if (typeof args.topic === 'string' && args.topic.trim().length === 0) {
        return 'topic не может быть пустым';
      }
    }
    return null;
  }

  /**
   * Выполнение вызова. Бюджетная ошибка эмбеддинга пробрасывается (AssistantService
   * вернёт 429 BUDGET_EXCEEDED); остальные ошибки превращаются в ok:false.
   */
  async execute(name: string, rawArgs: string, ctx: ToolCallContext): Promise<ToolExecutionOutcome> {
    const started = Date.now();
    const fail = (code: string, message: string, extra: Partial<ToolExecutionOutcome> = {}): ToolExecutionOutcome => ({
      result: { ok: false, error: { code, message } },
      embeddingTokens: 0,
      embeddingCostUsd: 0,
      latencyMs: Date.now() - started,
      ...extra,
    });

    if (!this.isKnownTool(name)) {
      return fail('TOOL_VALIDATION_ERROR', 'Инструмент не разрешён (allowlist)');
    }
    // F-15: алиас search-document внутри ведёт к тому же knowledge.search.
    const canonicalName = canonicalAssistantToolName(name) as AssistantToolName;
    const validation = this.validateArguments(canonicalName, rawArgs);
    if (!validation.ok) {
      return fail('TOOL_VALIDATION_ERROR', validation.message);
    }
    const args = validation.args;

    const c = this.config.get();
    const fakeApplies =
      c.FAKE_TOOL_MODE !== 'off' && (!c.FAKE_TOOL_NAME || c.FAKE_TOOL_NAME === canonicalName);
    if (fakeApplies) {
      if (c.FAKE_TOOL_MODE === 'error') {
        return fail('TOOL_UNAVAILABLE', 'Инструмент временно недоступен (fake tool mode=error)');
      }
      if (c.FAKE_TOOL_MODE === 'timeout') {
        return fail('TOOL_TIMEOUT', 'Инструмент не ответил вовремя (fake tool mode=timeout)');
      }
    }

    try {
      const outcome = await this.withTimeout(
        this.runTool(canonicalName, args, ctx),
        c.ASSISTANT_READ_TOOL_TIMEOUT_MS,
        () => new ToolTimeoutError(),
      );
      return { ...outcome, latencyMs: Date.now() - started };
    } catch (error) {
      if (error instanceof BudgetExceededError) throw error;
      const normalized = normalizeError(error);
      return fail(normalized.code, normalized.message);
    }
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number, onTimeout: () => Error): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(onTimeout()), timeoutMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async runTool(
    name: AssistantToolName,
    args: Record<string, unknown>,
    ctx: ToolCallContext,
  ): Promise<ToolExecutionOutcome> {
    const base = { embeddingTokens: 0, embeddingCostUsd: 0, latencyMs: 0 };
    const ok = (data: unknown, extra: Partial<ToolExecutionOutcome> = {}): ToolExecutionOutcome => ({
      ...base,
      result: { ok: true, data },
      ...extra,
    });
    switch (name) {
      case 'templates.find': {
        const items = await this.templates.findActive(
          ctx.profileId,
          String(args.query),
          Number(args.limit ?? 3),
        );
        return ok({ found: items.length > 0, items });
      }
      case 'templates.filter': {
        const outcome = await this.templates.filterActive(
          ctx.profileId,
          {
            category: args.category as string | undefined,
            style: args.style as string | undefined,
            durationMinSec: args.duration_min_sec as number | undefined,
            durationMaxSec: args.duration_max_sec as number | undefined,
          },
          Number(args.limit ?? 10),
        );
        return ok({ found: outcome.total > 0, items: outcome.items, total: outcome.total });
      }
      case 'templates.count': {
        const outcome = await this.templates.filterActive(ctx.profileId, {
          category: args.category as string | undefined,
          style: args.style as string | undefined,
          durationMinSec: args.duration_min_sec as number | undefined,
          durationMaxSec: args.duration_max_sec as number | undefined,
        });
        return ok({ count: outcome.total });
      }
      case 'jobs.count': {
        const count = await this.jobs.countJobs(ctx.profileId, {
          status: args.status as JobStatus | undefined,
          templateId: args.template_id as string | undefined,
          createdFrom: args.created_from ? new Date(String(args.created_from)) : undefined,
          createdTo: args.created_to ? new Date(String(args.created_to)) : undefined,
        });
        return ok({ count });
      }
      case 'jobs.get': {
        const user = { id: ctx.userId, profileId: ctx.profileId, role: ctx.role, email: '' } as AuthenticatedUser;
        const job = await this.jobs.getJob(user, String(args.job_id));
        const { profile_id: _profileId, ...snapshot } = job;
        void _profileId;
        return ok(snapshot);
      }
      case 'knowledge.search': {
        const result = await this.search.search(ctx.profileId, String(args.query), {
          topK: Number(args.top_k ?? 0) || undefined,
          documentIds: args.document_ids as string[] | undefined,
          traceId: ctx.traceId,
          source: 'assistant',
        });
        const allowed = new Map<string, SearchResult>();
        for (const item of result.results) allowed.set(item.chunk_id, item);
        return {
          result: { ok: true, data: { found: result.found, results: result.results } },
          embeddingTokens: result.embeddingTokens,
          embeddingCostUsd: result.embeddingCostUsd,
          search: { succeeded: true, found: result.found, allowed },
          latencyMs: 0,
        };
      }
      case 'jobs.create':
      case 'jobs.revise': {
        const data = await this.pending.createPending(ctx, name, args);
        return ok(data);
      }
      case 'search_music':
      case 'search_video_memes':
      case 'search_photo_memes':
      case 'search_photo_images': {
        try {
          const outcome = await this.mediaSearch.search({
            profileId: ctx.profileId,
            toolName: name as MediaSearchToolName,
            query: String(args.query),
            traceId: ctx.traceId,
            source: 'assistant',
          });
          return ok({ found: outcome.found, items: outcome.items });
        } catch (error) {
          if (error instanceof MediaSearchError) {
            throw new ToolExecutionError(
              error.code === 'MEDIA_TOOL_LIMIT' ? 'TOOL_LIMIT_EXCEEDED' : 'TOOL_UNAVAILABLE',
              error.message,
            );
          }
          throw error;
        }
      }
      default:
        throw new ToolExecutionError('TOOL_VALIDATION_ERROR', 'Инструмент не разрешён');
    }
  }
}

function oforbiddenPresent(args: Record<string, unknown>, field: string): boolean {
  return Object.prototype.hasOwnProperty.call(args, field);
}

function formatAjvErrors(errors: ErrorObject[] | null | undefined): string {
  if (!errors || errors.length === 0) return 'Аргументы не соответствуют схеме инструмента';
  const first = errors[0]!;
  const path = first.instancePath || 'args';
  if (first.keyword === 'additionalProperties') {
    const extra = (first.params as { additionalProperty?: string }).additionalProperty;
    return `Поле ${path}${extra ? `.${extra}` : ''} запрещено (additionalProperties:false)`;
  }
  return `Аргументы не соответствуют схеме: ${path} ${first.message ?? ''}`.trim();
}
