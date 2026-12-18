import test from 'node:test';
import assert from 'node:assert/strict';
import { findForbiddenCtaWordForms } from '@reels/contracts';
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

test('D-13 seed: maxChars шаблонов согласованы с пиксельно безопасным пределом', () => {
  const quoteCard = SEED_TEMPLATES.find((template) => template.id.endsWith('101'));
  const quoteMicro = SEED_TEMPLATES.find((template) => template.id.endsWith('102'));
  assert.ok(quoteCard && quoteMicro);
  const hook = quoteCard!.slots.find((slot) => slot.id === 'hook_text');
  const quote = quoteCard!.slots.find((slot) => slot.id === 'quote_text');
  const source = quoteCard!.slots.find((slot) => slot.id === 'source_note');
  const cta = quoteCard!.slots.find((slot) => slot.id === 'cta');
  assert.ok(hook && hook.maxChars <= 13);
  assert.ok(quote && quote.maxChars <= 35);
  assert.ok(source && source.maxChars <= 25);
  assert.ok(cta && cta.maxChars <= 20);
  const microCta = quoteMicro!.slots.find((slot) => slot.id === 'cta');
  assert.ok(microCta && microCta.maxChars <= 20);
});
