import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { TemplateDto, TemplateListResponseDto } from './dto/template.dto';
import { TemplatesService } from './templates.service';

@ApiTags('templates')
@ApiBearerAuth()
@Controller('v1/templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @ApiOperation({ summary: 'Активные шаблоны профиля (3–5 seed-шаблонов)' })
  @ApiOkResponse({ type: TemplateListResponseDto })
  async list(@Req() req: AuthenticatedRequest): Promise<TemplateListResponseDto> {
    return { items: await this.templates.listActive(req.user!.profileId) };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Карточка активного шаблона' })
  @ApiOkResponse({ type: TemplateDto })
  async get(@Req() req: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string): Promise<TemplateDto> {
    return this.templates.getActiveOrThrow(req.user!.profileId, id);
  }
}
