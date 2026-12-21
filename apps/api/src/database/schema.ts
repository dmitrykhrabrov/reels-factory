import { relations, sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type {
  AssistantReplyV1,
  Citation,
  DraftVersionStatus,
  IdeaOutput,
  JobInput,
  JobSettings,
  JobStatus,
  JobStyleSnapshot,
  StyleAnswers,
  StyleGeneratedBy,
  StyleProfileStatus,
  StyleVariants,
  MusicTrackStatus,
  MediaAssetKind,
  MediaAssetSource,
  MediaAssetStatus,
  MediaAssetTextField,
  PendingActionStatus,
  PromptVersionRef,
  RagDocumentStatus,
  RagVersionStatus,
  RenderRunStatus,
  ReviewDecision,
  ScriptV1,
  ScriptVariantContent,
  ScriptVariantRepair,
  ScriptVariantSource,
  ScriptVariantStatus,
  StoryboardV1,
  StoryboardV3,
  TemplateMediaKind,
  TemplateMediaStatus,
  TemplateSlot,
  TemplateSpec,
} from '@reels/contracts';

/** USER: owner/author; публичной регистрации нет; профиль определяется по пользователю. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').notNull(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_uq').on(t.email), index('users_profile_idx').on(t.profileId)],
);

export const profiles = pgTable('profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  language: text('language').notNull().default('ru'),
  audience: text('audience').notNull().default(''),
  themes: jsonb('themes').$type<string[]>().notNull().default([]),
  taboos: jsonb('taboos').$type<string[]>().notNull().default([]),
  cta: text('cta').notNull().default(''),
  disclaimer: text('disclaimer').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** F-16: 4 шкалы; tone/seriousness/length удалены. */
export interface ScaleLimits {
  temperature: { min: number; max: number };
  humor: { min: number; max: number };
  harshness: { min: number; max: number };
  formality: { min: number; max: number };
}

/** TONE_SETTINGS: defaults шкал, пределы и человекочитаемые описания. */
export const toneSettings = pgTable(
  'tone_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    defaults: jsonb('defaults').$type<JobSettings>().notNull(),
    limits: jsonb('limits').$type<ScaleLimits>().notNull(),
    scales: jsonb('scales').$type<unknown[]>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tone_settings_profile_uq').on(t.profileId)],
);

/** PROMPT: system/invariants общие, profile/design_code — профильные. */
export const prompts = pgTable(
  'prompts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id').references(() => profiles.id),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('prompts_profile_kind_idx').on(t.profileId, t.kind)],
);

/** PROMPT_VERSION: версии неизменяемы; активная версия — максимальная для prompt. */
export const promptVersions = pgTable(
  'prompt_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    promptId: uuid('prompt_id')
      .notNull()
      .references(() => prompts.id),
    version: integer('version').notNull(),
    content: text('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('prompt_versions_prompt_version_uq').on(t.promptId, t.version)],
);

export const templates = pgTable(
  'templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    title: text('title').notNull(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    style: text('style').notNull(),
    durationSec: integer('duration_sec').notNull(),
    sceneCount: integer('scene_count').notNull(),
    aspectRatio: text('aspect_ratio').notNull().default('9:16'),
    resolution: text('resolution').notNull().default('1080x1920'),
    fps: integer('fps').notNull().default(30),
    slots: jsonb('slots').$type<TemplateSlot[]>().notNull(),
    schema: jsonb('schema').$type<Record<string, unknown>>().notNull(),
    rights: text('rights').notNull(),
    source: text('source').notNull(),
    status: text('status').notNull().default('active'),
    version: text('version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('templates_profile_status_idx').on(t.profileId, t.status)],
);

/**
 * JOB: снимок конфигурации (profile/template/input/settings/prompt_versions/model)
 * неизменяем. Статус, ошибка, usage и тайминги — производные поля.
 */
export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    templateId: uuid('template_id')
      .notNull()
      .references(() => templates.id),
    templateVersion: text('template_version').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    /** Sprint 2: server-only ссылка на родителя (jobs.revise); nullable и аддитивно. */
    parentJobId: uuid('parent_job_id').references((): AnyPgColumn => jobs.id),
    traceId: uuid('trace_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    input: jsonb('input').$type<JobInput>().notNull(),
    settings: jsonb('settings').$type<JobSettings>().notNull(),
    /**
     * F-16: замороженный снимок стилевого слоя (active-версия пользователя
     * или fallback). Nullable: старые job не переписываются.
     */
    styleSnapshot: jsonb('style_snapshot').$type<JobStyleSnapshot | null>(),
    promptVersions: jsonb('prompt_versions').$type<PromptVersionRef[]>().notNull(),
    model: text('model').notNull(),
    /** ADR-025: метка нового storyboard-этапа; NULL — старые job (не переписываются). */
    storyboardEngine: text('storyboard_engine').$type<'llm_tools'>(),
    status: text('status').$type<JobStatus>().notNull().default('queued'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    errorDetails: jsonb('error_details').$type<Record<string, unknown> | null>(),
    /**
     * F-08: выбранный slot-ready-вариант сценария (nullable до выбора).
     * FK на job_script_variants добавляется миграцией 0007 после создания таблицы.
     */
    selectedScriptVariantId: uuid('selected_script_variant_id'),
    /** F-08: число успешных ревизий сценария (лимит ≤3 на job). */
    revisionCount: integer('revision_count').notNull().default(0),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    costUsd: doublePrecision('cost_usd').notNull().default(0),
    queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
    awaitingSelectionAt: timestamp('awaiting_selection_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('jobs_created_by_idempotency_uq').on(t.createdBy, t.idempotencyKey),
    index('jobs_profile_created_idx').on(t.profileId, t.createdAt),
    index('jobs_status_idx').on(t.status),
    index('jobs_parent_idx').on(t.parentJobId),
  ],
);

export const jobIdeas = pgTable(
  'job_ideas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id),
    ordinal: integer('ordinal').notNull(),
    title: text('title').notNull(),
    hook: text('hook').notNull(),
    angle: text('angle').notNull(),
    summary: text('summary').notNull(),
    sourceRefs: jsonb('source_refs').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('job_ideas_job_ordinal_uq').on(t.jobId, t.ordinal), index('job_ideas_job_idx').on(t.jobId)],
);

/** JOB_SELECTION: append-only, максимум одна запись на job. */
export const jobSelections = pgTable(
  'job_selections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id),
    ideaId: uuid('idea_id')
      .notNull()
      .references(() => jobIdeas.id),
    selectedBy: uuid('selected_by')
      .notNull()
      .references(() => users.id),
    idempotencyKey: text('idempotency_key').notNull(),
    traceId: uuid('trace_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('job_selections_job_uq').on(t.jobId), index('job_selections_idea_idx').on(t.ideaId)],
);

/**
 * F-08: slot-ready-варианты сценария. Первичная генерация создаёт 2 строки
 * (ordinal 1/2, version 1, source=generation); ревизия промптом добавляет
 * новую версию того же ordinal (source=revision, parent_id) и не перезаписывает
 * старые строки. source — generation|revision; status — active|selected|superseded.
 */
export const jobScriptVariants = pgTable(
  'job_script_variants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id),
    version: integer('version').notNull(),
    ordinal: integer('ordinal').notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => jobScriptVariants.id),
    source: text('source').$type<ScriptVariantSource>().notNull(),
    /** Промпт ревизии (только source=revision); для generation — null. */
    prompt: text('prompt'),
    content: jsonb('content').$type<ScriptVariantContent>().notNull(),
    /** F-18/A: nullable repair-пометка (rounds/slots/issues); модель поле не задаёт. */
    repair: jsonb('repair').$type<ScriptVariantRepair | null>(),
    status: text('status').$type<ScriptVariantStatus>().notNull().default('active'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Аудит выбора варианта (заполняется при select-script). */
    selectedBy: uuid('selected_by').references(() => users.id),
    selectedAt: timestamp('selected_at', { withTimezone: true }),
    /**
     * fix-03b: Idempotency-Key ревизии и hash запроса для реплея.
     * select-script эти колонки не перезаписывает: иначе терялся ключ ревизии.
     */
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
    /** Idempotency-Key выбора сценария и hash запроса для реплея select-script. */
    selectionIdempotencyKey: text('selection_idempotency_key'),
    selectionRequestHash: text('selection_request_hash'),
  },
  (t) => [
    uniqueIndex('job_script_variants_job_ordinal_version_uq').on(t.jobId, t.ordinal, t.version),
    uniqueIndex('job_script_variants_job_idempotency_uq')
      .on(t.jobId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    uniqueIndex('job_script_variants_job_selection_idempotency_uq')
      .on(t.jobId, t.selectionIdempotencyKey)
      .where(sql`${t.selectionIdempotencyKey} IS NOT NULL`),
    index('job_script_variants_job_status_idx').on(t.jobId, t.status),
    index('job_script_variants_parent_idx').on(t.parentId),
  ],
);

export const jobArtifacts = pgTable(
  'job_artifacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id),
    stage: text('stage').notNull(),
    schemaVersion: text('schema_version').notNull(),
    payload: jsonb('payload').$type<ScriptV1 | StoryboardV1 | StoryboardV3>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('job_artifacts_job_stage_uq').on(t.jobId, t.stage)],
);

export const jobEvents = pgTable(
  'job_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    jobId: uuid('job_id').references(() => jobs.id),
    traceId: uuid('trace_id').notNull(),
    event: text('event').notNull(),
    stage: text('stage'),
    attempt: integer('attempt'),
    status: text('status'),
    errorCode: text('error_code'),
    model: text('model'),
    promptTokens: integer('prompt_tokens'),
    completionTokens: integer('completion_tokens'),
    costUsd: doublePrecision('cost_usd'),
    latencyMs: integer('latency_ms'),
    queueWaitMs: integer('queue_wait_ms'),
    payload: jsonb('payload').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('job_events_job_idx').on(t.jobId),
    index('job_events_trace_idx').on(t.traceId),
    index('job_events_created_idx').on(t.createdAt),
    index('job_events_event_idx').on(t.event),
  ],
);

/**
 * Защищённое хранилище полных промптов и сырых ответов модели.
 * Не отдаётся через API и не пишется в stdout; доступ только owner/DevOps по runbook.
 */
export const aiExchanges = pgTable(
  'ai_exchanges',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id),
    traceId: uuid('trace_id').notNull(),
    stage: text('stage').notNull(),
    attempt: integer('attempt').notNull(),
    model: text('model').notNull(),
    prompt: text('prompt').notNull(),
    rawResponse: text('raw_response'),
    errorCode: text('error_code'),
    /** F-18/A: generation|revision|repair (null — старые стадии/строка истории). */
    purpose: text('purpose'),
    /** F-18/A: номер repair-раунда стадии script (1..2); null для не-repair. */
    repairRound: integer('repair_round'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_exchanges_job_idx').on(t.jobId)],
);

/**
 * Day 34 (FR-D34-08…17, §2.10): кэш ответов LLM в PostgreSQL (без Redis).
 * Ключ — sha256 канонического запроса; ответ — jsonb {content, tool_calls,
 * usage, finish_reason}. Связей FK с jobs/users нет; через API не отдаётся.
 */
export const aiResponseCache = pgTable(
  'ai_response_cache',
  {
    cacheKey: text('cache_key').primaryKey(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    kind: text('kind').notNull().default('llm'),
    stage: text('stage'),
    response: jsonb('response').$type<AiCacheResponse>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    hitCount: integer('hit_count').notNull().default(0),
  },
  (t) => [
    index('ai_response_cache_expires_idx').on(t.expiresAt),
    index('ai_response_cache_last_used_idx').on(t.lastUsedAt),
  ],
);

export type AiCacheResponse = {
  content: string;
  tool_calls: Array<{ id: string; name: string; arguments: string }>;
  usage: { prompt_tokens: number; completion_tokens: number };
  finish_reason: string | null;
};

/**
 * Transactional outbox: job + событие + намерение постановки в очередь
 * пишутся одной транзакцией. pg-boss не участвует в транзакции приложения,
 * поэтому доставка в очередь идёт отдельным диспетчером (at-least-once),
 * а worker идемпотентен по job_id + stage.
 */
export const queueOutbox = pgTable(
  'queue_outbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id),
    stage: text('stage').notNull(),
    traceId: uuid('trace_id').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
  },
  (t) => [index('queue_outbox_pending_idx').on(t.dispatchedAt)],
);

export const workerHeartbeats = pgTable('worker_heartbeats', {
  workerId: text('worker_id').primaryKey(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
});

// =====================================================================
// Sprint 2: помощник (threads/turns/messages/tool_calls/pending_actions)
// =====================================================================

export const assistantThreads = pgTable(
  'assistant_threads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('assistant_threads_profile_idx').on(t.profileId, t.updatedAt),
    index('assistant_threads_user_idx').on(t.userId),
  ],
);

export const assistantTurns = pgTable(
  'assistant_turns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => assistantThreads.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    traceId: uuid('trace_id').notNull(),
    status: text('status').notNull().default('running'),
    steps: integer('steps').notNull().default(0),
    costUsd: doublePrecision('cost_usd').notNull().default(0),
    llmCostUsd: doublePrecision('llm_cost_usd').notNull().default(0),
    embeddingTokens: integer('embedding_tokens').notNull().default(0),
    embeddingCostUsd: doublePrecision('embedding_cost_usd').notNull().default(0),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    latencyMs: integer('latency_ms'),
    errorCode: text('error_code'),
    response: jsonb('response').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('assistant_turns_user_idempotency_uq').on(t.userId, t.idempotencyKey),
    index('assistant_turns_thread_idx').on(t.threadId),
    index('assistant_turns_created_idx').on(t.createdAt),
    index('assistant_turns_profile_idx').on(t.profileId),
  ],
);

export const assistantMessages = pgTable(
  'assistant_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    turnId: uuid('turn_id')
      .notNull()
      .references(() => assistantTurns.id),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => assistantThreads.id),
    role: text('role').notNull(),
    content: text('content').notNull(),
    citations: jsonb('citations').$type<Citation[]>().notNull().default([]),
    needsClarification: boolean('needs_clarification'),
    noAnswerReason: text('no_answer_reason'),
    /** F-15: опора ответа (documents|none), вычисляется backend. */
    grounding: text('grounding').$type<'documents' | 'none'>(),
    /** F-15: явная пометка fallback для ответа без опоры на документы. */
    fallbackMessage: text('fallback_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('assistant_messages_thread_idx').on(t.threadId, t.createdAt),
    index('assistant_messages_turn_idx').on(t.turnId),
  ],
);

export const assistantToolCalls = pgTable(
  'assistant_tool_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    turnId: uuid('turn_id')
      .notNull()
      .references(() => assistantTurns.id),
    step: integer('step').notNull(),
    toolCallId: text('tool_call_id').notNull(),
    toolName: text('tool_name').notNull(),
    args: jsonb('args').$type<Record<string, unknown>>().notNull().default({}),
    status: text('status').notNull(),
    errorCode: text('error_code'),
    resultSummary: jsonb('result_summary').$type<Record<string, unknown> | null>(),
    latencyMs: integer('latency_ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('assistant_tool_calls_turn_idx').on(t.turnId), index('assistant_tool_calls_tool_idx').on(t.toolName)],
);

export const assistantPendingActions = pgTable(
  'assistant_pending_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => assistantThreads.id),
    turnId: uuid('turn_id')
      .notNull()
      .references(() => assistantTurns.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    toolName: text('tool_name').notNull(),
    args: jsonb('args').$type<Record<string, unknown>>().notNull(),
    summary: jsonb('summary').$type<Record<string, unknown>>().notNull(),
    status: text('status').$type<PendingActionStatus>().notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    resultingJobId: uuid('resulting_job_id').references(() => jobs.id),
    errorCode: text('error_code'),
    sourceTraceId: uuid('source_trace_id').notNull(),
    decisionTraceId: uuid('decision_trace_id'),
  },
  (t) => [
    index('assistant_pending_actions_status_expires_idx').on(t.status, t.expiresAt),
    index('assistant_pending_actions_thread_idx').on(t.threadId),
    index('assistant_pending_actions_user_idx').on(t.userId),
    index('assistant_pending_actions_profile_idx').on(t.profileId),
  ],
);

// =====================================================================
// Sprint 2: RAG (документы, версии, чанки, события, отдельный чат)
// =====================================================================

export const ragDocuments = pgTable(
  'rag_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    title: text('title').notNull(),
    author: text('author').notNull(),
    language: text('language').notNull(),
    rights: text('rights').notNull().default(''),
    rightsBasis: text('rights_basis').notNull(),
    rightsConfirmed: boolean('rights_confirmed').notNull().default(false),
    noPersonalData: boolean('no_personal_data').notNull().default(false),
    currentVersion: text('current_version').notNull(),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    status: text('status').$type<RagDocumentStatus>().notNull().default('uploaded'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
  },
  (t) => [
    uniqueIndex('rag_documents_created_by_idempotency_uq').on(t.createdBy, t.idempotencyKey),
    index('rag_documents_profile_created_idx').on(t.profileId, t.createdAt),
    index('rag_documents_profile_status_idx').on(t.profileId, t.status),
  ],
);

export const ragDocumentVersions = pgTable(
  'rag_document_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => ragDocuments.id),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    version: text('version').notNull(),
    fileName: text('file_name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    checksum: text('checksum').notNull(),
    storageKey: text('storage_key').notNull(),
    pageCount: integer('page_count'),
    status: text('status').$type<RagVersionStatus>().notNull().default('uploaded'),
    errorCode: text('error_code'),
    embeddingModel: text('embedding_model'),
    embeddingDimensions: integer('embedding_dimensions'),
    embeddingTokens: integer('embedding_tokens').notNull().default(0),
    embeddingCostUsd: doublePrecision('embedding_cost_usd').notNull().default(0),
    indexedAt: timestamp('indexed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
  },
  (t) => [
    uniqueIndex('rag_versions_document_version_uq').on(t.documentId, t.version),
    uniqueIndex('rag_versions_created_by_idempotency_uq').on(t.createdBy, t.idempotencyKey),
    index('rag_versions_document_idx').on(t.documentId),
    index('rag_versions_status_idx').on(t.status),
  ],
);

export const ragChunks = pgTable(
  'rag_chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => ragDocuments.id),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    version: text('version').notNull(),
    page: integer('page'),
    charStart: integer('char_start').notNull(),
    charEnd: integer('char_end').notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    text: text('text').notNull(),
    /**
     * S2-amendment 2026-12-18: e5-base/768. Старая колонка embedding vector(1536)
     * удаляется отдельной forward-миграцией после переиндексации; чтение/поиск —
     * только по embedding_e5. chunk_id/тексты/страницы/позиции не меняются.
     */
    embeddingE5: vector('embedding_e5', { dimensions: 768 }),
    embeddingModel: text('embedding_model').notNull(),
    embeddingDimensions: integer('embedding_dimensions'),
    /** Признак усечения входа для эмбеддинга (текст чанка при этом не меняется). */
    embeddingTruncated: boolean('embedding_truncated').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('rag_chunks_document_version_chunk_uq').on(t.documentId, t.version, t.chunkIndex),
    index('rag_chunks_document_version_idx').on(t.documentId, t.version),
    index('rag_chunks_profile_idx').on(t.profileId),
  ],
);

export const ragDocumentEvents = pgTable(
  'rag_document_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    traceId: uuid('trace_id').notNull(),
    documentId: uuid('document_id').references(() => ragDocuments.id),
    profileId: uuid('profile_id').references(() => profiles.id),
    version: text('version'),
    event: text('event').notNull(),
    status: text('status'),
    errorCode: text('error_code'),
    embeddingTokens: integer('embedding_tokens'),
    costUsd: doublePrecision('cost_usd'),
    latencyMs: integer('latency_ms'),
    payload: jsonb('payload').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('rag_events_document_idx').on(t.documentId),
    index('rag_events_trace_idx').on(t.traceId),
    index('rag_events_created_idx').on(t.createdAt),
    index('rag_events_event_idx').on(t.event),
    index('rag_events_profile_idx').on(t.profileId, t.createdAt),
  ],
);

export const ragIndexOutbox = pgTable(
  'rag_index_outbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => ragDocuments.id),
    versionId: uuid('version_id')
      .notNull()
      .references(() => ragDocumentVersions.id),
    version: text('version').notNull(),
    kind: text('kind').notNull().default('index'),
    traceId: uuid('trace_id').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
  },
  (t) => [index('rag_index_outbox_pending_idx').on(t.dispatchedAt)],
);

// =====================================================================
// Sprint 3: медиа-контур (шаблоны/музыка/drafts/рендеры/ревью/экспорт)
// =====================================================================

export const templateVersions = pgTable(
  'template_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => templates.id),
    version: text('version').notNull(),
    spec: jsonb('spec').$type<TemplateSpec>().notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('template_versions_template_version_uq').on(t.templateId, t.version),
    index('template_versions_template_idx').on(t.templateId),
  ],
);

/**
 * Sprint 3.5: фиксированные медиа шаблонов (фото/видео/мемы/авторское видео).
 * Бинарник — только в приватном S3; здесь метаданные, права и checksum.
 * storage_key наружу через API не отдаётся; удаление запрещено — только архив.
 */
export const templateMedia = pgTable(
  'template_media',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    kind: text('kind').$type<TemplateMediaKind>().notNull(),
    storageKey: text('storage_key').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    checksum: text('checksum').notNull(),
    width: integer('width'),
    height: integer('height'),
    durationSec: doublePrecision('duration_sec'),
    rights: text('rights').notNull().default(''),
    rightsBasis: text('rights_basis').notNull().default(''),
    rightsConfirmed: boolean('rights_confirmed').notNull().default(false),
    // F-11/v1.5: owner_risk — явное общее исключение из проверок прав (не rights_confirmed).
    ownerRisk: boolean('owner_risk').notNull().default(false),
    ownerRiskBasis: text('owner_risk_basis').notNull().default(''),
    ownerRiskBy: uuid('owner_risk_by').references(() => users.id),
    ownerRiskAt: timestamp('owner_risk_at', { withTimezone: true }),
    // F-10/F-11: кураторские метаданные; mood — только ручные теги.
    description: text('description').notNull().default(''),
    source: text('source').notNull().default(''),
    attribution: text('attribution').notNull().default(''),
    mood: jsonb('mood').$type<string[]>().notNull().default([]),
    language: text('language').notNull().default(''),
    culturalRef: text('cultural_ref').notNull().default(''),
    toxicity: text('toxicity').notNull().default('none'),
    screened: boolean('screened').notNull().default(false),
    screeningNotes: text('screening_notes').notNull().default(''),
    status: text('status').$type<TemplateMediaStatus>().notNull().default('active'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
  },
  (t) => [
    uniqueIndex('template_media_created_by_idempotency_uq')
      .on(t.createdBy, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    index('template_media_profile_created_idx').on(t.profileId, t.createdAt),
    index('template_media_profile_kind_status_idx').on(t.profileId, t.kind, t.status),
  ],
);

/**
 * F-11/v1.5: аудит изменений медиа шаблонов (права/owner_risk/архив/метаданные).
 * Пишется owner-мутациями PATCH; payload — только имена изменённых полей/флаги,
 * без секретов и ПД.
 */
export const templateMediaAudit = pgTable(
  'template_media_audit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => templateMedia.id),
    action: text('action').notNull(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => users.id),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('template_media_audit_media_created_idx').on(t.mediaId, t.createdAt),
    index('template_media_audit_profile_created_idx').on(t.profileId, t.createdAt),
  ],
);

export const musicTracks = pgTable(
  'music_tracks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    title: text('title').notNull(),
    artist: text('artist'),
    mood: text('mood'),
    durationSec: integer('duration_sec'),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    checksum: text('checksum').notNull(),
    storageKey: text('storage_key').notNull(),
    rights: text('rights').notNull().default(''),
    rightsBasis: text('rights_basis').notNull().default(''),
    rightsConfirmed: boolean('rights_confirmed').notNull().default(false),
    status: text('status').$type<MusicTrackStatus>().notNull().default('active'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
  },
  (t) => [
    index('music_tracks_profile_status_idx').on(t.profileId, t.status),
    index('music_tracks_profile_created_idx').on(t.profileId, t.createdAt),
  ],
);

export const drafts = pgTable(
  'drafts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    templateId: uuid('template_id')
      .notNull()
      .references(() => templates.id),
    templateVersion: text('template_version').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
  },
  (t) => [
    uniqueIndex('drafts_job_uq').on(t.jobId),
    index('drafts_profile_created_idx').on(t.profileId, t.createdAt),
    index('drafts_profile_status_idx').on(t.profileId),
  ],
);

export const draftVersions = pgTable(
  'draft_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => drafts.id),
    version: integer('version').notNull(),
    parentVersionId: uuid('parent_version_id').references((): AnyPgColumn => draftVersions.id),
    status: text('status').$type<DraftVersionStatus>().notNull().default('pending'),
    manifest: jsonb('manifest').$type<Record<string, unknown>>().notNull(),
    musicTrackId: uuid('music_track_id').references(() => musicTracks.id),
    templateVersion: text('template_version').notNull(),
    withMusicStorageKey: text('with_music_storage_key'),
    withoutMusicStorageKey: text('without_music_storage_key'),
    checksums: jsonb('checksums').$type<Record<string, string>>().notNull().default({}),
    durationSec: integer('duration_sec'),
    width: integer('width'),
    height: integer('height'),
    fps: integer('fps'),
    codec: text('codec'),
    audio: boolean('audio'),
    ffprobe: jsonb('ffprobe').$type<Record<string, unknown> | null>(),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    traceId: uuid('trace_id').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
  },
  (t) => [
    uniqueIndex('draft_versions_draft_version_uq').on(t.draftId, t.version),
    index('draft_versions_draft_idx').on(t.draftId),
    index('draft_versions_status_idx').on(t.status),
    index('draft_versions_created_idx').on(t.createdAt),
  ],
);

export const renderRuns = pgTable(
  'render_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id),
    draftVersionId: uuid('draft_version_id')
      .notNull()
      .references(() => draftVersions.id),
    traceId: uuid('trace_id').notNull(),
    status: text('status').$type<RenderRunStatus>().notNull().default('queued'),
    attempt: integer('attempt').notNull().default(0),
    workerId: text('worker_id'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    outputPrefix: text('output_prefix'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('render_runs_draft_version_idx').on(t.draftVersionId),
    index('render_runs_status_idx').on(t.status),
    index('render_runs_lease_idx').on(t.leaseExpiresAt),
    index('render_runs_created_idx').on(t.createdAt),
  ],
);

export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    draftVersionId: uuid('draft_version_id')
      .notNull()
      .references(() => draftVersions.id),
    decidedBy: uuid('decided_by')
      .notNull()
      .references(() => users.id),
    decision: text('decision').$type<ReviewDecision>().notNull(),
    reason: text('reason'),
    traceId: uuid('trace_id').notNull(),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('reviews_draft_version_uq').on(t.draftVersionId),
    uniqueIndex('reviews_decided_by_idempotency_uq')
      .on(t.decidedBy, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    index('reviews_idempotency_idx').on(t.decidedBy, t.idempotencyKey),
    index('reviews_decision_idx').on(t.decision, t.createdAt),
    index('reviews_created_idx').on(t.createdAt),
  ],
);

export const mediaExports = pgTable(
  'exports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    draftVersionId: uuid('draft_version_id')
      .notNull()
      .references(() => draftVersions.id),
    variant: text('variant').notNull(),
    storageKey: text('storage_key').notNull(),
    checksum: text('checksum').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    traceId: uuid('trace_id').notNull(),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
  },
  (t) => [
    uniqueIndex('exports_draft_version_variant_uq').on(t.draftVersionId, t.variant),
    index('exports_created_by_idx').on(t.createdBy),
    index('exports_created_idx').on(t.createdAt),
  ],
);

// =====================================================================
// Sprint 3: мониторинг/observer audit (пишется observer только через
// внутренний endpoint API; бизнес-данные сюда не попадают).
// =====================================================================

export const monitoringReports = pgTable(
  'monitoring_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    reportType: text('report_type').notNull(),
    periodFrom: timestamp('period_from', { withTimezone: true }).notNull(),
    periodTo: timestamp('period_to', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('generated'),
    deliveryChannel: text('delivery_channel').notNull().default('telegram'),
    deliveryStatus: text('delivery_status').notNull().default('pending'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    idempotencyKey: text('idempotency_key').notNull(),
    generatedAt: timestamp('generated_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    errorCode: text('error_code'),
    traceId: uuid('trace_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('monitoring_reports_idempotency_uq').on(t.idempotencyKey),
    index('monitoring_reports_profile_created_idx').on(t.profileId, t.createdAt),
    index('monitoring_reports_status_idx').on(t.status, t.deliveryStatus),
  ],
);

export const monitoringAlerts = pgTable(
  'monitoring_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    rule: text('rule').notNull(),
    severity: text('severity').notNull().default('warning'),
    windowSec: integer('window_sec').notNull(),
    threshold: doublePrecision('threshold').notNull(),
    observedValue: doublePrecision('observed_value').notNull(),
    status: text('status').notNull().default('open'),
    dedupKey: text('dedup_key').notNull(),
    firstFiredAt: timestamp('first_fired_at', { withTimezone: true }).notNull().defaultNow(),
    lastNotifiedAt: timestamp('last_notified_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    traceId: uuid('trace_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('monitoring_alerts_dedup_uq').on(t.dedupKey),
    index('monitoring_alerts_profile_status_idx').on(t.profileId, t.status),
    index('monitoring_alerts_rule_created_idx').on(t.rule, t.createdAt),
  ],
);

export const monitoringDeliveries = pgTable(
  'monitoring_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reportId: uuid('report_id').references(() => monitoringReports.id),
    alertId: uuid('alert_id').references(() => monitoringAlerts.id),
    channel: text('channel').notNull().default('telegram'),
    status: text('status').notNull(),
    attempt: integer('attempt').notNull().default(1),
    errorCode: text('error_code'),
    traceId: uuid('trace_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('monitoring_deliveries_report_idx').on(t.reportId),
    index('monitoring_deliveries_alert_idx').on(t.alertId),
    index('monitoring_deliveries_created_idx').on(t.createdAt),
  ],
);

export const monitoringObserverRuns = pgTable(
  'monitoring_observer_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    traceId: uuid('trace_id').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    status: text('status').notNull().default('running'),
    periodFrom: timestamp('period_from', { withTimezone: true }),
    periodTo: timestamp('period_to', { withTimezone: true }),
    errorCode: text('error_code'),
    reportId: uuid('report_id').references(() => monitoringReports.id),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('monitoring_observer_runs_created_idx').on(t.createdAt),
    index('monitoring_observer_runs_status_idx').on(t.status),
  ],
);

// =====================================================================
// Sprint 3.5 / F-16: per-user стилевой профиль (4 шкалы + анкета/варианты)
// =====================================================================

/** USER_STYLE_PROFILE: один на пользователя; active_version_id — активная версия. */
export const userStyleProfiles = pgTable(
  'user_style_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    activeVersionId: uuid('active_version_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('user_style_profiles_user_uq').on(t.userId),
    index('user_style_profiles_profile_idx').on(t.profileId),
  ],
);

/** USER_STYLE_PROFILE_VERSION: draft изменяема; active/archived неизменяемы. */
// =====================================================================
// Media-RAG (ADR-025): медиа-библиотека, тексты и поисковый индекс.
// =====================================================================

const tsvector = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'tsvector';
  },
});

/**
 * Медиа-ассет пула (TZ §8). Бинарник — только в приватном S3; storage_key
 * наружу не отдаётся. Дубли не создаются: уникальность (profile, source, checksum).
 */
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    kind: text('kind').$type<MediaAssetKind>().notNull(),
    source: text('source').$type<MediaAssetSource>().notNull(),
    sourceId: text('source_id'),
    title: text('title').notNull().default(''),
    description: text('description').notNull().default(''),
    language: text('language').notNull().default('ru'),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    storageKey: text('storage_key').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    checksum: text('checksum').notNull(),
    width: integer('width'),
    height: integer('height'),
    durationSec: doublePrecision('duration_sec'),
    license: text('license'),
    licenseUrl: text('license_url'),
    rights: text('rights').notNull().default(''),
    rightsBasis: text('rights_basis').notNull().default(''),
    rightsConfirmed: boolean('rights_confirmed').notNull().default(false),
    ownerRisk: boolean('owner_risk').notNull().default(false),
    ownerRiskBasis: text('owner_risk_basis').notNull().default(''),
    ownerRiskBy: uuid('owner_risk_by').references(() => users.id),
    ownerRiskAt: timestamp('owner_risk_at', { withTimezone: true }),
    attribution: text('attribution'),
    toxicFlag: boolean('toxic_flag').notNull().default(false),
    nsfwFlag: boolean('nsfw_flag').notNull().default(false),
    status: text('status').$type<MediaAssetStatus>().notNull().default('imported'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    importedAt: timestamp('imported_at', { withTimezone: true }),
    indexedAt: timestamp('indexed_at', { withTimezone: true }),
    lastError: text('last_error'),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
  },
  (t) => [
    uniqueIndex('media_assets_profile_source_checksum_uq').on(t.profileId, t.source, t.checksum),
    uniqueIndex('media_assets_created_by_idempotency_uq')
      .on(t.createdBy, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    index('media_assets_profile_kind_status_idx').on(t.profileId, t.kind, t.status),
    index('media_assets_profile_status_idx').on(t.profileId, t.status),
  ],
);

export const mediaAssetTexts = pgTable(
  'media_asset_texts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    language: text('language').notNull().default('ru'),
    field: text('field').$type<MediaAssetTextField>().notNull(),
    ordinal: integer('ordinal').notNull().default(0),
    text: text('text').notNull(),
  },
  (t) => [
    uniqueIndex('media_asset_texts_asset_field_ordinal_uq').on(t.assetId, t.field, t.ordinal),
    index('media_asset_texts_asset_idx').on(t.assetId),
  ],
);

/** Одна запись индекса на ассет: e5/768 + FTS-вектор + снимок текста/модели/checksum. */
export const mediaSearchIndex = pgTable(
  'media_search_index',
  {
    assetId: uuid('asset_id')
      .primaryKey()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id),
    language: text('language').notNull().default('ru'),
    searchText: text('search_text').notNull(),
    searchTsv: tsvector('search_tsv'),
    embeddingE5: vector('embedding_e5', { dimensions: 768 }),
    embeddingModel: text('embedding_model').notNull(),
    embeddingRevision: text('embedding_revision'),
    sourceChecksum: text('source_checksum').notNull(),
    indexedAt: timestamp('indexed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('media_search_index_profile_idx').on(t.profileId),
    index('media_search_index_tsv_gin').using('gin', t.searchTsv),
  ],
);

export type MediaAssetRow = typeof mediaAssets.$inferSelect;
export type NewMediaAssetRow = typeof mediaAssets.$inferInsert;
export type MediaAssetTextRow = typeof mediaAssetTexts.$inferSelect;

export const userStyleProfileVersions = pgTable(
  'user_style_profile_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userStyleProfileId: uuid('user_style_profile_id')
      .notNull()
      .references(() => userStyleProfiles.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    answers: jsonb('answers').$type<StyleAnswers>().notNull(),
    variants: jsonb('variants').$type<StyleVariants | Record<string, never>>().notNull().default({}),
    stylePrompt: text('style_prompt'),
    status: text('status').$type<StyleProfileStatus>().notNull(),
    generatedBy: text('generated_by').$type<StyleGeneratedBy | null>(),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('user_style_profile_versions_profile_version_uq').on(t.userStyleProfileId, t.version),
    uniqueIndex('user_style_profile_versions_one_active_uq')
      .on(t.userStyleProfileId)
      .where(sql`${t.status} = 'active'`),
    uniqueIndex('user_style_profile_versions_one_draft_uq')
      .on(t.userStyleProfileId)
      .where(sql`${t.status} = 'draft'`),
    index('user_style_profile_versions_profile_idx').on(t.userStyleProfileId),
  ],
);

export const usersRelations = relations(users, ({ one, many }) => ({
  profile: one(profiles, { fields: [users.profileId], references: [profiles.id] }),
  jobs: many(jobs),
}));

export const jobsRelations = relations(jobs, ({ one, many }) => ({
  profile: one(profiles, { fields: [jobs.profileId], references: [profiles.id] }),
  template: one(templates, { fields: [jobs.templateId], references: [templates.id] }),
  creator: one(users, { fields: [jobs.createdBy], references: [users.id] }),
  ideas: many(jobIdeas),
  artifacts: many(jobArtifacts),
  events: many(jobEvents),
  selection: many(jobSelections),
}));

export const jobIdeasRelations = relations(jobIdeas, ({ one, many }) => ({
  job: one(jobs, { fields: [jobIdeas.jobId], references: [jobs.id] }),
  selections: many(jobSelections),
}));

export type JobRow = typeof jobs.$inferSelect;
export type NewJobRow = typeof jobs.$inferInsert;
export type JobIdeaRow = typeof jobIdeas.$inferSelect;
export type JobIdeaInsert = typeof jobIdeas.$inferInsert;
export type JobArtifactRow = typeof jobArtifacts.$inferSelect;
export type JobScriptVariantRow = typeof jobScriptVariants.$inferSelect;
export type JobScriptVariantInsert = typeof jobScriptVariants.$inferInsert;
export type JobSelectionRow = typeof jobSelections.$inferSelect;
export type JobEventRow = typeof jobEvents.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type TemplateRow = typeof templates.$inferSelect;
export type ProfileRow = typeof profiles.$inferSelect;
export type PromptRow = typeof prompts.$inferSelect;
export type PromptVersionRow = typeof promptVersions.$inferSelect;
export type JobEventInsert = typeof jobEvents.$inferInsert;
export type IdeaPayload = IdeaOutput;
export type StoryboardPayload = StoryboardV1;

export type AssistantThreadRow = typeof assistantThreads.$inferSelect;
export type AssistantTurnRow = typeof assistantTurns.$inferSelect;
export type AssistantMessageRow = typeof assistantMessages.$inferSelect;
export type AssistantToolCallRow = typeof assistantToolCalls.$inferSelect;
export type AssistantPendingActionRow = typeof assistantPendingActions.$inferSelect;
export type RagDocumentRow = typeof ragDocuments.$inferSelect;
export type RagDocumentVersionRow = typeof ragDocumentVersions.$inferSelect;
export type RagChunkRow = typeof ragChunks.$inferSelect;
export type RagDocumentEventRow = typeof ragDocumentEvents.$inferSelect;
export type AssistantReplyPayload = AssistantReplyV1;

export type TemplateVersionRow = typeof templateVersions.$inferSelect;
export type TemplateMediaRow = typeof templateMedia.$inferSelect;
export type TemplateMediaInsert = typeof templateMedia.$inferInsert;
export type TemplateMediaAuditRow = typeof templateMediaAudit.$inferSelect;
export type TemplateMediaAuditInsert = typeof templateMediaAudit.$inferInsert;
export type MusicTrackRow = typeof musicTracks.$inferSelect;
export type DraftRow = typeof drafts.$inferSelect;
export type DraftVersionRow = typeof draftVersions.$inferSelect;
export type RenderRunRow = typeof renderRuns.$inferSelect;
export type ReviewRow = typeof reviews.$inferSelect;
export type ExportRow = typeof mediaExports.$inferSelect;
export type MonitoringReportRow = typeof monitoringReports.$inferSelect;
export type MonitoringAlertRow = typeof monitoringAlerts.$inferSelect;
export type MonitoringDeliveryRow = typeof monitoringDeliveries.$inferSelect;
export type MonitoringObserverRunRow = typeof monitoringObserverRuns.$inferSelect;
export type UserStyleProfileRow = typeof userStyleProfiles.$inferSelect;
export type UserStyleProfileInsert = typeof userStyleProfiles.$inferInsert;
export type UserStyleProfileVersionRow = typeof userStyleProfileVersions.$inferSelect;
export type UserStyleProfileVersionInsert = typeof userStyleProfileVersions.$inferInsert;
