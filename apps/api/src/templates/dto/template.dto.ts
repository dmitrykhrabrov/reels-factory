import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  COMPOSITION_SLOT_ROLES,
  COMPOSITION_TRANSITIONS,
  COMPOSITION_TYPES,
  DESIGN_CODE_VERSIONS,
  MEDIA_SLOT_KINDS,
  TEMPLATE_CATEGORIES,
  TEMPLATE_SLOT_KINDS,
  TEMPLATE_STATUSES,
  type TemplateCategory,
  type TemplateSlotKind,
  type TemplateStatus,
} from '@reels/contracts';

export class TemplateSlotDto {
  @ApiProperty({ example: 'hook_text' })
  id!: string;

  @ApiProperty({ enum: TEMPLATE_SLOT_KINDS })
  kind!: TemplateSlotKind;

  @ApiProperty()
  required!: boolean;

  @ApiPropertyOptional({ example: 60, description: 'Обязателен для kind=text' })
  maxChars?: number;

  @ApiProperty()
  description!: string;
}

export class TemplateContractDto {
  @ApiProperty({ example: 'quote' })
  category!: string;

  @ApiProperty()
  style!: string;

  @ApiProperty({ example: 20 })
  duration_sec!: number;

  @ApiProperty({ example: 4 })
  scene_count!: number;

  @ApiProperty({ enum: ['9:16'], example: '9:16' })
  aspect_ratio!: '9:16';

  @ApiProperty({ example: '1080x1920' })
  resolution!: string;

  @ApiProperty({ example: 30 })
  fps!: number;

  @ApiProperty({ type: [TemplateSlotDto] })
  slots!: TemplateSlotDto[];

  @ApiPropertyOptional()
  scene_note?: string;
}

export class TemplateDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ example: 'quote' })
  category!: string;

  @ApiProperty()
  style!: string;

  @ApiProperty({ example: 20 })
  duration_sec!: number;

  @ApiProperty({ example: 4 })
  scene_count!: number;

  @ApiProperty({ example: '9:16' })
  aspect_ratio!: string;

  @ApiProperty({ example: '1080x1920' })
  resolution!: string;

  @ApiProperty({ example: 30 })
  fps!: number;

  @ApiProperty({ type: [TemplateSlotDto] })
  slots!: TemplateSlotDto[];

  @ApiProperty({ type: TemplateContractDto })
  schema!: TemplateContractDto;

  @ApiProperty({ enum: TEMPLATE_STATUSES, example: 'active' })
  status!: TemplateStatus;

  @ApiProperty({ example: 'v1' })
  version!: string;

  @ApiProperty({ example: 'own' })
  rights!: string;

  @ApiProperty()
  source!: string;

  @ApiPropertyOptional({ enum: COMPOSITION_TYPES, description: 'Sprint 3.5: тип композиции текущей версии' })
  composition_type?: string;

  @ApiPropertyOptional({ enum: DESIGN_CODE_VERSIONS })
  design_code_version?: string;

  @ApiPropertyOptional({
    enum: ['llm_tools'],
    description: 'fix-23: Media-RAG ADR-025 — режим storyboard версии (поле уже приходит в JSON)',
  })
  storyboard_mode?: 'llm_tools';
}

export class TemplateListResponseDto {
  @ApiProperty({ type: [TemplateDto] })
  items!: TemplateDto[];
}

// ------------------------------------------------------------ Sprint 3

export class TemplateSpecSlotDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: TEMPLATE_SLOT_KINDS })
  kind!: TemplateSlotKind;

  @ApiProperty()
  required!: boolean;

  @ApiPropertyOptional({ nullable: true, type: Number })
  maxChars?: number;

  @ApiProperty()
  description!: string;
}

// ------------------------------------------------------------ Sprint 3.5: конфиг композиции

/**
 * Сцена/медиа/слот/фон/ken_burns. Runtime-валидация — в
 * `media/composition.ts` (коды TEMPLATE_INVALID/COMPOSITION_UNSUPPORTED и
 * сцена/слот/ассет); здесь DTO фиксирует форму и OpenAPI/generated client.
 */
export class CompositionMediaInputDto {
  @ApiProperty({ type: String, format: 'uuid', description: 'id template_media' })
  @Allow()
  asset_id?: unknown;

  @ApiProperty({ type: String, description: 'SHA-256 ассета' })
  @Allow()
  checksum?: unknown;

  @ApiProperty({ type: Number, minimum: 1 })
  @Allow()
  order?: unknown;

  @ApiPropertyOptional({ type: Number, minimum: 0 })
  @Allow()
  in_sec?: unknown;

  @ApiPropertyOptional({ type: Number, minimum: 0 })
  @Allow()
  out_sec?: unknown;

  @ApiProperty({ type: Boolean, enum: [true], description: 'В S3.5 только true' })
  @Allow()
  mute?: unknown;

  @ApiProperty({ type: String, enum: ['cover', 'contain'] })
  @Allow()
  fit?: unknown;

  @ApiProperty({ type: String, enum: ['center', 'top', 'bottom'] })
  @Allow()
  position?: unknown;
}

export class CompositionTextInputDto {
  @ApiProperty({ type: String })
  @Allow()
  slot_id?: unknown;

  @ApiProperty({ type: String, enum: COMPOSITION_SLOT_ROLES })
  @Allow()
  role?: unknown;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 4 })
  @Allow()
  max_lines?: unknown;
}

export class CompositionBackgroundInputDto {
  @ApiProperty({ type: String, enum: ['color', 'media'] })
  @Allow()
  type?: unknown;

  @ApiPropertyOptional({ type: String, example: '#111111', description: 'Для type=color' })
  @Allow()
  color?: unknown;
}

export class CompositionKenBurnsInputDto {
  @ApiProperty({ type: Number, minimum: 1, maximum: 1.06 })
  @Allow()
  scale_from?: unknown;

  @ApiProperty({ type: Number, minimum: 1, maximum: 1.06 })
  @Allow()
  scale_to?: unknown;

  @ApiPropertyOptional({ type: Number, minimum: -0.05, maximum: 0.05 })
  @Allow()
  pan_x?: unknown;

  @ApiPropertyOptional({ type: Number, minimum: -0.05, maximum: 0.05 })
  @Allow()
  pan_y?: unknown;
}

export class CompositionSceneInputDto {
  @ApiProperty({ type: Number, minimum: 1 })
  @Allow()
  ordinal?: unknown;

  @ApiProperty({ type: Number, minimum: 0, description: 'Длительность сцена, > 0' })
  @Allow()
  duration_sec?: unknown;

  @ApiProperty({ type: String, enum: COMPOSITION_TRANSITIONS })
  @Allow()
  transition?: unknown;

  @ApiProperty({ type: Number, minimum: 0 })
  @Allow()
  transition_duration_sec?: unknown;

  @ApiProperty({ type: CompositionBackgroundInputDto })
  @Allow()
  background?: unknown;

  @ApiProperty({ type: [CompositionMediaInputDto] })
  @Allow()
  media?: unknown;

  @ApiProperty({ type: [CompositionTextInputDto] })
  @Allow()
  text?: unknown;

  @ApiPropertyOptional({ type: CompositionKenBurnsInputDto })
  @Allow()
  ken_burns?: unknown;
}

export class TemplateCompositionInputDto {
  @ApiProperty({ type: String, enum: ['template'] })
  @Allow()
  timing_source?: unknown;

  @ApiProperty({ type: [CompositionSceneInputDto] })
  @Allow()
  scenes?: unknown;
}

// ------------------------------------------------------------ Media-RAG (ADR-025)

export class TemplateMediaSlotInputDto {
  @ApiProperty({ maxLength: 100 })
  @Allow()
  slot_id?: unknown;

  @ApiProperty({ enum: MEDIA_SLOT_KINDS })
  @Allow()
  kind?: unknown;

  @ApiPropertyOptional()
  @Allow()
  role?: unknown;

  @ApiProperty({ minimum: 0, maximum: 20 })
  @Allow()
  min_count?: unknown;

  @ApiProperty({ minimum: 1, maximum: 20 })
  @Allow()
  max_count?: unknown;
}

export class TemplateMediaSceneTextInputDto {
  @ApiProperty()
  @Allow()
  slot_id?: unknown;

  @ApiProperty({ enum: COMPOSITION_SLOT_ROLES })
  @Allow()
  role?: unknown;
}

export class TemplateTransitionOptionsInputDto {
  @ApiProperty({ type: [String], enum: COMPOSITION_TRANSITIONS })
  @Allow()
  allowed?: unknown;

  @ApiProperty({ type: Object, description: '{min, max} длительность перехода, секунды' })
  @Allow()
  duration_sec?: unknown;
}

export class TemplateMediaSceneInputDto {
  @ApiProperty({ minimum: 1, maximum: 6 })
  @Allow()
  ordinal?: unknown;

  @ApiPropertyOptional({ minimum: 0, maximum: 30, description: 'Для фото-сцен' })
  @Allow()
  min_duration_sec?: unknown;

  @ApiProperty({ type: TemplateTransitionOptionsInputDto })
  @Allow()
  transition_options?: unknown;

  @ApiProperty({ type: [TemplateMediaSlotInputDto] })
  @Allow()
  media_slots?: unknown;

  @ApiProperty({ type: [TemplateMediaSceneTextInputDto] })
  @Allow()
  text?: unknown;
}

export class TemplateDurationRangeInputDto {
  @ApiProperty({ minimum: 1, maximum: 30 })
  @Allow()
  min_sec?: unknown;

  @ApiProperty({ minimum: 1, maximum: 30 })
  @Allow()
  max_sec?: unknown;
}

export class TemplateAudioPolicyInputDto {
  @ApiProperty()
  @Allow()
  allowed?: unknown;

  @ApiPropertyOptional()
  @Allow()
  mood?: unknown;
}

export class TemplateSpecDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'v1' })
  version!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ enum: TEMPLATE_CATEGORIES })
  category!: TemplateCategory;

  @ApiProperty({ enum: ['ru'] })
  language!: 'ru';

  @ApiProperty({ example: 20 })
  durationSec!: number;

  @ApiProperty({ example: 4 })
  sceneCount!: number;

  @ApiProperty({ enum: ['9:16'] })
  aspectRatio!: '9:16';

  @ApiProperty({ enum: ['1080x1920'] })
  resolution!: '1080x1920';

  @ApiProperty({ example: 30 })
  fps!: 30;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty({ type: [TemplateSpecSlotDto] })
  slots!: TemplateSpecSlotDto[];

  @ApiProperty()
  visualStyle!: string;

  @ApiProperty()
  textStyle!: string;

  @ApiProperty({ type: [String] })
  colorPalette!: string[];

  @ApiProperty({ type: [String] })
  fonts!: string[];

  @ApiPropertyOptional({ nullable: true, type: String })
  logoSlot?: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  authorVideoSlot?: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  musicMood?: string;

  @ApiProperty()
  rights!: string;

  @ApiProperty()
  source!: string;

  @ApiProperty({ type: [String] })
  examples!: string[];

  @ApiProperty({ enum: TEMPLATE_STATUSES })
  status!: TemplateStatus;

  @ApiPropertyOptional({ enum: COMPOSITION_TYPES, description: 'Sprint 3.5: только в новых версиях 4 типов' })
  composition_type?: string;

  @ApiPropertyOptional({ enum: DESIGN_CODE_VERSIONS })
  design_code_version?: string;

  @ApiPropertyOptional({ type: TemplateCompositionInputDto })
  composition?: TemplateCompositionInputDto;

  @ApiPropertyOptional({ enum: ['llm_tools'], description: 'Media-RAG ADR-025: режим storyboard' })
  storyboard_mode?: string;

  @ApiPropertyOptional({ type: TemplateDurationRangeInputDto })
  duration_range?: TemplateDurationRangeInputDto;

  @ApiPropertyOptional({ type: [TemplateMediaSceneInputDto] })
  scenes?: TemplateMediaSceneInputDto[];

  @ApiPropertyOptional({ type: TemplateAudioPolicyInputDto })
  audio_policy?: TemplateAudioPolicyInputDto;
}

export class TemplateSpecSlotInputDto {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  id!: string;

  @ApiProperty({ enum: TEMPLATE_SLOT_KINDS })
  @IsIn(TEMPLATE_SLOT_KINDS as unknown as string[])
  kind!: TemplateSlotKind;

  @ApiProperty()
  @IsBoolean()
  required!: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 2000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2000)
  maxChars?: number;

  @ApiProperty({ maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  description!: string;
}

export class TemplateSpecInputDto {
  @ApiProperty({ maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ maxLength: 4000 })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  description!: string;

  @ApiProperty({ enum: TEMPLATE_CATEGORIES })
  @IsIn(TEMPLATE_CATEGORIES as unknown as string[])
  category!: TemplateCategory;

  // S3.5: границы 3–6 сцен и ≤30с проверяются сервисом, чтобы для версий 4 типов
  // вернуть TEMPLATE_INVALID/TEXT_OVERFLOW с деталями, а не только VALIDATION_ERROR.
  @ApiProperty({ minimum: 1, maximum: 30 })
  @Type(() => Number)
  @IsInt()
  durationSec!: number;

  @ApiProperty({ minimum: 3, maximum: 6 })
  @Type(() => Number)
  @IsInt()
  sceneCount!: number;

  @ApiProperty({ type: [TemplateSpecSlotInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => TemplateSpecSlotInputDto)
  slots!: TemplateSpecSlotInputDto[];

  @ApiProperty({ maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  visualStyle!: string;

  @ApiProperty({ maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  textStyle!: string;

  @ApiProperty({ type: [String], maxItems: 8 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @IsString({ each: true })
  colorPalette!: string[];

  @ApiProperty({ type: [String], maxItems: 2 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @IsString({ each: true })
  fonts!: string[];

  @ApiPropertyOptional({ type: [String], maxItems: 30 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  tags?: string[];

  @ApiProperty({ maxLength: 100 })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  rights!: string;

  @ApiProperty({ maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  source!: string;

  @ApiPropertyOptional({ type: [String], maxItems: 20 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  examples?: string[];

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  logoSlot?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  authorVideoSlot?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  musicMood?: string;

  @ApiPropertyOptional({ enum: TEMPLATE_STATUSES, default: 'draft' })
  @IsOptional()
  @IsIn(TEMPLATE_STATUSES as unknown as string[])
  status?: TemplateStatus;

  // Sprint 3.5: поля 4 типов. Значения проверяются `media/composition.ts`,
  // чтобы ошибки имели коды TEMPLATE_INVALID/COMPOSITION_UNSUPPORTED и сцену/слот.
  @ApiPropertyOptional({ enum: COMPOSITION_TYPES })
  @Allow()
  composition_type?: unknown;

  @ApiPropertyOptional({ enum: DESIGN_CODE_VERSIONS })
  @Allow()
  design_code_version?: unknown;

  @ApiPropertyOptional({ type: TemplateCompositionInputDto })
  @Allow()
  composition?: unknown;

  // Media-RAG (ADR-025): новые версии шаблонов с media-слотами.
  @ApiPropertyOptional({ enum: ['llm_tools'] })
  @Allow()
  storyboard_mode?: unknown;

  @ApiPropertyOptional({ type: TemplateDurationRangeInputDto })
  @Allow()
  duration_range?: unknown;

  @ApiPropertyOptional({ type: [TemplateMediaSceneInputDto] })
  @Allow()
  scenes?: unknown;

  @ApiPropertyOptional({ type: TemplateAudioPolicyInputDto })
  @Allow()
  audio_policy?: unknown;
}

export class UpdateTemplateStatusDto {
  @ApiProperty({ enum: TEMPLATE_STATUSES })
  @IsIn(TEMPLATE_STATUSES as unknown as string[])
  status!: TemplateStatus;
}

export class TemplateVersionsResponseDto {
  @ApiProperty({ type: [TemplateSpecDto] })
  items!: TemplateSpecDto[];
}

export class ListTemplatesQueryDto {
  @ApiPropertyOptional({ enum: [...TEMPLATE_STATUSES, 'all'], description: 'owner: фильтр статуса; author всегда active' })
  @IsOptional()
  @IsIn([...TEMPLATE_STATUSES, 'all'])
  status?: string;
}
