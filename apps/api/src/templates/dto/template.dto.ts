import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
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

  @ApiProperty({ minimum: 1, maximum: 30 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  durationSec!: number;

  @ApiProperty({ minimum: 3, maximum: 6 })
  @Type(() => Number)
  @IsInt()
  @Min(3)
  @Max(6)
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
