import test from 'node:test';
import assert from 'node:assert/strict';
import { computePixelCap, findForbiddenCtaWordForms, layoutText } from '@reels/contracts';
import { SEED_PROFILE, SEED_PROMPTS, SEED_TEMPLATES } from '../../src/seed/seed-data';

test('D-14 seed: профиль без фиксированного CTA; активный профильный промпт v2 без старой CTA-фразы', () => {
  assert.equal(SEED_PROFILE.cta, '');
  const profilePrompt = SEED_PROMPTS.find((prompt) => prompt.kind === 'profile');
  assert.ok(profilePrompt, 'профильный промпт есть');
  assert.equal(profilePrompt.version, 2, 'новая активная версия профильного промпта');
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
