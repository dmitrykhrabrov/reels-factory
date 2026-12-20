import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createRuntime,
  hasDatabase,
  http,
  httpMultipart,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
} from '../support/harness';
import {
  PDF_MIME,
  SAMPLE_RAG_TEXT,
  buildUploadForm,
  makePdf,
  waitForDocument,
} from '../support/rag-fixtures';

const skip = !hasDatabase;

test('F-15 attachments: загрузка статьи из чата и вложения сообщения — только owner; author 403; citations по вложению', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'success' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  const authorToken = await login(app, TEST_AUTHOR);
  const uploadOptions = {
    fileName: 'chat-attachment.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    title: 'Статья из чата',
    version: 'chat-1',
  };

  // author не может загрузить статью из чата.
  const authorUpload = await httpMultipart(app, {
    url: '/v1/assistant/attachments',
    token: authorToken,
    idempotencyKey: randomUUID(),
    form: buildUploadForm(uploadOptions),
  });
  assert.equal(authorUpload.status, 403, JSON.stringify(authorUpload.body));
  assert.equal(authorUpload.body.error.code, 'FORBIDDEN');

  // owner загружает статью в библиотеку из чата.
  const ownerUpload = await httpMultipart(app, {
    url: '/v1/assistant/attachments',
    token: ownerToken,
    idempotencyKey: randomUUID(),
    form: buildUploadForm(uploadOptions),
  });
  assert.equal(ownerUpload.status, 202, JSON.stringify(ownerUpload.body));
  const documentId = ownerUpload.body.document_id as string;
  assert.ok(documentId);
  await waitForDocument(app, ownerToken, documentId, ['indexed']);

  // author не может приложить документ к сообщению.
  const authorChat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: authorToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Что говорится в привязанности?', attachments: [documentId] },
  });
  assert.equal(authorChat.status, 403, JSON.stringify(authorChat.body));
  assert.equal(authorChat.body.error.code, 'FORBIDDEN');

  // owner прикладывает статью: поиск ограничен вложением, citations проверяемые.
  const ownerChat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: ownerToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Что говорится в привязанности?', attachments: [documentId] },
  });
  assert.equal(ownerChat.status, 200, JSON.stringify(ownerChat.body));
  assert.equal(ownerChat.body.reply.grounding, 'documents');
  assert.ok(ownerChat.body.reply.citations.length >= 1);
  assert.ok(
    ownerChat.body.reply.citations.every((citation: any) => citation.document_id === documentId),
  );
  const searchCall = ownerChat.body.tool_calls.find((call: any) => call.tool_name === 'knowledge.search');
  assert.ok(searchCall && searchCall.status === 'succeeded');
  assert.deepEqual(searchCall.args.document_ids, [documentId]);
});
