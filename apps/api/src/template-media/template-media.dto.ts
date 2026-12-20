import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import {
  TEMPLATE_MEDIA_KINDS,
  TEMPLATE_MEDIA_STATUSES,
  type TemplateMediaKind,
  type TemplateMediaStatus,
} from '@reels/contracts';

/** Метаданные фиксированного медиа; storage_key и публичные URL не отдаются. */
export class TemplateMediaDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: TEMPLATE_MEDIA_KINDS })
  kind!: TemplateMediaKind;

  @ApiProperty({ example: 'image/png' })
  mime!: string;

  @ApiProperty({ example: 1024 })
  size!: number;

  @ApiProperty({ example: 'a'.repeat(64) })
  checksum!: string;

  @ApiProperty({ nullable: true, type: Number })
  width!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  height!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  duration_sec!: number | null;

  @ApiProperty()
  rights!: string;

  @ApiProperty()
  rights_basis!: string;

  @ApiProperty()
  rights_confirmed!: boolean;

  @ApiProperty({ description: 'F-11/v1.5: owner_risk — общее исключение из проверок прав, не rights_confirmed' })
  owner_risk!: boolean;

  @ApiProperty()
  owner_risk_basis!: string;

  @ApiProperty({ format: 'uuid', nullable: true })
  owner_risk_by!: string | null;

  @ApiProperty({ nullable: true, type: String })
  owner_risk_at!: string | null;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  source!: string;

  @ApiProperty()
  attribution!: string;

  @ApiProperty({ type: [String], description: 'Ручные теги оттенков (mood/tone)' })
  mood!: string[];

  @ApiProperty()
  language!: string;

  @ApiProperty()
  cultural_ref!: string;

  @ApiProperty()
  toxicity!: string;

  @ApiProperty()
  screened!: boolean;

  @ApiProperty()
  screening_notes!: string;

  @ApiProperty({ enum: TEMPLATE_MEDIA_STATUSES })
  status!: TemplateMediaStatus;

  @ApiProperty({ format: 'uuid' })
  created_by!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  updated_at!: string;
}

export class TemplateMediaUploadResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: TEMPLATE_MEDIA_KINDS })
  kind!: TemplateMediaKind;

  @ApiProperty()
  checksum!: string;

  @ApiProperty({ enum: TEMPLATE_MEDIA_STATUSES })
  status!: TemplateMediaStatus;

  @ApiProperty()
  trace_id!: string;
}

export class TemplateMediaListResponseDto {
  @ApiProperty({ type: [TemplateMediaDto] })
  items!: TemplateMediaDto[];

  @ApiProperty({ nullable: true, type: String })
  next_cursor!: string | null;
}

export class ListTemplateMediaQueryDto {
  @ApiPropertyOptional({ enum: TEMPLATE_MEDIA_KINDS })
  @IsOptional()
  @IsIn(TEMPLATE_MEDIA_KINDS as unknown as string[])
  kind?: TemplateMediaKind;

  @ApiPropertyOptional({ enum: TEMPLATE_MEDIA_STATUSES })
  @IsOptional()
  @IsIn(TEMPLATE_MEDIA_STATUSES as unknown as string[])
  status?: TemplateMediaStatus;

  @ApiPropertyOptional({ maxLength: 500 })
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

export class PatchTemplateMediaDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  rights?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  rights_basis?: string;

  @ApiPropertyOptional({
    description:
      'F-10/F-11: подтверждение прав. Нельзя установить при owner_risk=true; взаимоисключающие флаги.',
  })
  @IsOptional()
  @IsBoolean()
  rights_confirmed?: boolean;

  @ApiPropertyOptional({
    description:
      'F-11/v1.5: owner_risk (не подменяет rights_confirmed). Нельзя установить при rights_confirmed=true; взаимоисключающие флаги.',
  })
  @IsOptional()
  @IsBoolean()
  owner_risk?: boolean;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  owner_risk_basis?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  source?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  attribution?: string;

  @ApiPropertyOptional({ type: [String], maxItems: 8 })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mood?: string[];

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  language?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  cultural_ref?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  toxicity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  screened?: boolean;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  screening_notes?: string;

  @ApiPropertyOptional({ enum: TEMPLATE_MEDIA_STATUSES })
  @IsOptional()
  @IsIn(TEMPLATE_MEDIA_STATUSES as unknown as string[])
  status?: TemplateMediaStatus;
}
