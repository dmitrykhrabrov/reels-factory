import type { LlmChatRequest, LlmRequest, LlmRoute } from './llm.port';

export const DEFAULT_CHAT_TEMPERATURE = 0.2;
export const DEFAULT_CHAT_MAX_TOKENS = 1200;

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

/**
 * Day 34 (FR-D34-08): вход ключа кэша для complete. Вынесено отдельно от
 * обёртки, чтобы вызывающий слой мог пересчитать ключ перед записью кэша
 * ТОЛЬКО после валидного ответа (FR-D34-11/12).
 */
export function cacheKeyInputForComplete(
  provider: string,
  model: string,
  request: Pick<LlmRequest, 'temperature' | 'maxTokens' | 'schemaName' | 'messages'>,
): AiCacheKeyInput {
  return {
    provider,
    model,
    // Same shape the provider receives: temp=0, max_tokens, schema_name.
    temperature: request.temperature,
    max_tokens: request.maxTokens,
    schema_name: request.schemaName,
    json_response: true,
    has_tools: false,
    messages: request.messages,
  };
}

/** Day 34 (FR-D34-08/09): вход ключа кэша для chat (tools учитываются флагом). */
export function cacheKeyInputForChat(
  provider: string,
  params: {
    model: string;
    temperature?: number;
    maxTokens?: number;
    jsonResponse?: boolean;
    tools?: LlmChatRequest['tools'];
    messages: unknown[];
  },
): AiCacheKeyInput {
  const hasTools = Array.isArray(params.tools) && params.tools.length > 0;
  return {
    provider,
    model: params.model,
    temperature: params.temperature ?? DEFAULT_CHAT_TEMPERATURE,
    max_tokens: params.maxTokens ?? DEFAULT_CHAT_MAX_TOKENS,
    schema_name: null,
    // FR-D34-09: chat с tools — jsonResponse провайдеру не выставляется.
    json_response: Boolean(params.jsonResponse) && !hasTools,
    has_tools: hasTools,
    messages: params.messages,
  };
}

/** Фактическая модель chat: route 'cheap' только без tools (FR-D34-03/07). */
export function effectiveChatRoute(
  route: LlmRoute | undefined,
  hasTools: boolean,
): LlmRoute | undefined {
  return hasTools ? 'primary' : route;
}
