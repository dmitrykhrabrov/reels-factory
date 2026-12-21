import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ASSISTANT_TOOL_ARG_SCHEMAS, ASSISTANT_TOOL_NAMES } from '@reels/contracts';
import type { AppConfigService } from '../../src/config';
import { DeepSeekLlmClient, providerToolName } from '../../src/ai/deepseek-llm.client';
import { LlmProviderError, LlmTimeoutError, type LlmChatRequest, type LlmToolDefinition } from '../../src/ai/llm.port';
import {
  pickSafeProviderDetails,
  providerErrorDetails,
  providerTimeoutDetails,
} from '../../src/assistant/provider-diagnostics';
import {
  safeMonitoringProvider,
  safeMonitoringProviderCode,
  safeMonitoringProviderStatus,
  safeMonitoringProviderType,
} from '../../src/monitoring/monitoring-diagnostics';

const SECRET = 'RAW_PROVIDER_BODY sk-live-secret-0123456789';

function config(overrides: Record<string, unknown> = {}): AppConfigService {
  return {
    get: () => ({
      LLM_API_KEY: 'test-api-key',
      LLM_BASE_URL: 'https://llm.invalid',
      LLM_MODEL: 'deepseek-chat',
      AI_STAGE_TIMEOUT_MS: 1000,
      ...overrides,
    }),
  } as unknown as AppConfigService;
}

function chatRequest(overrides: Partial<LlmChatRequest> = {}): LlmChatRequest {
  return {
    messages: [{ role: 'user', content: 'что ты умеешь?' }],
    tools: [{ name: 'templates.find', description: 'find', parameters: { type: 'object' } }],
    timeoutMs: 1000,
    ...overrides,
  };
}

test('F-14 adapter: network — безопасный provider_code/type, сырое сообщение fetch не утекает', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = (async () => {
    throw new TypeError(`fetch failed: ENOTFOUND ${SECRET}`);
  }) as typeof fetch;

  const client = new DeepSeekLlmClient(config());
  await assert.rejects(
    () => client.chat(chatRequest()),
    (error: unknown) => {
      assert.ok(error instanceof LlmProviderError);
      assert.equal(error.providerCode, 'network');
      assert.equal(error.providerType, 'network');
      assert.equal(error.providerStatus, undefined);
      assert.ok(!error.message.includes('RAW_PROVIDER_BODY'));
      assert.ok(!error.message.includes('sk-live-secret'));
      return true;
    },
  );
});

test('F-14 adapter: HTTP 401 — provider_status только числом, тело/ключ не попадают в ошибку', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = (async () =>
    new Response(SECRET, { status: 401, headers: { 'content-type': 'text/plain' } })) as typeof fetch;

  const client = new DeepSeekLlmClient(config());
  await assert.rejects(
    () => client.chat(chatRequest()),
    (error: unknown) => {
      assert.ok(error instanceof LlmProviderError);
      assert.equal(error.providerCode, 'http_error');
      assert.equal(error.providerType, 'http');
      assert.equal(error.providerStatus, 401);
      assert.equal(error.message, 'AI-провайдер вернул HTTP 401');
      assert.ok(!error.message.includes('sk-live-secret'));
      return true;
    },
  );
});

test('F-14 adapter: timeout — управляемый LlmTimeoutError (AI_TIMEOUT), без сырого текста', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = (async () => {
    const error = new Error(`aborted ${SECRET}`);
    error.name = 'TimeoutError';
    throw error;
  }) as typeof fetch;

  const client = new DeepSeekLlmClient(config());
  await assert.rejects(
    () => client.chat(chatRequest()),
    (error: unknown) => {
      assert.ok(error instanceof LlmTimeoutError);
      assert.equal(error.code, 'AI_TIMEOUT');
      assert.ok(!error.message.includes('sk-live-secret'));
      return true;
    },
  );
});

test('F-14 adapter: missing_api_key — безопасная config-ошибка без вызова сети', async () => {
  const client = new DeepSeekLlmClient(config({ LLM_API_KEY: '' }));
  await assert.rejects(
    () => client.chat(chatRequest()),
    (error: unknown) => {
      assert.ok(error instanceof LlmProviderError);
      assert.equal(error.providerCode, 'missing_api_key');
      assert.equal(error.providerType, 'config');
      return true;
    },
  );
});

test('F-14 adapter (ADR-025): имена 12 tools провайдер-безопасны и маппятся обратно в allowlist', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const captured: { body?: Record<string, unknown> } = {};
  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    captured.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: '',
              tool_calls: [
                { id: 'call_1', function: { name: 'templates_find', arguments: '{"query":"x"}' } },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 2 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;

  const tools: LlmToolDefinition[] = ASSISTANT_TOOL_NAMES.map((name) => ({
    name,
    description: name,
    parameters: ASSISTANT_TOOL_ARG_SCHEMAS[name],
  }));
  const client = new DeepSeekLlmClient(config());
  const result = await client.chat(chatRequest({ tools, messages: [{ role: 'user', content: 'что ты умеешь?' }] }));

  const capturedBody = captured.body;
  assert.ok(capturedBody);
  const sentTools = capturedBody.tools as Array<{ type: string; function: { name: string } }>;
  assert.equal(sentTools.length, 12, 'allowlist 8→12 по ADR-025');
  const sentNames = sentTools.map((tool) => tool.function.name);
  for (const name of sentNames) {
    assert.match(name, /^[a-zA-Z0-9_-]{1,64}$/, `имя ${name} допустимо для провайдера`);
    assert.ok(!name.includes('.'), 'точка не отправляется провайдеру');
  }
  assert.equal(new Set(sentNames).size, 12, 'алиасы не конфликтуют');
  assert.equal(capturedBody.tool_choice, 'auto');
  assert.deepEqual(sentNames, ASSISTANT_TOOL_NAMES.map(providerToolName));
  // Ответ модели с алиасом возвращается в каноническом имени allowlist.
  assert.equal(result.toolCalls[0]?.name, 'templates.find');
  // Сырые тела/ключи не попадают в результат.
  assert.ok(!JSON.stringify(result).includes('sk-live-secret'));
});

test('F-14: providerErrorDetails/pickSafeProviderDetails не пропускают raw message/stack/лишние поля', () => {
  const error = new LlmProviderError(SECRET, undefined, 'http_error', 'http', 429);
  const details = providerErrorDetails(error, 'deepseek', 'assistant', 2);
  assert.deepEqual(details, {
    stage: 'assistant',
    attempt: 2,
    provider: 'deepseek',
    provider_code: 'http_error',
    provider_type: 'http',
    provider_status: 429,
  });
  const fallback = providerErrorDetails(new Error(SECRET), 'deepseek', 'assistant', 1);
  assert.deepEqual(fallback, {
    stage: 'assistant',
    attempt: 1,
    provider: 'deepseek',
    provider_code: 'unexpected',
    provider_type: 'unknown',
  });
  assert.deepEqual(providerTimeoutDetails('fake', 'assistant', 1, 5000, 'stage_timeout'), {
    stage: 'assistant',
    attempt: 1,
    provider: 'fake',
    timeout_ms: 5000,
    type: 'stage_timeout',
  });

  const picked = pickSafeProviderDetails({
    ...details,
    message: SECRET,
    raw_response: SECRET,
    stack: SECRET,
    provider_code: 'http_error',
    provider_type: 'http',
    provider_status: 401,
    provider: 'deepseek',
  });
  assert.deepEqual(picked, {
    stage: 'assistant',
    attempt: 2,
    provider: 'deepseek',
    provider_code: 'http_error',
    provider_type: 'http',
    provider_status: 401,
  });
  assert.deepEqual(pickSafeProviderDetails({ provider_code: SECRET, provider_type: 'raw', provider_status: 999 }), {});
});

test('F-14 monitoring: whitelist provider-полей (закрытые коды/типы, HTTP 100..599)', () => {
  assert.equal(safeMonitoringProvider('deepseek'), 'deepseek');
  assert.equal(safeMonitoringProvider(SECRET), null);
  assert.equal(safeMonitoringProviderCode('http_error'), 'http_error');
  assert.equal(safeMonitoringProviderCode(SECRET), null);
  assert.equal(safeMonitoringProviderType('http'), 'http');
  assert.equal(safeMonitoringProviderType('raw-body'), null);
  assert.equal(safeMonitoringProviderStatus(429), 429);
  assert.equal(safeMonitoringProviderStatus('401'), 401);
  assert.equal(safeMonitoringProviderStatus(999), null);
  assert.equal(safeMonitoringProviderStatus(SECRET), null);
});

function sourceText(relative: string): string {
  const candidates = [
    path.resolve(process.cwd(), relative),
    path.resolve(process.cwd(), '../..', relative),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  assert.ok(found, `Файл не найден: ${relative}`);
  return fs.readFileSync(found, 'utf8');
}

test('F-14 UI: web/mobile ErrorNotice показывают безопасные provider-поля, MonitoringPanel — в detail', () => {
  const webErrors = sourceText('apps/web/src/lib/errors.ts');
  for (const field of ['provider_code', 'provider_type', 'provider_status', 'stage', 'attempt']) {
    assert.ok(webErrors.includes(field), `web errors whitelist должен содержать ${field}`);
  }
  const mobileErrors = sourceText('apps/mobile/src/errors.ts');
  for (const field of ['provider_code', 'provider_type', 'provider_status']) {
    assert.ok(mobileErrors.includes(field), `mobile errors whitelist должен содержать ${field}`);
  }
  const mobileNotice = sourceText('apps/mobile/src/components/ErrorNotice.tsx');
  assert.ok(mobileNotice.includes('extractErrorDetails'), 'mobile ErrorNotice показывает whitelist details');
  const monitoring = sourceText('apps/web/src/components/MonitoringPanel.tsx');
  for (const field of ['provider_code', 'provider_type', 'provider_status']) {
    assert.ok(monitoring.includes(field), `MonitoringPanel показывает ${field}`);
  }
  for (const forbidden of ['raw_response', 'error_details', 'prompt_sha256']) {
    assert.ok(!monitoring.includes(forbidden), `MonitoringPanel не рендерит сырое поле ${forbidden}`);
  }
});

test('Day 34 adapter: DeepSeek thinking disabled — иначе reasoning_content съедает max_tokens и content пустой', async (t) => {
  const originalFetch = globalThis.fetch;
  let requestBody: any = null;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    requestBody = JSON.parse(String(init?.body ?? '{}'));
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 2 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
  const client = new DeepSeekLlmClient(config());
  await client.chat(chatRequest());
  assert.deepEqual(requestBody.thinking, { type: 'disabled' });
});
