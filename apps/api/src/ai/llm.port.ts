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

/**
 * Маршрут выбора модели (Day 34, FR-D34-07): 'cheap' — дешёвая модель
 * (LLM_CHEAP_MODEL), если она задана; 'primary' (по умолчанию) — LLM_MODEL.
 * Маршрут передаётся в запросе явно; глобальных переключателей нет.
 */
export type LlmRoute = 'primary' | 'cheap';

export interface LlmResult {
  content: string;
  usage: LlmUsage;
  /** Фактическая модель вызова (Day 34, FR-D34-04); у legacy-клиентов может отсутствовать. */
  model?: string;
  /** True, если ответ взят из кэша (провайдер не вызывался). */
  cacheHit?: boolean;
  /** Исходная длительность вызова провайдера, мс (только при cacheHit). */
  originalLatencyMs?: number;
  /** Ключ кэша (только при cacheHit). */
  cacheKey?: string;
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
  /** Day 34: явный маршрут модели (idea → 'cheap', script/repair → 'primary'). */
  route?: LlmRoute;
  /**
   * Day 34: фактическая модель, разрешённая обёрткой (LLM_ROUTED_CLIENT) для
   * маршрута; сырой клиент использует её как model запроса к провайдеру.
   */
  model?: string;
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
  /**
   * Day 34: маршрут модели. 'cheap' применяется только если tools не
   * переданы (style-profile preview); при tools — всегда основная модель.
   */
  route?: LlmRoute;
  /** Day 34: метка стадии для кэша/метрик (без неё — 'other'). */
  stage?: string;
  /** Day 34: фактическая модель, разрешённая обёрткой для маршрута. */
  model?: string;
}

export interface LlmChatResult {
  content: string;
  toolCalls: LlmToolCall[];
  usage: LlmUsage;
  finishReason?: string;
  /** Фактическая модель вызова (Day 34, FR-D34-04). */
  model?: string;
  /** True, если ответ взят из кэша (провайдер не вызывался). */
  cacheHit?: boolean;
  /** Исходная длительность вызова провайдера, мс (только при cacheHit). */
  originalLatencyMs?: number;
  /** Ключ кэша (только при cacheHit). */
  cacheKey?: string;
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
 * Day 34: порт выбора фактической модели для маршрута. Реализуется обёрткой
 * вокруг LLM_CLIENT; у сырого клиента модель всегда основная.
 */
export interface LlmModelResolver {
  resolveModel(route: LlmRoute | undefined): string;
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
