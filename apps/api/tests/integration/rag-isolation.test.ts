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

test('rag-isolation: профиль/права/второй профиль, отзыв прав исключает из поиска, reindex блокируется', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  const authorToken = await login(app, TEST_AUTHOR);
  const me = await http(app, { method: 'GET', url: '/v1/me', token: ownerToken });
  const profile1 = me.body.profile_id as string;

  // Второй профиль и owner второго профиля — только в тестовой БД.
  const profile2 = randomUUID();
  const secondUserId = randomUUID();
  await sqlRows(`INSERT INTO profiles (id, name) VALUES ($1, $2)`, [profile2, 'Второй тестовый профиль']);
  // Единый assistant-чат читает профиль/шкалы; у тестового второго профиля копируем tone_settings.
  await sqlRows(
    `INSERT INTO tone_settings (profile_id, defaults, limits, scales)
     SELECT $1, defaults, limits, scales FROM tone_settings WHERE profile_id <> $1 LIMIT 1`,
    [profile2],
  );
  await sqlRows(
    `INSERT INTO users (id, email, password_hash, role, profile_id)
     SELECT $1, 'second@example.org', password_hash, 'owner', $2 FROM users WHERE email = $3`,
    [secondUserId, profile2, TEST_AUTHOR.email],
  );
  const secondToken = await login(app, { email: 'second@example.org', password: TEST_AUTHOR.password });

  const doc1 = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'profile1.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    version: '1',
  });
  assert.equal(doc1.status, 202, JSON.stringify(doc1.body));
  const document1 = doc1.body.document_id as string;
  await waitForDocument(app, ownerToken, document1, ['indexed']);

  const doc2 = await uploadDocument(app, secondToken, randomUUID(), {
    fileName: 'profile2.pdf',
    mime: PDF_MIME,
    buffer: makePdf(SAMPLE_RAG_TEXT),
    version: '1',
  });
  assert.equal(doc2.status, 202, JSON.stringify(doc2.body));
  const document2 = doc2.body.document_id as string;
  await waitForDocument(app, secondToken, document2, ['indexed']);

  // Чужой документ недоступен; поиск/чат не возвращают чужой профиль.
  const foreignDoc = await http(app, {
    method: 'GET',
    url: `/v1/knowledge/documents/${document2}`,
    token: ownerToken,
  });
  assert.equal(foreignDoc.status, 404);
  const list1 = await http(app, { method: 'GET', url: '/v1/knowledge/documents', token: ownerToken });
  assert.ok(list1.body.items.every((item: any) => item.id !== document2));
  const ownChat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: ownerToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'привязанности' },
  });
  assert.equal(ownChat.status, 200, JSON.stringify(ownChat.body));
  assert.equal(ownChat.body.reply.grounding, 'documents');
  assert.ok(ownChat.body.reply.citations.every((citation: any) => citation.document_id === document1));
  const secondChat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: secondToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'привязанности' },
  });
  assert.equal(secondChat.status, 200, JSON.stringify(secondChat.body));
  assert.equal(secondChat.body.reply.grounding, 'documents');
  assert.ok(secondChat.body.reply.citations.every((citation: any) => citation.document_id === document2));

  const foreignThread = await http(app, {
    method: 'GET',
    url: `/v1/assistant/threads/${ownChat.body.thread_id}`,
    token: secondToken,
  });
  assert.equal(foreignThread.status, 404);

  // author: чтение метаданных можно, управление — 403.
  const authorGet = await http(app, {
    method: 'GET',
    url: `/v1/knowledge/documents/${document1}`,
    token: authorToken,
  });
  assert.equal(authorGet.status, 200);
  for (const request of [
    { method: 'PATCH', url: `/v1/knowledge/documents/${document1}`, payload: { title: 'Нельзя' } },
    { method: 'POST', url: `/v1/knowledge/documents/${document1}/reindex` },
    { method: 'DELETE', url: `/v1/knowledge/documents/${document1}` },
  ] as const) {
    const result = await http(app, {
      method: request.method as 'GET' | 'POST',
      url: request.url,
      token: authorToken,
      ...('payload' in request ? { payload: request.payload } : {}),
    });
    assert.equal(result.status, 403, `${request.method} ${request.url}: ${JSON.stringify(result.body)}`);
    assert.equal(result.body.error.code, 'FORBIDDEN');
  }

  // profile_id в теле multipart не доверяется: документ остаётся в серверном профиле.
  const injected = await uploadDocument(app, ownerToken, randomUUID(), {
    fileName: 'injected.pdf',
    mime: PDF_MIME,
    buffer: makePdf(`${SAMPLE_RAG_TEXT} profile injection`),
    version: '1',
    extraFields: { profile_id: profile2, user_id: randomUUID(), role: 'author', status: 'indexed' },
  });
  assert.equal(injected.status, 202, JSON.stringify(injected.body));
  const injectedRows = await sqlRows<{ profile_id: string }>(
    `SELECT profile_id FROM rag_documents WHERE id = $1`,
    [injected.body.document_id],
  );
  assert.equal(injectedRows[0]!.profile_id, profile1);

  // Отзыв прав сразу исключает документ из поиска; reindex блокируется до восстановления.
  const revoke = await http(app, {
    method: 'PATCH',
    url: `/v1/knowledge/documents/${document1}`,
    token: ownerToken,
    payload: { rights_confirmed: false },
  });
  assert.equal(revoke.status, 200, JSON.stringify(revoke.body));
  assert.equal(revoke.body.rights_confirmed, false);
  const searchAfterRevoke = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: ownerToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'привязанности' },
  });
  assert.equal(searchAfterRevoke.status, 200, JSON.stringify(searchAfterRevoke.body));
  assert.ok(
    searchAfterRevoke.body.reply.citations.every((citation: any) => citation.document_id !== document1),
  );
  const blockedReindex = await http(app, {
    method: 'POST',
    url: `/v1/knowledge/documents/${document1}/reindex`,
    token: ownerToken,
  });
  // Права-флаги — 400 (TZ §7.2: 400 валидация/права-флаги), код RAG_RIGHTS_REQUIRED.
  assert.equal(blockedReindex.status, 400, JSON.stringify(blockedReindex.body));
  assert.equal(blockedReindex.body.error.code, 'RAG_RIGHTS_REQUIRED');

  const restore = await http(app, {
    method: 'PATCH',
    url: `/v1/knowledge/documents/${document1}`,
    token: ownerToken,
    payload: { rights_confirmed: true },
  });
  assert.equal(restore.status, 200);
  const reindex = await http(app, {
    method: 'POST',
    url: `/v1/knowledge/documents/${document1}/reindex`,
    token: ownerToken,
  });
  assert.equal(reindex.status, 202, JSON.stringify(reindex.body));
  await waitForDocument(app, ownerToken, document1, ['indexed']);
  const searchRestored = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: ownerToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'привязанности' },
  });
  assert.equal(searchRestored.status, 200, JSON.stringify(searchRestored.body));
  assert.ok(
    searchRestored.body.reply.citations.some((citation: any) => citation.document_id === document1),
  );
});
