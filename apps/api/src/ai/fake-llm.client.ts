import {
  AI_SCHEMA_VERSIONS,
  ASSISTANT_NOT_FOUND_ANSWER,
  ASSISTANT_TOOL_ERROR_ANSWER,
  STYLE_PROFILE_ANSWERS_MARKER,
  STYLE_PROFILE_TASK_MARKER,
  MEDIA_SEARCH_TOOL_NAMES,
  MEDIA_SEARCH_TOOL_TO_KIND,
  type AssistantReplyV1,
  type StyleAnswers,
  type StyleVariants,
  type Citation,
  type IdeaV1,
  type JobIdea,
  type MediaSearchToolName,
  type ScriptV1,
  type ScriptVariantsModelV2,
  type ScriptRevisionModelV3,
  type ScriptRepairPatch,
  type StoryboardV3ModelAudio,
  type StoryboardV3ModelMedia,
  type StoryboardV3ModelOutput,
  type StoryboardV3ModelScene,
  type StoryboardV3ModelText,
  type TemplateDto,
  type TemplateSlot,
} from '@reels/contracts';
import {
  decodeStoryboardV3Context,
  isStoryboardV3Request,
  type StoryboardV3Context,
} from './storyboard-v3-protocol';
import { AppConfigService } from '../config';
import {
  LlmProviderError,
  LlmTimeoutError,
  type GenerationContext,
  type LlmChatMessage,
  type LlmChatRequest,
  type LlmChatResult,
  type LlmClient,
  type LlmRequest,
  type LlmResult,
  type LlmToolCall,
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
  'Начни с простой фразы сегодня',
];

const VISUAL_NOTES = [
  'Крупный текст на спокойном фоне',
  'Человек делает вдох и смотрит в сторону',
  'Два человека сидят рядом и разговаривают',
  'Тёплый свет, крупный план рук',
  'Спокойный фон, появляется короткая фраза',
  'Заметка в блокноте, мягкий фокус',
  'Улица, человек улыбается',
  'Финальный текст и призыв',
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
  hook_text: 'Проси помощи',
  quote_text: 'Поддержка рядом',
  source_note: 'Ссылка из запроса',
  cta: 'Напиши мне',
  hook: 'Почему так трудно попросить поддержку',
  point_1: 'Назови чувство своими словами',
  point_2: 'Выбери человека, которому доверяешь',
  point_3: 'Скажи прямо, что тебе нужно',
  myth_text: 'Миф: просить помощь — стыдно',
  fact_text: 'Факт: поддержка помогает справиться',
  explain_text: 'Просьба о поддержке — это забота о себе',
};

/** Альтернативные тексты второго slot-ready-варианта (тоже короткие/безопасные). */
const SLOT_TEXTS_ALT: Record<string, string> = {
  hook_text: 'Начни с разговора',
  quote_text: 'Тебе не нужно справляться одному',
  source_note: 'Источник из запроса',
  cta: 'Расскажи свою историю',
  hook: 'Как попросить о поддержке без стыда',
  point_1: 'Скажи о чувствах честно',
  point_2: 'Выбери близкого человека',
  point_3: 'Попроси конкретную помощь',
  myth_text: 'Миф: просить помощь — слабость',
  fact_text: 'Факт: поддержка доступна каждому',
  explain_text: 'Забота о себе начинается с просьбы',
};

function fakeSlotContent(slot: TemplateSlot, variant: 0 | 1): string {
  const map = variant === 0 ? SLOT_TEXTS : SLOT_TEXTS_ALT;
  const fallback = variant === 0 ? `Текст слота ${slot.id}` : `Вариант ${slot.id}`;
  const preferred = map[slot.id] ?? fallback;
  // Fake — детерминированная заглушка: не режем текст молча, а выбираем
  // допустимый короткий вариант для тестового контракта.
  const raw = preferred.length <= slot.maxChars ? preferred : fallback;
  const content = raw.length <= slot.maxChars ? raw : slot.maxChars >= 5 ? 'Текст' : 'Т';
  return content.length > 0 ? content : 'Т';
}

/**
 * F-18 residual: max-тексты ровно на maxChars для регрессии caption 80/42,
 * hook 60/72 и max-текстов всех слотов. Это тестовая фикстура fake-LLM, не
 * продуктовое сокращение: слот получает ровно maxChars символов.
 */
const MAX_SLOT_TEXTS: Record<string, [string, string]> = {
  hook_text: [
    'Как реагировать на буллинг в школе и поддержать ребёнка дома',
    'Ребёнка травят в школе: что делать родителям и как помочь ему',
  ],
  main_text: [
    'Просить о поддержке — не слабость: назови чувство словами, выбери человека, которому доверяешь, и попроси помощи сейчас. Если ребёнок рассказал о травле, поддержите его и поговорите со школой.',
    'Если ребёнок столкнулся с буллингом в школе, не обвиняйте его: спокойно выслушайте, поддержите, запишите факты и обратитесь к классному руководителю.',
  ],
  quote_text: [
    'Просить о поддержке — не слабость: назови чувство словами, выбери человека, которому доверяешь, и попроси помощи сейчас. Если ребёнок рассказал о травле, поддержите его и поговорите со школой.',
    'Если ребёнок столкнулся с буллингом в школе, не обвиняйте его: спокойно выслушайте, поддержите, запишите факты и обратитесь к классному руководителю.',
  ],
  source_note: [
    'Источник: кириллица, длинные слова и перенос по ширине зоны. Если ребёнок рассказал о травле, поддержите его',
    'Источник: беседа с родителями о буллинге в школе, поддержка и спокойный разговор с ребёнком',
  ],
  caption_text: [
    'Как реагировать на буллинг: спокойно поговорите с ребёнком и защитите его прямо!',
    'Если ребёнок рассказал о травле, не обвиняйте его: поддержите, защитите и идите в школу вместе',
  ],
  cta: [
    'Напишите мне, если хотите обсудить и помочь ребёнку в школе!',
    'Расскажите мне, как поддержать ребёнка, и мы спокойно разберём ситуацию',
  ],
};

function maxSlotContent(slot: TemplateSlot, variant: 0 | 1): string {
  const phrases = MAX_SLOT_TEXTS[slot.id];
  const phrase =
    phrases?.[variant] ??
    (variant === 0
      ? 'Максимальный текст слота для регрессии раскладки и переноса по ширине зоны'
      : 'Альтернативный максимальный текст слота для второго варианта сценария');
  const content = phrase.slice(0, slot.maxChars);
  return content.trim().length > 0 ? content : slot.maxChars >= 5 ? 'Текст' : 'Т';
}

/**
 * D-15/F-08: fake-LLM на storyboard возвращает только текстовые слоты
 * (storyboard.v2). Сцены/тайминги/медиа строит backend из шаблона.
 */
function storyboardPayload(template: TemplateDto): { slots: Array<{ slot_id: string; content: string }> } {
  return {
    slots: template.slots.map((slot) => ({ slot_id: slot.id, content: fakeSlotContent(slot, 0) })),
  };
}

/** F-08: script.v2 — 2 slot-ready-варианта сценария. */
function scriptVariantsPayload(template: TemplateDto, maxTexts = false): ScriptVariantsModelV2 {
  return {
    variants: [0, 1].map((variant) => ({
      slots: template.slots.map((slot) => ({
        slot_id: slot.id,
        content: maxTexts ? maxSlotContent(slot, variant as 0 | 1) : fakeSlotContent(slot, variant as 0 | 1),
      })),
    })),
  };
}

/** F-08: script.v3 — новая версия одного варианта (детерминированная ревизия). */
function scriptRevisionPayload(
  template: TemplateDto,
  base?: { slots: Array<{ slot_id: string; content: string }> },
  maxTexts = false,
): ScriptRevisionModelV3 {
  if (maxTexts) {
    return {
      slots: template.slots.map((slot) => ({ slot_id: slot.id, content: maxSlotContent(slot, 0) })),
    };
  }
  const source =
    base && base.slots.length > 0
      ? base.slots
      : scriptVariantsPayload(template).variants[0]!.slots;
  const slots = source.map((slot) => ({ ...slot }));
  const first = slots[0];
  const definition = first ? template.slots.find((slot) => slot.id === first.slot_id) : undefined;
  // Безопасное детерминированное отличие новой версии: +1 символ в пределах maxChars.
  if (first && definition && first.content.length + 1 <= definition.maxChars) {
    first.content = `${first.content}.`;
  }
  return { slots };
}

function overlongContent(template: TemplateDto, slotId: string): string {
  const definition = template.slots.find((slot) => slot.id === slotId);
  return 'я'.repeat((definition?.maxChars ?? 10) + 2);
}

function centralSlotId(template: TemplateDto): string | null {
  for (const candidate of ['quote_text', 'main_text', 'quote', 'main']) {
    if (template.slots.some((slot) => slot.id === candidate)) return candidate;
  }
  return null;
}

/** F-18/A: первичный ответ с переполнением детерминированно (для теста repair). */
function applyRepairOverflow(
  payload: ScriptVariantsModelV2,
  template: TemplateDto,
  mode: string,
): ScriptVariantsModelV2 {
  const central = centralSlotId(template);
  const set = (variantIndex: number, slotId: string | null) => {
    if (slotId === null) return;
    const slot = payload.variants[variantIndex]?.slots.find((item) => item.slot_id === slotId);
    if (slot) slot.content = overlongContent(template, slotId);
  };
  if (mode === 'repair_partial') {
    set(0, 'hook_text');
    set(0, central);
  } else {
    set(0, 'hook_text');
    set(1, central);
  }
  return payload;
}

/** F-18/A: ревизия с переполнением (script.v3) для теста repair. */
function applyRevisionRepairOverflow(
  payload: ScriptRevisionModelV3,
  template: TemplateDto,
  mode: string,
): ScriptRevisionModelV3 {
  const central = centralSlotId(template);
  const set = (slotId: string | null) => {
    if (slotId === null) return;
    const slot = payload.slots.find((item) => item.slot_id === slotId);
    if (slot) slot.content = overlongContent(template, slotId);
  };
  set('hook_text');
  if (mode === 'repair_partial') set(central);
  return payload;
}

/**
 * F-18/A: детерминированный patch repair. repair_once — все цели становятся
 * валидными; repair_partial — в первом раунде hook остаётся переполненным
 * (второй раунд лечит остаток); repair_stuck — всегда переполнение.
 */
function repairPayload(
  request: LlmRequest,
  template: TemplateDto,
  mode: string,
): ScriptRepairPatch {
  const state = request.context.repair;
  const revision = state?.revision ?? false;
  const round = state?.round ?? 1;
  const repairs = (state?.targets ?? []).map((target) => {
    const keepOverlong =
      mode === 'repair_stuck' || (mode === 'repair_partial' && round === 1 && target.slot_id === 'hook_text');
    const definition = template.slots.find((slot) => slot.id === target.slot_id);
    const content = keepOverlong
      ? overlongContent(template, target.slot_id)
      : fakeSlotContent(
          definition ?? { id: target.slot_id, kind: 'text', required: false, maxChars: 500, description: '' },
          (target.variant_ordinal === 2 ? 1 : 0),
        );
    return {
      ...(revision ? {} : { variant_ordinal: target.variant_ordinal }),
      slot_id: target.slot_id,
      content,
    };
  });
  return { repairs };
}

const FAKE_INVALID_CHUNK_ID = '11111111-1111-4111-8111-111111111111';
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LIBRARY_TRIGGER_RE = /библиотек|library|knowledge|в документ|документ[а-я]*\s+скаж/i;
const REVISE_TRIGGER_RE = /измен|revise|поправ|передел/i;
const STOP_WORDS = new Set([
  'найди',
  'найти',
  'в',
  'во',
  'библиотеке',
  'библиотека',
  'что',
  'сказано',
  'о',
  'об',
  'и',
  'процитируй',
  'пожалуйста',
  'мне',
  'покажи',
  'расскажи',
  'ответь',
  'по',
  'из',
  'на',
  'для',
  'это',
  'the',
  'a',
  'an',
  'in',
  'about',
  'find',
  'quote',
  'please',
]);

function lastUserMessage(messages: LlmChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role === 'user') return message.content;
  }
  return '';
}

function toolMessages(messages: LlmChatMessage[]): Array<{ name: string; content: string }> {
  return messages
    .filter((m): m is Extract<LlmChatMessage, { role: 'tool' }> => m.role === 'tool')
    .map((m) => ({ name: m.name, content: m.content }));
}

interface ParsedToolContent {
  ok?: boolean;
  data?: {
    found?: boolean;
    results?: unknown;
    items?: unknown;
    count?: unknown;
    [key: string]: unknown;
  };
  error?: { code?: string; message?: string };
}

function parseToolContent(content: string): ParsedToolContent {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    return parsed as ParsedToolContent;
  } catch {
    return {};
  }
}

/** Короткий детерминированный запрос из реплики: убираем служебные слова. */
function deriveSearchQuery(message: string): string {
  const tokens = message
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
  const query = tokens.join(' ').trim();
  return (query || message.trim()).slice(0, 500);
}

function quotedAfter(message: string, anchor: RegExp): string | null {
  const match = anchor.exec(message);
  return match?.[1]?.trim() ?? null;
}

function extractTemplateQuery(message: string): string {
  return quotedAfter(message, /шаблон\s*[«"']([^»"']{1,200})/i) ?? message.slice(0, 200);
}

function extractTopic(message: string): string | null {
  return (
    quotedAfter(message, /на\s+тему\s*[«"']([^»"']{1,2000})/i) ??
    quotedAfter(message, /тем[ауеы]\s*[«"']([^»"']{1,2000})/i)
  );
}

function extractNewTopic(message: string): string {
  return extractTopic(message) ?? 'Новая тема задачи из помощника';
}

function extractJobId(message: string): string | null {
  return UUID_RE.exec(message)?.[0] ?? null;
}

function assistantReply(reply: AssistantReplyV1): string {
  return JSON.stringify(reply);
}

function isStyleProfileRequest(messages: LlmChatMessage[]): boolean {
  return messages.some(
    (message) => message.role === 'system' && message.content.includes(STYLE_PROFILE_TASK_MARKER),
  );
}

function extractStyleAnswers(messages: LlmChatMessage[]): StyleAnswers | null {
  for (const message of messages) {
    if (message.role !== 'user') continue;
    const index = message.content.indexOf(STYLE_PROFILE_ANSWERS_MARKER);
    if (index < 0) continue;
    const raw = message.content.slice(index + STYLE_PROFILE_ANSWERS_MARKER.length);
    try {
      return JSON.parse(raw) as StyleAnswers;
    } catch {
      return null;
    }
  }
  return null;
}

/** F-16: детерминированный валидный ответ style_profile.v1 для тестов. */
function styleProfilePayload(answers?: StyleAnswers | null): { variants: StyleVariants; style_prompt: string } {
  void answers;
  return {
    variants: {
      humor: {
        '1': 'Лёгкая ирония и тёплый тон без насмешек.',
        '2': 'Умеренный юмор и живая подача без грубости.',
        '3': 'Заметный юмор и яркие сравнения без насмешек.',
      },
      harshness: {
        '1': 'Мягкие формулировки и бережная подача.',
        '2': 'Прямые формулировки без давления.',
        '3': 'Жёсткие и прямые формулировки без обвинений.',
      },
      formality: {
        '1': 'Разговорная речь, короткие фразы.',
        '2': 'Нейтральный деловой тон.',
        '3': 'Официальная речь и точные формулировки.',
      },
    },
    style_prompt: 'Пиши живо и по делу, с уважением к аудитории и без чужих шуток.',
  };
}

function toolCall(name: string, args: Record<string, unknown>, index: number): LlmToolCall {
  return { id: `fake_call_${Date.now().toString(36)}_${index}`, name, arguments: JSON.stringify(args) };
}

function summarizeResults(parsed: ReturnType<typeof parseToolContent>, name: string): string {
  if (parsed.ok === false) {
    return ASSISTANT_TOOL_ERROR_ANSWER;
  }
  const data = parsed.data ?? {};
  if (name === 'knowledge.search') {
    const results = Array.isArray(data.results) ? (data.results as Citation[]) : [];
    return results.length > 0
      ? `По найденным фрагментам библиотеки: ${results.length} источник(ов).`
      : ASSISTANT_NOT_FOUND_ANSWER;
  }
  if (name === 'templates.count') {
    return `Подходящих шаблонов: ${Number(data.count ?? 0)}.`;
  }
  if (name === 'templates.filter' || name === 'templates.find') {
    const items = Array.isArray(data.items) ? data.items : [];
    return `Найдено шаблонов: ${items.length}.`;
  }
  if (name === 'jobs.count') {
    return `Задач: ${Number(data.count ?? 0)}.`;
  }
  if (name === 'jobs.get') {
    return 'Данные задачи получены.';
  }
  return 'Операция выполнена.';
}

/**
 * Deterministic fake-LLM из TZ §8.5. Режимы применяются только к FAKE_LLM_STAGE.
 * Fake запрещён в production (проверяет конфиг/readiness/worker).
 * S2: FAKE_ASSISTANT_MODE/FAKE_RAG_MODE/FAKE_TOOL_MODE — только тесты/локально.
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
        throw new LlmProviderError('Fake-LLM: провайдер недоступен (provider_error)', FAKE_USAGE, 'fake_error', 'fake');
      }
      if (mode === 'transient_provider_error' && request.attempt === 1) {
        throw new LlmProviderError(
          'Fake-LLM: временная ошибка провайдера (transient_provider_error)',
          FAKE_USAGE,
          'fake_error',
          'fake',
        );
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
        content:
          request.schemaName === 'idea.v1'
            ? '{"ideas": ['
            : request.schemaName === 'script.v2'
              ? '{"variants": ['
              : request.schemaName === 'script.repair.v1'
                ? '{"repairs": ['
                : request.schemaName === 'storyboard.v2' || request.schemaName === 'script.v3'
                  ? '{"slots": ['
                  : '{"scenes": [',
        usage: FAKE_USAGE,
        model: this.model,
      };
    }

    const repairMode = applies && ['repair_once', 'repair_partial', 'repair_stuck'].includes(mode);
    let content: unknown;
    if (request.schemaName === 'script.repair.v1') {
      content = repairPayload(request, request.context.template, repairMode ? mode : 'repair_once');
    } else if (request.stage === 'idea') {
      const payload = ideasPayload(request.context);
      if (applies && mode === 'invariant_violation') {
        payload.ideas[0]!.summary = FORBIDDEN_PHRASE;
      }
      content = payload;
    } else if (request.stage === 'script') {
      const maxTexts = applies && mode === 'max_texts';
      if (request.schemaName === 'script.v3') {
        const payload = scriptRevisionPayload(request.context.template, request.context.scriptVariant, maxTexts);
        if (repairMode) applyRevisionRepairOverflow(payload, request.context.template, mode);
        if (applies && mode === 'invariant_violation' && payload.slots[0]) {
          payload.slots[0].content = FORBIDDEN_PHRASE;
        }
        content = payload;
      } else if (request.schemaName === 'script.v1') {
        const payload = scriptPayload(request.context.template);
        if (applies && mode === 'invariant_violation') {
          payload.scenes[0]!.text = FORBIDDEN_PHRASE;
        }
        content = payload;
      } else {
        const payload = scriptVariantsPayload(request.context.template, maxTexts);
        if (repairMode) applyRepairOverflow(payload, request.context.template, mode);
        if (applies && mode === 'invariant_violation') {
          const first = payload.variants[0]?.slots[0];
          if (first) first.content = FORBIDDEN_PHRASE;
        }
        content = payload;
      }
    } else {
      const payload = storyboardPayload(request.context.template);
      if (applies && mode === 'invariant_violation') {
        if (payload.slots[0]) payload.slots[0].content = FORBIDDEN_PHRASE;
      }
      content = payload;
    }

    return { content: JSON.stringify(content), usage: FAKE_USAGE, model: this.model };
  }

  /** S2: fake tool calling/assistant loop и RAG-чат. Режимы — только тесты/локально. */
  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    // Day 34: фактическая модель вызова — в записях (fake-режим: модель маршрута).
    return { ...(await this.chatResult(request)), model: this.model };
  }

  private async chatResult(request: LlmChatRequest): Promise<LlmChatResult> {
    const c = this.config.get();
    // F-16: отдельный режим стилевого профиля (без tools/RAG).
    if (isStyleProfileRequest(request.messages)) {
      return this.fakeStyleProfile(request);
    }
    // ADR-025: storyboard.v3 с tool-поиском (fake детерминированный tool-loop).
    if (isStoryboardV3Request(request.messages)) {
      return this.fakeStoryboardTools(request);
    }
    // Day 34: заметная задержка fake-стадий (медленная очередь/семафор, S34-10/12).
    // По умолчанию 0 — детерминизм существующих тестов не меняется.
    if (c.FAKE_LLM_DELAY_MS > 0) await sleep(c.FAKE_LLM_DELAY_MS, request.signal);
    const userMessage = lastUserMessage(request.messages);
    const lower = userMessage.toLowerCase();
    const tools = toolMessages(request.messages);

    const mode = c.FAKE_ASSISTANT_MODE;
    if (mode === 'timeout') {
      await sleep(Math.max(c.ASSISTANT_LLM_TIMEOUT_MS + 5_000, 30_000), request.signal);
      return this.finalReply({
        answer: 'Ответ не получен.',
        needs_clarification: false,
        citation_chunk_ids: [],
        no_answer_reason: null,
      });
    }

    if (mode === 'clarify') {
      return this.finalReply({
        answer: 'Уточните, пожалуйста: какая тема, какой шаблон и какие параметры нужны?',
        needs_clarification: true,
        citation_chunk_ids: [],
        no_answer_reason: 'insufficient_data',
      });
    }

    if (mode === 'loop_limit') {
      return this.calls([toolCall('templates.count', { duration_min_sec: 1, duration_max_sec: 30 }, tools.length + 1)]);
    }

    if (mode === 'tool_error') {
      if (tools.length === 0) {
        if (LIBRARY_TRIGGER_RE.test(lower)) {
          return this.calls([
            toolCall('knowledge.search', { query: deriveSearchQuery(userMessage) }, 1),
          ]);
        }
        return this.calls([toolCall('jobs.count', { status: 'failed' }, 1)]);
      }
      // CI-режим отказа: даже если инструмент технически выполнился, помощник
      // сообщает о проблеме и не выдаёт выдуманный/лишний результат.
      return this.finalReply({
        answer: ASSISTANT_TOOL_ERROR_ANSWER,
        needs_clarification: false,
        citation_chunk_ids: [],
        no_answer_reason: 'tool_error',
      });
    }

    if (mode === 'two_read_tools') {
      return this.fakeTwoReadTools(userMessage, lower, tools);
    }

    if (mode === 'read_then_write') {
      return this.fakeReadThenWrite(userMessage, lower, tools);
    }

    // ADR-025: search_* (4 read-only media-tools) доступны в assistant-чате.
    // Fake в success-режиме детерминированно вызывает нужный media-tool по реплике.
    if (mode === 'success') {
      const mediaTool = mediaToolForMessage(lower);
      if (mediaTool) {
        const called = tools.find((t) => t.name === mediaTool);
        if (!called) {
          return this.calls([toolCall(mediaTool, { query: deriveSearchQuery(userMessage) }, tools.length + 1)]);
        }
        const parsed = parseToolContent(called.content);
        const items = parsed.ok === true && parsed.data && Array.isArray(parsed.data.items) ? parsed.data.items : [];
        return this.finalReply({
          answer:
            parsed.ok === false
              ? ASSISTANT_TOOL_ERROR_ANSWER
              : items.length > 0
                ? `Найдено медиа: ${items.length}.`
                : 'В медиа-библиотеке не найдено.',
          needs_clarification: false,
          citation_chunk_ids: [],
          no_answer_reason: parsed.ok === false ? 'tool_error' : items.length > 0 ? null : 'not_found',
        });
      }
    }

    // mode === 'success': F-15 — backend уже мог выполнить обязательный
    // knowledge.search для содержательного вопроса. Если поиск есть в turn —
    // отвечаем по его результатам (с проверяемыми citations); иначе для явного
    // запроса к библиотеке вызываем поиск сами, а для служебного вопроса —
    // прямой ответ без поиска.
    const searchTools = tools.filter((t) => t.name === 'knowledge.search');
    if (searchTools.length === 0) {
      if (LIBRARY_TRIGGER_RE.test(lower)) {
        return this.calls([toolCall('knowledge.search', { query: deriveSearchQuery(userMessage) }, tools.length + 1)]);
      }
      return this.finalReply({
        answer: 'Здравствуйте! Уточните, что именно нужно сделать: найти шаблоны, посчитать задачи или создать новую задачу?',
        needs_clarification: true,
        citation_chunk_ids: [],
        no_answer_reason: 'insufficient_data',
      });
    }
    const last = searchTools[searchTools.length - 1]!;
    const parsed = parseToolContent(last.content);
    const results = parsed.ok === true && Array.isArray(parsed.data?.results) ? (parsed.data.results as Citation[]) : [];
    if (parsed.ok === false) {
      return this.finalReply({
        answer: ASSISTANT_TOOL_ERROR_ANSWER,
        needs_clarification: false,
        citation_chunk_ids: [],
        no_answer_reason: 'tool_error',
      });
    }
    if (results.length === 0) {
      return this.finalReply({
        answer: ASSISTANT_NOT_FOUND_ANSWER,
        needs_clarification: false,
        citation_chunk_ids: [],
        no_answer_reason: 'not_found',
      });
    }
    return this.fakeLibraryAnswer(results);
  }

  /**
   * Fake storyboard.v3: детерминированный tool-loop без реального AI. Сначала
   * вызывает 4 read-only search-tool по запросу из темы, затем собирает
   * scenes/audio из ТОП-5 результатов и схемы шаблона. Ошибки/невалидный JSON —
   * через FAKE_LLM_MODE (только тесты/локально; production fake запрещён).
   */
  private fakeStoryboardTools(request: LlmChatRequest): LlmChatResult {
    const mode = this.config.get().FAKE_LLM_MODE;
    const context = decodeStoryboardV3Context(request.messages);
    if (!context) return this.finalReply({ answer: 'Нет контекста storyboard', needs_clarification: false, citation_chunk_ids: [], no_answer_reason: null });
    const toolMessagesList = toolMessages(request.messages);
    const called = new Set(toolMessagesList.map((t) => t.name));
    const missing = MEDIA_SEARCH_TOOL_NAMES.filter((name) => !called.has(name));
    if (missing.length > 0) {
      const query = storyboardSearchQuery(context);
      const startIndex = toolMessagesList.length;
      return this.calls(
        missing.map((name, index) => toolCall(name, { query }, startIndex + index + 1)),
      );
    }
    if (mode === 'invalid_json') {
      return { content: '{"scenes": [', toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
    }
    if (mode === 'invalid_schema') {
      return { content: JSON.stringify({ scenes: [] }), toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
    }
    const itemsByTool = new Map<string, Array<{ asset_id: string; duration_sec: number | null }>>();
    for (const t of toolMessagesList) {
      const name = t.name as MediaSearchToolName;
      if (!(MEDIA_SEARCH_TOOL_NAMES as readonly string[]).includes(name)) continue;
      const parsed = parseToolContent(t.content);
      const items = parsed.ok === true && parsed.data && Array.isArray(parsed.data.items) ? parsed.data.items : [];
      itemsByTool.set(
        name,
        (items as Array<Record<string, unknown>>)
          .map((item) => ({
            asset_id: typeof item.asset_id === 'string' ? item.asset_id : '',
            duration_sec: typeof item.duration_sec === 'number' ? item.duration_sec : null,
          }))
          .filter((item) => item.asset_id.length > 0),
      );
    }
    const payload = buildFakeStoryboardV3(context, itemsByTool);
    if (mode === 'invariant_violation') {
      const firstText = payload.scenes[0]?.text[0];
      if (firstText) firstText.content = FORBIDDEN_PHRASE;
    }
    return { content: JSON.stringify(payload), toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
  }

  private async fakeStyleProfile(request: LlmChatRequest): Promise<LlmChatResult> {
    const c = this.config.get();
    const mode = c.FAKE_LLM_MODE;
    const attempt = request.attempt ?? 1;
    const answers = extractStyleAnswers(request.messages);
    if (mode === 'provider_error') {
      throw new LlmProviderError('Fake-LLM: стилевой провайдер недоступен', FAKE_USAGE, 'fake_error', 'fake');
    }
    if (mode === 'transient_provider_error' && attempt === 1) {
      throw new LlmProviderError('Fake-LLM: временная ошибка стилевого провайдера', FAKE_USAGE, 'fake_error', 'fake');
    }
    if (mode === 'timeout') {
      await sleep(Math.min(c.AI_STAGE_TIMEOUT_MS, 50), request.signal);
      throw new LlmTimeoutError('Fake-LLM: таймаут стилевого провайдера');
    }
    if (mode === 'invalid_json') {
      return { content: '{"variants": [', toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
    }
    if (mode === 'invalid_schema') {
      return {
        content: JSON.stringify({ variants: {}, style_prompt: '' }),
        toolCalls: [],
        usage: FAKE_USAGE,
        finishReason: 'stop',
      };
    }
    const payload = styleProfilePayload(answers);
    if (mode === 'invariant_violation') {
      payload.style_prompt = FORBIDDEN_PHRASE;
    }
    if (mode === 'copy_violation') {
      const example = answers?.humor?.joke_examples?.[0];
      if (typeof example === 'string' && example.trim().length > 0) {
        payload.variants.humor['1'] = example.trim().slice(0, 300);
      }
    }
    return { content: JSON.stringify(payload), toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
  }

  private calls(calls: LlmToolCall[]): LlmChatResult {
    return { content: '', toolCalls: calls, usage: FAKE_USAGE, finishReason: 'tool_calls', model: this.model };
  }

  private finalReply(reply: AssistantReplyV1): LlmChatResult {
    return { content: assistantReply(reply), toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop', model: this.model };
  }

  private fakeLibraryAnswer(results: Citation[]): LlmChatResult {
    const c = this.config.get();
    const mode = c.FAKE_RAG_MODE;
    if (mode === 'invalid_citation') {
      return this.finalReply({
        answer: 'Ответ по документу (ссылка на выдуманный фрагмент).',
        needs_clarification: false,
        citation_chunk_ids: [FAKE_INVALID_CHUNK_ID],
        no_answer_reason: null,
      });
    }
    if (mode === 'no_answer') {
      return this.finalReply({
        answer: 'Ответ без опоры на источник.',
        needs_clarification: false,
        citation_chunk_ids: [],
        no_answer_reason: null,
      });
    }
    if (mode === 'tool_error') {
      return this.finalReply({
        answer: ASSISTANT_TOOL_ERROR_ANSWER,
        needs_clarification: false,
        citation_chunk_ids: [],
        no_answer_reason: 'tool_error',
      });
    }
    return this.finalReply({
      answer: summarizeResults({ ok: true, data: { results } }, 'knowledge.search'),
      needs_clarification: false,
      citation_chunk_ids: results.slice(0, 3).map((r) => r.chunk_id),
      no_answer_reason: null,
    });
  }

  private fakeTwoReadTools(
    userMessage: string,
    lower: string,
    tools: Array<{ name: string; content: string }>,
  ): LlmChatResult {
    const jobId = extractJobId(userMessage);
    const first = tools[0];
    if (!first) {
      if (jobId) {
        return this.calls([toolCall('jobs.get', { job_id: jobId }, 1)]);
      }
      if (lower.includes('сколько') && lower.includes('задач')) {
        return this.calls([toolCall('jobs.count', { status: 'failed' }, 1)]);
      }
      return this.calls([toolCall('templates.find', { query: extractTemplateQuery(userMessage), limit: 3 }, 1)]);
    }
    if (first.name === 'jobs.get' || first.name === 'jobs.count') {
      const parsed = parseToolContent(first.content);
      return this.finalReply({
        answer: summarizeResults(parsed, first.name),
        needs_clarification: false,
        citation_chunk_ids: [],
        no_answer_reason: parsed.ok === false ? 'tool_error' : null,
      });
    }
    if (tools.length === 1) {
      return this.calls([toolCall('templates.filter', { duration_min_sec: 1, duration_max_sec: 30, limit: 20 }, 2)]);
    }
    if (tools.length === 2) {
      return this.calls([toolCall('templates.count', { duration_min_sec: 1, duration_max_sec: 30 }, 3)]);
    }
    const last = tools[tools.length - 1]!;
    const parsed = parseToolContent(last.content);
    return this.finalReply({
      answer: summarizeResults(parsed, last.name),
      needs_clarification: false,
      citation_chunk_ids: [],
      no_answer_reason: parsed.ok === false ? 'tool_error' : null,
    });
  }

  private fakeReadThenWrite(
    userMessage: string,
    lower: string,
    tools: Array<{ name: string; content: string }>,
  ): LlmChatResult {
    const jobId = extractJobId(userMessage);
    const wantsRevise = REVISE_TRIGGER_RE.test(lower);
    if (wantsRevise) {
      if (!jobId) {
        return this.finalReply({
          answer: 'Уточните, какую именно задачу изменить и что в ней поменять (нужен job_id и новые поля).',
          needs_clarification: true,
          citation_chunk_ids: [],
          no_answer_reason: 'insufficient_data',
        });
      }
      const first = tools[0];
      if (!first) {
        return this.calls([toolCall('jobs.get', { job_id: jobId }, 1)]);
      }
      const hasRevise = tools.some((t) => t.name === 'jobs.revise');
      if (!hasRevise) {
        return this.calls([
          toolCall('jobs.revise', { parent_job_id: jobId, topic: extractNewTopic(userMessage) }, tools.length + 1),
        ]);
      }
      const last = tools[tools.length - 1]!;
      const parsed = parseToolContent(last.content);
      if (parsed.ok === false) {
        return this.finalReply({
          answer: parsed.error?.message ?? ASSISTANT_TOOL_ERROR_ANSWER,
          needs_clarification: false,
          citation_chunk_ids: [],
          no_answer_reason: 'tool_error',
        });
      }
      return this.finalReply({
        answer: 'Создана заявка на изменение задачи. Подтвердите её, чтобы создать новую версию.',
        needs_clarification: false,
        citation_chunk_ids: [],
        no_answer_reason: null,
      });
    }

    // jobs.create: сначала read (templates.find), затем write (jobs.create).
    const findCall = tools.find((t) => t.name === 'templates.find');
    const createCall = tools.find((t) => t.name === 'jobs.create');
    if (!findCall) {
      return this.calls([toolCall('templates.find', { query: extractTemplateQuery(userMessage), limit: 3 }, 1)]);
    }
    if (!createCall) {
      const parsed = parseToolContent(findCall.content);
      const items = parsed.ok === true && Array.isArray(parsed.data?.items) ? (parsed.data.items as Array<{ id?: string }>) : [];
      const templateId = items.find((i) => typeof i.id === 'string')?.id;
      if (!templateId) {
        return this.finalReply({
          answer: 'Уточните, пожалуйста, какой шаблон использовать: подходящий активный шаблон не найден.',
          needs_clarification: true,
          citation_chunk_ids: [],
          no_answer_reason: 'insufficient_data',
        });
      }
      const args: Record<string, unknown> = {
        template_id: templateId,
        topic: extractTopic(userMessage) ?? userMessage.slice(0, 2000),
      };
      return this.calls([toolCall('jobs.create', args, tools.length + 1)]);
    }
    const parsed = parseToolContent(createCall.content);
    if (parsed.ok === false) {
      return this.finalReply({
        answer: parsed.error?.message ?? ASSISTANT_TOOL_ERROR_ANSWER,
        needs_clarification: false,
        citation_chunk_ids: [],
        no_answer_reason: 'tool_error',
      });
    }
    return this.finalReply({
      answer: 'Создана заявка на создание задачи. Подтвердите её, чтобы запустить job.',
      needs_clarification: false,
      citation_chunk_ids: [],
      no_answer_reason: null,
    });
  }
}

function mediaToolForMessage(lower: string): MediaSearchToolName | null {
  if (/музык|озвучк|трек\b/.test(lower)) return 'search_music';
  if (/видео-?мем|видеомем/.test(lower)) return 'search_video_memes';
  if (/фото-?мем|фотомем|\bмем/.test(lower)) return 'search_photo_memes';
  if (/фото|изображен|картинк/.test(lower)) return 'search_photo_images';
  return null;
}

function storyboardSearchQuery(context: StoryboardV3Context): string {
  const firstScript = context.script.slots.map((slot) => slot.content).find((content) => content.trim().length > 0);
  const raw = `${context.topic} ${firstScript ?? ''}`.trim();
  const query = raw.replace(/\s+/g, ' ').slice(0, 500);
  return query.length > 0 ? query : 'мем';
}

function toolForMediaSlot(kind: string): MediaSearchToolName {
  for (const name of MEDIA_SEARCH_TOOL_NAMES) {
    if (MEDIA_SEARCH_TOOL_TO_KIND[name] === kind) return name;
  }
  return 'search_photo_images';
}

/**
 * Детерминированная сборка storyboard.v3 из top-5 fake-результатов: сцены/слоты
 * из замороженного шаблона, тексты строго из script, длительность видео из
 * ассета (без trim), аудио 0/1 из search_music.
 */
function buildFakeStoryboardV3(
  context: StoryboardV3Context,
  itemsByTool: Map<string, Array<{ asset_id: string; duration_sec: number | null }>>,
): StoryboardV3ModelOutput {
  const spec = context.spec;
  const scriptMap = new Map(context.script.slots.map((slot) => [slot.slot_id, slot.content]));
  const templateScenes = [...(spec.scenes ?? [])].sort((a, b) => a.ordinal - b.ordinal);
  const nextIndexByTool = new Map<string, number>();
  const drafts: Array<{
    ordinal: number;
    duration: number;
    minDuration: number;
    hasVideo: boolean;
    media: StoryboardV3ModelMedia[];
    text: StoryboardV3ModelText[];
    transition: StoryboardV3ModelScene['transition'];
    transitionDuration: number;
  }> = [];

  for (const scene of templateScenes) {
    const media: StoryboardV3ModelMedia[] = [];
    let videoDuration: number | null = null;
    for (const slot of scene.media_slots) {
      const toolName = toolForMediaSlot(slot.kind);
      const items = itemsByTool.get(toolName) ?? [];
      const minNeeded = slot.min_count;
      const desired = Math.max(minNeeded, items.length > 0 ? minNeeded : 0);
      const count = Math.min(slot.max_count, desired, items.length);
      for (let i = 0; i < count; i++) {
        const index = nextIndexByTool.get(toolName) ?? 0;
        const item = items[index % items.length];
        nextIndexByTool.set(toolName, index + 1);
        if (!item) continue;
        media.push({ slot_id: slot.slot_id, asset_id: item.asset_id });
        if (slot.kind === 'video_meme' && item.duration_sec !== null && videoDuration === null) {
          videoDuration = item.duration_sec;
        }
      }
    }
    const transition = scene.transition_options.allowed[0] ?? 'cut';
    const range = scene.transition_options.duration_sec;
    const transitionDuration =
      transition === 'cut' ? 0 : Math.min(range.max, Math.max(range.min, Math.min(0.3, range.max)));
    const minDuration = scene.min_duration_sec ?? 0.5;
    const duration = videoDuration !== null ? videoDuration : Math.max(minDuration, 3);
    const text: StoryboardV3ModelText[] = [];
    for (const textSlot of scene.text) {
      const content = scriptMap.get(textSlot.slot_id);
      if (content !== undefined) text.push({ slot_id: textSlot.slot_id, content });
    }
    drafts.push({
      ordinal: scene.ordinal,
      duration,
      minDuration,
      hasVideo: videoDuration !== null,
      media,
      text,
      transition,
      transitionDuration,
    });
  }

  // Привести сумму к duration_range/≤30, не меняя длительности видео-сцен.
  let total = drafts.reduce((sum, scene) => sum + scene.duration, 0);
  const maxTotal = Math.min(30, spec.duration_range?.max_sec ?? 30);
  const minTotal = spec.duration_range?.min_sec ?? 0;
  if (total > maxTotal) {
    for (const scene of drafts) {
      if (!scene.hasVideo && total > maxTotal) {
        const reducible = Math.max(0, scene.duration - scene.minDuration);
        const delta = Math.min(reducible, total - maxTotal);
        scene.duration -= delta;
        total -= delta;
      }
    }
  }
  if (total < minTotal && drafts.length > 0) {
    const target = [...drafts].reverse().find((scene) => !scene.hasVideo) ?? drafts[drafts.length - 1]!;
    target.duration += minTotal - total;
  }

  let elapsed = 0;
  const scenes: StoryboardV3ModelScene[] = drafts.map((scene) => {
    const start = Math.round(elapsed * 1e6) / 1e6;
    const duration = Math.round(scene.duration * 1e6) / 1e6;
    elapsed = Math.round((elapsed + duration) * 1e6) / 1e6;
    return {
      ordinal: scene.ordinal,
      start_sec: start,
      duration_sec: duration,
      transition: scene.transition,
      transition_duration_sec: scene.transitionDuration,
      media: scene.media,
      text: scene.text,
    };
  });
  const musicItems = itemsByTool.get('search_music') ?? [];
  const audio: StoryboardV3ModelAudio | null =
    spec.audio_policy?.allowed && musicItems[0]
      ? { slot_id: 'audio', asset_id: musicItems[0].asset_id, start_sec: 0 }
      : null;
  return { scenes, audio };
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
