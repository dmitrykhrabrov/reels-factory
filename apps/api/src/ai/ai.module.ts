import { Module } from '@nestjs/common';
import { AppConfigService } from '../config';
import { BudgetService } from './budget.service';
import { DeepSeekLlmClient } from './deepseek-llm.client';
import { EMBEDDING_CLIENT, type EmbeddingClient } from './embedding.port';
import { FakeEmbeddingClient } from './fake-embedding.client';
import { FakeLlmClient } from './fake-llm.client';
import { LLM_CLIENT, type LlmClient } from './llm.port';
import { LocalOnnxEmbeddingClient } from './local-onnx-embedding.client';

@Module({
  providers: [
    {
      provide: LLM_CLIENT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): LlmClient =>
        config.get().LLM_PROVIDER === 'fake' ? new FakeLlmClient(config) : new DeepSeekLlmClient(config),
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
  exports: [LLM_CLIENT, EMBEDDING_CLIENT, BudgetService],
})
export class AiModule {}
