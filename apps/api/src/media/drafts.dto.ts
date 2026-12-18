import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  DRAFT_VERSION_STATUSES,
  REVIEW_DECISIONS,
  type DraftVersionStatus,
  type ReviewDecision,
} from '@reels/contracts';

export class RenderRequestDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Активный шаблон S3; по умолчанию шаблон job' })
  @IsOptional()
  @IsUUID()
  template_id?: string;

  @ApiPropertyOptional({ description: 'Версия шаблона; по умолчанию текущая active' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  template_version?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Трек из активной библиотеки; null/нет — без музыки',
  })
  @IsOptional()
  @IsUUID()
  music_track_id?: string | null;
}

export class RenderAcceptedDto {
  @ApiProperty({ format: 'uuid' })
  draft_id!: string;

  @ApiProperty({ format: 'uuid' })
  draft_version_id!: string;

  @ApiProperty({ enum: DRAFT_VERSION_STATUSES })
  status!: DraftVersionStatus;

  @ApiProperty()
  trace_id!: string;
}

export class DraftFileInfoDto {
  @ApiProperty()
  available!: boolean;

  @ApiProperty({ nullable: true, type: String })
  checksum!: string | null;
}

export class DraftVersionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  draft_id!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ enum: DRAFT_VERSION_STATUSES })
  status!: DraftVersionStatus;

  @ApiProperty({ nullable: true, type: String })
  parent_version_id!: string | null;

  @ApiProperty({ format: 'uuid' })
  template_id!: string;

  @ApiProperty()
  template_version!: string;

  @ApiProperty({ nullable: true, type: String })
  music_track_id!: string | null;

  @ApiProperty({ type: Object, additionalProperties: true, description: 'RenderManifest (без секретов/произвольных команд)' })
  manifest!: Record<string, unknown>;

  @ApiProperty({ type: DraftFileInfoDto })
  without_music!: DraftFileInfoDto;

  @ApiProperty({ type: DraftFileInfoDto })
  with_music!: DraftFileInfoDto;

  @ApiProperty({ nullable: true, type: Number })
  duration_sec!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  width!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  height!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  fps!: number | null;

  @ApiProperty({ nullable: true, type: String })
  codec!: string | null;

  @ApiProperty({ nullable: true, type: Boolean })
  audio!: boolean | null;

  @ApiProperty({ nullable: true, type: Object, additionalProperties: true })
  ffprobe!: Record<string, unknown> | null;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;

  @ApiProperty({ nullable: true, type: String })
  error_message!: string | null;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty({ format: 'uuid' })
  created_by!: string;

  @ApiProperty()
  created_at!: string;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'review: approve/reject, если решение принято' })
  decision?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  decision_reason?: string | null;
}

export class DraftDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  job_id!: string;

  @ApiProperty({ format: 'uuid' })
  profile_id!: string;

  @ApiProperty({ format: 'uuid' })
  template_id!: string;

  @ApiProperty()
  template_version!: string;

  @ApiProperty({ format: 'uuid' })
  created_by!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty({ type: [DraftVersionDto] })
  versions!: DraftVersionDto[];
}

export class DraftsListResponseDto {
  @ApiProperty({ type: [DraftDto] })
  items!: DraftDto[];
}

export class ReviewQueueItemDto {
  @ApiProperty({ format: 'uuid' })
  draft_version_id!: string;

  @ApiProperty({ format: 'uuid' })
  draft_id!: string;

  @ApiProperty({ format: 'uuid' })
  job_id!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ enum: DRAFT_VERSION_STATUSES })
  status!: DraftVersionStatus;

  @ApiProperty({ format: 'uuid' })
  template_id!: string;

  @ApiProperty()
  template_version!: string;

  @ApiProperty({ format: 'uuid' })
  created_by!: string;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty({ nullable: true, type: Number })
  duration_sec!: number | null;
}

export class ReviewQueueResponseDto {
  @ApiProperty({ type: [ReviewQueueItemDto] })
  items!: ReviewQueueItemDto[];

  @ApiProperty({ nullable: true, type: String })
  next_cursor!: string | null;
}

export class ListReviewQueueQueryDto {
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

export class ReviewDecisionDto {
  @ApiProperty({ enum: REVIEW_DECISIONS })
  @IsIn(REVIEW_DECISIONS as unknown as string[])
  decision!: ReviewDecision;

  @ApiPropertyOptional({ description: 'Обязательна для reject; для approve — опциональна', maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;
}

export class ReviewDecisionResponseDto {
  @ApiProperty({ enum: REVIEW_DECISIONS })
  decision!: ReviewDecision;

  @ApiProperty({ type: DraftVersionDto })
  version!: DraftVersionDto;

  @ApiProperty()
  trace_id!: string;
}

export class PreviewQueryDto {
  @ApiPropertyOptional({
    enum: ['with_music', 'without_music'],
    description: 'Вариант preview; по умолчанию with_music, если создан, иначе without_music',
  })
  @IsOptional()
  @IsIn(['with_music', 'without_music'])
  variant?: 'with_music' | 'without_music';
}

export class ExportRequestDto {
  @ApiPropertyOptional({ enum: ['with_music', 'without_music'], description: 'По умолчанию — все доступные варианты' })
  @IsOptional()
  @IsIn(['with_music', 'without_music'])
  variant?: 'with_music' | 'without_music';
}

export class ExportVariantDto {
  @ApiProperty({ format: 'uuid' })
  export_id!: string;

  @ApiProperty({ enum: ['with_music', 'without_music'] })
  variant!: 'with_music' | 'without_music';

  @ApiProperty()
  checksum!: string;

  @ApiProperty()
  created_at!: string;
}

export class ExportResponseDto {
  @ApiProperty({ format: 'uuid' })
  export_id!: string;

  @ApiProperty({ enum: ['with_music', 'without_music'] })
  variant!: 'with_music' | 'without_music';

  @ApiProperty({ type: [ExportVariantDto] })
  variants!: ExportVariantDto[];

  @ApiProperty()
  trace_id!: string;
}

export class DraftVersionParamsDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}

export class ReviewConflictInfoDto {
  @ApiProperty()
  code!: string;
}

export { MinLength };
