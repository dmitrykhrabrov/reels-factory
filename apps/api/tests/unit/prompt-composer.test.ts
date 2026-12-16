import test from 'node:test';
import assert from 'node:assert/strict';
import { PROMPT_LAYER_ORDER } from '@reels/contracts';
import { composePrompt, scaleRules } from '../../src/ai/prompt-composer';
import { promptSources, quoteTemplate, sampleIdea, sampleInput, sampleSettings, scriptValue } from '../support/fixtures';

test('PromptComposer: слои строго system → invariants → profile/design/template → mode → request → output', () => {
  const composed = composePrompt({
    stage: 'idea',
    prompts: promptSources,
    template: quoteTemplate,
    input: sampleInput,
    settings: sampleSettings,
  });
  assert.deepEqual(
    composed.blocks.map((b) => b.kind),
    [...PROMPT_LAYER_ORDER],
  );
  const [systemMessage, userMessage] = composed.messages;
  assert.ok(systemMessage, 'должно быть системное сообщение');
  assert.ok(userMessage, 'должно быть пользовательское сообщение');
  const system = systemMessage.content;
  const user = userMessage.content;
  const order = ['[SYSTEM]', '[INVARIANTS]', '[PROFILE]', '[DESIGN_CODE]', '[TEMPLATE]', '[MODE]'];
  let cursor = -1;
  for (const marker of order) {
    const index = system.indexOf(marker);
    assert.ok(index > cursor, `маркер ${marker} должен идти после предыдущего`);
    cursor = index;
  }
  assert.ok(user.indexOf('[REQUEST]') < user.indexOf('[OUTPUT]'));
  assert.ok(system.includes('source_refs'));
  assert.ok(system.includes('сцен: ровно 4'));
  assert.equal(composed.temperature, 0.7);
  // temperature не превращается в текст правила со значением
  assert.ok(!composed.messages.some((m) => m.content.includes('0.7')));
});

test('scaleRules: temperature не входит в текстовые правила, остальные шкалы описаны', () => {
  const rules = scaleRules(sampleSettings).join('\n');
  assert.ok(rules.includes('Тон: 2'));
  assert.ok(rules.includes('Юмор: 2'));
  assert.ok(rules.includes('Длина: medium'));
  assert.ok(!rules.includes('0.7'));
  const stricter = scaleRules({ ...sampleSettings, tone: 4, humor: 0, length: 'short' }).join('\n');
  assert.ok(stricter.includes('разговорный'));
  assert.ok(stricter.includes('без юмора'));
  assert.ok(stricter.includes('коротко'));
});

test('PromptComposer: script получает выбранную идею, storyboard — сценарий', () => {
  const script = scriptValue();
  const scriptPrompt = composePrompt({
    stage: 'script',
    prompts: promptSources,
    template: quoteTemplate,
    input: sampleInput,
    settings: sampleSettings,
    idea: sampleIdea,
  });
  const scriptUserMessage = scriptPrompt.messages[1];
  assert.ok(scriptUserMessage, 'должно быть пользовательское сообщение стадии script');
  assert.ok(scriptUserMessage.content.includes(sampleIdea.title));
  const storyboardPrompt = composePrompt({
    stage: 'storyboard',
    prompts: promptSources,
    template: quoteTemplate,
    input: sampleInput,
    settings: sampleSettings,
    idea: sampleIdea,
    script,
  });
  const storyboardUserMessage = storyboardPrompt.messages[1];
  assert.ok(storyboardUserMessage, 'должно быть пользовательское сообщение стадии storyboard');
  assert.ok(storyboardUserMessage.content.includes('"scenes"'));
  assert.ok(storyboardUserMessage.content.includes('Жёсткие лимиты текста'));
  assert.ok(storyboardUserMessage.content.includes('maxChars'));
  assert.equal(storyboardPrompt.schemaName, 'storyboard.v1');
});

test('PromptComposer: отсутствие системного промпта — ошибка конфигурации', () => {
  assert.throws(
    () =>
      composePrompt({
        stage: 'idea',
        prompts: promptSources.filter((p) => p.kind !== 'system'),
        template: quoteTemplate,
        input: sampleInput,
        settings: sampleSettings,
      }),
    /Не найден активный промпт вида system/,
  );
});
