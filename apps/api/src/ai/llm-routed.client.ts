import type { AppConfigService } from '../config';
import { resolveLlmModel } from './ai-cost';
import { cacheKeyInputForChat, cacheKeyInputForComplete, effectiveChatRoute } from './ai-cache.policy';
import { cacheMessages, computeAiCacheKey, LLM_CACHE_KIND, LlmCacheService } from './llm-cache.service';
import type { PrometheusService } from '../metrics/prometheus.service';
import type {
  LlmChatRequest,
  LlmChatResult,
  LlmClient,
  LlmModelResolver,
  LlmRequest,
  LlmResult,
  LlmRoute,
  LlmUsage,
} from './llm.port';

/** Порт записи кэша после валидации (реализуется обёрткой LLM). */
export interface AiResponseCacheWriter {
  storeCacheResponse(params: {
    keyInput: Parameters<typeof computeAiCacheKey>[0];
    stage: string | null;
    content: string;
    usage: LlmUsage;
    toolCalls?: Array<{ id: string; name: string; arguments: string }>;
    finishReason?: string | null;
  }): Promise<void>;
}

export const AI_CACHE_WRITER = Symbol('AI_CACHE_WRITER');
/** Резолвер фактической модели маршрута (экспорт для других модулей). */
export const LLM_MODEL_RESOLVER = Symbol('LLM_MODEL_RESOLVER');

/**
 * Day 34 (FR-D34-07, FR-D34-08…17): обёртка вокруг LLM_CLIENT.
 * 1) Роутинг фактической модели: complete — request.route ?? 'primary';
 *    chat — 'cheap' только если route:'cheap' передан явно И tools не переданы.
 * 2) Кэш ответов в PostgreSQL (ai_response_cache): ключ — sha256 канонического
 *    запроса (полный набор сообщений), hit — без вызова провайдера.
 * 3) Метрики cache requests (hit/miss). Запись кэша — через storeCacheResponse
 *    ТОЛЬКО после валидного ответа (вызывает слой валидации).
 */
export class LlmRoutedClient implements LlmClient, LlmModelResolver, AiResponseCacheWriter {
  constructor(
    private readonly inner: LlmClient,
    private readonly config: AppConfigService,
    private readonly cache: LlmCacheService,
    private readonly prometheus: PrometheusService,
  ) {}

  get provider(): string {
    return this.inner.provider;
  }

  /** Снимок основной модели (jobs.model и т.п.) — как у сырого клиента. */
  get model(): string {
    return this.inner.model;
  }

  resolveModel(route: LlmRoute | undefined): string {
    return resolveLlmModel(this.config.get(), route);
  }

  async complete(request: LlmRequest): Promise<LlmResult> {
    const model = this.resolveModel(request.route ?? 'primary');
    const keyInput = cacheKeyInputForComplete(this.inner.provider, model, request);
    const cacheKey = computeAiCacheKey(keyInput);
    // Job-стадии (idea/script/storyboard) пишут метрику hit из события ai.cache.hit
    // (recordJobEvent), без двойного счёта; miss считается здесь (события miss нет,
    // FR-D34-17).
    const hit = await this.cache.get(cacheKey, { stage: request.stage, recordMetric: false });
    if (!hit) this.prometheus.recordCacheMiss('llm', request.stage);
    if (hit) {
      return {
        content: hit.response.content,
        usage: hit.response.usage,
        model,
        cacheHit: true,
        cacheKey,
      };
    }
    const result = await this.inner.complete({ ...request, model });
    return { ...result, model: result.model ?? model };
  }

  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    const hasTools = Array.isArray(request.tools) && request.tools.length > 0;
    const model = this.resolveModel(effectiveChatRoute(request.route, hasTools));
    const keyInput = cacheKeyInputForChat(this.inner.provider, {
      model,
      temperature: request.temperature,
      maxTokens: request.maxTokens,
      jsonResponse: request.jsonResponse,
      tools: request.tools,
      messages: cacheMessages(request.messages),
    });
    const cacheKey = computeAiCacheKey(keyInput);
    const stage = request.stage ?? null;
    // assistant/style-profile/storyboard не попадают в recordJobEvent как
    // cache-события (ai.cache.hit пишется только для job-стадий idea/script):
    // hit/miss для них считается здесь.
    const hit = await this.cache.get(cacheKey, { stage });
    if (hit) {
      return {
        content: hit.response.content,
        toolCalls: LlmCacheService.toToolCalls(hit.response),
        usage: hit.response.usage,
        finishReason: hit.response.finish_reason ?? undefined,
        model,
        cacheHit: true,
        cacheKey,
      };
    }
    const result = await this.inner.chat({ ...request, model });
    return { ...result, model: result.model ?? model };
  }

  /**
   * Запись ответа в кэш — вызывается слоем валидации ТОЛЬКО после валидного
   * ответа (FR-D34-11/12). cache_key вычисляется заново тем же способом.
   */
  async storeCacheResponse(params: {
    keyInput: Parameters<typeof computeAiCacheKey>[0];
    stage: string | null;
    content: string;
    usage: LlmUsage;
    toolCalls?: Array<{ id: string; name: string; arguments: string }>;
    finishReason?: string | null;
  }): Promise<void> {
    if (params.content.length === 0 && (params.toolCalls ?? []).length === 0) return;
    const cacheKey = computeAiCacheKey(params.keyInput);
    await this.cache.set({
      cacheKey,
      provider: this.inner.provider,
      model: params.keyInput.model,
      kind: LLM_CACHE_KIND,
      stage: params.stage,
      response: {
        content: params.content,
        tool_calls: (params.toolCalls ?? []).map((call) => ({
          id: call.id,
          name: call.name,
          arguments: call.arguments,
        })),
        usage: {
          prompt_tokens: params.usage.prompt_tokens,
          completion_tokens: params.usage.completion_tokens,
        },
        finish_reason: params.finishReason ?? null,
      },
    });
  }
}

/** Резолвер фактической модели из конфига (тот же, что у обёртки LLM). */
export class ConfigLlmModelResolver implements LlmModelResolver {
  constructor(private readonly config: AppConfigService) {}
  resolveModel(route: LlmRoute | undefined): string {
    return resolveLlmModel(this.config.get(), route);
  }
}
