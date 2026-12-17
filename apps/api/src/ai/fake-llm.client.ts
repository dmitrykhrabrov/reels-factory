import {
  AI_SCHEMA_VERSIONS,
  ASSISTANT_NOT_FOUND_ANSWER,
  ASSISTANT_TOOL_ERROR_ANSWER,
  type AssistantReplyV1,
  type Citation,
  type IdeaV1,
  type JobIdea,
  type RagAnswerV1,
  type ScriptV1,
  type StoryboardV1,
  type TemplateDto,
} from '@reels/contracts';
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

  /** S2: fake tool calling/assistant loop и RAG-чат. Режимы — только тесты/локально. */
  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    const c = this.config.get();
    const userMessage = lastUserMessage(request.messages);
    const lower = userMessage.toLowerCase();
    const tools = toolMessages(request.messages);
    const toolsUsed = request.tools !== undefined;

    // RAG-чат (отдельный API): без tools; fakeContext несёт результаты поиска.
    if (!toolsUsed) {
      return this.fakeRagChat(request);
    }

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

    // mode === 'success': RAG через knowledge.search при явном запросе к библиотеке,
    // иначе прямой ответ без инструментов.
    if (LIBRARY_TRIGGER_RE.test(lower)) {
      const searchTools = tools.filter((t) => t.name === 'knowledge.search');
      if (searchTools.length === 0) {
        return this.calls([toolCall('knowledge.search', { query: deriveSearchQuery(userMessage) }, tools.length + 1)]);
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

    return this.finalReply({
      answer: 'Здравствуйте! Уточните, что именно нужно сделать: найти шаблоны, посчитать задачи или создать новую задачу?',
      needs_clarification: true,
      citation_chunk_ids: [],
      no_answer_reason: 'insufficient_data',
    });
  }

  private calls(calls: LlmToolCall[]): LlmChatResult {
    return { content: '', toolCalls: calls, usage: FAKE_USAGE, finishReason: 'tool_calls' };
  }

  private finalReply(reply: AssistantReplyV1): LlmChatResult {
    return { content: assistantReply(reply), toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
  }

  private fakeRagChat(request: LlmChatRequest): LlmChatResult {
    const c = this.config.get();
    const results = (request.fakeContext?.searchResults ?? []) as Citation[];
    const mode = c.FAKE_RAG_MODE;
    if (results.length === 0) {
      const answer: RagAnswerV1 = { found: false, answer: ASSISTANT_NOT_FOUND_ANSWER, citation_chunk_ids: [] };
      return { content: JSON.stringify(answer), toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
    }
    if (mode === 'tool_error') {
      const answer: RagAnswerV1 = { found: false, answer: 'Сервис поиска недоступен.', citation_chunk_ids: [] };
      return { content: JSON.stringify(answer), toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
    }
    if (mode === 'invalid_citation') {
      const answer: RagAnswerV1 = {
        found: true,
        answer: 'Ответ по документу (ссылка на выдуманный фрагмент).',
        citation_chunk_ids: [FAKE_INVALID_CHUNK_ID],
      };
      return { content: JSON.stringify(answer), toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
    }
    if (mode === 'no_answer') {
      const answer: RagAnswerV1 = {
        found: true,
        answer: 'Ответ без опоры на источник.',
        citation_chunk_ids: [],
      };
      return { content: JSON.stringify(answer), toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
    }
    const answer: RagAnswerV1 = {
      found: true,
      answer: summarizeResults({ ok: true, data: { results } }, 'knowledge.search'),
      citation_chunk_ids: results.slice(0, 3).map((r) => r.chunk_id),
    };
    return { content: JSON.stringify(answer), toolCalls: [], usage: FAKE_USAGE, finishReason: 'stop' };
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
