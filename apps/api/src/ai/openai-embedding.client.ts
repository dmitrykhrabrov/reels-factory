import { AppConfigService } from '../config';
import {
  EmbeddingError,
  EmbeddingTimeoutError,
  assertVectorDimensions,
  type EmbedOptions,
  type EmbeddingClient,
  type EmbeddingResult,
} from './embedding.port';

class RetryableEmbeddingError extends EmbeddingError {}

interface OpenAiEmbeddingResponse {
  data?: Array<{ embedding?: unknown; index?: unknown }>;
  usage?: { prompt_tokens?: unknown };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new EmbeddingTimeoutError());
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = (): void => {
      cleanup();
      reject(new EmbeddingTimeoutError());
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbort(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError' || error.name === 'AbortSignal')
  );
}

/**
 * OpenAI embeddings: POST {base}/embeddings, модель/размерность из env.
 * Ключ (OPENAI_API_KEY) читается только здесь и не логируется/не возвращается.
 * Батчи, таймаут, ретраи с backoff; размерность ответа проверяется (1536).
 */
export class OpenAiEmbeddingClient implements EmbeddingClient {
  readonly provider = 'openai';
  readonly model: string;
  readonly dimensions: number;

  constructor(private readonly config: AppConfigService) {
    const c = config.get();
    this.model = c.OPENAI_EMBEDDING_MODEL;
    this.dimensions = c.OPENAI_EMBEDDING_DIMENSIONS;
  }

  estimateCostUsd(tokens: number): number {
    return (tokens * this.config.get().OPENAI_EMBEDDING_PRICE_PER_1M_TOKENS_USD) / 1_000_000;
  }

  async embed(texts: string[], options: EmbedOptions = {}): Promise<EmbeddingResult> {
    const c = this.config.get();
    if (!c.OPENAI_API_KEY) {
      throw new EmbeddingError('OPENAI_API_KEY не задан');
    }
    if (texts.length === 0) return { vectors: [], tokens: 0, batches: 0 };
    const batchSize = c.OPENAI_EMBEDDING_BATCH_SIZE;
    const vectors: number[][] = [];
    let tokens = 0;
    let batches = 0;
    for (let start = 0; start < texts.length; start += batchSize) {
      const batch = texts.slice(start, start + batchSize);
      const result = await this.requestWithRetries(batch, options);
      vectors.push(...result.vectors);
      tokens += result.tokens;
      batches += 1;
    }
    assertVectorDimensions(vectors, this.dimensions);
    return { vectors, tokens, batches };
  }

  private async requestWithRetries(
    batch: string[],
    options: EmbedOptions,
  ): Promise<{ vectors: number[][]; tokens: number }> {
    const c = this.config.get();
    let lastError: unknown;
    for (let attempt = 0; attempt <= c.OPENAI_EMBEDDING_MAX_RETRIES; attempt++) {
      // Бюджет проверяется до каждого запроса, включая ретраи.
      await options.beforeRequest?.();
      try {
        return await this.requestBatch(batch, options.signal);
      } catch (error) {
        lastError = error;
        const retryable = error instanceof RetryableEmbeddingError || error instanceof EmbeddingTimeoutError;
        if (!retryable || attempt >= c.OPENAI_EMBEDDING_MAX_RETRIES) break;
        const backoff = c.OPENAI_EMBEDDING_RETRY_BASE_MS * 2 ** attempt;
        if (backoff > 0) await sleep(backoff, options.signal);
      }
    }
    if (lastError instanceof EmbeddingError) {
      if (lastError instanceof RetryableEmbeddingError) throw new EmbeddingError(lastError.message);
      throw lastError;
    }
    throw new EmbeddingError('Ошибка провайдера эмбеддингов');
  }

  private async requestBatch(
    batch: string[],
    signal?: AbortSignal,
  ): Promise<{ vectors: number[][]; tokens: number }> {
    const c = this.config.get();
    const url = `${c.OPENAI_BASE_URL.replace(/\/+$/, '')}/embeddings`;
    const timeoutSignal = AbortSignal.timeout(c.OPENAI_EMBEDDING_TIMEOUT_MS);
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${c.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: this.model,
          input: batch,
          dimensions: this.dimensions,
          encoding_format: 'float',
        }),
        signal: combined,
      });
    } catch (error) {
      if (isAbort(error)) throw new EmbeddingTimeoutError();
      throw new RetryableEmbeddingError('Не удалось подключиться к OpenAI embeddings');
    }
    if (!response.ok) {
      // Тело ответа не логируем и не возвращаем: там могут быть детали аккаунта.
      if (response.status === 429 || response.status >= 500) {
        throw new RetryableEmbeddingError(`OpenAI embeddings вернул HTTP ${response.status}`);
      }
      throw new EmbeddingError(`OpenAI embeddings вернул HTTP ${response.status}`);
    }
    let data: OpenAiEmbeddingResponse;
    try {
      data = (await response.json()) as OpenAiEmbeddingResponse;
    } catch {
      throw new EmbeddingError('OpenAI embeddings вернул некорректный ответ');
    }
    const entries = Array.isArray(data.data) ? data.data : [];
    if (entries.length !== batch.length) {
      throw new EmbeddingError('OpenAI embeddings вернул неполный ответ');
    }
    const sorted = [...entries].sort((a, b) => {
      const ai = typeof a.index === 'number' ? a.index : 0;
      const bi = typeof b.index === 'number' ? b.index : 0;
      return ai - bi;
    });
    const vectors = sorted.map((entry) => entry.embedding);
    if (!vectors.every((v): v is number[] => Array.isArray(v))) {
      throw new EmbeddingError('OpenAI embeddings вернул некорректные векторы');
    }
    assertVectorDimensions(vectors, this.dimensions);
    const promptTokens = data.usage?.prompt_tokens;
    const tokens = typeof promptTokens === 'number' && Number.isFinite(promptTokens) && promptTokens >= 0 ? Math.round(promptTokens) : 0;
    return { vectors, tokens };
  }
}
