import test from 'node:test';
import assert from 'node:assert/strict';
import { FORBIDDEN_CTA_WORD_FORMS, PROMPT_LAYER_ORDER } from '@reels/contracts';
import { composePrompt, scaleRules } from '../../src/ai/prompt-composer';
import {
  promptSources,
  quoteTemplate,
  quoteTemplateSpec,
  sampleIdea,
  sampleInput,
  sampleSettings,
  scriptValue,
} from '../support/fixtures';

test('PromptComposer: слои строго system → invariants → profile/design/template → mode → request → output', () => {
  const composed = composePrompt({
    stage: 'idea',
    prompts: promptSources,
    template: quoteTemplate,
    spec: quoteTemplateSpec,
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
    spec: quoteTemplateSpec,
    input: sampleInput,
    settings: sampleSettings,
    idea: sampleIdea,
    script,
  });
  const storyboardUserMessage = storyboardPrompt.messages[1];
  assert.ok(storyboardUserMessage, 'должно быть пользовательское сообщение стадии storyboard');
  assert.ok(storyboardUserMessage.content.includes('"slots"'));
  const outputBlock = storyboardPrompt.blocks.find((block) => block.kind === 'output');
  assert.ok(outputBlock, 'должен быть output-слой');
  assert.ok(!outputBlock.content.includes('"scenes"'), 'D-15: модель не возвращает сцены');
  assert.ok(storyboardPrompt.messages[0]!.content.includes('maxChars 30'), 'F-05/B2: в промпт передан maxChars слота');
  assert.ok(!storyboardPrompt.messages[0]!.content.includes('эффективный лимит'));
  assert.ok(storyboardUserMessage.content.includes('maxChars'));
  assert.ok(storyboardUserMessage.content.includes('запрещены призывы'));
  assert.ok(!storyboardUserMessage.content.includes('не более 80'));
  assert.ok(!storyboardUserMessage.content.includes('cta — не более 60'));
  assert.equal(storyboardPrompt.schemaName, 'storyboard.v2');
});

test('F-08: промпт script — script.v2 (2 slot-ready-варианта) и script.v3 (ревизия промптом)', () => {
  const baseSlots = quoteTemplate.slots.map((slot) => ({ slot_id: slot.id, content: 'Текст' }));
  const composed = composePrompt({
    stage: 'script',
    prompts: promptSources,
    template: quoteTemplate,
    spec: quoteTemplateSpec,
    input: sampleInput,
    settings: sampleSettings,
    idea: sampleIdea,
  });
  assert.equal(composed.schemaName, 'script.v2');
  const output = composed.blocks.find((block) => block.kind === 'output');
  assert.ok(output);
  assert.equal(output.ref, 'script.v2');
  assert.ok(output.content.includes('ровно 2 варианта сценария'));
  assert.ok(output.content.includes('slot_id/content'));
  const user = composed.messages[1]!.content;
  assert.ok(user.includes('slot-ready'));
  assert.ok(user.includes(sampleIdea.title));

  const revision = composePrompt({
    stage: 'script',
    prompts: promptSources,
    template: quoteTemplate,
    spec: quoteTemplateSpec,
    input: sampleInput,
    settings: sampleSettings,
    idea: sampleIdea,
    revision: { prompt: 'Сделай хук мягче', base: { slots: baseSlots } },
  });
  assert.equal(revision.schemaName, 'script.v3');
  const revisionOutput = revision.blocks.find((block) => block.kind === 'output');
  assert.ok(revisionOutput);
  assert.equal(revisionOutput.ref, 'script.v3');
  assert.ok(revisionOutput.content.includes('ровно один'));
  const revisionUser = revision.messages[1]!.content;
  assert.ok(revisionUser.includes('Сделай хук мягче'));
  assert.ok(revisionUser.includes('Базовый вариант сценария'));
  assert.ok(revisionUser.includes('"slots"'));
  // Тема/контекст/хук сохраняются и в ревизии (F-06).
  assert.ok(revision.blocks.some((block) => block.kind === 'mode'));
  const all = revision.messages.map((message) => message.content).join('\n');
  assert.ok(all.includes('Тема и контекст'));
  assert.ok(all.includes('вводный хук'));
});

test('D-13/F-05-B2/D-14: промпт storyboard с maxChars v5, CTA-правило во всех стадиях, без жёстких 80/60 и старой CTA-фразы', () => {
  const composed = composePrompt({
    stage: 'storyboard',
    prompts: promptSources,
    template: quoteTemplate,
    spec: quoteTemplateSpec,
    input: sampleInput,
    settings: sampleSettings,
    idea: sampleIdea,
    script: scriptValue(),
  });
  const all = composed.messages.map((m) => m.content).join('\n');
  // F-05/B2: в промпт передаются реалистичные maxChars v5 (30/81/59/42), а не
  // worst-case effectiveLimit; жёстких 80/60 и формулы min(...) нет.
  assert.ok(all.includes('hook_text') && all.includes('maxChars 30 '));
  assert.ok(all.includes('quote_text') && all.includes('maxChars 81 '));
  assert.ok(all.includes('source_note') && all.includes('maxChars 59 '));
  assert.ok(all.includes('cta') && all.includes('maxChars 42 '));
  assert.ok(!all.includes('эффективный лимит'));
  assert.ok(!all.includes('min(maxChars, pixelCap)'));
  assert.ok(!all.includes('hook/hook_text — не более 80'));
  assert.ok(!all.includes('Сохраните видео и поделитесь'));
  // Профильный промпт v2 не задаёт фиксированную CTA-фразу.
  assert.ok(!all.includes('CTA: «'));

  // Slot-правило storyboard (D-14) сохранено; общий запрет его не отменяет.
  const storyboardOutput = composed.blocks.find((block) => block.kind === 'output');
  assert.ok(storyboardOutput, 'должен быть output-слой storyboard');
  assert.ok(storyboardOutput.content.includes('Обязательный слот cta заполни по смыслу'));
  assert.ok(storyboardOutput.content.includes('запрещены призывы сохранять или делиться роликом'));

  // F-02/D-14: единое CTA-правило с полным списком словоформ — в output-контракте
  // idea/script/storyboard, а не только storyboard. Список берётся из
  // FORBIDDEN_CTA_WORD_FORMS; старая CTA-фраза в промпт не возвращается.
  for (const stage of ['idea', 'script', 'storyboard'] as const) {
    const stagePrompt = composePrompt({
      stage,
      prompts: promptSources,
      template: quoteTemplate,
      spec: quoteTemplateSpec,
      input: sampleInput,
      settings: sampleSettings,
      idea: sampleIdea,
      script: scriptValue(),
    });
    const user = stagePrompt.messages[1];
    assert.ok(user, `${stage}: должно быть пользовательское сообщение`);
    const output = stagePrompt.blocks.find((block) => block.kind === 'output');
    assert.ok(output, `${stage}: должен быть output-слой`);
    const outputContent = output.content;
    assert.ok(outputContent.includes('CTA-бан'), `${stage}: CTA-правило в output-контракте`);
    for (const form of FORBIDDEN_CTA_WORD_FORMS) {
      assert.ok(outputContent.includes(form), `${stage}: словоформа ${form} перечислена в CTA-правиле`);
    }
    for (const field of ['title', 'hook', 'angle', 'summary', 'scene.text', 'scene.visual_note', 'slots', 'cta']) {
      assert.ok(outputContent.includes(field), `${stage}: область проверки включает ${field}`);
    }
    assert.ok(
      outputContent.includes('сохранить') && outputContent.includes('поделиться'),
      `${stage}: инфинитивы-исключения явно указаны`,
    );
    assert.ok(
      outputContent.includes('плохо') && outputContent.includes('хорошо'),
      `${stage}: есть короткий негативный пример`,
    );
    assert.ok(outputContent.includes('нейтральный финал'), `${stage}: есть нейтральная замена`);
    assert.ok(!user.content.includes('Сохраните видео и поделитесь'), `${stage}: старой CTA-фразы нет в user-сообщении`);
    assert.ok(
      !user.content.includes('Сохраните видео и поделитесь с тем, кому это нужно.'),
      `${stage}: старой CTA-фразы нет в промпте`,
    );
  }
});

test('F-06: тема/контекст/вводный хук — во всех стадиях, без нового слота и design-code', () => {
  for (const stage of ['idea', 'script', 'storyboard'] as const) {
    const composed = composePrompt({
      stage,
      prompts: promptSources,
      template: quoteTemplate,
      spec: quoteTemplateSpec,
      input: sampleInput,
      settings: sampleSettings,
      idea: sampleIdea,
      script: scriptValue(),
    });
    const output = composed.blocks.find((block) => block.kind === 'output');
    assert.ok(output, `${stage}: output-слой есть`);
    const text = output.content;
    assert.ok(text.includes('Тема и контекст'), `${stage}: правило темы/контекста в output`);
    assert.ok(text.includes('вводный хук'), `${stage}: правило вводного хука`);
    assert.ok(text.includes('hook/quote'), `${stage}: правило про hook/quote`);
    assert.ok(text.includes('storyboard сохраняет тему/контекст/вводный хук'), `${stage}: сохранение темы в storyboard`);
    assert.ok(text.includes('Не теряй тему, аудиторию и ключевой тезис (смысл)'), `${stage}: тема/аудитория/смысл не теряются`);
    assert.ok(text.includes('Не выдумывай факты, исследования, цитаты и источники'), `${stage}: запрет выдуманных фактов`);
    assert.ok(text.includes('не добавляет новый слот'), `${stage}: без нового слота`);
    assert.ok(text.includes('design-code/шаблон'), `${stage}: design-code/шаблон не меняется`);
    assert.ok(text.includes('maxChars') && text.includes('layoutText'), `${stage}: B2-лимиты сохранены`);
    assert.ok(composed.messages[1]!.content.includes('Тема и контекст'), `${stage}: правило передано в сообщение модели`);
  }

  // Правило не добавляет слот: контракт шаблона/схема не меняются.
  const storyboard = composePrompt({
    stage: 'storyboard',
    prompts: promptSources,
    template: quoteTemplate,
    spec: quoteTemplateSpec,
    input: sampleInput,
    settings: sampleSettings,
    idea: sampleIdea,
    script: scriptValue(),
  });
  assert.deepEqual(
    quoteTemplate.slots.map((slot) => slot.id),
    ['hook_text', 'quote_text', 'source_note', 'cta'],
    'набор слотов шаблона не изменён F-06',
  );
  assert.ok(storyboard.schemaName === 'storyboard.v2', 'контракт storyboard.v2 не изменён');
});

test('F-07 A: активный профильный промпт v3 без дисклеймера в генерируемых текстах', () => {
  const profile = promptSources.find((prompt) => prompt.kind === 'profile');
  assert.ok(profile);
  assert.equal(profile.version, 3, 'composer получает активную v3');
  assert.ok(
    !profile.content.includes('Это не медицинская помощь. При остром состоянии обратитесь к специалисту.'),
    'в активном профильном промпте нет строки дисклеймера',
  );
  assert.ok(
    profile.content.includes('Не добавляй в слоты и тексты ролика медицинский дисклеймер'),
    'правило не добавлять дисклеймер в слоты есть',
  );
  for (const stage of ['idea', 'script', 'storyboard'] as const) {
    const composed = composePrompt({
      stage,
      prompts: promptSources,
      template: quoteTemplate,
      spec: quoteTemplateSpec,
      input: sampleInput,
      settings: sampleSettings,
      idea: sampleIdea,
      script: scriptValue(),
    });
    const text = composed.messages.map((message) => message.content).join('\n');
    assert.ok(
      !text.includes('Это не медицинская помощь. При остром состоянии обратитесь к специалисту.'),
      `${stage}: дисклеймер не передаётся модели как текст для слота`,
    );
    assert.ok(
      text.includes('Не добавляй в слоты и тексты ролика медицинский дисклеймер'),
      `${stage}: правило не добавлять дисклеймер в слоты передано`,
    );
  }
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
