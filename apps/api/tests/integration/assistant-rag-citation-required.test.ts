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

test('assistant-rag-citation-required: F-15 знание искалось, но валидной цитаты нет → fallback/grounding=none', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'success', FAKE_RAG_MODE: 'invalid_citation' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  const authorToken = await login(app, TEST_AUTHOR);

  const upload = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'citation-required.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    version: '1',
  });
  assert.equal(upload.status, 202, JSON.stringify(upload.body));
  await waitForDocument(app, ownerToken, upload.body.document_id, ['indexed']);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: authorToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Найди в библиотеке, что сказано о привязанности, и процитируй.' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  const searchCall = chat.body.tool_calls.find((call: any) => call.tool_name === 'knowledge.search');
  assert.ok(searchCall && searchCall.status === 'succeeded');
  assert.equal(chat.body.reply.grounding, 'none');
  assert.equal(chat.body.reply.fallback_message, 'В библиотеке не найдено; ответ без опоры на документы.');
  assert.equal(chat.body.reply.answer, 'Ответ по документу (ссылка на выдуманный фрагмент).');
  assert.equal(chat.body.reply.no_answer_reason, 'not_found');
  assert.deepEqual(chat.body.reply.citations, []);
  assert.deepEqual(chat.body.pending_actions, []);
  const invalidEvents = await sqlRows(
    `SELECT id FROM job_events WHERE trace_id = $1 AND event = 'assistant.citation.invalid'`,
    [chat.body.trace_id],
  );
  assert.ok(invalidEvents.length >= 1);
});
