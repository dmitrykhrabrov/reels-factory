import { Controller, Get, Header } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { Public } from '../auth/public.decorator';
import { PrometheusService } from './prometheus.service';

/**
 * Prometheus exposition API (/metrics). Доступ только из внутренней сети:
 * Caddy его не проксирует; публичной аутентификации/секретов в ответе нет.
 */
@Controller()
export class MetricsExpositionController {
  constructor(private readonly prometheus: PrometheusService) {}

  @Get('metrics')
  @Public()
  @ApiExcludeEndpoint()
  @Header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
  async metrics(): Promise<string> {
    return this.prometheus.render();
  }
}
