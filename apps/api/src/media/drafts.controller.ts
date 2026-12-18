import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { traceUuid } from '../common/trace';
import { DraftsService } from './drafts.service';
import {
  DraftDto,
  DraftsListResponseDto,
  DraftVersionDto,
  ExportRequestDto,
  ExportResponseDto,
  ListReviewQueueQueryDto,
  PreviewQueryDto,
  RenderAcceptedDto,
  RenderRequestDto,
  ReviewDecisionDto,
  ReviewDecisionResponseDto,
  ReviewQueueResponseDto,
} from './drafts.dto';

@ApiTags('media')
@ApiBearerAuth()
@Controller('v1')
export class DraftsController {
  constructor(private readonly drafts: DraftsService) {}

  @Post('jobs/:id/render')
  @HttpCode(202)
  @ApiOperation({ summary: 'S3: подтвердить раскадровку, создать draft и запрос рендера (owner/author своего профиля)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: RenderAcceptedDto })
  async createRender(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) jobId: string,
    @Body() dto: RenderRequestDto,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<RenderAcceptedDto> {
    return this.drafts.createRender(req.user!, jobId, dto, idempotencyKey, traceUuid(req.id));
  }

  @Get('jobs/:id/drafts')
  @ApiOperation({ summary: 'S3: drafts/версии job' })
  @ApiOkResponse({ type: DraftsListResponseDto })
  async listForJob(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) jobId: string,
  ): Promise<DraftsListResponseDto> {
    return this.drafts.listForJob(req.user!, jobId);
  }

  @Get('drafts/:id')
  @ApiOperation({ summary: 'S3: draft и его версии' })
  @ApiOkResponse({ type: DraftDto })
  async getDraft(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) draftId: string,
  ): Promise<DraftDto> {
    return this.drafts.getDraft(req.user!, draftId);
  }

  @Post('drafts/:id/versions')
  @HttpCode(202)
  @ApiOperation({ summary: 'S3: новая версия рендера/rework (неизменяемая история)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: RenderAcceptedDto })
  async createVersion(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) draftId: string,
    @Body() dto: RenderRequestDto,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<RenderAcceptedDto> {
    return this.drafts.createVersion(req.user!, draftId, dto, idempotencyKey, traceUuid(req.id));
  }

  @Get('drafts/:id/versions/:version')
  @ApiOperation({ summary: 'S3: версия черновика (manifest-метаданные, статус, файлы-метаданные)' })
  @ApiOkResponse({ type: DraftVersionDto })
  async getVersion(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) draftId: string,
    @Param('version', new ParseIntPipe()) version: number,
  ): Promise<DraftVersionDto> {
    return this.drafts.getVersion(req.user!, draftId, version);
  }

  @Get('drafts/:id/versions/:version/preview')
  @ApiOperation({ summary: 'S3: read-only inline preview draft-версии до approve (Range/206/416, без export/download)' })
  @ApiOkResponse({ description: 'Видеопоток preview', schema: { type: 'string', format: 'binary' } })
  @ApiResponse({ status: 206, description: 'Partial Content', schema: { type: 'string', format: 'binary' } })
  @ApiResponse({ status: 401, description: 'Требуется аутентификация' })
  @ApiResponse({ status: 403, description: 'Нет прав' })
  @ApiResponse({ status: 404, description: 'Draft/версия/вариант не найдены или недоступны' })
  @ApiResponse({ status: 409, description: 'DRAFT_NOT_READY' })
  @ApiResponse({ status: 416, description: 'Range Not Satisfiable' })
  async preview(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) draftId: string,
    @Param('version', new ParseIntPipe()) version: number,
    @Query() query: PreviewQueryDto,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.drafts.preview(
      req.user!,
      draftId,
      version,
      query.variant,
      typeof req.headers.range === 'string' ? req.headers.range : undefined,
      traceUuid(req.id),
    );
    for (const [name, value] of Object.entries(result.headers)) reply.header(name, value);
    reply.status(result.status).send(result.body);
  }

  @Get('review/queue')
  @Roles('owner')
  @ApiOperation({ summary: 'S3: очередь ready-версий (owner; reviewer не активируется)' })
  @ApiOkResponse({ type: ReviewQueueResponseDto })
  async reviewQueue(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListReviewQueueQueryDto,
  ): Promise<ReviewQueueResponseDto> {
    return this.drafts.reviewQueue(req.user!, query);
  }

  @Post('review/:draftVersionId/decision')
  @Roles('owner')
  @HttpCode(200)
  @ApiOperation({ summary: 'S3: approve/reject версии (owner; append-only, reject с причиной)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: ReviewDecisionResponseDto })
  async decide(
    @Req() req: AuthenticatedRequest,
    @Param('draftVersionId', new ParseUUIDPipe()) draftVersionId: string,
    @Body() dto: ReviewDecisionDto,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<ReviewDecisionResponseDto> {
    return this.drafts.decide(req.user!, draftVersionId, dto, idempotencyKey, traceUuid(req.id));
  }

  @Post('drafts/:id/versions/:version/export')
  @ApiOperation({ summary: 'S3: экспорт одобренной версии (with_music/without_music)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: ExportResponseDto })
  @HttpCode(200)
  async export(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) draftId: string,
    @Param('version', new ParseIntPipe()) version: number,
    @Body() dto: ExportRequestDto,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<ExportResponseDto> {
    return this.drafts.createExport(req.user!, draftId, version, dto, idempotencyKey, traceUuid(req.id));
  }

  @Get('exports/:id/file')
  @ApiOperation({ summary: 'S3: скачать экспорт (проверка профиля; приватный bucket)' })
  @ApiOkResponse({ description: 'Видеофайл', schema: { type: 'string', format: 'binary' } })
  async exportFile(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) exportId: string,
    @Query('variant') variant: string | undefined,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const file = await this.drafts.exportFile(req.user!, exportId, variant);
    reply
      .header('content-type', file.mime)
      .header('content-disposition', `attachment; filename="${file.filename}"`)
      .send(file.body);
  }
}
