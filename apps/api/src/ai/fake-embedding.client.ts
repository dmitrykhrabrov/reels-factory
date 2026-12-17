import { AppConfigService } from '../config';
import {
  EmbeddingError,
  EmbeddingTimeoutError,
  assertVectorDimensions,
  type EmbedOptions,
  type EmbeddingClient,
  type EmbeddingResult,
} from './embedding.port';

/**
 * Deterministic fake-эмбеддинги (только тесты/локально; в production запрещены).
 * Мешок токенов, хешированный в 1536 измерений, L2-нормализация: одинаковые
 * слова дают косинус > 0, несвязанные — около 0. Это позволяет проверять
 * порог/поиск/цитаты без реального OpenAI-ключа.
 */
export function fakeEmbeddingVector(text: string, dimensions: number): number[] {
  const vector = new Array<number>(dimensions).fill(0);
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const index = (hash >>> 0) % dimensions;
    vector[index] = (vector[index] ?? 0) + 1;
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm);
  if (norm === 0) {
    vector[0] = 1;
    return vector;
  }
  return vector.map((value) => value / norm);
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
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

export class FakeEmbeddingClient implements EmbeddingClient {
  readonly provider = 'fake';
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
    const mode = c.FAKE_EMBEDDING_MODE;
    if (mode === 'error') {
      throw new EmbeddingError('Fake-эмбеддинги: ошибка провайдера (FAKE_EMBEDDING_MODE=error)');
    }
    await options.beforeRequest?.();
    if (mode === 'slow' || c.FAKE_EMBEDDING_DELAY_MS > 0) {
      await delay(mode === 'slow' ? Math.max(c.FAKE_EMBEDDING_DELAY_MS, 1) : c.FAKE_EMBEDDING_DELAY_MS, options.signal);
    }
    const dimensions = mode === 'invalid_dimensions' ? 1024 : this.dimensions;
    const vectors = texts.map((text) => fakeEmbeddingVector(text, dimensions));
    if (mode === 'invalid_dimensions') {
      // Провайдер вернул неверную размерность — backend обязан это отклонить.
      assertVectorDimensions(vectors, this.dimensions);
    }
    const tokens = texts.reduce((sum, text) => sum + estimateTokens(text), 0);
    return { vectors, tokens, batches: 1 };
  }
}
