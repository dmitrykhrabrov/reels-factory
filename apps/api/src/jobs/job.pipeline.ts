import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type {
  AiStage,
  IdeaV1,
  JobIdea,
  JobStatus,
  PromptVersionRef,
  ScriptVariantContent,
  ScriptVariantRepair,
  ScriptVariantRepairSlot,
  StoryboardV1,
  StoryboardV3,
  TemplateDto,
  TemplateSpec,
} from '@reels/contracts';
import { DESIGN_CODE_VERSION, getTextZoneSpec, layoutText } from '@reels/contracts';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import {
  aiExchanges,
  jobArtifacts,
  jobIdeas,
  jobScriptVariants,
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
  type LlmModelResolver,
  type LlmRequest,
  type LlmResult,
  type LlmRoute,
  type LlmUsage,
  type GenerationContext,
} from '../ai/llm.port';
import { llmCostUsdForModel } from '../ai/ai-cost';
import { cacheKeyInputForComplete } from '../ai/ai-cache.policy';
import { AI_CACHE_WRITER, LLM_MODEL_RESOLVER, type AiResponseCacheWriter } from '../ai/llm-routed.client';
import type {
  ComposedPrompt,
  LlmMessage,
  PromptSource,
  ScriptRepairPromptTarget,
} from '../ai/prompt-composer';
import { composePrompt } from '../ai/prompt-composer';
import {
  allIssuesRepairable,
  applyScriptRepairPatch,
  scriptRepairTargets,
  validateIdeaOutput,
  validateScriptRepairPatchOutput,
  validateScriptRevisionContent,
  validateScriptRevisionOutput,
  validateScriptVariantSlots,
  validateScriptVariantsContent,
  validateScriptVariantsOutput,
  type ScriptRepairTarget,
  type ValidationIssue,
  type ValidationResult,
} from '../ai/validation';
import { TemplatesService } from '../templates/templates.service';
import { StoryboardToolsService } from '../media-rag/storyboard-tools.service';
import { withJobMeta } from './job-meta';
import { resolveJobStyleSnapshot } from '../style-profile/style-snapshot';
import { createLogger } from '../observability/logger';

const MAX_BACKOFF_MS = 60_000;

type StageFailureCode = string;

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

interface ScriptRepairTracker {
  byOrdinal: Map<number, ScriptVariantRepair>;
}

interface ScriptRepairStageOptions {
  revision: boolean;
  variantCount: number;
  template: TemplateDto;
  spec?: TemplateSpec;
  prompts: PromptSource[];
  idea?: JobIdea;
  revisionInput?: { prompt: string; base: ScriptVariantContent };
  tracker: ScriptRepairTracker;
  validateContents: (variants: ScriptVariantContent[]) => ValidationResult<ScriptVariantContent[]>;
}

interface RepairMetaAccumulator {
  rounds: number;
  slots: Map<string, { variant_ordinal: number; slot_id: string; issues: Set<string> }>;
  issues: Set<string>;
}

function slotRoleForRepair(spec: TemplateSpec | undefined, slotId: string): string {
  for (const scene of spec?.composition?.scenes ?? []) {
    for (const text of scene.text) {
      if (text.slot_id === slotId) return text.role;
    }
  }
  return 'unknown';
}

function slotMaxCharsForRepair(template: TemplateDto, spec: TemplateSpec | undefined, slotId: string): number | undefined {
  const specSlot = spec?.slots.find((slot) => slot.id === slotId);
  if (specSlot?.maxChars !== undefined) return specSlot.maxChars;
  return template.slots.find((slot) => slot.id === slotId)?.maxChars;
}

function slotRepairCapacity(
  spec: TemplateSpec | undefined,
  slotId: string,
  content: string,
): {
  maxLines?: number;
  fontSizeLowerBoundPx?: number;
  zoneHeightPx?: number;
  actualLines?: number;
  actualFontSizePx?: number;
} {
  if (!spec?.composition || !spec.composition_type) return {};
  for (const scene of spec.composition.scenes) {
    const textSlot = scene.text.find((item) => item.slot_id === slotId);
    if (!textSlot) continue;
    const version = spec.design_code_version ?? DESIGN_CODE_VERSION;
    const zone = getTextZoneSpec(textSlot.role, version, spec.composition_type);
    if (!zone) return {};
    const maxLines = Math.min(zone.maxLines, textSlot.max_lines ?? zone.maxLines);
    const layout = layoutText({
      text: content,
      role: textSlot.role,
      fontFamily: spec.fonts?.[0] ?? 'DejaVu Sans',
      maxLines,
      plate: scene.background.type === 'media',
      designCodeVersion: version,
      compositionType: spec.composition_type,
    });
    return {
      maxLines,
      fontSizeLowerBoundPx: zone.fontSizeLowerBoundPx,
      zoneHeightPx: zone.height,
      actualLines: layout.lines.length,
      actualFontSizePx: layout.fontSizePx,
    };
  }
  return {};
}

function repairPromptTargets(
  targets: ReadonlyArray<ScriptRepairTarget>,
  variants: ReadonlyArray<ScriptVariantContent>,
  template: TemplateDto,
  spec: TemplateSpec | undefined,
): ScriptRepairPromptTarget[] {
  return targets.map((target) => {
    const content =
      variants[target.variant_ordinal - 1]?.slots.find((slot) => slot.slot_id === target.slot_id)?.content ?? '';
    const maxChars = slotMaxCharsForRepair(template, spec, target.slot_id);
    return {
      variant_ordinal: target.variant_ordinal,
      slot_id: target.slot_id,
      role: slotRoleForRepair(spec, target.slot_id),
      ...(maxChars !== undefined ? { maxChars } : {}),
      ...slotRepairCapacity(spec, target.slot_id, content),
      content,
      issues: target.issues.map((issue) => ({
        ...(issue.code !== undefined ? { code: issue.code } : {}),
        message: issue.message,
      })),
    };
  });
}

function accumulateRepairMeta(
  accumulator: Map<number, RepairMetaAccumulator>,
  targets: ReadonlyArray<ScriptRepairTarget>,
  round: number,
): void {
  for (const target of targets) {
    const existing =
      accumulator.get(target.variant_ordinal) ??
      ({ rounds: 0, slots: new Map(), issues: new Set<string>() } satisfies RepairMetaAccumulator);
    existing.rounds = Math.max(existing.rounds, round);
    for (const issue of target.issues) {
      const code = issue.code ?? 'TEXT_OVERFLOW';
      existing.issues.add(code);
      const key = `${target.variant_ordinal}:${target.slot_id}`;
      const slot = existing.slots.get(key) ?? {
        variant_ordinal: target.variant_ordinal,
        slot_id: target.slot_id,
        issues: new Set<string>(),
      };
      slot.issues.add(code);
      existing.slots.set(key, slot);
    }
    accumulator.set(target.variant_ordinal, existing);
  }
}

function finalizeRepairMeta(accumulator: Map<number, RepairMetaAccumulator>): Map<number, ScriptVariantRepair> {
  const result = new Map<number, ScriptVariantRepair>();
  for (const [ordinal, entry] of accumulator) {
    if (entry.slots.size === 0) continue;
    const slots: ScriptVariantRepairSlot[] = [...entry.slots.values()]
      .map((slot) => ({
        variant_ordinal: slot.variant_ordinal,
        slot_id: slot.slot_id,
        issues: [...slot.issues].sort(),
      }))
      .sort((a, b) => a.slot_id.localeCompare(b.slot_id));
    result.set(ordinal, { rounds: entry.rounds, slots, issues: [...entry.issues].sort() });
  }
  return result;
}

/** Безопасные issues для API/событий: только path/message (без internal repair-метаданных). */
function publicIssues(issues: ReadonlyArray<ValidationIssue>): Array<{ path: string; message: string }> {
  return issues.slice(0, 10).map((issue) => ({ path: issue.path, message: issue.message }));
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
  model?: string,
): Record<string, unknown> {
  const details: Record<string, unknown> = {
    stage,
    attempt,
    provider,
    provider_code: 'unexpected',
    provider_type: 'unknown',
    // Day 34 (FR-D34-28): фактическая модель вызова в безопасных деталях.
    ...(model ? { model } : {}),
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
    @Inject(AI_CACHE_WRITER) private readonly cacheWriter: AiResponseCacheWriter,
    @Inject(LLM_MODEL_RESOLVER) private readonly modelResolver: LlmModelResolver,
    private readonly storyboardTools: StoryboardToolsService,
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
      /** Day 34 (FR-D34-04): фактическая модель вызова; по умолчанию — снимок job.model. */
      model?: string | null;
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
      model: data.model ?? job.model,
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
        const hasStoryboard = artifacts.some((a) => a.stage === 'storyboard');

        if (job.selectedScriptVariantId) {
          // F-08 mapping: выбор сценария уже сделан; backend собирает storyboard
          // без LLM. Если storyboard уже есть — доводим job до succeeded.
          if (hasStoryboard) {
            if (job.status === 'processing') {
              const now = new Date();
              await tx
                .update(jobs)
                .set({ status: 'succeeded', finishedAt: now, updatedAt: now })
                .where(and(eq(jobs.id, jobId), eq(jobs.status, 'processing')));
              await this.appendEvent(tx, job, {
                event: 'job.status_changed',
                status: 'succeeded',
                payload: withJobMeta(job, { from: 'processing', to: 'succeeded' }),
              });
              await this.appendEvent(tx, job, { event: 'job.succeeded', status: 'succeeded', payload: withJobMeta(job) });
            }
            return null;
          }
          if (job.status !== 'processing' && job.status !== 'queued') return null;
          // select-script ставит processing; recovery после падения worker — queued.
          const nowClaim = new Date();
          const claimedRows = await tx
            .update(jobs)
            .set({
              status: 'processing',
              startedAt: job.startedAt ?? nowClaim,
              updatedAt: nowClaim,
            })
            .where(and(eq(jobs.id, jobId), eq(jobs.status, job.status)))
            .returning();
          const claimedJob = claimedRows[0];
          if (!claimedJob) return null;
          if (job.status === 'queued') {
            await this.appendEvent(tx, claimedJob, {
              event: 'job.status_changed',
              status: 'processing',
              payload: withJobMeta(claimedJob, { from: 'queued', to: 'processing' }),
            });
          }
          return { job: claimedJob, queueWaitMs: Math.max(0, nowClaim.getTime() - job.queuedAt.getTime()) };
        }

        // F-08: генерация 2 slot-ready-вариантов сценария.
        const variants = await tx
          .select({ id: jobScriptVariants.id })
          .from(jobScriptVariants)
          .where(eq(jobScriptVariants.jobId, jobId))
          .limit(1);
        if (variants[0]) {
          // Варианты уже сохранены: идемпотентно фиксируем awaiting_script.
          if (job.status === 'processing') {
            const now = new Date();
            await tx
              .update(jobs)
              .set({ status: 'awaiting_script', updatedAt: now })
              .where(and(eq(jobs.id, jobId), eq(jobs.status, 'processing')));
            await this.appendEvent(tx, job, {
              event: 'job.status_changed',
              status: 'awaiting_script',
              payload: withJobMeta(job, { from: 'processing', to: 'awaiting_script' }),
            });
          }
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
        style: resolveJobStyleSnapshot(job),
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
      if (job.selectedScriptVariantId) {
        failedStage = 'storyboard';
        if (spec.storyboard_mode === 'llm_tools') {
          // ADR-025 (D-1.1=A): новый путь — LLM-storyboard с tool-поиском.
          await this.generateStoryboardWithTools(job, template, spec);
          return;
        }
        // F-08 (история S3.5/старые job): backend mapping в слоты, без LLM.
        await this.mapSelectedScript(job, template, spec);
        return;
      }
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
      const existingVariants = await this.database.db
        .select({ id: jobScriptVariants.id })
        .from(jobScriptVariants)
        .where(eq(jobScriptVariants.jobId, job.id))
        .limit(1);

      let variants: ScriptVariantContent[] = [];
      let repairByOrdinal = new Map<number, ScriptVariantRepair>();
      if (!existingVariants[0]) {
        failedStage = 'script';
        const composed = composePrompt({
          stage: 'script',
          prompts: sources,
          template,
          spec,
          input: job.input,
          settings: job.settings,
          style: resolveJobStyleSnapshot(job),
          idea,
        });
        const context: GenerationContext = { template, input: job.input, settings: job.settings, idea };
        const tracker: ScriptRepairTracker = { byOrdinal: new Map() };
        variants = await this.generateStage<ScriptVariantContent[]>(
          job,
          'script',
          composed,
          context,
          claimed.queueWaitMs,
          (raw) => validateScriptVariantsOutput(raw, template, spec),
          {
            scriptRepair: {
              revision: false,
              variantCount: 2,
              template,
              spec,
              prompts: sources,
              idea,
              tracker,
              validateContents: (contents) => validateScriptVariantsContent(contents, template, spec),
            },
          },
        );
        repairByOrdinal = tracker.byOrdinal;
      }
      await this.saveGeneratedScriptVariants(job, variants, repairByOrdinal);
    } catch (error) {
      await this.handleStageFailure(job, error, { stage: failedStage });
    }
  }

  /** F-08: сохраняет 2 варианта и переводит processing → awaiting_script (идемпотентно). */
  private async saveGeneratedScriptVariants(
    job: JobRow,
    variants: ScriptVariantContent[],
    repairByOrdinal: ReadonlyMap<number, ScriptVariantRepair> = new Map(),
  ): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const rows = await tx.select().from(jobs).where(eq(jobs.id, job.id)).for('update');
      const current = rows[0];
      if (!current || current.status !== 'processing') return;
      const existing = await tx
        .select({ id: jobScriptVariants.id })
        .from(jobScriptVariants)
        .where(eq(jobScriptVariants.jobId, job.id))
        .limit(1);
      let created = false;
      if (!existing[0]) {
        if (variants.length === 0) return;
        await tx.insert(jobScriptVariants).values(
          variants.map((variant, index) => ({
            jobId: job.id,
            version: 1,
            ordinal: index + 1,
            parentId: null,
            source: 'generation' as const,
            prompt: null,
            content: variant,
            repair: repairByOrdinal.get(index + 1) ?? null,
            status: 'active' as const,
            createdBy: job.createdBy,
          })),
        );
        created = true;
      }
      const now = new Date();
      await tx
        .update(jobs)
        .set({ status: 'awaiting_script', updatedAt: now })
        .where(and(eq(jobs.id, job.id), eq(jobs.status, 'processing')));
      if (created) {
        const savedVariants = await tx
          .select({ id: jobScriptVariants.id, ordinal: jobScriptVariants.ordinal, version: jobScriptVariants.version })
          .from(jobScriptVariants)
          .where(eq(jobScriptVariants.jobId, job.id));
        await this.appendEvent(tx, current, {
          event: 'script.generated',
          stage: 'script',
          status: 'awaiting_script',
          payload: withJobMeta(current, {
            variants: savedVariants.map((variant) => ({
              variant_id: variant.id,
              ordinal: variant.ordinal,
              version: variant.version,
            })),
            ...(repairByOrdinal.size > 0
              ? {
                  repair: [...repairByOrdinal.entries()].map(([ordinal, meta]) => ({
                    ordinal,
                    rounds: meta.rounds,
                    slots: meta.slots,
                    issues: meta.issues,
                  })),
                }
              : {}),
          }),
        });
      }
      await this.appendEvent(tx, current, {
        event: 'job.status_changed',
        status: 'awaiting_script',
        payload: withJobMeta(current, { from: 'processing', to: 'awaiting_script' }),
      });
    });
  }

  /**
   * F-08: backend mapping выбранного slot-ready-варианта в storyboard.v2.
   * Отдельный LLM-storyboard не вызывается: сцены/тайминги/фон/медиа берутся
   * из замороженного шаблона. Ошибка слотов — failed с issues.
   */
  private async mapSelectedScript(job: JobRow, template: TemplateDto, spec: TemplateSpec): Promise<void> {
    const variantId = job.selectedScriptVariantId;
    if (!variantId) return;
    const rows = await this.database.db
      .select()
      .from(jobScriptVariants)
      .where(and(eq(jobScriptVariants.id, variantId), eq(jobScriptVariants.jobId, job.id)))
      .limit(1);
    const variant = rows[0];
    if (!variant) {
      throw new StageFailure('WORKER_ERROR', 'Выбранный вариант сценария не найден', {
        type: 'script_variant_not_found',
      });
    }
    const validation = validateScriptVariantSlots(variant.content.slots ?? [], template, spec);
    if (!validation.ok) {
      throw new StageFailure('AI_INVALID_OUTPUT', 'Выбранный вариант сценария не прошёл проверку слотов', {
        stage: 'storyboard',
        attempt: 1,
        issues: publicIssues(validation.issues),
      });
    }
    await this.saveStoryboardAndFinalize(job, validation.value);
  }

  /**
   * ADR-025: storyboard.v3 с tool-поиском для новых job (D-1.1=A). Модель сама
   * вызывает 4 read-only search-tool; backend валидирует и сохраняет снимок.
   * Backend-mapping для нового пути не вызывается.
   */
  private async generateStoryboardWithTools(job: JobRow, template: TemplateDto, spec: TemplateSpec): Promise<void> {
    const variantId = job.selectedScriptVariantId;
    if (!variantId) throw new StageFailure('STORYBOARD_INVALID', 'Не выбран вариант сценария для storyboard');
    const rows = await this.database.db
      .select()
      .from(jobScriptVariants)
      .where(and(eq(jobScriptVariants.id, variantId), eq(jobScriptVariants.jobId, job.id)))
      .limit(1);
    const variant = rows[0];
    if (!variant) {
      throw new StageFailure('WORKER_ERROR', 'Выбранный вариант сценария не найден', {
        type: 'script_variant_not_found',
      });
    }
    const sources = await this.loadPromptSources(job);
    const result = await this.storyboardTools.generate({
      jobId: job.id,
      traceId: job.traceId,
      profileId: job.profileId,
      template,
      spec,
      script: variant.content,
      input: job.input,
      settings: job.settings,
      prompts: sources,
      jobModel: job.model,
      // fix-24 §3.6: фактический снимок стиля job → [STYLE] в storyboard.v3 tools.
      styleSnapshot: resolveJobStyleSnapshot(job),
    });
    if (!result.ok) {
      throw new StageFailure(result.code, result.message, result.details);
    }
    await this.saveStoryboardV3AndFinalize(job, result.storyboard);
  }

  private async saveStoryboardV3AndFinalize(job: JobRow, storyboard: StoryboardV3): Promise<void> {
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
          schemaVersion: 'v3',
          payload: storyboard,
        });
      }
      await tx
        .update(jobs)
        .set({ status: 'succeeded', finishedAt: now, updatedAt: now, storyboardEngine: 'llm_tools' })
        .where(and(eq(jobs.id, job.id), eq(jobs.status, 'processing')));
      await this.appendEvent(tx, current, {
        event: 'job.status_changed',
        status: 'succeeded',
        payload: withJobMeta(current, {
          from: 'processing',
          to: 'succeeded',
          storyboard_engine: 'llm_tools',
          storyboard_schema: 'storyboard.v3',
        }),
      });
      await this.appendEvent(tx, current, {
        event: 'job.succeeded',
        status: 'succeeded',
        payload: withJobMeta(current, { storyboard_engine: 'llm_tools', storyboard_schema: 'storyboard.v3' }),
      });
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
          // F-08: storyboard.v2 — backend-контракт слотов.
          schemaVersion: 'v2',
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

  /**
   * F-08: ревизия slot-ready-варианта промптом (script.v3). Job остаётся в
   * awaiting_script; при исчерпании попыток/ошибке job переводится в failed.
   * Возвращает результат для HTTP-слоя (без StageFailure наружу).
   */
  async generateScriptRevision(input: {
    job: JobRow;
    template: TemplateDto;
    spec: TemplateSpec;
    idea: JobIdea;
    baseContent: ScriptVariantContent;
    prompt: string;
  }): Promise<
    | { ok: true; content: ScriptVariantContent; repair: ScriptVariantRepair | null }
    | { ok: false; code: string; message: string; details?: Record<string, unknown> }
  > {
    try {
      const sources = await this.loadPromptSources(input.job);
      const composed = composePrompt({
        stage: 'script',
        prompts: sources,
        template: input.template,
        spec: input.spec,
        input: input.job.input,
        settings: input.job.settings,
        style: resolveJobStyleSnapshot(input.job),
        idea: input.idea,
        revision: { prompt: input.prompt, base: input.baseContent },
      });
      const context: GenerationContext = {
        template: input.template,
        input: input.job.input,
        settings: input.job.settings,
        idea: input.idea,
        scriptVariant: input.baseContent,
        revisionPrompt: input.prompt,
      };
      const tracker: ScriptRepairTracker = { byOrdinal: new Map() };
      const content = await this.generateStage<ScriptVariantContent>(
        input.job,
        'script',
        composed,
        context,
        null,
        (raw) => validateScriptRevisionOutput(raw, input.template, input.spec),
        {
          allowedStatuses: ['awaiting_script'],
          scriptRepair: {
            revision: true,
            variantCount: 1,
            template: input.template,
            spec: input.spec,
            prompts: sources,
            idea: input.idea,
            revisionInput: { prompt: input.prompt, base: input.baseContent },
            tracker,
            validateContents: (contents) => {
              if (!contents[0]) {
                return {
                  ok: false,
                  code: 'AI_INVALID_OUTPUT',
                  message: 'Пустой вариант ревизии',
                  issues: [],
                };
              }
              const checked = validateScriptRevisionContent(contents[0], input.template, input.spec);
              return checked.ok ? { ok: true, value: [checked.value] } : checked;
            },
          },
        },
      );
      return { ok: true, content, repair: tracker.byOrdinal.get(1) ?? null };
    } catch (error) {
      if (error instanceof AbandonStage) {
        return { ok: false, code: 'JOB_STATE_CONFLICT', message: 'Job уже не в статусе awaiting_script' };
      }
      await this.handleStageFailure(input.job, error, { stage: 'script' });
      if (error instanceof StageFailure) {
        return {
          ok: false,
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        };
      }
      return { ok: false, code: 'WORKER_ERROR', message: failureMessage('WORKER_ERROR') };
    }
  }

  // ---------------------------------------------------------------- generation

  private async generateStage<T>(
    job: JobRow,
    stage: AiStage,
    prompt: ComposedPrompt,
    context: GenerationContext,
    queueWaitMs: number | null,
    validate: (raw: string) => ValidationResult<T>,
    options?: { allowedStatuses?: JobStatus[]; scriptRepair?: ScriptRepairStageOptions },
  ): Promise<T> {
    const c = this.config.get();
    const allowedStatuses = options?.allowedStatuses ?? ['processing'];
    const scriptRepair = options?.scriptRepair;
    // Day 34 (FR-D34-03/07): route модели стадии: idea → cheap (flash), script/repair/ревизия → primary (pro).
    const llmRoute: LlmRoute = stage === 'idea' ? 'cheap' : 'primary';
    const actualModel = this.modelResolver.resolveModel(llmRoute);
    // Ревизия/repair стадии script меняют схему (script.v3/script.repair.v1), но
    // маршрут остаётся primary — фактическая модель от схемы не зависит.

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
    let currentPrompt = prompt;
    let currentContext = context;
    let repairState: {
      variants: ScriptVariantContent[];
      targets: ScriptRepairTarget[];
      round: number;
    } | null = null;
    let repairRound = 0;
    let lastContentIssues: ValidationIssue[] = [];
    const repairMetaAccumulator = new Map<number, RepairMetaAccumulator>();

    const buildRepairPrompt = (
      variants: ScriptVariantContent[],
      targets: ScriptRepairTarget[],
      round: number,
    ): { prompt: ComposedPrompt; context: GenerationContext } => {
      if (!scriptRepair) throw new Error('scriptRepair options отсутствуют');
      const promptTargets = repairPromptTargets(targets, variants, scriptRepair.template, scriptRepair.spec);
      const repairPrompt = composePrompt({
        stage: 'script',
        prompts: scriptRepair.prompts,
        template: scriptRepair.template,
        ...(scriptRepair.spec !== undefined ? { spec: scriptRepair.spec } : {}),
        input: job.input,
        settings: job.settings,
        style: resolveJobStyleSnapshot(job),
        ...(scriptRepair.idea !== undefined ? { idea: scriptRepair.idea } : {}),
        ...(scriptRepair.revisionInput !== undefined ? { revision: scriptRepair.revisionInput } : {}),
        repair: {
          revision: scriptRepair.revision,
          round,
          variants,
          targets: promptTargets,
        },
      });
      const repairContext: GenerationContext = {
        ...context,
        ...(scriptRepair.revision ? { scriptVariant: variants[0] } : {}),
        repair: {
          round,
          revision: scriptRepair.revision,
          targets: promptTargets,
          variants,
        },
      };
      return { prompt: repairPrompt, context: repairContext };
    };

    let validationIssuesCache: ValidationIssue[] = [];

    for (let attempt = 1; attempt <= c.AI_MAX_ATTEMPTS; attempt++) {
      const fresh = await this.getJob(job.id);
      if (!fresh || !allowedStatuses.includes(fresh.status)) {
        throw new AbandonStage('job уже не в допустимом статусе стадии');
      }

      // Лимиты проверяются до каждого вызова (включая retry/repair).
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
      const purpose = repairState
        ? 'repair'
        : stage === 'script' && scriptRepair
          ? scriptRepair.revision
            ? 'revision'
            : 'generation'
          : null;
      const activeRepairRound = repairState?.round ?? null;
      const messages = appendFeedback(currentPrompt.messages, feedback);
      const promptText = renderPrompt(messages);
      const promptSha = createHash('sha256').update(promptText).digest('hex');
      const exchangeRows = await this.database.db
        .insert(aiExchanges)
        .values({
          jobId: job.id,
          traceId: job.traceId,
          stage,
          attempt,
          // Day 34 (FR-D34-04): ai_exchanges.model — фактическая модель вызова.
          model: actualModel,
          prompt: promptText,
          ...(purpose !== null ? { purpose } : {}),
          ...(activeRepairRound !== null ? { repairRound: activeRepairRound } : {}),
        })
        .returning({ id: aiExchanges.id });
      const exchangeId = exchangeRows[0]!.id;

      await this.database.db.transaction(async (tx) => {
        await this.appendEvent(tx, job, {
          event: 'ai.request',
          stage,
          attempt,
          status: 'requested',
          model: actualModel,
          payload: withJobMeta(job, {
            schema: currentPrompt.schemaName,
            temperature: currentPrompt.temperature,
            exchange_id: exchangeId,
            prompt_sha256: promptSha,
            ...(purpose !== null ? { purpose } : {}),
            ...(activeRepairRound !== null ? { repair_round: activeRepairRound } : {}),
          }),
        });
      });

      const controller = new AbortController();
      const startedAt = Date.now();
      const request: LlmRequest = {
        stage,
        attempt,
        messages,
        temperature: currentPrompt.temperature,
        maxTokens: c.AI_MAX_OUTPUT_TOKENS,
        schemaName: currentPrompt.schemaName,
        context: currentContext,
        signal: controller.signal,
        route: llmRoute,
      };
      let result: LlmResult;
      try {
        result = await withTimeout(this.llm.complete(request), c.AI_STAGE_TIMEOUT_MS, controller);
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        const isTimeout = error instanceof LlmTimeoutError || controller.signal.aborted;
        const code: StageFailureCode = isTimeout ? 'AI_TIMEOUT' : 'AI_PROVIDER_ERROR';
        const failedUsage = error instanceof LlmProviderError ? error.usage : undefined;
        await this.recordAiFailure(job, stage, attempt, exchangeId, code, latencyMs, failedUsage, {
          purpose,
          repairRound: activeRepairRound,
          model: actualModel,
        });
        if (attempt < c.AI_MAX_ATTEMPTS) {
          const backoffMs = this.backoffMs(attempt);
          await this.logRetry(job, stage, attempt, code, backoffMs);
          await sleep(backoffMs);
          continue;
        }
        const details: Record<string, unknown> = isTimeout
          ? { stage, attempt, timeout_ms: c.AI_STAGE_TIMEOUT_MS, type: 'stage_timeout' }
          : providerErrorDetails(error, this.llm.provider, stage, attempt, actualModel);
        throw new StageFailure(code, failureMessage(code), details);
      }

      const latencyMs = Date.now() - startedAt;
      if (result.cacheHit) {
        // Day 34 (FR-D34-13): hit — провайдер не вызывался; ai.response НЕ пишется,
        // пишется ai.cache.hit с cost_usd=0; jobs.cost_usd/tokens не растут.
        await this.recordAiCacheHit(job, stage, attempt, exchangeId, result, latencyMs, {
          purpose,
          repairRound: activeRepairRound,
        });
      } else {
        const callModel = result.model ?? actualModel;
        // Day 34 (FR-D34-05): стоимость — по цене фактической модели.
        const costUsd = llmCostUsdForModel(c, callModel, result.usage);
        await this.recordAiResponse(job, stage, attempt, exchangeId, result, costUsd, latencyMs, {
          purpose,
          repairRound: activeRepairRound,
          model: callModel,
        });
      }

      let validation: ValidationResult<T>;
      let appliedRound: { round: number; targets: ScriptRepairTarget[] } | null = null;
      let nextRepair: { variants: ScriptVariantContent[]; targets: ScriptRepairTarget[] } | null = null;
      let mergedFailureIssues: ValidationIssue[] | null = null;

      if (repairState && scriptRepair) {
        const patch = validateScriptRepairPatchOutput(result.content, repairState.targets, {
          revision: scriptRepair.revision,
          variantCount: scriptRepair.variantCount,
        });
        if (!patch.ok) {
          validation = {
            ok: false,
            code: 'AI_INVALID_OUTPUT',
            message: patch.message,
            issues: patch.issues,
          };
        } else {
          const merged = applyScriptRepairPatch(repairState.variants, patch.value);
          const mergedValidation = scriptRepair.validateContents(merged);
          accumulateRepairMeta(repairMetaAccumulator, repairState.targets, repairState.round);
          appliedRound = { round: repairState.round, targets: repairState.targets };
          if (mergedValidation.ok) {
            validation = {
              ok: true,
              value: (scriptRepair.revision ? merged[0] : merged) as unknown as T,
            };
          } else {
            mergedFailureIssues = mergedValidation.issues;
            validation = {
              ok: false,
              code: 'AI_INVALID_OUTPUT',
              message: mergedValidation.message,
              issues: mergedValidation.issues,
              ...(mergedValidation.repairable ? { repairable: { variants: merged } } : {}),
            };
            if (allIssuesRepairable(mergedValidation.issues)) {
              nextRepair = {
                variants: merged,
                targets: scriptRepairTargets(mergedValidation.issues),
              };
            }
          }
        }
      } else {
        validation = validate(result.content);
      }

      if (!validation.ok) {
        const contentIssues = mergedFailureIssues ?? (repairState ? validationIssuesCache : validation.issues);
        if (!repairState || mergedFailureIssues) {
          lastContentIssues = contentIssues;
          validationIssuesCache = contentIssues;
        }
      }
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
            ...(purpose !== null ? { purpose } : {}),
            ...(activeRepairRound !== null ? { repair_round: activeRepairRound } : {}),
            ...(validation.ok ? {} : { issues: publicIssues(validation.issues) }),
          }),
        });
        if (appliedRound) {
          const variantOrdinals = [...new Set(appliedRound.targets.map((target) => target.variant_ordinal))].sort();
          const slotIds = [...new Set(appliedRound.targets.map((target) => target.slot_id))].sort();
          const issueCodes = [
            ...new Set(
              appliedRound.targets.flatMap((target) =>
                target.issues.map((issue) => issue.code ?? 'TEXT_OVERFLOW'),
              ),
            ),
          ].sort();
          await this.appendEvent(tx, job, {
            event: 'script.repair.applied',
            stage: 'script',
            attempt,
            status: 'applied',
            payload: withJobMeta(job, {
              round: appliedRound.round,
              variant_ordinals: variantOrdinals,
              slot_ids: slotIds,
              issue_codes: issueCodes,
              repairs: appliedRound.targets.map((target) => ({
                variant_ordinal: target.variant_ordinal,
                slot_id: target.slot_id,
                issue_codes: [...new Set(target.issues.map((issue) => issue.code ?? 'TEXT_OVERFLOW'))].sort(),
              })),
            }),
          });
        }
      });

      if (validation.ok) {
        // Day 34 (FR-D34-11/12): запись кэша — только после валидного ответа.
        if (!result.cacheHit) {
          await this.cacheWriter
            .storeCacheResponse({
              keyInput: cacheKeyInputForComplete(
                this.llm.provider,
                result.model ?? actualModel,
                {
                  temperature: request.temperature,
                  maxTokens: request.maxTokens,
                  schemaName: request.schemaName,
                  messages,
                },
              ),
              stage,
              content: result.content,
              usage: result.usage,
              toolCalls: [],
              finishReason: null,
            })
            .catch(() => undefined);
        }
        if (scriptRepair) {
          for (const [ordinal, meta] of finalizeRepairMeta(repairMetaAccumulator)) {
            scriptRepair.tracker.byOrdinal.set(ordinal, meta);
          }
        }
        return validation.value;
      }

      feedback = validation.issues
        .slice(0, 10)
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join('; ');

      if (scriptRepair) {
        // F-18/A: repair — только проблемные content-слоты; после лимита
        // (1 initial + до 2 repair, всего ≤ AI_MAX_ATTEMPTS) — явная ошибка.
        if (repairState && !appliedRound) {
          // Раунд не применился (JSON/схема/лишние слоты): лимит расходуется,
          // частичного применения нет; следующий attempt повторяет тот же repair.
          if (attempt < c.AI_MAX_ATTEMPTS) {
            const backoffMs = this.backoffMs(attempt);
            await this.logRetry(job, stage, attempt, 'AI_INVALID_OUTPUT', backoffMs, publicIssues(validation.issues));
            await sleep(backoffMs);
            continue;
          }
        } else if (nextRepair && attempt < c.AI_MAX_ATTEMPTS && repairRound < 2) {
          repairRound += 1;
          repairState = {
            variants: nextRepair.variants,
            targets: nextRepair.targets,
            round: repairRound,
          };
          const built = buildRepairPrompt(repairState.variants, repairState.targets, repairState.round);
          currentPrompt = built.prompt;
          currentContext = built.context;
          feedback = null;
          const backoffMs = this.backoffMs(attempt);
          await this.logRetry(job, stage, attempt, 'AI_INVALID_OUTPUT', backoffMs, publicIssues(validation.issues));
          await sleep(backoffMs);
          continue;
        } else if (!repairState && validation.repairable && attempt < c.AI_MAX_ATTEMPTS && repairRound < 2) {
          const targets = scriptRepairTargets(validation.issues);
          if (targets.length > 0) {
            repairRound += 1;
            repairState = {
              variants: validation.repairable.variants,
              targets,
              round: repairRound,
            };
            const built = buildRepairPrompt(repairState.variants, repairState.targets, repairState.round);
            currentPrompt = built.prompt;
            currentContext = built.context;
            feedback = null;
            const backoffMs = this.backoffMs(attempt);
            await this.logRetry(job, stage, attempt, 'AI_INVALID_OUTPUT', backoffMs, publicIssues(validation.issues));
            await sleep(backoffMs);
            continue;
          }
        } else if (validation.repairable && (attempt >= c.AI_MAX_ATTEMPTS || repairRound >= 2)) {
          // После лимита: явная ошибка с issues TEXT_OVERFLOW, без draft/ready.
        } else if (!validation.repairable && !repairState) {
          // JSON/схема/структура — существующий retry/fail полного промпта.
          if (attempt < c.AI_MAX_ATTEMPTS) {
            const backoffMs = this.backoffMs(attempt);
            await this.logRetry(job, stage, attempt, 'AI_INVALID_OUTPUT', backoffMs, publicIssues(validation.issues));
            await sleep(backoffMs);
            continue;
          }
        }
        const finalIssues = [...validation.issues, ...lastContentIssues]
          .filter(
            (issue, index, all) =>
              all.findIndex(
                (candidate) =>
                  candidate.path === issue.path &&
                  candidate.message === issue.message &&
                  candidate.code === issue.code,
              ) === index,
          )
          .slice(0, 10);
        throw new StageFailure('AI_INVALID_OUTPUT', failureMessage('AI_INVALID_OUTPUT'), {
          stage,
          attempt,
          issues: publicIssues(finalIssues),
          ...(repairRound > 0 ? { repair_rounds: repairRound } : {}),
        });
      }

      if (attempt < c.AI_MAX_ATTEMPTS) {
        const backoffMs = this.backoffMs(attempt);
        await this.logRetry(job, stage, attempt, 'AI_INVALID_OUTPUT', backoffMs, publicIssues(validation.issues));
        await sleep(backoffMs);
        continue;
      }
      throw new StageFailure('AI_INVALID_OUTPUT', failureMessage('AI_INVALID_OUTPUT'), {
        stage,
        attempt,
        issues: publicIssues(validation.issues),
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
    meta?: { purpose?: string | null; repairRound?: number | null; model?: string | null },
  ): Promise<void> {
    const usage = result.usage;
    // Day 34 (FR-D34-04): фактическая модель вызова в событии/payload; jobs.model не меняется.
    const callModel = meta?.model ?? result.model ?? job.model;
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
        model: callModel,
        promptTokens: usage.prompt_tokens,
        completionTokens: usage.completion_tokens,
        costUsd,
        latencyMs,
        payload: {
          ...withJobMeta(job),
          model: callModel,
          exchange_id: exchangeId,
          ...(meta?.purpose ? { purpose: meta.purpose } : {}),
          ...(meta?.repairRound ? { repair_round: meta.repairRound } : {}),
        },
      });
    });
  }

  /**
   * Day 34 (FR-D34-13): hit кэша — провайдер не вызывался; ai.response не
   * пишется, пишется ai.cache.hit (cost_usd=0), jobs.cost_usd/tokens не растут.
   */
  private async recordAiCacheHit(
    job: JobRow,
    stage: AiStage,
    attempt: number,
    exchangeId: number,
    result: LlmResult,
    latencyMs: number,
    meta?: { purpose?: string | null; repairRound?: number | null },
  ): Promise<void> {
    const callModel = result.model ?? job.model;
    const cacheKey = result.cacheKey ?? '';
    await this.database.db.transaction(async (tx) => {
      // ai_exchanges: ответ из кэша помечаем явно; стоимость/токены не прибавляются.
      await tx.update(aiExchanges).set({ rawResponse: result.content }).where(eq(aiExchanges.id, exchangeId));
      await this.appendEvent(tx, job, {
        event: 'ai.cache.hit',
        stage,
        attempt,
        status: 'ok',
        model: callModel,
        costUsd: 0,
        latencyMs,
        payload: withJobMeta(job, {
          cached: true,
          cache_key: cacheKey,
          original_model: callModel,
          original_latency_ms: result.originalLatencyMs ?? null,
          exchange_id: exchangeId,
          ...(meta?.purpose ? { purpose: meta.purpose } : {}),
          ...(meta?.repairRound ? { repair_round: meta.repairRound } : {}),
        }),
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
    meta?: { purpose?: string | null; repairRound?: number | null; model?: string | null },
  ): Promise<void> {
    const c = this.config.get();
    const callModel = meta?.model ?? job.model;
    const costUsd = usage ? llmCostUsdForModel(c, callModel, usage) : 0;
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
        model: callModel,
        latencyMs,
        promptTokens: usage?.prompt_tokens ?? null,
        completionTokens: usage?.completion_tokens ?? null,
        costUsd: usage ? costUsd : null,
        payload: withJobMeta(job, {
          model: callModel,
          exchange_id: exchangeId,
          ...(meta?.purpose ? { purpose: meta.purpose } : {}),
          ...(meta?.repairRound ? { repair_round: meta.repairRound } : {}),
        }),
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
                     AND event IN ('ai.response', 'assistant.llm.call', 'style_profile.llm.call')), 0)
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
      // F-08: ошибка возможна и в awaiting_script (ревизия сценария/выбор варианта).
      if (!job || (job.status !== 'processing' && job.status !== 'awaiting_script')) return;
      const fromStatus = job.status;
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
        .where(and(eq(jobs.id, jobId), eq(jobs.status, fromStatus)));
      await this.appendEvent(tx, job, {
        event: 'fallback.manual',
        status: 'failed',
        errorCode: code,
        payload: withJobMeta(job, { reason: code, manual_path: 'new_job' }),
      });
      await this.appendEvent(tx, job, {
        event: 'job.status_changed',
        status: 'failed',
        payload: withJobMeta(job, { from: fromStatus, to: 'failed', error_code: code }),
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


