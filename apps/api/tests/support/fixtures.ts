import type {
  IdeaV1,
  JobInput,
  JobSettings,
  ScriptV1,
  StoryboardModelV2,
  TemplateDto,
  TemplateSlot,
  TemplateSpec,
} from '@reels/contracts';
import type { PromptSource } from '../../src/ai/prompt-composer';
import {
  SEED_COMPOSITION_CONVERSIONS,
  SEED_PROMPTS,
  SEED_TEMPLATES,
  SEED_TONE_DEFAULTS,
  templateContract,
} from '../../src/seed/seed-data';

export const quoteTemplate: TemplateDto = (() => {
  const seed = SEED_TEMPLATES[0]!;
  return {
    id: seed.id,
    title: seed.title,
    description: seed.description,
    category: seed.category,
    style: seed.style,
    duration_sec: seed.durationSec,
    scene_count: seed.sceneCount,
    aspect_ratio: '9:16',
    resolution: '1080x1920',
    fps: 30,
    slots: seed.slots,
    schema: templateContract(seed),
    status: 'active',
    version: 'v5',
    rights: 'own',
    source: 'test',
  };
})();

/** F-05/B2/D-15: замороженный снимок версии v5 с композицией quote_card. */
export const quoteTemplateSpec: TemplateSpec = (() => {
  const seed = SEED_TEMPLATES[0]!;
  const conversion = SEED_COMPOSITION_CONVERSIONS[seed.id]!;
  return {
    id: seed.id,
    version: 'v5',
    title: seed.title,
    description: seed.description,
    category: seed.category as TemplateSpec['category'],
    language: 'ru',
    durationSec: seed.durationSec,
    sceneCount: seed.sceneCount,
    aspectRatio: '9:16',
    resolution: '1080x1920',
    fps: 30,
    tags: [],
    slots: seed.slots.map((slot) => ({
      id: slot.id,
      kind: 'text' as const,
      required: slot.required,
      maxChars: slot.maxChars,
      description: slot.description,
    })),
    visualStyle: seed.style,
    textStyle: 'bold',
    colorPalette: ['#111111', '#ffffff', '#ffb703'],
    fonts: ['DejaVu Sans'],
    rights: 'own',
    source: 'test',
    examples: [],
    status: 'active',
    composition_type: conversion.composition_type,
    design_code_version: conversion.design_code_version,
    composition: conversion.composition,
  };
})();

/**
 * PromptComposer в production получает активные версии (максимальная версия на
 * kind). В seed хранится и история (например, profile v2), поэтому фикстура
 * выбирает максимальную версию каждого вида.
 */
export const promptSources: PromptSource[] = (() => {
  const latest = new Map<string, (typeof SEED_PROMPTS)[number]>();
  for (const prompt of SEED_PROMPTS) {
    const current = latest.get(prompt.kind);
    if (!current || prompt.version > current.version) latest.set(prompt.kind, prompt);
  }
  return [...latest.values()].map((p) => ({
    kind: p.kind,
    prompt_id: p.promptId,
    version: p.version,
    content: p.content,
  }));
})();

export const sampleInput: JobInput = {
  topic: 'Сделай ролик о том, почему люди боятся просить о помощи',
  audience: 'взрослые люди, которым трудно обращаться за поддержкой',
  link: 'https://example.org/help',
  own_text: 'Просить о помощи — не слабость. Начни с фразы: «Мне нужна поддержка».',
};

export const sampleSettings: JobSettings = { ...SEED_TONE_DEFAULTS };

export const sampleSlots: TemplateSlot[] = quoteTemplate.slots;

export const sampleIdea = {
  idea_id: '33333333-3333-4333-8333-333333333333',
  ordinal: 1,
  title: 'Почему просить о помощи так трудно',
  hook: 'Просить о помощи — не слабость',
  angle: 'Разберём страх и первый шаг',
  summary: 'Многие откладывают разговор о поддержке из-за страха осуждения.',
  source_refs: ['https://example.org/help'],
};

export function ideasValue(overrides: Partial<IdeaV1['ideas'][number]> = {}): IdeaV1 {
  return {
    ideas: [
      {
        title: 'Почему просить о помощи так трудно',
        hook: 'Просить о помощи — не слабость',
        angle: 'Разберём страх и первый шаг',
        summary: 'Многие откладывают разговор о поддержке из-за страха осуждения.',
        source_refs: ['https://example.org/help'],
        ...overrides,
      },
    ],
  };
}

export function scriptValue(overrides: Partial<ScriptV1['scenes'][number]> = {}): ScriptV1 {
  return {
    scenes: [1, 2, 3, 4].map((ordinal) => ({
      ordinal,
      duration_sec: 5,
      text: 'Просить о помощи — не слабость',
      visual_note: 'Крупный текст на спокойном фоне',
      ...overrides,
    })),
  };
}

/** D-15: ответ модели — только текстовые слоты. */
export function storyboardValue(): StoryboardModelV2 {
  return {
    slots: quoteTemplate.slots.map((slot) => ({
      slot_id: slot.id,
      content: 'Текст',
    })),
  };
}
