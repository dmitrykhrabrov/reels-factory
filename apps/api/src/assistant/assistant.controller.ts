import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { ErrorEnvelopeDto } from '../auth/dto/auth.dto';
import { Roles } from '../auth/roles.decorator';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { ThreadListQueryDto, ThreadListResponseDto } from '../common/dto/thread.dto';
import { ValidationError } from '../common/errors';
import { traceUuid } from '../common/trace';
import { RAG_UPLOAD_BODY_SCHEMA, RagUploadAcceptedDto } from '../rag/rag.dto';
import { RagService } from '../rag/rag.service';
import {
  AssistantChatRequestDto,
  AssistantChatResponseDto,
  AssistantThreadHistoryDto,
  PendingActionConfirmResponseDto,
  PendingActionDecisionDto,
} from './assistant.dto';
import { AssistantPendingService } from './assistant-pending.service';
import { AssistantService } from './assistant.service';

@ApiTags('assistant')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorEnvelopeDto })
@Controller('v1/assistant')
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly pending: AssistantPendingService,
    private readonly rag: RagService,
  ) {}

  @Post('attachments')
  @Roles('owner')
  @HttpCode(202)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: RAG_UPLOAD_BODY_SCHEMA })
  @ApiOperation({
    summary: 'F-15: загрузить статью в библиотеку из чата (multipart, только owner, Idempotency-Key)',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: RagUploadAcceptedDto })
  @ApiBadRequestResponse({ type: ErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: ErrorEnvelopeDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorEnvelopeDto })
  @ApiPayloadTooLargeResponse({ type: ErrorEnvelopeDto })
  @ApiConflictResponse({ type: ErrorEnvelopeDto })
  async attachments(
    @Req() req: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<RagUploadAcceptedDto> {
    const body = (req as unknown as { body?: unknown }).body;
    return this.rag.uploadDocument(
      req.user!,
      body,
      String(req.headers['content-type'] ?? ''),
      idempotencyKey,
      traceUuid(req.id),
    );
  }

  @Post('chat')
  @HttpCode(200)
  @ApiOperation({ summary: 'Синхронный помощник: bounded loop ≤5 шагов, ≤1 write, дедлайн 25 с' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: AssistantChatResponseDto })
  @ApiBadRequestResponse({ type: ErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  @ApiConflictResponse({ type: ErrorEnvelopeDto, description: 'IDEMPOTENCY_CONFLICT' })
  @ApiUnprocessableEntityResponse({ type: ErrorEnvelopeDto, description: 'ASSISTANT_LOOP_LIMIT | ASSISTANT_WRITE_LIMIT' })
  @ApiTooManyRequestsResponse({
    type: ErrorEnvelopeDto,
    description: 'RATE_LIMITED (лимит AI-запросов на пользователя) | BUDGET_EXCEEDED (дневной/turn бюджет); заголовок Retry-After',
  })
  @ApiHeader({ name: 'Retry-After', required: false, description: 'Секунды до сброса лимита/бюджета (429)' })
  async chat(
    @Req() req: AuthenticatedRequest,
    @Body() dto: AssistantChatRequestDto,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<AssistantChatResponseDto> {
    return this.assistant.chat(req.user!, dto, idempotencyKey, traceUuid(req.id));
  }

  @Post('confirmations/:id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Подтвердить или отменить pending action (только инициатор в своём профиле)' })
  @ApiOkResponse({ type: PendingActionConfirmResponseDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto, description: 'PENDING_ACTION_NOT_FOUND' })
  @ApiConflictResponse({
    type: ErrorEnvelopeDto,
    description: 'PENDING_ACTION_STATE_CONFLICT | PENDING_ACTION_EXPIRED | PENDING_ACTION_FAILED',
  })
  async decide(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PendingActionDecisionDto,
  ): Promise<PendingActionConfirmResponseDto> {
    const decision = dto.decision ?? dto.action;
    if (!decision) throw new ValidationError('Поле decision обязательно: confirm | cancel');
    return this.pending.decide(req.user!, id, decision, traceUuid(req.id));
  }

  @Get('threads')
  @ApiOperation({ summary: 'Список своих thread помощника (updated_at DESC, курсор); только свой пользователь/профиль' })
  @ApiOkResponse({ type: ThreadListResponseDto })
  @ApiBadRequestResponse({ type: ErrorEnvelopeDto, description: 'Некорректный курсор' })
  async threads(
    @Req() req: AuthenticatedRequest,
    @Query() query: ThreadListQueryDto,
  ): Promise<ThreadListResponseDto> {
    return this.assistant.listThreads(req.user!, query);
  }

  @Get('threads/:id')
  @ApiOperation({ summary: 'История своего thread помощника: сообщения, tool calls, pending actions' })
  @ApiOkResponse({ type: AssistantThreadHistoryDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  async thread(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<AssistantThreadHistoryDto> {
    return this.assistant.getThread(req.user!, id);
  }
}
