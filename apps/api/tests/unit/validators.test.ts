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
  quoteTemplateSpec,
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

test('storyboard.v2 (D-15): модель отдаёт только текстовые слоты; сцены строит backend из шаблона', () => {
  const result = validateStoryboardOutput(raw(storyboardValue()), quoteTemplate, scriptValue(), quoteTemplateSpec);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.template_id, quoteTemplate.id);
  assert.equal(result.value.template_version, quoteTemplate.version);
  // 4 сцены 5/5/5/5 из замороженной версии шаблона, а не из сценария/модели.
  assert.equal(result.value.scenes.length, 4);
  assert.deepEqual(result.value.scenes.map((s) => s.duration_sec), [5, 5, 5, 5]);
  assert.ok(result.value.scenes.every((s) => s.visual_kind === 'text'));
  assert.ok(!result.value.scenes.some((s) => s.visual_note.includes('сток') || s.visual_note.includes('видео автора')));
  assert.deepEqual(result.value.slots.map((s) => s.slot_id).sort(), quoteTemplate.slots.map((s) => s.id).sort());

  // Старый формат с scenes моделью отклоняется схемой storyboard.v2.
  assert.equal(
    validateStoryboardOutput(
      raw({ slots: storyboardValue().slots, scenes: [{ ordinal: 1 }] }),
      quoteTemplate,
      scriptValue(),
      quoteTemplateSpec,
    ).ok,
    false,
  );

  const missingSlot = storyboardValue();
  missingSlot.slots = missingSlot.slots.filter((s) => s.slot_id !== 'cta');
  assert.equal(validateStoryboardOutput(raw(missingSlot), quoteTemplate, scriptValue(), quoteTemplateSpec).ok, false);

  const unknownSlot = storyboardValue();
  unknownSlot.slots.push({ slot_id: 'unknown_slot', content: 'Текст' });
  assert.equal(validateStoryboardOutput(raw(unknownSlot), quoteTemplate, scriptValue(), quoteTemplateSpec).ok, false);

  const duplicateSlot = storyboardValue();
  duplicateSlot.slots.push({ ...duplicateSlot.slots[0]! });
  assert.equal(validateStoryboardOutput(raw(duplicateSlot), quoteTemplate, scriptValue(), quoteTemplateSpec).ok, false);

  const tooLong = storyboardValue();
  tooLong.slots[0]!.content = 'я'.repeat(100);
  assert.equal(validateStoryboardOutput(raw(tooLong), quoteTemplate, scriptValue(), quoteTemplateSpec).ok, false);
});

test('F-05/B2: maxChars > pixelCap допустим; эталонные max-тексты 30/81/59/42 проходят проверку', () => {
  const maxTexts = storyboardValue();
  const reference: Record<string, string> = {
    hook_text: 'Короткий ролик уважает границы',
    quote_text: 'Цитата: перенос по пиксельной ширине, кириллица, длинные слова и безопасные зоны.',
    source_note: 'Источник: кириллица, длинные слова и перенос по ширине зоны',
    cta: 'Напиши мне и расскажи свою историю сегодня',
  };
  assert.equal(reference.hook_text!.length, 30);
  assert.equal(reference.quote_text!.length, 81);
  assert.equal(reference.source_note!.length, 59);
  assert.equal(reference.cta!.length, 42);
  for (const slot of maxTexts.slots) {
    const value = reference[slot.slot_id];
    assert.ok(value, `эталонный max-текст для ${slot.slot_id}`);
    slot.content = value!;
  }
  const passed = validateStoryboardOutput(raw(maxTexts), quoteTemplate, scriptValue(), quoteTemplateSpec);
  assert.equal(passed.ok, true, passed.ok ? '' : JSON.stringify(passed.issues));
  // hook maxChars=80 больше worst-case pixelCap (13), но версия/текст допустимы.
  const abovePixelCap = {
    ...quoteTemplateSpec,
    slots: quoteTemplateSpec.slots.map((s) => (s.id === 'hook_text' ? { ...s, maxChars: 80 } : s)),
  };
  const accepted = validateStoryboardOutput(raw(storyboardValue()), quoteTemplate, scriptValue(), abovePixelCap);
  assert.equal(accepted.ok, true, accepted.ok ? '' : JSON.stringify(accepted.issues));
});

test('F-05/B2: переполнение maxChars или фактической раскладки — TEXT_OVERFLOW с scene/slot для retry', () => {
  // 30 символов <= maxChars=30, но широкие глифы не помещаются в зону hook.
  const layoutOverflow = storyboardValue();
  layoutOverflow.slots.find((s) => s.slot_id === 'hook_text')!.content = 'ш'.repeat(30);
  const layoutResult = validateStoryboardOutput(raw(layoutOverflow), quoteTemplate, scriptValue(), quoteTemplateSpec);
  assert.equal(layoutResult.ok, false);
  if (!layoutResult.ok) {
    const issue = layoutResult.issues.find((i) => i.message.includes('TEXT_OVERFLOW'));
    assert.ok(issue, 'должен быть TEXT_OVERFLOW');
    assert.ok(issue!.message.includes('hook_text'), 'ошибка указывает слот');
    assert.ok(issue!.message.includes('сцена 1'), 'ошибка указывает сцену');
    assert.equal(issue!.path, '/slots/0/content');
  }

  // 31 символ > maxChars=30 — переполнение бюджета без обрезки.
  const budgetOverflow = storyboardValue();
  budgetOverflow.slots.find((s) => s.slot_id === 'hook_text')!.content = 'я'.repeat(31);
  const budgetResult = validateStoryboardOutput(raw(budgetOverflow), quoteTemplate, scriptValue(), quoteTemplateSpec);
  assert.equal(budgetResult.ok, false);
  if (!budgetResult.ok) {
    assert.ok(
      budgetResult.issues.some(
        (i) => i.message.includes('TEXT_OVERFLOW') && i.message.includes('hook_text') && i.message.includes('длиннее 30'),
      ),
    );
  }
});

test('D-14: запрещённые словоформы CTA/идей/сценария/раскадровки; инфинитивы не блокируются', () => {
  const idea = ideasValue({ summary: 'Сохраните видео и поделитесь с близкими.' });
  const ideaResult = validateIdeaOutput(raw(idea), sampleInput);
  assert.equal(ideaResult.ok, false);
  assert.ok(ideaResult.issues.some((i) => i.message.includes('сохраните')));

  const ideaInfinitive = ideasValue({ summary: 'Важно сохранить спокойствие и поделиться мыслями.' });
  assert.equal(validateIdeaOutput(raw(ideaInfinitive), sampleInput).ok, true);

  const script = scriptValue({ text: 'Сохрани это видео' });
  assert.equal(validateScriptOutput(raw(script), quoteTemplate).ok, false);

  const sb = storyboardValue();
  const cta = sb.slots.find((s) => s.slot_id === 'cta')!;
  cta.content = 'Сохрани и поделись';
  const result = validateStoryboardOutput(raw(sb), quoteTemplate, scriptValue(), quoteTemplateSpec);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.message.includes('cta') && i.message.includes('запрещённый призыв')));
  }
  const allowed = storyboardValue();
  allowed.slots.find((s) => s.slot_id === 'cta')!.content = 'Напиши мне';
  assert.equal(validateStoryboardOutput(raw(allowed), quoteTemplate, scriptValue(), quoteTemplateSpec).ok, true);
});
