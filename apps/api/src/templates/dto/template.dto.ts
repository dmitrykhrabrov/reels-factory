import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class TemplateSlotDto {
  @ApiProperty({ example: 'hook_text' })
  id!: string;

  @ApiProperty({ enum: ['text'] })
  kind!: 'text';

  @ApiProperty()
  required!: boolean;

  @ApiProperty({ example: 60 })
  maxChars!: number;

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

  @ApiProperty({ enum: ['active'], example: 'active' })
  status!: 'active';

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
