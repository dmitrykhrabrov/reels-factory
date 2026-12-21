import {
  Body,
  Controller,
  Delete,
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
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { ErrorEnvelopeDto } from '../auth/dto/auth.dto';
import { Roles } from '../auth/roles.decorator';
import { AiRateLimitService } from '../ai/ai-rate-limit.service';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { traceUuid } from '../common/trace';
import {
  ArchiveRagDocumentDto,
  PatchRagDocumentDto,
  RAG_UPLOAD_BODY_SCHEMA,
  RagDocumentDto,
  RagDocumentListDto,
  RagDocumentListQueryDto,
  RagReindexAcceptedDto,
  RagUploadAcceptedDto,
} from './rag.dto';
import { RagService } from './rag.service';

@ApiTags('knowledge')
@ApiBearerAuth()
@Controller('v1/knowledge')
export class RagController {
  constructor(
    private readonly rag: RagService,
    private readonly rateLimit: AiRateLimitService,
  ) {}

  @Post('documents')
  @Roles('owner')
  @HttpCode(202)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: RAG_UPLOAD_BODY_SCHEMA })
  @ApiOperation({ summary: 'Загрузить PDF/DOCX/TXT в приватную RAG-библиотеку (owner)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: RagUploadAcceptedDto })
  @ApiBadRequestResponse({ type: ErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: ErrorEnvelopeDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorEnvelopeDto })
  @ApiPayloadTooLargeResponse({ type: ErrorEnvelopeDto })
  @ApiConflictResponse({ type: ErrorEnvelopeDto })
  async upload(
    @Req() req: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<RagUploadAcceptedDto> {
    const body = (req as unknown as { body?: unknown }).body;
    return this.rag.uploadDocument(
      req.user!,
      body,
      String(req.headers['content-type'] ?? ''),
      idempotencyKey,
      traceUuid(req.id),
    );
  }

  @Post('documents/:id/versions')
  @Roles('owner')
  @HttpCode(202)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: RAG_UPLOAD_BODY_SCHEMA })
  @ApiOperation({ summary: 'Загрузить новую версию документа (owner)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: RagUploadAcceptedDto })
  async uploadVersion(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<RagUploadAcceptedDto> {
    const body = (req as unknown as { body?: unknown }).body;
    return this.rag.uploadVersion(
      req.user!,
      id,
      body,
      String(req.headers['content-type'] ?? ''),
      idempotencyKey,
      traceUuid(req.id),
    );
  }

  @Get('documents')
  @ApiOperation({ summary: 'Библиотека: список/статусы/курсор (owner и author — чтение метаданных)' })
  @ApiOkResponse({ type: RagDocumentListDto })
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: RagDocumentListQueryDto,
  ): Promise<RagDocumentListDto> {
    return this.rag.listDocuments(req.user!, query);
  }

  @Get('documents/:id')
  @ApiOperation({ summary: 'Метаданные/статус/версии документа' })
  @ApiOkResponse({ type: RagDocumentDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  async get(@Req() req: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string): Promise<RagDocumentDto> {
    return this.rag.getDocument(req.user!, id);
  }

  @Get('documents/:id/file')
  @Roles('owner')
  @ApiOperation({ summary: 'Скачать оригинал текущей версии (только owner)' })
  @ApiOkResponse({ description: 'Бинарное содержимое файла', schema: { type: 'string', format: 'binary' } })
  async file(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const file = await this.rag.getFile(req.user!, id);
    const safeName = file.fileName.replace(/[\\"\r\n]/g, '_');
    reply
      .header('content-type', file.mime)
      .header('content-disposition', `attachment; filename="${safeName}"`)
      .header('cache-control', 'private, no-store')
      .send(file.buffer);
  }

  @Patch('documents/:id')
  @Roles('owner')
  @ApiOperation({ summary: 'Метаданные/права/теги (owner)' })
  @ApiOkResponse({ type: RagDocumentDto })
  async patch(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PatchRagDocumentDto,
  ): Promise<RagDocumentDto> {
    return this.rag.patchDocument(req.user!, id, dto, traceUuid(req.id));
  }

  @Post('documents/:id/reindex')
  @Roles('owner')
  @HttpCode(202)
  @ApiOperation({ summary: 'Переиндексация текущей версии документа (owner)' })
  @ApiTooManyRequestsResponse({ type: ErrorEnvelopeDto, description: 'RATE_LIMITED (лимит AI-запросов); заголовок Retry-After' })
  @ApiHeader({ name: 'Retry-After', required: false, description: 'Секунды до сброса лимита (429)' })
  @ApiAcceptedResponse({ type: RagReindexAcceptedDto })
  @ApiConflictResponse({ type: ErrorEnvelopeDto })
  async reindex(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<RagReindexAcceptedDto> {
    // Day 34 (FR-D34-22/23): лимит AI-запросов на пользователя (429 RATE_LIMITED).
    this.rateLimit.consume(req.user!.id, 'knowledge_document_reindex');
    return this.rag.reindexDocument(req.user!, id, traceUuid(req.id));
  }

  @Post('reindex')
  @Roles('owner')
  @HttpCode(202)
  @ApiOperation({ summary: 'Полная переиндексация текущих версий (owner)' })
  @ApiTooManyRequestsResponse({ type: ErrorEnvelopeDto, description: 'RATE_LIMITED (лимит AI-запросов); заголовок Retry-After' })
  @ApiHeader({ name: 'Retry-After', required: false, description: 'Секунды до сброса лимита (429)' })
  @ApiAcceptedResponse({ type: RagReindexAcceptedDto })
  async reindexAll(@Req() req: AuthenticatedRequest): Promise<RagReindexAcceptedDto> {
    // Day 34 (FR-D34-22/23): лимит AI-запросов на пользователя (429 RATE_LIMITED).
    this.rateLimit.consume(req.user!.id, 'knowledge_reindex');
    return this.rag.reindexAll(req.user!, traceUuid(req.id));
  }

  @Delete('documents/:id')
  @Roles('owner')
  @HttpCode(200)
  @ApiOperation({ summary: 'Логический архив документа (owner, идемпотентно)' })
  @ApiOkResponse({ type: ArchiveRagDocumentDto })
  async archive(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ArchiveRagDocumentDto> {
    return this.rag.archiveDocument(req.user!, id, traceUuid(req.id));
  }
}
