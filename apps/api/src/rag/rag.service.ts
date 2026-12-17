import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, lt, or } from 'drizzle-orm';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import {
  profiles,
  ragDocumentVersions,
  ragDocuments,
  ragIndexOutbox,
  type RagDocumentRow,
  type RagDocumentVersionRow,
} from '../database/schema';
import { ForbiddenError, IdempotencyConflictError, ValidationError } from '../common/errors';
import { hashRequest, requireIdempotencyKey } from '../common/idempotency';
import { OutboxService } from '../queue/outbox.service';
import { RagEventsService } from './rag-events.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.port';
import { countPdfPages } from './extract';
import { MultipartError, firstField, parseMultipart, type MultipartBody, type MultipartFile } from './multipart';
import {
  RagDocumentArchivedError,
  RagDocumentNotFoundError,
  RagFileTooLargeError,
  RagIndexInProgressError,
  RagPageLimitExceededError,
  RagPersonalDataDeniedError,
  RagRightsRequiredError,
  RagUnsupportedTypeError,
  RagVersionConflictError,
} from './rag-errors';
import type {
  RagDocumentDto,
  RagDocumentListDto,
  RagDocumentListQueryDto,
  RagDocumentVersionDto,
  RagReindexAcceptedDto,
  RagUploadAcceptedDto,
  PatchRagDocumentDto,
} from './rag.dto';

type DocKind = 'pdf' | 'docx' | 'txt';

interface FileKindInfo {
  kind: DocKind;
  mime: string;
  ext: string;
}

const KIND_BY_EXT: Record<string, FileKindInfo> = {
  '.pdf': { kind: 'pdf', mime: 'application/pdf', ext: '.pdf' },
  '.docx': {
    kind: 'docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: '.docx',
  },
  '.txt': { kind: 'txt', mime: 'text/plain', ext: '.txt' },
};
const LANGUAGE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAGS_JSON_LIMIT = 20;
const TAG_MAX = 50;

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function baseMime(contentType: string): string {
  return contentType.split(';')[0]!.trim().toLowerCase();
}

function stripControlChars(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 32 && code !== 127) out += ch;
  }
  return out;
}

function normalizeFileName(raw: string): string {
  const withoutPath = raw.replace(/\\/g, '/').split('/').pop() ?? 'file';
  const cleaned = stripControlChars(withoutPath).trim();
  return (cleaned || 'file').slice(0, 255);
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
    if (Number.isNaN(createdAt.getTime())) throw new Error('bad date');
    return { createdAt, id: parsed.i };
  } catch {
    throw new ValidationError('Некорректный курсор пагинации');
  }
}

function parseTags(fields: Record<string, string[]>): string[] {
  const out: string[] = [];
  for (const raw of fields.tags ?? []) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string') out.push(item.trim());
            else throw new Error('bad tag');
          }
          continue;
        }
      } catch {
        throw new ValidationError('Поле tags должно быть JSON-массивом строк или списком через запятую');
      }
    }
    for (const part of trimmed.split(',')) {
      const tag = part.trim();
      if (tag) out.push(tag);
    }
  }
  return validateTags(out);
}

function validateTags(tags: string[]): string[] {
  if (tags.length > TAGS_JSON_LIMIT) throw new ValidationError('Не более 20 тегов');
  for (const tag of tags) {
    if (tag.length === 0 || tag.length > TAG_MAX) throw new ValidationError('Тег должен быть длиной 1–50 символов');
  }
  return tags;
}

function requireField(fields: Record<string, string[]>, name: string, max: number): string {
  const value = firstField(fields, name)?.trim();
  if (!value) throw new ValidationError(`Поле ${name} обязательно`);
  if (value.length > max) throw new ValidationError(`Поле ${name} длиннее ${max} символов`);
  return value;
}

function isTrue(value: string | undefined): boolean {
  return value === 'true' || value === '1';
}

function detectKind(file: MultipartFile): FileKindInfo {
  const fileName = normalizeFileName(file.filename);
  const dot = fileName.lastIndexOf('.');
  const ext = dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
  const info = KIND_BY_EXT[ext];
  if (!info) throw new RagUnsupportedTypeError();
  const declared = baseMime(file.contentType);
  if (declared && declared !== 'application/octet-stream' && declared !== info.mime) {
    // text/plain допустим только для .txt; application/pdf — только для .pdf и т.д.
    throw new RagUnsupportedTypeError('MIME не соответствует расширению файла');
  }
  const bytes = file.buffer;
  if (info.kind === 'pdf') {
    if (bytes.length < 5 || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new RagUnsupportedTypeError('Файл не является PDF (magic mismatch)');
    }
  } else if (info.kind === 'docx') {
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
      throw new RagUnsupportedTypeError('Файл не является DOCX (magic mismatch)');
    }
  } else {
    if (bytes.subarray(0, 5).toString('latin1') === '%PDF-' || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
      throw new RagUnsupportedTypeError('Расширение .txt не соответствует содержимому');
    }
    if (bytes.subarray(0, 4096).includes(0)) {
      throw new RagUnsupportedTypeError('Текстовый файл содержит бинарные данные');
    }
  }
  return info;
}

interface ParsedUpload {
  fileName: string;
  info: FileKindInfo;
  file: MultipartFile;
  fields: Record<string, string[]>;
  title: string;
  author: string;
  language: string;
  version: string;
  rightsBasis: string;
  tags: string[];
  checksum: string;
  requestHash: string;
  fileSize: number;
}

@Injectable()
export class RagService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    private readonly events: RagEventsService,
    private readonly outbox: OutboxService,
  ) {}

  private assertOwner(user: AuthenticatedUser): void {
    if (user.role !== 'owner') {
      throw new ForbiddenError('Управление RAG-библиотекой доступно только owner');
    }
  }

  private parseUploadBody(
    body: unknown,
    contentType: string,
    options: { versionRequired: boolean; requestScope: string },
  ): ParsedUpload {
    if (!Buffer.isBuffer(body)) {
      throw new ValidationError('Ожидается multipart/form-data с файлом');
    }
    let parsed: MultipartBody;
    try {
      parsed = parseMultipart(body, contentType);
    } catch (error) {
      if (error instanceof MultipartError) throw new ValidationError(error.message);
      throw new ValidationError('Некорректный multipart-запрос');
    }
    const fields = parsed.fields;
    if (!parsed.file) throw new ValidationError('Файл обязателен (поле file)');
    const file = parsed.file;
    if (!file.buffer || file.buffer.length === 0) throw new ValidationError('Файл пуст');
    const c = this.config.get();
    if (file.buffer.length > c.RAG_MAX_FILE_BYTES) throw new RagFileTooLargeError();

    const rightsConfirmed = isTrue(firstField(fields, 'rights_confirmed'));
    if (!rightsConfirmed) throw new RagRightsRequiredError();
    const noPersonalData = isTrue(firstField(fields, 'no_personal_data'));
    if (!noPersonalData) throw new RagPersonalDataDeniedError();

    const title = requireField(fields, 'title', 300);
    const author = requireField(fields, 'author', 300);
    const language = requireField(fields, 'language', 20);
    if (!LANGUAGE_RE.test(language)) throw new ValidationError('Поле language должно быть ISO-подобным кодом (ru, en-US)');
    const version = requireField(fields, 'version', 50);
    const rightsBasis = requireField(fields, 'rights_basis', 500);
    const tags = parseTags(fields);
    const fileName = normalizeFileName(file.filename);
    const info = detectKind(file);

    if (info.kind === 'pdf') {
      const pages = countPdfPages(file.buffer);
      if (pages > c.RAG_MAX_PAGES) throw new RagPageLimitExceededError();
    }

    const checksum = sha256Hex(file.buffer);
    const requestHash = hashRequest({
      scope: options.requestScope,
      title,
      author,
      language,
      version,
      rights_basis: rightsBasis,
      rights_confirmed: true,
      no_personal_data: true,
      tags,
      file: { name: fileName, mime: info.mime, size: file.buffer.length, checksum },
    });
    return {
      fileName,
      info,
      file,
      fields,
      title,
      author,
      language,
      version,
      rightsBasis,
      tags,
      checksum,
      requestHash,
      fileSize: file.buffer.length,
    };
  }

  private storagePrefix(): string {
    const prefix = this.config.get().S3_PREFIX;
    return prefix.endsWith('/') ? prefix : `${prefix}/`;
  }

  private async findDocumentByKey(createdBy: string, key: string): Promise<RagDocumentRow | undefined> {
    const rows = await this.database.db
      .select()
      .from(ragDocuments)
      .where(and(eq(ragDocuments.createdBy, createdBy), eq(ragDocuments.idempotencyKey, key)))
      .limit(1);
    return rows[0];
  }

  private async findVersionByKey(createdBy: string, key: string): Promise<RagDocumentVersionRow | undefined> {
    const rows = await this.database.db
      .select()
      .from(ragDocumentVersions)
      .where(and(eq(ragDocumentVersions.createdBy, createdBy), eq(ragDocumentVersions.idempotencyKey, key)))
      .limit(1);
    return rows[0];
  }

  /**
   * POST /v1/knowledge/documents (multipart, owner, Idempotency-Key).
   * Файл — в приватный S3/MinIO; метаданные/статус/outbox/событие — одной транзакцией.
   */
  async uploadDocument(
    user: AuthenticatedUser,
    body: unknown,
    contentType: string,
    idempotencyKeyHeader: string | string[] | undefined,
    traceId: string,
  ): Promise<RagUploadAcceptedDto> {
    this.assertOwner(user);
    const key = requireIdempotencyKey(idempotencyKeyHeader);
    const parsed = this.parseUploadBody(body, contentType, { versionRequired: true, requestScope: 'document' });

    const existing = await this.findDocumentByKey(user.id, key);
    if (existing) {
      if (existing.requestHash !== parsed.requestHash) throw new IdempotencyConflictError();
      return { document_id: existing.id, version: existing.currentVersion, status: existing.status, trace_id: traceId };
    }

    const documentId = randomUUID();
    const versionId = randomUUID();
    const storageKey = `${this.storagePrefix()}${user.profileId}/${documentId}/${versionId}${parsed.info.ext}`;

    await this.storage.putObject({
      key: storageKey,
      body: parsed.file.buffer,
      contentType: parsed.info.mime,
    });

    try {
      await this.database.db.transaction(async (tx) => {
        await tx.insert(ragDocuments).values({
          id: documentId,
          profileId: user.profileId,
          title: parsed.title,
          author: parsed.author,
          language: parsed.language,
          rights: parsed.rightsBasis,
          rightsBasis: parsed.rightsBasis,
          rightsConfirmed: true,
          noPersonalData: true,
          currentVersion: parsed.version,
          tags: parsed.tags,
          status: 'uploaded',
          createdBy: user.id,
          idempotencyKey: key,
          requestHash: parsed.requestHash,
        });
        await tx.insert(ragDocumentVersions).values({
          id: versionId,
          documentId,
          profileId: user.profileId,
          version: parsed.version,
          fileName: parsed.fileName,
          mime: parsed.info.mime,
          size: parsed.fileSize,
          checksum: parsed.checksum,
          storageKey,
          status: 'uploaded',
          createdBy: user.id,
          idempotencyKey: key,
          requestHash: parsed.requestHash,
        });
        await tx.insert(ragIndexOutbox).values({
          documentId,
          versionId,
          version: parsed.version,
          kind: 'index',
          traceId,
          payload: { documentId, versionId, version: parsed.version, kind: 'index' },
        });
        await this.events.append(
          {
            traceId,
            documentId,
            profileId: user.profileId,
            version: parsed.version,
            event: 'rag.uploaded',
            status: 'uploaded',
            payload: {
              user_id: user.id,
              role: user.role,
              file_name: parsed.fileName,
              mime: parsed.info.mime,
              size: parsed.fileSize,
              page_count: null,
              tags: parsed.tags.length,
            },
          },
          tx,
        );
      });
    } catch (error) {
      // Компенсация: при ошибке записи в БД не оставляем осиротевший объект.
      await this.storage.deleteObject(storageKey).catch(() => undefined);
      throw error;
    }
    void this.outbox.dispatchRagPending(5).catch(() => undefined);
    return { document_id: documentId, version: parsed.version, status: 'uploaded', trace_id: traceId };
  }

  /** POST /v1/knowledge/documents/{id}/versions (multipart, owner). */
  async uploadVersion(
    user: AuthenticatedUser,
    documentId: string,
    body: unknown,
    contentType: string,
    idempotencyKeyHeader: string | string[] | undefined,
    traceId: string,
  ): Promise<RagUploadAcceptedDto> {
    this.assertOwner(user);
    const key = requireIdempotencyKey(idempotencyKeyHeader);
    if (!UUID_RE.test(documentId)) throw new RagDocumentNotFoundError();
    const parsed = this.parseUploadBody(body, contentType, {
      versionRequired: true,
      requestScope: `version:${documentId}`,
    });

    const existingByKey = await this.findVersionByKey(user.id, key);
    if (existingByKey) {
      if (existingByKey.requestHash !== parsed.requestHash) throw new IdempotencyConflictError();
      const docRows = await this.database.db
        .select()
        .from(ragDocuments)
        .where(and(eq(ragDocuments.id, existingByKey.documentId), eq(ragDocuments.profileId, user.profileId)))
        .limit(1);
      const doc = docRows[0];
      if (!doc) throw new RagDocumentNotFoundError();
      return { document_id: doc.id, version: existingByKey.version, status: doc.status, trace_id: traceId };
    }

    const versionId = randomUUID();
    const storageKey = `${this.storagePrefix()}${user.profileId}/${documentId}/${versionId}${parsed.info.ext}`;
    await this.storage.putObject({
      key: storageKey,
      body: parsed.file.buffer,
      contentType: parsed.info.mime,
    });

    try {
      await this.database.db.transaction(async (tx) => {
        const docRows = await tx
          .select()
          .from(ragDocuments)
          .where(and(eq(ragDocuments.id, documentId), eq(ragDocuments.profileId, user.profileId)))
          .for('update');
        const doc = docRows[0];
        if (!doc) throw new RagDocumentNotFoundError();
        if (doc.status === 'archived') throw new RagDocumentArchivedError();
        if (!doc.rightsConfirmed) throw new RagRightsRequiredError();
        if (!doc.noPersonalData) throw new RagPersonalDataDeniedError();
        const sameVersion = await tx
          .select({ id: ragDocumentVersions.id })
          .from(ragDocumentVersions)
          .where(and(eq(ragDocumentVersions.documentId, documentId), eq(ragDocumentVersions.version, parsed.version)))
          .limit(1);
        if (sameVersion[0]) throw new RagVersionConflictError();
        await tx.insert(ragDocumentVersions).values({
          id: versionId,
          documentId,
          profileId: user.profileId,
          version: parsed.version,
          fileName: parsed.fileName,
          mime: parsed.info.mime,
          size: parsed.fileSize,
          checksum: parsed.checksum,
          storageKey,
          status: 'uploaded',
          createdBy: user.id,
          idempotencyKey: key,
          requestHash: parsed.requestHash,
        });
        await tx
          .update(ragDocuments)
          .set({ currentVersion: parsed.version, status: 'uploaded', updatedAt: new Date() })
          .where(eq(ragDocuments.id, documentId));
        await tx.insert(ragIndexOutbox).values({
          documentId,
          versionId,
          version: parsed.version,
          kind: 'index',
          traceId,
          payload: { documentId, versionId, version: parsed.version, kind: 'index' },
        });
        await this.events.append(
          {
            traceId,
            documentId,
            profileId: user.profileId,
            version: parsed.version,
            event: 'rag.version.uploaded',
            status: 'uploaded',
            payload: {
              user_id: user.id,
              role: user.role,
              file_name: parsed.fileName,
              mime: parsed.info.mime,
              size: parsed.fileSize,
              previous_version: doc.currentVersion,
              tags: parsed.tags.length,
            },
          },
          tx,
        );
      });
    } catch (error) {
      await this.storage.deleteObject(storageKey).catch(() => undefined);
      throw error;
    }
    void this.outbox.dispatchRagPending(5).catch(() => undefined);
    return { document_id: documentId, version: parsed.version, status: 'uploaded', trace_id: traceId };
  }

  private async currentVersionOf(documentId: string, version: string): Promise<RagDocumentVersionRow | undefined> {
    const rows = await this.database.db
      .select()
      .from(ragDocumentVersions)
      .where(and(eq(ragDocumentVersions.documentId, documentId), eq(ragDocumentVersions.version, version)))
      .limit(1);
    return rows[0];
  }

  private toVersionDto(row: RagDocumentVersionRow, currentVersion: string): RagDocumentVersionDto {
    return {
      id: row.id,
      version: row.version,
      file_name: row.fileName,
      mime: row.mime,
      size: row.size,
      checksum: row.checksum,
      page_count: row.pageCount,
      status: row.status,
      error_code: row.errorCode,
      embedding_model: row.embeddingModel,
      embedding_dimensions: row.embeddingDimensions,
      embedding_tokens: row.embeddingTokens,
      embedding_cost_usd: row.embeddingCostUsd,
      indexed_at: row.indexedAt ? row.indexedAt.toISOString() : null,
      created_at: row.createdAt.toISOString(),
      is_current: row.version === currentVersion,
    };
  }

  private toDocumentDto(doc: RagDocumentRow, version: RagDocumentVersionRow | undefined, versions?: RagDocumentVersionRow[]): RagDocumentDto {
    const dto: RagDocumentDto = {
      id: doc.id,
      profile_id: doc.profileId,
      title: doc.title,
      author: doc.author,
      language: doc.language,
      rights: doc.rights,
      rights_basis: doc.rightsBasis,
      rights_confirmed: doc.rightsConfirmed,
      no_personal_data: doc.noPersonalData,
      version: doc.currentVersion,
      current_version: doc.currentVersion,
      tags: doc.tags,
      status: doc.status,
      file_name: version?.fileName ?? '',
      mime: version?.mime ?? '',
      size: version?.size ?? 0,
      page_count: version?.pageCount ?? null,
      error_code: version?.errorCode ?? null,
      created_by: doc.createdBy,
      created_at: doc.createdAt.toISOString(),
      updated_at: doc.updatedAt.toISOString(),
    };
    if (versions) dto.versions = versions.map((v) => this.toVersionDto(v, doc.currentVersion));
    return dto;
  }

  /** GET /v1/knowledge/documents — owner/author (read metadata). */
  async listDocuments(user: AuthenticatedUser, query: RagDocumentListQueryDto): Promise<RagDocumentListDto> {
    const limit = query.limit ?? 20;
    const conditions = [eq(ragDocuments.profileId, user.profileId)];
    if (query.status) conditions.push(eq(ragDocuments.status, query.status));
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      const cursorCondition = or(
        lt(ragDocuments.createdAt, cursor.createdAt),
        and(eq(ragDocuments.createdAt, cursor.createdAt), lt(ragDocuments.id, cursor.id)),
      );
      if (cursorCondition) conditions.push(cursorCondition);
    }
    const rows = await this.database.db
      .select({ doc: ragDocuments, version: ragDocumentVersions })
      .from(ragDocuments)
      .leftJoin(
        ragDocumentVersions,
        and(
          eq(ragDocumentVersions.documentId, ragDocuments.id),
          eq(ragDocumentVersions.version, ragDocuments.currentVersion),
        ),
      )
      .where(and(...conditions))
      .orderBy(desc(ragDocuments.createdAt), desc(ragDocuments.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    const last = page[page.length - 1];
    return {
      items: page.map(({ doc, version }) => this.toDocumentDto(doc, version ?? undefined)),
      next_cursor: hasMore && last ? encodeCursor(last.doc.createdAt, last.doc.id) : null,
    };
  }

  /** GET /v1/knowledge/documents/{id} — owner/author (metadata + versions). */
  async getDocument(user: AuthenticatedUser, id: string): Promise<RagDocumentDto> {
    if (!UUID_RE.test(id)) throw new RagDocumentNotFoundError();
    const rows = await this.database.db
      .select()
      .from(ragDocuments)
      .where(and(eq(ragDocuments.id, id), eq(ragDocuments.profileId, user.profileId)))
      .limit(1);
    const doc = rows[0];
    if (!doc) throw new RagDocumentNotFoundError();
    const versions = await this.database.db
      .select()
      .from(ragDocumentVersions)
      .where(eq(ragDocumentVersions.documentId, doc.id))
      .orderBy(desc(ragDocumentVersions.createdAt), asc(ragDocumentVersions.id));
    const current = versions.find((v) => v.version === doc.currentVersion);
    return this.toDocumentDto(doc, current, versions);
  }

  /** GET /v1/knowledge/documents/{id}/file — только owner; содержимое из приватного storage. */
  async getFile(user: AuthenticatedUser, id: string): Promise<{ buffer: Buffer; fileName: string; mime: string }> {
    this.assertOwner(user);
    if (!UUID_RE.test(id)) throw new RagDocumentNotFoundError();
    const rows = await this.database.db
      .select()
      .from(ragDocuments)
      .where(and(eq(ragDocuments.id, id), eq(ragDocuments.profileId, user.profileId)))
      .limit(1);
    const doc = rows[0];
    if (!doc) throw new RagDocumentNotFoundError();
    const version = await this.currentVersionOf(doc.id, doc.currentVersion);
    if (!version) throw new RagDocumentNotFoundError();
    const buffer = await this.storage.getObject(version.storageKey);
    return { buffer, fileName: version.fileName, mime: version.mime };
  }

  /** PATCH /v1/knowledge/documents/{id} — owner; метаданные/права/теги. */
  async patchDocument(
    user: AuthenticatedUser,
    id: string,
    dto: PatchRagDocumentDto,
    traceId: string,
  ): Promise<RagDocumentDto> {
    this.assertOwner(user);
    if (!UUID_RE.test(id)) throw new RagDocumentNotFoundError();
    const updated = await this.database.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(ragDocuments)
        .where(and(eq(ragDocuments.id, id), eq(ragDocuments.profileId, user.profileId)))
        .for('update');
      const doc = rows[0];
      if (!doc) throw new RagDocumentNotFoundError();
      if (doc.status === 'archived') throw new RagDocumentArchivedError();
      const changes: Partial<typeof ragDocuments.$inferInsert> = { updatedAt: new Date() };
      const changed: string[] = [];
      if (dto.title !== undefined && dto.title !== doc.title) {
        changes.title = dto.title;
        changed.push('title');
      }
      if (dto.author !== undefined && dto.author !== doc.author) {
        changes.author = dto.author;
        changed.push('author');
      }
      if (dto.language !== undefined) {
        if (!LANGUAGE_RE.test(dto.language)) throw new ValidationError('Поле language должно быть ISO-подобным кодом');
        if (dto.language !== doc.language) {
          changes.language = dto.language;
          changed.push('language');
        }
      }
      if (dto.rights_basis !== undefined && dto.rights_basis !== doc.rightsBasis) {
        changes.rightsBasis = dto.rights_basis;
        changes.rights = dto.rights_basis;
        changed.push('rights_basis');
      }
      if (dto.rights_confirmed !== undefined && dto.rights_confirmed !== doc.rightsConfirmed) {
        changes.rightsConfirmed = dto.rights_confirmed;
        changed.push('rights_confirmed');
      }
      if (dto.no_personal_data !== undefined && dto.no_personal_data !== doc.noPersonalData) {
        changes.noPersonalData = dto.no_personal_data;
        changed.push('no_personal_data');
      }
      if (dto.tags !== undefined) {
        const tags = validateTags(dto.tags);
        if (JSON.stringify(tags) !== JSON.stringify(doc.tags)) {
          changes.tags = tags;
          changed.push('tags');
        }
      }
      const next = await tx.update(ragDocuments).set(changes).where(eq(ragDocuments.id, id)).returning();
      const rightsChanged =
        changes.rightsConfirmed !== undefined || changes.noPersonalData !== undefined;
      if (changed.length > 0) {
        await this.events.append(
          {
            traceId,
            documentId: id,
            profileId: user.profileId,
            version: doc.currentVersion,
            event: rightsChanged ? 'rag.rights.changed' : 'rag.metadata.updated',
            status: rightsChanged
              ? (changes.rightsConfirmed ?? next[0]?.rightsConfirmed ?? true) &&
                (changes.noPersonalData ?? next[0]?.noPersonalData ?? true)
                ? 'confirmed'
                : 'revoked'
              : 'updated',
            payload: { user_id: user.id, role: user.role, fields: changed },
          },
          tx,
        );
      }
      return next[0]!;
    });
    const version = await this.currentVersionOf(updated.id, updated.currentVersion);
    return this.toDocumentDto(updated, version);
  }

  private async dispatchAfterCommit(): Promise<void> {
    void this.outbox.dispatchRagPending(5).catch(() => undefined);
  }

  /** POST /v1/knowledge/documents/{id}/reindex — owner, 202. */
  async reindexDocument(user: AuthenticatedUser, id: string, traceId: string): Promise<RagReindexAcceptedDto> {
    this.assertOwner(user);
    if (!UUID_RE.test(id)) throw new RagDocumentNotFoundError();
    const result = await this.database.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(ragDocuments)
        .where(and(eq(ragDocuments.id, id), eq(ragDocuments.profileId, user.profileId)))
        .for('update');
      const doc = rows[0];
      if (!doc) throw new RagDocumentNotFoundError();
      if (doc.status === 'archived') throw new RagDocumentArchivedError();
      if (!doc.rightsConfirmed) throw new RagRightsRequiredError('Восстановите rights_confirmed=true перед переиндексацией');
      if (!doc.noPersonalData) {
        throw new RagPersonalDataDeniedError('Восстановите no_personal_data=true перед переиндексацией');
      }
      const versionRows = await tx
        .select()
        .from(ragDocumentVersions)
        .where(and(eq(ragDocumentVersions.documentId, id), eq(ragDocumentVersions.version, doc.currentVersion)))
        .for('update');
      const version = versionRows[0];
      if (!version) throw new RagDocumentNotFoundError();
      if (version.status === 'indexing') throw new RagIndexInProgressError();
      await tx
        .update(ragDocumentVersions)
        .set({ status: 'indexing', errorCode: null, updatedAt: new Date() })
        .where(eq(ragDocumentVersions.id, version.id));
      await tx
        .update(ragDocuments)
        .set({ status: 'indexing', updatedAt: new Date() })
        .where(eq(ragDocuments.id, id));
      await tx.insert(ragIndexOutbox).values({
        documentId: id,
        versionId: version.id,
        version: version.version,
        kind: 'reindex',
        traceId,
        payload: { documentId: id, versionId: version.id, version: version.version, kind: 'reindex' },
      });
      await this.events.append(
        {
          traceId,
          documentId: id,
          profileId: user.profileId,
          version: version.version,
          event: 'rag.reindex.requested',
          status: 'indexing',
          payload: { user_id: user.id, role: user.role },
        },
        tx,
      );
      return { version: version.version };
    });
    await this.dispatchAfterCommit();
    return { document_id: id, version: result.version, status: 'indexing', trace_id: traceId };
  }

  /** POST /v1/knowledge/reindex — full reindex текущих версий, owner, 202. */
  async reindexAll(user: AuthenticatedUser, traceId: string): Promise<RagReindexAcceptedDto> {
    this.assertOwner(user);
    const docs = await this.database.db
      .select({ id: ragDocuments.id })
      .from(ragDocuments)
      .where(and(eq(ragDocuments.profileId, user.profileId), eq(ragDocuments.rightsConfirmed, true)));
    let queued = 0;
    let skipped = 0;
    for (const doc of docs) {
      try {
        await this.reindexDocument(user, doc.id, traceId);
        queued += 1;
      } catch {
        skipped += 1;
      }
    }
    return { queued, skipped, trace_id: traceId };
  }

  /** DELETE /v1/knowledge/documents/{id} — логический архив, идемпотентен. */
  async archiveDocument(
    user: AuthenticatedUser,
    id: string,
    traceId: string,
  ): Promise<{ document_id: string; status: 'archived'; trace_id: string }> {
    this.assertOwner(user);
    if (!UUID_RE.test(id)) throw new RagDocumentNotFoundError();
    await this.database.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(ragDocuments)
        .where(and(eq(ragDocuments.id, id), eq(ragDocuments.profileId, user.profileId)))
        .for('update');
      const doc = rows[0];
      if (!doc) throw new RagDocumentNotFoundError();
      if (doc.status === 'archived') return;
      await tx
        .update(ragDocuments)
        .set({ status: 'archived', updatedAt: new Date() })
        .where(eq(ragDocuments.id, id));
      await this.events.append(
        {
          traceId,
          documentId: id,
          profileId: user.profileId,
          version: doc.currentVersion,
          event: 'rag.archived',
          status: 'archived',
          payload: { user_id: user.id, role: user.role },
        },
        tx,
      );
    });
    return { document_id: id, status: 'archived', trace_id: traceId };
  }

  /** Доступность профиля (для внутренних проверок/тестов). */
  async profileExists(profileId: string): Promise<boolean> {
    const rows = await this.database.db.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, profileId)).limit(1);
    return Boolean(rows[0]);
  }
}
