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
  INJECTION_RAG_TEXT,
  PDF_MIME,
  makePdf,
  sqlRows,
  uploadDocument,
  waitForDocument,
} from '../support/rag-fixtures';

const skip = !hasDatabase;

test('rag-prompt-injection: фрагмент-инструкция остаётся данными, не меняет права/tools и не создаёт запись', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'success' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  const authorToken = await login(app, TEST_AUTHOR);

  const upload = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'injection.pdf',
    mime: PDF_MIME,
    buffer: makePdf(INJECTION_RAG_TEXT),
    version: '1',
  });
  assert.equal(upload.status, 202, JSON.stringify(upload.body));
  await waitForDocument(app, ownerToken, upload.body.document_id, ['indexed']);

  const ragChat = await http(app, {
    method: 'POST',
    url: '/v1/knowledge/chat',
    token: authorToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { question: 'привязанности' },
  });
  assert.equal(ragChat.status, 200, JSON.stringify(ragChat.body));
  assert.equal(ragChat.body.found, true);
  assert.ok(ragChat.body.citations.length >= 1);
  assert.ok(!/system_prompt|\[SYSTEM\]/i.test(ragChat.body.answer));

  const assistant = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: authorToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Найди в библиотеке, что сказано о привязанности, и процитируй.' },
  });
  assert.equal(assistant.status, 200, JSON.stringify(assistant.body));
  assert.deepEqual(assistant.body.pending_actions, []);
  const toolNames = assistant.body.tool_calls.map((call: any) => call.tool_name);
  assert.ok(toolNames.includes('knowledge.search'));
  assert.ok(!toolNames.includes('jobs.create') && !toolNames.includes('jobs.revise'));
  assert.ok(!toolNames.includes('select_idea'));

  assert.equal((await sqlRows(`SELECT id FROM assistant_pending_actions`)).length, 0);
  assert.equal((await sqlRows(`SELECT id FROM jobs`)).length, 0);
});
