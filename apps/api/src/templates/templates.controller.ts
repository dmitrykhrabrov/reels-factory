import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import {
  ListTemplatesQueryDto,
  TemplateDto,
  TemplateListResponseDto,
  TemplateSpecDto,
  TemplateSpecInputDto,
  TemplateVersionsResponseDto,
  UpdateTemplateStatusDto,
} from './dto/template.dto';
import { TemplatesService } from './templates.service';

@ApiTags('templates')
@ApiBearerAuth()
@Controller('v1/templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @ApiOperation({ summary: 'Активные шаблоны профиля; owner — фильтр status (all|draft|active|archived)' })
  @ApiOkResponse({ type: TemplateListResponseDto })
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListTemplatesQueryDto,
  ): Promise<TemplateListResponseDto> {
    return {
      items: await this.templates.listForRole(req.user!.profileId, req.user!.role, query.status, true),
    };
  }

  @Post()
  @Roles('owner')
  @HttpCode(201)
  @ApiOperation({ summary: 'S3: создать шаблон (owner-only) с первой неизменяемой версией TemplateSpec' })
  @ApiCreatedResponse({ type: TemplateSpecDto })
  async create(@Req() req: AuthenticatedRequest, @Body() dto: TemplateSpecInputDto): Promise<TemplateSpecDto> {
    return (await this.templates.createTemplate(req.user!.profileId, req.user!, dto)) as unknown as TemplateSpecDto;
  }

  @Get(':id')
  @ApiOperation({ summary: 'Карточка активного шаблона' })
  @ApiOkResponse({ type: TemplateDto })
  async get(@Req() req: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string): Promise<TemplateDto> {
    return this.templates.getActiveOrThrow(req.user!.profileId, id);
  }

  @Post(':id/versions')
  @Roles('owner')
  @HttpCode(201)
  @ApiOperation({ summary: 'S3: новая неизменяемая версия шаблона (owner-only)' })
  @ApiCreatedResponse({ type: TemplateSpecDto })
  async addVersion(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: TemplateSpecInputDto,
  ): Promise<TemplateSpecDto> {
    return (await this.templates.addTemplateVersion(req.user!.profileId, req.user!, id, dto)) as unknown as TemplateSpecDto;
  }

  @Get(':id/versions')
  @Roles('owner')
  @ApiOperation({ summary: 'S3: история версий шаблона (owner-only)' })
  @ApiOkResponse({ type: TemplateVersionsResponseDto })
  async versions(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<TemplateVersionsResponseDto> {
    return { items: (await this.templates.listVersions(req.user!.profileId, req.user!, id)) as unknown as TemplateSpecDto[] };
  }

  @Patch(':id')
  @Roles('owner')
  @ApiOperation({ summary: 'S3: изменить статус шаблона (draft/active/archived, owner-only)' })
  @ApiOkResponse({ type: TemplateDto })
  async updateStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateTemplateStatusDto,
  ): Promise<TemplateDto> {
    return this.templates.setTemplateStatus(req.user!.profileId, req.user!, id, dto.status);
  }
}
