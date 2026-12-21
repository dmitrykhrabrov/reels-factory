#!/usr/bin/env node
// Day 34 (Sprint 4, tz-day34.md FR-D34-38, scenarios-day34.md S34-12): нагрузочный
// прогон N параллельных AI-запросов через API.
//
// Что делает:
//   - login одним пользователем (креды — только из env; никогда не печатаются);
//   - N1 = NJOBS параллельных POST /v1/jobs (уникальные Idempotency-Key, разные темы)
//     и N2 = NCHAT параллельных POST /v1/assistant/chat (разные сообщения);
//   - фиксирует коды ответов (202/200/429 RATE_LIMITED|BUDGET_EXCEEDED/5xx), latency
//     p50/p95, Retry-After, затем polling статусов job до terminal/awaiting_* и
//     queue_wait_ms из событий (если токен owner есть) — сводку в stdout.
//   - НЕ печатает токены, пароли, тела ответов провайдера, промпты и ключи.
//
// Env (обязательные): BASE_URL (https://<домен>), LOADTEST_USER_EMAIL,
//   LOADTEST_USER_PASSWORD. Опциональные: NJOBS (30), NCHAT (20), TEMPLATE_ID
//   (авто — первый активный шаблон), POLL_TIMEOUT_MS (300000), JOB_WAIT_MS (60),
//   LOADTEST_USER_EMAIL/OWNER — для чтения событий (иначе не читаются).
//   LOADTEST_TOPIC_SUFFIX — суффикс тем (по умолчанию уникальный на запуск).
//   RATE_LIMIT_AI_PER_MIN на сервере: при >= N прогон идёт без 429; при 20 часть
//   запросов получит 429 RATE_LIMITED — это ожидаемо и фиксируется в сводке.
//
// Run: node infra/scripts/day34-loadtest.mjs
// Секреты — только из env; в отчёт попадает вывод без секретов.

const BASE_URL = (process.env.BASE_URL ?? '').replace(/\/$/, '');
const EMAIL = process.env.LOADTEST_USER_EMAIL ?? '';
const PASSWORD = process.env.LOADTEST_USER_PASSWORD ?? '';
const NJOBS = Number(process.env.NJOBS ?? 30);
const NCHAT = Number(process.env.NCHAT ?? 20);
const JOB_WAIT_MS = Number(process.env.JOB_WAIT_MS ?? 60_000);
const POLL_TIMEOUT_MS = Number(process.env.POLL_TIMEOUT_MS ?? 300_000);

if (!BASE_URL || !EMAIL || !PASSWORD) {
  console.error('day34-loadtest: BASE_URL, LOADTEST_USER_EMAIL and LOADTEST_USER_PASSWORD are required');
  process.exit(1);
}
if (!/^https?:\/\//.test(BASE_URL)) {
  console.error('day34-loadtest: BASE_URL must be an http(s) origin');
  process.exit(1);
}

const api = (path) => `${BASE_URL}/api${path}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (values, p) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
};

async function request(method, path, { token, headers = {}, body } = {}) {
  const started = Date.now();
  const res = await fetch(api(path), {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const latencyMs = Date.now() - started;
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json, latencyMs, retryAfter: res.headers.get('retry-after') };
}

function summarize(label, results) {
  const latencies = results.map((r) => r.latencyMs);
  const codes = {};
  for (const r of results) {
    const key =
      r.status === 429
        ? `429:${r.json?.error?.code ?? 'UNKNOWN'}`
        : r.status >= 500
          ? `${r.status}:UNHANDLED`
          : String(r.status);
    codes[key] = (codes[key] ?? 0) + 1;
  }
  const errors = results.filter((r) => r.status >= 500).length;
  const retryAfter = results.filter((r) => r.retryAfter).map((r) => Number(r.retryAfter));
  console.log(
    JSON.stringify({
      label,
      n: results.length,
      codes,
      unhandled_5xx: errors,
      latency_ms: {
        p50: percentile(latencies, 50),
        p95: percentile(latencies, 95),
        max: Math.max(...latencies),
      },
      retry_after_sec: retryAfter.length ? { count: retryAfter.length, min: Math.min(...retryAfter), max: Math.max(...retryAfter) } : null,
    }),
  );
  return { codes, errors, latencies };
}

async function main() {
  const login = await request('POST', '/v1/auth/login', { body: { email: EMAIL, password: PASSWORD } });
  if (login.status !== 200 || !login.json?.access_token) {
    console.error(`day34-loadtest: login failed with status ${login.status}`);
    process.exit(1);
  }
  const token = login.json.access_token;

  const templates = await request('GET', '/v1/templates', { token });
  if (templates.status !== 200) {
    console.error(`day34-loadtest: GET /v1/templates returned ${templates.status}`);
    process.exit(1);
  }
  const templateList = Array.isArray(templates.json) ? templates.json : (templates.json?.items ?? []);
  const active = templateList.find((t) => t && (t.active === true || t.status === 'active') && t.id) ?? templateList.find((t) => t?.id);
  const templateId = process.env.TEMPLATE_ID || active?.id;
  if (!templateId) {
    console.error('day34-loadtest: no template_id (set TEMPLATE_ID)');
    process.exit(1);
  }

  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const topicSuffix = process.env.LOADTEST_TOPIC_SUFFIX || runId;
  console.log(JSON.stringify({ run_id: runId, base_url: BASE_URL, template_id_known: Boolean(templateId), n_jobs: NJOBS, n_chat: NCHAT }));

  // N1: POST /v1/jobs параллельно (уникальные Idempotency-Key, разные темы).
  const jobResults = await Promise.all(
    Array.from({ length: NJOBS }, (_, i) =>
      request('POST', '/v1/jobs', {
        token,
        headers: { 'idempotency-key': `day34-load-${runId}-job-${i}` },
        body: {
          template_id: templateId,
          topic: `Нагрузочный прогон Day 34, тема ${i} (${topicSuffix})`,
          audience: 'взрослые люди, которым трудно обращаться за поддержкой',
          link: 'https://example.org/help',
          own_text: `Просить о помощи — не слабость. Нагрузочный прогон Day 34, вход ${i}.`,
          settings: { temperature: 0.7, humor: 2, harshness: 2, formality: 2 },
        },
      }),
    ),
  );
  summarize('POST /v1/jobs', jobResults);

  // N2: POST /v1/assistant/chat параллельно (разные сообщения).
  const chatResults = await Promise.all(
    Array.from({ length: NCHAT }, (_, i) =>
      request('POST', '/v1/assistant/chat', {
        token,
        headers: { 'idempotency-key': `day34-load-${runId}-chat-${i}` },
        body: { message: `Нагрузочный прогон Day 34, сообщение ${i} (${runId}). Подскажи, что улучшить в заголовке ролика.` },
      }),
    ),
  );
  summarize('POST /v1/assistant/chat', chatResults);

  // Ожидание статусов созданных job до terminal/awaiting_*.
  const jobIds = jobResults
    .filter((r) => r.status === 202 && r.json?.job_id)
    .map((r) => r.json.job_id);
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  const finalStatus = {};
  const queueWaitMs = [];
  let pending = [...jobIds];
  while (pending.length > 0 && Date.now() < deadline) {
    const next = [];
    for (const jobId of pending) {
      const res = await request('GET', `/v1/jobs/${jobId}`, { token });
      const status = res.json?.status ?? `http_${res.status}`;
      const terminal = ['awaiting_selection', 'awaiting_script', 'failed', 'succeeded', 'draft_ready', 'approved', 'exported'];
      if (terminal.includes(status)) {
        finalStatus[status] = (finalStatus[status] ?? 0) + 1;
        const events = await request('GET', `/v1/jobs/${jobId}/events`, { token });
        const items = events.json?.items ?? [];
        const ev = items.find((e) => e.event === 'job.started' || e.event === 'stage.started');
        if (ev?.payload?.queue_wait_ms != null) queueWaitMs.push(Number(ev.payload.queue_wait_ms));
      } else {
        next.push(jobId);
      }
    }
    pending = next;
    if (pending.length > 0) await sleep(2000);
  }
  console.log(
    JSON.stringify({
      label: 'jobs_final',
      created: jobIds.length,
      final_status: finalStatus,
      still_pending: pending.length,
      queue_wait_ms: queueWaitMs.length
        ? { samples: queueWaitMs.length, p50: percentile(queueWaitMs, 50), p95: percentile(queueWaitMs, 95), max: Math.max(...queueWaitMs) }
        : null,
    }),
  );
  if (pending.length > 0) {
    console.error(`day34-loadtest: ${pending.length} job(s) not terminal within ${POLL_TIMEOUT_MS}ms`);
    process.exit(1);
  }
  console.log('day34-loadtest: done');
}

main().catch((error) => {
  console.error(`day34-loadtest: failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exit(1);
});
