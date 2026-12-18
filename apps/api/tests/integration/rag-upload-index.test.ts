import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createRuntime,
  hasDatabase,
  http,
  httpRaw,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
} from '../support/harness';
import {
  DOCX_MIME,
  PDF_MIME,
  SAMPLE_RAG_TEXT,
  TXT_MIME,
  makeDocx,
  makePdf,
  makeTxt,
  sqlRows,
  uploadDocument,
  uploadVersion,
  waitForDocument,
} from '../support/rag-fixtures';

const skip = !hasDatabase;

test('rag-upload-index: PDF/DOCX/TXT → uploaded→indexed, чанки page/char, метаданные, идемпотентность', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  const authorToken = await login(app, TEST_AUTHOR);

  // Автор не управляет библиотекой.
  const forbidden = await uploadDocument(app, authorToken, randomUUID(), {
    fileName: 'author.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
  });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error.code, 'FORBIDDEN');

  // Без подтверждения прав/ПД — 400, файл не сохраняется.
  const noRights = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'norights.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    rightsConfirmed: 'false',
  });
  assert.equal(noRights.status, 400);
  assert.equal(noRights.body.error.code, 'RAG_RIGHTS_REQUIRED');
  const personal = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'personal.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    noPersonalData: 'false',
  });
  assert.equal(personal.status, 400);
  assert.equal(personal.body.error.code, 'RAG_PERSONAL_DATA_DENIED');
  assert.equal((await sqlRows(`SELECT id FROM rag_documents`)).length, 0);

  // Неверный MIME/тип — 415.
  const badType = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'fake.pdf',
    mime: TXT_MIME,
    buffer: makeTxt(SAMPLE_RAG_TEXT),
  });
  assert.equal(badType.status, 415);
  assert.equal(badType.body.error.code, 'RAG_UNSUPPORTED_TYPE');

  const pdfKey = randomUUID();
  const pdf = await uploadDocument(app, ownerToken, pdfKey, {
    fileName: 'teoriya.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    title: 'Теория привязанности',
    tags: ['психология', 'привязанность'],
    version: '1',
  });
  assert.equal(pdf.status, 202, JSON.stringify(pdf.body));
  assert.equal(pdf.body.status, 'uploaded');
  const pdfId = pdf.body.document_id as string;
  assert.ok(pdf.body.version === '1' && pdf.body.trace_id);

  // Идемпотентный реплей и конфликт payload с тем же ключом.
  const replay = await uploadDocument(app, ownerToken, pdfKey, {
    fileName: 'teoriya.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    title: 'Теория привязанности',
    tags: ['психология', 'привязанность'],
    version: '1',
  });
  assert.equal(replay.status, 202);
  assert.equal(replay.body.document_id, pdfId);
  const conflict = await uploadDocument(app, ownerToken, pdfKey, {
    fileName: 'teoriya.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    title: 'Другое название',
    tags: ['психология', 'привязанность'],
    version: '1',
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

  const indexedPdf = await waitForDocument(app, ownerToken, pdfId, ['indexed']);
  assert.equal(indexedPdf.version, '1');
  assert.equal(indexedPdf.page_count, 1);
  assert.equal(indexedPdf.title, 'Теория привязанности');
  assert.equal(indexedPdf.status, 'indexed');
  assert.deepEqual(indexedPdf.tags, ['психология', 'привязанность']);
  assert.equal(indexedPdf.versions.length, 1);
  assert.equal(indexedPdf.versions[0].embedding_model, 'intfloat/multilingual-e5-base');
  assert.equal(indexedPdf.versions[0].embedding_dimensions, 768);
  assert.ok(indexedPdf.file_name === 'teoriya.pdf');

  const chunks = await sqlRows<{
    page: number | null;
    char_start: number;
    char_end: number;
    chunk_index: number;
    embedding_model: string;
    storage_key: string;
  }>(
    `SELECT c.page, c.char_start, c.char_end, c.chunk_index, c.embedding_model, v.storage_key
       FROM rag_chunks c JOIN rag_document_versions v ON v.document_id = c.document_id AND v.version = c.version
      WHERE c.document_id = $1 ORDER BY c.chunk_index`,
    [pdfId],
  );
  assert.ok(chunks.length >= 1);
  assert.equal(chunks[0]!.page, 1);
  assert.equal(chunks[0]!.char_start, 0);
  assert.ok(chunks[0]!.char_end > chunks[0]!.char_start);
  assert.equal(chunks[0]!.embedding_model, 'intfloat/multilingual-e5-base');
  assert.ok(chunks[0]!.storage_key.startsWith('rag/'));

  // DOCX и TXT: page=null + char-позиции.
  const docx = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'doc.docx',
    mime: DOCX_MIME,
    buffer: makeDocx(SAMPLE_RAG_TEXT),
    version: '1',
  });
  assert.equal(docx.status, 202, JSON.stringify(docx.body));
  const docxIndexed = await waitForDocument(app, ownerToken, docx.body.document_id, ['indexed']);
  assert.equal(docxIndexed.page_count, null);
  const docxChunks = await sqlRows<{ page: number | null }>(
    `SELECT page FROM rag_chunks WHERE document_id = $1`,
    [docx.body.document_id],
  );
  assert.ok(docxChunks.length >= 1);
  assert.ok(docxChunks.every((c) => c.page === null));

  const txtKey = randomUUID();
  const txt = await uploadDocument(app, ownerToken, txtKey, {
    fileName: 'txt.txt',
    mime: TXT_MIME,
    buffer: makeTxt(SAMPLE_RAG_TEXT),
    version: '1',
  });
  assert.equal(txt.status, 202, JSON.stringify(txt.body));
  const txtId = txt.body.document_id as string;
  await waitForDocument(app, ownerToken, txtId, ['indexed']);

  // Новая версия: старая сохраняется, текущая становится новой, поиск — по текущей.
  const version2 = await uploadVersion(app, ownerToken, txtId, randomUUID(), {
    fileName: 'txt-v2.txt',
    mime: TXT_MIME,
    buffer: makeTxt(`${SAMPLE_RAG_TEXT} Новая версия документа.`),
    version: '2',
  });
  assert.equal(version2.status, 202, JSON.stringify(version2.body));
  assert.equal(version2.body.document_id, txtId);
  assert.equal(version2.body.version, '2');
  const afterV2 = await waitForDocument(app, ownerToken, txtId, ['indexed']);
  assert.equal(afterV2.current_version, '2');
  assert.equal(afterV2.versions.length, 2);
  assert.ok(afterV2.versions.some((v: any) => v.version === '1'));
  const chunkVersions = await sqlRows<{ version: string; count: string }>(
    `SELECT version, count(*)::text AS count FROM rag_chunks WHERE document_id = $1 GROUP BY version ORDER BY version`,
    [txtId],
  );
  assert.ok(chunkVersions.some((row) => row.version === '1'));
  assert.ok(chunkVersions.some((row) => row.version === '2'));

  // Автор читает метаданные/список, но не скачивает файл.
  const authorDoc = await http(app, { method: 'GET', url: `/v1/knowledge/documents/${pdfId}`, token: authorToken });
  assert.equal(authorDoc.status, 200);
  const authorList = await http(app, { method: 'GET', url: '/v1/knowledge/documents', token: authorToken });
  assert.equal(authorList.status, 200);
  assert.ok(authorList.body.items.length >= 3);
  const authorFile = await http(app, {
    method: 'GET',
    url: `/v1/knowledge/documents/${pdfId}/file`,
    token: authorToken,
  });
  assert.equal(authorFile.status, 403);
  const ownerFile = await httpRaw(app, {
    url: `/v1/knowledge/documents/${pdfId}/file`,
    token: ownerToken,
  });
  assert.equal(ownerFile.status, 200);
  assert.equal(ownerFile.body.subarray(0, 5).toString('latin1'), '%PDF-');

  // Документ без текста (скан/пустой) → failed RAG_NO_TEXT, не индексируется.
  const empty = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'empty.txt',
    mime: TXT_MIME,
    buffer: makeTxt('   \n\t  '),
    version: '1',
  });
  assert.equal(empty.status, 202, JSON.stringify(empty.body));
  const failed = await waitForDocument(app, ownerToken, empty.body.document_id, ['failed']);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error_code, 'RAG_NO_TEXT');
  const emptyChunks = await sqlRows(`SELECT id FROM rag_chunks WHERE document_id = $1`, [empty.body.document_id]);
  assert.equal(emptyChunks.length, 0);

  // Архив: идемпотентен, исключает из списка active-статусов и блокирует изменения.
  const archive = await http(app, {
    method: 'DELETE',
    url: `/v1/knowledge/documents/${docx.body.document_id}`,
    token: ownerToken,
  });
  assert.equal(archive.status, 200, JSON.stringify(archive.body));
  assert.equal(archive.body.status, 'archived');
  const archiveAgain = await http(app, {
    method: 'DELETE',
    url: `/v1/knowledge/documents/${docx.body.document_id}`,
    token: ownerToken,
  });
  assert.equal(archiveAgain.status, 200);
  const patchArchived = await http(app, {
    method: 'PATCH',
    url: `/v1/knowledge/documents/${docx.body.document_id}`,
    token: ownerToken,
    payload: { title: 'Нельзя' },
  });
  assert.equal(patchArchived.status, 409);
  const reindexArchived = await http(app, {
    method: 'POST',
    url: `/v1/knowledge/documents/${docx.body.document_id}/reindex`,
    token: ownerToken,
  });
  assert.equal(reindexArchived.status, 409);
});
