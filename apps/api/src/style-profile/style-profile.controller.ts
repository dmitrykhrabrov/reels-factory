import { Body, Controller, Get, HttpCode, Post, Put, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ErrorEnvelopeDto } from '../auth/dto/auth.dto';
import type { StyleProfileResponse } from '@reels/contracts';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { traceUuid } from '../common/trace';
import {
  StyleActivateDto,
  StylePreviewDto,
  StyleProfilePutDto,
  StyleProfileResponseDto,
} from './dto/style-profile.dto';
import { StyleProfileService } from './style-profile.service';

@ApiTags('style-profile')
@ApiBearerAuth()
@Controller('v1/me/style-profile')
export class StyleProfileController {
  constructor(private readonly styleProfile: StyleProfileService) {}

  @Get()
  @ApiOperation({ summary: 'Свой стилевой профиль: profile/active/draft/versions (per-user)' })
  @ApiOkResponse({ type: StyleProfileResponseDto })
  async get(@Req() req: AuthenticatedRequest): Promise<StyleProfileResponse> {
    return this.styleProfile.getProfile(req.user!);
  }

  @Put()
  @ApiOperation({
    summary: 'Создать/обновить draft анкеты/вариантов; active не меняется (только свой профиль)',
  })
  @ApiOkResponse({ type: StyleProfileResponseDto })
  async put(
    @Req() req: AuthenticatedRequest,
    @Body() body: StyleProfilePutDto,
  ): Promise<StyleProfileResponse> {
    return this.styleProfile.putProfile(req.user!, {
      ...(body.answers !== undefined ? { answers: body.answers } : {}),
      ...(body.variants !== undefined ? { variants: body.variants } : {}),
      ...(body.style_prompt !== undefined ? { style_prompt: body.style_prompt } : {}),
    });
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'LLM-предпросмотр: 3×3 вариантов + style_prompt по draft.answers (draft не меняется при ошибке)' })
  @ApiTooManyRequestsResponse({
    type: ErrorEnvelopeDto,
    description: 'RATE_LIMITED (лимит AI-запросов на пользователя) | BUDGET_EXCEEDED (дневной бюджет); заголовок Retry-After',
  })
  @ApiHeader({ name: 'Retry-After', required: false, description: 'Секунды до сброса лимита/бюджета (429)' })
  @ApiOkResponse({ type: StyleProfileResponseDto })
  async preview(
    @Req() req: AuthenticatedRequest,
    @Body() body: StylePreviewDto,
  ): Promise<StyleProfileResponse> {
    return this.styleProfile.preview(req.user!, body?.version_id, traceUuid(req.id));
  }

  @Post('activate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Активировать draft с полными 9 вариантами; предыдущая active → archived' })
  @ApiOkResponse({ type: StyleProfileResponseDto })
  async activate(
    @Req() req: AuthenticatedRequest,
    @Body() body: StyleActivateDto,
  ): Promise<StyleProfileResponse> {
    return this.styleProfile.activate(req.user!, body.version_id, traceUuid(req.id));
  }
}
