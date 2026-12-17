import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { RagIndexService } from '../../src/rag/rag-index.service';
import {
  createRuntime,
  hasDatabase,
  http,
  login,
  resetDatabase,
  TEST_OWNER,
} from '../support/harness';
import {
  PDF_MIME,
  SAMPLE_RAG_TEXT,
  TXT_MIME,
  makePdf,
  makeTxt,
  sqlRows,
  uploadDocument,
  waitForDocument,
} from '../support/rag-fixtures';

const skip = !hasDatabase;

test('rag-reindex-idempotent: reindex/повторная доставка/полная переиндексация без дублей чанков', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);

  const upload = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'reindex.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    version: '1',
  });
  assert.equal(upload.status, 202, JSON.stringify(upload.body));
  const documentId = upload.body.document_id as string;
  await waitForDocument(app, ownerToken, documentId, ['indexed']);

  const countChunks = async (): Promise<number> => {
    const rows = await sqlRows<{ count: string }>(`SELECT count(*) AS count FROM rag_chunks WHERE document_id = $1`, [
      documentId,
    ]);
    return Number(rows[0]!.count);
  };
  const before = await countChunks();
  assert.ok(before >= 1);

  // Переиндексация через API (повторный вызов во время indexing допустим как 409).
  const reindex = await http(app, {
    method: 'POST',
    url: `/v1/knowledge/documents/${documentId}/reindex`,
    token: ownerToken,
  });
  assert.equal(reindex.status, 202, JSON.stringify(reindex.body));
  assert.equal(reindex.body.status, 'indexing');
  const secondReindex = await http(app, {
    method: 'POST',
    url: `/v1/knowledge/documents/${documentId}/reindex`,
    token: ownerToken,
  });
  assert.ok([202, 409].includes(secondReindex.status), JSON.stringify(secondReindex.body));
  if (secondReindex.status === 409) assert.equal(secondReindex.body.error.code, 'RAG_INDEX_IN_PROGRESS');
  await waitForDocument(app, ownerToken, documentId, ['indexed']);
  assert.equal(await countChunks(), before);

  // Повторная доставка worker (идемпотентность по document_id+version+chunk_index).
  const versionRows = await sqlRows<{ id: string; version: string }>(
    `SELECT id, version FROM rag_document_versions WHERE document_id = $1 AND version = '1'`,
    [documentId],
  );
  const indexService = runtime.workerApp.get(RagIndexService);
  for (let i = 0; i < 2; i++) {
    await indexService.processTask({
      documentId,
      versionId: versionRows[0]!.id,
      version: versionRows[0]!.version,
      traceId: randomUUID(),
      kind: 'reindex',
    });
  }
  await waitForDocument(app, ownerToken, documentId, ['indexed']);
  assert.equal(await countChunks(), before);

  // Полная переиндексация.
  const full = await http(app, { method: 'POST', url: '/v1/knowledge/reindex', token: ownerToken });
  assert.equal(full.status, 202, JSON.stringify(full.body));
  assert.ok(Number(full.body.queued) >= 1);
  await waitForDocument(app, ownerToken, documentId, ['indexed']);
  assert.equal(await countChunks(), before);

  const duplicates = await sqlRows<{ count: string }>(
    `SELECT count(*) AS count FROM (
       SELECT document_id, version, chunk_index FROM rag_chunks WHERE document_id = $1
       GROUP BY document_id, version, chunk_index HAVING count(*) > 1
     ) d`,
    [documentId],
  );
  assert.equal(Number(duplicates[0]!.count), 0);
});

test('rag-reindex-idempotent: FAKE_EMBEDDING_MODE=error → failed RAG_EMBEDDING_ERROR, частичных чанков нет', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_EMBEDDING_MODE: 'error', RAG_INDEX_MAX_ATTEMPTS: '2' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);

  const upload = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'embed-error.txt',
    mime: TXT_MIME,
    buffer: makeTxt(SAMPLE_RAG_TEXT),
    version: '1',
  });
  assert.equal(upload.status, 202, JSON.stringify(upload.body));
  const documentId = upload.body.document_id as string;
  const failed = await waitForDocument(app, ownerToken, documentId, ['failed']);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error_code, 'RAG_EMBEDDING_ERROR');
  assert.equal(failed.versions[0].status, 'failed');
  const chunks = await sqlRows(`SELECT id FROM rag_chunks WHERE document_id = $1`, [documentId]);
  assert.equal(chunks.length, 0);
  const retries = await sqlRows<{ count: string }>(
    `SELECT count(*) AS count FROM rag_document_events WHERE document_id = $1 AND event = 'rag.retry.scheduled'`,
    [documentId],
  );
  assert.ok(Number(retries[0]!.count) >= 1);
});
