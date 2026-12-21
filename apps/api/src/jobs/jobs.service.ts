import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, lt, lte, or, sql } from 'drizzle-orm';
import { isCompositionType } from '@reels/contracts';
import type {
  JobIdea,
  JobInput,
  JobScriptVariant,
  JobSettings,
  JobStatus,
  JobStyleSnapshot,
  PromptVersionRef,
  ScriptV1,
  ScriptVariantContent,
  StoryboardV1,
  StoryboardV3,
  TemplateSpec,
} from '@reels/contracts';
import { AppConfigService } from '../config';
import { DatabaseService, type Tx } from '../database/database.service';
import {
  jobArtifacts,
  jobIdeas,
  jobScriptVariants,
  jobSelections,
  jobs,
  queueOutbox,
  templates,
  type JobRow,
  type JobScriptVariantRow,
  type TemplateRow,
} from '../database/schema';
import { JobPipelineService } from './job.pipeline';
import { BudgetExceededError, BudgetService } from '../ai/budget.service';
import { AiRateLimitService } from '../ai/ai-rate-limit.service';
import { EventsService } from '../events/events.service';
import { ProfileService } from '../profile/profile.service';
import { StyleProfileService, type StyleFallbackReason } from '../style-profile/style-profile.service';
import { TemplatesService } from '../templates/templates.service';
import { OutboxService } from '../queue/outbox.service';
import {
  AppError,
  IdempotencyConflictError,
  JobStateConflictError,
  NotFoundError,
  ValidationError,
} from '../common/errors';
import { hashRequest, requireIdempotencyKey } from '../common/idempotency';
import { withJobMeta } from './job-meta';
import type { AuthenticatedUser } from '../auth/auth.types';
import type {
  CreateJobDto,
  JobAcceptedResponseDto,
  JobEventDto,
  JobListResponseDto,
  JobResponseDto,
  ListJobsQueryDto,
  ReviseScriptDto,
  ScriptRevisionAcceptedDto,
  SelectIdeaDto,
  SelectScriptDto,
} from './dto/job.dto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pgErrorInfo(error: unknown): { code?: string; constraint?: string } {
  if (error && typeof error === 'object') {
    const e = error as { code?: unknown; constraint?: unknown };
    return {
      code: typeof e.code === 'string' ? e.code : undefined,
      constraint: typeof e.constraint === 'string' ? e.constraint : undefined,
    };
  }
  return {};
}

export interface ResolvedNewJob {
  template: TemplateRow;
  /** Замороженный TemplateSpec версии job (для метки storyboard_engine нового пути). */
  templateSpec?: TemplateSpec;
  settings: JobSettings;
  /** F-16: стилевой снимок нового job (active-версия пользователя или fallback). */
  styleSnapshot: JobStyleSnapshot;
  /**
   * fix-24: безопасная причина fallback стиля при подготовке job. Событие
   * style_profile.fallback пишется атомарно в insertJobInTransaction.
   */
  styleFallbackReason?: StyleFallbackReason | null;
  styleFallbackVersionId?: string | null;
  promptVersions: PromptVersionRef[];
  input: JobInput;
  model: string;
  requestHash: string;
}

export interface JobCountFilters {
  status?: JobStatus;
  templateId?: string;
  createdFrom?: Date;
  createdTo?: Date;
}

function pickSettings(settings: Partial<JobSettings> | undefined): Partial<JobSettings> {
  if (!settings) return {};
  const out: Record<string, unknown> = {};
  for (const key of ['temperature', 'humor', 'harshness', 'formality'] as const) {
    if (settings[key] !== undefined) out[key] = settings[key];
  }
  return out as Partial<JobSettings>;
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ c: createdAt.toISOString(), i: id }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { c?: unknown; i?: unknown };
    if (typeof parsed.c !== 'string' || typeof parsed.i !== 'string' || !UUID_RE.test(parsed.i)) {
      throw new Error('bad cursor');
    }
    const createdAt = new Date(parsed.c);
    if (Number.isNaN(createdAt.getTime())) throw new Error('bad cursor date');
    return { createdAt, id: parsed.i };
  } catch {
    throw new ValidationError('Некорректный курсор пагинации');
  }
}

@Injectable()
export class JobsService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    private readonly events: EventsService,
    private readonly profile: ProfileService,
    private readonly styleProfile: StyleProfileService,
    private readonly templates: TemplatesService,
    private readonly outbox: OutboxService,
    private readonly pipeline: JobPipelineService,
    private readonly rateLimit: AiRateLimitService,
    private readonly budget: BudgetService,
  ) {}

  private accepted(job: JobRow): JobAcceptedResponseDto {
    return { job_id: job.id, status: job.status, trace_id: job.traceId };
  }

  private async findByKey(createdBy: string, idempotencyKey: string): Promise<JobRow | undefined> {
    const rows = await this.database.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.createdBy, createdBy), eq(jobs.idempotencyKey, idempotencyKey)))
      .limit(1);
    return rows[0];
  }

  private replayOrConflict(existing: JobRow, requestHash: string): JobAcceptedResponseDto {
    if (existing.requestHash !== requestHash) {
      throw new IdempotencyConflictError();
    }
    // Идемпотентный реплей: текущий статус, тот же job_id и trace_id, без новой работы.
    return { job_id: existing.id, status: existing.status, trace_id: existing.traceId };
  }

  private createPayloadHash(dto: CreateJobDto, parentJobId?: string): string {
    const normalizedPayload: Record<string, unknown> = {
      template_id: dto.template_id,
      topic: dto.topic,
      audience: dto.audience ?? null,
      link: dto.link ?? null,
      own_text: dto.own_text ?? null,
      settings: pickSettings(dto.settings as Partial<JobSettings> | undefined),
    };
    // parent_job_id — server-only: клиентский POST /v1/jobs его не передаёт и hash S1 не меняется.
    if (parentJobId) normalizedPayload.parent_job_id = parentJobId;
    return hashRequest(normalizedPayload);
  }

  /**
   * Валидация и подготовка снимка нового job (S1-поля + серверный parent_job_id).
   * Используется и POST /v1/jobs, и confirm pending actions (тот же application service).
   */
  async prepareNewJob(
    user: AuthenticatedUser,
    dto: CreateJobDto,
    parentJobId?: string,
  ): Promise<ResolvedNewJob> {
    if (dto.topic.trim().length === 0) {
      throw new ValidationError('Поле topic обязательно и не может быть пустым');
    }
    const c = this.config.get();
    const template = await this.templates.getActiveRowForNewJob(user.profileId, dto.template_id);
    // S3.5 MVP: каталог/новые job — только 4 типа с замороженной композицией.
    // Legacy-шаблоны вне 4 типов не поддерживаются; их можно архивировать.
    const templateSpec = await this.templates.getSpecForVersion(user.profileId, template.id, template.version);
    // ADR-025 / fix-21: новый job создаётся только по версии с storyboard_mode=llm_tools.
    // Старые S3.5-шаблоны остаются историей для уже созданных job; новый job по ним — отказ.
    if (templateSpec.storyboard_mode !== 'llm_tools') {
      throw new AppError(
        'TEMPLATE_STORYBOARD_MODE_UNSUPPORTED',
        422,
        'Новый job создаётся только по версии шаблона со storyboard_mode=llm_tools',
        {
          template_id: template.id,
          template_version: template.version,
        },
      );
    }
    // S3.5 MVP: каталог/новые job — только 4 типа с замороженной композицией.
    // Legacy-шаблоны вне 4 типов не поддерживаются; их можно архивировать.
    if (!isCompositionType(templateSpec.composition_type)) {
      throw new AppError('TEMPLATE_INCOMPATIBLE', 422, 'Новые job создаются только с активными шаблонами 4 типов', {
        template_id: template.id,
        template_version: template.version,
      });
    }
    if (!templateSpec.duration_range || !templateSpec.scenes || !templateSpec.audio_policy) {
      throw new AppError('TEMPLATE_INVALID', 422, 'Шаблон llm_tools не содержит media-слои/duration_range/audio_policy', {
        template_id: template.id,
        template_version: template.version,
      });
    }
    const settings = await this.profile.resolveSettings(user.profileId, dto.settings as Partial<JobSettings> | undefined);
    // F-16: каждый новый job фиксирует снимок стиля (active пользователя или
    // fallback). Снимок не входит в request hash и не переписывается.
    const styleResolution = await this.styleProfile.resolveSnapshotForNewJob(user, settings);
    const styleSnapshot = styleResolution.snapshot;
    const activePrompts = await this.profile.getActivePromptRows(user.profileId);
    const promptVersions = activePrompts.map((p) => ({
      kind: p.kind,
      prompt_id: p.prompt_id,
      version: p.version,
    }));
    const missingKinds = ['system', 'invariants', 'profile', 'design_code'].filter(
      (kind) => !activePrompts.some((p) => p.kind === kind),
    );
    if (missingKinds.length > 0) {
      throw new Error(`Не настроены активные промпты: ${missingKinds.join(', ')}`);
    }
    const input: JobInput = {
      topic: dto.topic,
      audience: dto.audience ?? null,
      link: dto.link ?? null,
      own_text: dto.own_text ?? null,
    };
    return {
      template,
      templateSpec,
      settings,
      styleSnapshot,
      styleFallbackReason: styleResolution.reason,
      styleFallbackVersionId: styleResolution.versionId,
      promptVersions,
      input,
      model: c.LLM_PROVIDER === 'fake' ? 'fake-llm' : c.LLM_MODEL,
      requestHash: this.createPayloadHash(dto, parentJobId),
    };
  }

  /**
   * Вставка job + job.created + outbox в переданной транзакции.
   * Идемпотентно по (created_by, Idempotency-Key). Используется POST /v1/jobs и
   * confirm pending action (атомарность confirm + job + событие).
   */
  async insertJobInTransaction(
    tx: Tx,
    user: AuthenticatedUser,
    dto: CreateJobDto,
    resolved: ResolvedNewJob,
    key: string,
    traceId: string,
    parentJobId?: string,
  ): Promise<{ job: JobRow; replayed: boolean }> {
    const existing = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.createdBy, user.id), eq(jobs.idempotencyKey, key)))
      .limit(1);
    if (existing[0]) {
      if (existing[0].requestHash !== resolved.requestHash) throw new IdempotencyConflictError();
      return { job: existing[0], replayed: true };
    }
    const rows = await tx
      .insert(jobs)
      .values({
        profileId: user.profileId,
        templateId: resolved.template.id,
        templateVersion: resolved.template.version,
        createdBy: user.id,
        parentJobId: parentJobId ?? null,
        traceId,
        idempotencyKey: key,
        requestHash: resolved.requestHash,
        input: resolved.input,
        settings: resolved.settings,
        styleSnapshot: resolved.styleSnapshot,
        promptVersions: resolved.promptVersions,
        model: resolved.model,
        ...(resolved.templateSpec?.storyboard_mode === 'llm_tools' ? { storyboardEngine: 'llm_tools' as const } : {}),
        status: 'queued',
      })
      .returning();
    const job = rows[0]!;
    await this.events.append(tx, {
      jobId: job.id,
      traceId: job.traceId,
      event: 'job.created',
      status: 'queued',
      model: job.model,
      payload: withJobMeta(job, {
        input: job.input,
        template_id: job.templateId,
        ...(parentJobId ? { parent_job_id: parentJobId } : {}),
      }),
    });
    // fix-24 §3.5: неожиданный fallback стиля фиксируется атомарно с job
    // (реальные job_id/trace_id, scope job). Отсутствие active (онбординг) —
    // не событие; reason/version_id — только безопасные коды/идентификатор.
    const fallbackReason = resolved.styleFallbackReason ?? null;
    if (fallbackReason && fallbackReason !== 'no_active') {
      await this.events.append(tx, {
        jobId: job.id,
        traceId: job.traceId,
        event: 'style_profile.fallback',
        stage: 'style_profile',
        status: 'fallback',
        payload: {
          user_id: user.id,
          profile_id: user.profileId,
          version_id: resolved.styleFallbackVersionId ?? null,
          reason: fallbackReason,
          scope: 'job',
        },
      });
    }
    await tx.insert(queueOutbox).values({
      jobId: job.id,
      stage: 'idea',
      traceId: job.traceId,
      payload: { jobId: job.id, traceId: job.traceId, stage: 'idea' },
    });
    void dto;
    return { job, replayed: false };
  }

  /**
   * POST /v1/jobs. Идемпотентность по (created_by, Idempotency-Key):
   * — тот же payload: 202 с тем же job_id/trace_id и текущим статусом;
   * — другой payload: 409 IDEMPOTENCY_CONFLICT.
   * job, событие job.created и outbox пишутся одной транзакцией.
   */
  async createJob(
    user: AuthenticatedUser,
    dto: CreateJobDto,
    idempotencyKeyHeader: string | string[] | undefined,
    traceId: string,
  ): Promise<JobAcceptedResponseDto> {
    const key = requireIdempotencyKey(idempotencyKeyHeader);
    if (dto.topic.trim().length === 0) {
      throw new ValidationError('Поле topic обязательно и не может быть пустым');
    }
    const requestHash = this.createPayloadHash(dto);

    const existing = await this.findByKey(user.id, key);
    if (existing) return this.replayOrConflict(existing, requestHash);

    // Day 34 (FR-D34-22/24): после replay-проверки, до создания job:
    // per-user лимит AI-запросов (429 RATE_LIMITED) и дневной бюджет
    // (429 BUDGET_EXCEEDED с resets_at до 00:00 UTC); job/job.created не создаются.
    this.rateLimit.consume(user.id, 'jobs_create');
    try {
      await this.budget.assertDailyBudgetForNewJob();
    } catch (error) {
      if (error instanceof BudgetExceededError) {
        throw new AppError('BUDGET_EXCEEDED', 429, error.message, error.details);
      }
      throw error;
    }

    const resolved = await this.prepareNewJob(user, dto);

    try {
      const created = await this.database.db.transaction(async (tx) => {
        const outcome = await this.insertJobInTransaction(tx, user, dto, resolved, key, traceId);
        return outcome.job;
      });
      // Не ждём AI; доставку в очередь ускоряем, не блокируя HTTP-ответ.
      void this.outbox.dispatchPending(5).catch(() => undefined);
      return this.accepted(created);
    } catch (error) {
      const info = pgErrorInfo(error);
      if (info.code === '23505' && (!info.constraint || info.constraint === 'jobs_created_by_idempotency_uq')) {
        const raced = await this.findByKey(user.id, key);
        if (raced) return this.replayOrConflict(raced, requestHash);
      }
      throw error;
    }
  }

  /** jobs.count для инструмента помощника: только job текущего профиля. */
  async countJobs(profileId: string, filters: JobCountFilters): Promise<number> {
    const conditions = [eq(jobs.profileId, profileId)];
    if (filters.status) conditions.push(eq(jobs.status, filters.status));
    if (filters.templateId) conditions.push(eq(jobs.templateId, filters.templateId));
    if (filters.createdFrom) conditions.push(gte(jobs.createdAt, filters.createdFrom));
    if (filters.createdTo) conditions.push(lte(jobs.createdAt, filters.createdTo));
    const rows = await this.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(jobs)
      .where(and(...conditions));
    return Number(rows[0]?.count ?? 0);
  }

  async listJobs(user: AuthenticatedUser, query: ListJobsQueryDto): Promise<JobListResponseDto> {
    const limit = query.limit ?? 20;
    const conditions = [eq(jobs.profileId, user.profileId)];
    if (query.status) conditions.push(eq(jobs.status, query.status));
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      const cursorCondition = or(
        lt(jobs.createdAt, cursor.createdAt),
        and(eq(jobs.createdAt, cursor.createdAt), lt(jobs.id, cursor.id)),
      );
      if (cursorCondition) conditions.push(cursorCondition);
    }

    const rows = await this.database.db
      .select({ job: jobs, templateTitle: templates.title })
      .from(jobs)
      .innerJoin(templates, eq(templates.id, jobs.templateId))
      .where(and(...conditions))
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(limit + 1);

    const page = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    const last = page[page.length - 1];
    return {
      items: page.map(({ job, templateTitle }) => ({
        id: job.id,
        status: job.status,
        trace_id: job.traceId,
        parent_job_id: job.parentJobId ?? null,
        created_at: job.createdAt.toISOString(),
        updated_at: job.updatedAt.toISOString(),
        template: { id: job.templateId, version: job.templateVersion, title: templateTitle },
        topic: job.input.topic,
      })),
      next_cursor: hasMore && last ? encodeCursor(last.job.createdAt, last.job.id) : null,
    };
  }

  async getJobRow(profileId: string, id: string): Promise<JobRow> {
    const rows = await this.database.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, id), eq(jobs.profileId, profileId)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new NotFoundError('Job не найден');
    return row;
  }

  /** Job доступен только в рамках профиля из аутентифицированного контекста. */
  async getJob(user: AuthenticatedUser, id: string): Promise<JobResponseDto> {
    const job = await this.getJobRow(user.profileId, id);
    const templateRows = await this.database.db
      .select({ title: templates.title })
      .from(templates)
      .where(eq(templates.id, job.templateId))
      .limit(1);
    const templateTitle = templateRows[0]?.title ?? '';

    const ideaRows = await this.database.db
      .select()
      .from(jobIdeas)
      .where(eq(jobIdeas.jobId, job.id))
      .orderBy(asc(jobIdeas.ordinal));
    const selectionRows = await this.database.db
      .select()
      .from(jobSelections)
      .where(eq(jobSelections.jobId, job.id))
      .limit(1);
    const selection = selectionRows[0];
    const artifactRows = await this.database.db.select().from(jobArtifacts).where(eq(jobArtifacts.jobId, job.id));
    const variantRows = await this.database.db
      .select()
      .from(jobScriptVariants)
      .where(eq(jobScriptVariants.jobId, job.id))
      .orderBy(asc(jobScriptVariants.ordinal), asc(jobScriptVariants.version));

    const ideas: JobIdea[] = ideaRows.map((row) => ({
      idea_id: row.id,
      ordinal: row.ordinal,
      title: row.title,
      hook: row.hook,
      angle: row.angle,
      summary: row.summary,
      source_refs: row.sourceRefs,
    }));
    const selectedIdea = selection ? ideas.find((i) => i.idea_id === selection.ideaId) : undefined;
    const scriptRow = artifactRows.find((a) => a.stage === 'script');
    const storyboardRow = artifactRows.find((a) => a.stage === 'storyboard');
    const scriptVariants: JobScriptVariant[] = variantRows.map((row) => ({
      id: row.id,
      version: row.version,
      ordinal: row.ordinal,
      parent_id: row.parentId,
      source: row.source,
      status: row.status,
      content: row.content,
      repair: row.repair ?? null,
    }));

    const result: JobResponseDto = {
      id: job.id,
      profile_id: job.profileId,
      status: job.status,
      trace_id: job.traceId,
      parent_job_id: job.parentJobId ?? null,
      created_at: job.createdAt.toISOString(),
      updated_at: job.updatedAt.toISOString(),
      finished_at: job.finishedAt ? job.finishedAt.toISOString() : null,
      template: { id: job.templateId, version: job.templateVersion, title: templateTitle },
      input: job.input,
      settings: job.settings,
      // F-16/fix-24: безопасные metadata; style_prompt/variant_texts — ТОЛЬКО
      // владельцу job (job.createdBy === user.id). null — старый job.
      style: this.styleProfile.metadata(job.styleSnapshot, job.createdBy === user.id),
      model: job.model,
      prompt_versions: job.promptVersions,
      selected_idea_id: selection?.ideaId ?? null,
      selected_script_variant_id: job.selectedScriptVariantId ?? null,
      revision_count: job.revisionCount,
      usage: {
        prompt_tokens: job.promptTokens,
        completion_tokens: job.completionTokens,
        cost_usd: job.costUsd,
      },
    };
    if (ideas.length > 0) result.ideas = ideas;
    if (selectedIdea) result.selected_idea = selectedIdea;
    if (scriptVariants.length > 0) result.script_variants = scriptVariants;
    if (scriptRow) result.script = scriptRow.payload as ScriptV1;
    if (storyboardRow) result.storyboard = storyboardRow.payload as StoryboardV1 | StoryboardV3;
    if (job.storyboardEngine === 'llm_tools' || storyboardRow?.schemaVersion === 'v3') {
      result.storyboard_engine = 'llm_tools';
    }
    if (job.status === 'failed') {
      result.error = {
        code: job.errorCode ?? 'WORKER_ERROR',
        message: job.errorMessage ?? 'Job завершился с ошибкой',
        ...(job.errorDetails ? { details: job.errorDetails } : {}),
      };
    }
    return result;
  }

  /**
   * POST /v1/jobs/{id}/select-idea. Тело не принимает profile_id.
   * Выбор — append-only JOB_SELECTION; снимок job не меняется.
   */
  async selectIdea(
    user: AuthenticatedUser,
    jobId: string,
    dto: SelectIdeaDto,
    idempotencyKeyHeader: string | string[] | undefined,
  ): Promise<JobAcceptedResponseDto> {
    const key = requireIdempotencyKey(idempotencyKeyHeader);

    const outcome = await this.database.db.transaction(async (tx) => {
      // Блокировка строки job сериализует одновременные выборы.
      const jobRows = await tx.select().from(jobs).where(eq(jobs.id, jobId)).for('update');
      const locked = jobRows[0];
      if (!locked || locked.profileId !== user.profileId) {
        throw new NotFoundError('Job не найден');
      }
      const selectionRows = await tx.select().from(jobSelections).where(eq(jobSelections.jobId, jobId)).limit(1);
      const existing = selectionRows[0];
      if (existing) {
        if (existing.idempotencyKey === key) {
          if (existing.ideaId === dto.idea_id) {
            // Идемпотентный реплей: без новой записи выбора, стадии и worker-запуска.
            return { replay: true as const, status: locked.status, traceId: locked.traceId };
          }
          throw new IdempotencyConflictError('Idempotency-Key уже использован с другим idea_id');
        }
        throw new JobStateConflictError('Идея уже выбрана; второй выбор недопустим');
      }
      if (locked.status !== 'awaiting_selection') {
        throw new JobStateConflictError(`Выбор идеи недопустим в статусе ${locked.status}`);
      }
      const ideaRows = await tx
        .select({ id: jobIdeas.id, ordinal: jobIdeas.ordinal })
        .from(jobIdeas)
        .where(and(eq(jobIdeas.id, dto.idea_id), eq(jobIdeas.jobId, jobId)))
        .limit(1);
      const idea = ideaRows[0];
      if (!idea) {
        throw new ValidationError('Идея не принадлежит этому job');
      }

      await tx.insert(jobSelections).values({
        jobId,
        ideaId: dto.idea_id,
        selectedBy: user.id,
        idempotencyKey: key,
        traceId: locked.traceId,
      });
      // Меняются только производные поля; снимок (input/settings/versions/model/template) не трогаем.
      await tx
        .update(jobs)
        .set({ status: 'queued', queuedAt: new Date(), updatedAt: new Date() })
        .where(eq(jobs.id, jobId));
      await this.events.append(tx, {
        jobId,
        traceId: locked.traceId,
        event: 'idea.selected',
        stage: 'selection',
        status: 'selected',
        model: locked.model,
        payload: withJobMeta(locked, { idea_id: dto.idea_id, ordinal: idea.ordinal }),
      });
      await this.events.append(tx, {
        jobId,
        traceId: locked.traceId,
        event: 'job.status_changed',
        stage: 'selection',
        status: 'queued',
        model: locked.model,
        payload: withJobMeta(locked, { from: 'awaiting_selection', to: 'queued' }),
      });
      await tx.insert(queueOutbox).values({
        jobId,
        stage: 'select',
        traceId: locked.traceId,
        payload: { jobId, traceId: locked.traceId, stage: 'select' },
      });
      return { replay: false as const, status: 'queued' as const, traceId: locked.traceId };
    });

    if (!outcome.replay) {
      void this.outbox.dispatchPending(5).catch(() => undefined);
    }
    return { job_id: jobId, status: outcome.status, trace_id: outcome.traceId };
  }

  /**
   * Idempotency-Key сценария разделены по операции: idempotency_key/request_hash
   * строки job_script_variants — ключ ревизии, selection_idempotency_key/
   * selection_request_hash — ключ выбора. Так select-script не теряет ключ
   * ревизии, а повтор исходного revise после выбора остаётся replay 201.
   */
  private async findScriptVariantKeys(
    tx: Tx,
    jobId: string,
    key: string,
  ): Promise<{ revision?: JobScriptVariantRow; selection?: JobScriptVariantRow }> {
    const rows = await tx
      .select()
      .from(jobScriptVariants)
      .where(
        and(
          eq(jobScriptVariants.jobId, jobId),
          or(
            eq(jobScriptVariants.idempotencyKey, key),
            eq(jobScriptVariants.selectionIdempotencyKey, key),
          ),
        ),
      )
      .limit(2);
    return {
      revision: rows.find((row) => row.idempotencyKey === key),
      selection: rows.find((row) => row.selectionIdempotencyKey === key),
    };
  }

  /**
   * POST /v1/jobs/{id}/select-script (F-08). Выбор одного из slot-ready-вариантов;
   * только awaiting_script. Backend mapping в слоты запускается worker-ом без
   * отдельного LLM-storyboard. Идемпотентность — по (job, Idempotency-Key).
   */
  async selectScript(
    user: AuthenticatedUser,
    jobId: string,
    dto: SelectScriptDto,
    idempotencyKeyHeader: string | string[] | undefined,
  ): Promise<JobAcceptedResponseDto> {
    const key = requireIdempotencyKey(idempotencyKeyHeader);
    const requestHash = hashRequest({
      operation: 'select-script',
      job_id: jobId,
      variant_id: dto.variant_id,
    });

    const outcome = await this.database.db.transaction(async (tx) => {
      const jobRows = await tx.select().from(jobs).where(eq(jobs.id, jobId)).for('update');
      const locked = jobRows[0];
      if (!locked || locked.profileId !== user.profileId) {
        throw new NotFoundError('Job не найден');
      }
      // Идемпотентный реплей выбора сценария или конфликт ключа. Ключ,
      // выданный для revise, здесь конфликтует (как и до разделения ключей).
      const keys = await this.findScriptVariantKeys(tx, jobId, key);
      const existing = keys.selection;
      if (existing) {
        if (existing.selectionRequestHash !== requestHash) throw new IdempotencyConflictError();
        return { replay: true as const, status: locked.status, traceId: locked.traceId };
      }
      if (keys.revision) throw new IdempotencyConflictError();
      // Day 34 (FR-D34-22): не replay — расходуем лимит до изменения состояния
      // (429 RATE_LIMITED откатывает транзакцию: выбор/статус не меняются).
      this.rateLimit.consume(user.id, 'jobs_select_script');
      if (locked.status !== 'awaiting_script') {
        throw new JobStateConflictError(`Выбор сценария недопустим в статусе ${locked.status}`);
      }
      if (locked.selectedScriptVariantId) {
        throw new JobStateConflictError('Вариант сценария уже выбран');
      }
      const variantRows = await tx
        .select()
        .from(jobScriptVariants)
        .where(and(eq(jobScriptVariants.id, dto.variant_id), eq(jobScriptVariants.jobId, jobId)))
        .limit(1);
      const variant = variantRows[0];
      if (!variant) throw new NotFoundError('Вариант сценария не найден');
      if (variant.status !== 'active') {
        throw new JobStateConflictError('Вариант сценария уже заменён или выбран');
      }

      const now = new Date();
      await tx
        .update(jobScriptVariants)
        .set({
          status: 'selected',
          selectedBy: user.id,
          selectedAt: now,
          selectionIdempotencyKey: key,
          selectionRequestHash: requestHash,
        })
        .where(eq(jobScriptVariants.id, variant.id));
      // Выбор сценария запускает backend mapping: статус processing (TZ §9).
      await tx
        .update(jobs)
        .set({ status: 'processing', selectedScriptVariantId: variant.id, updatedAt: now })
        .where(and(eq(jobs.id, jobId), eq(jobs.status, 'awaiting_script')));
      await this.events.append(tx, {
        jobId,
        traceId: locked.traceId,
        event: 'script.selected',
        stage: 'script',
        status: 'selected',
        model: locked.model,
        payload: withJobMeta(locked, {
          variant_id: variant.id,
          ordinal: variant.ordinal,
          version: variant.version,
        }),
      });
      await this.events.append(tx, {
        jobId,
        traceId: locked.traceId,
        event: 'job.status_changed',
        stage: 'script',
        status: 'processing',
        model: locked.model,
        payload: withJobMeta(locked, { from: 'awaiting_script', to: 'processing' }),
      });
      await tx.insert(queueOutbox).values({
        jobId,
        stage: 'select',
        traceId: locked.traceId,
        payload: { jobId, traceId: locked.traceId, stage: 'select' },
      });
      return { replay: false as const, status: 'processing' as const, traceId: locked.traceId };
    });

    if (!outcome.replay) {
      void this.outbox.dispatchPending(5).catch(() => undefined);
    }
    return { job_id: jobId, status: outcome.status, trace_id: outcome.traceId };
  }

  /**
   * POST /v1/jobs/{id}/script-variants/{variantId}/revise (F-08). Ревизия
   * промптом создаёт новую версию варианта (не перезаписывает старую) и
   * сохраняет job в awaiting_script; лимит — 3 ревизии на job.
   */
  async reviseScript(
    user: AuthenticatedUser,
    jobId: string,
    variantId: string,
    dto: ReviseScriptDto,
    idempotencyKeyHeader: string | string[] | undefined,
  ): Promise<ScriptRevisionAcceptedDto> {
    const key = requireIdempotencyKey(idempotencyKeyHeader);
    if (dto.prompt.trim().length === 0) {
      throw new ValidationError('Промпт ревизии не может быть пустым');
    }
    const requestHash = hashRequest({
      operation: 'revise-script',
      job_id: jobId,
      variant_id: variantId,
      prompt: dto.prompt,
    });
    const maxRevisions = 3;

    const pre = await this.database.db.transaction(async (tx) => {
      const jobRows = await tx.select().from(jobs).where(eq(jobs.id, jobId)).for('update');
      const locked = jobRows[0];
      if (!locked || locked.profileId !== user.profileId) {
        throw new NotFoundError('Job не найден');
      }
      // Replay ревизии ищется по ключу ревизии; select-script его не перезаписывает.
      const keys = await this.findScriptVariantKeys(tx, jobId, key);
      const existing = keys.revision;
      if (existing) {
        if (existing.requestHash !== requestHash) throw new IdempotencyConflictError();
        return { replay: true as const, row: existing, job: locked };
      }
      if (keys.selection) throw new IdempotencyConflictError();
      if (locked.status !== 'awaiting_script') {
        throw new JobStateConflictError(`Ревизия сценария недопустима в статусе ${locked.status}`);
      }
      if (locked.revisionCount >= maxRevisions) {
        throw new JobStateConflictError('Исчерпан лимит ревизий сценария (3 на job)');
      }
      const variantRows = await tx
        .select()
        .from(jobScriptVariants)
        .where(and(eq(jobScriptVariants.id, variantId), eq(jobScriptVariants.jobId, jobId)))
        .limit(1);
      const base = variantRows[0];
      if (!base) throw new NotFoundError('Вариант сценария не найден');
      if (base.status !== 'active') {
        throw new JobStateConflictError('Ревизия возможна только для активного варианта');
      }
      const selectionRows = await tx.select().from(jobSelections).where(eq(jobSelections.jobId, jobId)).limit(1);
      const selection = selectionRows[0];
      if (!selection) throw new JobStateConflictError('Идея для job ещё не выбрана');
      const ideaRows = await tx.select().from(jobIdeas).where(eq(jobIdeas.id, selection.ideaId)).limit(1);
      const ideaRow = ideaRows[0];
      if (!ideaRow) throw new JobStateConflictError('Выбранная идея не найдена');
      return { replay: false as const, job: locked, base, ideaRow };
    });

    if (pre.replay) {
      return {
        job_id: pre.job.id,
        variant_id: pre.row.id,
        ordinal: pre.row.ordinal,
        version: pre.row.version,
        revision_count: pre.job.revisionCount,
        status: pre.job.status,
        trace_id: pre.job.traceId,
      };
    }
    // Day 34 (FR-D34-22): не replay — лимит AI-запросов до синхронного LLM-вызова ревизии.
    this.rateLimit.consume(user.id, 'jobs_revise');

    const templateRow = await this.templates.getTemplateRow(user.profileId, pre.job.templateId);
    if (templateRow.version !== pre.job.templateVersion) {
      throw new AppError('JOB_STATE_CONFLICT', 409, 'Шаблон job не совпадает со снимком версии', {
        type: 'template_snapshot_mismatch',
      });
    }
    const rawSpec = await this.templates.getSpecForVersion(
      user.profileId,
      pre.job.templateId,
      pre.job.templateVersion,
    );
    const spec = templateRow.status === 'active' ? { ...rawSpec, status: 'active' as const } : rawSpec;
    const idea: JobIdea = {
      idea_id: pre.ideaRow.id,
      ordinal: pre.ideaRow.ordinal,
      title: pre.ideaRow.title,
      hook: pre.ideaRow.hook,
      angle: pre.ideaRow.angle,
      summary: pre.ideaRow.summary,
      source_refs: pre.ideaRow.sourceRefs,
    };
    const baseContent = pre.base.content as ScriptVariantContent;
    const generated = await this.pipeline.generateScriptRevision({
      job: pre.job,
      template: this.templates.toDto(templateRow),
      spec,
      idea,
      baseContent,
      prompt: dto.prompt,
    });
    if (!generated.ok) {
      if (generated.code === 'JOB_STATE_CONFLICT') {
        throw new AppError('JOB_STATE_CONFLICT', 409, generated.message);
      }
      const status = generated.code === 'AI_INVALID_OUTPUT' || generated.code === 'BUDGET_EXCEEDED' ? 422 : 502;
      throw new AppError(generated.code, status, generated.message, generated.details);
    }

    const result = await this.database.db.transaction(async (tx) => {
      const jobRows = await tx.select().from(jobs).where(eq(jobs.id, jobId)).for('update');
      const current = jobRows[0];
      if (!current || current.profileId !== user.profileId) throw new NotFoundError('Job не найден');
      const keys = await this.findScriptVariantKeys(tx, jobId, key);
      if (keys.revision) {
        if (keys.revision.requestHash !== requestHash) throw new IdempotencyConflictError();
        return { row: keys.revision, job: current };
      }
      if (keys.selection) throw new IdempotencyConflictError();
      if (current.status !== 'awaiting_script') {
        throw new JobStateConflictError('Job уже не в статусе awaiting_script');
      }
      if (current.revisionCount >= maxRevisions) {
        throw new JobStateConflictError('Исчерпан лимит ревизий сценария (3 на job)');
      }
      const baseRows = await tx
        .select()
        .from(jobScriptVariants)
        .where(and(eq(jobScriptVariants.id, variantId), eq(jobScriptVariants.jobId, jobId)))
        .limit(1);
      const base = baseRows[0];
      if (!base) throw new NotFoundError('Вариант сценария не найден');
      if (base.status !== 'active') {
        throw new JobStateConflictError('Вариант сценария уже заменён');
      }
      const versionRows = await tx
        .select({ version: jobScriptVariants.version })
        .from(jobScriptVariants)
        .where(and(eq(jobScriptVariants.jobId, jobId), eq(jobScriptVariants.ordinal, base.ordinal)));
      const nextVersion = versionRows.reduce((max, row) => Math.max(max, row.version), 0) + 1;
      const now = new Date();
      await tx
        .update(jobScriptVariants)
        .set({ status: 'superseded' })
        .where(
          and(
            eq(jobScriptVariants.jobId, jobId),
            eq(jobScriptVariants.ordinal, base.ordinal),
            eq(jobScriptVariants.status, 'active'),
          ),
        );
      const insertedRows = await tx
        .insert(jobScriptVariants)
        .values({
          jobId,
          version: nextVersion,
          ordinal: base.ordinal,
          parentId: base.id,
          source: 'revision',
          prompt: dto.prompt,
          content: generated.content,
          repair: generated.repair,
          status: 'active',
          createdBy: user.id,
          idempotencyKey: key,
          requestHash,
        })
        .returning();
      const inserted = insertedRows[0]!;
      const jobRowsUpdated = await tx
        .update(jobs)
        .set({ revisionCount: sql`${jobs.revisionCount} + 1`, updatedAt: now })
        .where(eq(jobs.id, jobId))
        .returning();
      const updatedJob = jobRowsUpdated[0] ?? current;
      await this.events.append(tx, {
        jobId,
        traceId: current.traceId,
        event: 'script.revised',
        stage: 'script',
        status: 'awaiting_script',
        model: current.model,
        payload: withJobMeta(current, {
          variant_id: inserted.id,
          parent_variant_id: base.id,
          ordinal: inserted.ordinal,
          version: inserted.version,
          revision_count: updatedJob.revisionCount,
          prompt: dto.prompt,
          ...(generated.repair ? { repair: generated.repair } : {}),
        }),
      });
      return { row: inserted, job: updatedJob };
    });

    return {
      job_id: result.job.id,
      variant_id: result.row.id,
      ordinal: result.row.ordinal,
      version: result.row.version,
      revision_count: result.job.revisionCount,
      status: result.job.status,
      trace_id: result.job.traceId,
    };
  }

  async listEvents(user: AuthenticatedUser, jobId: string): Promise<JobEventDto[]> {
    await this.getJobRow(user.profileId, jobId);
    return this.events.listForJob(jobId);
  }
}
