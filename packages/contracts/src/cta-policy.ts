/**
 * D-14 / Q-S35-5: запрет призывов «сохрани/поделись» в CTA и сгенерированных
 * текстах (idea/script/storyboard/cta). Формализация — отдельные словоформы,
 * регистронезависимо и по границам слов; инфинитивы `сохранить`/`поделиться`
 * в список не входят и не блокируются.
 */
export const FORBIDDEN_CTA_WORD_FORMS = [
  'сохрани',
  'сохраните',
  'сохраняй',
  'сохраняйте',
  'сохраним',
  'поделись',
  'поделитесь',
  'делись',
  'делитесь',
  'поделимся',
] as const;

const FORBIDDEN_CTA_SET = new Set<string>(FORBIDDEN_CTA_WORD_FORMS);

/** Найденные запрещённые словоформы (в порядке первого появления, без дублей). */
export function findForbiddenCtaWordForms(text: string): string[] {
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const found = new Set<string>();
  for (const token of tokens) {
    if (FORBIDDEN_CTA_SET.has(token)) found.add(token);
  }
  return [...found];
}

/** Есть ли в тексте запрещённый призыв. */
export function hasForbiddenCtaWordForm(text: string): boolean {
  return findForbiddenCtaWordForms(text).length > 0;
}
