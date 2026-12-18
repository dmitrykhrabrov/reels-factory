import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiAcceptedResponse, ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { Public } from '../auth/public.decorator';
import { requireIdempotencyKey } from '../common/idempotency';
import { traceUuid } from '../common/trace';
import { MonitoringAuthService } from './monitoring-auth.service';
import { MonitoringService } from './monitoring.service';
import {
  MonitoringAlertsResponseDto,
  MonitoringAskDto,
  MonitoringAskResponseDto,
  MonitoringBudgetQueryDto,
  MonitoringBudgetResponseDto,
  MonitoringManualReportDto,
  MonitoringManualReportResponseDto,
  MonitoringPeriodQueryDto,
  MonitoringReportsResponseDto,
  MonitoringRequestDetailDto,
  MonitoringRequestsQueryDto,
  MonitoringRequestsResponseDto,
  MonitoringSummaryDto,
  MonitoringTimeseriesQueryDto,
  MonitoringTimeseriesResponseDto,
  MonitoringToolCallsQueryDto,
  MonitoringToolCallsResponseDto,
  MonitoringTopQueryDto,
  MonitoringTopResponseDto,
} from './monitoring.dto';

@ApiTags('monitoring')
@ApiBearerAuth()
@Public()
@Controller('v1/monitoring')
export class MonitoringController {
  constructor(
    private readonly monitoring: MonitoringService,
    private readonly auth: MonitoringAuthService,
  ) {}

  @Get('summary')
  @ApiOperation({ summary: 'S3 read-only: сводка за [from,to); owner JWT или read-only agent token' })
  @ApiOkResponse({ type: MonitoringSummaryDto })
  async summary(@Req() req: AuthenticatedRequest, @Query() query: MonitoringPeriodQueryDto): Promise<MonitoringSummaryDto> {
    const principal = await this.auth.resolve(req);
    return this.monitoring.summary(principal.user.profileId, query);
  }

  @Get('top')
  @ApiOperation({ summary: 'S3 read-only: top-N самых дорогих/медленных запросов' })
  @ApiOkResponse({ type: MonitoringTopResponseDto })
  async top(@Req() req: AuthenticatedRequest, @Query() query: MonitoringTopQueryDto): Promise<MonitoringTopResponseDto> {
    const principal = await this.auth.resolve(req);
    return this.monitoring.top(principal.user.profileId, query);
  }

  @Get('requests')
  @ApiOperation({ summary: 'S3 read-only: список запросов с фильтрами/курсором/limit' })
  @ApiOkResponse({ type: MonitoringRequestsResponseDto })
  async requests(
    @Req() req: AuthenticatedRequest,
    @Query() query: MonitoringRequestsQueryDto,
  ): Promise<MonitoringRequestsResponseDto> {
    const principal = await this.auth.resolve(req);
    return this.monitoring.requests(principal.user.profileId, query);
  }

  @Get('requests/:id')
  @ApiOperation({ summary: 'S3 read-only: детали одного запроса (per-call/tools/errors/retries, без текстов)' })
  @ApiOkResponse({ type: MonitoringRequestDetailDto })
  async requestDetail(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<MonitoringRequestDetailDto> {
    const principal = await this.auth.resolve(req);
    return this.monitoring.requestDetail(principal.user.profileId, id);
  }

  @Get('tool-calls')
  @ApiOperation({ summary: 'S3 read-only: агрегаты по инструментам за период' })
  @ApiOkResponse({ type: MonitoringToolCallsResponseDto })
  async toolCalls(
    @Req() req: AuthenticatedRequest,
    @Query() query: MonitoringToolCallsQueryDto,
  ): Promise<MonitoringToolCallsResponseDto> {
    const principal = await this.auth.resolve(req);
    return this.monitoring.toolCalls(principal.user.profileId, query);
  }

  @Get('timeseries')
  @ApiOperation({ summary: 'S3 read-only: временной ряд (cost/requests/tokens/errors)' })
  @ApiOkResponse({ type: MonitoringTimeseriesResponseDto })
  async timeseries(
    @Req() req: AuthenticatedRequest,
    @Query() query: MonitoringTimeseriesQueryDto,
  ): Promise<MonitoringTimeseriesResponseDto> {
    const principal = await this.auth.resolve(req);
    return this.monitoring.timeseries(principal.user.profileId, query);
  }

  @Get('budget')
  @ApiOperation({ summary: 'S3 read-only: использование дневного/задачного бюджета' })
  @ApiOkResponse({ type: MonitoringBudgetResponseDto })
  async budget(
    @Req() req: AuthenticatedRequest,
    @Query() query: MonitoringBudgetQueryDto,
  ): Promise<MonitoringBudgetResponseDto> {
    await this.auth.resolve(req);
    return this.monitoring.budget(query);
  }

  @Get('alerts')
  @ApiOperation({ summary: 'S3: история/статус алертов (только owner)' })
  @ApiOkResponse({ type: MonitoringAlertsResponseDto })
  async alerts(@Req() req: AuthenticatedRequest): Promise<MonitoringAlertsResponseDto> {
    const principal = await this.auth.resolve(req);
    this.auth.requireOwner(principal);
    return this.monitoring.alerts(principal.user.profileId);
  }

  @Get('reports')
  @ApiOperation({ summary: 'S3: история отчётов observer (только owner)' })
  @ApiOkResponse({ type: MonitoringReportsResponseDto })
  async reports(@Req() req: AuthenticatedRequest): Promise<MonitoringReportsResponseDto> {
    const principal = await this.auth.resolve(req);
    this.auth.requireOwner(principal);
    return this.monitoring.reports(principal.user.profileId);
  }

  @Post('ask')
  @HttpCode(200)
  @ApiOperation({ summary: 'S3: вопрос о состоянии сервиса; ответ детерминированно только по метрикам (owner, LLM нет)' })
  @ApiOkResponse({ type: MonitoringAskResponseDto })
  async ask(@Req() req: AuthenticatedRequest, @Body() dto: MonitoringAskDto): Promise<MonitoringAskResponseDto> {
    const principal = await this.auth.resolve(req);
    this.auth.requireOwner(principal);
    const traceId = traceUuid(req.id);
    return this.monitoring.ask(principal.user.profileId, dto, traceId);
  }

  @Post('reports')
  @HttpCode(202)
  @ApiOperation({ summary: 'S3: ручной запуск отчёта за период (owner; доставку выполняет observer)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: MonitoringManualReportResponseDto })
  async manualReport(
    @Req() req: AuthenticatedRequest,
    @Body() dto: MonitoringManualReportDto,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<MonitoringManualReportResponseDto> {
    const principal = await this.auth.resolve(req);
    this.auth.requireOwner(principal);
    const key = requireIdempotencyKey(idempotencyKey);
    return this.monitoring.manualReport(principal.user.profileId, dto, key, traceUuid(req.id));
  }
}
