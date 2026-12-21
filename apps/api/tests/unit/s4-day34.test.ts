import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadConfig, type AppConfig, type AppConfigService } from '../../src/config';
import { AppError } from '../../src/common/errors';
import { PrometheusService } from '../../src/metrics/prometheus.service';
import { LlmRoutedClient, ConfigLlmModelResolver } from '../../src/ai/llm-routed.client';
import { LlmCacheService, computeAiCacheKey, canonicalJson, cacheMessages, isValidCachedResponse } from '../../src/ai/llm-cache.service';
import { cacheKeyInputForChat, cacheKeyInputForComplete, effectiveChatRoute } from '../../src/ai/ai-cache.policy';
import { llmCostUsdForModel, modelPrices, resolveLlmModel } from '../../src/ai/ai-cost';
import { AiRateLimitService } from '../../src/ai/ai-rate-limit.service';
import { AiSemaphoreBusyError, LlmSemaphoreService } from '../../src/ai/llm-semaphore.service';
import type { LlmChatRequest, LlmChatResult, LlmClient, LlmRequest, LlmResult } from '../../src/ai/llm.port';
import type { DatabaseService } from '../../src/database/database.service';

/** Конфиг Day 34: pro/flash, кэш выключен по умолчанию в fake (FR-D34-15). */
function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfigService {
  const base: Record<string, string | undefined> = {
    DATABASE_URL: 'postgresql://postgres@127.0.0.1:55442/reels_tester',
    JWT_SECRET: 'test-secret-0123456789abcdef0123456789abcdef',
    LLM_PROVIDER: 'deepseek',
    LLM_MODEL: 'deepseek-v4-pro',
    LLM_CHEAP_MODEL: 'deepseek-flash',
    LLM_BASE_URL: 'https://api.deepseek.com',
    AI_INPUT_PRICE_PER_1M_USD: '0.66',
    AI_OUTPUT_PRICE_PER_1M_USD: '1.98',
    AI_CHEAP_INPUT_PRICE_PER_1M_USD: '0.15',
    AI_CHEAP_OUTPUT_PRICE_PER_1M_USD: '0.60',
    AI_CACHE_ENABLED: 'true',
    AI_CACHE_TTL_SEC: '86400',
    AI_CACHE_MAX_ENTRIES: '10000',
    RATE_LIMIT_AI_PER_MIN: '20',
    AI_CONCURRENCY: '2',
    AI_QUEUE_WAIT_TIMEOUT_MS: '120000',
    ...overrides,
  };
  const env = Object.fromEntries(Object.entries(base).filter(([, value]) => value !== undefined));
  const config = loadConfig(env as NodeJS.ProcessEnv);
  return { config, get: () => config, fatalIssues: () => [] } as unknown as AppConfigService;
}

function fakeInner(overrides: {
  provider?: string;
  model?: string;
  complete?: (request: LlmRequest) => Promise<LlmResult>;
  chat?: (request: LlmChatRequest) => Promise<LlmChatResult>;
} = {}): LlmClient & { completeCalls: LlmRequest[]; chatCalls: LlmChatRequest[] } {
  const completeCalls: LlmRequest[] = [];
  const chatCalls: LlmChatRequest[] = [];
  const client = {
    provider: overrides.provider ?? 'deepseek',
    model: overrides.model ?? 'deepseek-v4-pro',
    completeCalls,
    chatCalls,
    async complete(request: LlmRequest): Promise<LlmResult> {
      completeCalls.push(request);
      if (overrides.complete) return overrides.complete(request);
      return {
        content: JSON.stringify({ ideas: [] }),
        usage: { prompt_tokens: 1000, completion_tokens: 500 },
        model: request.model ?? this.model,
      };
    },
    async chat(request: LlmChatRequest): Promise<LlmChatResult> {
      chatCalls.push(request);
      if (overrides.chat) return overrides.chat(request);
      return {
        content: '{"answer":"ok"}',
        toolCalls: [],
        usage: { prompt_tokens: 1000, completion_tokens: 500 },
        finishReason: 'stop',
        model: request.model ?? this.model,
      };
    },
  };
  return client as unknown as LlmClient & { completeCalls: LlmRequest[]; chatCalls: LlmChatRequest[] };
}

/** In-memory LlmCacheService подмена: эмулирует get/set без БД. */
class MemoryCache extends LlmCacheService {
  readonly rows = new Map<string, { response: any; model: string; lastUsedAt: number; hitCount: number; expiresAt: number | null }>();
  constructor(private readonly cfg: { get(): AppConfig }, private readonly prom: PrometheusService) {
    super(cfg as unknown as AppConfigService, {} as DatabaseService, prom);
  }
  override async lookup(cacheKey: string): Promise<any> {
    const row = this.rows.get(cacheKey);
    if (!row) return null;
    if (row.expiresAt !== null && row.expiresAt <= Date.now()) return null;
    row.hitCount += 1;
    row.lastUsedAt = Date.now();
    return { response: row.response, keyId: cacheKey, originalLatencyMs: null, originalModel: row.model };
  }
  override async set(params: any): Promise<void> {
    if (!this.enabled()) return;
    if (this.rows.has(params.cacheKey)) return;
    const ttl = this.cfg.get().AI_CACHE_TTL_SEC;
    this.rows.set(params.cacheKey, {
      response: params.response,
      model: params.model,
      lastUsedAt: Date.now(),
      hitCount: 0,
      expiresAt: ttl > 0 ? Date.now() + ttl * 1000 : null,
    });
  }
  async flush() {
    return this.rows.size;
  }
}

function makeRouted(overrides: Record<string, string | undefined> = {}, inner?: ReturnType<typeof fakeInner>) {
  const cfg = makeConfig(overrides);
  const prom = new PrometheusService(cfg, {} as DatabaseService);
  const cache = new MemoryCache(cfg, prom);
  const backend =
    inner ?? fakeInner({ model: cfg.get().LLM_PROVIDER === 'fake' ? 'fake-llm' : cfg.get().LLM_MODEL });
  const routed = new LlmRoutedClient(backend, cfg, cache, prom);
  return {
    cfg,
    prom,
    cache,
    backend,
    routed,
    completeCalls: backend.completeCalls,
    chatCalls: backend.chatCalls,
  };
}

const ideaRequest = (overrides: Partial<LlmRequest> = {}): LlmRequest => ({
  stage: 'idea',
  attempt: 1,
  messages: [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'user' },
  ],
  temperature: 0.7,
  maxTokens: 2000,
  schemaName: 'idea.v1',
  context: { template: {} as never, input: {} as never, settings: {} as never },
  route: 'cheap',
  ...overrides,
});

// ------------------------------------------------------------------ routing (FR-D34-01..07)

test('Day 34 routing: LLM_CHEAP_MODEL→flash, пустой cheap → pro; fake → fake-llm', () => {
  const c = makeConfig().get();
  assert.equal(resolveLlmModel(c, 'cheap'), 'deepseek-flash');
  assert.equal(resolveLlmModel(c, 'primary'), 'deepseek-v4-pro');
  assert.equal(resolveLlmModel(c, undefined), 'deepseek-v4-pro');
  const emptyCheap = makeConfig({ LLM_CHEAP_MODEL: '' }).get();
  assert.equal(resolveLlmModel(emptyCheap, 'cheap'), 'deepseek-v4-pro', 'пустой LLM_CHEAP_MODEL → всё на LLM_MODEL');
  const fakeCfg = makeConfig({ LLM_PROVIDER: 'fake' }).get();
  assert.equal(resolveLlmModel(fakeCfg, 'cheap'), 'fake-llm');
  assert.equal(resolveLlmModel(fakeCfg, 'primary'), 'fake-llm');
});

test('Day 34 router: complete(idea, route cheap) → cheap модель, фактическая модель в результате; script → primary', async () => {
  const { routed, completeCalls } = makeRouted();
  const idea = await routed.complete(ideaRequest());
  assert.equal(idea.model, 'deepseek-flash');
  assert.equal(completeCalls.at(-1)!.model, 'deepseek-flash');
  const script = await routed.complete(ideaRequest({ stage: 'script', route: 'primary', schemaName: 'script.v2' }));
  assert.equal(script.model, 'deepseek-v4-pro');
  assert.equal(completeCalls.at(-1)!.model, 'deepseek-v4-pro');
  // без route — primary (прочие/будущие вызовы).
  const other = await routed.complete(ideaRequest({ route: undefined, stage: 'storyboard', schemaName: 'storyboard.v2' }));
  assert.equal(other.model, 'deepseek-v4-pro');
});

test('Day 34 router: chat cheap только без tools (style-preview → flash; assistant tools → pro)', async () => {
  assert.equal(effectiveChatRoute('cheap', true), 'primary');
  assert.equal(effectiveChatRoute('cheap', false), 'cheap');
  const { routed } = makeRouted();
  const style = await routed.chat({
    messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }],
    temperature: 0.2,
    maxTokens: 1200,
    jsonResponse: true,
    timeoutMs: 1000,
    route: 'cheap',
    stage: 'style_profile',
  });
  assert.equal(style.model, 'deepseek-flash');
  const assistant = await routed.chat({
    messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }],
    tools: [{ name: 'knowledge.search', description: 'd', parameters: { type: 'object' } }],
    timeoutMs: 1000,
    route: 'cheap',
    stage: 'assistant',
  });
  assert.equal(assistant.model, 'deepseek-v4-pro', 'chat с tools всегда primary');
});

test('Day 34 routing: пустой LLM_CHEAP_MODEL → idea идёт на LLM_MODEL, стоимость по pro', async () => {
  const { routed, completeCalls, cfg } = makeRouted({ LLM_CHEAP_MODEL: '' });
  const idea = await routed.complete(ideaRequest({ route: 'cheap' }));
  assert.equal(idea.model, 'deepseek-v4-pro');
  assert.equal(completeCalls.at(-1)!.model, 'deepseek-v4-pro');
  assert.equal(llmCostUsdForModel(cfg.get(), idea.model, idea.usage), 0.00165);
});

test('Day 34 route resolver (LLM_MODEL_RESOLVER) — та же логика, что у обёртки', () => {
  const resolver = new ConfigLlmModelResolver(makeConfig());
  assert.equal(resolver.resolveModel('cheap'), 'deepseek-flash');
  assert.equal(resolver.resolveModel('primary'), 'deepseek-v4-pro');
  const empty = new ConfigLlmModelResolver(makeConfig({ LLM_CHEAP_MODEL: '' }));
  assert.equal(empty.resolveModel('cheap'), 'deepseek-v4-pro');
});

// ------------------------------------------------------------------ pricing (FR-D34-05)

test('Day 34 pricing: стоимость по фактической модели; дефолты цен 0.27/1.10 и 0.15/0.60 не меняются', () => {
  const c = makeConfig().get();
  assert.deepEqual(modelPrices(c, 'deepseek-v4-pro'), { input: 0.66, output: 1.98 });
  assert.deepEqual(modelPrices(c, 'deepseek-flash'), { input: 0.15, output: 0.6 });
  assert.equal(llmCostUsdForModel(c, 'deepseek-flash', { prompt_tokens: 1000, completion_tokens: 500 }), 0.00045);
  assert.equal(llmCostUsdForModel(c, 'deepseek-v4-pro', { prompt_tokens: 1000, completion_tokens: 500 }), 0.00165);
  // дефолты кода (без env) — история: 0.27/1.10 pro, 0.15/0.60 flash.
  const defaults = loadConfig({
    DATABASE_URL: 'postgresql://postgres@127.0.0.1:55442/reels_tester',
    JWT_SECRET: 'test-secret-0123456789abcdef0123456789abcdef',
    LLM_PROVIDER: 'deepseek',
  } as NodeJS.ProcessEnv);
  assert.equal(defaults.AI_INPUT_PRICE_PER_1M_USD, 0.27);
  assert.equal(defaults.AI_OUTPUT_PRICE_PER_1M_USD, 1.1);
  assert.equal(defaults.AI_CHEAP_INPUT_PRICE_PER_1M_USD, 0.15);
  assert.equal(defaults.AI_CHEAP_OUTPUT_PRICE_PER_1M_USD, 0.6);
  assert.equal(defaults.LLM_MODEL, 'deepseek-chat', 'дефолт LLM_MODEL в коде не меняется (prod задаётся env)');
});

// ------------------------------------------------------------------ cache key (FR-D34-08)

const keyInput = (overrides: Partial<Parameters<typeof computeAiCacheKey>[0]> = {}) => ({
  provider: 'deepseek',
  model: 'deepseek-flash',
  temperature: 0.7,
  max_tokens: 2000,
  schema_name: 'idea.v1',
  json_response: true,
  has_tools: false,
  messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'u' }],
  ...overrides,
});

test('Day 34 cache key: sha256 канонического JSON; одинаковый запрос → тот же ключ; любое поле меняет ключ', () => {
  const base = computeAiCacheKey(keyInput());
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(base, computeAiCacheKey(keyInput()));
  // канонический JSON: порядок ключей не влияет.
  assert.equal(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }));
  for (const change of [
    { provider: 'fake' },
    { model: 'deepseek-v4-pro' },
    { temperature: 0.2 },
    { max_tokens: 1500 },
    { schema_name: 'script.v2' },
    { schema_name: null },
    { json_response: false },
    { has_tools: true },
    { messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'u2' }] },
  ]) {
    assert.notEqual(computeAiCacheKey(keyInput(change)), base, `ключ меняется при ${JSON.stringify(change).slice(0, 60)}`);
  }
  // точная форма: v, provider, model, temperature, max_tokens, schema_name, json_response, has_tools, messages.
  const expected = createHash('sha256')
    .update(
      canonicalJson({
        v: 1,
        provider: 'deepseek',
        model: 'deepseek-flash',
        temperature: 0.7,
        max_tokens: 2000,
        schema_name: 'idea.v1',
        json_response: true,
        has_tools: false,
        messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'u' }],
      }),
    )
    .digest('hex');
  assert.equal(base, expected);
});

test('Day 34 cache key: время/trace/job/user не входят; tool-calls в сообщениях нормализуются без алиасов', () => {
  // Ключ не зависит от attempt/traceId/jobId: в ключ входят только 9 полей выше.
  const messages = cacheMessages([
    { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'search_music', arguments: '{"query":"x"}' }] },
    { role: 'tool', toolCallId: 'c1', name: 'search_music', content: '{"ok":true}' },
  ]);
  assert.deepEqual(messages, [
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', name: 'search_music', arguments: '{"query":"x"}' }] },
    { role: 'tool', tool_call_id: 'c1', name: 'search_music', content: '{"ok":true}' },
  ]);
  const a = computeAiCacheKey(keyInput({ has_tools: true, messages }));
  const b = computeAiCacheKey(keyInput({ has_tools: true, messages }));
  assert.equal(a, b);
});

test('Day 34 cache key policy: complete → json_response=true schema_name; chat с tools → json_response=false', () => {
  const complete = cacheKeyInputForComplete('deepseek', 'deepseek-flash', ideaRequest());
  assert.equal(complete.json_response, true);
  assert.equal(complete.has_tools, false);
  assert.equal(complete.schema_name, 'idea.v1');
  assert.equal(complete.temperature, 0.7);
  assert.equal(complete.max_tokens, 2000);
  const chatTools = cacheKeyInputForChat('deepseek', {
    model: 'deepseek-v4-pro',
    temperature: 0.2,
    maxTokens: 1500,
    jsonResponse: true,
    tools: [{ name: 't', description: 'd', parameters: { type: 'object' } }],
    messages: [{ role: 'system', content: 's' }],
  });
  assert.equal(chatTools.json_response, false);
  assert.equal(chatTools.has_tools, true);
  assert.equal(chatTools.schema_name, null);
  const chatStyle = cacheKeyInputForChat('deepseek', {
    model: 'deepseek-flash',
    jsonResponse: true,
    messages: [{ role: 'system', content: 's' }],
  });
  assert.equal(chatStyle.json_response, true);
  assert.equal(chatStyle.temperature, 0.2, 'дефолт temperature как у провайдера');
  assert.equal(chatStyle.max_tokens, 1200, 'дефолт max_tokens как у провайдера');
});

// ------------------------------------------------------------------ cache hit/store (FR-D34-11..17)

test('Day 34 cache: miss → провайдер вызван; после записи тот же запрос → hit без вызова, cost 0 не в jobs', async () => {
  const { routed, completeCalls, cache, prom } = makeRouted();
  const req = ideaRequest();
  const first = await routed.complete(req);
  assert.equal(first.cacheHit, undefined);
  assert.equal(completeCalls.length, 1);
  assert.equal(cache.rows.size, 0, 'обёртка сама не пишет кэш (только после валидации)');
  // запись после «валидации»
  await routed.storeCacheResponse({
    keyInput: cacheKeyInputForComplete('deepseek', first.model!, req),
    stage: 'idea',
    content: first.content,
    usage: first.usage,
    toolCalls: [],
    finishReason: null,
  });
  assert.equal(cache.rows.size, 1);
  const second = await routed.complete(req);
  assert.equal(second.cacheHit, true);
  assert.equal(second.cacheKey?.length, 64);
  assert.equal(completeCalls.length, 1, 'провайдер на hit не вызывается');
  assert.equal(second.content, first.content);
  assert.deepEqual(second.usage, first.usage);
  const row = [...cache.rows.values()][0]!;
  assert.equal(row.hitCount, 1, 'hit обновляет hit_count');
  const text = await prom.render();
  // miss job-стадии (idea) записывается обёрткой один раз (события miss нет);
  // hit job-стадии пишется из события ai.cache.hit (события-метрики) — см. Prometheus-тест.
  assert.match(text, /reels_ai_cache_requests_total\{kind="llm",result="miss",stage="idea"\} 1/);
  assert.doesNotMatch(text, /reels_ai_cache_requests_total\{[^}]*result="hit"[^}]*stage="idea"/);
});

test('Day 34 cache: смена модели → новый ключ → miss (провайдер вызван); кэш выключен (fake default) → провайдер каждый раз', async () => {
  const { routed, completeCalls, cache } = makeRouted();
  const req = ideaRequest();
  const first = await routed.complete(req);
  await routed.storeCacheResponse({
    keyInput: cacheKeyInputForComplete('deepseek', first.model!, req),
    stage: 'idea',
    content: first.content,
    usage: first.usage,
  });
  const otherModel = await routed.complete(ideaRequest({ route: 'primary' }));
  assert.equal(otherModel.cacheHit, undefined);
  assert.equal(completeCalls.length, 2);
  // LLM_PROVIDER=fake: AI_CACHE_ENABLED=false по умолчанию (FR-D34-15).
  const fakeCfg = loadConfig({
    DATABASE_URL: 'postgresql://postgres@127.0.0.1:55442/reels_tester',
    JWT_SECRET: 'test-secret-0123456789abcdef0123456789abcdef',
    LLM_PROVIDER: 'fake',
  } as NodeJS.ProcessEnv);
  assert.equal(fakeCfg.AI_CACHE_ENABLED, false, 'в fake кэш выключен по умолчанию');
  const realCfg = loadConfig({
    DATABASE_URL: 'postgresql://postgres@127.0.0.1:55442/reels_tester',
    JWT_SECRET: 'test-secret-0123456789abcdef0123456789abcdef',
    LLM_PROVIDER: 'deepseek',
  } as NodeJS.ProcessEnv);
  assert.equal(realCfg.AI_CACHE_ENABLED, true, 'вне fake кэш включён по умолчанию');
  const explicit = makeConfig({ LLM_PROVIDER: 'fake', AI_CACHE_ENABLED: 'true' }).get();
  assert.equal(explicit.AI_CACHE_ENABLED, true, 'явный AI_CACHE_ENABLED=true в fake');
  void cache;
});

test('Day 34 cache: TTL — истёкшая запись не hit; TTL=0 — не истекает', async () => {
  const { routed, cache } = makeRouted({ AI_CACHE_TTL_SEC: '1' });
  const req = ideaRequest();
  const first = await routed.complete(req);
  await routed.storeCacheResponse({
    keyInput: cacheKeyInputForComplete('deepseek', first.model!, req),
    stage: 'idea',
    content: first.content,
    usage: first.usage,
  });
  assert.equal((await routed.complete(req)).cacheHit, true);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal((await routed.complete(req)).cacheHit, undefined, 'истёкшая запись — miss (провайдер вызван)');
  const noTtl = makeRouted({ AI_CACHE_TTL_SEC: '0' });
  const r2 = ideaRequest({ stage: 'script', schemaName: 'script.v2', route: 'primary' });
  const s = await noTtl.routed.complete(r2);
  await noTtl.routed.storeCacheResponse({
    keyInput: cacheKeyInputForComplete('deepseek', s.model!, r2),
    stage: 'script',
    content: s.content,
    usage: s.usage,
  });
  assert.equal(noTtl.cache.rows.size, 1);
  assert.equal([...noTtl.cache.rows.values()][0]!.expiresAt, null, 'TTL=0 → expires_at NULL');
  void cache;
});

test('Day 34 cache: валидность записи (isValidCachedResponse) — невалидный/пустой ответ не отдаётся как hit', () => {
  const valid = {
    content: '{"ideas":[]}',
    tool_calls: [],
    usage: { prompt_tokens: 1, completion_tokens: 2 },
    finish_reason: null,
  };
  assert.equal(isValidCachedResponse(valid), true);
  assert.equal(isValidCachedResponse({ ...valid, content: '' }), false, 'пустой ответ не кэшируется');
  assert.equal(isValidCachedResponse({ ...valid, content: undefined }), false);
  assert.equal(isValidCachedResponse({ ...valid, usage: { prompt_tokens: 'x' } }), false);
  assert.equal(isValidCachedResponse(null), false);
  assert.equal(isValidCachedResponse('str'), false);
  // tool-calls ответ (storyboard/assistant) валиден и кэшируется по решениям гейта.
  assert.equal(
    isValidCachedResponse({ ...valid, content: '', tool_calls: [{ id: 'c1', name: 'call', arguments: '{}' }] }),
    true,
  );
  assert.equal(isValidCachedResponse({ ...valid, tool_calls: [{ id: 'c1' }] }), false);
});

test('Day 34 cache: chat (tools) hit возвращает toolCalls и finish_reason; style chat hit тоже', async () => {
  const toolCall = { id: 'c1', name: 'search_music', arguments: '{"query":"музыка"}' };
  const inner = fakeInner({
    model: 'deepseek-v4-pro',
    chat: async (request) => ({
      content: '',
      toolCalls: [toolCall],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
      finishReason: 'tool_calls',
      model: request.model ?? 'deepseek-v4-pro',
    }),
  });
  const { routed: r, cache: c, chatCalls } = makeRouted({}, inner);
  const request: LlmChatRequest = {
    messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }],
    tools: [{ name: 'search_music', description: 'd', parameters: { type: 'object' } }],
    temperature: 0.2,
    maxTokens: 1500,
    timeoutMs: 1000,
    route: 'primary',
    stage: 'storyboard',
  };
  const first = await r.chat(request);
  assert.equal(first.model, 'deepseek-v4-pro');
  await r.storeCacheResponse({
    keyInput: cacheKeyInputForChat('deepseek', {
      model: first.model!,
      temperature: 0.2,
      maxTokens: 1500,
      tools: request.tools,
      messages: cacheMessages(request.messages),
    }),
    stage: 'storyboard',
    content: first.content,
    usage: first.usage,
    toolCalls: first.toolCalls,
    finishReason: first.finishReason,
  });
  const second = await r.chat(request);
  assert.equal(second.cacheHit, true);
  assert.deepEqual(second.toolCalls, [toolCall]);
  assert.equal(second.finishReason, 'tool_calls');
  assert.equal(chatCalls.length, 1, 'провайдер на hit не вызывается');
  assert.equal(c.rows.size, 1);
});

// ------------------------------------------------------------------ rate limit (FR-D34-22/23)

test('Day 34 rate limit: 21-й запрос за минуту → 429 RATE_LIMITED, details + retry_after_sec; per-user', () => {
  const cfg = makeConfig({ RATE_LIMIT_AI_PER_MIN: '3' });
  const prom = new PrometheusService(cfg, {} as DatabaseService);
  const limiter = new AiRateLimitService(cfg, prom);
  const now = 1_000_000;
  for (let i = 0; i < 3; i++) limiter.consume('user-a', 'jobs_create', now + i);
  assert.equal(limiter.count('user-a', now + 10), 3);
  let error: unknown;
  try {
    limiter.consume('user-a', 'jobs_create', now + 10);
  } catch (e) {
    error = e;
  }
  assert.ok(error instanceof AppError);
  const appError = error as AppError;
  assert.equal(appError.code, 'RATE_LIMITED');
  assert.equal(appError.status, 429);
  assert.equal(appError.details!.scope, 'rate_limit');
  assert.equal(appError.details!.limit, 3);
  assert.equal(appError.details!.window_sec, 60);
  assert.ok((appError.details!.retry_after_sec as number) >= 1);
  assert.ok(appError.message.includes('Повторите через'));
  // другой пользователь не отравлен.
  assert.doesNotThrow(() => limiter.consume('user-b', 'jobs_create', now + 10));
  // окно освободилось (60 с).
  assert.doesNotThrow(() => limiter.consume('user-a', 'jobs_create', now + 60_000));
});

test('Day 34 rate limit: RATE_LIMIT_AI_PER_MIN=0 — выключено; метрика rejected по закрытому endpoint', () => {
  const cfg = makeConfig({ RATE_LIMIT_AI_PER_MIN: '0' });
  const prom = new PrometheusService(cfg, {} as DatabaseService);
  const limiter = new AiRateLimitService(cfg, prom);
  for (let i = 0; i < 50; i++) assert.doesNotThrow(() => limiter.consume('u', 'jobs_create', 1000 + i));
  const cfg2 = makeConfig({ RATE_LIMIT_AI_PER_MIN: '1' });
  const prom2 = new PrometheusService(cfg2, {} as DatabaseService);
  const limiter2 = new AiRateLimitService(cfg2, prom2);
  limiter2.consume('u', 'assistant_chat', 1000);
  assert.throws(() => limiter2.consume('u', 'assistant_chat', 1001), /Слишком много запросов/);
  prom2.render().then((text) => {
    assert.match(text, /reels_rate_limit_rejected_total\{endpoint="assistant_chat"\} 1/);
    // неизвестный endpoint → other (без high-cardinality).
    limiter2.consume('v', 'assistant_chat', 1000);
    assert.throws(() => limiter2.consume('v', '/v1/secret/12345', 1001));
  });
});

// ------------------------------------------------------------------ semaphore (FR-D34-32)

test('Day 34 semaphore: AI_CONCURRENCY=1 — второй вызов ждёт; не дождался дедлайна → AiSemaphoreBusyError; release освобождает', async () => {
  const cfg = makeConfig({ AI_CONCURRENCY: '1' });
  const sem = new LlmSemaphoreService(cfg);
  const release1 = await sem.acquire(1000);
  assert.equal(sem.currentInFlight(), 1);
  // дедлайн ≤ 0 (не дождались семафора до дедлайна) → AiSemaphoreBusyError без таймера.
  await assert.rejects(() => sem.acquire(0), (error: unknown) => error instanceof AiSemaphoreBusyError);
  const waiting = sem.acquire(1000);
  release1();
  const release2 = await waiting;
  assert.equal(sem.currentInFlight(), 1);
  release2();
  assert.equal(sem.currentInFlight(), 0);
  // gauge/наблюдатели (mocked).
  const cfg0 = makeConfig({ AI_CONCURRENCY: '0' });
  const noLimit = new LlmSemaphoreService(cfg0);
  const r1 = await noLimit.acquire(10);
  const r2 = await noLimit.acquire(10);
  r1();
  r2();
  assert.equal(noLimit.currentInFlight(), 0, 'AI_CONCURRENCY=0 — без ограничения');
});

test('Day 34 semaphore: in-flight observer подключён (gauge reels_ai_semaphore_in_flight), вызов release идемпотентен', async () => {
  const cfg = makeConfig({ AI_CONCURRENCY: '2' });
  const prom = new PrometheusService(cfg, {} as DatabaseService);
  const sem = new LlmSemaphoreService(cfg);
  sem.setInFlightObserver((value) => prom.setSemaphoreInFlight(value));
  const release1 = await sem.acquire(100);
  const release2 = await sem.acquire(100);
  assert.equal(sem.currentInFlight(), 2);
  release1();
  release1(); // повторный release не уменьшает чужой слот.
  assert.equal(sem.currentInFlight(), 1);
  release2();
  assert.equal(sem.currentInFlight(), 0);
  const text = await prom.render();
  assert.match(text, /reels_ai_semaphore_in_flight 0/, 'gauge отрисован');
});

// ------------------------------------------------------------------ metrics (FR-D34-06/17/36)

test('Day 34 Prometheus: MODELS += deepseek-v4-pro/deepseek-flash; ai.cache.hit/ai.queue_timeout; unknown model → other', async () => {
  const cfg = makeConfig();
  const prom = new PrometheusService(cfg, {} as DatabaseService);
  prom.recordJobEvent({ event: 'ai.response', stage: 'idea', status: 'ok', model: 'deepseek-flash', promptTokens: 10, completionTokens: 5, costUsd: 0.0005, latencyMs: 10 });
  prom.recordJobEvent({ event: 'ai.response', stage: 'script', status: 'ok', model: 'deepseek-v4-pro', promptTokens: 20, completionTokens: 10, costUsd: 0.01, latencyMs: 20 });
  prom.recordJobEvent({ event: 'ai.response', stage: 'idea', status: 'ok', model: 'some-new-model', promptTokens: 1, completionTokens: 1, costUsd: 0, latencyMs: 1 });
  prom.recordJobEvent({ event: 'ai.cache.hit', stage: 'idea', status: 'ok', model: 'deepseek-flash', costUsd: 0, payload: { cached: true, cache_key: 'x' } });
  prom.recordJobEvent({ event: 'ai.queue_timeout', stage: 'idea', status: 'failed', errorCode: 'AI_QUEUE_TIMEOUT', payload: { queue_wait_ms: 120001, timeout_ms: 120000 } });
  const text = await prom.render();
  assert.match(text, /reels_ai_requests_total\{[^}]*model="deepseek-flash"/);
  assert.match(text, /reels_ai_requests_total\{[^}]*model="deepseek-v4-pro"/);
  assert.match(text, /reels_ai_requests_total\{[^}]*model="other"/, 'неизвестная модель → other');
  assert.match(text, /reels_ai_cost_usd_total\{[^}]*model="deepseek-v4-pro"[^}]*\} 0\.01/);
  assert.match(text, /reels_ai_cache_requests_total\{kind="llm",result="hit",stage="idea"\} 1/);
  assert.match(text, /reels_ai_queue_timeouts_total 1/);
  // Кэш-hit не увеличивает reels_ai_requests_total: requests для idea — только два явных ai.response.
  const ideaRequests = [...text.matchAll(/reels_ai_requests_total\{[^}]*stage="idea"[^}]*\} (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(ideaRequests.sort(), [1, 1], 'hit не считается как запрос модели');
  // нет high-cardinality labels: в рендере нет trace/job/user.
  assert.ok(!/trace_id=|job_id=|user_id=/.test(text));
});

test('Day 34 Prometheus: error_code AI_QUEUE_TIMEOUT в закрытом списке; RATE_LIMITED не ломает рендер', async () => {
  const cfg = makeConfig();
  const prom = new PrometheusService(cfg, {} as DatabaseService);
  prom.recordJobEvent({ event: 'retry.scheduled', stage: 'idea', errorCode: 'RATE_LIMITED' });
  const text = await prom.render();
  assert.match(text, /reels_ai_retries_total\{[^}]*reason="RATE_LIMITED"/);
  prom.incRateLimitRejected('jobs_create');
  const text2 = await prom.render();
  assert.match(text2, /reels_rate_limit_rejected_total\{endpoint="jobs_create"\} 1/);
});
