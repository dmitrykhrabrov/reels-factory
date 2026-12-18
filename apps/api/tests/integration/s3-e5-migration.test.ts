import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client, Pool } from 'pg';
import { runMigrations } from '../../src/database/migrate';
import type { DatabaseService } from '../../src/database/database.service';
import type { AppConfigService } from '../../src/config';
import { loadConfig } from '../../src/config';
import type { ObjectStorage } from '../../src/storage/object-storage.port';
import type { BudgetService } from '../../src/ai/budget.service';
import type { RagEventsService } from '../../src/rag/rag-events.service';
import { FakeEmbeddingClient } from '../../src/ai/fake-embedding.client';
import { RagIndexService } from '../../src/rag/rag-index.service';
import { hasDatabase, testDatabaseUrl } from '../support/harness';

const skip = !hasDatabase;

/**
 * Проверяет безопасный путь 1536→768 на БД с существующими S2-чанками:
 * 0003 добавляет nullable embedding_e5/HNSW, 0004 сохраняет старую колонку,
 * пока не все чанки переиндексированы; reindex меняет только embedding-поля,
 * сохраняя chunk_id/текст/страницу/char-позиции; после — cutover удаляет старую
 * колонку. Чистая БД без документов покрыта migrations-additive.test.ts.
 */
test('e5 migration: существующие 1536-чанки, reindex 768 сохраняет chunk_id/текст/страницы, затем cutover', { skip }, async () => {
  const adminUrl = new URL(testDatabaseUrl());
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.toString() });
  const dbName = `reels_e5_migration_${randomUUID().slice(0, 8).toLowerCase()}`;
  const partialDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-mig-'));
  const fullDir = path.resolve(process.cwd(), 'drizzle');
  let pool: Pool | undefined;
  let created = false;

  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName}"`);
    created = true;
    const tempUrl = new URL(testDatabaseUrl());
    tempUrl.pathname = `/${dbName}`;
    const dbUrl = tempUrl.toString();

    // Частичная миграция 0000–0002 = S2-состояние с vector(1536), без e5.
    const journal = JSON.parse(fs.readFileSync(path.join(fullDir, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    const partialEntries = journal.entries.filter((entry) => entry.idx <= 2);
    fs.mkdirSync(path.join(partialDir, 'meta'), { recursive: true });
    fs.writeFileSync(
      path.join(partialDir, 'meta', '_journal.json'),
      JSON.stringify({ ...journal, entries: partialEntries }, null, 2),
      'utf8',
    );
    for (const entry of partialEntries) {
      fs.copyFileSync(path.join(fullDir, `${entry.tag}.sql`), path.join(partialDir, `${entry.tag}.sql`));
    }
    await runMigrations(dbUrl, partialDir);

    pool = new Pool({ connectionString: dbUrl, max: 2 });
    const profileId = randomUUID();
    const userId = randomUUID();
    const documentId = randomUUID();
    const versionId = randomUUID();
    const chunkId = randomUUID();
    await pool.query(`INSERT INTO profiles (id, name) VALUES ($1, 'migration')`, [profileId]);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, role, profile_id)
       VALUES ($1, 'migration@example.org', 'x', 'owner', $2)`,
      [userId, profileId],
    );
    await pool.query(
      `INSERT INTO rag_documents
         (id, profile_id, title, author, language, rights_basis, current_version, status,
          created_by, idempotency_key, request_hash)
       VALUES ($1, $2, 'Старый документ', 'author', 'ru', 'own', 'v1', 'indexed', $3, 'mig-doc-key', 'mig-doc-hash')`,
      [documentId, profileId, userId],
    );
    await pool.query(
      `INSERT INTO rag_document_versions
         (id, document_id, profile_id, version, file_name, mime, size, checksum, storage_key,
          status, created_by, idempotency_key, request_hash, indexed_at)
       VALUES ($1, $2, $3, 'v1', 'old.txt', 'text/plain', 1, 'old-checksum', 'rag/old.txt',
               'indexed', $4, 'mig-ver-key', 'mig-ver-hash', now())`,
      [versionId, documentId, profileId, userId],
    );
    await pool.query(
      `INSERT INTO rag_chunks
         (id, document_id, profile_id, version, page, char_start, char_end, chunk_index,
          text, embedding, embedding_model)
       VALUES ($1, $2, $3, 'v1', 2, 10, 30, 0, 'Сохранённый текст старого чанка', $4::vector, 'text-embedding-3-large')`,
      [chunkId, documentId, profileId, JSON.stringify(Array.from({ length: 1536 }, () => 0))],
    );

    // Полный набор миграций: 0003 (e5-колонка/HNSW), 0004 (cutover с проверкой), 0005.
    await runMigrations(dbUrl, fullDir);

    const column = async (name: string) =>
      (
        await pool!.query(
          `SELECT format_type(a.atttypid, a.atttypmod) AS type
             FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
            WHERE c.relname = 'rag_chunks' AND a.attname = $1 AND a.attnum > 0`,
          [name],
        )
      ).rows[0] as { type: string } | undefined;

    assert.equal((await column('embedding_e5'))?.type, 'vector(768)');
    assert.equal((await column('embedding'))?.type, 'vector(1536)', '0004 сохраняет старую колонку, пока e5 не заполнен');
    const indexesBefore = await pool.query(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'rag_chunks' AND indexname IN
         ('rag_chunks_embedding_hnsw','rag_chunks_embedding_e5_hnsw')
       ORDER BY indexname`,
    );
    assert.deepEqual(
      indexesBefore.rows.map((r: { indexname: string }) => r.indexname),
      ['rag_chunks_embedding_e5_hnsw', 'rag_chunks_embedding_hnsw'],
    );

    const before = await pool.query(
      `SELECT id, text, page, char_start, char_end, chunk_index, embedding_model
         FROM rag_chunks WHERE id = $1`,
      [chunkId],
    );
    assert.equal(before.rows[0].text, 'Сохранённый текст старого чанка');
    assert.equal(before.rows[0].page, 2);
    assert.equal(before.rows[0].char_start, 10);
    assert.equal(before.rows[0].char_end, 30);

    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: dbUrl,
      JWT_SECRET: 'x'.repeat(40),
      EMBEDDING_PROVIDER: 'fake',
      EMBEDDING_MODEL: 'intfloat/multilingual-e5-base',
      EMBEDDING_DIMENSIONS: '768',
      EMBEDDING_MAX_TOKENS: '512',
      EMBEDDING_QUERY_PREFIX: 'query: ',
      EMBEDDING_PASSAGE_PREFIX: 'passage: ',
      EMBEDDING_BATCH_SIZE: '8',
      FAKE_EMBEDDING_MODE: 'success',
      FAKE_EMBEDDING_DELAY_MS: '0',
    });
    const configService = { get: () => config } as unknown as AppConfigService;
    const database = { pool } as unknown as DatabaseService;
    const events = { append: async () => undefined } as unknown as RagEventsService;
    const service = new RagIndexService(
      configService,
      database,
      {} as ObjectStorage,
      new FakeEmbeddingClient(configService),
      { assertDailyBudget: async () => undefined } as unknown as BudgetService,
      events,
    );
    const reindexed = await service.reindexExistingEmbeddings(500);
    assert.equal(reindexed.chunks, 1);
    assert.equal(reindexed.documents, 1);
    assert.equal(reindexed.failed, 0);
    assert.equal(reindexed.remaining, 0);

    const after = await pool.query(
      `SELECT id, text, page, char_start, char_end, chunk_index, embedding_model,
              embedding_dimensions, embedding_truncated, (embedding_e5 IS NOT NULL) AS has_e5
         FROM rag_chunks WHERE id = $1`,
      [chunkId],
    );
    assert.equal(after.rows[0].id, chunkId, 'chunk_id сохранён');
    assert.equal(after.rows[0].text, before.rows[0].text, 'текст чанка сохранён');
    assert.equal(after.rows[0].page, before.rows[0].page, 'страница сохранена');
    assert.equal(after.rows[0].char_start, before.rows[0].char_start);
    assert.equal(after.rows[0].char_end, before.rows[0].char_end);
    assert.equal(after.rows[0].chunk_index, 0);
    assert.equal(after.rows[0].has_e5, true);
    assert.equal(after.rows[0].embedding_model, 'intfloat/multilingual-e5-base');
    assert.equal(after.rows[0].embedding_dimensions, 768);
    assert.equal(after.rows[0].embedding_truncated, false);
    const versionAfter = await pool.query(
      `SELECT embedding_model, embedding_dimensions FROM rag_document_versions WHERE id = $1`,
      [versionId],
    );
    assert.equal(versionAfter.rows[0].embedding_model, 'intfloat/multilingual-e5-base');
    assert.equal(versionAfter.rows[0].embedding_dimensions, 768);

    // Повторный cutover после переиндексации удаляет старую колонку/индекс.
    const cutoverSql = fs.readFileSync(path.join(fullDir, '0004_rag_e5_cutover.sql'), 'utf8');
    await pool.query(cutoverSql);
    assert.equal((await column('embedding'))?.type, undefined);
    const indexesAfter = await pool.query(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'rag_chunks' AND indexname = 'rag_chunks_embedding_hnsw'`,
    );
    assert.equal(indexesAfter.rows.length, 0);
    assert.equal((await column('embedding_e5'))?.type, 'vector(768)');
    const hnsw = await pool.query(
      `SELECT indexdef FROM pg_indexes WHERE indexname = 'rag_chunks_embedding_e5_hnsw'`,
    );
    assert.match(hnsw.rows[0].indexdef, /USING hnsw/);
    assert.match(hnsw.rows[0].indexdef, /vector_cosine_ops/);
  } finally {
    if (pool) await pool.end().catch(() => undefined);
    fs.rmSync(partialDir, { recursive: true, force: true });
    if (created) {
      await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => undefined);
    }
    await admin.end().catch(() => undefined);
  }
});
