import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type {
  AiStage,
  IdeaV1,
  JobIdea,
  PromptVersionRef,
  ScriptV1,
  StoryboardV1,
  TemplateDto,
  TemplateSpec,
} from '@reels/contracts';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import {
  aiExchanges,
  jobArtifacts,
  jobIdeas,
  jobSelections,
  jobs,
  promptVersions,
  prompts,
  templates,
  type JobRow,
} from '../database/schema';
import { EventsService } from '../events/events.service';
import {
  LLM_CLIENT,
  LlmProviderError,
  LlmTimeoutError,
  type LlmClient,
  type LlmRequest,
  type LlmResult,
  type LlmUsage,
  type GenerationContext,
} from '../ai/llm.port';
import type { ComposedPrompt, LlmMessage, PromptSource } from '../ai/prompt-composer';
import { composePrompt } from '../ai/prompt-composer';
import {
  validateIdeaOutput,
  validateScriptOutput,
  validateStoryboardOutput,
  type ValidationResult,
} from '../ai/validation';
import { TemplatesService } from '../templates/templates.service';
import { withJobMeta } from './job-meta';
import { createLogger } from '../observability/logger';

const MAX_BACKOFF_MS = 60_000;

type StageFailureCode = 'AI_PROVIDER_ERROR' | 'AI_TIMEOUT' | 'AI_INVALID_OUTPUT' | 'BUDGET_EXCEEDED' | 'WORKER_ERROR';

class StageFailure extends Error {
  constructor(
    readonly code: StageFailureCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'StageFailure';
  }
}

class AbandonStage extends Error {}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new LlmTimeoutError());
    }, ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function renderPrompt(messages: LlmMessage[]): string {
  return messages.map((m) => `[${m.role.toUpperCase()}]\n${m.content}`).join('\n\n');
}

function appendFeedback(messages: LlmMessage[], feedback: string | null): LlmMessage[] {
  if (!feedback) return messages;
  return messages.map((message, index) =>
    index === messages.length - 1
      ? {
          ...message,
          content: `${message.content}\n\n[ИСПРАВЬ ЗАМЕЧАНИЯ ПРЕДЫДУЩЕЙ ПОПЫТКИ]\n${feedback}`,
        }
      : message,
  );
}

function failureMessage(code: StageFailureCode): string {
  switch (code) {
    case 'AI_TIMEOUT':
      return 'Превышен таймаут стадии AI после всех попыток';
    case 'AI_PROVIDER_ERROR':
      return 'AI-провайдер недоступен после всех попыток';
    case 'AI_INVALID_OUTPUT':
      return 'Модель не вернула валидный результат после всех попыток';
    case 'BUDGET_EXCEEDED':
      return 'Превышен лимит бюджета AI';
    default:
      return 'Внутренняя ошибка обработки job';
  }
}

/**
 * Безопасные детали AI_PROVIDER_ERROR (F-02 / fix-01): только закрытые коды,
 * категория, провайдер и HTTP-статус. Сырые ответы/тела/сообщения провайдера
 * и ключи сюда не попадают; для не-LlmProviderError — явный fallback.
 */
function providerErrorDetails(
  error: unknown,
  provider: string,
  stage: AiStage,
  attempt: number,
): Record<string, unknown> {
  const details: Record<string, unknown> = {
    stage,
    attempt,
    provider,
    provider_code: 'unexpected',
    provider_type: 'unknown',
  };
  if (error instanceof LlmProviderError) {
    details.provider_code = error.providerCode;
    details.provider_type = error.providerType;
    if (typeof error.providerStatus === 'number' && Number.isFinite(error.providerStatus)) {
      details.provider_status = error.providerStatus;
    }
  }
  return details;
}

@Injectable()
export class JobPipelineService {
  private readonly log = createLogger('worker');

  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    private readonly events: EventsService,
    private readonly templates: TemplatesService,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
  ) {}

  /**
   * Точка входа worker для сообщения очереди. Ошибки БД пробрасываются
   * (pg-boss повторит доставку); ошибки AI/валидации переводят job в failed.
   */
  async processQueueMessage(data: { jobId: string; traceId: string; stage: 'idea' | 'select' }): Promise<void> {
    try {
      if (data.stage === 'idea') await this.processIdea(data.jobId);
      else await this.processSelection(data.jobId);
    } catch (error) {
      if (error instanceof AbandonStage) return;
      try {
        await this.failJobById(data.jobId, 'WORKER_ERROR', failureMessage('WORKER_ERROR'), {
          type: 'unexpected',
          // Для очереди idea стадия AI известна; для select — нет (script/storyboard).
          ...(data.stage === 'idea' ? { stage: 'idea' } : {}),
        });
      } catch {
        // БД недоступна — пусть pg-boss повторит доставку.
        throw error;
      }
    }
  }

  private async appendEvent(
    executor: Parameters<EventsService['append']>[0],
    job: JobRow,
    data: {
      event: string;
      stage?: string | null;
      attempt?: number | null;
      status?: string | null;
      errorCode?: string | null;
      latencyMs?: number | null;
      queueWaitMs?: number | null;
      promptTokens?: number | null;
      completionTokens?: number | null;
      costUsd?: number | null;
      payload?: Record<string, unknown> | null;
    },
  ): Promise<void> {
    await this.events.append(executor, {
      jobId: job.id,
      traceId: job.traceId,
      event: data.event,
      stage: data.stage ?? null,
      attempt: data.attempt ?? null,
      status: data.status ?? null,
      errorCode: data.errorCode ?? null,
      model: job.model,
      promptTokens: data.promptTokens ?? null,
      completionTokens: data.completionTokens ?? null,
      costUsd: data.costUsd ?? null,
      latencyMs: data.latencyMs ?? null,
      queueWaitMs: data.queueWaitMs ?? null,
      payload: data.payload ?? null,
    });
  }

  // ---------------------------------------------------------------- claim

  private async claimStage(jobId: string, stage: 'idea' | 'select'): Promise<{ job: JobRow; queueWaitMs: number } | null> {
    return this.database.db.transaction(async (tx) => {
      const rows = await tx.select().from(jobs).where(eq(jobs.id, jobId)).for('update');
      const job = rows[0];
      if (!job) return null;
      if (job.status === 'failed' || job.status === 'succeeded') return null;

      if (stage === 'idea') {
        const selection = await tx
          .select({ id: jobSelections.id })
          .from(jobSelections)
          .where(eq(jobSelections.jobId, jobId))
          .limit(1);
        if (selection[0]) return null;
        const ideas = await tx.select({ id: jobIdeas.id }).from(jobIdeas).where(eq(jobIdeas.jobId, jobId)).limit(1);
        if (ideas[0]) {
          if (job.status !== 'awaiting_selection') {
            await tx
              .update(jobs)
              .set({
                status: 'awaiting_selection',
                awaitingSelectionAt: job.awaitingSelectionAt ?? new Date(),
                updatedAt: new Date(),
              })
              .where(and(eq(jobs.id, jobId), eq(jobs.status, job.status)));
            await this.appendEvent(tx, job, {
              event: 'job.status_changed',
              status: 'awaiting_selection',
              payload: withJobMeta(job, { from: job.status, to: 'awaiting_selection' }),
            });
          }
          return null;
        }
        if (job.status !== 'queued') return null;
      } else {
        const selection = await tx
          .select({ id: jobSelections.id })
          .from(jobSelections)
          .where(eq(jobSelections.jobId, jobId))
          .limit(1);
        if (!selection[0]) return null;
        const artifacts = await tx.select({ stage: jobArtifacts.stage }).from(jobArtifacts).where(eq(jobArtifacts.jobId, jobId));
        const hasScript = artifacts.some((a) => a.stage === 'script');
        const hasStoryboard = artifacts.some((a) => a.stage === 'storyboard');
        if (hasScript && hasStoryboard) {
          const now = new Date();
          await tx
            .update(jobs)
            .set({ status: 'succeeded', finishedAt: now, updatedAt: now })
            .where(and(eq(jobs.id, jobId), eq(jobs.status, job.status)));
          await this.appendEvent(tx, job, {
            event: 'job.status_changed',
            status: 'succeeded',
            payload: withJobMeta(job, { from: job.status, to: 'succeeded' }),
          });
          await this.appendEvent(tx, job, { event: 'job.succeeded', status: 'succeeded', payload: withJobMeta(job) });
          return null;
        }
        if (job.status !== 'queued') return null;
      }

      const now = new Date();
      const updatedRows = await tx
        .update(jobs)
        .set({
          status: 'processing',
          startedAt: job.startedAt ?? now,
          updatedAt: now,
        })
        .where(and(eq(jobs.id, jobId), eq(jobs.status, 'queued')))
        .returning();
      const updated = updatedRows[0];
      if (!updated) return null;
      const queueWaitMs = Math.max(0, now.getTime() - job.queuedAt.getTime());
      await this.appendEvent(tx, updated, {
        event: 'job.started',
        status: 'processing',
        payload: withJobMeta(updated, { stage }),
      });
      await this.appendEvent(tx, updated, {
        event: 'job.status_changed',
        status: 'processing',
        payload: withJobMeta(updated, { from: 'queued', to: 'processing' }),
      });
      return { job: updated, queueWaitMs };
    });
  }

  // ---------------------------------------------------------------- idea

  private async processIdea(jobId: string): Promise<void> {
    const claimed = await this.claimStage(jobId, 'idea');
    if (!claimed) return;
    const job = claimed.job;
    try {
      const { template, spec } = await this.loadTemplate(job);
      const sources = await this.loadPromptSources(job);
      const composed = composePrompt({
        stage: 'idea',
        prompts: sources,
        template,
        spec,
        input: job.input,
        settings: job.settings,
      });
      const context: GenerationContext = { template, input: job.input, settings: job.settings };
      const value = await this.generateStage<IdeaV1>(job, 'idea', composed, context, claimed.queueWaitMs, (raw) =>
        validateIdeaOutput(raw, job.input),
      );
      await this.saveIdeas(job, value);
    } catch (error) {
      await this.handleStageFailure(job, error, { stage: 'idea' });
    }
  }

  private async saveIdeas(job: JobRow, value: IdeaV1): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const now = new Date();
      // Захват финализации: только одна обработка переводит processing → awaiting_selection.
      const updatedRows = await tx
        .update(jobs)
        .set({ status: 'awaiting_selection', awaitingSelectionAt: now, updatedAt: now })
        .where(and(eq(jobs.id, job.id), eq(jobs.status, 'processing')))
        .returning();
      const updated = updatedRows[0];
      if (!updated) return;
      const existing = await tx.select({ id: jobIdeas.id }).from(jobIdeas).where(eq(jobIdeas.jobId, job.id)).limit(1);
      if (!existing[0]) {
        await tx.insert(jobIdeas).values(
          value.ideas.map((idea, index) => ({
            jobId: job.id,
            ordinal: index + 1,
            title: idea.title,
            hook: idea.hook,
            angle: idea.angle,
            summary: idea.summary,
            sourceRefs: idea.source_refs,
          })),
        );
      }
      await this.appendEvent(tx, updated, {
        event: 'job.status_changed',
        status: 'awaiting_selection',
        payload: withJobMeta(updated, { from: 'processing', to: 'awaiting_selection' }),
      });
    });
  }

  // ---------------------------------------------------------------- selection

  private async processSelection(jobId: string): Promise<void> {
    const claimed = await this.claimStage(jobId, 'select');
    if (!claimed) return;
    const job = claimed.job;
    // Стадия для безопасной диагностики неожиданных WORKER_ERROR; до выбора
    // ветки script/storyboard остаётся undefined (не угадываем).
    let failedStage: AiStage | undefined;
    try {
      const { template, spec } = await this.loadTemplate(job);
      const sources = await this.loadPromptSources(job);
      const selectionRows = await this.database.db
        .select()
        .from(jobSelections)
        .where(eq(jobSelections.jobId, job.id))
        .limit(1);
      const selection = selectionRows[0];
      if (!selection) throw new AbandonStage('selection исчез');
      const ideaRow = await this.database.db.select().from(jobIdeas).where(eq(jobIdeas.id, selection.ideaId)).limit(1);
      const ideaRowValue = ideaRow[0];
      if (!ideaRowValue) {
        throw new StageFailure('WORKER_ERROR', 'Выбранная идея не найдена', { type: 'idea_not_found' });
      }
      const idea: JobIdea = {
        idea_id: ideaRowValue.id,
        ordinal: ideaRowValue.ordinal,
        title: ideaRowValue.title,
        hook: ideaRowValue.hook,
        angle: ideaRowValue.angle,
        summary: ideaRowValue.summary,
        source_refs: ideaRowValue.sourceRefs,
      };
      const artifactRows = await this.database.db.select().from(jobArtifacts).where(eq(jobArtifacts.jobId, job.id));
      const existingScript = artifactRows.find((a) => a.stage === 'script');
      const existingStoryboard = artifactRows.find((a) => a.stage === 'storyboard');

      let script = existingScript?.payload as ScriptV1 | undefined;
      if (!script) {
        failedStage = 'script';
        const composed = composePrompt({
          stage: 'script',
          prompts: sources,
          template,
          spec,
          input: job.input,
          settings: job.settings,
          idea,
        });
        const context: GenerationContext = { template, input: job.input, settings: job.settings, idea };
        script = await this.generateStage<ScriptV1>(job, 'script', composed, context, claimed.queueWaitMs, (raw) =>
          validateScriptOutput(raw, template),
        );
        const saved = await this.saveScript(job, template, script);
        if (!saved) return;
      }
      if (existingStoryboard) {
        await this.finalizeSucceeded(job);
        return;
      }
      const currentJob = await this.getJob(job.id);
      if (!currentJob || currentJob.status !== 'processing') throw new AbandonStage('job уже не processing');
      failedStage = 'storyboard';
      const composed = composePrompt({
        stage: 'storyboard',
        prompts: sources,
        template,
        spec,
        input: job.input,
        settings: job.settings,
        idea,
        script,
      });
      const context: GenerationContext = { template, input: job.input, settings: job.settings, idea, script };
      const storyboard = await this.generateStage<StoryboardV1>(job, 'storyboard', composed, context, null, (raw) =>
        validateStoryboardOutput(raw, template, script!, spec),
      );
      await this.saveStoryboardAndFinalize(job, storyboard);
    } catch (error) {
      await this.handleStageFailure(job, error, { stage: failedStage });
    }
  }

  private async saveScript(job: JobRow, template: TemplateDto, script: ScriptV1): Promise<boolean> {
    return this.database.db.transaction(async (tx) => {
      const rows = await tx.select().from(jobs).where(eq(jobs.id, job.id)).for('update');
      const current = rows[0];
      if (!current || current.status !== 'processing') return false;
      const existing = await tx
        .select({ id: jobArtifacts.id })
        .from(jobArtifacts)
        .where(and(eq(jobArtifacts.jobId, job.id), eq(jobArtifacts.stage, 'script')))
        .limit(1);
      if (!existing[0]) {
        await tx.insert(jobArtifacts).values({
          jobId: job.id,
          stage: 'script',
          schemaVersion: 'v1',
          payload: script,
        });
      }
      await tx.update(jobs).set({ updatedAt: new Date() }).where(eq(jobs.id, job.id));
      void template;
      return true;
    });
  }

  private async saveStoryboardAndFinalize(job: JobRow, storyboard: StoryboardV1): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const rows = await tx.select().from(jobs).where(eq(jobs.id, job.id)).for('update');
      const current = rows[0];
      if (!current || current.status !== 'processing') return;
      const now = new Date();
      const existing = await tx
        .select({ id: jobArtifacts.id })
        .from(jobArtifacts)
        .where(and(eq(jobArtifacts.jobId, job.id), eq(jobArtifacts.stage, 'storyboard')))
        .limit(1);
      if (!existing[0]) {
        await tx.insert(jobArtifacts).values({
          jobId: job.id,
          stage: 'storyboard',
          schemaVersion: 'v1',
          payload: storyboard,
        });
      }
      await tx
        .update(jobs)
        .set({ status: 'succeeded', finishedAt: now, updatedAt: now })
        .where(and(eq(jobs.id, job.id), eq(jobs.status, 'processing')));
      await this.appendEvent(tx, current, {
        event: 'job.status_changed',
        status: 'succeeded',
        payload: withJobMeta(current, { from: 'processing', to: 'succeeded' }),
      });
      await this.appendEvent(tx, current, { event: 'job.succeeded', status: 'succeeded', payload: withJobMeta(current) });
    });
  }

  private async finalizeSucceeded(job: JobRow): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const rows = await tx.select().from(jobs).where(eq(jobs.id, job.id)).for('update');
      const current = rows[0];
      if (!current || current.status !== 'processing') return;
      const now = new Date();
      await tx
        .update(jobs)
        .set({ status: 'succeeded', finishedAt: now, updatedAt: now })
        .where(and(eq(jobs.id, job.id), eq(jobs.status, 'processing')));
      await this.appendEvent(tx, current, {
        event: 'job.status_changed',
        status: 'succeeded',
        payload: withJobMeta(current, { from: 'processing', to: 'succeeded' }),
      });
      await this.appendEvent(tx, current, { event: 'job.succeeded', status: 'succeeded', payload: withJobMeta(current) });
    });
  }

  // ---------------------------------------------------------------- generation

  private async generateStage<T>(
    job: JobRow,
    stage: AiStage,
    prompt: ComposedPrompt,
    context: GenerationContext,
    queueWaitMs: number | null,
    validate: (raw: string) => ValidationResult<T>,
  ): Promise<T> {
    const c = this.config.get();

    await this.database.db.transaction(async (tx) => {
      await this.appendEvent(tx, job, {
        event: 'stage.started',
        stage,
        attempt: 1,
        status: 'processing',
        queueWaitMs,
        payload: withJobMeta(job, {
          schema: prompt.schemaName,
          temperature: prompt.temperature,
          queue_wait_ms: queueWaitMs,
        }),
      });
    });

    let feedback: string | null = null;
    for (let attempt = 1; attempt <= c.AI_MAX_ATTEMPTS; attempt++) {
      const fresh = await this.getJob(job.id);
      if (!fresh || fresh.status !== 'processing') {
        throw new AbandonStage('job уже не processing');
      }

      // Лимиты проверяются до каждого вызова (включая retry).
      if (fresh.costUsd >= c.AI_JOB_BUDGET_USD) {
        throw new StageFailure('BUDGET_EXCEEDED', 'Превышен лимит бюджета job', {
          scope: 'job',
          stage,
          attempt,
        });
      }
      const daily = await this.dailyCostUsd();
      if (daily >= c.AI_DAILY_BUDGET_USD) {
        throw new StageFailure('BUDGET_EXCEEDED', 'Превышен суточный лимит AI-бюджета (UTC)', {
          scope: 'daily',
          stage,
          attempt,
        });
      }

      await this.touchJob(job.id);
      const messages = appendFeedback(prompt.messages, feedback);
      const promptText = renderPrompt(messages);
      const promptSha = createHash('sha256').update(promptText).digest('hex');
      const exchangeRows = await this.database.db
        .insert(aiExchanges)
        .values({
          jobId: job.id,
          traceId: job.traceId,
          stage,
          attempt,
          model: job.model,
          prompt: promptText,
        })
        .returning({ id: aiExchanges.id });
      const exchangeId = exchangeRows[0]!.id;

      await this.database.db.transaction(async (tx) => {
        await this.appendEvent(tx, job, {
          event: 'ai.request',
          stage,
          attempt,
          status: 'requested',
          payload: withJobMeta(job, {
            schema: prompt.schemaName,
            temperature: prompt.temperature,
            exchange_id: exchangeId,
            prompt_sha256: promptSha,
          }),
        });
      });

      const controller = new AbortController();
      const startedAt = Date.now();
      const request: LlmRequest = {
        stage,
        attempt,
        messages,
        temperature: prompt.temperature,
        maxTokens: c.AI_MAX_OUTPUT_TOKENS,
        schemaName: prompt.schemaName,
        context,
        signal: controller.signal,
      };
      let result: LlmResult;
      try {
        result = await withTimeout(this.llm.complete(request), c.AI_STAGE_TIMEOUT_MS, controller);
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        const isTimeout = error instanceof LlmTimeoutError || controller.signal.aborted;
        const code: StageFailureCode = isTimeout ? 'AI_TIMEOUT' : 'AI_PROVIDER_ERROR';
        const failedUsage = error instanceof LlmProviderError ? error.usage : undefined;
        await this.recordAiFailure(job, stage, attempt, exchangeId, code, latencyMs, failedUsage);
        if (attempt < c.AI_MAX_ATTEMPTS) {
          const backoffMs = this.backoffMs(attempt);
          await this.logRetry(job, stage, attempt, code, backoffMs);
          await sleep(backoffMs);
          continue;
        }
        const details: Record<string, unknown> = isTimeout
          ? { stage, attempt, timeout_ms: c.AI_STAGE_TIMEOUT_MS, type: 'stage_timeout' }
          : providerErrorDetails(error, this.llm.provider, stage, attempt);
        throw new StageFailure(code, failureMessage(code), details);
      }

      const latencyMs = Date.now() - startedAt;
      const costUsd = round6(
        (result.usage.prompt_tokens / 1_000_000) * c.AI_INPUT_PRICE_PER_1M_USD +
          (result.usage.completion_tokens / 1_000_000) * c.AI_OUTPUT_PRICE_PER_1M_USD,
      );
      await this.recordAiResponse(job, stage, attempt, exchangeId, result, costUsd, latencyMs);

      const validation = validate(result.content);
      await this.database.db.transaction(async (tx) => {
        await this.appendEvent(tx, job, {
          event: 'validation.result',
          stage,
          attempt,
          status: validation.ok ? 'ok' : 'failed',
          errorCode: validation.ok ? null : 'AI_INVALID_OUTPUT',
          payload: withJobMeta(job, {
            ok: validation.ok,
            exchange_id: exchangeId,
            ...(validation.ok ? {} : { issues: validation.issues.slice(0, 10) }),
          }),
        });
      });

      if (validation.ok) return validation.value;

      feedback = validation.issues
        .slice(0, 10)
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join('; ');
      if (attempt < c.AI_MAX_ATTEMPTS) {
        const backoffMs = this.backoffMs(attempt);
        await this.logRetry(job, stage, attempt, 'AI_INVALID_OUTPUT', backoffMs, validation.issues.slice(0, 10));
        await sleep(backoffMs);
        continue;
      }
      throw new StageFailure('AI_INVALID_OUTPUT', failureMessage('AI_INVALID_OUTPUT'), {
        stage,
        attempt,
        issues: validation.issues.slice(0, 10),
      });
    }
    throw new StageFailure('AI_PROVIDER_ERROR', failureMessage('AI_PROVIDER_ERROR'), {
      stage,
      provider: this.llm.provider,
      provider_code: 'unexpected',
      provider_type: 'unknown',
    });
  }

  private backoffMs(attempt: number): number {
    const base = this.config.get().AI_RETRY_BASE_MS;
    return Math.min(MAX_BACKOFF_MS, base * 2 ** (attempt - 1));
  }

  private async recordAiResponse(
    job: JobRow,
    stage: AiStage,
    attempt: number,
    exchangeId: number,
    result: LlmResult,
    costUsd: number,
    latencyMs: number,
  ): Promise<void> {
    const usage = result.usage;
    await this.database.db.transaction(async (tx) => {
      await tx.update(aiExchanges).set({ rawResponse: result.content }).where(eq(aiExchanges.id, exchangeId));
      await tx
        .update(jobs)
        .set({
          promptTokens: sql`${jobs.promptTokens} + ${usage.prompt_tokens}`,
          completionTokens: sql`${jobs.completionTokens} + ${usage.completion_tokens}`,
          costUsd: sql`${jobs.costUsd} + ${costUsd}`,
          updatedAt: new Date(),
        })
        .where(eq(jobs.id, job.id));
      await this.events.append(tx, {
        jobId: job.id,
        traceId: job.traceId,
        event: 'ai.response',
        stage,
        attempt,
        status: 'ok',
        model: job.model,
        promptTokens: usage.prompt_tokens,
        completionTokens: usage.completion_tokens,
        costUsd,
        latencyMs,
        payload: { ...withJobMeta(job), exchange_id: exchangeId },
      });
    });
  }

  /**
   * Ошибка AI. Если провайдер сообщил usage (fake-режимы, отдельные API),
   * токены/стоимость попытки учитываются в job и событиях (TZ FR-S1-12).
   */
  private async recordAiFailure(
    job: JobRow,
    stage: AiStage,
    attempt: number,
    exchangeId: number,
    code: StageFailureCode,
    latencyMs: number,
    usage?: LlmUsage,
  ): Promise<void> {
    const c = this.config.get();
    const costUsd = usage
      ? round6(
          (usage.prompt_tokens / 1_000_000) * c.AI_INPUT_PRICE_PER_1M_USD +
            (usage.completion_tokens / 1_000_000) * c.AI_OUTPUT_PRICE_PER_1M_USD,
        )
      : 0;
    await this.database.db.transaction(async (tx) => {
      await tx.update(aiExchanges).set({ errorCode: code }).where(eq(aiExchanges.id, exchangeId));
      if (usage) {
        await tx
          .update(jobs)
          .set({
            promptTokens: sql`${jobs.promptTokens} + ${usage.prompt_tokens}`,
            completionTokens: sql`${jobs.completionTokens} + ${usage.completion_tokens}`,
            costUsd: sql`${jobs.costUsd} + ${costUsd}`,
            updatedAt: new Date(),
          })
          .where(eq(jobs.id, job.id));
      }
      await this.appendEvent(tx, job, {
        event: 'ai.response',
        stage,
        attempt,
        status: 'error',
        errorCode: code,
        latencyMs,
        promptTokens: usage?.prompt_tokens ?? null,
        completionTokens: usage?.completion_tokens ?? null,
        costUsd: usage ? costUsd : null,
        payload: withJobMeta(job, { exchange_id: exchangeId }),
      });
    });
  }

  private async logRetry(
    job: JobRow,
    stage: AiStage,
    attempt: number,
    errorCode: string,
    backoffMs: number,
    issues?: unknown,
  ): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      await this.appendEvent(tx, job, {
        event: 'retry.scheduled',
        stage,
        attempt,
        status: 'scheduled',
        errorCode,
        payload: withJobMeta(job, {
          next_attempt: attempt + 1,
          backoff_ms: backoffMs,
          error_code: errorCode,
          ...(issues ? { issues } : {}),
        }),
      });
    });
  }

  private async touchJob(jobId: string): Promise<void> {
    // Продлевает lease живой обработки; снимок job не меняется.
    await this.database.db.update(jobs).set({ updatedAt: new Date() }).where(eq(jobs.id, jobId));
  }

  private async dailyCostUsd(): Promise<number> {
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    // Sprint 2: общий дневной лимит учитывает job AI, assistant, RAG-чат и эмбеддинги.
    const result = await this.database.pool.query(
      `SELECT (
         COALESCE((SELECT SUM(cost_usd) FROM job_events
                   WHERE created_at >= $1 AND cost_usd IS NOT NULL
                     AND event IN ('ai.response', 'assistant.llm.call')), 0)
         +
         COALESCE((SELECT SUM(cost_usd) FROM rag_document_events
                   WHERE created_at >= $1 AND cost_usd IS NOT NULL
                     AND event IN ('rag.embedding.call', 'rag.search', 'rag.chat.llm.call')), 0)
       )::float8 AS total`,
      [dayStart],
    );
    return Number((result.rows[0] as { total?: unknown } | undefined)?.total ?? 0);
  }

  private async getJob(jobId: string): Promise<JobRow | undefined> {
    const rows = await this.database.db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
    return rows[0];
  }

  // ---------------------------------------------------------------- failure

  private async handleStageFailure(
    job: JobRow,
    error: unknown,
    context?: { stage?: AiStage },
  ): Promise<void> {
    if (error instanceof AbandonStage) return;
    if (error instanceof StageFailure) {
      const details: Record<string, unknown> = error.details ? { ...error.details } : {};
      if (context?.stage !== undefined && details.stage === undefined) {
        details.stage = context.stage;
      }
      await this.failJobById(
        job.id,
        error.code,
        error.message,
        Object.keys(details).length > 0 ? details : undefined,
      );
      return;
    }
    const err = error instanceof Error ? error : new Error(String(error));
    this.log.error({ jobId: job.id, error: err.name }, 'unexpected pipeline error');
    await this.failJobById(job.id, 'WORKER_ERROR', failureMessage('WORKER_ERROR'), {
      type: 'unexpected',
      ...(context?.stage !== undefined ? { stage: context.stage } : {}),
    });
  }

  private async failJobById(
    jobId: string,
    code: StageFailureCode,
    message: string,
    details?: Record<string, unknown>,
  ): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const rows = await tx.select().from(jobs).where(eq(jobs.id, jobId)).for('update');
      const job = rows[0];
      if (!job || job.status !== 'processing') return;
      const now = new Date();
      await tx
        .update(jobs)
        .set({
          status: 'failed',
          errorCode: code,
          errorMessage: message,
          errorDetails: details ?? null,
          finishedAt: now,
          updatedAt: now,
        })
        .where(and(eq(jobs.id, jobId), eq(jobs.status, 'processing')));
      await this.appendEvent(tx, job, {
        event: 'fallback.manual',
        status: 'failed',
        errorCode: code,
        payload: withJobMeta(job, { reason: code, manual_path: 'new_job' }),
      });
      await this.appendEvent(tx, job, {
        event: 'job.status_changed',
        status: 'failed',
        payload: withJobMeta(job, { from: 'processing', to: 'failed', error_code: code }),
      });
      await this.appendEvent(tx, job, {
        event: 'job.failed',
        status: 'failed',
        errorCode: code,
        payload: withJobMeta(job, {
          code,
          message,
          ...(details ? { details } : {}),
        }),
      });
    });
  }

  // ---------------------------------------------------------------- data

  private async loadTemplate(job: JobRow): Promise<{ template: TemplateDto; spec: TemplateSpec }> {
    const rows = await this.database.db.select().from(templates).where(eq(templates.id, job.templateId)).limit(1);
    const row = rows[0];
    if (!row) throw new StageFailure('WORKER_ERROR', 'Шаблон job не найден', { type: 'template_not_found' });
    if (row.profileId !== job.profileId || row.version !== job.templateVersion) {
      throw new StageFailure('WORKER_ERROR', 'Шаблон job не совпадает со снимком версии', {
        type: 'template_snapshot_mismatch',
      });
    }
    const spec = await this.templates.getSpecForVersion(job.profileId, job.templateId, job.templateVersion);
    // Статус версии в неизменяемом снимке мог остаться draft, а шаблон
    // активирован позже (S3); для job-снимка действует статус строки templates.
    return {
      template: this.templates.toDto(row),
      spec: row.status === 'active' ? { ...spec, status: 'active' } : spec,
    };
  }

  private async loadPromptSources(job: JobRow): Promise<PromptSource[]> {
    const refs: PromptVersionRef[] = job.promptVersions;
    const sources: PromptSource[] = [];
    for (const ref of refs) {
      const rows = await this.database.db
        .select({
          promptId: prompts.id,
          kind: prompts.kind,
          name: prompts.name,
          version: promptVersions.version,
          content: promptVersions.content,
        })
        .from(promptVersions)
        .innerJoin(prompts, eq(prompts.id, promptVersions.promptId))
        .where(and(eq(promptVersions.promptId, ref.prompt_id), eq(promptVersions.version, ref.version)))
        .limit(1);
      const row = rows[0];
      if (!row || row.kind !== ref.kind) {
        throw new StageFailure('WORKER_ERROR', 'Версия промпта из снимка job не найдена', {
          type: 'prompt_version_missing',
        });
      }
      sources.push({ kind: ref.kind, prompt_id: ref.prompt_id, version: ref.version, content: row.content });
    }
    return sources;
  }
}


