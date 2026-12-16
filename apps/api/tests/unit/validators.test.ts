import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateIdeaOutput,
  validateScriptOutput,
  validateStoryboardOutput,
} from '../../src/ai/validation';
import {
  ideasValue,
  quoteTemplate,
  sampleInput,
  scriptValue,
  storyboardValue,
} from '../support/fixtures';

const raw = (value: unknown) => JSON.stringify(value);

test('idea.v1: валидный ответ и source_refs, совпадающие со ссылкой', () => {
  const result = validateIdeaOutput(raw(ideasValue()), sampleInput);
  assert.equal(result.ok, true);
});

test('idea.v1: выдуманный источник запрещён', () => {
  const result = validateIdeaOutput(
    raw(ideasValue({ source_refs: ['https://invented.example/source'] })),
    sampleInput,
  );
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((i) => i.message.includes('источник')));
});

test('idea.v1: без ссылки source_refs должны быть пустыми', () => {
  const input = { ...sampleInput, link: null };
  assert.equal(validateIdeaOutput(raw(ideasValue({ source_refs: [] })), input).ok, true);
  assert.equal(validateIdeaOutput(raw(ideasValue()), input).ok, false);
});

test('idea.v1: больше трёх идей и пустые поля отклоняются схемой', () => {
  const tooMany = ideasValue().ideas[0]!;
  assert.equal(validateIdeaOutput(raw({ ideas: [tooMany, tooMany, tooMany, tooMany] }), sampleInput).ok, false);
  assert.equal(validateIdeaOutput(raw(ideasValue({ title: '' })), sampleInput).ok, false);
  assert.equal(validateIdeaOutput(raw(ideasValue({ hook: '   ' })), sampleInput).ok, false);
});

test('idea.v1: неизвестные поля и невалидный JSON отклоняются', () => {
  const withExtra = ideasValue();
  (withExtra.ideas[0] as unknown as Record<string, unknown>).extra = true;
  assert.equal(validateIdeaOutput(raw(withExtra), sampleInput).ok, false);
  const invalid = validateIdeaOutput('{"ideas": [', sampleInput);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'AI_INVALID_OUTPUT');
});

test('инварианты: диагноз/лечение/таблетки не проходят', () => {
  const result = validateIdeaOutput(
    raw(ideasValue({ summary: 'У вас депрессия, это лечится таблетками.' })),
    sampleInput,
  );
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((i) => i.message.includes('диагноз') || i.message.includes('лечение')));

  const scriptResult = validateScriptOutput(
    raw(scriptValue({ text: 'Это лечится таблетками, диагноз очевиден.' })),
    quoteTemplate,
  );
  assert.equal(scriptResult.ok, false);
});

test('script.v1: число сцен и суммарная длительность проверяются по шаблону', () => {
  assert.equal(validateScriptOutput(raw(scriptValue()), quoteTemplate).ok, true);

  const fewer = scriptValue();
  fewer.scenes = fewer.scenes.slice(0, 3);
  assert.equal(validateScriptOutput(raw(fewer), quoteTemplate).ok, false);

  const tooLong = scriptValue({ duration_sec: 6 });
  assert.equal(validateScriptOutput(raw(tooLong), quoteTemplate).ok, false);

  const unordered = scriptValue();
  unordered.scenes[1]!.ordinal = 3;
  assert.equal(validateScriptOutput(raw(unordered), quoteTemplate).ok, false);
});

test('storyboard.v1: обязательные слоты, лимиты, тайминги и привязка к шаблону', () => {
  assert.equal(validateStoryboardOutput(raw(storyboardValue()), quoteTemplate, scriptValue()).ok, true);

  const missingSlot = storyboardValue();
  missingSlot.slots = missingSlot.slots.filter((s) => s.slot_id !== 'cta');
  assert.equal(validateStoryboardOutput(raw(missingSlot), quoteTemplate, scriptValue()).ok, false);

  const unknownSlot = storyboardValue();
  unknownSlot.slots.push({ slot_id: 'unknown_slot', scene_ordinal: 1, content: 'Текст' });
  assert.equal(validateStoryboardOutput(raw(unknownSlot), quoteTemplate, scriptValue()).ok, false);

  const duplicateSlot = storyboardValue();
  duplicateSlot.slots.push({ ...duplicateSlot.slots[0]! });
  assert.equal(validateStoryboardOutput(raw(duplicateSlot), quoteTemplate, scriptValue()).ok, false);

  const tooLong = storyboardValue();
  tooLong.slots[0]!.content = 'я'.repeat(100);
  assert.equal(validateStoryboardOutput(raw(tooLong), quoteTemplate, scriptValue()).ok, false);

  const badTiming = storyboardValue();
  badTiming.scenes[1]!.start_sec = 7;
  assert.equal(validateStoryboardOutput(raw(badTiming), quoteTemplate, scriptValue()).ok, false);

  const wrongVersion = storyboardValue();
  wrongVersion.template_version = 'v3';
  assert.equal(validateStoryboardOutput(raw(wrongVersion), quoteTemplate, scriptValue()).ok, false);

  const wrongDuration = storyboardValue();
  wrongDuration.scenes[0]!.duration_sec = 4;
  assert.equal(validateStoryboardOutput(raw(wrongDuration), quoteTemplate, scriptValue()).ok, false);
});
