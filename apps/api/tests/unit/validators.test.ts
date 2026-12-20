import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyScriptRepairPatch,
  scriptRepairTargets,
  validateIdeaOutput,
  validateScriptOutput,
  validateScriptRepairPatchOutput,
  validateScriptRevisionContent,
  validateScriptRevisionOutput,
  validateScriptVariantSlots,
  validateScriptVariantsContent,
  validateScriptVariantsOutput,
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

function scriptVariantsValue() {
  return {
    variants: [0, 1].map((variant) => ({
      slots: quoteTemplate.slots.map((slot) => ({
        slot_id: slot.id,
        content: variant === 0 ? 'Текст' : 'Текст 2',
      })),
    })),
  };
}

function revisionSlotsValue() {
  return quoteTemplate.slots.map((slot) => ({ slot_id: slot.id, content: 'Текст' }));
}

test('F-08: script.v2 — ровно 2 slot-ready-варианта; слоты/maxChars/layout/CTA/инварианты проверяются', () => {
  const valid = scriptVariantsValue();
  const result = validateScriptVariantsOutput(raw(valid), quoteTemplate, quoteTemplateSpec);
  assert.equal(result.ok, true, result.ok ? '' : JSON.stringify(result.issues));
  if (result.ok) {
    assert.equal(result.value.length, 2);
    assert.deepEqual(
      result.value[0]!.slots.map((slot) => slot.slot_id).sort(),
      quoteTemplate.slots.map((slot) => slot.id).sort(),
    );
  }

  // Схема script.v2: только 2 варианта (не 1 и не 3).
  assert.equal(
    validateScriptVariantsOutput(raw({ variants: valid.variants.slice(0, 1) }), quoteTemplate, quoteTemplateSpec).ok,
    false,
  );
  assert.equal(
    validateScriptVariantsOutput(
      raw({ variants: [...valid.variants, valid.variants[0]] }),
      quoteTemplate,
      quoteTemplateSpec,
    ).ok,
    false,
  );

  // Пропущен обязательный слот во втором варианте — путь с /variants/1.
  const missing = scriptVariantsValue();
  missing.variants[1]!.slots = missing.variants[1]!.slots.filter((slot) => slot.slot_id !== 'cta');
  const missingResult = validateScriptVariantsOutput(raw(missing), quoteTemplate, quoteTemplateSpec);
  assert.equal(missingResult.ok, false);
  if (!missingResult.ok) {
    assert.ok(
      missingResult.issues.some(
        (issue) => issue.path.startsWith('/variants/1') && issue.message.includes('cta'),
      ),
    );
  }

  const unknown = scriptVariantsValue();
  unknown.variants[0]!.slots.push({ slot_id: 'unknown_slot', content: 'Текст' });
  assert.equal(validateScriptVariantsOutput(raw(unknown), quoteTemplate, quoteTemplateSpec).ok, false);

  const duplicate = scriptVariantsValue();
  duplicate.variants[0]!.slots.push({ ...duplicate.variants[0]!.slots[0]! });
  assert.equal(validateScriptVariantsOutput(raw(duplicate), quoteTemplate, quoteTemplateSpec).ok, false);

  // CTA-бан и инварианты — без тихой подмены; ошибка с путём варианта.
  const cta = scriptVariantsValue();
  cta.variants[0]!.slots.find((slot) => slot.slot_id === 'cta')!.content = 'Сохрани и поделись';
  const ctaResult = validateScriptVariantsOutput(raw(cta), quoteTemplate, quoteTemplateSpec);
  assert.equal(ctaResult.ok, false);
  if (!ctaResult.ok) {
    assert.ok(
      ctaResult.issues.some(
        (issue) =>
          issue.path.startsWith('/variants/0/slots/') && issue.message.includes('запрещённый призыв'),
      ),
    );
  }

  const invariant = scriptVariantsValue();
  invariant.variants[1]!.slots.find((slot) => slot.slot_id === 'quote_text')!.content =
    'Это лечится таблетками';
  const invariantResult = validateScriptVariantsOutput(raw(invariant), quoteTemplate, quoteTemplateSpec);
  assert.equal(invariantResult.ok, false);
  if (!invariantResult.ok) {
    assert.ok(invariantResult.issues.some((issue) => issue.message.includes('лечение')));
  }

  // maxChars/layout: 82 символа > quote_text 81 — TEXT_OVERFLOW с вариантом/слотом.
  const overlong = scriptVariantsValue();
  overlong.variants[1]!.slots.find((slot) => slot.slot_id === 'quote_text')!.content = 'я'.repeat(82);
  const overlongResult = validateScriptVariantsOutput(raw(overlong), quoteTemplate, quoteTemplateSpec);
  assert.equal(overlongResult.ok, false);
  if (!overlongResult.ok) {
    assert.ok(
      overlongResult.issues.some(
        (issue) =>
          issue.path.startsWith('/variants/1/slots/') &&
          issue.message.includes('TEXT_OVERFLOW') &&
          issue.message.includes('quote_text'),
      ),
    );
  }
});

test('F-08: script.v3 — ревизия одного варианта; backend mapping выбранных слотов в storyboard', () => {
  const revision = { slots: revisionSlotsValue() };
  assert.equal(validateScriptRevisionOutput(raw(revision), quoteTemplate, quoteTemplateSpec).ok, true);
  // Ревизия возвращает один вариант, а не массив variants.
  assert.equal(
    validateScriptRevisionOutput(raw({ variants: [revision] }), quoteTemplate, quoteTemplateSpec).ok,
    false,
  );
  assert.equal(
    validateScriptRevisionOutput(raw({ slots: [] }), quoteTemplate, quoteTemplateSpec).ok,
    false,
  );

  const revisionCta = { slots: revisionSlotsValue() };
  revisionCta.slots.find((slot) => slot.slot_id === 'cta')!.content = 'Поделись видео';
  assert.equal(validateScriptRevisionOutput(raw(revisionCta), quoteTemplate, quoteTemplateSpec).ok, false);

  const mapped = validateScriptVariantSlots(revisionSlotsValue(), quoteTemplate, quoteTemplateSpec);
  assert.equal(mapped.ok, true, mapped.ok ? '' : JSON.stringify(mapped.issues));
  if (mapped.ok) {
    assert.equal(mapped.value.template_id, quoteTemplate.id);
    assert.equal(mapped.value.template_version, quoteTemplate.version);
    assert.equal(mapped.value.scenes.length, quoteTemplate.scene_count);
    assert.deepEqual(
      mapped.value.scenes.map((scene) => scene.duration_sec),
      [5, 5, 5, 5],
    );
    for (const slot of mapped.value.slots) {
      const source = revisionSlotsValue().find((item) => item.slot_id === slot.slot_id);
      assert.equal(slot.content, source!.content);
    }
  }

  const mappedCta = revisionSlotsValue();
  mappedCta.find((slot) => slot.slot_id === 'cta')!.content = 'Сохрани это видео';
  assert.equal(validateScriptVariantSlots(mappedCta, quoteTemplate, quoteTemplateSpec).ok, false);
});

test('F-18/A: repair получает только repairable content-issues и цели variant_ordinal+slot_id', () => {
  const overlong = scriptVariantsValue();
  overlong.variants[1]!.slots.find((slot) => slot.slot_id === 'quote_text')!.content = 'я'.repeat(82);
  const result = validateScriptVariantsOutput(raw(overlong), quoteTemplate, quoteTemplateSpec);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.repairable, 'schema-валидный ответ с content-переполнением — кандидат на repair');
  assert.ok(
    result.issues.some(
      (issue) =>
        issue.repairable === true &&
        issue.code === 'TEXT_OVERFLOW' &&
        issue.variant_ordinal === 2 &&
        issue.slot_id === 'quote_text',
    ),
  );
  const targets = scriptRepairTargets(result.issues);
  assert.deepEqual(targets.map((target) => `${target.variant_ordinal}:${target.slot_id}`), ['2:quote_text']);
  // CTA-бан и инварианты — тоже адресные content-issues.
  const cta = scriptVariantsValue();
  cta.variants[0]!.slots.find((slot) => slot.slot_id === 'cta')!.content = 'Сохрани и поделись';
  const ctaResult = validateScriptVariantsOutput(raw(cta), quoteTemplate, quoteTemplateSpec);
  assert.equal(ctaResult.ok, false);
  if (!ctaResult.ok) {
    assert.ok(ctaResult.repairable);
    assert.ok(ctaResult.issues.some((issue) => issue.code === 'CTA_BAN' && issue.slot_id === 'cta'));
  }
  const invariant = scriptVariantsValue();
  invariant.variants[1]!.slots.find((slot) => slot.slot_id === 'quote_text')!.content = 'Это лечится таблетками';
  const invariantResult = validateScriptVariantsOutput(raw(invariant), quoteTemplate, quoteTemplateSpec);
  assert.equal(invariantResult.ok, false);
  if (!invariantResult.ok) {
    assert.ok(invariantResult.repairable);
    assert.ok(invariantResult.issues.some((issue) => issue.code === 'INVARIANT' && issue.slot_id === 'quote_text'));
  }
  // Структурные ошибки (нет обязательного слота) — не repair.
  const missing = scriptVariantsValue();
  missing.variants[1]!.slots = missing.variants[1]!.slots.filter((slot) => slot.slot_id !== 'cta');
  const missingResult = validateScriptVariantsOutput(raw(missing), quoteTemplate, quoteTemplateSpec);
  assert.equal(missingResult.ok, false);
  if (!missingResult.ok) assert.equal(missingResult.repairable, undefined);
});

test('F-18/A: patch repair — атомарный, только проблемные слоты, полная повторная валидация после merge', () => {
  const overlong = scriptVariantsValue();
  // Валидный слот-свидетель не должен переписываться.
  const witness = 'Текст';
  overlong.variants[0]!.slots[0]!.content = witness;
  overlong.variants[1]!.slots.find((slot) => slot.slot_id === 'quote_text')!.content = 'я'.repeat(82);
  const initial = validateScriptVariantsOutput(raw(overlong), quoteTemplate, quoteTemplateSpec);
  assert.equal(initial.ok, false);
  if (initial.ok || !initial.repairable) return;
  const targets = scriptRepairTargets(initial.issues);
  const patch = {
    repairs: [{ variant_ordinal: 2, slot_id: 'quote_text', content: 'Короткая цитата' }],
  };
  const validatedPatch = validateScriptRepairPatchOutput(raw(patch), targets, {
    revision: false,
    variantCount: 2,
  });
  assert.equal(validatedPatch.ok, true, validatedPatch.ok ? '' : JSON.stringify(validatedPatch.issues));
  if (!validatedPatch.ok) return;
  const merged = applyScriptRepairPatch(initial.repairable.variants, validatedPatch.value);
  assert.equal(merged[0]!.slots[0]!.content, witness, 'валидный слот не переписан');
  assert.equal(merged.length, 2, 'число вариантов не изменилось');
  assert.equal(
    merged[1]!.slots.find((slot) => slot.slot_id === 'quote_text')!.content,
    'Короткая цитата',
  );
  const revalidated = validateScriptVariantsContent(merged, quoteTemplate, quoteTemplateSpec);
  assert.equal(revalidated.ok, true, revalidated.ok ? '' : JSON.stringify(revalidated.issues));

  // Лишний/неизвестный слот, неполное покрытие, дубль и пустой content — ошибка раунда без частичного применения.
  const extra = { repairs: [{ variant_ordinal: 2, slot_id: 'unknown_slot', content: 'Текст' }] };
  assert.equal(validateScriptRepairPatchOutput(raw(extra), targets, { revision: false, variantCount: 2 }).ok, false);
  assert.equal(validateScriptRepairPatchOutput(raw({ repairs: [] }), targets, { revision: false, variantCount: 2 }).ok, false);
  const missing = { repairs: [] as Array<{ variant_ordinal: number; slot_id: string; content: string }> };
  assert.equal(validateScriptRepairPatchOutput(raw(missing), targets, { revision: false, variantCount: 2 }).ok, false);
  const duplicate = {
    repairs: [
      { variant_ordinal: 2, slot_id: 'quote_text', content: 'Первая' },
      { variant_ordinal: 2, slot_id: 'quote_text', content: 'Вторая' },
    ],
  };
  assert.equal(validateScriptRepairPatchOutput(raw(duplicate), targets, { revision: false, variantCount: 2 }).ok, false);
  const empty = { repairs: [{ variant_ordinal: 2, slot_id: 'quote_text', content: '   ' }] };
  assert.equal(validateScriptRepairPatchOutput(raw(empty), targets, { revision: false, variantCount: 2 }).ok, false);
  // Для генерации variant_ordinal обязателен; для ревизии — 1 или опущен.
  const noOrdinal = { repairs: [{ slot_id: 'quote_text', content: 'Текст' }] };
  assert.equal(validateScriptRepairPatchOutput(raw(noOrdinal), targets, { revision: false, variantCount: 2 }).ok, false);
  const revisionTargets = [{ variant_ordinal: 1, slot_id: 'quote_text', issues: [] }];
  assert.equal(
    validateScriptRepairPatchOutput(raw(noOrdinal), revisionTargets, { revision: true, variantCount: 1 }).ok,
    true,
  );
  const ordinalTwo = { repairs: [{ variant_ordinal: 2, slot_id: 'quote_text', content: 'Текст' }] };
  assert.equal(
    validateScriptRepairPatchOutput(raw(ordinalTwo), revisionTargets, { revision: true, variantCount: 1 }).ok,
    false,
  );
});

test('F-18/A: ревизия получает repair-кандидатов и лечится тем же patch-контрактом', () => {
  const revision = { slots: revisionSlotsValue() };
  revision.slots.find((slot) => slot.slot_id === 'quote_text')!.content = 'я'.repeat(82);
  const result = validateScriptRevisionOutput(raw(revision), quoteTemplate, quoteTemplateSpec);
  assert.equal(result.ok, false);
  if (result.ok || !result.repairable) return;
  assert.equal(result.repairable.variants.length, 1);
  const targets = scriptRepairTargets(result.issues);
  assert.deepEqual(targets.map((target) => `${target.variant_ordinal}:${target.slot_id}`), ['1:quote_text']);
  const patch = { repairs: [{ slot_id: 'quote_text', content: 'Короткая цитата' }] };
  const validated = validateScriptRepairPatchOutput(raw(patch), targets, { revision: true, variantCount: 1 });
  assert.equal(validated.ok, true, validated.ok ? '' : JSON.stringify(validated.issues));
  if (!validated.ok) return;
  const merged = applyScriptRepairPatch(result.repairable.variants, validated.value);
  const revalidated = validateScriptRevisionContent(merged[0]!, quoteTemplate, quoteTemplateSpec);
  assert.equal(revalidated.ok, true, revalidated.ok ? '' : JSON.stringify(revalidated.issues));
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
