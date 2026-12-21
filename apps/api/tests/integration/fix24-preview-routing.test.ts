import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { TRACE_HEADER } from '@reels/config';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from '../../src/app.module';
import { STORYBOARD_V3_SCHEMA } from '@reels/contracts';
import { AllExceptionsFilter } from '../../src/common/all-exceptions.filter';
import { validationExceptionFactory } from '../../src/common/validation';
import { resolveTraceId } from '../../src/common/trace';
import {
  LlmProviderError,
  LlmTimeoutError,
  LLM_CLIENT,
  type LlmChatRequest,
  type LlmChatResult,
  type LlmClient,
  type LlmRequest,
  type LlmResult,
} from '../../src/ai/llm.port';
import {
  AI_CACHE_WRITER,
  LLM_MODEL_RESOLVER,
  type AiResponseCacheWriter,
} from '../../src/ai/llm-routed.client';
import { AppConfigService } from '../../src/config';
import { FakeLlmClient } from '../../src/ai/fake-llm.client';
import { WorkerService } from '../../src/workers/worker.service';
import { SEED_MEDIA_RAG_TEMPLATE_IDS } from '../../src/seed/seed-data';
import {
  applyTestEnv,
  createJob,
  createRuntime,
  hasDatabase,
  http,
  login,
  resetDatabase,
  selectScriptVariant,
  setTestBaseUrl,
  TEST_AUTHOR,
  waitForJob,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';

const skip = !hasDatabase;
const FAST = {
  AI_RETRY_BASE_MS: '1',
  AI_MAX_ATTEMPTS: '2',
  FAKE_LLM_DELAY_MS: '0',
  RATE_LIMIT_AI_PER_MIN: '0',
  AI_CACHE_ENABLED: 'false',
};
const USAGE = { prompt_tokens: 100, completion_tokens: 50 };

const VALID_STYLE = {
  variants: {
    humor: { '1': 'Лёгкая ирония.', '2': 'Умеренный юмор.', '3': 'Заметный юмор.' },
    harshness: { '1': 'Мягко.', '2': 'Прямо.', '3': 'Жёстко, но без грубости.' },
    formality: { '1': 'Разговорно.', '2': 'Нейтрально.', '3': 'Официально.' },
  },
  style_prompt: 'Пиши живо и по делу.',
};

function styleAnswers(): Record<string, unknown> {
  return {
    humor: { description: 'Живая ирония и тёплый тон без насмешек.' },
    harshness: { description: 'Прямо и бережно.' },
    formality: { description: 'Разговорно, как в живой беседе.' },
  };
}

type Handler = (request: LlmChatRequest) => LlmChatResult | Promise<LlmChatResult>;

/** Stub LLM + cache writer: фиксирует route/attempts/модели и не ходит в сеть. */
class PreviewStub implements LlmClient, AiResponseCacheWriter {
  readonly provider = 'stub';
  readonly model = 'stub-raw-model';
  calls: LlmChatRequest[] = [];
  storeCalls = 0;

  constructor(private readonly handler: Handler) {}

  async complete(): Promise<never> {
    throw new Error('complete не используется в style-profile preview');
  }

  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.calls.push(request);
    return this.handler(request);
  }

  async storeCacheResponse(): Promise<void> {
    this.storeCalls += 1;
  }
}

/** Обёртка fake-LLM, перехватывающая messages (storyboard.v3 tools и assistant). */
class CapturingFake implements LlmClient, AiResponseCacheWriter {
  readonly provider = 'fake';
  readonly model = 'fake-llm';
  chats: LlmChatRequest[] = [];
  completes: LlmRequest[] = [];

  constructor(private readonly inner: FakeLlmClient) {}

  async complete(request: LlmRequest): Promise<LlmResult> {
    this.completes.push(request);
    return this.inner.complete(request);
  }

  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.chats.push(request);
    return this.inner.chat(request);
  }

  async storeCacheResponse(): Promise<void> {
    // кэш в этом тесте выключен
  }
}

async function createStubApp(stub: PreviewStub): Promise<NestFastifyApplication> {
  applyTestEnv({ ...FAST, LLM_PROVIDER: 'fake', FAKE_LLM_STAGE: 'idea' });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(LLM_CLIENT)
    .useValue(stub)
    .overrideProvider(AI_CACHE_WRITER)
    .useValue(stub)
    .overrideProvider(LLM_MODEL_RESOLVER)
    .useValue({
      resolveModel: (route: 'primary' | 'cheap' | undefined) =>
        route === 'cheap' ? 'test-flash' : 'test-pro',
    })
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter({
      skipMiddie: true,
      logger: false,
      requestIdHeader: false,
      genReqId: (req: { headers: Record<string, string | string[] | undefined> }) =>
        resolveTraceId(req.headers[TRACE_HEADER]),
    }),
    { logger: false, abortOnError: false },
  );
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      validationError: { target: false, value: false },
      exceptionFactory: validationExceptionFactory,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') throw new Error('Нет адреса тестового HTTP');
  setTestBaseUrl(app, `http://127.0.0.1:${address.port}`);
  return app;
}

async function prepareDraft(app: NestFastifyApplication, token: string): Promise<void> {
  const put = await http(app, {
    method: 'PUT',
    url: '/v1/me/style-profile',
    token,
    payload: { answers: styleAnswers() },
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
}

function validFor(request: LlmChatRequest): LlmChatResult {
  return {
    content: JSON.stringify(VALID_STYLE),
    toolCalls: [],
    usage: USAGE,
    model: request.route === 'cheap' ? 'test-flash' : 'test-pro',
    finishReason: 'stop',
  };
}

test(
  'fix-24: preview fallback cheap→primary при AI_INVALID_OUTPUT, модель/события по фактическому route',
  { skip },
  async () => {
    await resetDatabase();
    const stub = new PreviewStub((request) =>
      request.route === 'cheap'
        ? { content: '{"variants": [', toolCalls: [], usage: USAGE, model: 'test-flash', finishReason: 'stop' }
        : validFor(request),
    );
    const app = await createStubApp(stub);
    try {
      const token = await login(app, TEST_AUTHOR);
      await prepareDraft(app, token);
      const preview = await http(app, {
        method: 'POST',
        url: '/v1/me/style-profile/preview',
        token,
        payload: {},
      });
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      assert.equal(preview.body.draft.generated_by, 'llm');
      assert.equal(preview.body.draft.style_prompt, VALID_STYLE.style_prompt);
      assert.deepEqual(
        stub.calls.map((call) => call.route),
        ['cheap', 'primary'],
        'попытка 1 cheap, после AI_INVALID_OUTPUT — primary',
      );
      assert.equal(stub.storeCalls, 1, 'в кэш пишется только валидный ответ');
      const events = await sqlRows<{
        attempt: number;
        model: string;
        status: string;
        error_code: string | null;
      }>(
        `SELECT attempt, model, status, error_code FROM job_events
          WHERE event = 'style_profile.llm.call' ORDER BY id`,
      );
      assert.equal(events.length, 2);
      assert.deepEqual(
        events.map((event) => [event.attempt, event.model, event.status, event.error_code]),
        [
          [1, 'test-flash', 'invalid', 'AI_INVALID_OUTPUT'],
          [2, 'test-pro', 'completed', null],
        ],
      );
      // Details/события безопасны: сырой ответ не сохранён в payload.
      const payloads = await sqlRows<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM job_events WHERE event = 'style_profile.llm.call' ORDER BY id`,
      );
      assert.ok(!JSON.stringify(payloads).includes('Однажды я забыл зонт'));
      assert.ok(!JSON.stringify(payloads).includes('"variants"'));
    } finally {
      await app.close();
    }
  },
);

test(
  'fix-24: provider error/timeout не маскируется и пишет модель фактического route (cheap), без fallback',
  { skip },
  async () => {
    for (const kind of ['provider_error', 'timeout'] as const) {
      await resetDatabase();
      const stub = new PreviewStub((request) => {
        if (request.route === 'cheap') {
          if (kind === 'provider_error') {
            throw new LlmProviderError('stub: провайдер недоступен', USAGE, 'fake_error', 'fake');
          }
          throw new LlmTimeoutError('stub: таймаут');
        }
        return validFor(request);
      });
      const app = await createStubApp(stub);
      try {
        const token = await login(app, TEST_AUTHOR);
        await prepareDraft(app, token);
        const preview = await http(app, {
          method: 'POST',
          url: '/v1/me/style-profile/preview',
          token,
          payload: {},
        });
        assert.equal(preview.status, 502, `${kind}: ${JSON.stringify(preview.body)}`);
        assert.equal(preview.body.error.code, 'AI_PROVIDER_ERROR');
        assert.deepEqual(
          stub.calls.map((call) => call.route),
          ['cheap', 'cheap'],
          `${kind}: provider error/timeout не переводит на primary`,
        );
        const events = await sqlRows<{ attempt: number; model: string; status: string; error_code: string }>(
          `SELECT attempt, model, status, error_code FROM job_events
            WHERE event = 'style_profile.llm.call' ORDER BY id`,
        );
        assert.equal(events.length, 2);
        for (const event of events) {
          assert.equal(event.model, 'test-flash', `${kind}: модель фактического route cheap`);
          assert.equal(event.status, 'failed');
          assert.equal(event.error_code, 'AI_PROVIDER_ERROR');
        }
        assert.equal(stub.storeCalls, 0, `${kind}: ошибки не кэшируются`);
      } finally {
        await app.close();
      }
    }
  },
);

test(
  'fix-24: невалидные обе попытки → 422 с issues последней; ошибка на primary пишет модель primary',
  { skip },
  async () => {
    await resetDatabase();
    const stub = new PreviewStub((request) =>
      request.route === 'cheap'
        ? { content: '{"variants": [', toolCalls: [], usage: USAGE, model: 'test-flash', finishReason: 'stop' }
        : {
            content: JSON.stringify({ variants: {}, style_prompt: '' }),
            toolCalls: [],
            usage: USAGE,
            model: 'test-pro',
            finishReason: 'stop',
          },
    );
    const app = await createStubApp(stub);
    try {
      const token = await login(app, TEST_AUTHOR);
      await prepareDraft(app, token);
      const preview = await http(app, {
        method: 'POST',
        url: '/v1/me/style-profile/preview',
        token,
        payload: {},
      });
      assert.equal(preview.status, 422, JSON.stringify(preview.body));
      assert.equal(preview.body.error.code, 'AI_INVALID_OUTPUT');
      assert.deepEqual(
        stub.calls.map((call) => call.route),
        ['cheap', 'primary'],
      );
      const details = preview.body.error.details;
      assert.equal(details.attempts, 2);
      assert.ok(details.issues.length > 0);
      assert.ok(details.issues.every((issue: { code: string }) => issue.code === 'schema'), 'issues последней попытки');
      const events = await sqlRows<{ attempt: number; model: string; status: string; payload: { issues?: unknown[] } }>(
        `SELECT attempt, model, status, payload FROM job_events
          WHERE event = 'style_profile.llm.call' ORDER BY id`,
      );
      assert.equal(events.length, 2);
      assert.equal(events[0]!.model, 'test-flash');
      assert.equal(events[1]!.model, 'test-pro');
      assert.deepEqual(events[1]!.payload.issues, details.issues);
      assert.ok(
        (events[0]!.payload.issues ?? []).some((issue: any) => issue.code === 'json'),
        'первая попытка — json',
      );
    } finally {
      await app.close();
    }
  },
);

test(
  'fix-24: provider error на primary после невалидного cheap — 502, модель primary, без маскировки',
  { skip },
  async () => {
    await resetDatabase();
    const stub = new PreviewStub((request) => {
      if (request.route === 'cheap') {
        return { content: '{"variants": [', toolCalls: [], usage: USAGE, model: 'test-flash', finishReason: 'stop' };
      }
      throw new LlmProviderError('stub: провайдер недоступен', USAGE, 'fake_error', 'fake');
    });
    const app = await createStubApp(stub);
    try {
      const token = await login(app, TEST_AUTHOR);
      await prepareDraft(app, token);
      const preview = await http(app, {
        method: 'POST',
        url: '/v1/me/style-profile/preview',
        token,
        payload: {},
      });
      assert.equal(preview.status, 502, JSON.stringify(preview.body));
      assert.equal(preview.body.error.code, 'AI_PROVIDER_ERROR');
      const events = await sqlRows<{ attempt: number; model: string; status: string }>(
        `SELECT attempt, model, status FROM job_events
          WHERE event = 'style_profile.llm.call' ORDER BY id`,
      );
      assert.deepEqual(
        events.map((event) => [event.attempt, event.model, event.status]),
        [
          [1, 'test-flash', 'invalid'],
          [2, 'test-pro', 'failed'],
        ],
      );
    } finally {
      await app.close();
    }
  },
);

test(
  'fix-24: cache hit повторного preview — cost_usd=0 и дневной бюджет не растёт; кэш не перезаписывается',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({
      ...FAST,
      FAKE_LLM_MODE: 'success',
      AI_CACHE_ENABLED: 'true',
    });
    t.after(() => runtime.close());
    const app = runtime.app;
    const token = await login(app, TEST_AUTHOR);
    await prepareDraft(app, token);

    const first = await http(app, {
      method: 'POST',
      url: '/v1/me/style-profile/preview',
      token,
      payload: {},
    });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const firstEvents = await sqlRows<{ cost_usd: number | null; status: string; model: string }>(
      `SELECT cost_usd, status, model FROM job_events WHERE event = 'style_profile.llm.call' ORDER BY id`,
    );
    assert.equal(firstEvents.length, 1);
    assert.equal(firstEvents[0]!.status, 'completed');
    assert.ok((firstEvents[0]!.cost_usd ?? 0) > 0, 'первый preview (miss) стоит денег');
    const costAfterFirst = await sqlRows<{ total: number }>(
      `SELECT COALESCE(SUM(cost_usd), 0)::float8 AS total FROM job_events WHERE event = 'style_profile.llm.call'`,
    );

    const second = await http(app, {
      method: 'POST',
      url: '/v1/me/style-profile/preview',
      token,
      payload: {},
    });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    const secondEvents = await sqlRows<{ cost_usd: number | null; status: string; model: string }>(
      `SELECT cost_usd, status, model FROM job_events WHERE event = 'style_profile.llm.call' ORDER BY id`,
    );
    assert.equal(secondEvents.length, 2);
    assert.equal(secondEvents[1]!.status, 'completed');
    assert.equal(secondEvents[1]!.model, 'fake-llm');
    assert.equal(secondEvents[1]!.cost_usd, 0, 'cache hit: cost_usd=0');
    const costAfterSecond = await sqlRows<{ total: number }>(
      `SELECT COALESCE(SUM(cost_usd), 0)::float8 AS total FROM job_events WHERE event = 'style_profile.llm.call'`,
    );
    assert.equal(costAfterSecond[0]!.total, costAfterFirst[0]!.total, 'дневной бюджет не вырос');
    const cacheRows = await sqlRows<{ hit_count: number }>(`SELECT hit_count FROM ai_response_cache`);
    assert.equal(cacheRows.length, 1, 'кэш не перезаписан');
    assert.ok(cacheRows[0]!.hit_count >= 1, 'cache hit учтён');
  },
);

test(
  'fix-24: [STYLE] в storyboard.v3 tools (перехват messages) и assistant (fake) — активный style_prompt/вариант; порядок слоёв сохранён',
  { skip },
  async () => {
    await resetDatabase();
    applyTestEnv({
      ...FAST,
      FAKE_LLM_MODE: 'success',
      FAKE_LLM_STAGE: 'idea',
      JOBS_QUEUE_NAME: `reels-test-${randomUUID().slice(0, 8)}`,
      RAG_QUEUE_NAME: `reels-rag-test-${randomUUID().slice(0, 8)}`,
      RENDER_QUEUE_NAME: `reels-render-test-${randomUUID().slice(0, 8)}`,
    });
    const capture = new CapturingFake(new FakeLlmClient(new AppConfigService()));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LLM_CLIENT)
      .useValue(capture)
      .overrideProvider(AI_CACHE_WRITER)
      .useValue(capture)
      .compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({
        skipMiddie: true,
        logger: false,
        requestIdHeader: false,
        genReqId: (req: { headers: Record<string, string | string[] | undefined> }) =>
        resolveTraceId(req.headers[TRACE_HEADER]),
      }),
      { logger: false, abortOnError: false },
    );
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
        validationError: { target: false, value: false },
        exceptionFactory: validationExceptionFactory,
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    if (!address || typeof address === 'string') throw new Error('Нет адреса тестового HTTP');
    setTestBaseUrl(app, `http://127.0.0.1:${address.port}`);
    const worker = app.get(WorkerService);
    await worker.start();
    try {
      const token = await login(app, TEST_AUTHOR);
      const put = await http(app, {
        method: 'PUT',
        url: '/v1/me/style-profile',
        token,
        payload: { answers: styleAnswers() },
      });
      assert.equal(put.status, 200, JSON.stringify(put.body));
      const preview = await http(app, {
        method: 'POST',
        url: '/v1/me/style-profile/preview',
        token,
        payload: {},
      });
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      const activate = await http(app, {
        method: 'POST',
        url: '/v1/me/style-profile/activate',
        token,
        payload: { version_id: preview.body.draft.id },
      });
      assert.equal(activate.status, 200, JSON.stringify(activate.body));
      const activeStylePrompt = activate.body.active_version.style_prompt as string;
      const activeVariant = activate.body.active_version.variants.humor['2'] as string;
      assert.ok(activeStylePrompt.length > 0);
      assert.ok(activeVariant.length > 0);

      const created = await createJob(
        app,
        token,
        SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card,
        randomUUID(),
      );
      assert.equal(created.status, 202, JSON.stringify(created.body));
      const awaiting = await waitForJob(app, token, created.body.job_id, ['awaiting_selection', 'failed']);
      assert.equal(awaiting.status, 'awaiting_selection', JSON.stringify(awaiting.error));
      const selection = await http(app, {
        method: 'POST',
        url: `/v1/jobs/${created.body.job_id}/select-idea`,
        token,
        headers: { 'idempotency-key': randomUUID() },
        payload: { idea_id: awaiting.ideas[0].idea_id },
      });
      assert.equal(selection.status, 202, JSON.stringify(selection.body));
      const scriptJob = await waitForJob(app, token, created.body.job_id, ['awaiting_script', 'failed']);
      assert.equal(scriptJob.status, 'awaiting_script', JSON.stringify(scriptJob.error));
      const variant = (scriptJob.script_variants as Array<{ id: string; status: string }>).find(
        (item) => item.status === 'active',
      );
      assert.ok(variant);
      const picked = await selectScriptVariant(app, token, created.body.job_id, variant!.id);
      assert.equal(picked.status, 202, JSON.stringify(picked.body));
      const finished = await waitForJob(app, token, created.body.job_id, ['succeeded', 'failed']);
      // Без медиа-ассетов storyboard.v3 может не пройти валидацию; важен сам вызов LLM.
      assert.ok(finished.status === 'failed' || finished.status === 'succeeded');

      const storyboardRequest = capture.chats.find(
        (request) =>
          Array.isArray(request.tools) &&
          request.messages.some(
            (message) => message.role === 'system' && message.content.includes('[STORYBOARD_V3_TOOLS]'),
          ),
      );
      assert.ok(storyboardRequest, 'storyboard.v3 tools LLM-вызов был');
      const storyboardSystem = storyboardRequest!.messages.find((message) => message.role === 'system')!
        .content;
      assert.ok(storyboardSystem.includes('[STYLE]'), 'storyboard system содержит [STYLE]');
      assert.ok(storyboardSystem.includes(activeStylePrompt), 'storyboard: активный style_prompt');
      assert.ok(storyboardSystem.includes(activeVariant), 'storyboard: выбранный variant_text');
      assert.ok(storyboardSystem.includes(JSON.stringify(STORYBOARD_V3_SCHEMA)), 'storyboard: JSON-схема');
      const order = ['[SYSTEM]', '[INVARIANTS]', '[STYLE]', '[PROFILE]', '[DESIGN_CODE]'];
      let cursor = -1;
      for (const marker of order) {
        const index = storyboardSystem.indexOf(marker);
        assert.ok(index > cursor, `storyboard: ${marker} в порядке слоёв`);
        cursor = index;
      }

      capture.chats.length = 0;
      const assistant = await http(app, {
        method: 'POST',
        url: '/v1/assistant/chat',
        token,
        headers: { 'idempotency-key': randomUUID() },
        payload: { message: 'Привет, что умеешь?' },
      });
      assert.equal(assistant.status, 200, JSON.stringify(assistant.body));
      const assistantRequest = capture.chats.find((request) =>
        request.messages.some(
          (message) => message.role === 'system' && message.content.includes('[TURN_CONTEXT]'),
        ),
      );
      assert.ok(assistantRequest, 'assistant LLM-вызов был');
      const assistantSystem = assistantRequest!.messages.find((message) => message.role === 'system')!
        .content;
      assert.ok(assistantSystem.includes('[STYLE]'), 'assistant system содержит [STYLE]');
      assert.ok(assistantSystem.includes(activeStylePrompt), 'assistant: активный style_prompt');
      assert.ok(assistantSystem.includes(activeVariant), 'assistant: выбранный variant_text');
    } finally {
      worker.stop();
      await app.close();
    }
  },
);
