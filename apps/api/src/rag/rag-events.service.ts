import { Injectable } from '@nestjs/common';
import type { Database, Tx } from '../database/database.service';
import { DatabaseService } from '../database/database.service';
import { ragDocumentEvents } from '../database/schema';

type RagEventInsert = typeof ragDocumentEvents.$inferInsert;

/** События RAG (rag.uploaded/indexed/search/chat/...): без текстов документов и секретов. */
@Injectable()
export class RagEventsService {
  constructor(private readonly database: DatabaseService) {}

  async append(data: RagEventInsert, executor?: Database | Tx): Promise<void> {
    const db = executor ?? this.database.db;
    await db.insert(ragDocumentEvents).values(data);
  }
}
