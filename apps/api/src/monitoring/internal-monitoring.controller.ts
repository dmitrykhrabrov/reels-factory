import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { Public } from '../auth/public.decorator';
import { traceUuid } from '../common/trace';
import { MonitoringAuthService } from './monitoring-auth.service';
import { MonitoringService } from './monitoring.service';
import {
  ObserverAlertAuditDto,
  ObserverDeliveryAuditDto,
  ObserverReportAuditDto,
  ObserverRunAuditDto,
  ObserverAuditResponseDto,
} from './monitoring.dto';

/**
 * Внутренний audit-endpoint observer. Доступен только с OBSERVER_SERVICE_TOKEN
 * из private-сети; Caddy его не проксирует; agent/owner JWT не подходят.
 * Принимает только агрегаты/ids/коды, не бизнес-таблицы/тексты/промпты/ПД/секреты.
 */
@ApiExcludeController()
@Public()
@Controller('v1/internal/monitoring/observer')
export class InternalMonitoringController {
  constructor(
    private readonly monitoring: MonitoringService,
    private readonly auth: MonitoringAuthService,
  ) {}

  @Post('reports')
  @HttpCode(200)
  async report(@Req() req: FastifyRequest, @Body() dto: ObserverReportAuditDto): Promise<ObserverAuditResponseDto> {
    this.auth.requireObserverToken(req);
    return this.monitoring.auditReport(dto, traceUuid(req.id));
  }

  @Post('alerts')
  @HttpCode(200)
  async alert(@Req() req: FastifyRequest, @Body() dto: ObserverAlertAuditDto): Promise<ObserverAuditResponseDto> {
    this.auth.requireObserverToken(req);
    return this.monitoring.auditAlert(dto, traceUuid(req.id));
  }

  @Post('deliveries')
  @HttpCode(200)
  async delivery(@Req() req: FastifyRequest, @Body() dto: ObserverDeliveryAuditDto): Promise<ObserverAuditResponseDto> {
    this.auth.requireObserverToken(req);
    return this.monitoring.auditDelivery(dto, traceUuid(req.id));
  }

  @Post('runs')
  @HttpCode(200)
  async run(@Req() req: FastifyRequest, @Body() dto: ObserverRunAuditDto): Promise<ObserverAuditResponseDto> {
    this.auth.requireObserverToken(req);
    return this.monitoring.auditRun(dto, traceUuid(req.id));
  }

  @Get('pending-reports')
  async pendingReports(@Req() req: FastifyRequest): Promise<{ items: Array<{ id: string; period_from: string; period_to: string; idempotency_key: string; status: string }> }> {
    this.auth.requireObserverToken(req);
    return { items: await this.monitoring.pendingReportsForObserver() };
  }

  @Get('alerts')
  async alerts(@Req() req: FastifyRequest): Promise<{
    items: Array<{ id: string; rule: string; status: string; dedup_key: string; last_notified_at: string | null; first_fired_at: string }>;
  }> {
    this.auth.requireObserverToken(req);
    return this.monitoring.internalAlerts();
  }
}
