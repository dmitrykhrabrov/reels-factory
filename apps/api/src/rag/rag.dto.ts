import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { RAG_DOCUMENT_STATUSES, type RagDocumentStatus, type RagVersionStatus } from '@reels/contracts';

export class CitationDto {
  @ApiProperty({ format: 'uuid' })
  document_id!: string;

  @ApiProperty()
  document_title!: string;

  @ApiProperty()
  document_version!: string;

  @ApiProperty({ format: 'uuid' })
  chunk_id!: string;

  @ApiProperty({ nullable: true, type: Number })
  page!: number | null;

  @ApiProperty()
  char_start!: number;

  @ApiProperty()
  char_end!: number;

  @ApiProperty()
  text!: string;

  @ApiProperty()
  score!: number;
}

export class RagUploadAcceptedDto {
  @ApiProperty({ format: 'uuid' })
  document_id!: string;

  @ApiProperty()
  version!: string;

  @ApiProperty({ enum: RAG_DOCUMENT_STATUSES })
  status!: RagDocumentStatus;

  @ApiProperty()
  trace_id!: string;
}

export class RagDocumentVersionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  version!: string;

  @ApiProperty()
  file_name!: string;

  @ApiProperty()
  mime!: string;

  @ApiProperty()
  size!: number;

  @ApiProperty()
  checksum!: string;

  @ApiProperty({ nullable: true, type: Number })
  page_count!: number | null;

  @ApiProperty({ enum: ['uploaded', 'indexing', 'indexed', 'failed'] })
  status!: RagVersionStatus;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;

  @ApiProperty({ nullable: true, type: String })
  embedding_model!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  embedding_dimensions!: number | null;

  @ApiProperty()
  embedding_tokens!: number;

  @ApiProperty()
  embedding_cost_usd!: number;

  @ApiProperty({ nullable: true, type: String })
  indexed_at!: string | null;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  is_current!: boolean;
}

export class RagDocumentDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  profile_id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  author!: string;

  @ApiProperty()
  language!: string;

  @ApiProperty()
  rights!: string;

  @ApiProperty()
  rights_basis!: string;

  @ApiProperty()
  rights_confirmed!: boolean;

  @ApiProperty()
  no_personal_data!: boolean;

  @ApiProperty({ description: 'Версия документа (текущая)' })
  version!: string;

  @ApiProperty()
  current_version!: string;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty({ enum: RAG_DOCUMENT_STATUSES })
  status!: RagDocumentStatus;

  @ApiProperty()
  file_name!: string;

  @ApiProperty()
  mime!: string;

  @ApiProperty()
  size!: number;

  @ApiProperty({ nullable: true, type: Number })
  page_count!: number | null;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;

  @ApiProperty({ format: 'uuid' })
  created_by!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  updated_at!: string;

  @ApiPropertyOptional({ type: [RagDocumentVersionDto] })
  versions?: RagDocumentVersionDto[];
}

export class RagDocumentListDto {
  @ApiProperty({ type: [RagDocumentDto] })
  items!: RagDocumentDto[];

  @ApiProperty({ nullable: true, type: String })
  next_cursor!: string | null;
}

export class RagDocumentListQueryDto {
  @ApiPropertyOptional({ enum: RAG_DOCUMENT_STATUSES })
  @IsOptional()
  @IsIn(RAG_DOCUMENT_STATUSES as unknown as string[])
  status?: RagDocumentStatus;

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

export class PatchRagDocumentDto {
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  title?: string;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  author?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(20)
  language?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  rights_basis?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  rights_confirmed?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  no_personal_data?: boolean;

  @ApiPropertyOptional({ type: [String], maxItems: 20 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  tags?: string[];
}

export class RagReindexAcceptedDto {
  @ApiPropertyOptional({ format: 'uuid' })
  document_id?: string;

  @ApiPropertyOptional()
  version?: string;

  @ApiPropertyOptional()
  status?: string;

  @ApiPropertyOptional()
  queued?: number;

  @ApiPropertyOptional()
  skipped?: number;

  @ApiProperty()
  trace_id!: string;
}

export class ArchiveRagDocumentDto {
  @ApiProperty({ format: 'uuid' })
  document_id!: string;

  @ApiProperty({ enum: ['archived'] })
  status!: 'archived';

  @ApiProperty()
  trace_id!: string;
}

export class RagChatRequestDto {
  @ApiProperty({ example: 'Что говорится в документах о привязанности?', maxLength: 4000 })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  question!: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Свой thread; новый создаётся без поля' })
  @IsOptional()
  @IsUUID()
  thread_id?: string;
}

export class RagChatUsageDto {
  @ApiProperty()
  prompt_tokens!: number;

  @ApiProperty()
  completion_tokens!: number;

  @ApiProperty()
  cost_usd!: number;

  @ApiProperty()
  embedding_tokens!: number;

  @ApiProperty()
  embedding_cost_usd!: number;

  @ApiProperty()
  total_cost_usd!: number;
}

export class RagChatResponseDto {
  @ApiProperty({ format: 'uuid' })
  thread_id!: string;

  @ApiProperty({ format: 'uuid' })
  message_id!: string;

  @ApiProperty()
  found!: boolean;

  @ApiProperty()
  answer!: string;

  @ApiProperty({ type: [CitationDto] })
  citations!: CitationDto[];

  @ApiProperty()
  trace_id!: string;

  @ApiProperty({ type: RagChatUsageDto })
  usage!: RagChatUsageDto;
}

export class RagChatMessageDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  turn_id!: string;

  @ApiProperty({ enum: ['user', 'assistant'] })
  role!: string;

  @ApiProperty()
  content!: string;

  @ApiProperty({ nullable: true, type: Boolean })
  found!: boolean | null;

  @ApiProperty({ type: [CitationDto] })
  citations!: CitationDto[];

  @ApiProperty()
  trace_id!: string;

  @ApiProperty()
  created_at!: string;
}

export class RagChatThreadDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  updated_at!: string;

  @ApiProperty({ type: [RagChatMessageDto] })
  messages!: RagChatMessageDto[];
}

export class RagChatHistoryDto {
  @ApiProperty({ type: RagChatThreadDto })
  thread!: RagChatThreadDto;

  @ApiProperty({ type: [RagChatMessageDto] })
  messages!: RagChatMessageDto[];
}

/** Дополнительные поля multipart-запроса (документируются в OpenAPI). */
export const RAG_UPLOAD_BODY_SCHEMA = {
  type: 'object',
  required: [
    'file',
    'title',
    'author',
    'language',
    'version',
    'rights_basis',
    'rights_confirmed',
    'no_personal_data',
  ],
  properties: {
    file: { type: 'string', format: 'binary' },
    title: { type: 'string', maxLength: 300 },
    author: { type: 'string', maxLength: 300 },
    language: { type: 'string', maxLength: 20 },
    version: { type: 'string', maxLength: 50 },
    rights_basis: { type: 'string', maxLength: 500 },
    rights_confirmed: { type: 'string', enum: ['true'] },
    no_personal_data: { type: 'string', enum: ['true'] },
    tags: { type: 'array', items: { type: 'string' }, maxItems: 20 },
  },
};

export function isIsoDate(value: string): boolean {
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && /\dT\d/.test(value);
}
