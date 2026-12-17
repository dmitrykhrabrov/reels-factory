import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createRuntime,
  hasDatabase,
  http,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
} from '../support/harness';
import {
  PDF_MIME,
  SAMPLE_RAG_TEXT,
  makePdf,
  sqlRows,
  uploadDocument,
  waitForDocument,
} from '../support/rag-fixtures';

const skip = !hasDatabase;

async function indexSampleDoc(app: any, ownerToken: string): Promise<string> {
  const upload = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'citations.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    version: '1',
  });
  assert.equal(upload.status, 202, JSON.stringify(upload.body));
  const id = upload.body.document_id as string;
  await waitForDocument(app, ownerToken, id, ['indexed']);
  return id;
}

test('rag-citations: валидные цитаты, «не найдено», история своего thread и идемпотентность', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  const authorToken = await login(app, TEST_AUTHOR);
  const documentId = await indexSampleDoc(app, ownerToken);

  const key = randomUUID();
  const chat = await http(app, {
    method: 'POST',
    url: '/v1/knowledge/chat',
    token: ownerToken,
    headers: { 'idempotency-key': key },
    payload: { question: 'привязанности' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.found, true);
  assert.ok(chat.body.thread_id && chat.body.message_id && chat.body.trace_id);
  assert.ok(Array.isArray(chat.body.citations) && chat.body.citations.length >= 1);
  const citation = chat.body.citations[0];
  assert.equal(citation.document_id, documentId);
  assert.equal(citation.document_version, '1');
  assert.ok(citation.chunk_id && citation.text.length > 0);
  assert.ok(citation.char_end > citation.char_start);
  assert.ok(citation.score >= 0.05);
  const chunkRows = await sqlRows<{ id: string }>(
    `SELECT c.id FROM rag_chunks c JOIN rag_documents d ON d.id = c.document_id
      WHERE c.id = $1 AND d.profile_id = (SELECT profile_id FROM rag_documents WHERE id = $2)
        AND d.current_version = c.version AND d.status = 'indexed'`,
    [citation.chunk_id, documentId],
  );
  assert.equal(chunkRows.length, 1);

  // Реплей по тому же Idempotency-Key/вопросу — тот же ответ без нового turn.
  const replay = await http(app, {
    method: 'POST',
    url: '/v1/knowledge/chat',
    token: ownerToken,
    headers: { 'idempotency-key': key },
    payload: { question: 'привязанности' },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.message_id, chat.body.message_id);
  assert.equal(replay.body.thread_id, chat.body.thread_id);
  assert.deepEqual(replay.body.citations, chat.body.citations);

  // Вопрос вне корпуса: found=false, без выдуманных цитат/фактов.
  const outside = await http(app, {
    method: 'POST',
    url: '/v1/knowledge/chat',
    token: ownerToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { question: 'футбол чемпионат мира гол' },
  });
  assert.equal(outside.status, 200, JSON.stringify(outside.body));
  assert.equal(outside.body.found, false);
  assert.equal(outside.body.answer, 'В библиотеке не найдено');
  assert.deepEqual(outside.body.citations, []);

  // История своего thread; чужой пользователь — 404.
  const history = await http(app, {
    method: 'GET',
    url: `/v1/knowledge/chat/threads/${chat.body.thread_id}`,
    token: ownerToken,
  });
  assert.equal(history.status, 200);
  assert.ok(history.body.messages.length >= 2);
  const foreign = await http(app, {
    method: 'GET',
    url: `/v1/knowledge/chat/threads/${chat.body.thread_id}`,
    token: authorToken,
  });
  assert.equal(foreign.status, 404);
});

test('rag-citations: невалидная цитата модели не показывается как факт (found=false, событие)', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_RAG_MODE: 'invalid_citation' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  await indexSampleDoc(app, ownerToken);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/knowledge/chat',
    token: ownerToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { question: 'привязанности' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.found, false);
  assert.equal(chat.body.answer, 'В библиотеке не найдено');
  assert.deepEqual(chat.body.citations, []);
  const events = await sqlRows<{ event: string }>(
    `SELECT event FROM rag_document_events WHERE trace_id = $1 AND event = 'rag.citation.invalid'`,
    [chat.body.trace_id],
  );
  assert.equal(events.length, 1);
  const notFound = await sqlRows(
    `SELECT id FROM rag_document_events WHERE trace_id = $1 AND event = 'rag.answer.not_found'`,
    [chat.body.trace_id],
  );
  assert.ok(notFound.length >= 1);
});
