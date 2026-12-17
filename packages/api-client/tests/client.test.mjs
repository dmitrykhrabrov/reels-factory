import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ApiError, buildRagUploadForm, createApiClient } from '../dist/index.js';

const jobFixture = JSON.parse(readFileSync(new URL('../fixtures/job-response.json', import.meta.url), 'utf8'));

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('contract fixture проходит через сгенерированный клиент', async () => {
  const requests = [];
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push({ url: request.url, auth: request.headers.get('authorization') });
      return jsonResponse(jobFixture);
    },
  });

  const job = await client.getJob(jobFixture.id);
  assert.equal(job.id, jobFixture.id);
  assert.equal(job.status, 'succeeded');
  assert.equal(job.ideas.length, 1);
  assert.equal(job.script.scenes.length, 4);
  assert.equal(job.storyboard.slots.length, 4);
  assert.equal(job.selected_idea_id, jobFixture.selected_idea_id);
  assert.equal(requests[0].url, `https://example.test/api/v1/jobs/${jobFixture.id}`);
  assert.equal(requests[0].auth, 'Bearer jwt-token');
});

test('login сохраняет Content-Type и тело JSON', async () => {
  let seenContentType = null;
  let seenBody = null;
  const loginResponse = {
    access_token: 'token',
    token_type: 'Bearer',
    expires_in: 3600,
    user: {
      id: jobFixture.id,
      email: 'author@example.org',
      role: 'author',
      profile_id: jobFixture.profile_id,
    },
  };
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      seenContentType = request.headers.get('content-type');
      seenBody = await request.json();
      return jsonResponse(loginResponse);
    },
  });
  const result = await client.login({ email: 'author@example.org', password: 'password' });
  assert.equal(result.access_token, 'token');
  assert.equal(seenContentType, 'application/json');
  assert.equal(seenBody.email, 'author@example.org');
});

test('createJob передаёт Idempotency-Key как заголовок и возвращает 202-контракт', async () => {
  const accepted = {
    job_id: jobFixture.id,
    status: 'queued',
    trace_id: jobFixture.trace_id,
  };
  let seenKey = null;
  let seenContentType = null;
  let seenBody = null;
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      seenKey = request.headers.get('idempotency-key');
      seenContentType = request.headers.get('content-type');
      seenBody = await request.json();
      return jsonResponse(accepted, 202);
    },
  });
  const result = await client.createJob(
    { template_id: jobFixture.template.id, topic: jobFixture.input.topic, settings: jobFixture.settings },
    'idem-1',
  );
  assert.deepEqual(result, accepted);
  assert.equal(seenKey, 'idem-1');
  assert.equal(seenContentType, 'application/json');
  assert.equal(seenBody.template_id, jobFixture.template.id);
});

test('selectIdea передаёт Idempotency-Key и idea_id', async () => {
  let seenKey = null;
  let seenContentType = null;
  let seenBody = null;
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      seenKey = request.headers.get('idempotency-key');
      seenContentType = request.headers.get('content-type');
      seenBody = await request.json();
      return jsonResponse({ job_id: jobFixture.id, status: 'queued', trace_id: jobFixture.trace_id }, 202);
    },
  });
  const result = await client.selectIdea(jobFixture.id, jobFixture.selected_idea_id, 'idem-2');
  assert.equal(result.status, 'queued');
  assert.equal(seenKey, 'idem-2');
  assert.equal(seenContentType, 'application/json');
  assert.equal(seenBody.idea_id, jobFixture.selected_idea_id);
});

test('ошибка API превращается в ApiError с trace_id и кодом', async () => {
  const envelope = {
    error: {
      code: 'IDEMPOTENCY_CONFLICT',
      message: 'Idempotency-Key уже использован с другим payload',
      trace_id: '44444444-4444-4444-8444-444444444444',
    },
  };
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    fetch: async () => jsonResponse(envelope, 409),
  });
  await assert.rejects(
    () => client.createJob({ template_id: jobFixture.template.id, topic: 'x' }, 'idem-1'),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 409);
      assert.equal(error.code, 'IDEMPOTENCY_CONFLICT');
      assert.equal(error.traceId, envelope.error.trace_id);
      return true;
    },
  );
});

test('assistantChat/decidePending: Idempotency-Key, путь confirmations и тело решения', async () => {
  const seen = [];
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const body = await request.clone().text();
      seen.push({
        method: request.method,
        url: request.url,
        key: request.headers.get('idempotency-key'),
        body,
      });
      if (request.url.endsWith('/v1/assistant/chat')) {
        return jsonResponse({
          thread_id: jobFixture.id,
          message_id: jobFixture.id,
          reply: { answer: 'ok', needs_clarification: false, no_answer_reason: null, citations: [] },
          tool_calls: [],
          pending_actions: [],
          trace_id: jobFixture.trace_id,
          usage: {
            prompt_tokens: 1,
            completion_tokens: 1,
            cost_usd: 0,
            embedding_tokens: 0,
            embedding_cost_usd: 0,
            total_cost_usd: 0,
          },
        });
      }
      return jsonResponse({
        pending_action_id: jobFixture.id,
        status: 'confirmed',
        job_id: jobFixture.id,
        job_status: 'queued',
        job_trace_id: jobFixture.trace_id,
        trace_id: jobFixture.trace_id,
      });
    },
  });
  const chat = await client.assistantChat({ message: 'привет' }, 'idem-chat');
  assert.equal(chat.reply.answer, 'ok');
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].url, 'https://example.test/api/v1/assistant/chat');
  assert.equal(seen[0].key, 'idem-chat');
  assert.equal(JSON.parse(seen[0].body).message, 'привет');
  const confirmed = await client.decidePending(jobFixture.id, 'confirm');
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(seen[1].url, `https://example.test/api/v1/assistant/confirmations/${jobFixture.id}`);
  assert.equal(JSON.parse(seen[1].body).decision, 'confirm');
});

test('uploadRagDocument: multipart FormData и Idempotency-Key, без JSON-сериализации', async () => {
  let contentType = null;
  let idempotencyKey = null;
  let fields = null;
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      contentType = request.headers.get('content-type');
      idempotencyKey = request.headers.get('idempotency-key');
      const form = await request.formData();
      fields = {
        title: form.get('title'),
        rights_confirmed: form.get('rights_confirmed'),
        file: form.get('file') instanceof File ? form.get('file').name : null,
      };
      return jsonResponse(
        { document_id: jobFixture.id, version: '1', status: 'uploaded', trace_id: jobFixture.trace_id },
        202,
      );
    },
  });
  const form = buildRagUploadForm({
    file: new Blob(['hello'], { type: 'text/plain' }),
    title: 'Документ',
    author: 'Автор',
    language: 'ru',
    version: '1',
    rights_basis: 'own',
    rights_confirmed: 'true',
    no_personal_data: 'true',
    tags: ['tag'],
  });
  const result = await client.uploadRagDocument(form, 'idem-rag');
  assert.equal(result.status, 'uploaded');
  assert.ok(contentType && contentType.startsWith('multipart/form-data'), contentType);
  assert.equal(idempotencyKey, 'idem-rag');
  assert.equal(fields.title, 'Документ');
  assert.equal(fields.rights_confirmed, 'true');
  assert.equal(fields.file, 'blob');
});

test('listAssistantThreads/listRagChatThreads: путь, query-курсор и ответ ThreadListResponseDto', async () => {
  const requests = [];
  const body = {
    items: [
      {
        id: jobFixture.id,
        created_at: jobFixture.created_at,
        updated_at: jobFixture.updated_at,
        preview: 'Первый вопрос',
      },
    ],
    next_cursor: 'cursor-next',
  };
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push({ url: request.url, auth: request.headers.get('authorization') });
      return jsonResponse(body);
    },
  });
  const assistant = await client.listAssistantThreads({ cursor: 'cursor-prev', limit: 5 });
  assert.deepEqual(assistant, body);
  const rag = await client.listRagChatThreads({ limit: 10 });
  assert.deepEqual(rag, body);
  assert.equal(requests[0].url, 'https://example.test/api/v1/assistant/threads?cursor=cursor-prev&limit=5');
  assert.equal(requests[1].url, 'https://example.test/api/v1/knowledge/chat/threads?limit=10');
  assert.equal(requests[0].auth, 'Bearer jwt-token');
});

test('setToken меняет Authorization для следующих запросов', async () => {
  const auths = [];
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      auths.push(request.headers.get('authorization'));
      return jsonResponse({
        id: jobFixture.id,
        email: 'author@example.org',
        role: 'author',
        profile_id: jobFixture.profile_id,
      });
    },
  });
  await client.getMe();
  client.setToken('next-token');
  await client.getMe();
  assert.deepEqual(auths, [null, 'Bearer next-token']);
});
