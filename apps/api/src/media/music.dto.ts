import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { MUSIC_TRACK_STATUSES, type MusicTrackStatus } from '@reels/contracts';

export class MusicTrackDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ nullable: true, type: String })
  artist!: string | null;

  @ApiProperty({ nullable: true, type: String })
  mood!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  duration_sec!: number | null;

  @ApiProperty()
  mime!: string;

  @ApiProperty()
  size!: number;

  @ApiProperty()
  checksum!: string;

  @ApiProperty()
  rights!: string;

  @ApiProperty()
  rights_basis!: string;

  @ApiProperty()
  rights_confirmed!: boolean;

  @ApiProperty({ enum: MUSIC_TRACK_STATUSES })
  status!: MusicTrackStatus;

  @ApiProperty({ format: 'uuid' })
  created_by!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  updated_at!: string;
}

export class MusicUploadResponseDto {
  @ApiProperty({ format: 'uuid' })
  track_id!: string;

  @ApiProperty({ enum: MUSIC_TRACK_STATUSES })
  status!: MusicTrackStatus;

  @ApiProperty()
  trace_id!: string;
}

export class MusicListResponseDto {
  @ApiProperty({ type: [MusicTrackDto] })
  items!: MusicTrackDto[];

  @ApiProperty({ nullable: true, type: String })
  next_cursor!: string | null;
}

export class ListMusicQueryDto {
  @ApiPropertyOptional({ enum: MUSIC_TRACK_STATUSES })
  @IsOptional()
  @IsIn(MUSIC_TRACK_STATUSES as unknown as string[])
  status?: MusicTrackStatus;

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

export class PatchMusicTrackDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  artist?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  mood?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  rights?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  rights_basis?: string;

  @ApiPropertyOptional()
  @IsOptional()
  rights_confirmed?: boolean;

  @ApiPropertyOptional({ enum: MUSIC_TRACK_STATUSES })
  @IsOptional()
  @IsIn(MUSIC_TRACK_STATUSES as unknown as string[])
  status?: MusicTrackStatus;
}
