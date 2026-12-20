import test from 'node:test';
import assert from 'node:assert/strict';
import { AppConfigService } from '../../src/config';
import { FakeLlmClient } from '../../src/ai/fake-llm.client';
import {
  LlmProviderError,
  type GenerationContext,
  type LlmRequest,
} from '../../src/ai/llm.port';
import { validateIdeaOutput } from '../../src/ai/validation';
import { promptSources, quoteTemplate, sampleInput, sampleSettings } from '../support/fixtures';

process.env.DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/reels_test';
process.env.JWT_SECRET = 'unit-test-secret-0123456789abcdef0123456789';
process.env.LLM_PROVIDER = 'fake';

function client(mode: string, stage = 'idea', extra: Record<string, string> = {}): FakeLlmClient {
  process.env.FAKE_LLM_MODE = mode;
  process.env.FAKE_LLM_STAGE = stage;
  process.env.AI_STAGE_TIMEOUT_MS = extra.AI_STAGE_TIMEOUT_MS ?? '1000';
  process.env.FAKE_LLM_DELAY_MS = extra.FAKE_LLM_DELAY_MS ?? '20';
  return new FakeLlmClient(new AppConfigService());
}

function context(): GenerationContext {
  return { template: quoteTemplate, input: sampleInput, settings: sampleSettings };
}

function request(overrides: Partial<LlmRequest> = {}): LlmRequest {
  const composed = promptSources.length; // используем только для проверки, промпт в fake не важен
  void composed;
  return {
    stage: 'idea',
    attempt: 1,
    messages: [{ role: 'user', content: 'test' }],
    temperature: 0.7,
    maxTokens: 1000,
    schemaName: 'idea.v1',
    context: context(),
    ...overrides,
  };
}

test('fake success: валидные idea/script/storyboard и фиксированный usage', async () => {
  const fake = client('success');
  const idea = await fake.complete(request());
  assert.equal(idea.usage.prompt_tokens, 120);
  const validation = validateIdeaOutput(idea.content, sampleInput);
  assert.equal(validation.ok, true);

  const script = await fake.complete(request({ stage: 'script', schemaName: 'script.v1', attempt: 1 }));
  // script-заглушка fake не использует контекстную память, но JSON валиден по форме
  const parsed = JSON.parse(script.content);
  assert.equal(parsed.scenes.length, quoteTemplate.scene_count);

  const storyboard = await fake.complete(
    request({ stage: 'storyboard', schemaName: 'storyboard.v2', attempt: 1, context: { ...context(), script: { scenes: parsed.scenes } } }),
  );
  const sb = JSON.parse(storyboard.content);
  // D-15: только текстовые слоты, без сцен/таймингов/медиа.
  assert.equal(sb.template_id, undefined);
  assert.equal(sb.scenes, undefined);
  assert.equal(sb.slots.length, quoteTemplate.slots.length);
  assert.ok(sb.slots.every((slot: { content: string }) => !/[сС]охрани|[пП]оделис/.test(slot.content)));
});

test('fake F-18 repair: initial overflow только в проблемных слотах; patch repair_once/partial/stuck детерминированы', async () => {
  const fake = client('repair_once', 'script');
  const initial = await fake.complete(
    request({ stage: 'script', schemaName: 'script.v2', attempt: 1 }),
  );
  const payload = JSON.parse(initial.content) as { variants: Array<{ slots: Array<{ slot_id: string; content: string }> }> };
  const hook = payload.variants[0]!.slots.find((slot) => slot.slot_id === 'hook_text')!;
  const quote = payload.variants[1]!.slots.find((slot) => slot.slot_id === 'quote_text')!;
  assert.equal(hook.content.length, 32, 'hook > maxChars 30');
  assert.equal(quote.content.length, 83, 'quote > maxChars 81');
  const targets = [
    { variant_ordinal: 1, slot_id: 'hook_text', role: 'hook', maxChars: 30, content: hook.content, issues: [{ code: 'TEXT_OVERFLOW', message: 'overflow' }] },
    { variant_ordinal: 2, slot_id: 'quote_text', role: 'quote', maxChars: 81, content: quote.content, issues: [{ code: 'TEXT_OVERFLOW', message: 'overflow' }] },
  ];
  const repairRequest = (mode: string, round = 1) =>
    client(mode, 'script').complete(
      request({
        stage: 'script',
        schemaName: 'script.repair.v1',
        attempt: round + 1,
        context: {
          ...context(),
          repair: { round, revision: false, targets, variants: payload.variants },
        },
      }),
    );
  const fixed = JSON.parse((await repairRequest('repair_once')).content) as {
    repairs: Array<{ variant_ordinal: number; slot_id: string; content: string }>;
  };
  assert.deepEqual(fixed.repairs.map((item) => `${item.variant_ordinal}:${item.slot_id}`), ['1:hook_text', '2:quote_text']);
  assert.equal(fixed.repairs[0]!.content.length <= 30, true);
  assert.equal(fixed.repairs[1]!.content.length <= 81, true);

  const stuck = JSON.parse((await repairRequest('repair_stuck')).content) as {
    repairs: Array<{ variant_ordinal: number; slot_id: string; content: string }>;
  };
  assert.equal(stuck.repairs[0]!.content.length, 32);
  assert.equal(stuck.repairs[1]!.content.length, 83);

  const partialRound1 = JSON.parse((await repairRequest('repair_partial', 1)).content) as {
    repairs: Array<{ variant_ordinal: number; slot_id: string; content: string }>;
  };
  assert.equal(partialRound1.repairs[0]!.content.length, 32, 'первый раунд оставляет hook');
  assert.equal(partialRound1.repairs[1]!.content.length <= 81, true);
  const partialRound2 = JSON.parse((await repairRequest('repair_partial', 2)).content) as {
    repairs: Array<{ variant_ordinal: number; slot_id: string; content: string }>;
  };
  assert.equal(partialRound2.repairs[0]!.content.length <= 30, true, 'второй раунд лечит остаток');
});

test('fake transient_provider_error: первая попытка падает, вторая успешна', async () => {
  const fake = client('transient_provider_error');
  await assert.rejects(() => fake.complete(request({ attempt: 1 })), LlmProviderError);
  const second = await fake.complete(request({ attempt: 2 }));
  assert.equal(validateIdeaOutput(second.content, sampleInput).ok, true);
});

test('fake provider_error: все попытки падают', async () => {
  const fake = client('provider_error');
  await assert.rejects(() => fake.complete(request({ attempt: 1 })), LlmProviderError);
  await assert.rejects(() => fake.complete(request({ attempt: 2 })), LlmProviderError);
});

test('fake invalid_json: невалидный JSON не проходит валидатор', async () => {
  const fake = client('invalid_json');
  const result = await fake.complete(request());
  assert.equal(validateIdeaOutput(result.content, sampleInput).ok, false);
});

test('fake invariant_violation: схема валидна, но инвариант нарушен', async () => {
  const fake = client('invariant_violation');
  const result = await fake.complete(request());
  const validation = validateIdeaOutput(result.content, sampleInput);
  assert.equal(validation.ok, false);
  assert.ok(validation.issues.some((i) => i.message.toLowerCase().includes('диагноз')));
});

test('fake timeout: ожидание обрывается по signal', async () => {
  const fake = client('timeout', 'idea', { AI_STAGE_TIMEOUT_MS: '30' });
  await assert.rejects(
    () => fake.complete(request({ signal: AbortSignal.timeout(100) })),
    (error: unknown) => (error as { code?: string }).code === 'AI_TIMEOUT',
  );
});

test('fake slow: задержка перед ответом', async () => {
  const fake = client('slow', 'idea', { FAKE_LLM_DELAY_MS: '40' });
  const started = Date.now();
  const result = await fake.complete(request());
  assert.ok(Date.now() - started >= 30);
  assert.equal(validateIdeaOutput(result.content, sampleInput).ok, true);
});

test('fake режим применяется только к FAKE_LLM_STAGE', async () => {
  const fake = client('provider_error', 'idea');
  await assert.rejects(() => fake.complete(request({ attempt: 1 })), LlmProviderError);
  const script = await fake.complete(request({ stage: 'script', schemaName: 'script.v1', context: context() }));
  assert.ok(script.content.includes('scenes'));
  assert.ok(!script.content.includes('Сохрани'));
});
