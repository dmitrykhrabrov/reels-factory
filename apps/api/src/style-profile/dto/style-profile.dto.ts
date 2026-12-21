import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

// ---------------------------------------------------------------- put body

export class StyleReferencesDto {
  @ApiPropertyOptional({ type: [String], maxItems: 10, description: 'Любимые комики (теги)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  comedians?: string[];

  @ApiPropertyOptional({ type: [String], maxItems: 10, description: 'Любимые шоу (теги)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  shows?: string[];

  @ApiPropertyOptional({ type: [String], maxItems: 10, description: 'Любимые мемы (теги)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  memes?: string[];
}

export class StyleHumorAnswersDto {
  @ApiProperty({ minLength: 1, maxLength: 500, description: 'Описание юмора' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  description!: string;

  @ApiPropertyOptional({ type: [String], maxItems: 10, description: 'Примеры шуток (необязательно)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  joke_examples?: string[];

  @ApiPropertyOptional({ type: StyleReferencesDto, description: 'Комики/шоу/мемы — теги' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => StyleReferencesDto)
  references?: StyleReferencesDto;
}

export class StyleHarshnessAnswersDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  description!: string;
}

export class StyleFormalityAnswersDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  description!: string;
}

export class StyleAnswersDto {
  @ApiProperty({ type: StyleHumorAnswersDto })
  @IsObject()
  @ValidateNested()
  @Type(() => StyleHumorAnswersDto)
  humor!: StyleHumorAnswersDto;

  @ApiProperty({ type: StyleHarshnessAnswersDto })
  @IsObject()
  @ValidateNested()
  @Type(() => StyleHarshnessAnswersDto)
  harshness!: StyleHarshnessAnswersDto;

  @ApiProperty({ type: StyleFormalityAnswersDto })
  @IsObject()
  @ValidateNested()
  @Type(() => StyleFormalityAnswersDto)
  formality!: StyleFormalityAnswersDto;
}

export class StyleVariantsDto {
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { '1': 'лёгкая ирония', '2': 'умеренный юмор', '3': 'заметный юмор' },
    description: 'Уровни 1/2/3 юмора',
  })
  @IsOptional()
  @IsObject()
  humor?: Record<string, string>;

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string' } })
  @IsOptional()
  @IsObject()
  harshness?: Record<string, string>;

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string' } })
  @IsOptional()
  @IsObject()
  formality?: Record<string, string>;
}

export class StyleProfilePutDto {
  @ApiPropertyOptional({ type: StyleAnswersDto, description: 'Анкета (3 блока); для создания draft обязательна' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => StyleAnswersDto)
  answers?: StyleAnswersDto;

  @ApiPropertyOptional({ type: StyleVariantsDto, description: '3×3 вариантов (все 9 фрагментов)' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => StyleVariantsDto)
  variants?: StyleVariantsDto;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 600, description: 'Общий стилевой текст' })
  @IsOptional()
  @IsString()
  @MaxLength(600)
  style_prompt?: string | null;
}

export class StylePreviewDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Версия draft; по умолчанию — текущий draft' })
  @IsOptional()
  @IsUUID()
  version_id?: string;
}

export class StyleActivateDto {
  @ApiProperty({ format: 'uuid', description: 'Версия draft для активации' })
  @IsUUID()
  version_id!: string;
}

// ---------------------------------------------------------------- responses

export class StyleProfileVersionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ enum: ['draft', 'active', 'archived'] })
  status!: string;

  @ApiProperty({ type: StyleAnswersDto })
  answers!: StyleAnswersDto;

  @ApiProperty({ type: StyleVariantsDto })
  variants!: StyleVariantsDto;

  @ApiProperty({ type: String, nullable: true })
  style_prompt!: string | null;

  @ApiProperty({ enum: ['llm', 'user'], nullable: true, type: String })
  generated_by!: string | null;

  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  reviewed_by!: string | null;

  @ApiProperty()
  created_at!: string;
}

export class StyleProfileVersionSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ enum: ['draft', 'active', 'archived'] })
  status!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty({ enum: ['llm', 'user'], nullable: true, type: String })
  generated_by!: string | null;

  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  reviewed_by!: string | null;
}

export class StyleProfileDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  user_id!: string;

  @ApiProperty({ format: 'uuid' })
  profile_id!: string;

  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  active_version_id!: string | null;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  updated_at!: string;
}

export class StyleProfileResponseDto {
  @ApiProperty({ type: StyleProfileDto, nullable: true })
  profile!: StyleProfileDto | null;

  @ApiProperty({ type: StyleProfileVersionDto, nullable: true })
  active_version!: StyleProfileVersionDto | null;

  @ApiProperty({ type: StyleProfileVersionDto, nullable: true })
  draft!: StyleProfileVersionDto | null;

  @ApiProperty({ type: [StyleProfileVersionSummaryDto] })
  versions!: StyleProfileVersionSummaryDto[];
}

/** F-16: безопасные metadata стиля в job detail (без текстов вариантов). */
export class JobStyleLevelsDto {
  @ApiProperty({ enum: [1, 2, 3] })
  humor!: number;

  @ApiProperty({ enum: [1, 2, 3] })
  harshness!: number;

  @ApiProperty({ enum: [1, 2, 3] })
  formality!: number;
}

/** fix-24: выбранные тексты уровней job (только владельцу job). */
export class JobStyleVariantTextsDto {
  @ApiProperty()
  humor!: string;

  @ApiProperty()
  harshness!: string;

  @ApiProperty()
  formality!: string;
}

export class JobStyleMetadataDto {
  @ApiProperty({ enum: ['user', 'fallback'] })
  source!: string;

  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  version_id!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  version!: number | null;

  @ApiProperty({ type: JobStyleLevelsDto })
  levels!: JobStyleLevelsDto;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'fix-24: только владельцу job (job.createdBy === user.id); иначе отсутствует',
  })
  style_prompt?: string | null;

  @ApiPropertyOptional({
    type: JobStyleVariantTextsDto,
    description: 'fix-24: только владельцу job (job.createdBy === user.id); иначе отсутствует',
  })
  variant_texts?: JobStyleVariantTextsDto;
}
