import { AppConfigService } from '../config';
import {
  LlmProviderError,
  LlmTimeoutError,
  type LlmClient,
  type LlmRequest,
  type LlmResult,
} from './llm.port';

interface DeepSeekResponse {
  choices?: Array<{ message?: { content?: unknown } }>;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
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
      throw new LlmProviderError('LLM_API_KEY не задан');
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
      throw new LlmProviderError('Не удалось подключиться к AI-провайдеру');
    }

    if (!response.ok) {
      // Тело ответа провайдера не логируем и не отдаём клиенту: там могут быть детали аккаунта.
      throw new LlmProviderError(`AI-провайдер вернул HTTP ${response.status}`);
    }

    let data: DeepSeekResponse;
    try {
      data = (await response.json()) as DeepSeekResponse;
    } catch {
      throw new LlmProviderError('AI-провайдер вернул некорректный HTTP-ответ');
    }
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new LlmProviderError('AI-провайдер вернул пустой ответ');
    }
    const promptTokens = numberOrZero(data.usage?.prompt_tokens);
    const completionTokens = numberOrZero(data.usage?.completion_tokens);
    return {
      content,
      usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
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
