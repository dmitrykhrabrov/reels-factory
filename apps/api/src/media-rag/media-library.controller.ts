import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiResponse,
  ApiTags,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { Roles } from '../auth/roles.decorator';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { traceUuid } from '../common/trace';
import { ErrorEnvelopeDto } from '../auth/dto/auth.dto';
import {
  ListMediaLibraryQueryDto,
  MediaLibraryAssetDto,
  MediaLibraryListResponseDto,
  MediaLibraryUploadResponseDto,
  PatchMediaLibraryAssetDto,
} from './media-library.dto';
import { MediaLibraryService } from './media-library.service';

@ApiTags('media-library')
@ApiBearerAuth()
@Roles('owner')
@Controller('v1/media-library')
export class MediaLibraryController {
  constructor(private readonly mediaLibrary: MediaLibraryService) {}

  @Post('assets')
  @HttpCode(201)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'kind', 'source'],
      properties: {
        file: { type: 'string', format: 'binary' },
        kind: { type: 'string', enum: ['music', 'video_meme', 'photo_meme', 'photo'] },
        source: { type: 'string', enum: ['music', 'telegram-original', 'telegram-reels', 'russian_meme', 'coco'] },
        title: { type: 'string' },
        description: { type: 'string' },
        language: { type: 'string' },
        tags: { type: 'string' },
        metadata: { type: 'string', description: 'JSON-объект: source_id, texts, license, права и т.п.' },
        rights: { type: 'string' },
        rights_basis: { type: 'string' },
        rights_confirmed: { type: 'string', enum: ['true', 'false'] },
        owner_risk: { type: 'string', enum: ['true', 'false'] },
        owner_risk_basis: { type: 'string' },
        license: { type: 'string' },
        license_url: { type: 'string' },
        attribution: { type: 'string' },
        toxic_flag: { type: 'string', enum: ['true', 'false'] },
        nsfw_flag: { type: 'string', enum: ['true', 'false'] },
      },
    },
  })
  @ApiOperation({ summary: 'Media-RAG: owner-импорт одиночного файла в приватный S3-префикс' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: MediaLibraryUploadResponseDto })
  @ApiBadRequestResponse({ type: ErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: ErrorEnvelopeDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorEnvelopeDto })
  @ApiPayloadTooLargeResponse({ type: ErrorEnvelopeDto })
  @ApiConflictResponse({ type: ErrorEnvelopeDto })
  async upload(
    @Req() req: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Headers('content-type') contentType: string | undefined,
  ): Promise<MediaLibraryUploadResponseDto> {
    const body = (req as unknown as { body?: unknown }).body;
    const key = Array.isArray(idempotencyKey) ? idempotencyKey[0] : idempotencyKey;
    return this.mediaLibrary.importUpload(
      req.user!,
      body,
      String(contentType ?? req.headers['content-type'] ?? ''),
      key ?? '',
      traceUuid(req.id),
    );
  }

  @Get('assets')
  @ApiOperation({ summary: 'Media-RAG: список медиа-ассетов (owner-only; фильтры/курсор)' })
  @ApiOkResponse({ type: MediaLibraryListResponseDto })
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListMediaLibraryQueryDto,
  ): Promise<MediaLibraryListResponseDto> {
    return this.mediaLibrary.list(req.user!, query);
  }

  @Get('assets/:id')
  @ApiOperation({ summary: 'Media-RAG: метаданные ассета (owner-only; без storage_key)' })
  @ApiOkResponse({ type: MediaLibraryAssetDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  async get(@Req() req: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string): Promise<MediaLibraryAssetDto> {
    return this.mediaLibrary.get(req.user!, id);
  }

  @Get('assets/:id/file')
  @ApiOperation({ summary: 'Media-RAG: файл ассета владельцу (Range/Content-Type, приватный S3)' })
  @ApiOkResponse({ description: 'Файл медиа', schema: { type: 'string', format: 'binary' } })
  @ApiResponse({ status: 206, description: 'Partial Content', schema: { type: 'string', format: 'binary' } })
  @ApiResponse({ status: 416, description: 'Range Not Satisfiable' })
  async file(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.mediaLibrary.file(
      req.user!,
      id,
      typeof req.headers.range === 'string' ? req.headers.range : undefined,
      traceUuid(req.id),
    );
    for (const [name, value] of Object.entries(result.headers)) reply.header(name, value);
    reply.status(result.status).send(result.body);
  }

  @Patch('assets/:id')
  @ApiOperation({ summary: 'Media-RAG: права/owner_risk/теги/архив (owner-only; аудит; не удаление)' })
  @ApiOkResponse({ type: MediaLibraryAssetDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  async patch(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PatchMediaLibraryAssetDto,
  ): Promise<MediaLibraryAssetDto> {
    return this.mediaLibrary.patch(req.user!, id, dto as unknown as Record<string, unknown>, traceUuid(req.id));
  }

  @Post('assets/:id/reindex')
  @HttpCode(202)
  @ApiOperation({ summary: 'Media-RAG: переиндексация ассета (owner-only, идемпотентно)' })
  @ApiAcceptedResponse({ type: MediaLibraryAssetDto })
  @ApiConflictResponse({ type: ErrorEnvelopeDto })
  async reindex(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<MediaLibraryAssetDto> {
    return this.mediaLibrary.reindex(req.user!, id, traceUuid(req.id));
  }
}

/** Job-scoped выдача примера файла storyboard.v3 (owner или author этого job). */
@ApiTags('jobs')
@ApiBearerAuth()
@Controller('v1/jobs')
export class MediaStoryboardAssetsController {
  constructor(private readonly mediaLibrary: MediaLibraryService) {}

  @Get(':id/storyboard/assets/:assetId/file')
  @ApiOperation({ summary: 'Media-RAG: пример файла storyboard (owner или author job; Range)' })
  @ApiOkResponse({ description: 'Файл медиа', schema: { type: 'string', format: 'binary' } })
  @ApiResponse({ status: 206, description: 'Partial Content', schema: { type: 'string', format: 'binary' } })
  @ApiResponse({ status: 416, description: 'Range Not Satisfiable' })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: ErrorEnvelopeDto })
  async file(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('assetId', new ParseUUIDPipe()) assetId: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.mediaLibrary.storyboardAssetFile(
      req.user!,
      id,
      assetId,
      typeof req.headers.range === 'string' ? req.headers.range : undefined,
      traceUuid(req.id),
    );
    for (const [name, value] of Object.entries(result.headers)) reply.header(name, value);
    reply.status(result.status).send(result.body);
  }
}
