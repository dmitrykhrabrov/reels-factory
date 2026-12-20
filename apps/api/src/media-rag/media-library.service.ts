import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import {
  MEDIA_ASSET_KINDS,
  MEDIA_ASSET_SOURCES,
  MEDIA_ASSET_TEXT_FIELDS,
  MEDIA_ASSET_STATUSES,
  type MediaAssetDto,
  type MediaAssetKind,
  type MediaAssetSource,
  type MediaAssetStatus,
  type MediaAssetTextField,
} from '@reels/contracts';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { jobArtifacts, jobs, mediaAssetTexts, mediaAssets, type MediaAssetRow } from '../database/schema';
import { EMBEDDING_CLIENT, type EmbeddingClient } from '../ai/embedding.port';
import { EventsService } from '../events/events.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.port';
import { AppError, ForbiddenError, NotFoundError, ValidationError } from '../common/errors';
import { hashRequest } from '../common/idempotency';
import { probeMedia } from '../media/media-probe';
import { probeImage } from '../template-media/image-probe';
import { parseMultipart, firstField, MultipartError } from '../rag/multipart';
import type { AuthenticatedUser } from '../auth/auth.types';

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/ogg': '.ogg',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
};

interface ImportTextField {
  field: MediaAssetTextField;
  language?: string;
  ordinal?: number;
  text: string;
}

export interface MediaImportResult {
  asset_id: string;
  checksum: string;
  status: MediaAssetStatus;
  created: boolean;
  trace_id: string;
}

export interface MediaListQuery {
  kind?: string;
  source?: string;
  status?: string;
  cursor?: string;
  limit?: number;
}

function extensionForMime(mime: string): string {
  return MIME_EXTENSIONS[mime] ?? '.bin';
}

interface ByteRange {
  start: number;
  end: number;
}

function parseByteRange(header: string | undefined, total: number): ByteRange | 'invalid' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';
  const startRaw = match[1] ?? '';
  const endRaw = match[2] ?? '';
  if (startRaw === '' && endRaw === '') return 'invalid';
  let start: number;
  let end: number;
  if (startRaw === '') {
    const suffix = Number(endRaw);
    if (!Number.isInteger(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(startRaw);
    end = endRaw === '' ? total - 1 : Number(endRaw);
    if (!Number.isInteger(start) || !Number.isInteger(end)) return 'invalid';
  }
  if (start < 0 || end < start || start >= total) return 'invalid';
  return { start, end: Math.min(end, total - 1) };
}

function truthy(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return ['true', '1', 'yes'].includes(value.trim().toLowerCase());
  return false;
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function parseJsonObject(value: string | undefined, field: string): Record<string, unknown> {
  if (value === undefined || value.trim() === '') return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new ValidationError(`Поле ${field} должно быть JSON-объектом`);
  }
}

/**
 * Owner-контур медиа-библиотеки (TZ §2, §7.1, ADR-025): импорт одиночного файла
 * (multipart), дедуп по профилю+источнику+checksum, приватный S3-префикс, ffprobe
 * для длительности видео/музыки, права/owner_risk, идемпотентная индексация e5/768 + FTS.
 * API/worker не скачивают медиа из внешней сети.
 */
@Injectable()
export class MediaLibraryService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    @Inject(EMBEDDING_CLIENT) private readonly embeddings: EmbeddingClient,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    private readonly events: EventsService,
  ) {}

  private assertOwner(user: AuthenticatedUser): void {
    if (user.role !== 'owner') throw new ForbiddenError('Управление медиа-библиотекой доступно только owner');
  }

  async importUpload(
    user: AuthenticatedUser,
    rawBody: unknown,
    contentType: string,
    idempotencyKey: string,
    traceId: string,
  ): Promise<MediaImportResult> {
    this.assertOwner(user);
    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      throw new ValidationError('Заголовок Idempotency-Key обязателен');
    }
    if (!Buffer.isBuffer(rawBody)) throw new ValidationError('Ожидается multipart/form-data с файлом');
    let parsed;
    try {
      parsed = parseMultipart(rawBody, contentType);
    } catch (error) {
      if (error instanceof MultipartError) throw new ValidationError(error.message);
      throw error;
    }
    if (!parsed.file) throw new ValidationError('В multipart-запросе нет файла');
    const fields = parsed.fields;
    const metadata = parseJsonObject(firstField(fields, 'metadata'), 'metadata');
    const kindRaw = firstField(fields, 'kind') ?? metadata.kind;
    const sourceRaw = firstField(fields, 'source') ?? metadata.source;
    if (typeof kindRaw !== 'string' || !(MEDIA_ASSET_KINDS as readonly string[]).includes(kindRaw)) {
      throw new ValidationError(`kind: один из ${MEDIA_ASSET_KINDS.join(', ')}`);
    }
    if (typeof sourceRaw !== 'string' || !(MEDIA_ASSET_SOURCES as readonly string[]).includes(sourceRaw)) {
      throw new ValidationError(`source: один из ${MEDIA_ASSET_SOURCES.join(', ')}`);
    }
    const kind = kindRaw as MediaAssetKind;
    const source = sourceRaw as MediaAssetSource;

    const c = this.config.get();
    const mime = parsed.file.contentType.split(';')[0]!.trim().toLowerCase();
    const allowed = (
      kind === 'music'
        ? c.MEDIA_IMPORT_ALLOWED_AUDIO_MIME
        : kind === 'video_meme' || kind === 'photo_meme' || kind === 'photo'
          ? kind === 'video_meme'
            ? c.MEDIA_IMPORT_ALLOWED_VIDEO_MIME
            : c.MEDIA_IMPORT_ALLOWED_IMAGE_MIME
          : ''
    )
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    if (!allowed.includes(mime)) {
      throw new AppError('MEDIA_ASSET_UNSUPPORTED', 415, 'Недопустимый MIME для выбранного kind', { mime, kind });
    }
    if (parsed.file.buffer.length > c.MEDIA_IMPORT_MAX_FILE_BYTES) {
      throw new AppError('MEDIA_IMPORT_TOO_LARGE', 413, 'Файл превышает лимит импорта', {
        max_bytes: c.MEDIA_IMPORT_MAX_FILE_BYTES,
      });
    }
    if (parsed.file.buffer.length === 0) throw new ValidationError('Пустой файл');

    const buffer = parsed.file.buffer;
    const checksum = createHash('sha256').update(buffer).digest('hex');
    const requestHash = hashRequest({
      kind,
      source,
      checksum,
      source_id: stringField(firstField(fields, 'source_id') ?? (metadata.source_id as string | undefined)) ?? null,
    });

    // Идемпотентность по Idempotency-Key: тот же payload — реплей, другой — конфликт.
    const keyRows = await this.database.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.createdBy, user.id), eq(mediaAssets.idempotencyKey, idempotencyKey)))
      .limit(1);
    if (keyRows[0]) {
      if (keyRows[0].requestHash !== requestHash) {
        throw new AppError('IDEMPOTENCY_CONFLICT', 409, 'Idempotency-Key уже использован с другим payload');
      }
      return {
        asset_id: keyRows[0].id,
        checksum: keyRows[0].checksum,
        status: keyRows[0].status,
        created: false,
        trace_id: traceId,
      };
    }
    // Дедуп по источнику+checksum: повторный импорт не создаёт дублей.
    // Telegram original/reels — единый пул после дедупа по checksum; source
    // первого импорта сохраняется, дубль из другого канала не создаётся.
    const telegramSource = source === 'telegram-original' || source === 'telegram-reels';
    const duplicateRows = await this.database.db
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.profileId, user.profileId),
          eq(mediaAssets.checksum, checksum),
          telegramSource
            ? or(eq(mediaAssets.source, 'telegram-original'), eq(mediaAssets.source, 'telegram-reels'))
            : eq(mediaAssets.source, source),
        ),
      )
      .limit(1);
    if (duplicateRows[0]) {
      return {
        asset_id: duplicateRows[0].id,
        checksum: duplicateRows[0].checksum,
        status: duplicateRows[0].status,
        created: false,
        trace_id: traceId,
      };
    }

    const language = stringField(firstField(fields, 'language')) ?? stringField(metadata.language as string) ?? 'ru';
    const title = firstField(fields, 'title') ?? stringField(metadata.title as string) ?? parsed.file.filename ?? '';
    const description = firstField(fields, 'description') ?? stringField(metadata.description as string) ?? '';
    const tags = this.parseTags(firstField(fields, 'tags') ?? metadata.tags);
    const texts = this.parseTexts(metadata, title, description, tags, language);

    const rightsConfirmed = truthy(firstField(fields, 'rights_confirmed') ?? metadata.rights_confirmed);
    const ownerRisk = truthy(firstField(fields, 'owner_risk') ?? metadata.owner_risk);
    if (rightsConfirmed && ownerRisk) {
      throw new AppError('MEDIA_ASSET_RIGHTS_REQUIRED', 422, 'owner_risk — явное исключение, не rights_confirmed=true', {});
    }
    const rights = firstField(fields, 'rights') ?? stringField(metadata.rights as string) ?? '';
    const rightsBasis = firstField(fields, 'rights_basis') ?? stringField(metadata.rights_basis as string) ?? '';
    const ownerRiskBasis = firstField(fields, 'owner_risk_basis') ?? stringField(metadata.owner_risk_basis as string) ?? '';
    if (ownerRisk && ownerRiskBasis.trim().length === 0 && rightsBasis.trim().length === 0) {
      throw new ValidationError('owner_risk требует основания (owner_risk_basis/rights_basis)');
    }
    if (rightsConfirmed && rightsBasis.trim().length === 0) {
      throw new ValidationError('rights_confirmed требует основания (rights_basis)');
    }
    const license = firstField(fields, 'license') ?? stringField(metadata.license as string) ?? null;
    const licenseUrl = firstField(fields, 'license_url') ?? stringField(metadata.license_url as string) ?? null;
    const attribution = firstField(fields, 'attribution') ?? stringField(metadata.attribution as string) ?? null;
    const toxicFlag = truthy(firstField(fields, 'toxic_flag') ?? firstField(fields, 'toxic') ?? metadata.toxic_flag);
    const nsfwFlag = truthy(firstField(fields, 'nsfw_flag') ?? firstField(fields, 'nsfw') ?? metadata.nsfw_flag);
    const sourceId = firstField(fields, 'source_id') ?? stringField(metadata.source_id as string) ?? null;

    let width: number | null = null;
    let height: number | null = null;
    let durationSec: number | null = null;
    if (mime.startsWith('image/')) {
      const image = probeImage(buffer);
      width = image?.width ?? null;
      height = image?.height ?? null;
    }
    if (mime.startsWith('video/') || mime.startsWith('audio/')) {
      durationSec = await this.probeDuration(buffer, mime);
      if (durationSec === null) {
        throw new AppError(
          'MEDIA_ASSET_DURATION_REQUIRED',
          422,
          'Длительность видео/аудио обязательна (ffprobe)',
          { kind, mime },
        );
      }
    }

    const id = randomUUID();
    const prefix = c.S3_MEDIA_LIBRARY_PREFIX.replace(/\/+$/, '');
    const storageKey = `${prefix}/${user.profileId}/${id}${extensionForMime(mime)}`;
    try {
      await this.storage.putObject({ key: storageKey, body: buffer, contentType: mime });
    } catch {
      throw new AppError('MEDIA_IMPORT_FAILED', 500, 'Не удалось сохранить файл в приватное хранилище');
    }

    const now = new Date();
    const rightsOk = rightsConfirmed || ownerRisk;
    const initialStatus: MediaAssetStatus = rightsOk ? 'imported' : 'imported';
    const rows = await this.database.db
      .insert(mediaAssets)
      .values({
        id,
        profileId: user.profileId,
        kind,
        source,
        sourceId,
        title: title.trim(),
        description: description.trim(),
        language,
        tags,
        storageKey,
        mime,
        size: buffer.length,
        checksum,
        width,
        height,
        durationSec,
        license,
        licenseUrl,
        rights,
        rightsBasis,
        rightsConfirmed,
        ownerRisk,
        ownerRiskBasis,
        ...(ownerRisk ? { ownerRiskBy: user.id, ownerRiskAt: now } : {}),
        attribution,
        toxicFlag,
        nsfwFlag,
        status: initialStatus,
        createdBy: user.id,
        importedAt: now,
        idempotencyKey,
        requestHash,
      })
      .returning();
    const asset = rows[0]!;
    if (texts.length > 0) {
      await this.database.db.insert(mediaAssetTexts).values(
        texts.map((text) => ({
          assetId: id,
          profileId: user.profileId,
          language: text.language ?? language,
          field: text.field,
          ordinal: text.ordinal ?? 0,
          text: text.text,
        })),
      );
    }
    await this.appendMediaEvent(traceId, user.profileId, 'media.imported', 'completed', {
      asset_id: id,
      kind,
      source,
      rights_confirmed: rightsConfirmed,
      owner_risk: ownerRisk,
    });

    if (!rightsOk) {
      return { asset_id: id, checksum, status: 'imported', created: true, trace_id: traceId };
    }
    const indexResult = await this.indexAsset(user.profileId, asset, texts, traceId);
    return {
      asset_id: id,
      checksum,
      status: indexResult ? 'active' : 'failed',
      created: true,
      trace_id: traceId,
    };
  }

  private parseTags(value: unknown): string[] {
    if (Array.isArray(value)) {
      return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()).slice(0, 50);
    }
    if (typeof value === 'string' && value.trim().length > 0) {
      return value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
        .slice(0, 50);
    }
    return [];
  }

  private parseTexts(
    metadata: Record<string, unknown>,
    title: string,
    description: string,
    tags: string[],
    language: string,
  ): ImportTextField[] {
    const raw = metadata.texts;
    const out: ImportTextField[] = [];
    const seen = new Set<string>();
    if (Array.isArray(raw)) {
      for (const [index, item] of raw.entries()) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Record<string, unknown>;
        const field = entry.field;
        const text = entry.text;
        if (typeof field !== 'string' || !(MEDIA_ASSET_TEXT_FIELDS as readonly string[]).includes(field)) {
          throw new ValidationError(`metadata.texts/${index}/field: недопустимое поле`);
        }
        if (typeof text !== 'string' || text.trim().length === 0) continue;
        const ordinal = typeof entry.ordinal === 'number' && Number.isInteger(entry.ordinal) ? entry.ordinal : index;
        const key = `${field}:${ordinal}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          field: field as MediaAssetTextField,
          language: typeof entry.language === 'string' && entry.language.trim() ? entry.language.trim() : language,
          ordinal,
          text: text.trim(),
        });
      }
    }
    const add = (field: MediaAssetTextField, text: string): void => {
      if (text.trim().length === 0) return;
      // Не дублируем то, что уже пришло в metadata.texts.
      if (out.some((item) => item.field === field && item.text === text.trim())) return;
      const nextOrdinal =
        out.filter((item) => item.field === field).reduce((max, item) => Math.max(max, item.ordinal ?? 0), -1) + 1;
      out.push({ field, language, ordinal: nextOrdinal, text: text.trim() });
    };
    add('title', title);
    add('description', description);
    for (const tag of tags) add('tag', tag);
    return out;
  }

  private async probeDuration(buffer: Buffer, mime: string): Promise<number | null> {
    const c = this.config.get();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-media-import-'));
    const filePath = path.join(dir, `source${extensionForMime(mime)}`);
    try {
      fs.writeFileSync(filePath, buffer);
      const probe = await probeMedia(filePath, c.FFPROBE_PATH);
      return probe.durationSec !== null && Number.isFinite(probe.durationSec) && probe.durationSec > 0
        ? probe.durationSec
        : null;
    } catch {
      return null;
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  private searchTextOf(asset: MediaAssetRow, texts: ImportTextField[] | null): string {
    const parts: string[] = [];
    if (asset.title.trim()) parts.push(asset.title.trim());
    if (asset.description.trim()) parts.push(asset.description.trim());
    for (const text of texts ?? []) parts.push(text.text);
    return [...new Set(parts)].join('\n').slice(0, 8000);
  }

  private async loadTexts(assetId: string): Promise<ImportTextField[]> {
    const rows = await this.database.db
      .select()
      .from(mediaAssetTexts)
      .where(eq(mediaAssetTexts.assetId, assetId));
    return rows.map((row) => ({
      field: row.field,
      language: row.language,
      ordinal: row.ordinal,
      text: row.text,
    }));
  }

  /**
   * Переиндексация e5/768 + FTS. Идемпотентна: upsert по asset_id; при ошибке
   * статус failed с причиной, часть индекса не становится active.
   */
  private async indexAsset(
    profileId: string,
    asset: MediaAssetRow,
    texts: ImportTextField[] | null,
    traceId: string,
  ): Promise<boolean> {
    const c = this.config.get();
    const searchText = this.searchTextOf(asset, texts);
    if (searchText.trim().length === 0) {
      await this.database.db
        .update(mediaAssets)
        .set({ status: 'failed', lastError: 'MEDIA_INDEX_FAILED: пустой поисковый текст' })
        .where(eq(mediaAssets.id, asset.id));
      await this.appendMediaEvent(traceId, profileId, 'media.failed', 'failed', {
        asset_id: asset.id,
        reason: 'MEDIA_INDEX_FAILED',
      });
      return false;
    }
    try {
      const embedded = await this.embeddings.embed([searchText], { purpose: 'passage' });
      const vector = embedded.vectors[0];
      if (!vector) throw new Error('embedding missing');
      const now = new Date();
      await this.database.pool.query(
        `INSERT INTO media_search_index
           (asset_id, profile_id, language, search_text, search_tsv, embedding_e5,
            embedding_model, embedding_revision, source_checksum, indexed_at)
         VALUES ($1, $2, $3, $4,
                 to_tsvector('russian', $4) || to_tsvector('english', $4) || to_tsvector('simple', $4),
                 $5::vector, $6, $7, $8, $9)
         ON CONFLICT (asset_id) DO UPDATE SET
           profile_id = EXCLUDED.profile_id,
           language = EXCLUDED.language,
           search_text = EXCLUDED.search_text,
           search_tsv = EXCLUDED.search_tsv,
           embedding_e5 = EXCLUDED.embedding_e5,
           embedding_model = EXCLUDED.embedding_model,
           embedding_revision = EXCLUDED.embedding_revision,
           source_checksum = EXCLUDED.source_checksum,
           indexed_at = EXCLUDED.indexed_at`,
        [
          asset.id,
          profileId,
          asset.language,
          searchText,
          JSON.stringify(vector),
          this.embeddings.model,
          c.EMBEDDING_MODEL_REVISION ?? null,
          asset.checksum,
          now,
        ],
      );
      await this.database.db
        .update(mediaAssets)
        .set({ status: 'active', indexedAt: now, lastError: null })
        .where(eq(mediaAssets.id, asset.id));
      await this.appendMediaEvent(traceId, profileId, 'media.indexed', 'completed', {
        asset_id: asset.id,
        kind: asset.kind,
        embedding_model: this.embeddings.model,
        embedding_dimensions: this.embeddings.dimensions,
      });
      return true;
    } catch {
      await this.database.db
        .update(mediaAssets)
        .set({ status: 'failed', lastError: 'MEDIA_INDEX_FAILED' })
        .where(eq(mediaAssets.id, asset.id));
      await this.appendMediaEvent(traceId, profileId, 'media.failed', 'failed', {
        asset_id: asset.id,
        reason: 'MEDIA_INDEX_FAILED',
      });
      return false;
    }
  }

  private async appendMediaEvent(
    traceId: string,
    profileId: string,
    event: string,
    status: string,
    payload: Record<string, unknown>,
    errorCode?: string,
  ): Promise<void> {
    await this.events
      .append(this.database.db, {
        jobId: null,
        traceId,
        event,
        status,
        errorCode: errorCode ?? null,
        payload: { ...payload, profile_id: profileId },
      })
      .catch(() => undefined);
  }

  private toDto(row: MediaAssetRow, texts?: string[]): MediaAssetDto {
    void texts;
    return {
      id: row.id,
      profile_id: row.profileId,
      kind: row.kind,
      source: row.source,
      source_id: row.sourceId,
      title: row.title,
      description: row.description,
      language: row.language,
      tags: row.tags ?? [],
      mime: row.mime,
      size: row.size,
      checksum: row.checksum,
      width: row.width,
      height: row.height,
      duration_sec: row.durationSec === null ? null : Number(row.durationSec),
      license: row.license,
      license_url: row.licenseUrl,
      rights: row.rights,
      rights_basis: row.rightsBasis,
      rights_confirmed: row.rightsConfirmed,
      owner_risk: row.ownerRisk,
      owner_risk_basis: row.ownerRiskBasis,
      owner_risk_by: row.ownerRiskBy,
      owner_risk_at: row.ownerRiskAt ? row.ownerRiskAt.toISOString() : null,
      attribution: row.attribution,
      toxic_flag: row.toxicFlag,
      nsfw_flag: row.nsfwFlag,
      status: row.status,
      created_by: row.createdBy,
      created_at: row.createdAt.toISOString(),
      imported_at: row.importedAt ? row.importedAt.toISOString() : null,
      indexed_at: row.indexedAt ? row.indexedAt.toISOString() : null,
      last_error: row.lastError,
    };
  }

  private async getRow(user: AuthenticatedUser, id: string): Promise<MediaAssetRow> {
    const rows = await this.database.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.id, id), eq(mediaAssets.profileId, user.profileId)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new NotFoundError('Медиа-ассет не найден');
    return row;
  }

  async get(user: AuthenticatedUser, id: string): Promise<MediaAssetDto> {
    this.assertOwner(user);
    return this.toDto(await this.getRow(user, id));
  }

  async list(user: AuthenticatedUser, query: MediaListQuery): Promise<{ items: MediaAssetDto[]; next_cursor: string | null }> {
    this.assertOwner(user);
    if (query.kind !== undefined && !(MEDIA_ASSET_KINDS as readonly string[]).includes(query.kind)) {
      throw new ValidationError(`kind: один из ${MEDIA_ASSET_KINDS.join(', ')}`);
    }
    if (query.source !== undefined && !(MEDIA_ASSET_SOURCES as readonly string[]).includes(query.source)) {
      throw new ValidationError(`source: один из ${MEDIA_ASSET_SOURCES.join(', ')}`);
    }
    if (query.status !== undefined && !(MEDIA_ASSET_STATUSES as readonly string[]).includes(query.status)) {
      throw new ValidationError(`status: один из ${MEDIA_ASSET_STATUSES.join(', ')}`);
    }
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const conditions = [eq(mediaAssets.profileId, user.profileId)];
    if (query.kind) conditions.push(eq(mediaAssets.kind, query.kind as MediaAssetKind));
    if (query.source) conditions.push(eq(mediaAssets.source, query.source as MediaAssetSource));
    if (query.status) conditions.push(eq(mediaAssets.status, query.status as MediaAssetStatus));
    let cursorCondition = sql`true`;
    if (query.cursor) {
      try {
        const parsed = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')) as { c?: string; i?: string };
        if (!parsed.c || !parsed.i) throw new Error('bad');
        const date = new Date(parsed.c);
        if (Number.isNaN(date.getTime())) throw new Error('bad');
        cursorCondition = sql`(${mediaAssets.createdAt}, ${mediaAssets.id}) < (${date.toISOString()}::timestamptz, ${parsed.i}::uuid)`;
      } catch {
        throw new ValidationError('Некорректный курсор пагинации');
      }
    }
    const rows = await this.database.db
      .select()
      .from(mediaAssets)
      .where(and(...conditions, cursorCondition))
      .orderBy(desc(mediaAssets.createdAt), desc(mediaAssets.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    const last = page[page.length - 1];
    return {
      items: page.map((row) => this.toDto(row)),
      next_cursor:
        hasMore && last
          ? Buffer.from(JSON.stringify({ c: last.createdAt.toISOString(), i: last.id }), 'utf8').toString('base64url')
          : null,
    };
  }

  private async serveAsset(
    row: MediaAssetRow,
    rangeHeader: string | undefined,
    traceId: string,
  ): Promise<{ status: 200 | 206 | 416; body: Buffer; headers: Record<string, string> }> {
    let body: Buffer;
    try {
      body = await this.storage.getObject(row.storageKey);
    } catch {
      throw new AppError('MEDIA_ASSET_NOT_FOUND', 404, 'Файл медиа недоступен');
    }
    const total = body.length;
    const range = parseByteRange(rangeHeader, total);
    const baseHeaders: Record<string, string> = {
      'content-type': row.mime,
      'content-disposition': `inline; filename="media-${row.id}${extensionForMime(row.mime)}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'accept-ranges': 'bytes',
    };
    if (range === 'invalid') {
      return {
        status: 416,
        body: Buffer.from(
          JSON.stringify({
            error: { code: 'MEDIA_ASSET_UNSUPPORTED', message: 'Недопустимый диапазон байт', trace_id: traceId },
          }),
          'utf8',
        ),
        headers: { ...baseHeaders, 'content-type': 'application/json; charset=utf-8', 'content-range': `bytes */${total}` },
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
    return { status: 200, body, headers: { ...baseHeaders, 'content-length': String(total) } };
  }

  async file(
    user: AuthenticatedUser,
    id: string,
    rangeHeader: string | undefined,
    traceId: string,
  ): Promise<{ status: 200 | 206 | 416; body: Buffer; headers: Record<string, string> }> {
    this.assertOwner(user);
    const row = await this.getRow(user, id);
    return this.serveAsset(row, rangeHeader, traceId);
  }

  /**
   * Job-scoped файл storyboard: owner (свой профиль) или author этого job;
   * только если asset выбран в storyboard.v3. Иначе 403/404.
   */
  async storyboardAssetFile(
    user: AuthenticatedUser,
    jobId: string,
    assetId: string,
    rangeHeader: string | undefined,
    traceId: string,
  ): Promise<{ status: 200 | 206 | 416; body: Buffer; headers: Record<string, string> }> {
    const jobRows = await this.database.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.profileId, user.profileId)))
      .limit(1);
    const job = jobRows[0];
    if (!job) throw new NotFoundError('Job не найден');
    if (user.role !== 'owner' && job.createdBy !== user.id) {
      throw new ForbiddenError('Файл storyboard доступен только владельцу или автору этого job');
    }
    const artifactRows = await this.database.db
      .select()
      .from(jobArtifacts)
      .where(and(eq(jobArtifacts.jobId, jobId), eq(jobArtifacts.stage, 'storyboard')))
      .limit(1);
    const artifact = artifactRows[0];
    if (!artifact) throw new NotFoundError('Storyboard не найден');
    const payload = artifact.payload as unknown as {
      scenes?: Array<{ media?: Array<{ asset_id?: string }> }>;
      audio?: { asset_id?: string } | null;
    };
    const selected = new Set<string>();
    for (const scene of payload.scenes ?? []) {
      for (const media of scene.media ?? []) {
        if (typeof media.asset_id === 'string') selected.add(media.asset_id);
      }
    }
    if (payload.audio && typeof payload.audio.asset_id === 'string') selected.add(payload.audio.asset_id);
    if (!selected.has(assetId)) {
      throw new AppError('MEDIA_ASSET_NOT_FOUND', 404, 'Ассет не выбран в storyboard этого job');
    }
    const row = await this.getRow(user, assetId);
    return this.serveAsset(row, rangeHeader, traceId);
  }

  async patch(
    user: AuthenticatedUser,
    id: string,
    input: Record<string, unknown>,
    traceId: string,
  ): Promise<MediaAssetDto> {
    this.assertOwner(user);
    const row = await this.getRow(user, id);
    const patch: Partial<typeof mediaAssets.$inferInsert> = {};
    if (typeof input.title === 'string') patch.title = input.title.trim();
    if (typeof input.description === 'string') patch.description = input.description.trim();
    if (typeof input.language === 'string' && input.language.trim()) patch.language = input.language.trim();
    if (input.tags !== undefined) patch.tags = this.parseTags(input.tags);
    if (typeof input.license === 'string' || input.license === null) patch.license = input.license as string | null;
    if (typeof input.license_url === 'string' || input.license_url === null) patch.licenseUrl = input.license_url as string | null;
    if (typeof input.rights === 'string') patch.rights = input.rights;
    if (typeof input.rights_basis === 'string') patch.rightsBasis = input.rights_basis;
    if (typeof input.attribution === 'string' || input.attribution === null) patch.attribution = input.attribution as string | null;
    if (typeof input.toxic_flag === 'boolean') patch.toxicFlag = input.toxic_flag;
    if (typeof input.nsfw_flag === 'boolean') patch.nsfwFlag = input.nsfw_flag;
    if (typeof input.rights_confirmed === 'boolean') patch.rightsConfirmed = input.rights_confirmed;
    if (typeof input.owner_risk === 'boolean') {
      patch.ownerRisk = input.owner_risk;
      if (input.owner_risk) {
        patch.ownerRiskBy = user.id;
        patch.ownerRiskAt = new Date();
        patch.ownerRiskBasis =
          typeof input.owner_risk_basis === 'string' ? input.owner_risk_basis : row.ownerRiskBasis;
      } else if (typeof input.owner_risk_basis === 'string') {
        patch.ownerRiskBasis = input.owner_risk_basis;
      }
    } else if (typeof input.owner_risk_basis === 'string') {
      patch.ownerRiskBasis = input.owner_risk_basis;
    }
    if (typeof input.status === 'string') {
      if (input.status !== 'archived' && input.status !== 'active') {
        throw new ValidationError('status: допускается archived | active');
      }
      patch.status = input.status as MediaAssetStatus;
    }
    const nextRightsConfirmed = patch.rightsConfirmed ?? row.rightsConfirmed;
    const nextOwnerRisk = patch.ownerRisk ?? row.ownerRisk;
    if (nextRightsConfirmed && nextOwnerRisk) {
      throw new AppError('MEDIA_ASSET_RIGHTS_REQUIRED', 422, 'owner_risk — явное исключение, не rights_confirmed=true', {});
    }
    if (patch.status === 'active' && !nextRightsConfirmed && !nextOwnerRisk) {
      throw new AppError('MEDIA_ASSET_RIGHTS_REQUIRED', 422, 'Без подтверждённых прав или owner_risk ассет не активен');
    }
    const updatedRows = await this.database.db
      .update(mediaAssets)
      .set({ ...patch, lastError: patch.status === 'active' ? row.lastError : row.lastError })
      .where(and(eq(mediaAssets.id, id), eq(mediaAssets.profileId, user.profileId)))
      .returning();
    let updated = updatedRows[0]!;
    const rightsOk = nextRightsConfirmed || nextOwnerRisk;
    const effectiveStatus = patch.status ?? updated.status;
    if (effectiveStatus !== 'archived' && rightsOk) {
      const texts = await this.loadTexts(id);
      const indexed = await this.indexAsset(user.profileId, updated, texts, traceId);
      updated = (await this.getRow(user, id)) ?? updated;
      if (indexed) {
        await this.appendMediaEvent(traceId, user.profileId, 'media.rights.updated', 'completed', {
          asset_id: id,
          rights_confirmed: nextRightsConfirmed,
          owner_risk: nextOwnerRisk,
        });
      }
    } else if (effectiveStatus === 'archived') {
      await this.appendMediaEvent(traceId, user.profileId, 'media.archived', 'completed', { asset_id: id });
    } else if (!rightsOk) {
      // Отзыв прав/owner_risk делает ассет неактивным (поиск/рендер его не видят).
      const deactivated = await this.database.db
        .update(mediaAssets)
        .set({ status: 'imported' })
        .where(and(eq(mediaAssets.id, id), eq(mediaAssets.profileId, user.profileId)))
        .returning();
      updated = deactivated[0] ?? updated;
      await this.appendMediaEvent(traceId, user.profileId, 'media.rights.updated', 'completed', {
        asset_id: id,
        rights_confirmed: nextRightsConfirmed,
        owner_risk: nextOwnerRisk,
        deactivated: true,
      });
    }
    return this.toDto(updated);
  }

  async reindex(user: AuthenticatedUser, id: string, traceId: string): Promise<MediaAssetDto> {
    this.assertOwner(user);
    const row = await this.getRow(user, id);
    if (row.status === 'archived') {
      throw new AppError('MEDIA_ASSET_INACTIVE', 409, 'Архивный ассет не переиндексируется');
    }
    if (!row.rightsConfirmed && !row.ownerRisk) {
      throw new AppError('MEDIA_ASSET_RIGHTS_REQUIRED', 422, 'Нет подтверждённых прав или owner_risk');
    }
    const texts = await this.loadTexts(id);
    const ok = await this.indexAsset(user.profileId, row, texts, traceId);
    if (!ok) throw new AppError('MEDIA_INDEX_FAILED', 500, 'Не удалось переиндексировать ассет', { asset_id: id });
    await this.appendMediaEvent(traceId, user.profileId, 'media.reindexed', 'completed', { asset_id: id });
    return this.toDto(await this.getRow(user, id));
  }

  /** Загрузка метаданных ассетов для валидации storyboard (без storage_key наружу). */
  async loadAssetsByIds(profileId: string, ids: string[]): Promise<Map<string, MediaAssetRow>> {
    if (ids.length === 0) return new Map();
    const rows = await this.database.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.profileId, profileId), inArray(mediaAssets.id, ids)));
    return new Map(rows.map((row) => [row.id, row]));
  }
}

// crypto.randomUUID доступен через глобальный crypto Node 20; явный импорт не нужен.
