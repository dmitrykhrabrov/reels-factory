import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class ThreadSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  updated_at!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Preview первого сообщения пользователя (до 200 символов); только для своего thread',
  })
  preview!: string | null;
}

export class ThreadListResponseDto {
  @ApiProperty({ type: [ThreadSummaryDto] })
  items!: ThreadSummaryDto[];

  @ApiProperty({ type: String, nullable: true, description: 'Курсор следующей страницы (updated_at, id)' })
  next_cursor!: string | null;
}

export class ThreadListQueryDto {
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
