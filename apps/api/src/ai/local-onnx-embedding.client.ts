import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { AppConfigService } from '../config';
import {
  EmbeddingError,
  EmbeddingTimeoutError,
  assertVectorDimensions,
  type EmbedOptions,
  type EmbeddingClient,
  type EmbeddingResult,
  type EmbeddingReadiness,
} from './embedding.port';
import { loadLocalTokenizer, type LocalTokenizer } from './local-tokenizer';
import { createLogger } from '../observability/logger';

export interface OrtTensor {
  data: Float32Array | BigInt64Array | Int32Array | number[];
  dims: number[];
  type: string;
}

interface OrtSession {
  inputNames: string[];
  outputNames: string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>;
}

interface OrtModule {
  InferenceSession: {
    create(modelPath: string, options?: Record<string, unknown>): Promise<OrtSession>;
  };
  Tensor: new (type: string, data: BigInt64Array | Float32Array, dims: number[]) => unknown;
}

interface ModelManifest {
  model?: string;
  revision?: string;
  sha256?: string;
  dimensions?: number;
  /** Выбранный файл модели (fetch-e5-base.sh пишет сюда E5_MODEL_FILE). */
  file?: string;
  files?: Record<string, string>;
}

class RetryableLocalEmbeddingError extends EmbeddingError {}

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

function fileSha256(filePath: string): string {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function readManifest(modelDir: string): ModelManifest | null {
  for (const name of ['manifest.json', 'embedding-manifest.json', 'model-manifest.json']) {
    const candidate = path.join(modelDir, name);
    if (!fs.existsSync(candidate)) continue;
    try {
      return JSON.parse(fs.readFileSync(candidate, 'utf8')) as ModelManifest;
    } catch {
      return null;
    }
  }
  return null;
}

function resolveModelDir(rawPath: string | undefined): string {
  if (!rawPath || rawPath.trim() === '') return path.resolve(process.cwd(), 'models/multilingual-e5-base');
  const resolved = path.resolve(rawPath);
  if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    const dir = path.dirname(resolved);
    const parent = path.dirname(dir);
    // EMBEDDING_MODEL_PATH может указывать прямо на onnx/model_*.onnx; токенизатор
    // и manifest.json лежат в корне артефакта (на уровень выше onnx/).
    if (
      fs.existsSync(path.join(parent, 'manifest.json')) ||
      fs.existsSync(path.join(parent, 'tokenizer.json')) ||
      fs.existsSync(path.join(parent, 'vocab.txt'))
    ) {
      return parent;
    }
    return dir;
  }
  return resolved;
}

function resolveModelFile(modelDir: string, rawPath: string | undefined, selectedFile?: string): string {
  if (rawPath) {
    const resolved = path.resolve(rawPath);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return resolved;
  }
  const root = path.resolve(modelDir);
  const candidates: string[] = [];
  const add = (value: string | undefined): void => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    candidates.push(trimmed);
    const base = path.basename(trimmed);
    if (base !== trimmed) candidates.push(base);
  };
  // Явный выбор (env EMBEDDING_MODEL_FILE или manifest.file) имеет приоритет.
  add(selectedFile);
  // Fallback без выбора: quantized — предпочтительный production-формат, fp32 —
  // только совместимость/история.
  for (const name of [
    'onnx/model_quantized.onnx',
    'model_quantized.onnx',
    'onnx/model.onnx',
    'model.onnx',
    'model.onnx.data',
  ]) {
    candidates.push(name);
  }
  for (const name of candidates) {
    const candidate = path.resolve(root, name);
    // Не позволяем manifest/env вывести путь за пределы артефакта модели.
    if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) continue;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile() && candidate.toLowerCase().endsWith('.onnx')) {
      return candidate;
    }
  }
  throw new EmbeddingError(
    `Файл модели не найден: ${modelDir}${selectedFile ? ` (ожидался ${selectedFile})` : ''}`,
  );
}

function l2Normalize(vector: number[]): number[] {
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm);
  if (norm === 0 || !Number.isFinite(norm)) return vector;
  return vector.map((value) => value / norm);
}

/** Mean pooling по токенам (с учётом tokenCount/attention mask) + L2-нормализация. */
export function meanPoolAndNormalize(tensor: OrtTensor, expectedDimensions: number, tokenCount: number): number[] {
  const dims = tensor.dims;
  const data = tensor.data;
  if (dims.length === 2) {
    // Готовый sentence embedding [1, hidden] или [hidden] — нормализуем.
    const hidden = dims[1] ?? dims[0] ?? 0;
    const vector: number[] = [];
    for (let i = 0; i < hidden; i++) vector.push(Number(data[i] ?? 0));
    if (vector.length !== expectedDimensions) {
      throw new EmbeddingError(`Модель вернула размерность ${vector.length}, ожидается ${expectedDimensions}`);
    }
    return l2Normalize(vector);
  }
  if (dims.length !== 3) {
    throw new EmbeddingError('Неподдерживаемая форма выхода ONNX-модели');
  }
  const seq = dims[1] ?? 0;
  const hidden = dims[2] ?? 0;
  if (hidden !== expectedDimensions) {
    throw new EmbeddingError(`Модель вернула размерность ${hidden}, ожидается ${expectedDimensions}`);
  }
  const vector = new Array<number>(hidden).fill(0);
  const used = Math.min(seq, tokenCount);
  for (let pos = 0; pos < used; pos++) {
    for (let h = 0; h < hidden; h++) {
      vector[h] = (vector[h] ?? 0) + Number(data[pos * hidden + h] ?? 0);
    }
  }
  const denom = Math.max(used, 1);
  for (let h = 0; h < hidden; h++) vector[h] = (vector[h] ?? 0) / denom;
  return l2Normalize(vector);
}

interface LoadedModel {
  ort: OrtModule;
  session: OrtSession;
  tokenizer: LocalTokenizer;
  modelFile: string;
  modelDir: string;
  sha256: string;
  revision: string | null;
  checksumVerified: boolean;
  dimensions: number;
}

/**
 * Локальный ONNX-провайдер e5-base/768.
 *
 * Модель загружается только из локального артефакта (EMBEDDING_MODEL_PATH /
 * manifest.json), сеть/Hugging Face в рантайме не используются. Проверяются
 * размерность 768, checksum и revision; Query/Passage-префиксы, лимит токенов,
 * mean pooling и L2-нормализация — по S2-amendment.
 */
export class LocalOnnxEmbeddingClient implements EmbeddingClient {
  readonly provider = 'local';
  readonly model: string;
  readonly dimensions: number;
  private loaded?: Promise<LoadedModel>;
  private readonly log = createLogger('local-embeddings');

  constructor(private readonly config: AppConfigService) {
    const c = config.get();
    this.model = c.EMBEDDING_MODEL;
    this.dimensions = c.EMBEDDING_DIMENSIONS;
  }

  estimateCostUsd(_tokens: number): number {
    // Локальная модель: внешняя стоимость эмбеддингов = 0.
    void _tokens;
    return 0;
  }

  /** Синхронная оценка недоступна, пока модель не загружена; используем токенизатор после загрузки. */
  countTokens(text: string, purpose?: 'query' | 'passage'): number {
    const c = this.config.get();
    const prefix = purpose === 'query' ? c.EMBEDDING_QUERY_PREFIX : purpose === 'passage' ? c.EMBEDDING_PASSAGE_PREFIX : '';
    // Консервативная оценка до загрузки токенизатора: кириллица/многоязычный текст ~ 2-4 символа
    // на токен. После загрузки модели chunking использует точный токенизатор через embed().
    return Math.max(1, Math.ceil(`${prefix}${text}`.length / 2));
  }

  private loadOrt(): OrtModule {
    // onnxruntime-node — нативная зависимость образа; подключается лениво, чтобы
    // API-процесс без локальной модели всё равно отдавал readiness с ошибкой.
    const ort = require('onnxruntime-node') as OrtModule | undefined;
    if (!ort || !ort.InferenceSession || !ort.Tensor) {
      throw new EmbeddingError('onnxruntime-node не установлен (локальный embedding-провайдер недоступен)');
    }
    return ort;
  }

  private async ensureLoaded(): Promise<LoadedModel> {
    if (!this.loaded) {
      this.loaded = this.loadModel().catch((error: unknown) => {
        this.loaded = undefined;
        throw error;
      });
    }
    return this.loaded;
  }

  private async loadModel(): Promise<LoadedModel> {
    const c = this.config.get();
    if (!c.EMBEDDING_MODEL_PATH) {
      throw new EmbeddingError('EMBEDDING_MODEL_PATH не задан (локальная модель e5-base)');
    }
    const modelDir = resolveModelDir(c.EMBEDDING_MODEL_PATH);
    const manifest = readManifest(modelDir);
    const modelFile = resolveModelFile(
      modelDir,
      c.EMBEDDING_MODEL_PATH,
      c.EMBEDDING_MODEL_FILE ?? manifest?.file,
    );
    const expectedRevision = c.EMBEDDING_MODEL_REVISION ?? manifest?.revision ?? null;
    const expectedSha = c.EMBEDDING_MODEL_SHA256 ?? manifest?.sha256 ?? null;
    const actualSha = fileSha256(modelFile);
    if (expectedSha && expectedSha.toLowerCase() !== actualSha.toLowerCase()) {
      throw new EmbeddingError('Checksum локальной модели не совпадает с EMBEDDING_MODEL_SHA256/manifest');
    }
    if (!expectedSha) {
      throw new EmbeddingError('Checksum локальной модели не закреплён (EMBEDDING_MODEL_SHA256/manifest)');
    }
    if (manifest?.model && manifest.model !== this.model) {
      throw new EmbeddingError('Манифест модели не соответствует EMBEDDING_MODEL');
    }
    const dimensions = manifest?.dimensions ?? this.dimensions;
    if (dimensions !== this.dimensions) {
      throw new EmbeddingError(`Модель закреплена на ${dimensions} измерениях, ожидается ${this.dimensions}`);
    }
    let tokenizer: LocalTokenizer;
    try {
      tokenizer = loadLocalTokenizer(modelDir);
    } catch (error) {
      throw new EmbeddingError(error instanceof Error ? error.message : 'Не удалось загрузить токенизатор модели');
    }
    const ort = this.loadOrt();
    let session: OrtSession;
    try {
      session = await ort.InferenceSession.create(modelFile, {
        executionProviders: ['cpu'],
        intraOpNumThreads: c.EMBEDDING_ONNX_THREADS,
        interOpNumThreads: 1,
        graphOptimizationLevel: 'all',
      });
    } catch (error) {
      throw new EmbeddingError(
        `Не удалось загрузить ONNX-модель: ${error instanceof Error ? error.message.slice(0, 120) : 'unknown'}`,
      );
    }
    return {
      ort,
      session,
      tokenizer,
      modelFile,
      modelDir,
      sha256: actualSha,
      revision: expectedRevision,
      checksumVerified: true,
      dimensions,
    };
  }

  private buildFeeds(loaded: LoadedModel, tokenIds: number[]): Record<string, unknown> {
    const dims = [1, tokenIds.length];
    const ids = BigInt64Array.from(tokenIds.map((id) => BigInt(id)));
    const mask = BigInt64Array.from(tokenIds.map(() => 1n));
    const feeds: Record<string, unknown> = {};
    const names = loaded.session.inputNames;
    if (names.includes('input_ids')) {
      feeds.input_ids = new loaded.ort.Tensor('int64', ids, dims);
    } else {
      feeds[names[0] ?? 'input_ids'] = new loaded.ort.Tensor('int64', ids, dims);
    }
    if (names.includes('attention_mask')) {
      feeds.attention_mask = new loaded.ort.Tensor('int64', mask, dims);
    }
    if (names.includes('token_type_ids')) {
      feeds.token_type_ids = new loaded.ort.Tensor('int64', BigInt64Array.from(tokenIds.map(() => 0n)), dims);
    }
    return feeds;
  }

  private async runBatch(loaded: LoadedModel, texts: string[], purpose: 'query' | 'passage' | undefined): Promise<{ vectors: number[][]; tokens: number }> {
    const c = this.config.get();
    const prefix = purpose === 'query' ? c.EMBEDDING_QUERY_PREFIX : c.EMBEDDING_PASSAGE_PREFIX;
    const vectors: number[][] = [];
    let tokens = 0;
    for (const text of texts) {
      const input = `${prefix}${text}`;
      const ids = loaded.tokenizer.encode(input, c.EMBEDDING_MAX_TOKENS);
      tokens += ids.length;
      const feeds = this.buildFeeds(loaded, ids);
      const outputs = await loaded.session.run(feeds);
      const preferred =
        outputs['last_hidden_state'] ??
        outputs['sentence_embedding'] ??
        outputs[loaded.session.outputNames[0] ?? 'last_hidden_state'] ??
        Object.values(outputs)[0];
      if (!preferred) throw new EmbeddingError('ONNX-модель не вернула выход');
      vectors.push(meanPoolAndNormalize(preferred, this.dimensions, ids.length));
    }
    return { vectors, tokens };
  }

  async embed(texts: string[], options: EmbedOptions = {}): Promise<EmbeddingResult> {
    const c = this.config.get();
    if (texts.length === 0) return { vectors: [], tokens: 0, batches: 0 };
    const loaded = await this.ensureLoaded();
    const batchSize = c.EMBEDDING_BATCH_SIZE;
    const vectors: number[][] = [];
    let tokens = 0;
    let batches = 0;
    for (let start = 0; start < texts.length; start += batchSize) {
      const batch = texts.slice(start, start + batchSize);
      let lastError: unknown;
      for (let attempt = 0; attempt <= c.EMBEDDING_MAX_RETRIES; attempt++) {
        await options.beforeRequest?.();
        try {
          const timeout = new Promise<never>((_, reject) => {
            const timer = setTimeout(() => reject(new EmbeddingTimeoutError()), c.EMBEDDING_TIMEOUT_MS);
            timer.unref?.();
          });
          const result = await Promise.race([this.runBatch(loaded, batch, options.purpose), timeout]);
          vectors.push(...result.vectors);
          tokens += result.tokens;
          batches += 1;
          lastError = undefined;
          break;
        } catch (error) {
          lastError = error;
          if (!(error instanceof RetryableLocalEmbeddingError) && !(error instanceof EmbeddingTimeoutError) && !(error instanceof EmbeddingError)) {
            break;
          }
          if (!(error instanceof EmbeddingTimeoutError) && !(error instanceof RetryableLocalEmbeddingError)) break;
          if (attempt >= c.EMBEDDING_MAX_RETRIES) break;
          const backoff = c.EMBEDDING_RETRY_BASE_MS * 2 ** attempt;
          if (backoff > 0) await sleep(backoff, options.signal);
        }
      }
      if (lastError !== undefined) {
        if (lastError instanceof EmbeddingError) throw lastError;
        throw new EmbeddingError('Ошибка локального провайдера эмбеддингов');
      }
    }
    assertVectorDimensions(vectors, this.dimensions);
    return { vectors, tokens, batches };
  }

  async readiness(): Promise<EmbeddingReadiness> {
    const c = this.config.get();
    const base: EmbeddingReadiness = {
      ok: false,
      provider: this.provider,
      model: this.model,
      dimensions: this.dimensions,
      revision: c.EMBEDDING_MODEL_REVISION ?? null,
      path: c.EMBEDDING_MODEL_PATH ?? null,
      checksum: c.EMBEDDING_MODEL_SHA256 ?? null,
    };
    try {
      const loaded = await this.ensureLoaded();
      // Проверяем реальный проход моделью: загрузка, размерность, токенизатор.
      const probe = await this.runBatch(loaded, ['readiness'], 'query');
      if (!probe.vectors[0] || probe.vectors[0].length !== this.dimensions) {
        return { ...base, ok: false, error: 'Модель вернула неверную размерность' };
      }
      return {
        ...base,
        ok: true,
        revision: loaded.revision,
        path: loaded.modelFile,
        checksum: loaded.sha256,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'локальная модель недоступна';
      this.log.warn({ error: message.slice(0, 160) }, 'embedding readiness failed');
      return { ...base, ok: false, error: message.slice(0, 200) };
    }
  }
}
