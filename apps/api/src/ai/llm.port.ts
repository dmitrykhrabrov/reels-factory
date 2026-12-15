import type {
  AiSchemaName,
  AiStage,
  JobIdea,
  JobInput,
  JobSettings,
  ScriptV1,
  TemplateDto,
} from '@reels/contracts';
import type { LlmMessage } from './prompt-composer';

export interface LlmUsage {
  prompt_tokens: number;
  completion_tokens: number;
}

export interface LlmResult {
  content: string;
  usage: LlmUsage;
}

/** Контекст для fake-LLM; реальному провайдеру не отправляется. */
export interface GenerationContext {
  template: TemplateDto;
  input: JobInput;
  settings: JobSettings;
  idea?: JobIdea;
  script?: ScriptV1;
}

export interface LlmRequest {
  stage: AiStage;
  attempt: number;
  messages: LlmMessage[];
  temperature: number;
  maxTokens: number;
  schemaName: AiSchemaName;
  context: GenerationContext;
  signal?: AbortSignal;
}

/** Порт AI-провайдера. Реальный адаптер — OpenAI-compatible DeepSeek; fake — только тесты. */
export interface LlmClient {
  readonly provider: string;
  readonly model: string;
  complete(request: LlmRequest): Promise<LlmResult>;
}

export class LlmProviderError extends Error {
  readonly code = 'AI_PROVIDER_ERROR';
  /** Некоторые провайдеры/режимы сообщают usage даже при ошибке; тогда стоимость учитывается. */
  constructor(
    message: string,
    readonly usage?: LlmUsage,
  ) {
    super(message);
    this.name = 'LlmProviderError';
  }
}

export class LlmTimeoutError extends Error {
  readonly code = 'AI_TIMEOUT';
  constructor(message = 'Превышен таймаут стадии AI') {
    super(message);
    this.name = 'LlmTimeoutError';
  }
}

export const LLM_CLIENT = Symbol('LLM_CLIENT');
