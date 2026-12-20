import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, lte } from 'drizzle-orm';
import { normalizeLegacyJobSettings, type JobSettings } from '@reels/contracts';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import {
  assistantPendingActions,
  type AssistantPendingActionRow,
  type JobRow,
} from '../database/schema';
import { AppError, NotFoundError, ValidationError } from '../common/errors';
import { EventsService } from '../events/events.service';
import { JobsService } from '../jobs/jobs.service';
import type { CreateJobDto } from '../jobs/dto/job.dto';
import { OutboxService } from '../queue/outbox.service';
import type { AssistantToolName } from '@reels/contracts';
import type { PendingActionConfirmResponseDto, PendingActionDto } from './assistant.dto';
import type { ToolCallContext } from './tool-registry.service';
import { ToolExecutionError } from './tool-errors';

type Tx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];

export interface PendingWriteResult {
  requires_confirmation: true;
  pending_action_id: string;
  expires_at: string;
  summary: Record<string, unknown>;
}

export interface RevisionPlan {
  dto: CreateJobDto;
  changes: Array<Record<string, unknown>>;
  parent: JobRow;
}

function asUser(ctx: { userId: string; profileId: string; role: 'owner' | 'author' }): AuthenticatedUser {
  return { id: ctx.userId, profileId: ctx.profileId, role: ctx.role, email: '' };
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function createDtoFromArgs(args: Record<string, unknown>): CreateJobDto {
  const dto: CreateJobDto = {
    template_id: String(args.template_id),
    topic: String(args.topic),
  };
  if (hasOwn(args, 'audience')) dto.audience = String(args.audience);
  if (hasOwn(args, 'link')) dto.link = String(args.link);
  if (hasOwn(args, 'own_text')) dto.own_text = String(args.own_text);
  if (hasOwn(args, 'settings') && args.settings && typeof args.settings === 'object') {
    dto.settings = args.settings as CreateJobDto['settings'];
  }
  return dto;
}

export function revisePlan(parent: JobRow, args: Record<string, unknown>): RevisionPlan {
  const parentInput = parent.input;
  const templateId = hasOwn(args, 'template_id') ? String(args.template_id) : parent.templateId;
  const topic = hasOwn(args, 'topic') ? String(args.topic) : parentInput.topic;
  const audience: string | null = hasOwn(args, 'audience')
    ? String(args.audience)
    : (parentInput.audience ?? null);
  const link: string | null = hasOwn(args, 'link') ? String(args.link) : (parentInput.link ?? null);
  const ownText: string | null = hasOwn(args, 'own_text')
    ? String(args.own_text)
    : (parentInput.own_text ?? null);
  // F-16: старый job может иметь 7 шкал; новый job всегда получает 4 шкалы
  // (0–5→1–3 для humor/harshness, остальное clamp). Снимок старого job не меняется.
  const baseSettings = normalizeLegacyJobSettings(parent.settings);
  const settings: JobSettings =
    hasOwn(args, 'settings') && args.settings && typeof args.settings === 'object'
      ? { ...baseSettings, ...(args.settings as Partial<JobSettings>) }
      : baseSettings;

  const changes: Array<Record<string, unknown>> = [];
  if (templateId !== parent.templateId) {
    changes.push({ field: 'template_id', before: parent.templateId, after: templateId });
  }
  if (topic !== parentInput.topic) changes.push({ field: 'topic', before: parentInput.topic, after: topic });
  if ((parentInput.audience ?? null) !== audience) {
    changes.push({ field: 'audience', before: parentInput.audience ?? null, after: audience });
  }
  if ((parentInput.link ?? null) !== link) {
    changes.push({ field: 'link', before: parentInput.link ?? null, after: link });
  }
  if ((parentInput.own_text ?? null) !== ownText) {
    changes.push({ field: 'own_text', before: parentInput.own_text ?? null, after: ownText });
  }
  if (JSON.stringify(parent.settings) !== JSON.stringify(settings)) {
    changes.push({ field: 'settings', before: parent.settings, after: settings });
  }
  if (changes.length === 0) {
    throw new ToolExecutionError('NO_CHANGES', 'Изменения отсутствуют: новый job не нужен');
  }
  const dto: CreateJobDto = { template_id: templateId, topic };
  if (audience !== null) dto.audience = audience;
  if (link !== null) dto.link = link;
  if (ownText !== null) dto.own_text = ownText;
  dto.settings = settings as CreateJobDto['settings'];
  return { dto, changes, parent };
}

/**
 * Pending actions (TZ §2.4): создание write-заявок, confirm/cancel, TTL, state machine
 * pending→confirmed|cancelled|expired|failed, идемпотентность и row lock.
 * Только инициатор в своём профиле; чужая заявка — 404 без раскрытия.
 */
@Injectable()
export class AssistantPendingService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    private readonly events: EventsService,
    private readonly jobs: JobsService,
    private readonly outbox: OutboxService,
  ) {}

  /** Создание pending action для jobs.create/jobs.revise; запись job не выполняется. */
  async createPending(
    ctx: ToolCallContext,
    toolName: AssistantToolName,
    args: Record<string, unknown>,
  ): Promise<PendingWriteResult> {
    if (ctx.deadlineAt && Date.now() >= ctx.deadlineAt) {
      throw new ToolExecutionError('TOOL_TIMEOUT', 'Дедлайн turn истёк: заявка не создана');
    }
    const user = asUser(ctx);
    let summary: Record<string, unknown>;
    let changeFields: string[] = [];

    if (toolName === 'jobs.create') {
      const dto = createDtoFromArgs(args);
      const prepared = await this.prepareWrite(user, dto);
      summary = {
        text: `Создать задачу по шаблону «${prepared.template.title}»: тема «${dto.topic}»`,
        action: 'jobs.create',
        template: {
          id: prepared.template.id,
          title: prepared.template.title,
          version: prepared.template.version,
        },
        topic: dto.topic,
        input: {
          audience: dto.audience ?? null,
          link: dto.link ?? null,
          own_text: dto.own_text ?? null,
        },
        settings: prepared.settings,
        parent_job_id: null,
      };
      changeFields = ['topic'];
    } else if (toolName === 'jobs.revise') {
      const parentId = String(args.parent_job_id);
      let parent: JobRow;
      try {
        parent = await this.jobs.getJobRow(user.profileId, parentId);
      } catch {
        throw new ToolExecutionError('TOOL_NOT_FOUND', 'Родительский job не найден в вашем профиле');
      }
      const plan = revisePlan(parent, args);
      const prepared = await this.prepareWrite(user, plan.dto, parent.id);
      summary = {
        text: `Создать новую версию задачи ${parent.id} с изменениями: ${plan.changes
          .map((c) => String(c.field))
          .join(', ')}`,
        action: 'jobs.revise',
        parent_job_id: parent.id,
        template: {
          id: prepared.template.id,
          title: prepared.template.title,
          version: prepared.template.version,
        },
        changes: plan.changes,
        settings: prepared.settings,
      };
      changeFields = plan.changes.map((c) => String(c.field));
    } else {
      throw new ToolExecutionError('TOOL_VALIDATION_ERROR', 'Инструмент не является write-инструментом');
    }

    const c = this.config.get();
    const ttlMs = c.PENDING_ACTION_TTL_SEC * 1000;
    const expiresAt = new Date(Date.now() + ttlMs);
    const pendingId = randomUUID();

    await this.database.db.transaction(async (tx) => {
      await tx.insert(assistantPendingActions).values({
        id: pendingId,
        threadId: ctx.threadId,
        turnId: ctx.turnId,
        userId: ctx.userId,
        profileId: ctx.profileId,
        toolName,
        args,
        summary,
        status: 'pending',
        expiresAt,
        sourceTraceId: ctx.traceId,
      });
      await this.events.append(tx, {
        jobId: null,
        traceId: ctx.traceId,
        event: 'assistant.pending_action.created',
        status: 'pending',
        payload: {
          pending_action_id: pendingId,
          tool_name: toolName,
          user_id: ctx.userId,
          role: ctx.role,
          profile_id: ctx.profileId,
          thread_id: ctx.threadId,
          turn_id: ctx.turnId,
          step: ctx.step,
          change_fields: changeFields,
          expires_at: expiresAt.toISOString(),
        },
      });
    });

    return {
      requires_confirmation: true,
      pending_action_id: pendingId,
      expires_at: expiresAt.toISOString(),
      summary,
    };
  }

  private async prepareWrite(user: AuthenticatedUser, dto: CreateJobDto, parentJobId?: string) {
    try {
      return await this.jobs.prepareNewJob(user, dto, parentJobId);
    } catch (error) {
      if (error instanceof NotFoundError) {
        // Для write-заявки неактивный/чужой шаблон — управляемая ошибка валидации.
        throw new ToolExecutionError('TOOL_VALIDATION_ERROR', 'Шаблон неактивен или не найден в вашем профиле');
      }
      if (error instanceof ValidationError) {
        throw new ToolExecutionError('TOOL_VALIDATION_ERROR', error.message);
      }
      if (error instanceof ToolExecutionError) throw error;
      throw new ToolExecutionError('TOOL_VALIDATION_ERROR', 'Параметры задачи не прошли валидацию');
    }
  }

  private async executeWrite(
    tx: Tx,
    user: AuthenticatedUser,
    pending: AssistantPendingActionRow,
    jobTraceId: string,
  ): Promise<JobRow> {
    const args = (pending.args ?? {}) as Record<string, unknown>;
    const key = `assistant-pending:${pending.id}`;
    if (pending.toolName === 'jobs.create') {
      const dto = createDtoFromArgs(args);
      const resolved = await this.prepareWriteAtConfirm(user, dto);
      const outcome = await this.jobs.insertJobInTransaction(tx, user, dto, resolved, key, jobTraceId);
      return outcome.job;
    }
    if (pending.toolName === 'jobs.revise') {
      const parentId = String(args.parent_job_id);
      let parent: JobRow;
      try {
        parent = await this.jobs.getJobRow(user.profileId, parentId);
      } catch {
        throw new ToolExecutionError('TOOL_NOT_FOUND', 'Родительский job не найден');
      }
      const plan = revisePlan(parent, args);
      const resolved = await this.prepareWriteAtConfirm(user, plan.dto, parent.id);
      const outcome = await this.jobs.insertJobInTransaction(tx, user, plan.dto, resolved, key, jobTraceId, parent.id);
      return outcome.job;
    }
    throw new ToolExecutionError('TOOL_VALIDATION_ERROR', 'Неизвестный write-инструмент');
  }

  private async prepareWriteAtConfirm(user: AuthenticatedUser, dto: CreateJobDto, parentJobId?: string) {
    try {
      return await this.jobs.prepareNewJob(user, dto, parentJobId);
    } catch (error) {
      // На confirm любая ошибка выполнения (архив шаблона, валидация) → PENDING_ACTION_FAILED.
      if (error instanceof AppError) throw error;
      throw new ToolExecutionError('TOOL_VALIDATION_ERROR', 'Повторная валидация не пройдена');
    }
  }

  /** POST /v1/assistant/confirmations/{id}: confirm|cancel. */
  async decide(
    user: AuthenticatedUser,
    pendingId: string,
    decision: 'confirm' | 'cancel',
    traceId: string,
  ): Promise<PendingActionConfirmResponseDto> {
    let outcome:
      | { kind: 'notfound' }
      | { kind: 'expired' }
      | { kind: 'conflict' }
      | { kind: 'cancelled' }
      | { kind: 'confirmed'; jobId: string; replay: boolean };

    try {
      outcome = await this.database.db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(assistantPendingActions)
          .where(eq(assistantPendingActions.id, pendingId))
          .for('update');
        const pending = rows[0];
        if (!pending || pending.userId !== user.id || pending.profileId !== user.profileId) {
          return { kind: 'notfound' as const };
        }
        const now = new Date();
        if (pending.status === 'pending' && pending.expiresAt.getTime() <= now.getTime()) {
          await this.markExpired(tx, pending, traceId);
          return { kind: 'expired' as const };
        }
        if (decision === 'cancel') {
          if (pending.status === 'cancelled') return { kind: 'cancelled' as const };
          if (pending.status === 'expired') return { kind: 'expired' as const };
          if (pending.status === 'confirmed' || pending.status === 'failed') return { kind: 'conflict' as const };
          await tx
            .update(assistantPendingActions)
            .set({ status: 'cancelled', decidedAt: now, decisionTraceId: traceId })
            .where(eq(assistantPendingActions.id, pending.id));
          await this.events.append(tx, {
            jobId: null,
            traceId,
            event: 'assistant.pending_action.cancelled',
            status: 'cancelled',
            payload: {
              pending_action_id: pending.id,
              tool_name: pending.toolName,
              source_trace_id: pending.sourceTraceId,
              user_id: user.id,
              role: user.role,
            },
          });
          return { kind: 'cancelled' as const };
        }

        // confirm
        if (pending.status === 'confirmed') {
          if (!pending.resultingJobId) return { kind: 'conflict' as const };
          return { kind: 'confirmed' as const, jobId: pending.resultingJobId, replay: true };
        }
        if (pending.status === 'expired') return { kind: 'expired' as const };
        if (pending.status === 'cancelled' || pending.status === 'failed') return { kind: 'conflict' as const };

        const jobTraceId = randomUUID();
        const job = await this.executeWrite(tx, user, pending, jobTraceId);
        await tx
          .update(assistantPendingActions)
          .set({
            status: 'confirmed',
            decidedAt: now,
            resultingJobId: job.id,
            decisionTraceId: traceId,
            errorCode: null,
          })
          .where(eq(assistantPendingActions.id, pending.id));
        await this.events.append(tx, {
          jobId: null,
          traceId,
          event: 'assistant.pending_action.confirmed',
          status: 'confirmed',
          payload: {
            pending_action_id: pending.id,
            tool_name: pending.toolName,
            source_trace_id: pending.sourceTraceId,
            resulting_job_id: job.id,
            job_trace_id: job.traceId,
            user_id: user.id,
            role: user.role,
          },
        });
        return { kind: 'confirmed' as const, jobId: job.id, replay: false };
      });
    } catch (error) {
      // Ошибка выполнения write: транзакция откатилась, job не создан; pending → failed.
      const cause = error instanceof AppError || error instanceof ToolExecutionError ? error.code : 'WRITE_FAILED';
      await this.markFailed(pendingId, user, traceId, cause).catch(() => undefined);
      throw new AppError('PENDING_ACTION_FAILED', 409, 'Заявка не выполнена; job не создан', {
        pending_action_id: pendingId,
      });
    }

    if (outcome.kind === 'notfound') {
      throw new AppError('PENDING_ACTION_NOT_FOUND', 404, 'Заявка не найдена');
    }
    if (outcome.kind === 'expired') {
      throw new AppError('PENDING_ACTION_EXPIRED', 409, 'Срок действия заявки истёк');
    }
    if (outcome.kind === 'conflict') {
      throw new AppError('PENDING_ACTION_STATE_CONFLICT', 409, 'Операция недопустима в текущем статусе заявки');
    }
    if (outcome.kind === 'cancelled') {
      return { pending_action_id: pendingId, status: 'cancelled', trace_id: traceId };
    }
    const job = await this.jobs.getJobRow(user.profileId, outcome.jobId);
    void this.outbox.dispatchPending(5).catch(() => undefined);
    return {
      pending_action_id: pendingId,
      status: 'confirmed',
      job_id: job.id,
      job_status: job.status,
      job_trace_id: job.traceId,
      trace_id: traceId,
    };
  }

  private async markExpired(tx: Tx, pending: AssistantPendingActionRow, traceId: string): Promise<void> {
    const now = new Date();
    await tx
      .update(assistantPendingActions)
      .set({
        status: 'expired',
        decidedAt: now,
        errorCode: 'PENDING_ACTION_EXPIRED',
        decisionTraceId: traceId,
      })
      .where(eq(assistantPendingActions.id, pending.id));
    await this.events.append(tx, {
      jobId: null,
      traceId,
      event: 'assistant.pending_action.expired',
      status: 'expired',
      errorCode: 'PENDING_ACTION_EXPIRED',
      payload: {
        pending_action_id: pending.id,
        tool_name: pending.toolName,
        source_trace_id: pending.sourceTraceId,
        user_id: pending.userId,
      },
    });
  }

  private async markFailed(pendingId: string, user: AuthenticatedUser, traceId: string, cause: string): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(assistantPendingActions)
        .where(eq(assistantPendingActions.id, pendingId))
        .for('update');
      const pending = rows[0];
      if (!pending || pending.userId !== user.id || pending.profileId !== user.profileId) return;
      if (pending.status !== 'pending') return;
      const now = new Date();
      await tx
        .update(assistantPendingActions)
        .set({ status: 'failed', decidedAt: now, errorCode: cause, decisionTraceId: traceId })
        .where(eq(assistantPendingActions.id, pending.id));
      await this.events.append(tx, {
        jobId: null,
        traceId,
        event: 'assistant.pending_action.failed',
        status: 'failed',
        errorCode: cause,
        payload: {
          pending_action_id: pending.id,
          tool_name: pending.toolName,
          source_trace_id: pending.sourceTraceId,
          user_id: user.id,
        },
      });
    });
  }

  /** Ленивое истечение при обращении + периодический sweeper. */
  async expireDuePending(): Promise<number> {
    const due = await this.database.db
      .select()
      .from(assistantPendingActions)
      .where(and(eq(assistantPendingActions.status, 'pending'), lte(assistantPendingActions.expiresAt, new Date())))
      .limit(100);
    let count = 0;
    for (const candidate of due) {
      await this.database.db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(assistantPendingActions)
          .where(eq(assistantPendingActions.id, candidate.id))
          .for('update');
        const pending = rows[0];
        if (!pending || pending.status !== 'pending' || pending.expiresAt.getTime() > Date.now()) return;
        await this.markExpired(tx, pending, randomUUID());
        count += 1;
      });
    }
    return count;
  }

  /** Аварийное завершение turn: pending этого turn → expired (подтвердить нельзя). */
  async expirePendingForTurn(turnId: string, traceId: string): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(assistantPendingActions)
        .where(and(eq(assistantPendingActions.turnId, turnId), eq(assistantPendingActions.status, 'pending')))
        .for('update');
      for (const pending of rows) {
        await this.markExpired(tx, pending, traceId);
      }
    });
  }

  /** needs_clarification: pending этого turn → cancelled, запись не выполняется. */
  async cancelPendingForTurn(turnId: string, traceId: string): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(assistantPendingActions)
        .where(and(eq(assistantPendingActions.turnId, turnId), eq(assistantPendingActions.status, 'pending')))
        .for('update');
      for (const pending of rows) {
        await tx
          .update(assistantPendingActions)
          .set({ status: 'cancelled', decidedAt: new Date(), errorCode: null, decisionTraceId: traceId })
          .where(eq(assistantPendingActions.id, pending.id));
        await this.events.append(tx, {
          jobId: null,
          traceId,
          event: 'assistant.pending_action.cancelled',
          status: 'cancelled',
          payload: {
            pending_action_id: pending.id,
            tool_name: pending.toolName,
            source_trace_id: pending.sourceTraceId,
            reason: 'clarification',
          },
        });
      }
    });
  }

  async listForTurn(turnId: string): Promise<AssistantPendingActionRow[]> {
    return this.database.db
      .select()
      .from(assistantPendingActions)
      .where(eq(assistantPendingActions.turnId, turnId))
      .orderBy(asc(assistantPendingActions.createdAt));
  }

  async listForThread(threadId: string): Promise<AssistantPendingActionRow[]> {
    return this.database.db
      .select()
      .from(assistantPendingActions)
      .where(eq(assistantPendingActions.threadId, threadId))
      .orderBy(asc(assistantPendingActions.createdAt));
  }

  toDto(row: AssistantPendingActionRow): PendingActionDto {
    return {
      id: row.id,
      thread_id: row.threadId,
      turn_id: row.turnId,
      tool_name: row.toolName,
      status: row.status,
      summary: row.summary,
      created_at: row.createdAt.toISOString(),
      expires_at: row.expiresAt.toISOString(),
      resulting_job_id: row.resultingJobId,
      error_code: row.errorCode,
    };
  }
}
