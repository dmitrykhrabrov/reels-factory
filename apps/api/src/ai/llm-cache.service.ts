import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { aiResponseCache, type AiCacheResponse } from '../database/schema';
import { PrometheusService } from '../metrics/prometheus.service';
import type { LlmChatMessage, LlmToolCall } from './llm.port';

/** Вид записи кэша (задел на расширение, §2.10). */
export const LLM_CACHE_KIND = 'llm' as const;

/** Канонический JSON: стабильный порядок ключей (ключ кэша детерминирован). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item ?? null)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

/**
 * Нормализация сообщений chat для ключа кэша (FR-D34-08): полный список
 * role/content/tool_calls/tool_call_id/name той же формы, что уходит провайдеру;
 * имена tools — канонические (алиасы детерминированы от имён и не входят).
 */
export function cacheMessages(messages: LlmChatMessage[]): unknown[] {
  return messages.map((message) => {
    if (message.role === 'assistant') {
      if (message.toolCalls && message.toolCalls.length > 0) {
        return {
          role: 'assistant',
          content: message.content ?? '',
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            name: call.name,
            arguments: call.arguments,
          })),
        };
      }
      return { role: 'assistant', content: message.content };
    }
    if (message.role === 'tool') {
      return { role: 'tool', tool_call_id: message.toolCallId, name: message.name, content: message.content };
    }
    return { role: message.role, content: message.content };
  });
}

export interface AiCacheKeyInput {
  provider: string;
  model: string;
  temperature: number;
  max_tokens: number;
  schema_name: string | null;
  json_response: boolean;
  has_tools: boolean;
  messages: unknown[];
}

/** FR-D34-08: sha256 (hex) канонического JSON запроса. */
export function computeAiCacheKey(input: AiCacheKeyInput): string {
  const payload = {
    v: 1,
    provider: input.provider,
    model: input.model,
    temperature: input.temperature,
    max_tokens: input.max_tokens,
    schema_name: input.schema_name,
    json_response: input.json_response,
    has_tools: input.has_tools,
    messages: input.messages,
  };
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

export interface AiCacheLookupResult {
  response: AiCacheResponse;
  keyId: string;
  originalLatencyMs: number | null;
  originalModel: string | null;
}

/**
 * Day 34 (FR-D34-08…17): кэш ответов LLM в PostgreSQL (таблица
 * ai_response_cache, миграция 0014). Без Redis. Через API/мониторинг не
 * отдаётся. Ошибки хранилища не ломают вызов провайдера (miss).
 */
@Injectable()
export class LlmCacheService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    private readonly prometheus: PrometheusService,
  ) {}

  enabled(): boolean {
    return this.config.get().AI_CACHE_ENABLED === true;
  }

  /**
   * Поиск записи кэша (FR-D34-08…17). Метрика `reels_ai_cache_requests_total`
   * {result,kind,stage} пишется здесь — исключая job-стадии, которые пишут её
   * из события `ai.cache.hit` (без двойного счёта). stage — из закрытого списка
   * (неизвестный → other).
   */
  async get(
    cacheKey: string,
    options?: { kind?: string; stage?: string | null; recordMetric?: boolean },
  ): Promise<AiCacheLookupResult | null> {
    const hit = await this.lookup(cacheKey);
    if (options?.recordMetric !== false) {
      if (hit) this.prometheus.recordCacheHit(options?.kind ?? LLM_CACHE_KIND, options?.stage);
      else this.prometheus.recordCacheMiss(options?.kind ?? LLM_CACHE_KIND, options?.stage);
    }
    return hit;
  }

  /** Возвращает запись кэша (hit) или null (miss/истёк/невалидна/выключен); без метрик. */
  async lookup(cacheKey: string): Promise<AiCacheLookupResult | null> {
    if (!this.enabled()) return null;
    try {
      const rows = await this.database.db
        .select()
        .from(aiResponseCache)
        .where(eq(aiResponseCache.cacheKey, cacheKey))
        .limit(1);
      const row = rows[0];
      if (!row) return null;
      const now = new Date();
      if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) {
        // Истёкшая запись не hit; purge выполнит worker sweep (и/или запись ниже).
        return null;
      }
      const response = row.response as Partial<AiCacheResponse> | null;
      if (!isValidCachedResponse(response)) return null;
      await this.database.db
        .update(aiResponseCache)
        .set({ lastUsedAt: now, hitCount: sql`${aiResponseCache.hitCount} + 1` })
        .where(eq(aiResponseCache.cacheKey, cacheKey));
      return {
        response: response as AiCacheResponse,
        keyId: cacheKey,
        originalLatencyMs: null,
        originalModel: row.model,
      };
    } catch {
      return null;
    }
  }

  /**
   * Запись ответа в кэш (только после успешного ответа провайдера).
   * Race двух одинаковых запросов: ON CONFLICT (cache_key) DO NOTHING.
   * Вытеснение старейших по last_used_at при превышении AI_CACHE_MAX_ENTRIES.
   */
  async set(params: {
    cacheKey: string;
    provider: string;
    model: string;
    kind?: string;
    stage: string | null;
    response: AiCacheResponse;
  }): Promise<void> {
    if (!this.enabled()) return;
    const c = this.config.get();
    try {
      const now = new Date();
      const expiresAt = c.AI_CACHE_TTL_SEC > 0 ? new Date(now.getTime() + c.AI_CACHE_TTL_SEC * 1000) : null;
      await this.database.db
        .insert(aiResponseCache)
        .values({
          cacheKey: params.cacheKey,
          provider: params.provider,
          model: params.model,
          kind: params.kind ?? 'llm',
          stage: params.stage,
          response: params.response,
          createdAt: now,
          lastUsedAt: now,
          expiresAt,
          hitCount: 0,
        })
        .onConflictDoNothing({ target: aiResponseCache.cacheKey });
      if (c.AI_CACHE_MAX_ENTRIES > 0) {
        await this.evictOverflow(c.AI_CACHE_MAX_ENTRIES);
      }
    } catch {
      // Кэш — оптимизация стоимости: ошибка записи не ломает вызов/ответ.
    }
  }

  private async evictOverflow(maxEntries: number): Promise<void> {
    const countRows = await this.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(aiResponseCache);
    const total = Number(countRows[0]?.count ?? 0);
    if (total <= maxEntries) return;
    const excess = total - maxEntries;
    const oldest = await this.database.db
      .select({ cacheKey: aiResponseCache.cacheKey })
      .from(aiResponseCache)
      .orderBy(asc(aiResponseCache.lastUsedAt), asc(aiResponseCache.createdAt))
      .limit(excess);
    for (const row of oldest) {
      await this.database.db.delete(aiResponseCache).where(eq(aiResponseCache.cacheKey, row.cacheKey));
    }
  }

  /** Purge истёкших записей (worker sweep, FR-D34-10/§2.10); возвращает число удалённых. */
  async purgeExpired(): Promise<number> {
    try {
      const result = await this.database.db
        .delete(aiResponseCache)
        .where(sql`${aiResponseCache.expiresAt} IS NOT NULL AND ${aiResponseCache.expiresAt} < now()`)
        .returning({ cacheKey: aiResponseCache.cacheKey });
      return result.length;
    } catch {
      // Ошибка хранилища не должна ломать worker sweep.
      return 0;
    }
  }

  /** Нормализация tool-calls из кэша (типы сохраняются как в LlmToolCall). */
  static toToolCalls(response: AiCacheResponse): LlmToolCall[] {
    return (response.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.name,
      arguments: call.arguments,
    }));
  }
}

/** jsonschema-подобная валидация response при чтении (невалидно → miss, §2.10). */
export function isValidCachedResponse(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.content !== 'string') return false;
  if (!Array.isArray(record.tool_calls)) return false;
  for (const call of record.tool_calls) {
    if (!call || typeof call !== 'object') return false;
    const item = call as Record<string, unknown>;
    if (typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.arguments !== 'string') {
      return false;
    }
  }
  const usage = record.usage;
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return false;
  const u = usage as Record<string, unknown>;
  if (typeof u.prompt_tokens !== 'number' || typeof u.completion_tokens !== 'number') return false;
  if (record.finish_reason !== null && record.finish_reason !== undefined && typeof record.finish_reason !== 'string') {
    return false;
  }
  if (record.content.length === 0 && record.tool_calls.length === 0) return false;
  return true;
}
