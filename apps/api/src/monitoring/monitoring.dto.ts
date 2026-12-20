import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class MonitoringPeriodQueryDto {
  @ApiPropertyOptional({ description: 'Начало [from,to), ISO 8601 UTC; по умолчанию to−24ч' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({ description: 'Конец окна, ISO 8601 UTC; по умолчанию now' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class MonitoringTopQueryDto extends MonitoringPeriodQueryDto {
  @ApiPropertyOptional({ enum: ['cost', 'latency'], default: 'cost' })
  @IsOptional()
  @IsIn(['cost', 'latency'])
  metric?: 'cost' | 'latency';

  @ApiPropertyOptional({ enum: ['job', 'assistant', 'rag_chat'] })
  @IsOptional()
  @IsIn(['job', 'assistant', 'rag_chat'])
  kind?: string;

  @ApiPropertyOptional({ default: 10, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class MonitoringRequestsQueryDto extends MonitoringPeriodQueryDto {
  @ApiPropertyOptional({ enum: ['job', 'assistant', 'rag_chat'] })
  @IsOptional()
  @IsIn(['job', 'assistant', 'rag_chat'])
  kind?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  error_code?: string;

  @ApiPropertyOptional({ enum: ['created_at', 'cost', 'latency'], default: 'created_at' })
  @IsOptional()
  @IsIn(['created_at', 'cost', 'latency'])
  sort?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class MonitoringToolCallsQueryDto extends MonitoringPeriodQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  tool?: string;
}

export class MonitoringTimeseriesQueryDto extends MonitoringPeriodQueryDto {
  @ApiProperty({ enum: ['cost', 'requests', 'tokens', 'errors'] })
  @IsIn(['cost', 'requests', 'tokens', 'errors'])
  metric!: 'cost' | 'requests' | 'tokens' | 'errors';

  @ApiPropertyOptional({ description: 'Шаг в секундах (60..86400), по умолчанию 3600' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(86400)
  step?: number;
}

export class MonitoringBudgetQueryDto {
  @ApiPropertyOptional({ enum: ['daily', 'job'], default: 'daily' })
  @IsOptional()
  @IsIn(['daily', 'job'])
  scope?: 'daily' | 'job';
}

export class MonitoringAskDto {
  @ApiProperty({ maxLength: 2000 })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  question!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class MonitoringManualReportDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class MonitoringPeriodDto {
  @ApiProperty()
  from!: string;

  @ApiProperty()
  to!: string;
}

export class MonitoringCostDto {
  @ApiProperty()
  llm!: number;

  @ApiProperty()
  embeddings!: number;

  @ApiProperty()
  total!: number;
}

export class MonitoringTokensDto {
  @ApiProperty()
  prompt!: number;

  @ApiProperty()
  completion!: number;

  @ApiProperty()
  embedding!: number;
}

export class MonitoringLatencyDto {
  @ApiProperty({ nullable: true, type: Number })
  p50!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  p95!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  p99!: number | null;

  @ApiProperty()
  n!: number;
}

export class MonitoringToolAggregateDto {
  @ApiProperty()
  tool!: string;

  @ApiProperty()
  total!: number;

  @ApiProperty()
  succeeded!: number;

  @ApiProperty()
  failed!: number;

  @ApiProperty()
  latency_ms!: MonitoringLatencyDto;
}

export class MonitoringBudgetDto {
  @ApiProperty()
  scope!: string;

  @ApiProperty()
  limit_usd!: number;

  @ApiProperty()
  used_usd!: number;

  @ApiProperty()
  remaining_usd!: number;

  @ApiProperty()
  ratio!: number;

  @ApiProperty()
  exceeded!: boolean;
}

export class MonitoringHealthQueueDto {
  @ApiProperty()
  queue!: string;

  @ApiProperty()
  depth!: number;

  @ApiProperty()
  oldest_age_seconds!: number;
}

export class MonitoringHealthDto {
  @ApiProperty()
  worker_online!: boolean;

  @ApiProperty({ nullable: true, type: Number })
  worker_heartbeat_age_seconds!: number | null;

  @ApiProperty({ type: [MonitoringHealthQueueDto] })
  queues!: MonitoringHealthQueueDto[];
}

export class MonitoringSourcesDto {
  @ApiProperty()
  postgres!: string;

  @ApiProperty()
  prometheus!: string;

  @ApiProperty()
  degraded!: boolean;
}

export class MonitoringSummaryDto {
  @ApiProperty({ type: MonitoringPeriodDto })
  period!: MonitoringPeriodDto;

  @ApiProperty()
  requests_total!: number;

  @ApiProperty({ type: MonitoringCostDto })
  cost_usd!: MonitoringCostDto;

  @ApiProperty({ type: MonitoringTokensDto })
  tokens!: MonitoringTokensDto;

  @ApiProperty({ type: MonitoringLatencyDto })
  latency_ms!: MonitoringLatencyDto;

  @ApiProperty()
  error_rate!: number;

  @ApiProperty()
  retry_rate!: number;

  @ApiProperty({ type: [MonitoringToolAggregateDto] })
  tools!: MonitoringToolAggregateDto[];

  @ApiProperty({ type: MonitoringBudgetDto })
  budget!: MonitoringBudgetDto;

  @ApiProperty({ type: MonitoringSourcesDto })
  sources!: MonitoringSourcesDto;

  @ApiProperty({ type: MonitoringHealthDto })
  health!: MonitoringHealthDto;
}

export class MonitoringRequestItemDto {
  @ApiProperty()
  rank!: number;

  @ApiProperty()
  request_id!: string;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty({ enum: ['job', 'assistant', 'rag_chat'] })
  kind!: string;

  @ApiProperty({ nullable: true, type: String })
  job_id!: string | null;

  @ApiProperty({ nullable: true, type: String })
  turn_id!: string | null;

  @ApiProperty()
  cost_usd!: number;

  @ApiProperty()
  tokens!: number;

  @ApiProperty()
  latency_ms!: number;

  @ApiProperty()
  tools_count!: number;

  @ApiProperty()
  attempts!: number;

  @ApiProperty()
  status!: string;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;

  @ApiProperty()
  created_at!: string;
}

export class MonitoringTopResponseDto {
  @ApiProperty({ type: [MonitoringRequestItemDto] })
  items!: MonitoringRequestItemDto[];

  @ApiProperty({ type: MonitoringPeriodDto })
  period!: MonitoringPeriodDto;

  @ApiProperty({ type: MonitoringSourcesDto })
  sources!: MonitoringSourcesDto;
}

export class MonitoringRequestsResponseDto {
  @ApiProperty({ type: [MonitoringRequestItemDto] })
  items!: MonitoringRequestItemDto[];

  @ApiProperty({ nullable: true, type: String })
  next_cursor!: string | null;

  @ApiProperty()
  limit!: number;
}

export class MonitoringModelCallDto {
  @ApiProperty()
  kind!: string;

  @ApiProperty()
  stage!: string;

  @ApiProperty({ nullable: true, type: String })
  provider!: string | null;

  @ApiProperty({ nullable: true, type: String, description: 'F-14: безопасный закрытый код причины ошибки провайдера' })
  provider_code!: string | null;

  @ApiProperty({ nullable: true, type: String, description: 'F-14: безопасная категория ошибки провайдера' })
  provider_type!: string | null;

  @ApiProperty({ nullable: true, type: Number, description: 'F-14: HTTP-статус ответа провайдера (без тела)' })
  provider_status!: number | null;

  @ApiProperty({ nullable: true, type: String })
  model!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  prompt_tokens!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  completion_tokens!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  embedding_tokens!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  cost_usd!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  latency_ms!: number | null;

  @ApiProperty()
  status!: string;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  attempt!: number | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'F-18/A: purpose AI-вызова (generation/revision/repair) из безопасного события',
  })
  purpose!: string | null;

  @ApiProperty({ nullable: true, type: Number, description: 'F-18/A: номер repair-раунда стадии script' })
  repair_round!: number | null;

  @ApiProperty({ nullable: true, type: String })
  created_at!: string | null;
}

export class MonitoringToolCallDto {
  @ApiProperty()
  tool!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  latency_ms!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  step!: number | null;
}

export class MonitoringIssueDto {
  @ApiProperty({ description: 'Путь поля из безопасной диагностики валидатора' })
  path!: string;

  @ApiProperty({ description: 'Сообщение валидатора без сырого ответа/промпта' })
  message!: string;

  @ApiProperty({ nullable: true, type: Number, description: 'Номер сцены из диагностики, если известен' })
  scene!: number | null;

  @ApiProperty({ nullable: true, type: String, description: 'Слот шаблона из диагностики, если известен' })
  slot!: string | null;
}

export class MonitoringRetryEventDto {
  @ApiProperty({ nullable: true, type: String })
  stage!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  attempt!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  next_attempt!: number | null;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;

  @ApiProperty({ description: 'Безопасная причина retry по закрытому коду' })
  reason!: string;

  @ApiProperty({ nullable: true, type: Number })
  backoff_ms!: number | null;

  @ApiProperty({ type: [MonitoringIssueDto] })
  issues!: MonitoringIssueDto[];

  @ApiProperty({ nullable: true, type: String })
  created_at!: string | null;
}

export class MonitoringFailureDto {
  @ApiProperty({ nullable: true, type: String })
  stage!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  attempt!: number | null;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;

  @ApiProperty({ nullable: true, type: String, description: 'F-14: безопасный provider_code (если ошибка провайдера)' })
  provider_code!: string | null;

  @ApiProperty({ nullable: true, type: String, description: 'F-14: безопасный provider_type' })
  provider_type!: string | null;

  @ApiProperty({ nullable: true, type: Number, description: 'F-14: HTTP-статус провайдера без тела ответа' })
  provider_status!: number | null;

  @ApiProperty({ description: 'Безопасная причина ошибки по закрытому коду' })
  reason!: string;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty()
  latency_ms!: number;

  @ApiProperty({ type: [MonitoringIssueDto] })
  issues!: MonitoringIssueDto[];
}

export class MonitoringRequestDetailDto {
  @ApiProperty({ type: MonitoringRequestItemDto })
  request!: MonitoringRequestItemDto;

  @ApiProperty({ type: [MonitoringModelCallDto] })
  calls!: MonitoringModelCallDto[];

  @ApiProperty({ type: [MonitoringToolCallDto] })
  tools!: MonitoringToolCallDto[];

  @ApiProperty({ type: [MonitoringModelCallDto] })
  errors!: MonitoringModelCallDto[];

  @ApiProperty()
  retries!: number;

  @ApiProperty({ nullable: true, type: String, description: 'F-04: стадия завершающей ошибки/попытки' })
  stage!: string | null;

  @ApiProperty({ nullable: true, type: Number, description: 'F-04: номер завершающей попытки' })
  attempt!: number | null;

  @ApiProperty({ type: [MonitoringIssueDto], description: 'F-04: безопасные issues валидации (path/message, сцена/слот)' })
  issues!: MonitoringIssueDto[];

  @ApiProperty({ type: [MonitoringRetryEventDto], description: 'F-04: причина retry по попыткам' })
  retry_events!: MonitoringRetryEventDto[];

  @ApiProperty({ type: MonitoringFailureDto, nullable: true, description: 'F-04: безопасная итоговая ошибка запроса' })
  failure!: MonitoringFailureDto | null;
}

export class MonitoringToolCallsResponseDto {
  @ApiProperty({ type: [MonitoringToolAggregateDto] })
  items!: MonitoringToolAggregateDto[];

  @ApiProperty({ type: MonitoringPeriodDto })
  period!: MonitoringPeriodDto;
}

export class MonitoringTimeseriesPointDto {
  @ApiProperty()
  ts!: string;

  @ApiProperty()
  value!: number;
}

export class MonitoringTimeseriesResponseDto {
  @ApiProperty({ type: [MonitoringTimeseriesPointDto] })
  points!: MonitoringTimeseriesPointDto[];

  @ApiProperty()
  metric!: string;

  @ApiProperty({ type: MonitoringPeriodDto })
  period!: MonitoringPeriodDto;

  @ApiProperty()
  degraded!: boolean;
}

export class MonitoringBudgetResponseDto {
  @ApiProperty()
  scope!: string;

  @ApiProperty()
  limit_usd!: number;

  @ApiProperty()
  used_usd!: number;

  @ApiProperty()
  remaining_usd!: number;

  @ApiProperty()
  ratio!: number;

  @ApiProperty()
  exceeded!: boolean;
}

export class MonitoringAlertDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  rule!: string;

  @ApiProperty()
  severity!: string;

  @ApiProperty()
  window_sec!: number;

  @ApiProperty()
  threshold!: number;

  @ApiProperty()
  observed_value!: number;

  @ApiProperty()
  status!: string;

  @ApiProperty()
  dedup_key!: string;

  @ApiProperty()
  first_fired_at!: string;

  @ApiProperty({ nullable: true, type: String })
  last_notified_at!: string | null;

  @ApiProperty({ nullable: true, type: String })
  resolved_at!: string | null;

  @ApiProperty({ type: Object, additionalProperties: true })
  payload!: Record<string, unknown>;

  @ApiProperty()
  trace_id!: string;
}

export class MonitoringAlertsResponseDto {
  @ApiProperty({ type: [MonitoringAlertDto] })
  items!: MonitoringAlertDto[];
}

export class MonitoringReportDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  report_type!: string;

  @ApiProperty()
  period_from!: string;

  @ApiProperty()
  period_to!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty()
  delivery_channel!: string;

  @ApiProperty()
  delivery_status!: string;

  @ApiProperty({ type: Object, additionalProperties: true })
  payload!: Record<string, unknown>;

  @ApiProperty({ nullable: true, type: String })
  generated_at!: string | null;

  @ApiProperty({ nullable: true, type: String })
  delivered_at!: string | null;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty()
  created_at!: string;
}

export class MonitoringReportsResponseDto {
  @ApiProperty({ type: [MonitoringReportDto] })
  items!: MonitoringReportDto[];
}

export class MonitoringAskResponseDto {
  @ApiProperty()
  answer!: string;

  @ApiProperty({ type: Object, additionalProperties: true })
  data!: Record<string, unknown>;

  @ApiProperty({ type: MonitoringPeriodDto })
  period!: MonitoringPeriodDto;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty({ type: MonitoringSourcesDto })
  sources!: MonitoringSourcesDto;

  @ApiProperty()
  degraded!: boolean;
}

export class MonitoringManualReportResponseDto {
  @ApiProperty()
  report_id!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty()
  trace_id!: string;
}

// ------------------------------------------------------------ internal observer audit

export class ObserverReportAuditDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  report_id?: string;

  @ApiProperty()
  @IsString()
  report_type!: string;

  @ApiProperty()
  @IsString()
  period_from!: string;

  @ApiProperty()
  @IsString()
  period_to!: string;

  @ApiProperty()
  @IsString()
  status!: string;

  @ApiProperty()
  @IsString()
  delivery_channel!: string;

  @ApiProperty()
  @IsString()
  delivery_status!: string;

  @ApiPropertyOptional({ type: Object, additionalProperties: true })
  @IsOptional()
  payload?: Record<string, unknown>;

  @ApiProperty()
  @IsString()
  idempotency_key!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  generated_at?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  delivered_at?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  error_code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  trace_id?: string;
}

export class ObserverAlertAuditDto {
  @ApiProperty()
  @IsString()
  rule!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  severity?: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  window_sec!: number;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  threshold!: number;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  observed_value!: number;

  @ApiProperty({ enum: ['open', 'resolved'] })
  @IsIn(['open', 'resolved'])
  status!: 'open' | 'resolved';

  @ApiProperty()
  @IsString()
  dedup_key!: string;

  @ApiPropertyOptional({ type: Object, additionalProperties: true })
  @IsOptional()
  payload?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  trace_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  first_fired_at?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  last_notified_at?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  resolved_at?: string;
}

export class ObserverDeliveryAuditDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  report_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  alert_id?: string;

  @ApiProperty({ enum: ['telegram'] })
  @IsIn(['telegram'])
  channel!: 'telegram';

  @ApiProperty()
  @IsString()
  status!: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  attempt?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  error_code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  trace_id?: string;
}

export class ObserverRunAuditDto {
  @ApiProperty()
  @IsString()
  trace_id!: string;

  @ApiProperty()
  @IsString()
  started_at!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  finished_at?: string;

  @ApiProperty()
  @IsString()
  status!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  period_from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  period_to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  error_code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  report_id?: string;

  @ApiPropertyOptional({ type: Object, additionalProperties: true })
  @IsOptional()
  payload?: Record<string, unknown>;
}

export class ObserverAuditResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty({ nullable: true, type: String })
  status?: string | null;

  @ApiPropertyOptional()
  is_new?: boolean;

  @ApiPropertyOptional({ nullable: true, type: String })
  delivery_status?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  last_notified_at?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  first_fired_at?: string | null;
}
