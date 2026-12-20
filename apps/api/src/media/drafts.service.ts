import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, lt, or } from 'drizzle-orm';
import type { ScriptV1, StoryboardV1, StoryboardV3, TemplateSpec } from '@reels/contracts';
import { DatabaseService } from '../database/database.service';
import {
  draftVersions,
  drafts,
  mediaExports,
  jobArtifacts,
  jobs,
  renderRuns,
  reviews,
  type DraftRow,
  type DraftVersionRow,
  type MusicTrackRow,
  type ReviewRow,
  type TemplateRow,
} from '../database/schema';
import {
  AppError,
  ForbiddenError,
  IdempotencyConflictError,
  NotFoundError,
  ValidationError,
} from '../common/errors';
import { hashRequest, requireIdempotencyKey } from '../common/idempotency';
import { createLogger } from '../observability/logger';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.port';
import { QueueService } from '../queue/queue.service';
import { EventsService } from '../events/events.service';
import { TemplatesService } from '../templates/templates.service';
import { TemplateMediaService } from '../template-media/template-media.service';
import { MusicService } from './music.service';
import { checkTemplateCompatibility } from './template-spec';
import {
  ManifestBuildError,
  buildRenderManifest,
  buildRenderManifestV2,
  buildRenderManifestV3,
  validateRenderManifestV2,
  validateRenderManifestV3,
  type RenderManifestMusic,
} from './render-manifest';
import type { CompositionAssetMap } from './composition';
import type { AuthenticatedUser } from '../auth/auth.types';
import type {
  DraftDto,
  DraftFileInfoDto,
  DraftVersionDto,
  DraftsListResponseDto,
  ExportResponseDto,
  ExportVariantDto,
  ListReviewQueueQueryDto,
  RenderAcceptedDto,
  RenderRequestDto,
  ReviewDecisionDto,
  ReviewDecisionResponseDto,
  ReviewQueueItemDto,
  ReviewQueueResponseDto,
} from './drafts.dto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ c: createdAt.toISOString(), i: id }), 'utf8').toString('base64url');
}

type ByteRange = { start: number; end: number };

/**
 * Один диапазон байт для preview (RFC 7233): bytes=start-end, bytes=start-,
 * bytes=-suffix. Несколько диапазонов/мусор/недостижимый диапазон — 'invalid' (416).
 */
function parseByteRange(header: string | undefined, total: number): ByteRange | 'invalid' | null {
  if (header === undefined) return null;
  const trimmed = header.trim();
  if (!/^bytes=/i.test(trimmed)) return 'invalid';
  const spec = trimmed.slice(6).trim();
  if (spec.includes(',')) return 'invalid';
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return 'invalid';
  const startRaw = match[1] ?? '';
  const endRaw = match[2] ?? '';
  if (startRaw === '' && endRaw === '') return 'invalid';
  if (total <= 0) return 'invalid';
  let start: number;
  let end: number;
  if (startRaw === '') {
    const suffix = Number(endRaw);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(startRaw);
    if (!Number.isSafeInteger(start) || start < 0 || start >= total) return 'invalid';
    if (endRaw === '') {
      end = total - 1;
    } else {
      end = Number(endRaw);
      if (!Number.isSafeInteger(end) || end < start) return 'invalid';
      end = Math.min(end, total - 1);
    }
  }
  if (start > end) return 'invalid';
  return { start, end };
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { c?: unknown; i?: unknown };
    if (typeof parsed.c !== 'string' || typeof parsed.i !== 'string' || !UUID_RE.test(parsed.i)) {
      throw new Error('bad cursor');
    }
    const createdAt = new Date(parsed.c);
    if (Number.isNaN(createdAt.getTime())) throw new Error('bad date');
    return { createdAt, id: parsed.i };
  } catch {
    throw new ValidationError('Некорректный курсор пагинации');
  }
}

@Injectable()
export class DraftsService {
  private readonly log = createLogger('drafts');

  constructor(
    private readonly database: DatabaseService,
    private readonly templates: TemplatesService,
    private readonly templateMedia: TemplateMediaService,
    private readonly music: MusicService,
    private readonly queue: QueueService,
    private readonly events: EventsService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  // ------------------------------------------------------------ reads

  private async loadDraftForUser(user: AuthenticatedUser, draftId: string): Promise<DraftRow> {
    const rows = await this.database.db.select().from(drafts).where(eq(drafts.id, draftId)).limit(1);
    const draft = rows[0];
    if (!draft || draft.profileId !== user.profileId) throw new NotFoundError('Черновик не найден');
    return draft;
  }

  private async reviewsByVersion(versionIds: string[]): Promise<Map<string, ReviewRow>> {
    const map = new Map<string, ReviewRow>();
    if (versionIds.length === 0) return map;
    const rows = await this.database.db.select().from(reviews);
    for (const row of rows) {
      if (versionIds.includes(row.draftVersionId)) map.set(row.draftVersionId, row);
    }
    return map;
  }

  private toVersionDto(row: DraftVersionRow, draft: DraftRow, review?: ReviewRow): DraftVersionDto {
    return {
      id: row.id,
      draft_id: row.draftId,
      version: row.version,
      status: row.status,
      parent_version_id: row.parentVersionId,
      template_id: draft.templateId,
      template_version: row.templateVersion,
      music_track_id: row.musicTrackId,
      manifest: row.manifest,
      without_music: {
        available: Boolean(row.withoutMusicStorageKey),
        checksum: row.checksums['without_music'] ?? null,
      } satisfies DraftFileInfoDto,
      with_music: {
        available: Boolean(row.withMusicStorageKey),
        checksum: row.checksums['with_music'] ?? null,
      } satisfies DraftFileInfoDto,
      duration_sec: row.durationSec,
      width: row.width,
      height: row.height,
      fps: row.fps,
      codec: row.codec,
      audio: row.audio,
      ffprobe: row.ffprobe,
      error_code: row.errorCode,
      error_message: row.errorMessage,
      trace_id: row.traceId,
      created_by: row.createdBy,
      created_at: row.createdAt.toISOString(),
      ...(review ? { decision: review.decision, decision_reason: review.reason } : {}),
    };
  }

  private async versionsForDraft(draft: DraftRow): Promise<DraftVersionDto[]> {
    const rows = await this.database.db
      .select()
      .from(draftVersions)
      .where(eq(draftVersions.draftId, draft.id))
      .orderBy(asc(draftVersions.version));
    const reviewMap = await this.reviewsByVersion(rows.map((r) => r.id));
    return rows.map((row) => this.toVersionDto(row, draft, reviewMap.get(row.id)));
  }

  private async draftDto(draft: DraftRow): Promise<DraftDto> {
    return {
      id: draft.id,
      job_id: draft.jobId,
      profile_id: draft.profileId,
      template_id: draft.templateId,
      template_version: draft.templateVersion,
      created_by: draft.createdBy,
      created_at: draft.createdAt.toISOString(),
      versions: await this.versionsForDraft(draft),
    };
  }

  async listForJob(user: AuthenticatedUser, jobId: string): Promise<DraftsListResponseDto> {
    const jobRows = await this.database.db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
    if (!jobRows[0] || jobRows[0].profileId !== user.profileId) throw new NotFoundError('Job не найден');
    const rows = await this.database.db.select().from(drafts).where(eq(drafts.jobId, jobId));
    return { items: await Promise.all(rows.map((d) => this.draftDto(d))) };
  }

  async getDraft(user: AuthenticatedUser, draftId: string): Promise<DraftDto> {
    return this.draftDto(await this.loadDraftForUser(user, draftId));
  }

  async getVersion(user: AuthenticatedUser, draftId: string, version: number): Promise<DraftVersionDto> {
    const draft = await this.loadDraftForUser(user, draftId);
    const rows = await this.database.db
      .select()
      .from(draftVersions)
      .where(and(eq(draftVersions.draftId, draftId), eq(draftVersions.version, version)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new NotFoundError('Версия черновика не найдена');
    const review = (await this.reviewsByVersion([row.id])).get(row.id);
    return this.toVersionDto(row, draft, review);
  }

  /**
   * Read-only inline preview draft-версии до approve (AC-S3-21). Не создаёт
   * exports/экспортные события, не меняет статус/ревью; пишет только audit-лог
   * draft.version.previewed (без байтов файла/текстов).
   */
  async preview(
    user: AuthenticatedUser,
    draftId: string,
    versionNumber: number,
    variantQuery: 'with_music' | 'without_music' | undefined,
    rangeHeader: string | undefined,
    traceId: string,
  ): Promise<{ status: 200 | 206 | 416; body: Buffer; headers: Record<string, string> }> {
    let logVariant: 'with_music' | 'without_music' | null = variantQuery ?? null;
    const logBase = {
      event: 'draft.version.previewed',
      traceId,
      profileId: user.profileId,
      actorId: user.id,
      draftId,
      version: versionNumber,
      range: rangeHeader ?? null,
    };
    try {
      const draft = await this.loadDraftForUser(user, draftId);
      // author — только свой черновик; owner — ревью любого черновика профиля.
      if (user.role !== 'owner' && draft.createdBy !== user.id) {
        throw new NotFoundError('Черновик не найден');
      }
      const versionRows = await this.database.db
        .select()
        .from(draftVersions)
        .where(and(eq(draftVersions.draftId, draftId), eq(draftVersions.version, versionNumber)))
        .limit(1);
      const version = versionRows[0];
      if (!version) throw new NotFoundError('Версия черновика не найдена');
      if (!['ready', 'approved', 'rejected'].includes(version.status)) {
        throw new AppError('DRAFT_NOT_READY', 409, 'Версия ещё не готова к preview');
      }
      const hasWithMusic = Boolean(version.withMusicStorageKey);
      const variant = variantQuery ?? (hasWithMusic ? 'with_music' : 'without_music');
      logVariant = variant;
      const storageKey = variant === 'with_music' ? version.withMusicStorageKey : version.withoutMusicStorageKey;
      if (!storageKey) {
        throw new AppError('PREVIEW_UNAVAILABLE', 404, `Вариант ${variant} отсутствует у версии`);
      }
      let body: Buffer;
      try {
        body = await this.storage.getObject(storageKey);
      } catch {
        throw new AppError('PREVIEW_UNAVAILABLE', 404, 'Файл preview недоступен');
      }
      const total = body.length;
      const range = parseByteRange(rangeHeader, total);
      const baseHeaders: Record<string, string> = {
        'content-type': 'video/mp4',
        'content-disposition': `inline; filename="draft-${draftId}-v${versionNumber}-${variant}.mp4"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'accept-ranges': 'bytes',
      };
      if (range === 'invalid') {
        this.log.warn(
          { ...logBase, variant, status: 416, errorCode: 'PREVIEW_RANGE_NOT_SATISFIABLE' },
          'draft preview range rejected',
        );
        return {
          status: 416,
          body: Buffer.from(
            JSON.stringify({
              error: {
                code: 'PREVIEW_RANGE_NOT_SATISFIABLE',
                message: 'Недопустимый диапазон байт',
                trace_id: traceId,
              },
            }),
            'utf8',
          ),
          headers: {
            ...baseHeaders,
            'content-type': 'application/json; charset=utf-8',
            'content-range': `bytes */${total}`,
            'cache-control': 'private, no-store',
            'x-content-type-options': 'nosniff',
          },
        };
      }
      if (range) {
        const part = body.subarray(range.start, range.end + 1);
        this.log.info(
          { ...logBase, variant, status: 206, range_start: range.start, range_end: range.end },
          'draft version previewed',
        );
        return {
          status: 206,
          body: part,
          headers: {
            ...baseHeaders,
            'content-range': `bytes ${range.start}-${range.end}/${total}`,
            'content-length': String(part.length),
          },
        };
      }
      this.log.info({ ...logBase, variant, status: 200 }, 'draft version previewed');
      return {
        status: 200,
        body,
        headers: { ...baseHeaders, 'content-length': String(total) },
      };
    } catch (error) {
      if (error instanceof AppError) {
        this.log.warn(
          {
            ...logBase,
            variant: logVariant,
            status: error.status,
            errorCode: error.code,
          },
          'draft preview failed',
        );
        throw error;
      }
      this.log.error(
        { ...logBase, variant: logVariant, status: 500, errorCode: 'INTERNAL_ERROR' },
        'draft preview failed',
      );
      throw error;
    }
  }

  // ------------------------------------------------------------ render creation

  private async loadJobContext(profileId: string, jobId: string): Promise<{
    job: typeof jobs.$inferSelect;
    storyboard: StoryboardV1 | StoryboardV3;
    storyboardSchemaVersion: string;
    script: ScriptV1 | null;
  }> {
    const jobRows = await this.database.db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
    const job = jobRows[0];
    if (!job || job.profileId !== profileId) throw new NotFoundError('Job не найден');
    const artifacts = await this.database.db.select().from(jobArtifacts).where(eq(jobArtifacts.jobId, jobId));
    const storyboardRow = artifacts.find((a) => a.stage === 'storyboard');
    const scriptRow = artifacts.find((a) => a.stage === 'script');
    if (!storyboardRow) {
      if (job.storyboardEngine === 'llm_tools') {
        throw new AppError('STORYBOARD_NOT_READY', 409, 'Storyboard нового пути ещё не готов — подтверждение невозможно');
      }
      throw new AppError('DRAFT_NOT_READY', 409, 'Раскадровка ещё не готова — подтверждение невозможно');
    }
    return {
      job,
      storyboard: storyboardRow.payload as StoryboardV1 | StoryboardV3,
      storyboardSchemaVersion: storyboardRow.schemaVersion,
      script: (scriptRow?.payload as ScriptV1 | undefined) ?? null,
    };
  }

  private async resolveTemplate(
    profileId: string,
    job: typeof jobs.$inferSelect,
    requestedId: string | undefined,
    requestedVersion: string | undefined,
  ): Promise<{ row: TemplateRow; spec: TemplateSpec }> {
    // B-S35-v1.2-1=A / D-15: шаблон и версия фиксируются в job при создании;
    // смена на подтверждении раскадровки/рендере отклоняется. Шаблон job —
    // единственный источник и для новых 4 типов, и для старых job (legacy-
    // совместимость не требуется). requestId/requestVersion допустимы только
    // как эхо уже зафиксированных значений.
    const jobRow = await this.templates.getTemplateRow(profileId, job.templateId);
    const jobSpec = await this.templates.getSpecForVersion(profileId, job.templateId, job.templateVersion);
    if (requestedId !== undefined && requestedId !== job.templateId) {
      throw new AppError('TEMPLATE_INCOMPATIBLE', 422, 'Смена шаблона на подтверждении/рендере отклоняется: шаблон зафиксирован в job', {
        template_id: job.templateId,
        template_version: job.templateVersion,
        requested_template_id: requestedId,
      });
    }
    if (requestedVersion !== undefined && requestedVersion !== job.templateVersion) {
      throw new AppError('TEMPLATE_INCOMPATIBLE', 422, 'Смена версии шаблона на подтверждении/рендере отклоняется: версия зафиксирована в job', {
        template_id: job.templateId,
        template_version: job.templateVersion,
        requested_template_version: requestedVersion,
      });
    }
    if (jobRow.status === 'archived' || jobSpec.status === 'archived') {
      throw new AppError('TEMPLATE_INCOMPATIBLE', 422, 'Шаблон или версия из снимка job архивированы и недоступны для нового рендера', {
        template_id: job.templateId,
        template_version: job.templateVersion,
        status: 'archived',
      });
    }
    // Снимок версии job неизменяем; для проверок совместимости он активен.
    return { row: jobRow, spec: { ...jobSpec, status: 'active' } };
  }

  private async resolveMusic(profileId: string, musicTrackId: string | null | undefined): Promise<MusicTrackRow | null> {
    if (!musicTrackId) return null;
    return this.music.getActiveForRender(profileId, musicTrackId);
  }

  private musicManifest(track: MusicTrackRow | null): RenderManifestMusic | null {
    if (!track) return null;
    return {
      track_id: track.id,
      storage_key: track.storageKey,
      checksum: track.checksum,
      title: track.title,
      duration_sec: track.durationSec,
    };
  }

  /**
   * Проверяет совместимость раскадровки с версией шаблона и собирает manifest
   * до создания draft/очереди. v1 (legacy) → render-manifest.v1/ffmpeg;
   * версии 4 типов → render-manifest.v2/Remotion. Ошибка — 4xx с кодом,
   * сценой/слотом/ассетом; никакой молчаливой подмены/обрезки.
   */
  private async prepareVersion(input: {
    profileId: string;
    jobId: string;
    spec: TemplateSpec;
    storyboard: StoryboardV1 | StoryboardV3;
    script: ScriptV1 | null;
    musicTrack: MusicTrackRow | null;
    templateId: string;
    templateVersion: string;
    requireTemplateMatch: boolean;
  }): Promise<{ versionId: string; manifest: Record<string, unknown> }> {
    const storyboardV3 =
      input.spec.storyboard_mode === 'llm_tools' || (input.storyboard as { schema?: string }).schema === 'storyboard.v3';
    if (storyboardV3) {
      const sb = input.storyboard as StoryboardV3;
      if (sb.schema !== 'storyboard.v3' || sb.status !== 'ready') {
        throw new AppError('STORYBOARD_NOT_READY', 409, 'storyboard.v3 не готов к подтверждению');
      }
      if (
        input.requireTemplateMatch &&
        (sb.template.id !== input.templateId || sb.template.version !== input.templateVersion)
      ) {
        throw new AppError('TEMPLATE_INCOMPATIBLE', 422, 'Storyboard относится к другому шаблону/версии', {
          template_id: input.templateId,
          template_version: input.templateVersion,
        });
      }
      const versionId = randomUUID();
      let manifest;
      try {
        manifest = buildRenderManifestV3({
          draftVersionId: versionId,
          jobId: input.jobId,
          spec: input.spec,
          storyboard: sb,
        });
      } catch (error) {
        if (error instanceof ManifestBuildError) {
          throw new AppError(error.code, 422, error.message, {
            ...(error.sceneOrdinal !== undefined ? { scene_ordinal: error.sceneOrdinal } : {}),
            ...(error.slotId !== undefined ? { slot_id: error.slotId } : {}),
            ...(error.assetId !== undefined ? { asset_id: error.assetId } : {}),
          });
        }
        throw error;
      }
      const validation = validateRenderManifestV3(manifest);
      if (!validation.ok) {
        const first = validation.issues[0]!;
        throw new AppError(first.code, 422, `RenderManifest v3 не прошёл проверку: ${first.message}`, {
          issues: validation.issues,
        });
      }
      return { versionId, manifest: manifest as unknown as Record<string, unknown> };
    }
    const storyboardV1 = input.storyboard as StoryboardV1;
    const hasCompositionFields =
      input.spec.composition_type !== undefined ||
      input.spec.design_code_version !== undefined ||
      input.spec.composition !== undefined;
    let assets: CompositionAssetMap | undefined;
    if (hasCompositionFields) {
      const validated = await this.templateMedia.validateCompositionSpec(input.profileId, input.spec);
      if (validated.issues.length > 0) {
        const first = validated.issues[0]!;
        throw new AppError(first.code, 422, `Композиция шаблона не прошла проверку: ${first.message}`, {
          issues: validated.issues,
        });
      }
      assets = validated.assets;
    }
    const scriptDuration = input.script?.scenes.reduce((sum, s) => sum + Number(s.duration_sec || 0), 0);
    const compatible = checkTemplateCompatibility(input.spec, storyboardV1, {
      templateId: input.templateId,
      templateVersion: input.templateVersion,
      scriptDurationSec: scriptDuration,
      requireTemplateMatch: input.requireTemplateMatch,
    });
    if (!compatible.ok) {
      const first = compatible.errors[0];
      throw new AppError(
        first?.code ?? 'TEMPLATE_INCOMPATIBLE',
        422,
        `Шаблон несовместим со сценарием/раскадровкой: ${compatible.issues.slice(0, 6).join('; ')}`,
        { issues: compatible.issues, errors: compatible.errors },
      );
    }
    const versionId = randomUUID();
    if (hasCompositionFields) {
      let manifest;
      try {
        manifest = buildRenderManifestV2({
          draftVersionId: versionId,
          jobId: input.jobId,
          spec: input.spec,
          storyboard: storyboardV1,
          music: this.musicManifest(input.musicTrack),
          assets: assets!,
        });
      } catch (error) {
        if (error instanceof ManifestBuildError) {
          throw new AppError(error.code, 422, error.message, {
            ...(error.sceneOrdinal !== undefined ? { scene_ordinal: error.sceneOrdinal } : {}),
            ...(error.slotId !== undefined ? { slot_id: error.slotId } : {}),
            ...(error.assetId !== undefined ? { asset_id: error.assetId } : {}),
          });
        }
        throw error;
      }
      const validation = validateRenderManifestV2(manifest);
      if (!validation.ok) {
        const first = validation.issues[0]!;
        throw new AppError(first.code, 422, `RenderManifest v2 не прошёл проверку: ${first.message}`, {
          issues: validation.issues,
        });
      }
      return { versionId, manifest: manifest as unknown as Record<string, unknown> };
    }
    // S35-01 / B35-01: legacy v1 тоже проверяется до очереди (TEXT_OVERFLOW/
    // TEMPLATE_INVALID). Схема и старые v1-манифесты при этом не меняются.
    let manifest;
    try {
      manifest = buildRenderManifest({
        draftVersionId: versionId,
        jobId: input.jobId,
        spec: input.spec,
        storyboard: storyboardV1,
        script: input.script,
        music: this.musicManifest(input.musicTrack),
      });
    } catch (error) {
      if (error instanceof ManifestBuildError) {
        throw new AppError(error.code, 422, error.message, {
          ...(error.sceneOrdinal !== undefined ? { scene_ordinal: error.sceneOrdinal } : {}),
        });
      }
      throw error;
    }
    return { versionId, manifest: manifest as unknown as Record<string, unknown> };
  }

  private async createVersionInternal(input: {
    user: AuthenticatedUser;
    draft: DraftRow;
    job: typeof jobs.$inferSelect;
    templateId: string;
    templateVersion: string;
    musicTrack: MusicTrackRow | null;
    version: number;
    parentVersionId: string | null;
    idempotencyKey: string;
    requestHash: string;
    traceId: string;
    versionId: string;
    manifest: Record<string, unknown>;
  }): Promise<DraftVersionRow> {
    const versionId = input.versionId;
    const manifest = input.manifest;
    const now = new Date();
    const [inserted] = await this.database.db
      .insert(draftVersions)
      .values({
        id: versionId,
        draftId: input.draft.id,
        version: input.version,
        parentVersionId: input.parentVersionId,
        status: 'pending',
        manifest: manifest as unknown as Record<string, unknown>,
        musicTrackId: input.musicTrack?.id ?? null,
        templateVersion: input.templateVersion,
        traceId: input.traceId,
        createdBy: input.user.id,
        createdAt: now,
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
      })
      .returning();
    await this.database.db.insert(renderRuns).values({
      jobId: input.job.id,
      draftVersionId: versionId,
      traceId: input.traceId,
      status: 'queued',
      attempt: 0,
    });
    // Обновляем снимок выбранного шаблона у draft (история версий сохраняется).
    await this.database.db
      .update(drafts)
      .set({ templateId: input.templateId, templateVersion: input.templateVersion, idempotencyKey: input.idempotencyKey, requestHash: input.requestHash })
      .where(eq(drafts.id, input.draft.id));
    this.log.info(
      { event: 'draft.version.created', draftId: input.draft.id, draftVersionId: versionId, version: input.version, traceId: input.traceId },
      'draft version created',
    );
    return inserted!;
  }

  private async enqueueRender(versionId: string, traceId: string): Promise<void> {
    try {
      await this.queue.sendRenderTask({ draftVersionId: versionId, traceId });
    } catch (error) {
      // render_runs остаётся queued; worker sweep подберёт задачу (at-least-once).
      this.log.warn(
        { draftVersionId: versionId, error: error instanceof Error ? error.name : 'unknown' },
        'render queue send failed; sweep will retry',
      );
    }
  }

  async createRender(
    user: AuthenticatedUser,
    jobId: string,
    dto: RenderRequestDto,
    idempotencyKey: string | string[] | undefined,
    traceId: string,
  ): Promise<RenderAcceptedDto> {
    const key = requireIdempotencyKey(idempotencyKey);
    const { job, storyboard, storyboardSchemaVersion, script } = await this.loadJobContext(user.profileId, jobId);
    if (job.status !== 'succeeded') {
      throw new AppError('DRAFT_NOT_READY', 409, 'Раскадровка ещё не подтверждена/не готова');
    }
    const mediaV3 = job.storyboardEngine === 'llm_tools' || storyboardSchemaVersion === 'v3' || (storyboard as { schema?: string }).schema === 'storyboard.v3';
    const { row: templateRow, spec } = await this.resolveTemplate(
      user.profileId,
      job,
      dto.template_id,
      dto.template_version,
    );
    if (mediaV3 && dto.music_track_id !== undefined && dto.music_track_id !== null) {
      throw new AppError('MUSIC_SOURCE_UNSUPPORTED', 400, 'Для нового storyboard.v3 music_track_id не принимается: аудио берётся из storyboard');
    }
    if (mediaV3 && !spec.storyboard_mode) {
      throw new AppError('TEMPLATE_STORYBOARD_MODE_UNSUPPORTED', 422, 'Job нового пути требует шаблон со storyboard_mode=llm_tools');
    }
    const musicTrack = mediaV3 ? null : await this.resolveMusic(user.profileId, dto.music_track_id);
    const requestHash = hashRequest({
      job_id: job.id,
      template_id: templateRow.id,
      template_version: spec.version,
      music_track_id: musicTrack?.id ?? null,
    });
    const requireTemplateMatch = templateRow.id === job.templateId && spec.version === job.templateVersion;
    const existingDraftRows = await this.database.db.select().from(drafts).where(eq(drafts.jobId, jobId)).limit(1);
    const existingDraft = existingDraftRows[0];
    if (existingDraft) {
      const versions = await this.database.db
        .select()
        .from(draftVersions)
        .where(eq(draftVersions.draftId, existingDraft.id))
        .orderBy(desc(draftVersions.version));
      const latest = versions[0];
      const sameKey = versions.find((v) => v.idempotencyKey === key);
      if (sameKey) {
        if (sameKey.requestHash !== requestHash) throw new IdempotencyConflictError();
        return { draft_id: existingDraft.id, draft_version_id: sameKey.id, status: sameKey.status, trace_id: sameKey.traceId };
      }
      if (latest && latest.requestHash === requestHash) {
        return { draft_id: existingDraft.id, draft_version_id: latest.id, status: latest.status, trace_id: latest.traceId };
      }
      // Новый шаблон/трек: новая неизменяемая версия (rework), старые версии сохраняются.
      const prepared = await this.prepareVersion({
        profileId: user.profileId,
        jobId: job.id,
        spec,
        storyboard,
        script,
        musicTrack,
        templateId: templateRow.id,
        templateVersion: spec.version,
        requireTemplateMatch,
      });
      const newVersion = (latest?.version ?? 0) + 1;
      const created = await this.createVersionInternal({
        user,
        draft: existingDraft,
        job,
        templateId: templateRow.id,
        templateVersion: spec.version,
        musicTrack,
        version: newVersion,
        parentVersionId: latest?.id ?? null,
        idempotencyKey: key,
        requestHash,
        traceId,
        versionId: prepared.versionId,
        manifest: prepared.manifest,
      });
      await this.enqueueRender(created.id, created.traceId);
      if (mediaV3) await this.recordStoryboardConfirmed(job.id, job.templateId, job.templateVersion, traceId);
      return { draft_id: existingDraft.id, draft_version_id: created.id, status: created.status, trace_id: created.traceId };
    }

    const prepared = await this.prepareVersion({
      profileId: user.profileId,
      jobId: job.id,
      spec,
      storyboard,
      script,
      musicTrack,
      templateId: templateRow.id,
      templateVersion: spec.version,
      requireTemplateMatch,
    });
    const draftId = randomUUID();
    const now = new Date();
    const draft = await this.database.db.transaction(async (tx) => {
      const [createdDraft] = await tx
        .insert(drafts)
        .values({
          id: draftId,
          jobId: job.id,
          profileId: user.profileId,
          templateId: templateRow.id,
          templateVersion: spec.version,
          createdBy: user.id,
          createdAt: now,
          idempotencyKey: key,
          requestHash,
        })
        .returning();
      return createdDraft!;
    });
    const created = await this.createVersionInternal({
      user,
      draft,
      job,
      templateId: templateRow.id,
      templateVersion: spec.version,
      musicTrack,
      version: 1,
      parentVersionId: null,
      idempotencyKey: key,
      requestHash,
      traceId,
      versionId: prepared.versionId,
      manifest: prepared.manifest,
    });
    await this.enqueueRender(created.id, created.traceId);
    if (mediaV3) await this.recordStoryboardConfirmed(job.id, job.templateId, job.templateVersion, traceId);
    return { draft_id: draft.id, draft_version_id: created.id, status: created.status, trace_id: created.traceId };
  }

  private async recordStoryboardConfirmed(
    jobId: string,
    templateId: string,
    templateVersion: string,
    traceId: string,
  ): Promise<void> {
    await this.events
      .append(this.database.db, {
        jobId,
        traceId,
        event: 'storyboard.confirmed',
        stage: 'storyboard',
        status: 'confirmed',
        payload: {
          template_id: templateId,
          template_version: templateVersion,
          storyboard_schema: 'storyboard.v3',
          confirmed_by: 'human',
        },
      })
      .catch(() => undefined);
  }

  async createVersion(
    user: AuthenticatedUser,
    draftId: string,
    dto: RenderRequestDto,
    idempotencyKey: string | string[] | undefined,
    traceId: string,
  ): Promise<RenderAcceptedDto> {
    const key = requireIdempotencyKey(idempotencyKey);
    const draft = await this.loadDraftForUser(user, draftId);
    const { job, storyboard, storyboardSchemaVersion, script } = await this.loadJobContext(user.profileId, draft.jobId);
    const mediaV3 = job.storyboardEngine === 'llm_tools' || storyboardSchemaVersion === 'v3' || (storyboard as { schema?: string }).schema === 'storyboard.v3';
    const { row: templateRow, spec } = await this.resolveTemplate(
      user.profileId,
      job,
      dto.template_id,
      dto.template_version,
    );
    if (mediaV3 && dto.music_track_id !== undefined && dto.music_track_id !== null) {
      throw new AppError('MUSIC_SOURCE_UNSUPPORTED', 400, 'Для нового storyboard.v3 music_track_id не принимается: аудио берётся из storyboard');
    }
    if (mediaV3 && !spec.storyboard_mode) {
      throw new AppError('TEMPLATE_STORYBOARD_MODE_UNSUPPORTED', 422, 'Job нового пути требует шаблон со storyboard_mode=llm_tools');
    }
    const musicTrack = mediaV3 ? null : await this.resolveMusic(user.profileId, dto.music_track_id);
    const requestHash = hashRequest({
      draft_id: draft.id,
      template_id: templateRow.id,
      template_version: spec.version,
      music_track_id: musicTrack?.id ?? null,
    });
    const versions = await this.database.db
      .select()
      .from(draftVersions)
      .where(eq(draftVersions.draftId, draft.id))
      .orderBy(desc(draftVersions.version));
    const sameKey = versions.find((v) => v.idempotencyKey === key);
    if (sameKey) {
      if (sameKey.requestHash !== requestHash) throw new IdempotencyConflictError();
      return { draft_id: draft.id, draft_version_id: sameKey.id, status: sameKey.status, trace_id: sameKey.traceId };
    }
    const latest = versions[0];
    const prepared = await this.prepareVersion({
      profileId: user.profileId,
      jobId: job.id,
      spec,
      storyboard,
      script,
      musicTrack,
      templateId: templateRow.id,
      templateVersion: spec.version,
      requireTemplateMatch: templateRow.id === job.templateId && spec.version === job.templateVersion,
    });
    const created = await this.createVersionInternal({
      user,
      draft,
      job,
      templateId: templateRow.id,
      templateVersion: spec.version,
      musicTrack,
      version: (latest?.version ?? 0) + 1,
      parentVersionId: latest?.id ?? null,
      idempotencyKey: key,
      requestHash,
      traceId,
      versionId: prepared.versionId,
      manifest: prepared.manifest,
    });
    await this.enqueueRender(created.id, created.traceId);
    if (mediaV3) await this.recordStoryboardConfirmed(job.id, job.templateId, job.templateVersion, traceId);
    return { draft_id: draft.id, draft_version_id: created.id, status: created.status, trace_id: created.traceId };
  }

  // ------------------------------------------------------------ review

  async reviewQueue(user: AuthenticatedUser, query: ListReviewQueueQueryDto): Promise<ReviewQueueResponseDto> {
    if (user.role !== 'owner') throw new ForbiddenError('Очередь ревью доступна только owner');
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const conditions = [eq(draftVersions.status, 'ready')];
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      conditions.push(
        or(
          lt(draftVersions.createdAt, cursor.createdAt),
          and(eq(draftVersions.createdAt, cursor.createdAt), lt(draftVersions.id, cursor.id)),
        )!,
      );
    }
    const rows = await this.database.db
      .select({ version: draftVersions, draft: drafts })
      .from(draftVersions)
      .innerJoin(drafts, eq(drafts.id, draftVersions.draftId))
      .where(and(...conditions, eq(drafts.profileId, user.profileId)))
      .orderBy(desc(draftVersions.createdAt), desc(draftVersions.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const next =
      rows.length > limit && last ? encodeCursor(last.version.createdAt, last.version.id) : null;
    const items: ReviewQueueItemDto[] = page.map(({ version, draft }) => ({
      draft_version_id: version.id,
      draft_id: draft.id,
      job_id: draft.jobId,
      version: version.version,
      status: version.status,
      template_id: draft.templateId,
      template_version: version.templateVersion,
      created_by: version.createdBy,
      trace_id: version.traceId,
      created_at: version.createdAt.toISOString(),
      duration_sec: version.durationSec,
    }));
    return { items, next_cursor: next };
  }

  async decide(
    user: AuthenticatedUser,
    draftVersionId: string,
    dto: ReviewDecisionDto,
    idempotencyKey: string | string[] | undefined,
    traceId: string,
  ): Promise<ReviewDecisionResponseDto> {
    if (user.role !== 'owner') throw new ForbiddenError('Ревью черновиков выполняет только owner');
    const key = requireIdempotencyKey(idempotencyKey);
    const reason = (dto.reason ?? '').trim();
    if (dto.decision === 'reject' && reason.length === 0) {
      throw new ValidationError('Для reject причина обязательна');
    }
    const requestHash = hashRequest({
      draft_version_id: draftVersionId,
      decision: dto.decision,
      reason: reason.length > 0 ? reason : null,
    });
    // Повтор с тем же ключом и тем же payload — идемпотентный ответ, без новой
    // записи/перезаписи review. Тот же ключ с другим payload — конфликт 409.
    const replayRows = await this.database.db
      .select()
      .from(reviews)
      .where(and(eq(reviews.decidedBy, user.id), eq(reviews.idempotencyKey, key)))
      .limit(1);
    const replay = replayRows[0];
    if (replay) {
      if (replay.requestHash !== requestHash) throw new IdempotencyConflictError();
      const replayVersion = await this.database.db
        .select({ version: draftVersions, draft: drafts })
        .from(draftVersions)
        .innerJoin(drafts, eq(drafts.id, draftVersions.draftId))
        .where(eq(draftVersions.id, replay.draftVersionId))
        .limit(1);
      const replayRow = replayVersion[0];
      if (!replayRow || replayRow.draft.profileId !== user.profileId) {
        throw new NotFoundError('Версия черновика не найдена');
      }
      const version = this.toVersionDto(replayRow.version, replayRow.draft, replay);
      this.log.info(
        { event: 'review.idempotent_replay', draftVersionId: replay.draftVersionId, traceId },
        'review decision replayed',
      );
      return { decision: replay.decision, version, trace_id: replay.traceId };
    }
    const rows = await this.database.db
      .select({ version: draftVersions, draft: drafts })
      .from(draftVersions)
      .innerJoin(drafts, eq(drafts.id, draftVersions.draftId))
      .where(eq(draftVersions.id, draftVersionId))
      .limit(1);
    const row = rows[0];
    if (!row || row.draft.profileId !== user.profileId) throw new NotFoundError('Версия черновика не найдена');
    if (row.draft.createdBy === user.id && user.role !== 'owner') {
      throw new ForbiddenError('Автор не может одобрить/отклонить свой черновик');
    }
    try {
      await this.database.db.transaction(async (tx) => {
        const locked = await tx.select().from(draftVersions).where(eq(draftVersions.id, draftVersionId)).for('update');
        const current = locked[0];
        if (!current) throw new NotFoundError('Версия черновика не найдена');
        if (current.status !== 'ready') {
          throw new AppError('REVIEW_CONFLICT', 409, `Решение по версии в статусе ${current.status} невозможно`);
        }
        const existing = await tx
          .select({ id: reviews.id })
          .from(reviews)
          .where(eq(reviews.draftVersionId, draftVersionId))
          .limit(1);
        if (existing[0]) throw new AppError('REVIEW_CONFLICT', 409, 'Решение по этой версии уже принято');
        await tx.insert(reviews).values({
          draftVersionId,
          decidedBy: user.id,
          decision: dto.decision,
          reason: reason.length > 0 ? reason : null,
          traceId,
          idempotencyKey: key,
          requestHash,
        });
        await tx
          .update(draftVersions)
          .set({ status: dto.decision === 'approve' ? 'approved' : 'rejected' })
          .where(eq(draftVersions.id, draftVersionId));
      });
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === '23505') {
        // Гонка: ключ или решение по версии уже записаны параллельным запросом.
        const raced = await this.database.db
          .select()
          .from(reviews)
          .where(and(eq(reviews.decidedBy, user.id), eq(reviews.idempotencyKey, key)))
          .limit(1);
        if (raced[0] && raced[0].requestHash === requestHash) {
          const racedRow = (
            await this.database.db
              .select({ version: draftVersions, draft: drafts })
              .from(draftVersions)
              .innerJoin(drafts, eq(drafts.id, draftVersions.draftId))
              .where(eq(draftVersions.id, raced[0].draftVersionId))
              .limit(1)
          )[0];
          if (racedRow) {
            return { decision: raced[0].decision, version: this.toVersionDto(racedRow.version, racedRow.draft, raced[0]), trace_id: raced[0].traceId };
          }
        }
        throw new AppError('REVIEW_CONFLICT', 409, 'Решение по этой версии уже принято');
      }
      this.log.warn(
        { event: dto.decision === 'approve' ? 'review.approved' : 'review.rejected', draftVersionId, error: error instanceof Error ? error.name : 'unknown' },
        'review decision failed',
      );
      throw error;
    }
    this.log.info(
      { event: dto.decision === 'approve' ? 'review.approved' : 'review.rejected', draftVersionId, traceId },
      'review decision recorded',
    );
    const version = await this.getVersion(user, row.draft.id, row.version.version);
    return { decision: dto.decision, version, trace_id: traceId };
  }

  // ------------------------------------------------------------ exports

  async createExport(
    user: AuthenticatedUser,
    draftId: string,
    versionNumber: number,
    dto: { variant?: 'with_music' | 'without_music' },
    idempotencyKey: string | string[] | undefined,
    traceId: string,
  ): Promise<ExportResponseDto> {
    const key = requireIdempotencyKey(idempotencyKey);
    const draft = await this.loadDraftForUser(user, draftId);
    const versionRows = await this.database.db
      .select()
      .from(draftVersions)
      .where(and(eq(draftVersions.draftId, draftId), eq(draftVersions.version, versionNumber)))
      .limit(1);
    const version = versionRows[0];
    if (!version) throw new NotFoundError('Версия черновика не найдена');
    if (version.status !== 'approved') {
      throw new AppError('DRAFT_NOT_APPROVED', 409, 'Экспорт доступен только для одобренной версии');
    }
    const available: Array<'with_music' | 'without_music'> = ['without_music'];
    if (version.withMusicStorageKey) available.push('with_music');
    if (dto.variant && !available.includes(dto.variant)) {
      throw new AppError('EXPORT_NOT_READY', 409, `Вариант ${dto.variant} не создан для этой версии`);
    }
    const variantsToExport = dto.variant ? [dto.variant] : available;
    const requestHash = hashRequest({
      draft_id: draft.id,
      version: versionNumber,
      variants: [...variantsToExport].sort(),
    });
    // Идемпотентность ключа: тот же ключ с другим payload — конфликт.
    const keyRows = await this.database.db
      .select()
      .from(mediaExports)
      .where(and(eq(mediaExports.createdBy, user.id), eq(mediaExports.idempotencyKey, key)));
    const conflicting = keyRows.find((e) => e.requestHash && e.requestHash !== requestHash);
    if (conflicting) throw new IdempotencyConflictError();

    const results: ExportVariantDto[] = [];
    for (const variant of variantsToExport) {
      const storageKey = variant === 'without_music' ? version.withoutMusicStorageKey : version.withMusicStorageKey;
      const checksum = version.checksums[variant];
      if (!storageKey || !checksum) {
        throw new AppError('EXPORT_NOT_READY', 409, `Файл варианта ${variant} отсутствует`);
      }
      let exportRow = (await this.database.db
        .select()
        .from(mediaExports)
        .where(and(eq(mediaExports.draftVersionId, version.id), eq(mediaExports.variant, variant)))
        .limit(1))[0];
      if (!exportRow) {
        const [inserted] = await this.database.db
          .insert(mediaExports)
          .values({
            draftVersionId: version.id,
            variant,
            storageKey,
            checksum,
            createdBy: user.id,
            traceId,
            idempotencyKey: key,
            requestHash,
          })
          .returning();
        exportRow = inserted!;
      }
      results.push({
        export_id: exportRow.id,
        variant,
        checksum: exportRow.checksum,
        created_at: exportRow.createdAt.toISOString(),
      });
    }
    const first = results[0]!;
    this.log.info(
      { event: 'export.generated', draftVersionId: version.id, variants: results.map((r) => r.variant), traceId },
      'export generated',
    );
    return { export_id: first.export_id, variant: first.variant, variants: results, trace_id: traceId };
  }

  async exportFile(
    user: AuthenticatedUser,
    exportId: string,
    variantQuery: string | undefined,
  ): Promise<{ body: Buffer; mime: string; filename: string }> {
    const rows = await this.database.db
      .select({ exportRow: mediaExports, version: draftVersions, draft: drafts })
      .from(mediaExports)
      .innerJoin(draftVersions, eq(draftVersions.id, mediaExports.draftVersionId))
      .innerJoin(drafts, eq(drafts.id, draftVersions.draftId))
      .where(eq(mediaExports.id, exportId))
      .limit(1);
    const row = rows[0];
    if (!row || row.draft.profileId !== user.profileId) throw new NotFoundError('Экспорт не найден');
    if (variantQuery && variantQuery !== row.exportRow.variant) {
      throw new ValidationError('variant не совпадает с экспортом');
    }
    const body = await this.storage.getObject(row.exportRow.storageKey);
    this.log.info({ event: 'export.downloaded', exportId, variant: row.exportRow.variant }, 'export downloaded');
    return {
      body,
      mime: 'video/mp4',
      filename: `draft-${row.draft.id}-v${row.version.version}-${row.exportRow.variant}.mp4`,
    };
  }
}
