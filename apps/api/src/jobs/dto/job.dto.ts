import { ApiExtraModels, ApiProperty, ApiPropertyOptional, getSchemaPath } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { JOB_STATUSES, type JobStatus } from '@reels/contracts';
import { JobSettingsDto, JobSettingsInputDto } from '../../common/dto/settings.dto';
import { PromptVersionRefDto } from '../../profile/dto/profile.dto';
import { JobStyleMetadataDto } from '../../style-profile/dto/style-profile.dto';

export class CreateJobDto {
  @ApiProperty({ format: 'uuid', description: 'Активный шаблон' })
  @IsUUID()
  template_id!: string;

  @ApiProperty({ example: 'Сделай ролик о том, почему люди боятся просить о помощи', maxLength: 4000 })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  topic!: string;

  @ApiPropertyOptional({ example: 'взрослые люди, которым трудно обращаться за поддержкой', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  audience?: string;

  @ApiPropertyOptional({ example: 'https://example.org/help', maxLength: 2000, description: 'Не скачивается' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  link?: string;

  @ApiPropertyOptional({ example: 'Просить о помощи — не слабость.', maxLength: 10000 })
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  own_text?: string;

  @ApiPropertyOptional({ type: JobSettingsInputDto, description: 'Отсутствующие шкалы берутся из defaults профиля' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => JobSettingsInputDto)
  settings?: JobSettingsInputDto;
}

export class JobAcceptedResponseDto {
  @ApiProperty({ format: 'uuid' })
  job_id!: string;

  @ApiProperty({ enum: JOB_STATUSES })
  status!: JobStatus;

  @ApiProperty({ description: 'Trace-id job — один на HTTP, очередь, worker и события' })
  trace_id!: string;
}

export class SelectIdeaDto {
  @ApiProperty({ format: 'uuid', description: 'idea_id идеи этого job' })
  @IsUUID()
  idea_id!: string;
}

/** F-08: выбор одного из slot-ready-вариантов сценария. */
export class SelectScriptDto {
  @ApiProperty({ format: 'uuid', description: 'variant_id активного варианта сценария этого job' })
  @IsUUID()
  variant_id!: string;
}

/** F-08: ревизия варианта сценария промптом пользователя (новая версия). */
export class ReviseScriptDto {
  @ApiProperty({ example: 'Сделай хук короче и мягче', maxLength: 4000, description: 'Промпт ревизии' })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  prompt!: string;
}

export class JobInputDto {
  @ApiProperty()
  topic!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  audience?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  link?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  own_text?: string | null;
}

export class IdeaDto {
  @ApiProperty({ format: 'uuid' })
  idea_id!: string;

  @ApiProperty()
  ordinal!: number;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  hook!: string;

  @ApiProperty()
  angle!: string;

  @ApiProperty()
  summary!: string;

  @ApiProperty({ type: [String] })
  source_refs!: string[];
}

export class JobIdeaDto extends IdeaDto {
  @ApiProperty({ format: 'uuid' })
  job_id!: string;
}

export class ScriptSceneDto {
  @ApiProperty()
  ordinal!: number;

  @ApiProperty()
  duration_sec!: number;

  @ApiProperty()
  text!: string;

  @ApiProperty()
  visual_note!: string;
}

export class ScriptDto {
  @ApiProperty({ type: [ScriptSceneDto] })
  scenes!: ScriptSceneDto[];
}

/** F-08: текстовый слот slot-ready-сценария. */
export class ScriptVariantSlotDto {
  @ApiProperty()
  slot_id!: string;

  @ApiProperty()
  content!: string;
}

/** F-08: содержимое slot-ready-варианта (только тексты слотов). */
export class ScriptVariantContentDto {
  @ApiProperty({ type: [ScriptVariantSlotDto] })
  slots!: ScriptVariantSlotDto[];
}

/** F-18/A: repair-пометка проблемного слота (rounds/slots/issues, без текстов). */
export class ScriptVariantRepairSlotDto {
  @ApiProperty()
  variant_ordinal!: number;

  @ApiProperty()
  slot_id!: string;

  @ApiProperty({ type: [String], description: 'Коды issues проблемного слота (TEXT_OVERFLOW, CTA_BAN, ...)' })
  issues!: string[];
}

export class ScriptVariantRepairDto {
  @ApiProperty({ description: 'Число repair-раундов стадии до сохранения варианта' })
  rounds!: number;

  @ApiProperty({ type: [ScriptVariantRepairSlotDto] })
  slots!: ScriptVariantRepairSlotDto[];

  @ApiProperty({ type: [String], description: 'Уникальные коды issues repair' })
  issues!: string[];
}

/** F-08: вариант сценария (generation/revision) с историей версий. */
export class ScriptVariantDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty()
  ordinal!: number;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  parent_id!: string | null;

  @ApiProperty({ enum: ['generation', 'revision'] })
  source!: 'generation' | 'revision';

  @ApiProperty({ enum: ['active', 'selected', 'superseded'] })
  status!: 'active' | 'selected' | 'superseded';

  @ApiProperty({ type: ScriptVariantContentDto })
  content!: ScriptVariantContentDto;

  @ApiProperty({
    type: ScriptVariantRepairDto,
    nullable: true,
    description: 'F-18/A: nullable repair-метаданные (rounds/slots/issues); модель поле не задаёт',
  })
  repair!: ScriptVariantRepairDto | null;
}

/** F-08: ответ на ревизию сценария промптом (новая версия). */
export class ScriptRevisionAcceptedDto {
  @ApiProperty({ format: 'uuid' })
  job_id!: string;

  @ApiProperty({ format: 'uuid' })
  variant_id!: string;

  @ApiProperty()
  ordinal!: number;

  @ApiProperty()
  version!: number;

  @ApiProperty()
  revision_count!: number;

  @ApiProperty({ enum: JOB_STATUSES })
  status!: JobStatus;

  @ApiProperty()
  trace_id!: string;
}

export class StoryboardSceneDto {
  @ApiProperty()
  ordinal!: number;

  @ApiProperty()
  start_sec!: number;

  @ApiProperty()
  duration_sec!: number;

  @ApiProperty({ enum: ['text', 'stock', 'author_video', 'none'] })
  visual_kind!: string;

  @ApiProperty()
  visual_note!: string;
}

export class StoryboardSlotDto {
  @ApiProperty()
  slot_id!: string;

  @ApiProperty()
  scene_ordinal!: number;

  @ApiProperty()
  content!: string;
}

export class StoryboardDto {
  @ApiProperty({ format: 'uuid' })
  template_id!: string;

  @ApiProperty()
  template_version!: string;

  @ApiProperty({ type: [StoryboardSceneDto] })
  scenes!: StoryboardSceneDto[];

  @ApiProperty({ type: [StoryboardSlotDto] })
  slots!: StoryboardSlotDto[];
}

export class StoryboardV3MediaDto {
  @ApiProperty()
  slot_id!: string;

  @ApiProperty({ format: 'uuid' })
  asset_id!: string;

  @ApiProperty({ enum: ['music', 'video_meme', 'photo_meme', 'photo'] })
  kind!: string;

  @ApiProperty()
  checksum!: string;

  @ApiProperty({ nullable: true, type: Number })
  duration_sec!: number | null;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  source!: string;

  @ApiProperty({ nullable: true, type: String })
  license!: string | null;

  @ApiProperty({ nullable: true, type: String })
  attribution!: string | null;

  @ApiProperty()
  owner_risk!: boolean;

  @ApiPropertyOptional()
  preview_url?: string;
}

export class StoryboardV3TextDto {
  @ApiProperty()
  slot_id!: string;

  @ApiProperty()
  content!: string;

  @ApiProperty()
  role!: string;
}

export class StoryboardV3SceneDto {
  @ApiProperty()
  ordinal!: number;

  @ApiProperty()
  start_sec!: number;

  @ApiProperty()
  duration_sec!: number;

  @ApiProperty({ enum: ['cut', 'fade', 'slide', 'wipe', 'zoom'] })
  transition!: string;

  @ApiProperty()
  transition_duration_sec!: number;

  @ApiProperty({ type: [StoryboardV3MediaDto] })
  media!: StoryboardV3MediaDto[];

  @ApiProperty({ type: [StoryboardV3TextDto] })
  text!: StoryboardV3TextDto[];
}

export class StoryboardV3AudioDto {
  @ApiProperty()
  slot_id!: string;

  @ApiProperty({ format: 'uuid' })
  asset_id!: string;

  @ApiProperty()
  start_sec!: number;

  @ApiProperty()
  checksum!: string;

  @ApiProperty({ nullable: true, type: Number })
  duration_sec!: number | null;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  source!: string;

  @ApiProperty({ nullable: true, type: String })
  license!: string | null;

  @ApiProperty({ nullable: true, type: String })
  attribution!: string | null;

  @ApiProperty()
  owner_risk!: boolean;

  @ApiPropertyOptional()
  preview_url?: string;
}

export class StoryboardV3WarningDto {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiPropertyOptional()
  scene_ordinal?: number;
}

export class StoryboardV3TemplateRefDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  version!: string;

  @ApiProperty()
  composition_type!: string;
}

export class StoryboardV3Dto {
  @ApiProperty({ enum: ['storyboard.v3'] })
  schema!: 'storyboard.v3';

  @ApiProperty({ type: StoryboardV3TemplateRefDto })
  template!: StoryboardV3TemplateRefDto;

  @ApiProperty({ enum: ['llm_tools'] })
  generated_by!: 'llm_tools';

  @ApiProperty({ enum: ['model'] })
  timing_source!: 'model';

  @ApiProperty({ type: [StoryboardV3SceneDto] })
  scenes!: StoryboardV3SceneDto[];

  @ApiProperty({ type: StoryboardV3AudioDto, nullable: true })
  audio!: StoryboardV3AudioDto | null;

  @ApiProperty()
  total_duration_sec!: number;

  @ApiProperty({ enum: ['ready'] })
  status!: 'ready';

  @ApiProperty({ type: [StoryboardV3WarningDto] })
  warnings!: StoryboardV3WarningDto[];
}

export class TemplateRefDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  version!: string;

  @ApiProperty()
  title!: string;
}

export class JobUsageDto {
  @ApiProperty()
  prompt_tokens!: number;

  @ApiProperty()
  completion_tokens!: number;

  @ApiProperty({ description: 'Стоимость всех AI-попыток job, USD' })
  cost_usd!: number;
}

export class JobErrorDto {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiPropertyOptional({
    type: Object,
    additionalProperties: true,
    description: 'Например {scope: job|daily} для BUDGET_EXCEEDED',
  })
  details?: Record<string, unknown>;
}

@ApiExtraModels(StoryboardDto, StoryboardV3Dto)
export class JobResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  profile_id!: string;

  @ApiProperty({ enum: JOB_STATUSES })
  status!: JobStatus;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty({ nullable: true, type: String, description: 'Sprint 2: родитель для jobs.revise; иначе null' })
  parent_job_id!: string | null;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  updated_at!: string;

  @ApiProperty({ nullable: true, type: String })
  finished_at!: string | null;

  @ApiProperty({ type: TemplateRefDto })
  template!: TemplateRefDto;

  @ApiProperty({ type: JobInputDto })
  input!: JobInputDto;

  @ApiProperty({ type: JobSettingsDto })
  settings!: JobSettingsDto;

  @ApiPropertyOptional({
    type: JobStyleMetadataDto,
    nullable: true,
    description: 'F-16: безопасные metadata стиля (source/version/levels), без текстов вариантов; null — старый job',
  })
  style?: JobStyleMetadataDto | null;

  @ApiProperty()
  model!: string;

  @ApiProperty({ type: [PromptVersionRefDto] })
  prompt_versions!: PromptVersionRefDto[];

  @ApiProperty({ nullable: true, type: String })
  selected_idea_id!: string | null;

  @ApiPropertyOptional({ type: [IdeaDto] })
  ideas?: IdeaDto[];

  @ApiPropertyOptional({ type: IdeaDto })
  selected_idea?: IdeaDto;

  @ApiPropertyOptional({
    type: [ScriptVariantDto],
    description: 'F-08: slot-ready-варианты сценария (2 варианта + история ревизий)',
  })
  script_variants?: ScriptVariantDto[];

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'F-08: выбранный вариант сценария',
  })
  selected_script_variant_id!: string | null;

  @ApiProperty({ description: 'F-08: число ревизий сценария (лимит 3 на job)' })
  revision_count!: number;

  @ApiPropertyOptional({ type: ScriptDto })
  script?: ScriptDto;

  @ApiPropertyOptional({
    description: 'storyboard.v2 — история S1–S3.5; storyboard.v3 — LLM-storyboard с tool-поиском (ADR-025)',
    oneOf: [{ $ref: getSchemaPath(StoryboardDto) }, { $ref: getSchemaPath(StoryboardV3Dto) }],
  })
  storyboard?: StoryboardDto | StoryboardV3Dto;

  @ApiPropertyOptional({
    nullable: true,
    enum: ['llm_tools'],
    description: 'ADR-025: метка нового storyboard-этапа; null/отсутствует у старых job',
  })
  storyboard_engine?: 'llm_tools' | null;

  @ApiPropertyOptional({ type: JobErrorDto })
  error?: JobErrorDto;

  @ApiProperty({ type: JobUsageDto })
  usage!: JobUsageDto;
}

export class JobSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: JOB_STATUSES })
  status!: JobStatus;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty({ nullable: true, type: String, description: 'Sprint 2: родитель для jobs.revise; иначе null' })
  parent_job_id!: string | null;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  updated_at!: string;

  @ApiProperty({ type: TemplateRefDto })
  template!: TemplateRefDto;

  @ApiProperty({ example: 'Сделай ролик о том, почему люди боятся просить о помощи' })
  topic!: string;
}

export class JobListResponseDto {
  @ApiProperty({ type: [JobSummaryDto] })
  items!: JobSummaryDto[];

  @ApiProperty({ type: String, nullable: true, description: 'Курсор для следующей страницы' })
  next_cursor!: string | null;
}

export class ListJobsQueryDto {
  @ApiPropertyOptional({ enum: JOB_STATUSES })
  @IsOptional()
  @IsIn(JOB_STATUSES as unknown as string[])
  status?: JobStatus;

  @ApiPropertyOptional({ description: 'Курсор из next_cursor' })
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

export class JobEventDto {
  @ApiProperty()
  id!: number;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty({ type: String, nullable: true })
  job_id!: string | null;

  @ApiProperty()
  event!: string;

  @ApiProperty({ type: String, nullable: true })
  stage!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  attempt!: number | null;

  @ApiProperty({ type: String, nullable: true })
  status!: string | null;

  @ApiProperty({ type: String, nullable: true })
  error_code!: string | null;

  @ApiProperty({ type: String, nullable: true })
  model!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  prompt_tokens!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  completion_tokens!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  cost_usd!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  latency_ms!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  queue_wait_ms!: number | null;

  @ApiProperty({ type: Object, nullable: true, additionalProperties: true })
  payload!: Record<string, unknown> | null;

  @ApiProperty()
  created_at!: string;
}

export class JobEventsResponseDto {
  @ApiProperty({ type: [JobEventDto] })
  items!: JobEventDto[];
}

export class LatencyQuantilesDto {
  @ApiProperty({ type: Number, nullable: true })
  p50!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  p95!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  p99!: number | null;

  @ApiProperty()
  n!: number;
}

export class LatencyComponentsDto {
  @ApiProperty({ type: LatencyQuantilesDto })
  end_to_end!: LatencyQuantilesDto;

  @ApiProperty({ type: LatencyQuantilesDto })
  active!: LatencyQuantilesDto;

  @ApiProperty({ type: LatencyQuantilesDto })
  queue!: LatencyQuantilesDto;

  @ApiProperty({ type: LatencyQuantilesDto })
  ai!: LatencyQuantilesDto;

  @ApiProperty({ type: LatencyQuantilesDto })
  human_wait!: LatencyQuantilesDto;

  @ApiProperty({ nullable: true, type: Number, description: 'В Sprint 1 рендера нет' })
  render!: number | null;
}

export class CostMetricsDto {
  @ApiProperty()
  total!: number;

  @ApiProperty({ nullable: true, type: Number })
  per_succeeded!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  per_generated!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  per_accepted!: number | null;
}

export class AssistantMetricsCostDto {
  @ApiProperty()
  llm!: number;

  @ApiProperty()
  embeddings!: number;

  @ApiProperty()
  total!: number;
}

export class AssistantMetricsTokensDto {
  @ApiProperty()
  prompt!: number;

  @ApiProperty()
  completion!: number;

  @ApiProperty()
  total!: number;
}

export class AssistantMetricsDto {
  @ApiProperty()
  turns!: number;

  @ApiProperty()
  failed!: number;

  @ApiProperty()
  timeouts!: number;

  @ApiProperty()
  loop_limit!: number;

  @ApiProperty()
  avg_steps!: number;

  @ApiProperty({ description: 'Число turn в окне (n для avg_steps)' })
  n!: number;

  @ApiProperty()
  clarifications!: number;

  @ApiProperty()
  clarification_rate!: number;

  @ApiProperty()
  tool_calls_total!: number;

  @ApiProperty()
  tool_calls_succeeded!: number;

  @ApiProperty()
  tool_calls_failed!: number;

  @ApiProperty()
  tool_success_rate!: number;

  @ApiProperty()
  pending_created!: number;

  @ApiProperty()
  confirmed!: number;

  @ApiProperty()
  cancelled!: number;

  @ApiProperty()
  expired!: number;

  @ApiProperty({ description: 'pending actions со статусом failed' })
  failed_pending!: number;

  @ApiProperty()
  confirm_rate!: number;

  @ApiProperty({ type: LatencyQuantilesDto })
  latency_ms!: LatencyQuantilesDto;

  @ApiProperty({ type: AssistantMetricsCostDto })
  cost_usd!: AssistantMetricsCostDto;

  @ApiProperty({ type: AssistantMetricsTokensDto })
  tokens!: AssistantMetricsTokensDto;
}

export class RagMetricsCostDto {
  @ApiProperty()
  embeddings!: number;

  @ApiProperty()
  llm!: number;

  @ApiProperty()
  total!: number;
}

export class RagMetricsDto {
  @ApiProperty()
  searches!: number;

  @ApiProperty()
  search_empty!: number;

  @ApiProperty()
  answers_total!: number;

  @ApiProperty()
  answers_with_citations!: number;

  @ApiProperty()
  not_found!: number;

  @ApiProperty()
  invalid_citations!: number;

  @ApiProperty()
  citation_rate!: number;

  @ApiProperty()
  not_found_rate!: number;

  @ApiProperty()
  invalid_citation_rate!: number;

  @ApiProperty()
  documents_uploaded!: number;

  @ApiProperty()
  documents_indexed!: number;

  @ApiProperty()
  documents_failed!: number;

  @ApiProperty()
  reindex_requests!: number;

  @ApiProperty({ type: LatencyQuantilesDto })
  index_latency_ms!: LatencyQuantilesDto;

  @ApiProperty()
  embedding_tokens!: number;

  @ApiProperty({ type: RagMetricsCostDto })
  cost_usd!: RagMetricsCostDto;
}

export class MetricsWindowDto {
  @ApiProperty()
  from!: string;

  @ApiProperty()
  to!: string;
}

export class MetricsResponseDto {
  @ApiProperty({ type: MetricsWindowDto })
  window!: MetricsWindowDto;

  @ApiProperty()
  runs!: number;

  @ApiProperty()
  succeeded!: number;

  @ApiProperty()
  failed!: number;

  @ApiProperty()
  awaiting_selection!: number;

  @ApiProperty()
  completion_rate!: number;

  @ApiProperty()
  error_rate!: number;

  @ApiProperty({ nullable: true, type: Number })
  success_rate!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  acceptance_rate!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  rework!: number | null;

  @ApiProperty()
  retries!: number;

  @ApiProperty()
  fallback!: number;

  @ApiProperty()
  fallback_rate!: number;

  @ApiProperty({ type: LatencyComponentsDto })
  latency_ms!: LatencyComponentsDto;

  @ApiProperty({ type: CostMetricsDto })
  cost_usd!: CostMetricsDto;

  @ApiProperty({ type: AssistantMetricsDto, description: 'Sprint 2, аддитивно' })
  assistant!: AssistantMetricsDto;

  @ApiProperty({ type: RagMetricsDto, description: 'Sprint 2, аддитивно' })
  rag!: RagMetricsDto;
}

export class MetricsQueryDto {
  @ApiPropertyOptional({ description: 'Начало окна [from, to), ISO 8601 UTC. По умолчанию to−24ч' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({ description: 'Конец окна [from, to), ISO 8601 UTC. По умолчанию now' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}
