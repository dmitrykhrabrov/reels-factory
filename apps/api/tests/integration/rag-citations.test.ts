import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  ASSISTANT_FALLBACK_MESSAGE,
  ASSISTANT_NOT_FOUND_ANSWER,
} from '@reels/contracts';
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

test('rag-citations: F-15 единый чат — валидные цитаты, fallback «не найдено», история своего thread и идемпотентность', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'success' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  const authorToken = await login(app, TEST_AUTHOR);
  const documentId = await indexSampleDoc(app, ownerToken);

  const key = randomUUID();
  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: ownerToken,
    headers: { 'idempotency-key': key },
    payload: { message: 'привязанности' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.reply.grounding, 'documents');
  assert.equal(chat.body.reply.fallback_message, null);
  assert.ok(chat.body.thread_id && chat.body.message_id && chat.body.trace_id);
  assert.ok(Array.isArray(chat.body.reply.citations) && chat.body.reply.citations.length >= 1);
  // F-15: содержательный вопрос по умолчанию (без слов «библиотека/документ») получает knowledge.search.
  assert.ok(
    chat.body.tool_calls.some((call: any) => call.tool_name === 'knowledge.search' && call.status === 'succeeded'),
    JSON.stringify(chat.body.tool_calls),
  );
  const citation = chat.body.reply.citations[0];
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

  // Реплей по тому же Idempotency-Key/сообщению — тот же ответ без нового turn.
  const replay = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: ownerToken,
    headers: { 'idempotency-key': key },
    payload: { message: 'привязанности' },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.message_id, chat.body.message_id);
  assert.equal(replay.body.thread_id, chat.body.thread_id);
  assert.deepEqual(replay.body.reply.citations, chat.body.reply.citations);

  // Вопрос вне корпуса: явный fallback без выдуманных цитат/фактов.
  const outside = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: ownerToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'футбол чемпионат мира гол' },
  });
  assert.equal(outside.status, 200, JSON.stringify(outside.body));
  assert.equal(outside.body.reply.grounding, 'none');
  assert.equal(outside.body.reply.fallback_message, ASSISTANT_FALLBACK_MESSAGE);
  assert.equal(outside.body.reply.answer, ASSISTANT_NOT_FOUND_ANSWER);
  assert.equal(outside.body.reply.no_answer_reason, 'not_found');
  assert.deepEqual(outside.body.reply.citations, []);

  // История своего thread; чужой пользователь — 404.
  const history = await http(app, {
    method: 'GET',
    url: `/v1/assistant/threads/${chat.body.thread_id}`,
    token: ownerToken,
  });
  assert.equal(history.status, 200);
  assert.ok(history.body.messages.length >= 2);
  const foreign = await http(app, {
    method: 'GET',
    url: `/v1/assistant/threads/${chat.body.thread_id}`,
    token: authorToken,
  });
  assert.equal(foreign.status, 404);
});

test('rag-citations: F-15 невалидная цитата модели не показывается как факт (fallback, событие, история)', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'success', FAKE_RAG_MODE: 'invalid_citation' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  await indexSampleDoc(app, ownerToken);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: ownerToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'привязанности' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.reply.grounding, 'none');
  assert.equal(chat.body.reply.fallback_message, ASSISTANT_FALLBACK_MESSAGE);
  assert.equal(chat.body.reply.no_answer_reason, 'not_found');
  assert.deepEqual(chat.body.reply.citations, []);
  // Ответ модели сохраняется, но помечен как ответ без опоры на документы.
  assert.equal(chat.body.reply.answer, 'Ответ по документу (ссылка на выдуманный фрагмент).');
  const events = await sqlRows<{ event: string }>(
    `SELECT event FROM job_events WHERE trace_id = $1 AND event = 'assistant.citation.invalid'`,
    [chat.body.trace_id],
  );
  assert.equal(events.length, 1);

  // История сохраняет backend-пометку fallback/grounding, а не только текст.
  const history = await http(app, {
    method: 'GET',
    url: `/v1/assistant/threads/${chat.body.thread_id}`,
    token: ownerToken,
  });
  assert.equal(history.status, 200, JSON.stringify(history.body));
  const assistantMessage = history.body.messages.find((message: any) => message.role === 'assistant');
  assert.ok(assistantMessage);
  assert.equal(assistantMessage.grounding, 'none');
  assert.equal(assistantMessage.fallback_message, ASSISTANT_FALLBACK_MESSAGE);
  assert.equal(assistantMessage.no_answer_reason, 'not_found');
  assert.deepEqual(assistantMessage.citations, []);
});
