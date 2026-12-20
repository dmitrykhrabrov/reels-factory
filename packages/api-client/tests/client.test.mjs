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
          reply: {
            answer: 'ok',
            needs_clarification: false,
            no_answer_reason: null,
            citations: [],
            grounding: 'none',
            fallback_message: null,
          },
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
  const chat = await client.assistantChat({ message: 'привет', attachments: [jobFixture.id] }, 'idem-chat');
  assert.equal(chat.reply.answer, 'ok');
  assert.equal(chat.reply.grounding, 'none');
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].url, 'https://example.test/api/v1/assistant/chat');
  assert.equal(seen[0].key, 'idem-chat');
  assert.equal(JSON.parse(seen[0].body).message, 'привет');
  assert.deepEqual(JSON.parse(seen[0].body).attachments, [jobFixture.id]);
  const confirmed = await client.decidePending(jobFixture.id, 'confirm');
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(seen[1].url, `https://example.test/api/v1/assistant/confirmations/${jobFixture.id}`);
  assert.equal(JSON.parse(seen[1].body).decision, 'confirm');
});

test('uploadRagDocument: multipart FormData и Idempotency-Key, без JSON-сериализации', async () => {
  let contentType = null;
  let idempotencyKey = null;
  let fields = null;
  const urls = [];
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      urls.push(request.url);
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
  assert.equal(urls[0], 'https://example.test/api/v1/knowledge/documents');

  // F-15: загрузка статьи из чата — отдельный owner-only endpoint.
  const fromChat = await client.uploadAssistantAttachment(form, 'idem-attach');
  assert.equal(fromChat.status, 'uploaded');
  assert.ok(contentType && contentType.startsWith('multipart/form-data'), contentType);
  assert.equal(idempotencyKey, 'idem-attach');
  assert.equal(urls[1], 'https://example.test/api/v1/assistant/attachments');
});

test('listAssistantThreads: путь, query-курсор и ответ ThreadListResponseDto', async () => {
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
  assert.equal(requests[0].url, 'https://example.test/api/v1/assistant/threads?cursor=cursor-prev&limit=5');
  assert.equal(requests[0].auth, 'Bearer jwt-token');
});

test('S3 media: renderJob передаёт music_track_id строкой, decideReview — Idempotency-Key, monitoring reports — 202', async () => {
  const requests = [];
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const body = request.method === 'GET' ? null : await request.json();
      requests.push({
        url: request.url,
        method: request.method,
        key: request.headers.get('idempotency-key'),
        body,
      });
      if (request.url.endsWith('/render')) {
        return jsonResponse(
          { draft_id: jobFixture.id, draft_version_id: jobFixture.id, status: 'pending', trace_id: jobFixture.trace_id },
          202,
        );
      }
      if (request.url.includes('/decision')) {
        return jsonResponse(
          {
            decision: 'approve',
            version: { id: jobFixture.id, draft_id: jobFixture.id, version: 1, status: 'approved', trace_id: jobFixture.trace_id },
            trace_id: jobFixture.trace_id,
          },
          200,
        );
      }
      return jsonResponse(
        { report_id: jobFixture.id, status: 'queued', trace_id: jobFixture.trace_id },
        202,
      );
    },
  });

  const trackId = '550e8400-e29b-41d4-a716-446655440000';
  await client.renderJob(jobFixture.id, { music_track_id: trackId }, 'render-key');
  assert.equal(requests[0].url, `https://example.test/api/v1/jobs/${jobFixture.id}/render`);
  assert.equal(requests[0].key, 'render-key');
  assert.equal(requests[0].body.music_track_id, trackId);

  await client.decideReview(jobFixture.id, { decision: 'approve' }, 'review-key');
  assert.equal(requests[1].url, `https://example.test/api/v1/review/${jobFixture.id}/decision`);
  assert.equal(requests[1].key, 'review-key');
  assert.equal(requests[1].body.decision, 'approve');

  // Без явного ключа клиент всё равно шлёт Idempotency-Key (обратная совместимость UI).
  await client.decideReview(jobFixture.id, { decision: 'reject', reason: 'Причина' });
  assert.ok(requests[2].key && requests[2].key.length > 0);

  const manual = await client.monitoringManualReport(
    { from: '2026-12-17T00:00:00.000Z', to: '2026-12-18T00:00:00.000Z' },
    'report-key',
  );
  assert.equal(manual.status, 'queued');
  assert.equal(requests[3].url, 'https://example.test/api/v1/monitoring/reports');
  assert.equal(requests[3].key, 'report-key');
});

test('previewDraftVersion: GET inline-preview с variant, без Idempotency-Key, возвращает Blob', async () => {
  const requests = [];
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push({
        url: request.url,
        method: request.method,
        key: request.headers.get('idempotency-key'),
        auth: request.headers.get('authorization'),
      });
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'video/mp4', 'content-disposition': 'inline' },
      });
    },
  });
  const blob = await client.previewDraftVersion(jobFixture.id, 2, 'without_music');
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3, 4]);
  assert.equal(
    requests[0].url,
    `https://example.test/api/v1/drafts/${jobFixture.id}/versions/2/preview?variant=without_music`,
  );
  assert.equal(requests[0].method, 'GET');
  assert.equal(requests[0].key, null, 'preview не требует Idempotency-Key');
  assert.equal(requests[0].auth, 'Bearer jwt-token');

  await client.previewDraftVersion(jobFixture.id, 1);
  assert.equal(
    requests[1].url,
    `https://example.test/api/v1/drafts/${jobFixture.id}/versions/1/preview`,
  );
});

test('S3.5 template-media: upload multipart/Idempotency-Key, list/get/patch, download Blob', async () => {
  const requests = [];
  const media = {
    id: jobFixture.id,
    kind: 'photo',
    mime: 'image/png',
    size: 10,
    checksum: 'a'.repeat(64),
    width: 64,
    height: 64,
    duration_sec: null,
    rights: 'own',
    rights_basis: 'basis',
    rights_confirmed: true,
    status: 'active',
    created_by: jobFixture.id,
    created_at: jobFixture.created_at,
    updated_at: jobFixture.updated_at,
  };
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const entry = {
        url: request.url,
        method: request.method,
        key: request.headers.get('idempotency-key'),
        contentType: request.headers.get('content-type'),
      };
      if (request.method !== 'GET' && (request.headers.get('content-type') ?? '').includes('application/json')) {
        entry.body = await request.clone().json();
      }
      requests.push(entry);
      if (request.url.endsWith('/file')) {
        return new Response(new Uint8Array([9, 8, 7]), {
          status: 200,
          headers: { 'content-type': 'image/png', 'content-disposition': 'inline' },
        });
      }
      if (request.url.endsWith('/v1/template-media') && request.method === 'POST') {
        return jsonResponse(
          { id: media.id, kind: 'photo', checksum: media.checksum, status: 'active', trace_id: jobFixture.trace_id },
          201,
        );
      }
      if (request.url.includes('/v1/template-media?')) {
        return jsonResponse({ items: [media], next_cursor: null });
      }
      return jsonResponse(media);
    },
  });
  const form = new FormData();
  form.append('file', new Blob(['png'], { type: 'image/png' }), 'photo.png');
  form.append('kind', 'photo');
  const upload = await client.uploadTemplateMedia(form, 'media-key');
  assert.equal(upload.id, media.id);
  assert.equal(requests[0].url, 'https://example.test/api/v1/template-media');
  assert.equal(requests[0].key, 'media-key');
  assert.ok(requests[0].contentType.startsWith('multipart/form-data'));

  const list = await client.listTemplateMedia({ kind: 'photo', status: 'active', limit: 5 });
  assert.equal(list.items.length, 1);
  assert.equal(requests[1].url, 'https://example.test/api/v1/template-media?kind=photo&status=active&limit=5');
  assert.equal(requests[1].key, null);

  const fetched = await client.getTemplateMedia(media.id);
  assert.equal(fetched.id, media.id);
  assert.equal(requests[2].url, `https://example.test/api/v1/template-media/${media.id}`);

  const patched = await client.patchTemplateMedia(media.id, { status: 'archived' });
  assert.equal(patched.id, media.id);
  assert.equal(requests[3].method, 'PATCH');
  assert.equal(requests[3].body.status, 'archived');

  const blob = await client.downloadTemplateMedia(media.id);
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [9, 8, 7]);
  assert.equal(requests[4].url, `https://example.test/api/v1/template-media/${media.id}/file`);
  assert.equal(requests[4].method, 'GET');
});

test('S3.5 template-media: 409 TEMPLATE_MEDIA_RIGHTS_CONFLICT — доменная ошибка клиента', async () => {
  const envelope = {
    error: {
      code: 'TEMPLATE_MEDIA_RIGHTS_CONFLICT',
      message: 'owner_risk=true запрещён: права уже подтверждены (rights_confirmed=true)',
      trace_id: '55555555-5555-4555-8555-555555555555',
    },
  };
  const seen = [];
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      seen.push({ method: request.method, body: await request.clone().json() });
      return jsonResponse(envelope, 409);
    },
  });
  await assert.rejects(
    () =>
      client.patchTemplateMedia(jobFixture.id, {
        owner_risk: true,
        owner_risk_basis: 'F-11/v1.5: тест конфликта',
      }),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 409);
      assert.equal(error.code, 'TEMPLATE_MEDIA_RIGHTS_CONFLICT');
      assert.equal(error.traceId, envelope.error.trace_id);
      return true;
    },
  );
  assert.deepEqual(seen, [
    {
      method: 'PATCH',
      body: { owner_risk: true, owner_risk_basis: 'F-11/v1.5: тест конфликта' },
    },
  ]);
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

test('F-16 style-profile: GET/PUT/preview/activate используют /v1/me/style-profile и тело запроса', async () => {
  const styleResponse = {
    profile: null,
    active_version: null,
    draft: null,
    versions: [],
  };
  const seen = [];
  const client = createApiClient({
    baseUrl: 'https://example.test/api',
    token: 'jwt-token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      let body = null;
      if (request.method !== 'GET') body = await request.clone().json();
      seen.push({ method: request.method, url: request.url, body });
      return jsonResponse(styleResponse);
    },
  });
  await client.getStyleProfile();
  const answers = {
    humor: { description: 'Ирония без насмешек.' },
    harshness: { description: 'Прямо.' },
    formality: { description: 'Разговорно.' },
  };
  await client.putStyleProfile({ answers });
  await client.previewStyleProfile({});
  await client.activateStyleProfile({ version_id: jobFixture.id });
  assert.deepEqual(seen, [
    { method: 'GET', url: 'https://example.test/api/v1/me/style-profile', body: null },
    { method: 'PUT', url: 'https://example.test/api/v1/me/style-profile', body: { answers } },
    { method: 'POST', url: 'https://example.test/api/v1/me/style-profile/preview', body: {} },
    {
      method: 'POST',
      url: 'https://example.test/api/v1/me/style-profile/activate',
      body: { version_id: jobFixture.id },
    },
  ]);
});
