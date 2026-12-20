import test from 'node:test';
import assert from 'node:assert/strict';
import { hasDatabase, resetDatabase } from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';

const skip = !hasDatabase;

test('migrations-additive: S2-таблицы/колонки/индексы аддитивны, F-15 удаляет RAG-чат-треды, parent_job_id nullable; S2-amendment: e5 vector(768)+HNSW', { skip }, async () => {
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
    'rag_index_outbox',
  ];
  for (const table of tables) {
    const rows = await sqlRows<{ reg: string | null }>(`SELECT to_regclass($1)::text AS reg`, [`public.${table}`]);
    assert.ok(rows[0]!.reg === table || rows[0]!.reg === `public.${table}`, `${table} должна существовать`);
  }

  // F-15: старые RAG-треды удалены миграцией 0010 (не архив/read-only).
  for (const table of ['rag_chat_threads', 'rag_chat_turns', 'rag_chat_messages']) {
    const rows = await sqlRows<{ reg: string | null }>(`SELECT to_regclass($1)::text AS reg`, [`public.${table}`]);
    assert.equal(rows[0]!.reg, null, `${table} должна быть удалена`);
  }
  const assistantMessageColumns = await sqlRows<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = 'assistant_messages' AND column_name IN ('grounding','fallback_message')
      ORDER BY column_name`,
  );
  assert.deepEqual(
    assistantMessageColumns.map((row) => row.column_name),
    ['fallback_message', 'grounding'],
    'F-15: история assistant хранит grounding/fallback_message',
  );

  // S2-amendment 2026-12-18: e5-base/768; старая embedding vector(1536) удалена
  // отдельной forward-миграцией 0004 на чистой БД (без RAG-чанков).
  const embeddingE5 = await sqlRows<{ type: string }>(
    `SELECT format_type(a.atttypid, a.atttypmod) AS type
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relname = 'rag_chunks' AND a.attname = 'embedding_e5' AND a.attnum > 0`,
  );
  assert.equal(embeddingE5[0]!.type, 'vector(768)');
  const oldEmbedding = await sqlRows<{ attname: string }>(
    `SELECT a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relname = 'rag_chunks' AND a.attname = 'embedding' AND a.attnum > 0`,
  );
  assert.equal(oldEmbedding.length, 0, 'старая колонка embedding vector(1536) удалена cutover-миграцией');

  const hnsw = await sqlRows<{ indexdef: string }>(
    `SELECT indexdef FROM pg_indexes WHERE indexname = 'rag_chunks_embedding_e5_hnsw'`,
  );
  assert.equal(hnsw.length, 1);
  assert.match(hnsw[0]!.indexdef, /USING hnsw/);
  assert.match(hnsw[0]!.indexdef, /vector_cosine_ops/);

  // S3/S3.5-таблицы аддитивны.
  for (const table of [
    'template_versions',
    'template_media',
    'music_tracks',
    'drafts',
    'draft_versions',
    'render_runs',
    'reviews',
    'exports',
    'monitoring_reports',
    'monitoring_alerts',
    'monitoring_deliveries',
    'monitoring_observer_runs',
  ]) {
    const rows = await sqlRows<{ reg: string | null }>(`SELECT to_regclass($1)::text AS reg`, [`public.${table}`]);
    assert.ok(rows[0]!.reg === table || rows[0]!.reg === `public.${table}`, `${table} должна существовать`);
  }

  // S3 review Idempotency-Key: аддитивные nullable-колонки + уникальный индекс.
  const reviewColumns = await sqlRows<{ column_name: string; is_nullable: string }>(
    `SELECT column_name, is_nullable FROM information_schema.columns
      WHERE table_name = 'reviews' AND column_name IN ('idempotency_key','request_hash')
      ORDER BY column_name`,
  );
  assert.deepEqual(
    reviewColumns.map((row) => `${row.column_name}:${row.is_nullable}`),
    ['idempotency_key:YES', 'request_hash:YES'],
  );
  const reviewIdemIndex = await sqlRows<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes WHERE indexname = 'reviews_decided_by_idempotency_uq'`,
  );
  assert.equal(reviewIdemIndex.length, 1);

  // F-18/A: аддитивные nullable-колонки repair/purpose/repair_round.
  const f18Columns = await sqlRows<{ table_name: string; column_name: string; is_nullable: string }>(
    `SELECT table_name, column_name, is_nullable FROM information_schema.columns
      WHERE (table_name = 'job_script_variants' AND column_name = 'repair')
         OR (table_name = 'ai_exchanges' AND column_name IN ('purpose','repair_round'))
      ORDER BY table_name, column_name`,
  );
  assert.deepEqual(
    f18Columns.map((row) => `${row.table_name}.${row.column_name}:${row.is_nullable}`),
    [
      'ai_exchanges.purpose:YES',
      'ai_exchanges.repair_round:YES',
      'job_script_variants.repair:YES',
    ],
  );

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
