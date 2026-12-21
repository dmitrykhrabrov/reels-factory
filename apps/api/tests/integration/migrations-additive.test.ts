import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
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

  // Day 34 (TZ §2.10): миграция 0014 аддитивна — ai_response_cache создана,
  // PK cache_key, поля expires_at/last_used_at/hit_count/response jsonb, индексы,
  // без FK; старые таблицы S1–S3.5 не переписываются; повтор идемпотентен.
  const cacheTable = await sqlRows<{ reg: string | null }>(
    `SELECT to_regclass('public.ai_response_cache')::text AS reg`,
  );
  assert.ok(cacheTable[0]!.reg, 'ai_response_cache должна существовать');
  const cacheColumns = await sqlRows<{ column_name: string; data_type: string; is_nullable: string }>(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns
      WHERE table_name = 'ai_response_cache' ORDER BY column_name`,
  );
  const byName = new Map(cacheColumns.map((row) => [row.column_name, row]));
  for (const name of ['cache_key', 'provider', 'model', 'kind', 'stage', 'response', 'created_at', 'last_used_at', 'expires_at', 'hit_count']) {
    assert.ok(byName.has(name), `ai_response_cache.${name} существует`);
  }
  assert.equal(byName.get('response')!.data_type, 'jsonb');
  assert.equal(byName.get('expires_at')!.is_nullable, 'YES', 'expires_at NULL = не истекает');
  assert.equal(byName.get('hit_count')!.is_nullable, 'NO');
  const cachePk = await sqlRows<{ indexdef: string }>(
    `SELECT indexdef FROM pg_indexes WHERE tablename = 'ai_response_cache' AND indexname = 'ai_response_cache_pkey'`,
  );
  assert.match(cachePk[0]!.indexdef, /\(cache_key\)/);
  const cacheIdx = await sqlRows<{ indexname: string; indexdef: string }>(
    `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'ai_response_cache'`,
  );
  assert.ok(cacheIdx.some((row) => row.indexdef.includes('(expires_at)')), 'индекс по expires_at');
  assert.ok(cacheIdx.some((row) => row.indexdef.includes('(last_used_at)')), 'индекс по last_used_at');
  const cacheFks = await sqlRows<{ constraint_name: string }>(
    `SELECT constraint_name FROM information_schema.table_constraints
      WHERE table_name = 'ai_response_cache' AND constraint_type = 'FOREIGN KEY'`,
  );
  assert.equal(cacheFks.length, 0, 'кэш не имеет FK на jobs/users/ai_exchanges');

  // Повторное применение миграции идемпотентно (CREATE TABLE/INDEX IF NOT EXISTS).
  const migrationSql = fs.readFileSync(path.resolve(process.cwd(), 'drizzle/0014_ai_response_cache.sql'), 'utf8');
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
  try {
    await pool.query(migrationSql.replace(/--> statement-breakpoint/g, ''));
    await pool.query(migrationSql.replace(/--> statement-breakpoint/g, ''));
    const reg = await pool.query(`SELECT to_regclass('public.ai_response_cache')::text AS reg`);
    assert.ok(reg.rows[0]!.reg, 'ai_response_cache на месте после повторного применения');
  } finally {
    await pool.end();
  }
  // S1–S3 таблицы на месте после 0014.
  for (const table of ['jobs', 'job_events', 'ai_exchanges', 'prompt_versions', 'templates', 'rag_documents']) {
    const rows = await sqlRows<{ reg: string | null }>(`SELECT to_regclass($1)::text AS reg`, [`public.${table}`]);
    assert.ok(rows[0]!.reg, `${table} на месте после 0014`);
  }
});
