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
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { traceUuid } from '../common/trace';
import {
  ListMusicQueryDto,
  MusicListResponseDto,
  MusicTrackDto,
  MusicUploadResponseDto,
  PatchMusicTrackDto,
} from './music.dto';
import { MusicService } from './music.service';

@ApiTags('music')
@ApiBearerAuth()
@Controller('v1/music-tracks')
export class MusicController {
  constructor(private readonly music: MusicService) {}

  @Post()
  @Roles('owner')
  @HttpCode(201)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'title', 'rights', 'rights_basis', 'rights_confirmed'],
      properties: {
        file: { type: 'string', format: 'binary' },
        title: { type: 'string' },
        artist: { type: 'string' },
        mood: { type: 'string' },
        rights: { type: 'string' },
        rights_basis: { type: 'string' },
        rights_confirmed: { type: 'string', enum: ['true'] },
      },
    },
  })
  @ApiOperation({ summary: 'S3: загрузить пользовательский трек (owner-only, приватный S3)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: MusicUploadResponseDto })
  async upload(
    @Req() req: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<MusicUploadResponseDto> {
    const body = (req as unknown as { body?: unknown }).body;
    return this.music.upload(
      req.user!,
      body,
      String(req.headers['content-type'] ?? ''),
      idempotencyKey,
      traceUuid(req.id),
    );
  }

  @Get()
  @ApiOperation({ summary: 'S3: список треков (owner — все/фильтр, author — только active)' })
  @ApiOkResponse({ type: MusicListResponseDto })
  async list(@Req() req: AuthenticatedRequest, @Query() query: ListMusicQueryDto): Promise<MusicListResponseDto> {
    return this.music.list(req.user!, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'S3: метаданные трека' })
  @ApiOkResponse({ type: MusicTrackDto })
  async get(@Req() req: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string): Promise<MusicTrackDto> {
    return this.music.get(req.user!, id);
  }

  @Patch(':id')
  @Roles('owner')
  @ApiOperation({ summary: 'S3: метаданные/права/статус трека (owner-only)' })
  @ApiOkResponse({ type: MusicTrackDto })
  async patch(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PatchMusicTrackDto,
  ): Promise<MusicTrackDto> {
    return this.music.patch(req.user!, id, dto);
  }

  @Delete(':id')
  @Roles('owner')
  @ApiOperation({ summary: 'S3: архивировать трек (owner-only; файл/история сохраняются)' })
  @ApiOkResponse({ type: MusicTrackDto })
  async archive(@Req() req: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string): Promise<MusicTrackDto> {
    return this.music.archive(req.user!, id);
  }

  @Get(':id/file')
  @Roles('owner')
  @ApiOperation({ summary: 'S3: скачать трек (owner-only, приватный S3)' })
  @ApiOkResponse({ description: 'Аудиофайл', schema: { type: 'string', format: 'binary' } })
  async file(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const file = await this.music.file(req.user!, id);
    reply
      .header('content-type', file.mime)
      .header('content-disposition', `attachment; filename="${file.filename}"`)
      .send(file.body);
  }
}
