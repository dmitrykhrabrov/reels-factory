import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq, lt } from 'drizzle-orm';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import {
  ragChunks,
  ragDocumentVersions,
  ragDocuments,
  type RagDocumentRow,
  type RagDocumentVersionRow,
} from '../database/schema';
import { BudgetExceededError, BudgetService } from '../ai/budget.service';
import { EMBEDDING_CLIENT, EmbeddingTimeoutError, type EmbeddingClient } from '../ai/embedding.port';
import { createLogger } from '../observability/logger';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.port';
import { chunkExtractedDocument, hasMeaningfulText, type ChunkDraft } from './chunking';
import { extractDocument } from './extract';
import { RagEventsService } from './rag-events.service';

export interface RagIndexTask {
  documentId: string;
  versionId: string;
  version: string;
  traceId: string;
  kind?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function round9(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

function kindByMime(mime: string): 'pdf' | 'docx' | 'txt' | null {
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (mime === 'text/plain') return 'txt';
  return null;
}

class IndexFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'IndexFailure';
  }
}

/**
 * Worker-индексация RAG: извлечение → чанки page/char → эмбеддинги батчами →
 * атомарная замена чанков версии. Идемпотентно по (document_id, version, chunk_index);
 * ретраи с backoff; после исчерпания — failed с устойчивым кодом.
 */
@Injectable()
export class RagIndexService {
  private readonly log = createLogger('rag-index');

  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(EMBEDDING_CLIENT) private readonly embeddings: EmbeddingClient,
    private readonly budget: BudgetService,
    private readonly events: RagEventsService,
  ) {}

  async processTask(task: RagIndexTask): Promise<void> {
    const c = this.config.get();
    const started = Date.now();
    const traceId = task.traceId;
    const versionRows = await this.database.db
      .select()
      .from(ragDocumentVersions)
      .where(eq(ragDocumentVersions.id, task.versionId))
      .limit(1);
    const version = versionRows[0];
    if (!version) return;
    const docRows = await this.database.db
      .select()
      .from(ragDocuments)
      .where(eq(ragDocuments.id, version.documentId))
      .limit(1);
    const doc = docRows[0];
    if (!doc) return;
    // Архивная/устаревшая версия не индексируется и не попадает в поиск.
    if (doc.status === 'archived') return;
    if (doc.currentVersion !== version.version) {
      await this.failVersion(doc, version, traceId, 'RAG_SUPERSEDED', started, 0, { superseded: true });
      return;
    }
    if (!doc.rightsConfirmed) {
      await this.failVersion(doc, version, traceId, 'RAG_RIGHTS_REQUIRED', started, 0);
      return;
    }
    if (!doc.noPersonalData) {
      await this.failVersion(doc, version, traceId, 'RAG_PERSONAL_DATA_DENIED', started, 0);
      return;
    }

    // Статус indexing + событие старта (одной транзакцией).
    const startedOk = await this.database.db.transaction(async (tx) => {
      const lockedDocRows = await tx.select().from(ragDocuments).where(eq(ragDocuments.id, doc.id)).for('update');
      const lockedDoc = lockedDocRows[0];
      if (!lockedDoc || lockedDoc.status === 'archived' || lockedDoc.currentVersion !== version.version) return false;
      await tx
        .update(ragDocumentVersions)
        .set({ status: 'indexing', errorCode: null, updatedAt: new Date() })
        .where(eq(ragDocumentVersions.id, version.id));
      await tx
        .update(ragDocuments)
        .set({ status: 'indexing', updatedAt: new Date() })
        .where(eq(ragDocuments.id, doc.id));
      await this.events.append(
        {
          traceId,
          documentId: doc.id,
          profileId: doc.profileId,
          version: version.version,
          event: 'rag.indexing.started',
          status: 'indexing',
          payload: { kind: task.kind ?? 'index' },
        },
        tx,
      );
      return true;
    });
    if (!startedOk) return;

    const kind = kindByMime(version.mime);
    if (!kind) {
      await this.failVersion(doc, version, traceId, 'RAG_EXTRACTION_FAILED', started, 0);
      return;
    }

    let lastErrorCode = 'RAG_EXTRACTION_FAILED';
    for (let attempt = 1; attempt <= c.RAG_INDEX_MAX_ATTEMPTS; attempt++) {
      try {
        let buffer: Buffer;
        try {
          buffer = await this.storage.getObject(version.storageKey);
        } catch {
          throw new IndexFailure('RAG_EXTRACTION_FAILED', 'Файл недоступен в хранилище', true);
        }
        let extracted;
        try {
          extracted = extractDocument(buffer, kind);
        } catch {
          throw new IndexFailure('RAG_EXTRACTION_FAILED', 'Не удалось извлечь текст документа');
        }
        if (extracted.pageCount !== null && extracted.pageCount > c.RAG_MAX_PAGES) {
          throw new IndexFailure('RAG_PAGE_LIMIT_EXCEEDED', 'Число страниц превышает RAG_MAX_PAGES');
        }
        if (!hasMeaningfulText(extracted)) {
          throw new IndexFailure('RAG_NO_TEXT', 'В документе нет текста (OCR не выполняется)', false);
        }
        const chunks = chunkExtractedDocument(extracted, c.RAG_CHUNK_SIZE_CHARS, c.RAG_CHUNK_OVERLAP_CHARS);
        if (chunks.length === 0) {
          throw new IndexFailure('RAG_NO_TEXT', 'В документе нет текста (OCR не выполняется)', false);
        }

        const embedded = await this.embedChunks(doc, version, chunks, traceId, attempt);
        await this.saveIndexed(doc, version, chunks, embedded, traceId, started, attempt, extracted.pageCount);
        this.log.info(
          { documentId: doc.id, version: version.version, chunks: chunks.length, attempts: attempt },
          'rag indexed',
        );
        return;
      } catch (error) {
        if (error instanceof BudgetExceededError) {
          await this.failVersion(doc, version, traceId, 'BUDGET_EXCEEDED', started, attempt);
          return;
        }
        if (error instanceof IndexFailure) {
          lastErrorCode = error.code;
          if (!error.retryable) {
            await this.failVersion(doc, version, traceId, error.code, started, attempt);
            return;
          }
        } else if (error instanceof EmbeddingTimeoutError) {
          lastErrorCode = 'RAG_TIMEOUT';
        } else {
          lastErrorCode = 'RAG_EMBEDDING_ERROR';
        }
        if (attempt < c.RAG_INDEX_MAX_ATTEMPTS) {
          await this.events.append({
            traceId,
            documentId: doc.id,
            profileId: doc.profileId,
            version: version.version,
            event: 'rag.retry.scheduled',
            status: 'retry',
            errorCode: lastErrorCode,
            payload: { attempt, next_attempt: attempt + 1 },
          });
          const backoff = Math.min(10_000, c.OPENAI_EMBEDDING_RETRY_BASE_MS * 2 ** (attempt - 1));
          if (backoff > 0) await sleep(backoff);
        }
      }
    }
    await this.failVersion(doc, version, traceId, lastErrorCode, started, c.RAG_INDEX_MAX_ATTEMPTS);
  }

  private async embedChunks(
    doc: RagDocumentRow,
    version: RagDocumentVersionRow,
    chunks: ChunkDraft[],
    traceId: string,
    attempt: number,
  ): Promise<{ vectors: number[][]; tokens: number; costUsd: number }> {
    const c = this.config.get();
    const batchSize = c.OPENAI_EMBEDDING_BATCH_SIZE;
    const vectors: number[][] = [];
    let tokens = 0;
    let costUsd = 0;
    for (let start = 0; start < chunks.length; start += batchSize) {
      const batch = chunks.slice(start, start + batchSize);
      const batchStarted = Date.now();
      const embedded = await this.embeddings.embed(
        batch.map((chunk) => chunk.text),
        {
          beforeRequest: async () => {
            await this.budget.assertDailyBudget();
          },
        },
      );
      if (embedded.vectors.length !== batch.length) {
        throw new IndexFailure('RAG_EMBEDDING_ERROR', 'Провайдер вернул неполный набор эмбеддингов', true);
      }
      const batchCost = round9(this.embeddings.estimateCostUsd(embedded.tokens));
      vectors.push(...embedded.vectors);
      tokens += embedded.tokens;
      costUsd = round9(costUsd + batchCost);
      // Стоимость/токены каждого батча/попытки — в событиях (для дневного бюджета и метрик).
      await this.events.append({
        traceId,
        documentId: doc.id,
        profileId: doc.profileId,
        version: version.version,
        event: 'rag.embedding.call',
        status: 'completed',
        embeddingTokens: embedded.tokens,
        costUsd: batchCost,
        latencyMs: Date.now() - batchStarted,
        payload: { batch_index: Math.floor(start / batchSize), batch_size: batch.length, attempt },
      });
    }
    return { vectors, tokens, costUsd };
  }

  private async saveIndexed(
    doc: RagDocumentRow,
    version: RagDocumentVersionRow,
    chunks: ChunkDraft[],
    embedded: { vectors: number[][]; tokens: number; costUsd: number },
    traceId: string,
    started: number,
    attempts: number,
    pageCount: number | null,
  ): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const lockedDocRows = await tx.select().from(ragDocuments).where(eq(ragDocuments.id, doc.id)).for('update');
      const lockedDoc = lockedDocRows[0];
      if (!lockedDoc || lockedDoc.status === 'archived' || lockedDoc.currentVersion !== version.version) {
        return;
      }
      const lockedVersionRows = await tx
        .select()
        .from(ragDocumentVersions)
        .where(eq(ragDocumentVersions.id, version.id))
        .for('update');
      const lockedVersion = lockedVersionRows[0];
      if (!lockedVersion || lockedVersion.status !== 'indexing') return;

      // Атомарная замена чанков версии: дублей при переиндексации/повторной доставке нет.
      await tx.delete(ragChunks).where(and(eq(ragChunks.documentId, doc.id), eq(ragChunks.version, version.version)));
      const values = chunks.map((chunk, index) => ({
        documentId: doc.id,
        profileId: doc.profileId,
        version: version.version,
        page: chunk.page,
        charStart: chunk.charStart,
        charEnd: chunk.charEnd,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        embedding: embedded.vectors[index]!,
        embeddingModel: this.embeddings.model,
      }));
      for (let i = 0; i < values.length; i += 100) {
        await tx.insert(ragChunks).values(values.slice(i, i + 100));
      }
      const now = new Date();
      await tx
        .update(ragDocumentVersions)
        .set({
          status: 'indexed',
          errorCode: null,
          pageCount,
          embeddingModel: this.embeddings.model,
          embeddingDimensions: this.embeddings.dimensions,
          embeddingTokens: lockedVersion.embeddingTokens + embedded.tokens,
          embeddingCostUsd: round9(lockedVersion.embeddingCostUsd + embedded.costUsd),
          indexedAt: now,
          updatedAt: now,
        })
        .where(eq(ragDocumentVersions.id, version.id));
      await tx.update(ragDocuments).set({ status: 'indexed', updatedAt: now }).where(eq(ragDocuments.id, doc.id));
      await this.events.append(
        {
          traceId,
          documentId: doc.id,
          profileId: doc.profileId,
          version: version.version,
          event: 'rag.indexed',
          status: 'indexed',
          latencyMs: Date.now() - started,
          payload: {
            chunks: chunks.length,
            page_count: pageCount,
            embedding_model: this.embeddings.model,
            attempts,
            indexed_at: now.toISOString(),
          },
        },
        tx,
      );
    });
  }

  private async failVersion(
    doc: RagDocumentRow,
    version: RagDocumentVersionRow,
    traceId: string,
    errorCode: string,
    started: number,
    attempts: number,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const docRows = await tx.select().from(ragDocuments).where(eq(ragDocuments.id, doc.id)).for('update');
      const lockedDoc = docRows[0];
      if (!lockedDoc) return;
      const versionRows = await tx
        .select()
        .from(ragDocumentVersions)
        .where(eq(ragDocumentVersions.id, version.id))
        .for('update');
      const lockedVersion = versionRows[0];
      if (!lockedVersion) return;
      const now = new Date();
      await tx
        .update(ragDocumentVersions)
        .set({ status: 'failed', errorCode, updatedAt: now })
        .where(eq(ragDocumentVersions.id, version.id));
      if (lockedDoc.currentVersion === version.version && lockedDoc.status !== 'archived') {
        await tx.update(ragDocuments).set({ status: 'failed', updatedAt: now }).where(eq(ragDocuments.id, doc.id));
      }
      await this.events.append(
        {
          traceId,
          documentId: doc.id,
          profileId: doc.profileId,
          version: version.version,
          event: 'rag.failed',
          status: 'failed',
          errorCode,
          latencyMs: Date.now() - started,
          payload: { attempts, ...extra },
        },
        tx,
      );
    });
  }

  /**
   * Восстановление зависшего indexing: версия/документ не остаются вечно в indexing.
   * После RAG_INDEX_TIMEOUT_MS без прогресса — failed RAG_TIMEOUT (повторная
   * индексация доступна owner-запросом).
   */
  async recoverStaleIndexing(): Promise<number> {
    const c = this.config.get();
    const cutoff = new Date(Date.now() - c.RAG_INDEX_TIMEOUT_MS);
    const stale = await this.database.db
      .select()
      .from(ragDocumentVersions)
      .where(and(eq(ragDocumentVersions.status, 'indexing'), lt(ragDocumentVersions.updatedAt, cutoff)));
    let count = 0;
    for (const version of stale) {
      const docRows = await this.database.db
        .select()
        .from(ragDocuments)
        .where(eq(ragDocuments.id, version.documentId))
        .limit(1);
      const doc = docRows[0];
      if (!doc) continue;
      await this.failVersion(doc, version, randomUUID(), 'RAG_TIMEOUT', Date.now(), 0, { reason: 'stale_indexing' });
      count += 1;
    }
    return count;
  }
}
