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
 * Мешок токенов, хешированный в 768 измерений (e5-base), L2-нормализация:
 * одинаковые слова дают косинус > 0, несвязанные — около 0. Внешняя стоимость 0.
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
    this.model = c.EMBEDDING_MODEL;
    this.dimensions = c.EMBEDDING_DIMENSIONS;
  }

  /** Локальный/fake провайдер: внешняя стоимость = 0. */
  estimateCostUsd(_tokens: number): number {
    void _tokens;
    return 0;
  }

  countTokens(text: string, purpose?: 'query' | 'passage'): number {
    const c = this.config.get();
    const prefix = purpose === 'query' ? c.EMBEDDING_QUERY_PREFIX : purpose === 'passage' ? c.EMBEDDING_PASSAGE_PREFIX : '';
    return estimateTokens(`${prefix}${text}`) + 2;
  }

  async readiness(): Promise<{
    ok: boolean;
    provider: string;
    model: string;
    dimensions: number;
    revision: string | null;
    path: string | null;
    checksum: string | null;
    error?: string;
  }> {
    const c = this.config.get();
    const ok = !c.isProduction;
    return {
      ok,
      provider: this.provider,
      model: this.model,
      dimensions: this.dimensions,
      revision: c.EMBEDDING_MODEL_REVISION ?? null,
      path: null,
      checksum: null,
      ...(ok ? {} : { error: 'EMBEDDING_PROVIDER=fake запрещён в production' }),
    };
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
    const prefix =
      options.purpose === 'query'
        ? c.EMBEDDING_QUERY_PREFIX
        : options.purpose === 'passage'
          ? c.EMBEDDING_PASSAGE_PREFIX
          : '';
    const dimensions = mode === 'invalid_dimensions' ? 1024 : this.dimensions;
    const vectors = texts.map((text) => fakeEmbeddingVector(`${prefix}${text}`, dimensions));
    if (mode === 'invalid_dimensions') {
      // Провайдер вернул неверную размерность — backend обязан это отклонить.
      assertVectorDimensions(vectors, this.dimensions);
    }
    const tokens = texts.reduce((sum, text) => sum + estimateTokens(text), 0);
    return { vectors, tokens, batches: 1 };
  }
}
