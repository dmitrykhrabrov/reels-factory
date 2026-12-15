import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { JobSettingsDto } from '../../common/dto/settings.dto';

export class PromptVersionRefDto {
  @ApiProperty({ enum: ['system', 'invariants', 'profile', 'design_code'] })
  kind!: string;

  @ApiProperty({ format: 'uuid' })
  prompt_id!: string;

  @ApiProperty({ example: 1 })
  version!: number;
}

export class ActivePromptDto extends PromptVersionRefDto {
  @ApiProperty({ example: 'Системный промпт' })
  name!: string;
}

export class ScaleOptionDto {
  @ApiProperty({ oneOf: [{ type: 'string' }, { type: 'number' }] })
  value!: string | number;

  @ApiProperty()
  label!: string;
}

export class ScaleDefinitionDto {
  @ApiProperty({ enum: ['temperature', 'tone', 'humor', 'harshness', 'seriousness', 'formality', 'length'] })
  key!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty()
  description!: string;

  @ApiPropertyOptional()
  min?: number;

  @ApiPropertyOptional()
  max?: number;

  @ApiPropertyOptional()
  step?: number;

  @ApiProperty({ oneOf: [{ type: 'number' }, { type: 'string' }] })
  default!: number | string;

  @ApiPropertyOptional({ description: 'Описание края шкалы (минимум)' })
  minLabel?: string;

  @ApiPropertyOptional({ description: 'Описание середины шкалы' })
  midLabel?: string;

  @ApiPropertyOptional({ description: 'Описание края шкалы (максимум)' })
  maxLabel?: string;

  @ApiPropertyOptional({ type: [ScaleOptionDto] })
  options?: ScaleOptionDto[];
}

export class ScaleRangeDto {
  @ApiProperty({ type: Number })
  min!: number;

  @ApiProperty({ type: Number })
  max!: number;
}

export class LengthLimitsDto {
  @ApiProperty({ type: [String] })
  values!: string[];
}

export class ScaleLimitsDto {
  @ApiProperty({ type: ScaleRangeDto })
  temperature!: ScaleRangeDto;

  @ApiProperty({ type: ScaleRangeDto })
  tone!: ScaleRangeDto;

  @ApiProperty({ type: ScaleRangeDto })
  humor!: ScaleRangeDto;

  @ApiProperty({ type: ScaleRangeDto })
  harshness!: ScaleRangeDto;

  @ApiProperty({ type: ScaleRangeDto })
  seriousness!: ScaleRangeDto;

  @ApiProperty({ type: ScaleRangeDto })
  formality!: ScaleRangeDto;

  @ApiProperty({ type: LengthLimitsDto })
  length!: LengthLimitsDto;
}

export class ProfileResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Психология' })
  name!: string;

  @ApiProperty({ example: 'ru' })
  language!: string;

  @ApiProperty()
  audience!: string;

  @ApiProperty({ type: [String] })
  themes!: string[];

  @ApiProperty({ type: [String] })
  taboos!: string[];

  @ApiProperty()
  cta!: string;

  @ApiProperty()
  disclaimer!: string;

  @ApiProperty({ type: [ActivePromptDto] })
  active_prompts!: ActivePromptDto[];

  @ApiProperty({ type: [ScaleDefinitionDto], description: 'Шкалы с подписями и описаниями краёв/середины' })
  scales!: ScaleDefinitionDto[];

  @ApiProperty({ type: JobSettingsDto, description: 'Значения по умолчанию' })
  defaults!: JobSettingsDto;

  @ApiProperty({ type: ScaleLimitsDto, description: 'Допустимые пределы' })
  limits!: ScaleLimitsDto;
}
