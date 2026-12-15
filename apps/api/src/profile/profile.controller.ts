import { Controller, Get, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { ProfileResponseDto } from './dto/profile.dto';
import { ProfileService } from './profile.service';

@ApiTags('profile')
@ApiBearerAuth()
@Controller('v1')
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @Get('profile')
  @ApiOperation({ summary: 'Профиль (read-only), active_prompts, шкалы с описаниями (профиль серверный)' })
  @ApiOkResponse({ type: ProfileResponseDto })
  async getProfile(@Req() req: AuthenticatedRequest): Promise<ProfileResponseDto> {
    return this.profile.getProfile(req.user!.profileId);
  }
}
