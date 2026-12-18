import { Injectable } from '@nestjs/common';
import type { Database, Tx } from '../database/database.service';
import { DatabaseService } from '../database/database.service';
import { ragDocumentEvents } from '../database/schema';
import { PrometheusService } from '../metrics/prometheus.service';

type RagEventInsert = typeof ragDocumentEvents.$inferInsert;

/** События RAG (rag.uploaded/indexed/search/chat/...): без текстов документов и секретов. */
@Injectable()
export class RagEventsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly prometheus: PrometheusService,
  ) {}

  async append(data: RagEventInsert, executor?: Database | Tx): Promise<void> {
    const db = executor ?? this.database.db;
    await db.insert(ragDocumentEvents).values(data);
    this.prometheus.recordRagEvent({
      event: data.event,
      status: data.status ?? null,
      errorCode: data.errorCode ?? null,
      embeddingTokens: data.embeddingTokens ?? null,
      costUsd: data.costUsd ?? null,
      latencyMs: data.latencyMs ?? null,
      payload: (data.payload as Record<string, unknown> | null) ?? null,
    });
  }
}
