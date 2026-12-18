import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, desc, eq, lt, or } from 'drizzle-orm';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { musicTracks, type MusicTrackRow } from '../database/schema';
import { AppError, ForbiddenError, IdempotencyConflictError, NotFoundError, ValidationError } from '../common/errors';
import { hashRequest, requireIdempotencyKey } from '../common/idempotency';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.port';
import { firstField, parseMultipart, MultipartError } from '../rag/multipart';
import { FfprobeUnavailableError, MediaProbeError, probeMedia } from './media-probe';
import type { AuthenticatedUser } from '../auth/auth.types';
import type { MusicTrackDto, PatchMusicTrackDto, ListMusicQueryDto, MusicUploadResponseDto } from './music.dto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    'audio/mpeg': '.mp3',
    'audio/mp4': '.m4a',
    'audio/aac': '.aac',
    'audio/ogg': '.ogg',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
  };
  return map[mime.toLowerCase()] ?? '.bin';
}

function normalizeMime(contentType: string, filename: string): string {
  const declared = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (declared && declared !== 'application/octet-stream') return declared;
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
  };
  return map[ext] ?? declared;
}

@Injectable()
export class MusicService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  private toDto(row: MusicTrackRow): MusicTrackDto {
    return {
      id: row.id,
      title: row.title,
      artist: row.artist,
      mood: row.mood,
      duration_sec: row.durationSec,
      mime: row.mime,
      size: row.size,
      checksum: row.checksum,
      rights: row.rights,
      rights_basis: row.rightsBasis,
      rights_confirmed: row.rightsConfirmed,
      status: row.status,
      created_by: row.createdBy,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    };
  }

  private async findByKey(userId: string, key: string): Promise<MusicTrackRow | undefined> {
    const rows = await this.database.db
      .select()
      .from(musicTracks)
      .where(and(eq(musicTracks.createdBy, userId), eq(musicTracks.idempotencyKey, key)))
      .limit(1);
    return rows[0];
  }

  async upload(
    user: AuthenticatedUser,
    body: unknown,
    contentTypeHeader: string,
    idempotencyKey: string | string[] | undefined,
    traceId: string,
  ): Promise<MusicUploadResponseDto> {
    if (user.role !== 'owner') throw new ForbiddenError('Загрузка музыки доступна только owner');
    const key = requireIdempotencyKey(idempotencyKey);
    const c = this.config.get();
    if (!Buffer.isBuffer(body)) throw new ValidationError('Ожидается multipart/form-data с файлом трека');
    let parsed;
    try {
      parsed = parseMultipart(body, contentTypeHeader);
    } catch (error) {
      throw new ValidationError(error instanceof MultipartError ? error.message : 'Некорректный multipart');
    }
    const fields = parsed.fields;
    const title = (firstField(fields, 'title') ?? '').trim();
    const artist = (firstField(fields, 'artist') ?? '').trim();
    const mood = (firstField(fields, 'mood') ?? '').trim();
    const rights = (firstField(fields, 'rights') ?? '').trim();
    const rightsBasis = (firstField(fields, 'rights_basis') ?? '').trim();
    const rightsConfirmed = (firstField(fields, 'rights_confirmed') ?? '').toLowerCase() === 'true';
    if (!title) throw new ValidationError('title обязателен');
    if (!rights || !rightsBasis || !rightsConfirmed) {
      throw new AppError('MUSIC_RIGHTS_REQUIRED', 400, 'Нужны rights, rights_basis и подтверждение прав (rights_confirmed=true)');
    }
    const file = parsed.file;
    if (!file || file.buffer.length === 0) throw new ValidationError('Файл трека обязателен');
    const mime = normalizeMime(file.contentType, file.filename);
    const allowed = c.MUSIC_ALLOWED_MIME.split(',').map((m) => m.trim().toLowerCase()).filter(Boolean);
    if (!allowed.includes(mime)) {
      throw new AppError('MUSIC_UNSUPPORTED', 415, `Неподдерживаемый тип аудио: ${mime || 'unknown'}`);
    }
    if (file.buffer.length > c.MUSIC_MAX_FILE_BYTES) {
      throw new AppError('MUSIC_FILE_TOO_LARGE', 413, 'Файл трека превышает допустимый размер');
    }
    const checksum = createHash('sha256').update(file.buffer).digest('hex');
    const requestHash = hashRequest({
      title,
      artist,
      mood,
      rights,
      rights_basis: rightsBasis,
      rights_confirmed: rightsConfirmed,
      checksum,
    });
    const existing = await this.findByKey(user.id, key);
    if (existing) {
      if (existing.requestHash !== requestHash) throw new IdempotencyConflictError();
      return { track_id: existing.id, status: existing.status, trace_id: traceId };
    }

    let durationSec: number | null = null;
    const tmpDir = fs.mkdtempSync(path.join(c.MUSIC_ALLOWED_MIME ? os.tmpdir() : os.tmpdir(), 'reels-music-'));
    const tmpFile = path.join(tmpDir, `track${extensionForMime(mime)}`);
    try {
      fs.writeFileSync(tmpFile, file.buffer);
      try {
        const probe = await probeMedia(tmpFile, c.FFPROBE_PATH);
        if (!probe.hasAudio) throw new AppError('MUSIC_UNSUPPORTED', 415, 'Файл не содержит аудиодорожки');
        durationSec = probe.durationSec ? Math.round(probe.durationSec) : null;
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (error instanceof FfprobeUnavailableError) {
          // API-образ может не иметь ffprobe: длительность остаётся неизвестной до проверки
          // в worker; тип/размер/права уже проверены. Не подменяем live-проверку fake-ом.
          durationSec = null;
        } else if (error instanceof MediaProbeError) {
          throw new AppError('MUSIC_UNSUPPORTED', 415, 'ffprobe не смог прочитать аудиофайл');
        } else {
          throw error;
        }
      }
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }

    const trackId = randomUUID();
    const storageKey = `${c.S3_MEDIA_PREFIX.replace(/\/+$/, '')}/music/${user.profileId}/${trackId}${extensionForMime(mime)}`;
    await this.storage.putObject({ key: storageKey, body: file.buffer, contentType: mime });
    const now = new Date();
    try {
      await this.database.db.insert(musicTracks).values({
        id: trackId,
        profileId: user.profileId,
        title,
        artist: artist || null,
        mood: mood || null,
        durationSec,
        mime,
        size: file.buffer.length,
        checksum,
        storageKey,
        rights,
        rightsBasis,
        rightsConfirmed,
        status: 'active',
        createdBy: user.id,
        createdAt: now,
        updatedAt: now,
        idempotencyKey: key,
        requestHash,
      });
    } catch {
      await this.storage.deleteObject(storageKey).catch(() => undefined);
      throw new AppError('INTERNAL_ERROR', 500, 'Не удалось сохранить метаданные трека');
    }
    return { track_id: trackId, status: 'active', trace_id: traceId };
  }

  async list(user: AuthenticatedUser, query: ListMusicQueryDto): Promise<{ items: MusicTrackDto[]; next_cursor: string | null }> {
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const conditions = [eq(musicTracks.profileId, user.profileId)];
    const status = user.role === 'owner' ? query.status : 'active';
    if (status) conditions.push(eq(musicTracks.status, status));
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      conditions.push(
        or(
          lt(musicTracks.createdAt, cursor.createdAt),
          and(eq(musicTracks.createdAt, cursor.createdAt), lt(musicTracks.id, cursor.id)),
        )!,
      );
    }
    const rows = await this.database.db
      .select()
      .from(musicTracks)
      .where(and(...conditions))
      .orderBy(desc(musicTracks.createdAt), desc(musicTracks.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const next =
      rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null;
    return { items: page.map((row) => this.toDto(row)), next_cursor: next };
  }

  async get(user: AuthenticatedUser, id: string): Promise<MusicTrackDto> {
    const row = await this.getRow(user, id);
    return this.toDto(row);
  }

  private async getRow(user: AuthenticatedUser, id: string): Promise<MusicTrackRow> {
    const rows = await this.database.db
      .select()
      .from(musicTracks)
      .where(and(eq(musicTracks.id, id), eq(musicTracks.profileId, user.profileId)))
      .limit(1);
    const row = rows[0];
    if (!row || (user.role !== 'owner' && row.status !== 'active')) throw new NotFoundError('Трек не найден');
    return row;
  }

  async patch(user: AuthenticatedUser, id: string, dto: PatchMusicTrackDto): Promise<MusicTrackDto> {
    if (user.role !== 'owner') throw new ForbiddenError('Управление музыкой доступно только owner');
    const row = await this.getRow(user, id);
    const patch: Partial<typeof musicTracks.$inferInsert> = { updatedAt: new Date() };
    if (dto.title !== undefined) patch.title = dto.title.trim();
    if (dto.artist !== undefined) patch.artist = dto.artist.trim() || null;
    if (dto.mood !== undefined) patch.mood = dto.mood.trim() || null;
    if (dto.rights !== undefined) patch.rights = dto.rights.trim();
    if (dto.rights_basis !== undefined) patch.rightsBasis = dto.rights_basis.trim();
    if (dto.rights_confirmed !== undefined) patch.rightsConfirmed = dto.rights_confirmed;
    if (dto.status !== undefined) patch.status = dto.status;
    if (patch.status === 'active' && (patch.rightsConfirmed ?? row.rightsConfirmed) !== true) {
      throw new AppError('MUSIC_RIGHTS_REQUIRED', 400, 'Нельзя активировать трек без подтверждённых прав');
    }
    const [updated] = await this.database.db
      .update(musicTracks)
      .set(patch)
      .where(eq(musicTracks.id, id))
      .returning();
    return this.toDto(updated!);
  }

  async archive(user: AuthenticatedUser, id: string): Promise<MusicTrackDto> {
    if (user.role !== 'owner') throw new ForbiddenError('Управление музыкой доступно только owner');
    await this.getRow(user, id);
    const [updated] = await this.database.db
      .update(musicTracks)
      .set({ status: 'archived', updatedAt: new Date() })
      .where(eq(musicTracks.id, id))
      .returning();
    return this.toDto(updated!);
  }

  async file(user: AuthenticatedUser, id: string): Promise<{ body: Buffer; mime: string; filename: string }> {
    if (user.role !== 'owner') throw new ForbiddenError('Скачивание музыки доступно только owner');
    const row = await this.getRow(user, id);
    const body = await this.storage.getObject(row.storageKey);
    return {
      body,
      mime: row.mime,
      filename: `music-${id}${extensionForMime(row.mime)}`,
    };
  }

  /** Для рендера: активный трек своего профиля с подтверждёнными правами. */
  async getActiveForRender(profileId: string, id: string): Promise<MusicTrackRow> {
    const rows = await this.database.db
      .select()
      .from(musicTracks)
      .where(and(eq(musicTracks.id, id), eq(musicTracks.profileId, profileId)))
      .limit(1);
    const row = rows[0];
    if (!row || row.status !== 'active') throw new NotFoundError('Активный трек не найден');
    if (!row.rightsConfirmed) throw new AppError('MUSIC_RIGHTS_REQUIRED', 400, 'У трека не подтверждены права');
    return row;
  }
}
