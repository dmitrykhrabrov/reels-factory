import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';

/** Настройки генерации. Temperature — параметр модели, остальные шкалы — текстовые правила. */
export class JobSettingsDto {
  @ApiProperty({ example: 0.7, description: 'Temperature — параметр вызова модели (пределы профиля)' })
  @Type(() => Number)
  @IsNumber()
  @Min(-100)
  @Max(100)
  temperature!: number;

  @ApiProperty({ example: 2, description: 'Тон (пределы профиля)' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  tone!: number;

  @ApiProperty({ example: 2 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  humor!: number;

  @ApiProperty({ example: 2 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  harshness!: number;

  @ApiProperty({ example: 3 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  seriousness!: number;

  @ApiProperty({ example: 2 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  formality!: number;

  @ApiProperty({ enum: ['short', 'medium', 'long'], example: 'medium' })
  @IsIn(['short', 'medium', 'long'])
  length!: 'short' | 'medium' | 'long';
}

/** Частичные настройки в POST /v1/jobs: отсутствующие поля берутся из defaults профиля. */
export class JobSettingsInputDto {
  @ApiPropertyOptional({ example: 0.7 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-100)
  @Max(100)
  temperature?: number;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  tone?: number;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  humor?: number;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  harshness?: number;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  seriousness?: number;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  formality?: number;

  @ApiPropertyOptional({ enum: ['short', 'medium', 'long'], example: 'medium' })
  @IsOptional()
  @IsIn(['short', 'medium', 'long'])
  length?: 'short' | 'medium' | 'long';
}
