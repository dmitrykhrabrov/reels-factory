import { relations } from 'drizzle-orm';
import {
  bigserial,
  boolean,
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
  IdeaOutput,
  JobInput,
  JobSettings,
  JobStatus,
  PendingActionStatus,
  PromptVersionRef,
  RagDocumentStatus,
  RagVersionStatus,
  ScriptV1,
  StoryboardV1,
  TemplateSlot,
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

export interface ScaleLimits {
  temperature: { min: number; max: number };
  tone: { min: number; max: number };
  humor: { min: number; max: number };
  harshness: { min: number; max: number };
  seriousness: { min: number; max: number };
  formality: { min: number; max: number };
  length: { values: string[] };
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
    promptVersions: jsonb('prompt_versions').$type<PromptVersionRef[]>().notNull(),
    model: text('model').notNull(),
    status: text('status').$type<JobStatus>().notNull().default('queued'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    errorDetails: jsonb('error_details').$type<Record<string, unknown> | null>(),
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

export const jobArtifacts = pgTable(
  'job_artifacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id),
    stage: text('stage').notNull(),
    schemaVersion: text('schema_version').notNull(),
    payload: jsonb('payload').$type<ScriptV1 | StoryboardV1>().notNull(),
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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_exchanges_job_idx').on(t.jobId)],
);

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
    embedding: vector('embedding', { dimensions: 1536 }).notNull(),
    embeddingModel: text('embedding_model').notNull(),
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

export const ragChatThreads = pgTable(
  'rag_chat_threads',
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
  (t) => [index('rag_chat_threads_profile_idx').on(t.profileId), index('rag_chat_threads_user_idx').on(t.userId)],
);

export const ragChatTurns = pgTable(
  'rag_chat_turns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => ragChatThreads.id),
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
    question: text('question').notNull(),
    found: boolean('found'),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    costUsd: doublePrecision('cost_usd').notNull().default(0),
    embeddingTokens: integer('embedding_tokens').notNull().default(0),
    embeddingCostUsd: doublePrecision('embedding_cost_usd').notNull().default(0),
    latencyMs: integer('latency_ms'),
    errorCode: text('error_code'),
    response: jsonb('response').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('rag_chat_turns_user_idempotency_uq').on(t.userId, t.idempotencyKey),
    index('rag_chat_turns_thread_idx').on(t.threadId),
    index('rag_chat_turns_created_idx').on(t.createdAt),
    index('rag_chat_turns_profile_idx').on(t.profileId),
  ],
);

export const ragChatMessages = pgTable(
  'rag_chat_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    turnId: uuid('turn_id')
      .notNull()
      .references(() => ragChatTurns.id),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => ragChatThreads.id),
    role: text('role').notNull(),
    content: text('content').notNull(),
    found: boolean('found'),
    citations: jsonb('citations').$type<Citation[]>().notNull().default([]),
    traceId: uuid('trace_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('rag_chat_messages_thread_idx').on(t.threadId, t.createdAt),
    index('rag_chat_messages_turn_idx').on(t.turnId),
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
export type RagChatThreadRow = typeof ragChatThreads.$inferSelect;
export type RagChatTurnRow = typeof ragChatTurns.$inferSelect;
export type RagChatMessageRow = typeof ragChatMessages.$inferSelect;
export type AssistantReplyPayload = AssistantReplyV1;
