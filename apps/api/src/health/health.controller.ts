import { Controller, Get, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { Public } from '../auth/public.decorator';
import { HealthLiveDto, HealthReadyDto } from './health.dto';
import { HealthService } from './health.service';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('live')
  @ApiOkResponse({ type: HealthLiveDto, description: 'Liveness без зависимостей' })
  live(): HealthLiveDto {
    return this.health.live();
  }

  @Get('ready')
  @ApiOkResponse({ type: HealthReadyDto, description: 'Сервис готов' })
  @ApiServiceUnavailableResponse({ type: HealthReadyDto, description: 'Сервис не готов: 503, status=error' })
  async ready(@Res({ passthrough: true }) reply: FastifyReply): Promise<HealthReadyDto> {
    const result = await this.health.ready();
    reply.code(result.httpStatus);
    return result.body;
  }
}
