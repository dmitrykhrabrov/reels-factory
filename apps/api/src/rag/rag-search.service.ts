import { Inject, Injectable } from '@nestjs/common';
import type { Citation, SearchResult } from '@reels/contracts';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { BudgetExceededError, BudgetService } from '../ai/budget.service';
import { EMBEDDING_CLIENT, type EmbeddingClient } from '../ai/embedding.port';
import { RagEmbeddingError } from './rag-errors';
import { RagEventsService } from './rag-events.service';

export interface SearchOptions {
  topK?: number;
  documentIds?: string[];
  traceId: string;
  source: 'assistant' | 'rag_chat' | 'internal';
}

export interface SearchExecutionResult {
  found: boolean;
  results: SearchResult[];
  embeddingTokens: number;
  embeddingCostUsd: number;
  topK: number;
}

function round9(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

/**
 * Единый SearchService для knowledge.search, RAG-чата и помощника (TZ §5.3).
 * Эмбеддинг запроса → pgvector cosine top-k → фильтр профиля/текущей indexed-версии/
 * прав/ПД/не-архива → порог RAG_MIN_SCORE. Стоимость эмбеддинга пишется в события.
 */
@Injectable()
export class RagSearchService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    @Inject(EMBEDDING_CLIENT) private readonly embeddings: EmbeddingClient,
    private readonly budget: BudgetService,
    private readonly events: RagEventsService,
  ) {}

  async search(profileId: string, query: string, options: SearchOptions): Promise<SearchExecutionResult> {
    const c = this.config.get();
    const topK = Math.min(10, Math.max(1, options.topK ?? c.RAG_TOP_K));
    const documentIds = options.documentIds && options.documentIds.length > 0 ? options.documentIds : null;
    const started = Date.now();

    let tokens = 0;
    let costUsd = 0;
    try {
      const externalCost = this.embeddings.estimateCostUsd(1) > 0;
      const embedded = await this.embeddings.embed([query], {
        purpose: 'query',
        ...(externalCost
          ? {
              beforeRequest: async () => {
                await this.budget.assertDailyBudget();
              },
            }
          : {}),
      });
      tokens = embedded.tokens;
      costUsd = round9(this.embeddings.estimateCostUsd(tokens));
      const vector = embedded.vectors[0];
      if (!vector) throw new RagEmbeddingError('Эмбеддинг запроса не получен');
      const vectorLiteral = JSON.stringify(vector);

      const result = await this.database.pool.query(
        `SELECT c.id AS chunk_id,
                c.document_id,
                d.title AS document_title,
                c.version AS document_version,
                c.page,
                c.char_start,
                c.char_end,
                c.text,
                (1 - (c.embedding_e5 <=> $1::vector))::float8 AS score
           FROM rag_chunks c
           JOIN rag_documents d ON d.id = c.document_id
           JOIN rag_document_versions v
             ON v.document_id = d.id AND v.version = d.current_version
          WHERE d.profile_id = $2
            AND c.profile_id = $2
            AND d.status = 'indexed'
            AND d.rights_confirmed = true
            AND d.no_personal_data = true
            AND d.current_version = c.version
            AND v.status = 'indexed'
            AND c.embedding_model = $3
            AND c.embedding_e5 IS NOT NULL
            AND c.embedding_dimensions = $6
            AND ($4::uuid[] IS NULL OR c.document_id = ANY($4::uuid[]))
          ORDER BY c.embedding_e5 <=> $1::vector
          LIMIT $5`,
        [vectorLiteral, profileId, this.embeddings.model, documentIds, topK, this.embeddings.dimensions],
      );

      const rows = result.rows as Array<{
        chunk_id: string;
        document_id: string;
        document_title: string;
        document_version: string;
        page: number | null;
        char_start: number;
        char_end: number;
        text: string;
        score: number;
      }>;
      const results: SearchResult[] = rows
        .map((row) => ({
          document_id: row.document_id,
          document_title: row.document_title,
          document_version: row.document_version,
          chunk_id: row.chunk_id,
          page: row.page,
          char_start: Number(row.char_start),
          char_end: Number(row.char_end),
          text: row.text,
          score: Number(row.score),
        }))
        .filter((row) => row.score >= c.RAG_MIN_SCORE);

      const found = results.length > 0;
      await this.recordSearchEvent(options, profileId, {
        found,
        tokens,
        costUsd,
        started,
        topK,
        results: results.length,
      });
      return { found, results, embeddingTokens: tokens, embeddingCostUsd: costUsd, topK };
    } catch (error) {
      await this.recordSearchEvent(options, profileId, {
        found: false,
        tokens,
        costUsd,
        started,
        topK,
        results: 0,
        errorCode: error instanceof BudgetExceededError ? 'BUDGET_EXCEEDED' : 'RAG_EMBEDDING_ERROR',
      }).catch(() => undefined);
      throw error;
    }
  }

  private async recordSearchEvent(
    options: SearchOptions,
    profileId: string,
    info: {
      found: boolean;
      tokens: number;
      costUsd: number;
      started: number;
      topK: number;
      results: number;
      errorCode?: string;
    },
  ): Promise<void> {
    const latencyMs = Date.now() - info.started;
    await this.events.append({
      traceId: options.traceId,
      profileId,
      event: 'rag.search',
      status: info.errorCode ? 'failed' : 'completed',
      errorCode: info.errorCode ?? null,
      embeddingTokens: info.tokens,
      costUsd: info.costUsd,
      latencyMs,
      payload: {
        source: options.source,
        top_k: info.topK,
        results: info.results,
        found: info.found,
        document_filter: options.documentIds ? options.documentIds.length : 0,
      },
    });
    if (!info.errorCode && !info.found) {
      await this.events.append({
        traceId: options.traceId,
        profileId,
        event: 'rag.search.empty',
        status: 'empty',
        latencyMs,
        payload: { source: options.source, top_k: info.topK },
      });
    }
  }

  /**
   * Проверка цитат: id должен быть получен поиском в этом turn/запросе и
   * существовать в текущей indexed-версии документа своего профиля с правами.
   */
  async validateCitationIds(
    profileId: string,
    ids: string[],
    allowed: Map<string, SearchResult>,
  ): Promise<{ citations: Citation[]; invalid: string[] }> {
    const unique = [...new Set(ids)];
    const invalid = new Set<string>();
    const candidates: SearchResult[] = [];
    for (const id of unique) {
      const found = allowed.get(id);
      if (!found) {
        invalid.add(id);
        continue;
      }
      candidates.push(found);
    }
    if (candidates.length === 0) return { citations: [], invalid: [...invalid] };

    const result = await this.database.pool.query(
      `SELECT c.id AS chunk_id
         FROM rag_chunks c
         JOIN rag_documents d ON d.id = c.document_id
         JOIN rag_document_versions v
           ON v.document_id = d.id AND v.version = d.current_version
        WHERE c.id = ANY($1::uuid[])
          AND d.profile_id = $2
          AND d.status = 'indexed'
          AND d.rights_confirmed = true
          AND d.no_personal_data = true
          AND d.current_version = c.version
          AND v.status = 'indexed'`,
      [candidates.map((c) => c.chunk_id), profileId],
    );
    const existing = new Set((result.rows as Array<{ chunk_id: string }>).map((r) => r.chunk_id));
    const citations: Citation[] = [];
    for (const candidate of candidates) {
      if (!existing.has(candidate.chunk_id)) {
        invalid.add(candidate.chunk_id);
        continue;
      }
      citations.push(candidate);
    }
    return { citations, invalid: [...invalid] };
  }
}
