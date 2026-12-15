import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, lt, or } from 'drizzle-orm';
import type { JobIdea, JobInput, JobSettings, ScriptV1, StoryboardV1 } from '@reels/contracts';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import {
  jobArtifacts,
  jobIdeas,
  jobSelections,
  jobs,
  queueOutbox,
  templates,
  type JobRow,
} from '../database/schema';
import { EventsService } from '../events/events.service';
import { ProfileService } from '../profile/profile.service';
import { TemplatesService } from '../templates/templates.service';
import { OutboxService } from '../queue/outbox.service';
import {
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
  SelectIdeaDto,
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

function pickSettings(settings: Partial<JobSettings> | undefined): Partial<JobSettings> {
  if (!settings) return {};
  const out: Record<string, unknown> = {};
  for (const key of ['temperature', 'tone', 'humor', 'harshness', 'seriousness', 'formality', 'length'] as const) {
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
    private readonly templates: TemplatesService,
    private readonly outbox: OutboxService,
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
    const normalizedPayload = {
      template_id: dto.template_id,
      topic: dto.topic,
      audience: dto.audience ?? null,
      link: dto.link ?? null,
      own_text: dto.own_text ?? null,
      settings: pickSettings(dto.settings as Partial<JobSettings> | undefined),
    };
    const requestHash = hashRequest(normalizedPayload);

    const existing = await this.findByKey(user.id, key);
    if (existing) return this.replayOrConflict(existing, requestHash);

    const c = this.config.get();
    const template = await this.templates.getActiveRow(user.profileId, dto.template_id);
    const settings = await this.profile.resolveSettings(user.profileId, dto.settings as Partial<JobSettings> | undefined);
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
    const model = c.LLM_PROVIDER === 'fake' ? 'fake-llm' : c.LLM_MODEL;

    try {
      const created = await this.database.db.transaction(async (tx) => {
        const rows = await tx
          .insert(jobs)
          .values({
            profileId: user.profileId,
            templateId: template.id,
            templateVersion: template.version,
            createdBy: user.id,
            traceId,
            idempotencyKey: key,
            requestHash,
            input,
            settings,
            promptVersions,
            model,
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
          payload: withJobMeta(job, { input: job.input, template_id: job.templateId }),
        });
        await tx.insert(queueOutbox).values({
          jobId: job.id,
          stage: 'idea',
          traceId: job.traceId,
          payload: { jobId: job.id, traceId: job.traceId, stage: 'idea' },
        });
        return job;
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

    const result: JobResponseDto = {
      id: job.id,
      profile_id: job.profileId,
      status: job.status,
      trace_id: job.traceId,
      created_at: job.createdAt.toISOString(),
      updated_at: job.updatedAt.toISOString(),
      finished_at: job.finishedAt ? job.finishedAt.toISOString() : null,
      template: { id: job.templateId, version: job.templateVersion, title: templateTitle },
      input: job.input,
      settings: job.settings,
      model: job.model,
      prompt_versions: job.promptVersions,
      selected_idea_id: selection?.ideaId ?? null,
      usage: {
        prompt_tokens: job.promptTokens,
        completion_tokens: job.completionTokens,
        cost_usd: job.costUsd,
      },
    };
    if (ideas.length > 0) result.ideas = ideas;
    if (selectedIdea) result.selected_idea = selectedIdea;
    if (scriptRow) result.script = scriptRow.payload as ScriptV1;
    if (storyboardRow) result.storyboard = storyboardRow.payload as StoryboardV1;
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

  async listEvents(user: AuthenticatedUser, jobId: string): Promise<JobEventDto[]> {
    await this.getJobRow(user.profileId, jobId);
    return this.events.listForJob(jobId);
  }
}
