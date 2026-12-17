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
  uploadDocument,
  waitForDocument,
} from '../support/rag-fixtures';

const skip = !hasDatabase;

test('assistant-rag: knowledge.search в помощнике использует тот же поиск/контракт цитат, что RAG-чат', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'success' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  const authorToken = await login(app, TEST_AUTHOR);

  const upload = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'assistant-rag.pdf',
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
  assert.ok(Array.isArray(chat.body.reply.citations) && chat.body.reply.citations.length >= 1);
  assert.equal(chat.body.reply.no_answer_reason, null);
  assert.deepEqual(chat.body.pending_actions, []);
  const citation = chat.body.reply.citations[0];
  assert.equal(citation.document_id, upload.body.document_id);
  assert.ok(citation.chunk_id && citation.text.length > 0);
  assert.ok(citation.char_end > citation.char_start);

  // Тот же запрос через отдельный RAG-чат даёт тот же SearchService/контракт цитат.
  const ragChat = await http(app, {
    method: 'POST',
    url: '/v1/knowledge/chat',
    token: authorToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { question: 'привязанности' },
  });
  assert.equal(ragChat.status, 200, JSON.stringify(ragChat.body));
  assert.equal(ragChat.body.found, true);
  assert.equal(ragChat.body.citations[0].chunk_id, citation.chunk_id);
  assert.equal(ragChat.body.citations[0].document_id, citation.document_id);
});
