import type {
  AiSchemaName,
  AiStage,
  JobIdea,
  JobInput,
  JobSettings,
  ScriptV1,
  ScriptVariantContent,
  TemplateDto,
} from '@reels/contracts';
import type { LlmMessage, ScriptRepairPromptTarget } from './prompt-composer';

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
  /** F-08: базовый slot-ready-вариант и промпт пользователя для ревизии. */
  scriptVariant?: ScriptVariantContent;
  revisionPrompt?: string;
  /** F-18/A: состояние адресного repair (используется только fake-LLM/тестами). */
  repair?: {
    round: number;
    revision: boolean;
    targets: ScriptRepairPromptTarget[];
    variants: ScriptVariantContent[];
  };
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

/** ------------------------------------------------------------------ chat/tools (Sprint 2) */

export interface LlmToolCall {
  id: string;
  name: string;
  /** Сырые JSON-аргументы как прислала модель; backend валидирует их сам. */
  arguments: string;
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type LlmChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface LlmChatRequest {
  messages: LlmChatMessage[];
  tools?: LlmToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  /** Требовать JSON-ответ (финальный assistant.reply.v1 / style_profile.v1). */
  jsonResponse?: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
  /** F-16: номер попытки (fake-LLM transient-режимы; реальный провайдер игнорирует). */
  attempt?: number;
}

export interface LlmChatResult {
  content: string;
  toolCalls: LlmToolCall[];
  usage: LlmUsage;
  finishReason?: string;
}

/** Порт AI-провайдера. Реальный адаптер — OpenAI-compatible DeepSeek; fake — только тесты. */
export interface LlmClient {
  readonly provider: string;
  readonly model: string;
  complete(request: LlmRequest): Promise<LlmResult>;
  /** Sprint 2: tool calling и chat для помощника/RAG-чата. */
  chat(request: LlmChatRequest): Promise<LlmChatResult>;
}

/**
 * Безопасные коды ошибки провайдера (F-02 / fix-01). Сырые body/headers/
 * сообщения провайдера сюда не попадают: только закрытый код, категория и
 * HTTP-статус.
 */
export type LlmProviderCode =
  | 'missing_api_key'
  | 'network'
  | 'http_error'
  | 'invalid_response'
  | 'empty_response'
  | 'fake_error'
  | 'unexpected';

export type LlmProviderType = 'config' | 'network' | 'http' | 'response' | 'fake' | 'unknown';

export class LlmProviderError extends Error {
  readonly code = 'AI_PROVIDER_ERROR';
  /** Некоторые провайдеры/режимы сообщают usage даже при ошибке; тогда стоимость учитывается. */
  constructor(
    message: string,
    readonly usage?: LlmUsage,
    /** Безопасный закрытый код причины; по умолчанию — неизвестная ошибка. */
    readonly providerCode: LlmProviderCode = 'unexpected',
    /** Безопасная категория причины; по умолчанию — unknown. */
    readonly providerType: LlmProviderType = 'unknown',
    /** HTTP-статус ответа провайдера, если он известен; без тела ответа. */
    readonly providerStatus?: number,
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
