import type {
  IdeaV1,
  JobInput,
  JobSettings,
  ScriptV1,
  StoryboardV1,
  TemplateDto,
  TemplateSlot,
} from '@reels/contracts';
import type { PromptSource } from '../../src/ai/prompt-composer';
import { SEED_PROMPTS, SEED_TEMPLATES, SEED_TONE_DEFAULTS, templateContract } from '../../src/seed/seed-data';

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
    version: 'v2',
    rights: 'own',
    source: 'test',
  };
})();

export const promptSources: PromptSource[] = SEED_PROMPTS.map((p) => ({
  kind: p.kind,
  prompt_id: p.promptId,
  version: 1,
  content: p.content,
}));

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

export function storyboardValue(): StoryboardV1 {
  return {
    template_id: quoteTemplate.id,
    template_version: quoteTemplate.version,
    scenes: [1, 2, 3, 4].map((ordinal) => ({
      ordinal,
      start_sec: (ordinal - 1) * 5,
      duration_sec: 5,
      visual_kind: 'text' as const,
      visual_note: 'Крупный текст на спокойном фоне',
    })),
    slots: quoteTemplate.slots.map((slot, index) => ({
      slot_id: slot.id,
      scene_ordinal: (index % quoteTemplate.scene_count) + 1,
      content: 'Короткий текст',
    })),
  };
}
