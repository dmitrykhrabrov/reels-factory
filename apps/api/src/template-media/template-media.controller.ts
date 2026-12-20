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
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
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
import {
  ListTemplateMediaQueryDto,
  PatchTemplateMediaDto,
  TemplateMediaDto,
  TemplateMediaListResponseDto,
  TemplateMediaUploadResponseDto,
} from './template-media.dto';
import { TemplateMediaService } from './template-media.service';

@ApiTags('template-media')
@ApiBearerAuth()
@Roles('owner')
@Controller('v1/template-media')
export class TemplateMediaController {
  constructor(private readonly templateMedia: TemplateMediaService) {}

  @Post()
  @Roles('owner')
  @HttpCode(201)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'kind'],
      properties: {
        file: { type: 'string', format: 'binary' },
        kind: { type: 'string', enum: ['photo', 'video', 'meme', 'author_video'] },
        rights: { type: 'string' },
        rights_basis: { type: 'string' },
        rights_confirmed: { type: 'string', enum: ['true', 'false'] },
      },
    },
  })
  @ApiOperation({ summary: 'S3.5: загрузить фиксированное медиа шаблона (owner-only, приватный S3)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: TemplateMediaUploadResponseDto })
  async upload(
    @Req() req: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<TemplateMediaUploadResponseDto> {
    const body = (req as unknown as { body?: unknown }).body;
    return this.templateMedia.upload(
      req.user!,
      body,
      String(req.headers['content-type'] ?? ''),
      idempotencyKey,
      traceUuid(req.id),
    );
  }

  @Get()
  @ApiOperation({ summary: 'S3.5: список фиксированных медиа (owner-only; фильтр kind/status, cursor/limit)' })
  @ApiOkResponse({ type: TemplateMediaListResponseDto })
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListTemplateMediaQueryDto,
  ): Promise<TemplateMediaListResponseDto> {
    return this.templateMedia.list(req.user!, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'S3.5: метаданные медиа (owner-only; без storage_key)' })
  @ApiOkResponse({ type: TemplateMediaDto })
  async get(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<TemplateMediaDto> {
    return this.templateMedia.get(req.user!, id);
  }

  @Get(':id/file')
  @ApiOperation({ summary: 'S3.5: просмотр/скачивание медиа владельцем (stream, Range, приватный S3)' })
  @ApiOkResponse({ description: 'Файл медиа', schema: { type: 'string', format: 'binary' } })
  @ApiResponse({ status: 206, description: 'Partial Content', schema: { type: 'string', format: 'binary' } })
  @ApiResponse({ status: 416, description: 'Range Not Satisfiable' })
  async file(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.templateMedia.file(
      req.user!,
      id,
      typeof req.headers.range === 'string' ? req.headers.range : undefined,
      traceUuid(req.id),
    );
    for (const [name, value] of Object.entries(result.headers)) reply.header(name, value);
    reply.status(result.status).send(result.body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'S3.5: права/архив медиа (owner-only; файл не удаляется)' })
  @ApiOkResponse({ type: TemplateMediaDto })
  @ApiResponse({
    status: 409,
    description:
      'TEMPLATE_MEDIA_RIGHTS_CONFLICT: нельзя одновременно иметь rights_confirmed=true и owner_risk=true; попытка фиксируется в аудите',
  })
  async patch(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PatchTemplateMediaDto,
  ): Promise<TemplateMediaDto> {
    return this.templateMedia.patch(req.user!, id, dto);
  }
}
