import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';
import {
  TEMPLATE_MEDIA_KINDS,
  type TemplateSpec,
} from '@reels/contracts';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { templateMedia, templateMediaAudit, type TemplateMediaRow } from '../database/schema';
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
import { firstField, parseMultipart, MultipartError } from '../rag/multipart';
import { FfprobeUnavailableError, MediaProbeError, probeMedia } from '../media/media-probe';
import { probeImage } from './image-probe';
import {
  compositionAssetIds,
  validateCompositionVersion,
  type CompositionAssetMap,
  type CompositionAssetMeta,
  type CompositionIssue,
} from '../media/composition';
import type { AuthenticatedUser } from '../auth/auth.types';
import type {
  ListTemplateMediaQueryDto,
  PatchTemplateMediaDto,
  TemplateMediaDto,
  TemplateMediaListResponseDto,
  TemplateMediaUploadResponseDto,
} from './template-media.dto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Жёсткий лимит разрешения видео из TZ §4.2 (не настраивается env). */
const MAX_VIDEO_SIDE_PX = 3840;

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
    if (Number.isNaN(createdAt.getTime())) throw new Error('bad date');
    return { createdAt, id: parsed.i };
  } catch {
    throw new ValidationError('Некорректный курсор пагинации');
  }
}

function extensionForMime(mime: string): string {
  const map: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
  };
  return map[mime.toLowerCase()] ?? '.bin';
}

function normalizeMime(contentType: string, filename: string): string {
  const declared = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (declared && declared !== 'application/octet-stream') return declared;
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
  };
  return map[ext] ?? declared;
}

function mimeList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

type ByteRange = { start: number; end: number };

/** Один диапазон байт (RFC 7233); несколько/мусор/недостижимый — 'invalid'. */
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

@Injectable()
export class TemplateMediaService {
  private readonly log = createLogger('template-media');

  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  private toDto(row: TemplateMediaRow): TemplateMediaDto {
    return {
      id: row.id,
      kind: row.kind,
      mime: row.mime,
      size: row.size,
      checksum: row.checksum,
      width: row.width,
      height: row.height,
      duration_sec: row.durationSec,
      rights: row.rights,
      rights_basis: row.rightsBasis,
      rights_confirmed: row.rightsConfirmed,
      owner_risk: row.ownerRisk,
      owner_risk_basis: row.ownerRiskBasis,
      owner_risk_by: row.ownerRiskBy,
      owner_risk_at: row.ownerRiskAt ? row.ownerRiskAt.toISOString() : null,
      description: row.description,
      source: row.source,
      attribution: row.attribution,
      mood: row.mood,
      language: row.language,
      cultural_ref: row.culturalRef,
      toxicity: row.toxicity,
      screened: row.screened,
      screening_notes: row.screeningNotes,
      status: row.status,
      created_by: row.createdBy,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    };
  }

  private assertOwner(user: AuthenticatedUser): void {
    if (user.role !== 'owner') throw new ForbiddenError('Управление медиа шаблонов доступно только owner');
  }

  private async findByKey(userId: string, key: string): Promise<TemplateMediaRow | undefined> {
    const rows = await this.database.db
      .select()
      .from(templateMedia)
      .where(and(eq(templateMedia.createdBy, userId), eq(templateMedia.idempotencyKey, key)))
      .limit(1);
    return rows[0];
  }

  async upload(
    user: AuthenticatedUser,
    body: unknown,
    contentTypeHeader: string,
    idempotencyKey: string | string[] | undefined,
    traceId: string,
  ): Promise<TemplateMediaUploadResponseDto> {
    this.assertOwner(user);
    const key = requireIdempotencyKey(idempotencyKey);
    const c = this.config.get();
    if (!Buffer.isBuffer(body)) throw new ValidationError('Ожидается multipart/form-data с файлом медиа');
    let parsed;
    try {
      parsed = parseMultipart(body, contentTypeHeader);
    } catch (error) {
      throw new ValidationError(error instanceof MultipartError ? error.message : 'Некорректный multipart');
    }
    const fields = parsed.fields;
    const kindRaw = (firstField(fields, 'kind') ?? '').trim();
    if (!(TEMPLATE_MEDIA_KINDS as readonly string[]).includes(kindRaw)) {
      throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, `Недопустимый kind медиа: ${kindRaw || 'не задан'}`);
    }
    const kind = kindRaw as TemplateMediaRow['kind'];
    const rights = (firstField(fields, 'rights') ?? '').trim();
    const rightsBasis = (firstField(fields, 'rights_basis') ?? '').trim();
    const rightsConfirmed = (firstField(fields, 'rights_confirmed') ?? '').toLowerCase() === 'true';
    if (rights.length > 200 || rightsBasis.length > 1000) {
      throw new ValidationError('rights/rights_basis слишком длинные');
    }
    // F-10/F-11: кураторские метаданные (mood — ручной список через запятую).
    const description = (firstField(fields, 'description') ?? '').trim();
    const source = (firstField(fields, 'source') ?? '').trim();
    const attribution = (firstField(fields, 'attribution') ?? '').trim();
    const mood = (firstField(fields, 'mood') ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 8);
    const language = (firstField(fields, 'language') ?? '').trim();
    const culturalRef = (firstField(fields, 'cultural_ref') ?? '').trim();
    const toxicity = (firstField(fields, 'toxicity') ?? 'none').trim() || 'none';
    const screened = (firstField(fields, 'screened') ?? '').toLowerCase() === 'true';
    const screeningNotes = (firstField(fields, 'screening_notes') ?? '').trim();
    if (
      description.length > 2000 ||
      source.length > 500 ||
      attribution.length > 1000 ||
      language.length > 20 ||
      culturalRef.length > 1000 ||
      toxicity.length > 200 ||
      screeningNotes.length > 1000
    ) {
      throw new ValidationError('Кураторские метаданные медиа слишком длинные');
    }
    const file = parsed.file;
    if (!file || file.buffer.length === 0) throw new ValidationError('Файл медиа обязателен');
    const mime = normalizeMime(file.contentType, file.filename);
    const allowedImage = mimeList(c.TEMPLATE_MEDIA_ALLOWED_IMAGE_MIME);
    const allowedVideo = mimeList(c.TEMPLATE_MEDIA_ALLOWED_VIDEO_MIME);
    const isImage = allowedImage.includes(mime);
    const isVideo = allowedVideo.includes(mime);
    if (!isImage && !isVideo) {
      throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, `Неподдерживаемый тип медиа: ${mime || 'unknown'}`);
    }
    if (kind === 'photo' && !isImage) {
      throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, 'kind=photo допускает только изображения');
    }
    if ((kind === 'video' || kind === 'author_video') && !isVideo) {
      throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, `kind=${kind} допускает только видео`);
    }
    const maxBytes = isImage ? c.TEMPLATE_MEDIA_MAX_IMAGE_BYTES : c.TEMPLATE_MEDIA_MAX_VIDEO_BYTES;
    if (file.buffer.length > maxBytes) {
      throw new AppError('TEMPLATE_MEDIA_TOO_LARGE', 413, 'Файл медиа превышает допустимый размер');
    }
    const checksum = createHash('sha256').update(file.buffer).digest('hex');
    const requestHash = hashRequest({
      kind,
      mime,
      checksum,
      rights,
      rights_basis: rightsBasis,
      rights_confirmed: rightsConfirmed,
      description,
      source,
      attribution,
      mood,
      language,
      cultural_ref: culturalRef,
      toxicity,
      screened,
      screening_notes: screeningNotes,
    });
    const existing = await this.findByKey(user.id, key);
    if (existing) {
      if (existing.requestHash !== requestHash) throw new IdempotencyConflictError();
      return {
        id: existing.id,
        kind: existing.kind,
        checksum: existing.checksum,
        status: existing.status,
        trace_id: traceId,
      };
    }

    let width: number | null = null;
    let height: number | null = null;
    let durationSec: number | null = null;
    if (isImage) {
      const probed = probeImage(file.buffer);
      if (!probed || probed.format !== mime) {
        throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, 'Файл не является корректным изображением заявленного типа');
      }
      width = probed.width;
      height = probed.height;
      if (width > c.TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX || height > c.TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX) {
        throw new AppError(
          'TEMPLATE_MEDIA_TOO_LARGE',
          413,
          `Сторона изображения превышает ${c.TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX}px`,
        );
      }
    } else {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-template-media-'));
      const tmpFile = path.join(tmpDir, `asset${extensionForMime(mime)}`);
      try {
        fs.writeFileSync(tmpFile, file.buffer);
        let probe;
        try {
          probe = await probeMedia(tmpFile, c.FFPROBE_PATH);
        } catch (error) {
          if (error instanceof FfprobeUnavailableError) {
            throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, 'ffprobe недоступен для проверки видео');
          }
          if (error instanceof MediaProbeError) {
            throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, 'ffprobe не смог прочитать видеофайл');
          }
          throw error;
        }
        if (probe.width === null || probe.height === null || probe.videoCodec === null) {
          throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, 'Файл не содержит видеодорожки');
        }
        const format = (probe.formatName ?? '').toLowerCase();
        if (mime === 'video/mp4' && !format.includes('mp4') && !format.includes('mov')) {
          throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, 'Содержимое не соответствует video/mp4');
        }
        if (mime === 'video/webm' && !format.includes('webm') && !format.includes('matroska')) {
          throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, 'Содержимое не соответствует video/webm');
        }
        width = probe.width;
        height = probe.height;
        if (width > MAX_VIDEO_SIDE_PX || height > MAX_VIDEO_SIDE_PX) {
          throw new AppError('TEMPLATE_MEDIA_TOO_LARGE', 413, `Разрешение видео превышает ${MAX_VIDEO_SIDE_PX}×${MAX_VIDEO_SIDE_PX}`);
        }
        durationSec = probe.durationSec;
        if (durationSec === null || durationSec < 1) {
          throw new AppError('TEMPLATE_MEDIA_UNSUPPORTED', 415, 'Видео должно длиться не менее 1 секунды');
        }
        if (durationSec > c.TEMPLATE_MEDIA_MAX_VIDEO_DURATION_SEC + 0.001) {
          throw new AppError(
            'TEMPLATE_MEDIA_TOO_LARGE',
            413,
            `Длительность видео превышает ${c.TEMPLATE_MEDIA_MAX_VIDEO_DURATION_SEC}с`,
          );
        }
      } finally {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup errors
        }
      }
    }

    const mediaId = randomUUID();
    const prefix = c.S3_MEDIA_PREFIX.replace(/\/+$/, '');
    const storageKey = `${prefix ? `${prefix}/` : ''}templates/${user.profileId}/${mediaId}/source${extensionForMime(mime)}`;
    await this.storage.putObject({ key: storageKey, body: file.buffer, contentType: mime });
    const now = new Date();
    try {
      await this.database.db.insert(templateMedia).values({
        id: mediaId,
        profileId: user.profileId,
        kind,
        storageKey,
        mime,
        size: file.buffer.length,
        checksum,
        width,
        height,
        durationSec,
        rights,
        rightsBasis,
        rightsConfirmed,
        description,
        source,
        attribution,
        mood,
        language,
        culturalRef,
        toxicity,
        screened,
        screeningNotes,
        status: 'active',
        createdBy: user.id,
        createdAt: now,
        updatedAt: now,
        idempotencyKey: key,
        requestHash,
      });
    } catch {
      await this.storage.deleteObject(storageKey).catch(() => undefined);
      throw new AppError('INTERNAL_ERROR', 500, 'Не удалось сохранить метаданные медиа');
    }
    this.log.info({ event: 'template.media.uploaded', mediaId, kind, traceId }, 'template media uploaded');
    return { id: mediaId, kind, checksum, status: 'active', trace_id: traceId };
  }

  async list(user: AuthenticatedUser, query: ListTemplateMediaQueryDto): Promise<TemplateMediaListResponseDto> {
    this.assertOwner(user);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const conditions = [eq(templateMedia.profileId, user.profileId)];
    if (query.kind) conditions.push(eq(templateMedia.kind, query.kind));
    if (query.status) conditions.push(eq(templateMedia.status, query.status));
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      conditions.push(
        or(
          lt(templateMedia.createdAt, cursor.createdAt),
          and(eq(templateMedia.createdAt, cursor.createdAt), lt(templateMedia.id, cursor.id)),
        )!,
      );
    }
    const rows = await this.database.db
      .select()
      .from(templateMedia)
      .where(and(...conditions))
      .orderBy(desc(templateMedia.createdAt), desc(templateMedia.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const next = rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null;
    return { items: page.map((row) => this.toDto(row)), next_cursor: next };
  }

  private async getRow(user: AuthenticatedUser, id: string): Promise<TemplateMediaRow> {
    const rows = await this.database.db
      .select()
      .from(templateMedia)
      .where(and(eq(templateMedia.id, id), eq(templateMedia.profileId, user.profileId)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new NotFoundError('Медиа шаблона не найдено');
    return row;
  }

  async get(user: AuthenticatedUser, id: string): Promise<TemplateMediaDto> {
    this.assertOwner(user);
    return this.toDto(await this.getRow(user, id));
  }

  async patch(user: AuthenticatedUser, id: string, dto: PatchTemplateMediaDto): Promise<TemplateMediaDto> {
    this.assertOwner(user);
    const row = await this.getRow(user, id);
    const now = new Date();
    const patch: Partial<typeof templateMedia.$inferInsert> = { updatedAt: now };
    const changed: string[] = [];
    if (dto.rights !== undefined) {
      patch.rights = dto.rights.trim();
      changed.push('rights');
    }
    if (dto.rights_basis !== undefined) {
      patch.rightsBasis = dto.rights_basis.trim();
      changed.push('rights_basis');
    }
    if (dto.rights_confirmed !== undefined) {
      patch.rightsConfirmed = dto.rights_confirmed;
      changed.push('rights_confirmed');
    }

    // F-11/v1.5: owner_risk — явный флаг с основанием/кем/когда; он не выставляет
    // rights_confirmed и не подменяет подтверждение прав.
    if (dto.owner_risk !== undefined) {
      if (dto.owner_risk) {
        const basis = (dto.owner_risk_basis ?? row.ownerRiskBasis).trim();
        if (!basis) throw new ValidationError('owner_risk=true требует непустой owner_risk_basis');
        patch.ownerRisk = true;
        patch.ownerRiskBasis = basis;
        patch.ownerRiskBy = user.id;
        patch.ownerRiskAt = now;
      } else {
        patch.ownerRisk = false;
        patch.ownerRiskBasis = '';
        patch.ownerRiskBy = null;
        patch.ownerRiskAt = null;
      }
      changed.push('owner_risk');
      if (dto.owner_risk_basis !== undefined) changed.push('owner_risk_basis');
    } else if (dto.owner_risk_basis !== undefined) {
      if (!row.ownerRisk) {
        throw new ValidationError('owner_risk_basis задаётся вместе с owner_risk=true');
      }
      patch.ownerRiskBasis = dto.owner_risk_basis.trim();
      changed.push('owner_risk_basis');
    }

    if (dto.description !== undefined) {
      patch.description = dto.description.trim();
      changed.push('description');
    }
    if (dto.source !== undefined) {
      patch.source = dto.source.trim();
      changed.push('source');
    }
    if (dto.attribution !== undefined) {
      patch.attribution = dto.attribution.trim();
      changed.push('attribution');
    }
    if (dto.mood !== undefined) {
      patch.mood = dto.mood.map((item) => item.trim()).filter(Boolean).slice(0, 8);
      changed.push('mood');
    }
    if (dto.language !== undefined) {
      patch.language = dto.language.trim();
      changed.push('language');
    }
    if (dto.cultural_ref !== undefined) {
      patch.culturalRef = dto.cultural_ref.trim();
      changed.push('cultural_ref');
    }
    if (dto.toxicity !== undefined) {
      patch.toxicity = dto.toxicity.trim() || 'none';
      changed.push('toxicity');
    }
    if (dto.screened !== undefined) {
      patch.screened = dto.screened;
      changed.push('screened');
    }
    if (dto.screening_notes !== undefined) {
      patch.screeningNotes = dto.screening_notes.trim();
      changed.push('screening_notes');
    }
    if (dto.status !== undefined) {
      patch.status = dto.status;
      changed.push('status');
    }

    // F-10/F-11: rights_confirmed и owner_risk — взаимоисключающие состояния.
    // Проверяем и попытку выставления флага при уже установленном другом, и итоговое
    // состояние (например, историческую строку с обоими флагами). Отказ — доменная
    // ошибка + запись аудита; сама строка медиа не меняется.
    const nextRightsConfirmed = dto.rights_confirmed ?? row.rightsConfirmed;
    const nextOwnerRisk = dto.owner_risk ?? row.ownerRisk;
    const setsOwnerRisk = dto.owner_risk === true;
    const setsRightsConfirmed = dto.rights_confirmed === true;
    const ownerRiskConflict = setsOwnerRisk && row.rightsConfirmed;
    const rightsConflict = setsRightsConfirmed && row.ownerRisk;
    const invalidResult = nextRightsConfirmed && nextOwnerRisk;
    if (ownerRiskConflict || rightsConflict || invalidResult) {
      const reason = ownerRiskConflict
        ? 'owner_risk_with_rights_confirmed'
        : rightsConflict
          ? 'rights_confirmed_with_owner_risk'
          : 'both_flags_true';
      await this.database.db.insert(templateMediaAudit).values({
        profileId: row.profileId,
        mediaId: row.id,
        action: 'rights_conflict_rejected',
        actorId: user.id,
        payload: {
          fields: changed,
          reason,
          requested: {
            rights_confirmed: dto.rights_confirmed ?? null,
            owner_risk: dto.owner_risk ?? null,
          },
          current: {
            rights_confirmed: row.rightsConfirmed,
            owner_risk: row.ownerRisk,
          },
        },
        createdAt: now,
      });
      this.log.warn(
        {
          event: 'template.media.rights_conflict_rejected',
          mediaId: id,
          reason,
        },
        'template media rights conflict rejected',
      );
      throw new AppError(
        'TEMPLATE_MEDIA_RIGHTS_CONFLICT',
        409,
        ownerRiskConflict
          ? 'owner_risk=true запрещён: права уже подтверждены (rights_confirmed=true). Сначала снимите rights_confirmed.'
          : rightsConflict
            ? 'rights_confirmed=true запрещён: уже установлен owner_risk=true. Сначала снимите owner_risk.'
            : 'Недопустимое сочетание: rights_confirmed=true и owner_risk=true одновременно запрещены.',
        {
          current: { rights_confirmed: row.rightsConfirmed, owner_risk: row.ownerRisk },
          requested: {
            rights_confirmed: dto.rights_confirmed ?? null,
            owner_risk: dto.owner_risk ?? null,
          },
        },
      );
    }

    const result = await this.database.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(templateMedia)
        .set(patch)
        .where(eq(templateMedia.id, id))
        .returning();
      const saved = updated!;
      let action = 'metadata_updated';
      if (dto.owner_risk === true && !row.ownerRisk) action = 'owner_risk_set';
      else if (dto.owner_risk === false && row.ownerRisk) action = 'owner_risk_cleared';
      else if (dto.status === 'archived' && row.status !== 'archived') action = 'archived';
      else if (
        dto.rights !== undefined ||
        dto.rights_basis !== undefined ||
        dto.rights_confirmed !== undefined
      ) {
        action = 'rights_updated';
      }
      await tx.insert(templateMediaAudit).values({
        profileId: row.profileId,
        mediaId: row.id,
        action,
        actorId: user.id,
        payload: {
          fields: changed,
          owner_risk: saved.ownerRisk,
          rights_confirmed: saved.rightsConfirmed,
          status: saved.status,
        },
        createdAt: now,
      });
      return saved;
    });

    this.log.info(
      {
        event: result.status === 'archived' ? 'template.media.archived' : 'template.media.updated',
        mediaId: id,
        action: dto.owner_risk === true ? 'owner_risk_set' : undefined,
      },
      'template media updated',
    );
    return this.toDto(result);
  }

  async file(
    user: AuthenticatedUser,
    id: string,
    rangeHeader: string | undefined,
    traceId: string,
  ): Promise<{ status: 200 | 206 | 416; body: Buffer; headers: Record<string, string> }> {
    this.assertOwner(user);
    const row = await this.getRow(user, id);
    let body: Buffer;
    try {
      body = await this.storage.getObject(row.storageKey);
    } catch {
      throw new AppError('TEMPLATE_MEDIA_UNAVAILABLE', 404, 'Файл медиа недоступен');
    }
    const total = body.length;
    const range = parseByteRange(rangeHeader, total);
    const baseHeaders: Record<string, string> = {
      'content-type': row.mime,
      'content-disposition': `inline; filename="template-media-${id}${extensionForMime(row.mime)}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'accept-ranges': 'bytes',
    };
    if (range === 'invalid') {
      return {
        status: 416,
        body: Buffer.from(
          JSON.stringify({
            error: {
              code: 'TEMPLATE_MEDIA_RANGE_NOT_SATISFIABLE',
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
        },
      };
    }
    if (range) {
      const part = body.subarray(range.start, range.end + 1);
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
    return {
      status: 200,
      body,
      headers: { ...baseHeaders, 'content-length': String(total) },
    };
  }

  // ------------------------------------------------------------ композиции

  private metaFromRow(row: TemplateMediaRow): CompositionAssetMeta {
    // Права считаются подтверждёнными только при наличии основания и флага.
    // owner_risk — отдельное явное исключение (флаг + основание + кто + когда),
    // оно не делает права подтверждёнными.
    return {
      kind: row.kind,
      status: row.status,
      rightsConfirmed:
        row.rightsConfirmed && row.rights.trim().length > 0 && row.rightsBasis.trim().length > 0,
      ownerRisk:
        row.ownerRisk &&
        row.ownerRiskBasis.trim().length > 0 &&
        row.ownerRiskBy !== null &&
        row.ownerRiskAt !== null,
      checksum: row.checksum,
      durationSec: row.durationSec,
    };
  }

  private async loadAssetRows(profileId: string, ids: string[]): Promise<TemplateMediaRow[]> {
    if (ids.length === 0) return [];
    return this.database.db
      .select()
      .from(templateMedia)
      .where(and(eq(templateMedia.profileId, profileId), inArray(templateMedia.id, ids)));
  }

  /** Загружает метаданные всех ассетов композиции своего профиля (включая архивные). */
  async loadCompositionAssets(profileId: string, spec: TemplateSpec): Promise<CompositionAssetMap> {
    const ids = compositionAssetIds(spec.composition).filter((id) => UUID_RE.test(id));
    const map = new Map<string, CompositionAssetMeta>();
    const rows = await this.loadAssetRows(profileId, ids);
    for (const row of rows) map.set(row.id, this.metaFromRow(row));
    return map;
  }

  /**
   * Повторная проверка лимитов уже загруженных ассетов по текущему env
   * (TZ §4.3: лимиты соблюдены до очереди и в worker). Загрузка проверяет их
   * при создании, но env/образ могли измениться — рендер не подставляет медиа.
   */
  private validateAssetLimits(rows: TemplateMediaRow[]): CompositionIssue[] {
    const issues: CompositionIssue[] = [];
    const c = this.config.get();
    const allowedImage = mimeList(c.TEMPLATE_MEDIA_ALLOWED_IMAGE_MIME);
    const allowedVideo = mimeList(c.TEMPLATE_MEDIA_ALLOWED_VIDEO_MIME);
    for (const row of rows) {
      const ctx = { asset_id: row.id };
      const isImageMime = allowedImage.includes(row.mime);
      const isVideoMime = allowedVideo.includes(row.mime);
      if (row.kind === 'photo' || (row.kind === 'meme' && isImageMime)) {
        if (!isImageMime) {
          issues.push({ code: 'TEMPLATE_MEDIA_UNSUPPORTED', message: `Медиа ${row.id}: MIME не входит в allowlist изображений`, ...ctx });
          continue;
        }
        if (row.size > c.TEMPLATE_MEDIA_MAX_IMAGE_BYTES) {
          issues.push({ code: 'TEMPLATE_MEDIA_TOO_LARGE', message: `Медиа ${row.id}: размер изображения превышает лимит`, ...ctx });
        }
        if (
          row.width === null ||
          row.height === null ||
          row.width <= 0 ||
          row.height <= 0 ||
          row.width > c.TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX ||
          row.height > c.TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX
        ) {
          issues.push({ code: 'TEMPLATE_MEDIA_TOO_LARGE', message: `Медиа ${row.id}: сторона изображения вне лимита`, ...ctx });
        }
      } else if (row.kind === 'video' || row.kind === 'author_video' || (row.kind === 'meme' && isVideoMime)) {
        if (!isVideoMime) {
          issues.push({ code: 'TEMPLATE_MEDIA_UNSUPPORTED', message: `Медиа ${row.id}: MIME не входит в allowlist видео`, ...ctx });
          continue;
        }
        if (row.size > c.TEMPLATE_MEDIA_MAX_VIDEO_BYTES) {
          issues.push({ code: 'TEMPLATE_MEDIA_TOO_LARGE', message: `Медиа ${row.id}: размер видео превышает лимит`, ...ctx });
        }
        if (
          row.width === null ||
          row.height === null ||
          row.width <= 0 ||
          row.height <= 0 ||
          row.width > MAX_VIDEO_SIDE_PX ||
          row.height > MAX_VIDEO_SIDE_PX
        ) {
          issues.push({ code: 'TEMPLATE_MEDIA_TOO_LARGE', message: `Медиа ${row.id}: разрешение видео вне лимита`, ...ctx });
        }
        if (
          row.durationSec === null ||
          row.durationSec < 1 ||
          row.durationSec > c.TEMPLATE_MEDIA_MAX_VIDEO_DURATION_SEC + 0.001
        ) {
          issues.push({ code: 'TEMPLATE_MEDIA_TOO_LARGE', message: `Медиа ${row.id}: длительность видео вне лимита`, ...ctx });
        }
      } else {
        issues.push({ code: 'TEMPLATE_MEDIA_UNSUPPORTED', message: `Медиа ${row.id}: kind=${row.kind} не поддержан`, ...ctx });
      }
    }
    return issues;
  }

  /**
   * Валидация композиции версии вместе с состоянием медиа: структура + права/
   * активность/checksum/kind + лимиты. Возвращает карту ассетов для manifest v2.
   */
  async validateCompositionSpec(
    profileId: string,
    spec: TemplateSpec,
  ): Promise<{ issues: CompositionIssue[]; assets: CompositionAssetMap }> {
    const ids = compositionAssetIds(spec.composition).filter((id) => UUID_RE.test(id));
    const rows = await this.loadAssetRows(profileId, ids);
    const assets = new Map<string, CompositionAssetMeta>();
    for (const row of rows) assets.set(row.id, this.metaFromRow(row));
    const issues = validateCompositionVersion(spec, assets);
    if (issues.length === 0) issues.push(...this.validateAssetLimits(rows));
    return { issues, assets };
  }
}
