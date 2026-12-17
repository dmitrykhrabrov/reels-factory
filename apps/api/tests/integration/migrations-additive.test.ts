import test from 'node:test';
import assert from 'node:assert/strict';
import { hasDatabase, resetDatabase } from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';

const skip = !hasDatabase;

test('migrations-additive: S2-таблицы/колонки/индексы аддитивны, parent_job_id nullable, vector(1536)+HNSW', { skip }, async () => {
  await resetDatabase();

  const parentColumn = await sqlRows<{ is_nullable: string; data_type: string }>(
    `SELECT is_nullable, data_type FROM information_schema.columns
      WHERE table_name = 'jobs' AND column_name = 'parent_job_id'`,
  );
  assert.equal(parentColumn.length, 1);
  assert.equal(parentColumn[0]!.is_nullable, 'YES');
  assert.equal(parentColumn[0]!.data_type, 'uuid');

  const tables = [
    'assistant_threads',
    'assistant_turns',
    'assistant_messages',
    'assistant_tool_calls',
    'assistant_pending_actions',
    'rag_documents',
    'rag_document_versions',
    'rag_chunks',
    'rag_document_events',
    'rag_chat_threads',
    'rag_chat_turns',
    'rag_chat_messages',
    'rag_index_outbox',
  ];
  for (const table of tables) {
    const rows = await sqlRows<{ reg: string | null }>(`SELECT to_regclass($1)::text AS reg`, [`public.${table}`]);
    assert.ok(rows[0]!.reg === table || rows[0]!.reg === `public.${table}`, `${table} должна существовать`);
  }

  const embedding = await sqlRows<{ type: string }>(
    `SELECT format_type(a.atttypid, a.atttypmod) AS type
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relname = 'rag_chunks' AND a.attname = 'embedding' AND a.attnum > 0`,
  );
  assert.equal(embedding[0]!.type, 'vector(1536)');

  const hnsw = await sqlRows<{ indexdef: string }>(
    `SELECT indexdef FROM pg_indexes WHERE indexname = 'rag_chunks_embedding_hnsw'`,
  );
  assert.equal(hnsw.length, 1);
  assert.match(hnsw[0]!.indexdef, /USING hnsw/);
  assert.match(hnsw[0]!.indexdef, /vector_cosine_ops/);

  // S1-поля/таблицы на месте (S2 не переписывает S1).
  const s1 = await sqlRows<{ reg: string | null }>(
    `SELECT to_regclass('public.job_events')::text AS reg`,
  );
  assert.ok(s1[0]!.reg);
  const s1Columns = await sqlRows<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = 'jobs' AND column_name IN ('trace_id','input','settings','prompt_versions','status')`,
  );
  assert.equal(s1Columns.length, 5);
});
