import { AppConfigService } from '../config';
import {
  LlmProviderError,
  LlmTimeoutError,
  type LlmChatMessage,
  type LlmChatRequest,
  type LlmChatResult,
  type LlmClient,
  type LlmRequest,
  type LlmResult,
  type LlmToolCall,
} from './llm.port';

interface DeepSeekToolCall {
  id?: unknown;
  function?: { name?: unknown; arguments?: unknown };
}

interface DeepSeekResponse {
  choices?: Array<{
    finish_reason?: unknown;
    message?: { content?: unknown; tool_calls?: DeepSeekToolCall[] };
  }>;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
}

function toOpenAiMessage(message: LlmChatMessage): Record<string, unknown> {
  if (message.role === 'assistant') {
    if (message.toolCalls && message.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: message.content ?? '',
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }
    return { role: 'assistant', content: message.content };
  }
  if (message.role === 'tool') {
    return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  }
  return { role: message.role, content: message.content };
}

function parseToolCalls(raw: DeepSeekToolCall[] | undefined): LlmToolCall[] {
  if (!Array.isArray(raw)) return [];
  const calls: LlmToolCall[] = [];
  for (const item of raw) {
    const name = item.function?.name;
    const args = item.function?.arguments;
    if (typeof name !== 'string' || name.length === 0) continue;
    calls.push({
      id: typeof item.id === 'string' && item.id.length > 0 ? item.id : `call_${calls.length + 1}`,
      name,
      arguments: typeof args === 'string' ? args : args === undefined ? '{}' : JSON.stringify(args),
    });
  }
  return calls;
}

/**
 * OpenAI-compatible адаптер DeepSeek (POST /chat/completions).
 * Ключ берётся только из env (LLM_API_KEY) и никогда не логируется/не возвращается.
 * Никаких tools/RAG: только messages, temperature, max_tokens и JSON-режим.
 */
export class DeepSeekLlmClient implements LlmClient {
  readonly provider = 'deepseek';
  readonly model: string;

  constructor(private readonly config: AppConfigService) {
    this.model = config.get().LLM_MODEL;
  }

  async complete(request: LlmRequest): Promise<LlmResult> {
    const c = this.config.get();
    if (!c.LLM_API_KEY) {
      throw new LlmProviderError('LLM_API_KEY не задан', undefined, 'missing_api_key', 'config');
    }
    const url = `${c.LLM_BASE_URL.replace(/\/+$/, '')}/chat/completions`;
    const body = {
      model: this.model,
      messages: request.messages,
      temperature: request.temperature,
      max_tokens: request.maxTokens,
      response_format: { type: 'json_object' },
      stream: false,
    };
    const timeoutSignal = AbortSignal.timeout(c.AI_STAGE_TIMEOUT_MS);
    const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${c.LLM_API_KEY}`,
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (isAbort(error)) throw new LlmTimeoutError();
      throw new LlmProviderError('Не удалось подключиться к AI-провайдеру', undefined, 'network', 'network');
    }

    if (!response.ok) {
      // Тело ответа провайдера не логируем и не отдаём клиенту: там могут быть детали аккаунта.
      throw new LlmProviderError(
        `AI-провайдер вернул HTTP ${response.status}`,
        undefined,
        'http_error',
        'http',
        response.status,
      );
    }

    let data: DeepSeekResponse;
    try {
      data = (await response.json()) as DeepSeekResponse;
    } catch {
      throw new LlmProviderError('AI-провайдер вернул некорректный HTTP-ответ', undefined, 'invalid_response', 'response');
    }
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new LlmProviderError('AI-провайдер вернул пустой ответ', undefined, 'empty_response', 'response');
    }
    const promptTokens = numberOrZero(data.usage?.prompt_tokens);
    const completionTokens = numberOrZero(data.usage?.completion_tokens);
    return {
      content,
      usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
    };
  }

  /**
   * Tool calling через OpenAI-compatible /chat/completions (DeepSeek). Модель/ключ —
   * только из env; allowlist и валидация аргументов — на стороне backend.
   */
  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    const c = this.config.get();
    if (!c.LLM_API_KEY) {
      throw new LlmProviderError('LLM_API_KEY не задан', undefined, 'missing_api_key', 'config');
    }
    const url = `${c.LLM_BASE_URL.replace(/\/+$/, '')}/chat/completions`;
    const hasTools = Array.isArray(request.tools) && request.tools.length > 0;
    const body: Record<string, unknown> = {
      model: this.model,
      messages: request.messages.map(toOpenAiMessage),
      temperature: request.temperature ?? 0.2,
      max_tokens: request.maxTokens ?? 1200,
      stream: false,
    };
    if (hasTools) {
      body.tools = request.tools!.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
      body.tool_choice = 'auto';
    }
    if (request.jsonResponse && !hasTools) {
      body.response_format = { type: 'json_object' };
    }
    const timeoutSignal = AbortSignal.timeout(request.timeoutMs);
    const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${c.LLM_API_KEY}`,
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (isAbort(error)) throw new LlmTimeoutError('Превышен таймаут вызова LLM');
      throw new LlmProviderError('Не удалось подключиться к AI-провайдеру', undefined, 'network', 'network');
    }
    if (!response.ok) {
      throw new LlmProviderError(
        `AI-провайдер вернул HTTP ${response.status}`,
        undefined,
        'http_error',
        'http',
        response.status,
      );
    }
    let data: DeepSeekResponse;
    try {
      data = (await response.json()) as DeepSeekResponse;
    } catch {
      throw new LlmProviderError('AI-провайдер вернул некорректный HTTP-ответ', undefined, 'invalid_response', 'response');
    }
    const choice = data.choices?.[0];
    const content = choice?.message?.content;
    return {
      content: typeof content === 'string' ? content : '',
      toolCalls: parseToolCalls(choice?.message?.tool_calls),
      usage: {
        prompt_tokens: numberOrZero(data.usage?.prompt_tokens),
        completion_tokens: numberOrZero(data.usage?.completion_tokens),
      },
      finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined,
    };
  }
}

function isAbort(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError' || error.name === 'AbortSignal')
  );
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
}
