import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import {
  MEDIA_ASSET_KINDS,
  MEDIA_ASSET_SOURCES,
  MEDIA_ASSET_STATUSES,
  type MediaAssetKind,
  type MediaAssetSource,
  type MediaAssetStatus,
} from '@reels/contracts';

/** Owner DTO медиа-ассета: storage_key и прямые S3 URL не отдаются. */
export class MediaLibraryAssetDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  profile_id!: string;

  @ApiProperty({ enum: MEDIA_ASSET_KINDS })
  kind!: MediaAssetKind;

  @ApiProperty({ enum: MEDIA_ASSET_SOURCES })
  source!: MediaAssetSource;

  @ApiProperty({ nullable: true, type: String })
  source_id!: string | null;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  language!: string;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty()
  mime!: string;

  @ApiProperty()
  size!: number;

  @ApiProperty()
  checksum!: string;

  @ApiProperty({ nullable: true, type: Number })
  width!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  height!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  duration_sec!: number | null;

  @ApiProperty({ nullable: true, type: String })
  license!: string | null;

  @ApiProperty({ nullable: true, type: String })
  license_url!: string | null;

  @ApiProperty()
  rights!: string;

  @ApiProperty()
  rights_basis!: string;

  @ApiProperty()
  rights_confirmed!: boolean;

  @ApiProperty()
  owner_risk!: boolean;

  @ApiProperty()
  owner_risk_basis!: string;

  @ApiProperty({ format: 'uuid', nullable: true })
  owner_risk_by!: string | null;

  @ApiProperty({ nullable: true, type: String })
  owner_risk_at!: string | null;

  @ApiProperty({ nullable: true, type: String })
  attribution!: string | null;

  @ApiProperty()
  toxic_flag!: boolean;

  @ApiProperty()
  nsfw_flag!: boolean;

  @ApiProperty({ enum: MEDIA_ASSET_STATUSES })
  status!: MediaAssetStatus;

  @ApiProperty({ format: 'uuid' })
  created_by!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty({ nullable: true, type: String })
  imported_at!: string | null;

  @ApiProperty({ nullable: true, type: String })
  indexed_at!: string | null;

  @ApiProperty({ nullable: true, type: String })
  last_error!: string | null;
}

export class MediaLibraryUploadResponseDto {
  @ApiProperty({ format: 'uuid' })
  asset_id!: string;

  @ApiProperty()
  checksum!: string;

  @ApiProperty({ enum: MEDIA_ASSET_STATUSES })
  status!: MediaAssetStatus;

  @ApiProperty({ description: 'false — реплей/дубль по источнику+checksum' })
  created!: boolean;

  @ApiProperty()
  trace_id!: string;
}

export class MediaLibraryListResponseDto {
  @ApiProperty({ type: [MediaLibraryAssetDto] })
  items!: MediaLibraryAssetDto[];

  @ApiProperty({ nullable: true, type: String })
  next_cursor!: string | null;
}

export class ListMediaLibraryQueryDto {
  @ApiPropertyOptional({ enum: MEDIA_ASSET_KINDS })
  @IsOptional()
  @IsIn(MEDIA_ASSET_KINDS as unknown as string[])
  kind?: MediaAssetKind;

  @ApiPropertyOptional({ enum: MEDIA_ASSET_SOURCES })
  @IsOptional()
  @IsIn(MEDIA_ASSET_SOURCES as unknown as string[])
  source?: MediaAssetSource;

  @ApiPropertyOptional({ enum: MEDIA_ASSET_STATUSES })
  @IsOptional()
  @IsIn(MEDIA_ASSET_STATUSES as unknown as string[])
  status?: MediaAssetStatus;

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

export class PatchMediaLibraryAssetDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  title?: string;

  @ApiPropertyOptional({ maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiPropertyOptional({ maxLength: 16 })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  language?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  license?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  license_url?: string | null;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  rights?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  rights_basis?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  rights_confirmed?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  owner_risk?: boolean;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  owner_risk_basis?: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  attribution?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  toxic_flag?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  nsfw_flag?: boolean;

  @ApiPropertyOptional({ enum: ['active', 'archived'] })
  @IsOptional()
  @IsIn(['active', 'archived'])
  status?: 'active' | 'archived';
}
