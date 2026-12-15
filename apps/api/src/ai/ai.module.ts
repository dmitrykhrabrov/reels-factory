import { Module } from '@nestjs/common';
import { AppConfigService } from '../config';
import { DeepSeekLlmClient } from './deepseek-llm.client';
import { FakeLlmClient } from './fake-llm.client';
import { LLM_CLIENT, type LlmClient } from './llm.port';

@Module({
  providers: [
    {
      provide: LLM_CLIENT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): LlmClient =>
        config.get().LLM_PROVIDER === 'fake' ? new FakeLlmClient(config) : new DeepSeekLlmClient(config),
    },
  ],
  exports: [LLM_CLIENT],
})
export class AiModule {}
