/**
 * Порт эмбеддингов (TZ Sprint 2 §5.2): OpenAI text-embedding-3-large, 1536,
 * в тестах/локально — deterministic fake. Ключ только из env, в логи не попадает.
 */
export interface EmbeddingResult {
  vectors: number[][];
  /** Суммарные токены всех батчей; стоимость считается по цене из env. */
  tokens: number;
  /** Число HTTP-запросов/батчей (для событий). */
  batches: number;
}

export interface EmbedOptions {
  signal?: AbortSignal;
  /** Вызывается перед каждым HTTP-запросом (включая ретраи): проверка бюджета до вызова. */
  beforeRequest?: () => Promise<void>;
}

export interface EmbeddingClient {
  readonly provider: string;
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[], options?: EmbedOptions): Promise<EmbeddingResult>;
  estimateCostUsd(tokens: number): number;
}

export class EmbeddingError extends Error {
  readonly code = 'RAG_EMBEDDING_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'EmbeddingError';
  }
}

export class EmbeddingTimeoutError extends EmbeddingError {
  constructor(message = 'Превышен таймаут эмбеддингов') {
    super(message);
    this.name = 'EmbeddingTimeoutError';
  }
}

export const EMBEDDING_CLIENT = Symbol('EMBEDDING_CLIENT');

export function assertVectorDimensions(vectors: number[][], dimensions: number): void {
  for (const vector of vectors) {
    if (!Array.isArray(vector) || vector.length !== dimensions) {
      throw new EmbeddingError(`Эмбеддинг неверной размерности: ожидается ${dimensions}`);
    }
    for (const value of vector) {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new EmbeddingError('Эмбеддинг содержит некорректное значение');
      }
    }
  }
}
