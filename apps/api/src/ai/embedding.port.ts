/**
 * Порт эмбеддингов. S2-amendment 2026-12-18: production — локальная ONNX
 * intfloat/multilingual-e5-base (768); fake — только тесты/локально. Внешняя
 * стоимость локальных embeddings = 0, но токены/вызовы/latency/ошибки учитываются.
 */
export interface EmbeddingResult {
  vectors: number[][];
  /** Суммарные токены всех батчей (включая префикс/спецтокены). */
  tokens: number;
  /** Число батчей (для событий). */
  batches: number;
}

export type EmbedPurpose = 'query' | 'passage';

export interface EmbedOptions {
  signal?: AbortSignal;
  /** query: — для поисковых запросов, passage: — для документов/чанков (e5). */
  purpose?: EmbedPurpose;
  /** Вызывается перед каждым вызовом (включая ретраи): проверка бюджета до вызова. */
  beforeRequest?: () => Promise<void>;
}

export interface EmbeddingReadiness {
  ok: boolean;
  provider: string;
  model: string;
  dimensions: number;
  revision: string | null;
  path: string | null;
  checksum: string | null;
  error?: string;
}

export interface EmbeddingClient {
  readonly provider: string;
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[], options?: EmbedOptions): Promise<EmbeddingResult>;
  estimateCostUsd(tokens: number): number;
  /** Оценка числа токенов входа (для token-aware chunking/truncation). */
  countTokens?(text: string, purpose?: EmbedPurpose): number;
  /** Готовность провайдера (для readiness): локальная модель загружена/размерность/версия. */
  readiness?(): Promise<EmbeddingReadiness>;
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
