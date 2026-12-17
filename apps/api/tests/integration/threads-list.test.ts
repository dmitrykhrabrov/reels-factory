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
import { sqlRows } from '../support/rag-fixtures';

const skip = !hasDatabase;

async function createAssistantThread(app: any, token: string, message: string): Promise<string> {
  const response = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message },
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.thread_id as string;
}

async function createRagThread(app: any, token: string, question: string): Promise<string> {
  const response = await http(app, {
    method: 'POST',
    url: '/v1/knowledge/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { question },
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.thread_id as string;
}

test('threads-list: пустые списки, 401 без токена, 400 на некорректный курсор', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'clarify' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const authorToken = await login(app, TEST_AUTHOR);

  for (const url of ['/v1/assistant/threads', '/v1/knowledge/chat/threads']) {
    const empty = await http(app, { method: 'GET', url, token: authorToken });
    assert.equal(empty.status, 200, JSON.stringify(empty.body));
    assert.deepEqual(empty.body.items, []);
    assert.equal(empty.body.next_cursor, null);

    const unauthorized = await http(app, { method: 'GET', url });
    assert.equal(unauthorized.status, 401);
    assert.equal(unauthorized.body.error.code, 'UNAUTHORIZED');

    const badCursor = await http(app, { method: 'GET', url: `${url}?cursor=not-a-cursor`, token: authorToken });
    assert.equal(badCursor.status, 400);
    assert.equal(badCursor.body.error.code, 'VALIDATION_ERROR');
  }
});

test('threads-list: только свои thread\'ы, сортировка updated_at DESC, preview первого сообщения, курсор', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'clarify' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const authorToken = await login(app, TEST_AUTHOR);
  const ownerToken = await login(app, TEST_OWNER);

  const assistantIds: string[] = [];
  for (const message of ['Первый вопрос', 'Второй вопрос', 'Третий вопрос']) {
    assistantIds.push(await createAssistantThread(app, authorToken, message));
  }
  const ragIds: string[] = [];
  for (const question of ['Первый RAG вопрос', 'Второй RAG вопрос', 'Третий RAG вопрос']) {
    ragIds.push(await createRagThread(app, authorToken, question));
  }

  // Детерминированные updated_at для проверки сортировки/курсора.
  await sqlRows(`UPDATE assistant_threads SET updated_at = $1::timestamptz WHERE id = $2`, [
    '2026-12-01T10:00:00Z',
    assistantIds[0],
  ]);
  await sqlRows(`UPDATE assistant_threads SET updated_at = $1::timestamptz WHERE id = $2`, [
    '2026-12-01T11:00:00Z',
    assistantIds[1],
  ]);
  await sqlRows(`UPDATE assistant_threads SET updated_at = $1::timestamptz WHERE id = $2`, [
    '2026-12-01T12:00:00Z',
    assistantIds[2],
  ]);
  await sqlRows(`UPDATE rag_chat_threads SET updated_at = $1::timestamptz WHERE id = $2`, [
    '2026-12-01T10:30:00Z',
    ragIds[0],
  ]);
  await sqlRows(`UPDATE rag_chat_threads SET updated_at = $1::timestamptz WHERE id = $2`, [
    '2026-12-01T11:30:00Z',
    ragIds[1],
  ]);
  await sqlRows(`UPDATE rag_chat_threads SET updated_at = $1::timestamptz WHERE id = $2`, [
    '2026-12-01T12:30:00Z',
    ragIds[2],
  ]);

  // Assistant: порядок, preview, лимит и курсор без дублей/пропусков.
  const firstPage = await http(app, { method: 'GET', url: '/v1/assistant/threads?limit=2', token: authorToken });
  assert.equal(firstPage.status, 200, JSON.stringify(firstPage.body));
  assert.deepEqual(
    firstPage.body.items.map((item: any) => item.id),
    [assistantIds[2], assistantIds[1]],
  );
  assert.deepEqual(
    firstPage.body.items.map((item: any) => item.preview),
    ['Третий вопрос', 'Второй вопрос'],
  );
  assert.equal(firstPage.body.items[0].updated_at, '2026-12-01T12:00:00.000Z');
  assert.ok(firstPage.body.items.every((item: any) => item.created_at && item.updated_at));
  assert.ok(firstPage.body.next_cursor);

  const secondPage = await http(app, {
    method: 'GET',
    url: `/v1/assistant/threads?limit=2&cursor=${encodeURIComponent(firstPage.body.next_cursor)}`,
    token: authorToken,
  });
  assert.equal(secondPage.status, 200, JSON.stringify(secondPage.body));
  assert.deepEqual(
    secondPage.body.items.map((item: any) => item.id),
    [assistantIds[0]],
  );
  assert.equal(secondPage.body.items[0].preview, 'Первый вопрос');
  assert.equal(secondPage.body.next_cursor, null);

  // RAG-чат: свой список, те же поля/курсор.
  const ragFirst = await http(app, { method: 'GET', url: '/v1/knowledge/chat/threads?limit=2', token: authorToken });
  assert.equal(ragFirst.status, 200, JSON.stringify(ragFirst.body));
  assert.deepEqual(
    ragFirst.body.items.map((item: any) => item.id),
    [ragIds[2], ragIds[1]],
  );
  assert.deepEqual(
    ragFirst.body.items.map((item: any) => item.preview),
    ['Третий RAG вопрос', 'Второй RAG вопрос'],
  );
  assert.ok(ragFirst.body.next_cursor);
  const ragSecond = await http(app, {
    method: 'GET',
    url: `/v1/knowledge/chat/threads?limit=2&cursor=${encodeURIComponent(ragFirst.body.next_cursor)}`,
    token: authorToken,
  });
  assert.equal(ragSecond.status, 200, JSON.stringify(ragSecond.body));
  assert.deepEqual(
    ragSecond.body.items.map((item: any) => item.id),
    [ragIds[0]],
  );
  assert.equal(ragSecond.body.next_cursor, null);

  // Другой пользователь того же профиля не видит чужие thread'ы.
  const ownerAssistantId = await createAssistantThread(app, ownerToken, 'Вопрос владельца');
  const ownerRagId = await createRagThread(app, ownerToken, 'RAG вопрос владельца');
  const ownerAssistant = await http(app, { method: 'GET', url: '/v1/assistant/threads', token: ownerToken });
  assert.equal(ownerAssistant.status, 200);
  assert.deepEqual(
    ownerAssistant.body.items.map((item: any) => item.id),
    [ownerAssistantId],
  );
  const ownerRag = await http(app, { method: 'GET', url: '/v1/knowledge/chat/threads', token: ownerToken });
  assert.equal(ownerRag.status, 200);
  assert.deepEqual(
    ownerRag.body.items.map((item: any) => item.id),
    [ownerRagId],
  );
  const authorAssistantStill = await http(app, { method: 'GET', url: '/v1/assistant/threads', token: authorToken });
  assert.deepEqual(
    authorAssistantStill.body.items.map((item: any) => item.id).sort(),
    [...assistantIds].sort(),
  );

  // Второй профиль: свои thread'ы не смешиваются с первым профилем.
  const profile2 = randomUUID();
  await sqlRows(`INSERT INTO profiles (id, name) VALUES ($1, $2)`, [profile2, 'Второй тестовый профиль threads']);
  await sqlRows(
    `INSERT INTO users (id, email, password_hash, role, profile_id)
     SELECT $1, 'threads-second@example.org', password_hash, 'owner', $2 FROM users WHERE email = $3`,
    [randomUUID(), profile2, TEST_AUTHOR.email],
  );
  const secondToken = await login(app, { email: 'threads-second@example.org', password: TEST_AUTHOR.password });
  // Во втором профиле есть свой RAG-thread; assistant-thread'ы первого профиля ему не видны.
  const secondRagId = await createRagThread(app, secondToken, 'RAG вопрос второго профиля');
  const secondAssistant = await http(app, { method: 'GET', url: '/v1/assistant/threads', token: secondToken });
  assert.equal(secondAssistant.status, 200);
  assert.deepEqual(secondAssistant.body.items, []);
  const secondRag = await http(app, { method: 'GET', url: '/v1/knowledge/chat/threads', token: secondToken });
  assert.equal(secondRag.status, 200);
  assert.deepEqual(
    secondRag.body.items.map((item: any) => item.id),
    [secondRagId],
  );
  assert.equal(secondRag.body.items[0].preview, 'RAG вопрос второго профиля');

  // GET .../threads/{id} без регрессий: свой — 200, чужой — 404.
  const ownAssistant = await http(app, {
    method: 'GET',
    url: `/v1/assistant/threads/${assistantIds[0]}`,
    token: authorToken,
  });
  assert.equal(ownAssistant.status, 200);
  const ownRag = await http(app, {
    method: 'GET',
    url: `/v1/knowledge/chat/threads/${ragIds[0]}`,
    token: authorToken,
  });
  assert.equal(ownRag.status, 200);
  for (const url of [
    `/v1/assistant/threads/${assistantIds[0]}`,
    `/v1/knowledge/chat/threads/${ragIds[0]}`,
  ]) {
    const foreign = await http(app, { method: 'GET', url, token: secondToken });
    assert.equal(foreign.status, 404, url);
  }
});
