import { relations } from 'drizzle-orm';
import {
  bigserial,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type {
  IdeaOutput,
  JobInput,
  JobSettings,
  JobStatus,
  PromptVersionRef,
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
