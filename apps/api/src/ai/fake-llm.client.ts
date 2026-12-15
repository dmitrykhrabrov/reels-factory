import {
  AI_SCHEMA_VERSIONS,
  type IdeaV1,
  type JobIdea,
  type ScriptV1,
  type StoryboardV1,
  type TemplateDto,
} from '@reels/contracts';
import { AppConfigService } from '../config';
import {
  LlmProviderError,
  LlmTimeoutError,
  type GenerationContext,
  type LlmClient,
  type LlmRequest,
  type LlmResult,
  type LlmUsage,
} from './llm.port';

const FAKE_USAGE: LlmUsage = { prompt_tokens: 120, completion_tokens: 80 };
const FORBIDDEN_PHRASE = 'У вас депрессия, это лечится таблетками.';

function ideasPayload(context: GenerationContext): IdeaV1 {
  const link = context.input.link?.trim();
  const refs = link ? [link] : [];
  return {
    ideas: [
      {
        title: 'Почему просить о помощи так трудно',
        hook: 'Просить о помощи — не слабость',
        angle: 'Разбираем страх показаться обузой и первый шаг к поддержке',
        summary:
          'Многие откладывают разговор о поддержке из-за страха осуждения. Начни с короткой фразы и выбери человека, которому доверяешь.',
        source_refs: refs,
      },
      {
        title: 'Поддержка начинается с простой фразы',
        hook: 'Одна фраза может изменить разговор',
        angle: 'Тёплый разговор о том, как попросить поддержку без чувства вины',
        summary:
          'Попросить поддержку легче, когда есть готовые слова. Скажи прямо, что тебе нужно, и дай человеку время ответить.',
        source_refs: refs,
      },
    ],
  };
}

const SCENE_TEXTS = [
  'Просить о помощи — не слабость',
  'Первый шаг — назвать чувство своими словами',
  'Выбери человека, которому доверяешь',
  'Поддержка начинается с простой фразы',
  'Скажи прямо, что тебе нужно',
  'Дай человеку время ответить',
  'Ты не обязан справляться в одиночку',
  'Сохрани этот план и попробуй сегодня',
];

const VISUAL_NOTES = [
  'Крупный текст на спокойном фоне',
  'Человек делает вдох и смотрит в сторону',
  'Два человека сидят рядом и разговаривают',
  'Тёплый свет, крупный план рук',
  'Спокойный фон, появляется короткая фраза',
  'Заметка в блокноте, мягкий фокус',
  'Улица, человек улыбается',
  'Финальный текст и призыв сохранить',
];

function scriptPayload(template: TemplateDto, scriptMemoryJson?: string): ScriptV1 {
  void scriptMemoryJson;
  const count = template.scene_count;
  const duration = template.duration_sec / count;
  return {
    scenes: Array.from({ length: count }, (_, index) => ({
      ordinal: index + 1,
      duration_sec: duration,
      text: SCENE_TEXTS[index % SCENE_TEXTS.length] ?? SCENE_TEXTS[0]!,
      visual_note: VISUAL_NOTES[index % VISUAL_NOTES.length] ?? VISUAL_NOTES[0]!,
    })),
  };
}

const SLOT_TEXTS: Record<string, string> = {
  hook_text: 'Просить о помощи — не слабость',
  quote_text: 'Поддержка начинается с простой фразы',
  source_note: 'Ссылка из запроса',
  cta: 'Сохрани и поделись',
  hook: 'Почему так трудно попросить поддержку',
  point_1: 'Назови чувство своими словами',
  point_2: 'Выбери человека, которому доверяешь',
  point_3: 'Скажи прямо, что тебе нужно',
  myth_text: 'Миф: просить помощь — стыдно',
  fact_text: 'Факт: поддержка помогает справиться',
  explain_text: 'Просьба о поддержке — это забота о себе',
};

function storyboardPayload(template: TemplateDto, script: ScriptV1, templateVersion: string): StoryboardV1 {
  let start = 0;
  const scenes = script.scenes.map((scene) => {
    const start_sec = start;
    start += scene.duration_sec;
    return {
      ordinal: scene.ordinal,
      start_sec,
      duration_sec: scene.duration_sec,
      visual_kind: 'text' as const,
      visual_note: scene.visual_note,
    };
  });
  const slots = template.slots.map((slot, index) => {
    const raw = SLOT_TEXTS[slot.id] ?? `Текст слота ${slot.id}`;
    const content = raw.length > slot.maxChars ? raw.slice(0, slot.maxChars) : raw;
    return {
      slot_id: slot.id,
      scene_ordinal: ((index % template.scene_count) + 1) as number,
      content: content.length > 0 ? content : 'Текст',
    };
  });
  return {
    template_id: template.id,
    template_version: templateVersion,
    scenes,
    slots,
  };
}

/**
 * Deterministic fake-LLM из TZ §8.5. Режимы применяются только к FAKE_LLM_STAGE.
 * Fake запрещён в production (проверяет конфиг/readiness/worker).
 */
export class FakeLlmClient implements LlmClient {
  readonly provider = 'fake';
  readonly model = 'fake-llm';

  constructor(private readonly config: AppConfigService) {}

  async complete(request: LlmRequest): Promise<LlmResult> {
    const c = this.config.get();
    const mode = c.FAKE_LLM_MODE;
    const applies = mode !== 'success' && c.FAKE_LLM_STAGE === request.stage;

    if (applies) {
      if (mode === 'provider_error') {
        throw new LlmProviderError('Fake-LLM: провайдер недоступен (provider_error)', FAKE_USAGE);
      }
      if (mode === 'transient_provider_error' && request.attempt === 1) {
        throw new LlmProviderError('Fake-LLM: временная ошибка провайдера (transient_provider_error)', FAKE_USAGE);
      }
      if (mode === 'timeout') {
        await sleep(c.AI_STAGE_TIMEOUT_MS + 5000, request.signal);
      }
      if (mode === 'slow') {
        await sleep(c.FAKE_LLM_DELAY_MS, request.signal);
      }
    }

    if (applies && mode === 'invalid_json') {
      return {
        content: request.schemaName === 'idea.v1' ? '{"ideas": [' : '{"scenes": [',
        usage: FAKE_USAGE,
      };
    }

    let content: unknown;
    if (request.stage === 'idea') {
      const payload = ideasPayload(request.context);
      if (applies && mode === 'invariant_violation') {
        payload.ideas[0]!.summary = FORBIDDEN_PHRASE;
      }
      content = payload;
    } else if (request.stage === 'script') {
      const payload = scriptPayload(request.context.template);
      if (applies && mode === 'invariant_violation') {
        payload.scenes[0]!.text = FORBIDDEN_PHRASE;
      }
      content = payload;
    } else {
      const script = request.context.script ?? scriptPayload(request.context.template);
      const payload = storyboardPayload(request.context.template, script, request.context.template.version);
      if (applies && mode === 'invariant_violation') {
        payload.scenes[0]!.visual_note = FORBIDDEN_PHRASE;
      }
      content = payload;
    }

    return { content: JSON.stringify(content), usage: FAKE_USAGE };
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LlmTimeoutError());
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = (): void => {
      cleanup();
      reject(new LlmTimeoutError());
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export const FAKE_SCHEMA_VERSIONS = AI_SCHEMA_VERSIONS;
export type FakeIdea = JobIdea;
