import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/roles.decorator';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { MetricsQueryDto, MetricsResponseDto } from '../jobs/dto/job.dto';
import { MetricsService } from './metrics.service';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('v1/admin')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get('metrics')
  @Roles('owner')
  @ApiOperation({ summary: 'Owner-only метрики за окно [from, to) по created_at (TZ §6.7)' })
  @ApiOkResponse({ type: MetricsResponseDto })
  async getMetrics(@Req() req: AuthenticatedRequest, @Query() query: MetricsQueryDto): Promise<MetricsResponseDto> {
    return this.metrics.getMetrics(req.user!.profileId, query);
  }
}
