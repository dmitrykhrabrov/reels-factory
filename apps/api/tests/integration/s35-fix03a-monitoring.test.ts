import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createJob,
  createRuntime,
  firstTemplateId,
  hasDatabase,
  http,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
  waitForJob,
} from '../support/harness';
import { LLM_CLIENT, type LlmClient } from '../../src/ai/llm.port';
import { SEED_PROFILE } from '../../src/seed/seed-data';

const skip = !hasDatabase;

/**
 * F-04 (fix-03a): monitoring/per-request detail отдаёт безопасные
 * stage/attempt/error_code/issues/retry reason/trace/latency, API аддитивен,
 * fix-01-диагностика job (error.details) сохраняется.
 */
test(
  'F-04 fix-03a: monitoring detail — безопасные issues/retry reason/stage/attempt/latency без промптов и сырых ответов',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({
      // F-08: отдельного LLM-storyboard больше нет; сценарий — LLM-стадия script.v2.
      FAKE_LLM_STAGE: 'script',
      FAKE_LLM_MODE: 'invalid_json',
      AI_MAX_ATTEMPTS: '2',
      AI_RETRY_BASE_MS: '1',
      FAKE_LLM_DELAY_MS: '0',
    });
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);

    const templateId = await firstTemplateId(app, authorToken);
    const created = await createJob(app, authorToken, templateId, randomUUID());
    assert.equal(created.status, 202, JSON.stringify(created.body));
    const jobId = created.body.job_id as string;
    const awaiting = await waitForJob(app, authorToken, jobId, ['awaiting_selection']);
    const select = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-idea`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { idea_id: awaiting.ideas[0].idea_id },
    });
    assert.equal(select.status, 202, JSON.stringify(select.body));
    const failed = await waitForJob(app, authorToken, jobId, ['failed']);

    // fix-01-диагностика job/JobScreen сохраняется.
    assert.equal(failed.error?.code, 'AI_INVALID_OUTPUT');
    assert.equal(failed.error?.details?.stage, 'script');
    assert.equal(failed.error?.details?.attempt, 2);
    assert.ok(Array.isArray(failed.error?.details?.issues) && failed.error.details.issues.length > 0);
    const jobIssue = failed.error.details.issues[0] as { path: string; message: string };
    assert.deepEqual(Object.keys(jobIssue).sort(), ['message', 'path']);

    const detail = await http(app, {
      method: 'GET',
      url: `/v1/monitoring/requests/${jobId}`,
      token: ownerToken,
    });
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    const body = detail.body;

    // Аддитивные поля есть; базовый контракт сохранён.
    assert.equal(body.request.request_id, jobId);
    assert.equal(body.request.kind, 'job');
    assert.equal(body.request.trace_id, failed.trace_id);
    assert.equal(body.request.error_code, 'AI_INVALID_OUTPUT');
    assert.equal(typeof body.request.latency_ms, 'number');
    assert.ok(Array.isArray(body.calls) && body.calls.length > 0);
    assert.ok(Array.isArray(body.errors));
    assert.equal(body.retries, 1);
    assert.equal(body.stage, 'script');
    assert.equal(body.attempt, 2);
    assert.ok(Array.isArray(body.issues) && body.issues.length > 0);
    assert.ok(Array.isArray(body.retry_events) && body.retry_events.length === body.retries);

    const retry = body.retry_events[0];
    assert.equal(retry.stage, 'script');
    assert.equal(retry.attempt, 1);
    assert.equal(retry.next_attempt, 2);
    assert.equal(retry.error_code, 'AI_INVALID_OUTPUT');
    assert.equal(retry.reason, 'Ответ модели не прошёл валидацию');
    assert.equal(typeof retry.backoff_ms, 'number');
    assert.ok(Array.isArray(retry.issues) && retry.issues.length > 0);
    assert.equal(typeof retry.created_at, 'string');

    assert.ok(body.failure, 'итоговая ошибка видна');
    assert.equal(body.failure.stage, 'script');
    assert.equal(body.failure.attempt, 2);
    assert.equal(body.failure.error_code, 'AI_INVALID_OUTPUT');
    assert.equal(body.failure.reason, 'Ответ модели не прошёл валидацию');
    assert.equal(body.failure.trace_id, failed.trace_id);
    assert.equal(body.failure.latency_ms, body.request.latency_ms);
    assert.ok(body.failure.issues.length > 0);

    // Issues — только whitelist path/message/scene/slot.
    for (const issue of [...body.issues, ...body.failure.issues, ...retry.issues]) {
      assert.deepEqual(Object.keys(issue).sort(), ['message', 'path', 'scene', 'slot']);
      assert.equal(typeof issue.path, 'string');
      assert.equal(typeof issue.message, 'string');
      assert.ok(issue.scene === null || typeof issue.scene === 'number');
      assert.ok(issue.slot === null || typeof issue.slot === 'string');
    }
    assert.ok(
      body.issues.some(
        (issue: any) => issue.path === jobIssue.path && issue.message === jobIssue.message,
      ),
      'monitoring issues совпадают с fix-01 job.error.details (path/message)',
    );

    // Сырые промпты/ответы/секреты/полные тексты не отдаются.
    const serialized = JSON.stringify(body);
    for (const forbidden of [
      'Сделай ролик о том, почему люди боятся просить о помощи',
      'Просить о помощи — не слабость. Начни с фразы',
      'Верни строго один JSON-объект',
      'JSON-схема',
      'raw_response',
      'prompt_sha256',
      'exchange_id',
      '"stack"',
      '{"slots": [',
      '{"variants": [',
    ]) {
      assert.ok(!serialized.includes(forbidden), `monitoring detail не должен содержать «${forbidden}»`);
    }

    // latency совпадает с job/API: finished_at - created_at.
    const expectedLatency = new Date(failed.finished_at).getTime() - new Date(failed.created_at).getTime();
    assert.ok(
      Math.abs(body.request.latency_ms - expectedLatency) <= 1,
      `latency ${body.request.latency_ms} должна совпадать с job (${expectedLatency})`,
    );
  },
);

test(
  'F-07 A fix-03a: профиль/API/assistant сохраняют дисклеймер при активном профильном промпте v3',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);

    const profile = await http(app, { method: 'GET', url: '/v1/profile', token: ownerToken });
    assert.equal(profile.status, 200, JSON.stringify(profile.body));
    assert.equal(profile.body.disclaimer, SEED_PROFILE.disclaimer, 'API профиля сохраняет дисклеймер');
    assert.ok(
      profile.body.active_prompts.some(
        (prompt: any) => prompt.kind === 'profile' && prompt.version === 3,
      ),
      'активный профильный промпт — v3',
    );

    // Assistant по-прежнему получает дисклеймер из профиля, а не из генерируемого промпта.
    const llm = runtime.app.get<LlmClient>(LLM_CLIENT);
    const originalChat = llm.chat.bind(llm);
    const systemPrompts: string[] = [];
    llm.chat = async (request) => {
      systemPrompts.push(
        request.messages
          .filter((message) => message.role === 'system')
          .map((message) => message.content)
          .join('\n'),
      );
      return originalChat(request);
    };
    const chat = await http(app, {
      method: 'POST',
      url: '/v1/assistant/chat',
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { message: 'Что ты умеешь?' },
    });
    assert.equal(chat.status, 200, JSON.stringify(chat.body));
    assert.ok(systemPrompts.length > 0, 'assistant вызвал LLM');
    const assistantSystem = systemPrompts.join('\n');
    assert.ok(assistantSystem.includes(SEED_PROFILE.disclaimer), 'assistant получает дисклеймер');
    assert.ok(
      assistantSystem.includes('Не добавляй в слоты и тексты ролика медицинский дисклеймер'),
      'assistant получает активный профильный промпт v3 с правилом',
    );
    assert.ok(
      assistantSystem.includes(`Дисклеймер: ${SEED_PROFILE.disclaimer}`),
      'assistant получает дисклеймер из профиля',
    );
  },
);
