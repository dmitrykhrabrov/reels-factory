import { Module } from '@nestjs/common';
import { AppConfigService } from '../config';
import { PrometheusService } from '../metrics/prometheus.service';
import { BudgetService } from './budget.service';
import { DeepSeekLlmClient } from './deepseek-llm.client';
import { EMBEDDING_CLIENT, type EmbeddingClient } from './embedding.port';
import { FakeEmbeddingClient } from './fake-embedding.client';
import { FakeLlmClient } from './fake-llm.client';
import { LlmCacheService } from './llm-cache.service';
import { AiRateLimitService } from './ai-rate-limit.service';
import {
  AI_CACHE_WRITER,
  ConfigLlmModelResolver,
  LLM_MODEL_RESOLVER,
  LlmRoutedClient,
  type AiResponseCacheWriter,
} from './llm-routed.client';
import { LlmSemaphoreService } from './llm-semaphore.service';
import { LLM_CLIENT, type LlmClient, type LlmModelResolver } from './llm.port';
import { LocalOnnxEmbeddingClient } from './local-onnx-embedding.client';

/** Сырой адаптер провайдера (DeepSeek/fake). */
const LLM_PROVIDER_CLIENT = Symbol('LLM_PROVIDER_CLIENT');

@Module({
  providers: [
    {
      provide: LLM_PROVIDER_CLIENT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): LlmClient =>
        config.get().LLM_PROVIDER === 'fake' ? new FakeLlmClient(config) : new DeepSeekLlmClient(config),
    },
    LlmCacheService,
    LlmSemaphoreService,
    AiRateLimitService,
    {
      // Day 34 (FR-D34-32): метрики семафора (gauge in-flight, histogram ожидания)
      // подключаются из AiModule — PrometheusService глобальный.
      provide: 'LLM_SEMAPHORE_METRICS_WIRING',
      inject: [LlmSemaphoreService, PrometheusService],
      useFactory: (semaphore: LlmSemaphoreService, prometheus: PrometheusService) => {
        semaphore.setInFlightObserver((value) => prometheus.setSemaphoreInFlight(value));
        semaphore.setWaitObserver((seconds) => prometheus.observeSemaphoreWait(seconds));
        return true;
      },
    },
    {
      // Day 34 (FR-D34-07): LLM_CLIENT — обёртка с роутингом моделей и кэшем ответов.
      provide: LLM_CLIENT,
      inject: [LLM_PROVIDER_CLIENT, AppConfigService, LlmCacheService, PrometheusService],
      useFactory: (
        inner: LlmClient,
        config: AppConfigService,
        cache: LlmCacheService,
        prometheus: PrometheusService,
      ): LlmClient => new LlmRoutedClient(inner, config, cache, prometheus),
    },
    {
      provide: LLM_MODEL_RESOLVER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): LlmModelResolver => new ConfigLlmModelResolver(config),
    },
    {
      // Day 34: запись кэша после валидации (FR-D34-11/12) — через обёртку LLM.
      provide: AI_CACHE_WRITER,
      inject: [LLM_CLIENT],
      useFactory: (client: LlmClient): AiResponseCacheWriter => client as LlmRoutedClient,
    },
    {
      provide: EMBEDDING_CLIENT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): EmbeddingClient =>
        config.get().EMBEDDING_PROVIDER === 'fake'
          ? new FakeEmbeddingClient(config)
          : new LocalOnnxEmbeddingClient(config),
    },
    BudgetService,
  ],
  exports: [
    LLM_CLIENT,
    LLM_MODEL_RESOLVER,
    AI_CACHE_WRITER,
    EMBEDDING_CLIENT,
    BudgetService,
    LlmCacheService,
    LlmSemaphoreService,
    AiRateLimitService,
  ],
})
export class AiModule {}
