import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';

/**
 * F-16: 4 шкалы. temperature — параметр вызова модели (0..1); humor/harshness/
 * formality — уровни 1..3, выбирающие пользовательский вариант. tone/seriousness/
 * length удалены из новых настроек/API/UI.
 */
export class JobSettingsDto {
  @ApiProperty({ example: 0.7, minimum: 0, maximum: 1, description: 'Temperature — параметр вызова модели' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  temperature!: number;

  @ApiProperty({ example: 2, minimum: 1, maximum: 3, description: 'Юмор: 1 лёгкий, 2 средний, 3 сильный' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  humor!: number;

  @ApiProperty({ example: 2, minimum: 1, maximum: 3, description: 'Жёсткость: 1 мягко, 2 умеренно жёстко, 3 жёстко' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  harshness!: number;

  @ApiProperty({ example: 2, minimum: 1, maximum: 3, description: 'Формальность: 1 разговорно, 2 нейтрально, 3 официально' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  formality!: number;
}

/** Частичные настройки в POST /v1/jobs: отсутствующие поля берутся из defaults профиля. */
export class JobSettingsInputDto {
  @ApiPropertyOptional({ example: 0.7, minimum: 0, maximum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  temperature?: number;

  @ApiPropertyOptional({ example: 2, minimum: 1, maximum: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  humor?: number;

  @ApiPropertyOptional({ example: 2, minimum: 1, maximum: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  harshness?: number;

  @ApiPropertyOptional({ example: 2, minimum: 1, maximum: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  formality?: number;
}
