import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { AssistantGrounding, AssistantReplyV1, Citation, PendingActionStatus } from '@reels/contracts';
import { CitationDto } from '../rag/rag.dto';

export class AssistantChatRequestDto {
  @ApiProperty({ example: 'Найди шаблоны для психологии и посчитай их', maxLength: 4000 })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  message!: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Свой thread; без поля создаётся новый' })
  @IsOptional()
  @IsUUID()
  thread_id?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: 20,
    description: 'F-15: document_id статей библиотеки как вложения; только owner (иначе 403)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  attachments?: string[];
}

export class AssistantReplyDto {
  @ApiProperty()
  answer!: string;

  @ApiProperty()
  needs_clarification!: boolean;

  @ApiProperty({ nullable: true, enum: ['not_found', 'tool_error', 'insufficient_data', null] })
  no_answer_reason!: AssistantReplyV1['no_answer_reason'];

  @ApiProperty({ type: [CitationDto] })
  citations!: Citation[];

  @ApiProperty({
    enum: ['documents', 'none'],
    description: 'F-15: grounding вычисляет backend по фактам turn (проверяемые citations → documents)',
  })
  grounding!: AssistantGrounding;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'F-15: явная пометка fallback, если поиск по библиотеке пуст/нет валидных citations',
  })
  fallback_message?: string | null;
}

export class AssistantToolCallDto {
  @ApiProperty()
  tool_call_id!: string;

  @ApiProperty()
  step!: number;

  @ApiProperty()
  tool_name!: string;

  @ApiProperty({ type: Object, additionalProperties: true, description: 'Валидированные аргументы вызова' })
  args!: Record<string, unknown>;

  @ApiProperty({ enum: ['succeeded', 'failed'] })
  status!: string;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  latency_ms!: number | null;
}

export class PendingActionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  thread_id!: string;

  @ApiProperty({ format: 'uuid' })
  turn_id!: string;

  @ApiProperty()
  tool_name!: string;

  @ApiProperty({ enum: ['pending', 'confirmed', 'cancelled', 'expired', 'failed'] })
  status!: PendingActionStatus;

  @ApiProperty({ type: Object, additionalProperties: true, description: 'Что именно будет изменено (summary)' })
  summary!: Record<string, unknown>;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  expires_at!: string;

  @ApiProperty({ nullable: true, type: String })
  resulting_job_id!: string | null;

  @ApiProperty({ nullable: true, type: String })
  error_code!: string | null;
}

export class AssistantUsageDto {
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

export class AssistantChatResponseDto {
  @ApiProperty({ format: 'uuid' })
  thread_id!: string;

  @ApiProperty({ format: 'uuid' })
  message_id!: string;

  @ApiProperty({ type: AssistantReplyDto })
  reply!: AssistantReplyDto;

  @ApiProperty({ type: [AssistantToolCallDto] })
  tool_calls!: AssistantToolCallDto[];

  @ApiProperty({ type: [PendingActionDto] })
  pending_actions!: PendingActionDto[];

  @ApiProperty()
  trace_id!: string;

  @ApiProperty({ type: AssistantUsageDto })
  usage!: AssistantUsageDto;
}

export class PendingActionDecisionDto {
  @ApiPropertyOptional({ enum: ['confirm', 'cancel'], description: 'Решение по заявке (основное поле)' })
  @IsOptional()
  @IsIn(['confirm', 'cancel'])
  decision?: 'confirm' | 'cancel';

  @ApiPropertyOptional({ enum: ['confirm', 'cancel'], description: 'Алиас decision; должен быть задан один из них' })
  @IsOptional()
  @IsIn(['confirm', 'cancel'])
  action?: 'confirm' | 'cancel';
}

export class PendingActionConfirmResponseDto {
  @ApiProperty({ format: 'uuid' })
  pending_action_id!: string;

  @ApiProperty({ enum: ['confirmed', 'cancelled'] })
  status!: PendingActionStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  job_id?: string;

  @ApiPropertyOptional()
  job_status?: string;

  @ApiPropertyOptional()
  job_trace_id?: string;

  @ApiProperty()
  trace_id!: string;
}

export class AssistantMessageDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  turn_id!: string;

  @ApiProperty({ enum: ['user', 'assistant'] })
  role!: string;

  @ApiProperty()
  content!: string;

  @ApiProperty({ type: [CitationDto] })
  citations!: Citation[];

  @ApiProperty({ nullable: true, type: Boolean })
  needs_clarification!: boolean | null;

  @ApiProperty({ nullable: true, type: String })
  no_answer_reason!: string | null;

  @ApiProperty({ nullable: true, enum: ['documents', 'none', null] })
  grounding!: AssistantGrounding | null;

  @ApiProperty({ nullable: true, type: String })
  fallback_message!: string | null;

  @ApiProperty()
  created_at!: string;
}

export class AssistantThreadDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  updated_at!: string;
}

export class AssistantThreadHistoryDto {
  @ApiProperty({ type: AssistantThreadDto })
  thread!: AssistantThreadDto;

  @ApiProperty({ type: [AssistantMessageDto] })
  messages!: AssistantMessageDto[];

  @ApiProperty({ type: [AssistantToolCallDto] })
  tool_calls!: AssistantToolCallDto[];

  @ApiProperty({ type: [PendingActionDto] })
  pending_actions!: PendingActionDto[];
}
