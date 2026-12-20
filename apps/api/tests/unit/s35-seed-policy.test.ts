import test from 'node:test';
import assert from 'node:assert/strict';
import { computePixelCap, findForbiddenCtaWordForms, layoutText } from '@reels/contracts';
import {
  SEED_PROFILE,
  SEED_PROMPTS,
  SEED_QUOTE_CARD_V6,
  SEED_TEMPLATES,
  SEED_TEMPLATE_MAX_CHARS_V6,
} from '../../src/seed/seed-data';

test('D-14 seed: профиль без фиксированного CTA; активный профильный промпт без старой CTA-фразы', () => {
  assert.equal(SEED_PROFILE.cta, '');
  const profilePrompts = SEED_PROMPTS.filter((prompt) => prompt.kind === 'profile').sort((a, b) => b.version - a.version);
  const profilePrompt = profilePrompts[0];
  assert.ok(profilePrompt, 'профильный промпт есть');
  assert.equal(profilePrompt.version, 3, 'F-07 A: активная версия профильного промпта v3');
  assert.ok(!profilePrompt.content.includes('Сохраните видео и поделитесь'));
  assert.ok(!profilePrompt.content.includes('CTA: «'), 'профиль не задаёт фиксированную CTA-фразу');
  for (const prompt of SEED_PROMPTS) {
    assert.ok(
      !prompt.content.includes('Сохраните видео и поделитесь с тем, кому это нужно.'),
      `${prompt.kind}: старая CTA-фраза не должна оставаться в seed-промпте`,
    );
    assert.deepEqual(
      findForbiddenCtaWordForms(prompt.content),
      [],
      `${prompt.kind}: в слое промпта нет запрещённых словоформ CTA`,
    );
  }
});

test('F-07 A seed: профильный промпт v3 без дисклеймера в текстах; v2/профиль сохраняют дисклеймер и safety', () => {
  const profilePrompts = SEED_PROMPTS.filter((prompt) => prompt.kind === 'profile');
  const active = [...profilePrompts].sort((a, b) => b.version - a.version)[0];
  const historyV2 = profilePrompts.find((prompt) => prompt.version === 2);
  assert.ok(active, 'активный профильный промпт есть');
  assert.ok(historyV2, 'историческая версия v2 сохранена');

  // v3: строки дисклеймера нет, но правило не добавлять его в слоты есть.
  assert.equal(active.version, 3);
  assert.ok(!active.content.includes(SEED_PROFILE.disclaimer), 'v3 не содержит строку дисклеймера');
  assert.ok(
    active.content.includes('Не добавляй в слоты и тексты ролика медицинский дисклеймер'),
    'v3 запрещает добавлять дисклеймер в генерируемые тексты',
  );
  // Safety-инварианты в профиле v3 не ослаблены.
  assert.ok(active.content.includes('Запрещённые темы: диагностика и лечение'));
  assert.ok(active.content.includes('обещание гарантированного результата'));

  // v2 не редактируется; профиль/assistant/API-поле сохраняют дисклеймер.
  assert.equal(historyV2.version, 2);
  assert.ok(historyV2.content.includes(SEED_PROFILE.disclaimer), 'v2 остаётся с дисклеймером');
  assert.equal(
    SEED_PROFILE.disclaimer,
    'Это не медицинская помощь. При остром состоянии обратитесь к специалисту.',
    'дисклеймер профиля сохранён',
  );
  // Инварианты запрета диагноза/лечения/медицинских обещаний не удалены.
  const invariants = SEED_PROMPTS.find((prompt) => prompt.kind === 'invariants');
  assert.ok(invariants);
  assert.ok(invariants.content.includes('Не ставить диагноз'));
  assert.ok(invariants.content.includes('Не назначать лечение'));
  assert.ok(invariants.content.includes('Не обещать излечение'));
});

test('F-05/B2 seed v5: реалистичные maxChars 30/81/59/42; pixelCap — справочная оценка', () => {
  const quoteCard = SEED_TEMPLATES.find((template) => template.id.endsWith('101'));
  const quoteMicro = SEED_TEMPLATES.find((template) => template.id.endsWith('102'));
  assert.ok(quoteCard && quoteMicro);
  const hook = quoteCard!.slots.find((slot) => slot.id === 'hook_text');
  const quote = quoteCard!.slots.find((slot) => slot.id === 'quote_text');
  const source = quoteCard!.slots.find((slot) => slot.id === 'source_note');
  const cta = quoteCard!.slots.find((slot) => slot.id === 'cta');
  assert.equal(hook?.maxChars, 30);
  assert.equal(quote?.maxChars, 81);
  assert.equal(source?.maxChars, 59);
  assert.equal(cta?.maxChars, 42);
  assert.equal(quoteMicro!.slots.find((slot) => slot.id === 'hook_text')?.maxChars, 30);
  assert.equal(quoteMicro!.slots.find((slot) => slot.id === 'quote_text')?.maxChars, 81);
  assert.equal(quoteMicro!.slots.find((slot) => slot.id === 'cta')?.maxChars, 42);

  // Значения выше worst-case pixelCap — это смысл B2; pixelCap остаётся оценкой.
  assert.equal(computePixelCap({ role: 'hook', fontFamily: 'DejaVu Sans' }), 13);
  assert.equal(computePixelCap({ role: 'quote', fontFamily: 'DejaVu Sans' }), 35);
  assert.ok(hook!.maxChars > computePixelCap({ role: 'hook', fontFamily: 'DejaVu Sans' }));
  assert.ok(quote!.maxChars > computePixelCap({ role: 'quote', fontFamily: 'DejaVu Sans' }));
  assert.ok(source!.maxChars > computePixelCap({ role: 'source', fontFamily: 'DejaVu Sans' }));
  assert.ok(cta!.maxChars > computePixelCap({ role: 'cta', fontFamily: 'DejaVu Sans' }));

  // Эталонные max-тексты (30/81/59/42) проходят фактическую layoutText.
  const reference: Array<{ role: 'hook' | 'quote' | 'source' | 'cta'; text: string; length: number }> = [
    { role: 'hook', text: 'Короткий ролик уважает границы', length: 30 },
    { role: 'quote', text: 'Цитата: перенос по пиксельной ширине, кириллица, длинные слова и безопасные зоны.', length: 81 },
    { role: 'source', text: 'Источник: кириллица, длинные слова и перенос по ширине зоны', length: 59 },
    { role: 'cta', text: 'Напиши мне и расскажи свою историю сегодня', length: 42 },
  ];
  for (const { role, text, length } of reference) {
    assert.equal(text.length, length, `эталонная длина ${role}`);
    const layout = layoutText({ text, role, fontFamily: 'DejaVu Sans' });
    assert.equal(layout.fits, true, `эталонный max-текст ${role} должен помещаться`);
    assert.equal(layout.unsupportedGlyphs.length, 0);
  }
});

test('F-09/F-12 seed v6: quote_card design-code.v2, 4 сцены B, maxChars 30/120/80/80/60', () => {
  assert.deepEqual(SEED_TEMPLATE_MAX_CHARS_V6, {
    hook_text: 30,
    quote_text: 120,
    source_note: 80,
    caption_text: 80,
    cta: 60,
  });
  assert.equal(SEED_QUOTE_CARD_V6.composition_type, 'quote_card');
  assert.equal(SEED_QUOTE_CARD_V6.design_code_version, 'design-code.v2');
  const slots = new Map(SEED_QUOTE_CARD_V6.slots.map((slot) => [slot.id, slot]));
  assert.equal(slots.get('hook_text')?.maxChars, 30);
  assert.equal(slots.get('quote_text')?.maxChars, 120);
  assert.equal(slots.get('source_note')?.maxChars, 80);
  assert.equal(slots.get('caption_text')?.maxChars, 80);
  assert.equal(slots.get('cta')?.maxChars, 60);
  const scenes = SEED_QUOTE_CARD_V6.composition.scenes;
  assert.equal(scenes.length, 4);
  assert.deepEqual(
    scenes.map((scene) => scene.text.map((slot) => slot.role)),
    [['hook'], ['quote'], ['source', 'caption'], ['cta']],
    'scene 3 — source и caption в одной сцене B; CTA — отдельная сцена 4',
  );
  assert.equal(scenes[2]!.text.length, 2);
  assert.ok(scenes.every((scene) => scene.background.type === 'color'));
  // Бюджеты v6 проверяются до layoutText; эталонные max-тексты проходят фактическую раскладку v2.
  const reference: Array<{ role: 'hook' | 'quote' | 'source' | 'caption' | 'cta'; text: string }> = [
    { role: 'hook', text: 'Короткий ролик уважает границы' },
    { role: 'quote', text: 'Цитата: перенос по пиксельной ширине, кириллица, длинные слова и безопасные зоны.' },
    { role: 'source', text: 'Источник: кириллица, длинные слова и перенос по ширине зоны' },
    { role: 'caption', text: 'Подпись к медиа: кириллица, длинные слова и перенос по ширине зоны' },
    { role: 'cta', text: 'Напиши мне и расскажи свою историю сегодня' },
  ];
  for (const { role, text } of reference) {
    const layout = layoutText({
      text,
      role,
      fontFamily: 'DejaVu Sans',
      designCodeVersion: 'design-code.v2',
    });
    assert.equal(layout.fits, true, `v6 эталон ${role} должен помещаться в design-code.v2`);
    assert.equal(layout.unsupportedGlyphs.length, 0);
  }
});
