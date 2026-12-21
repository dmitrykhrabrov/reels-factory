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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorEnvelopeDto } from '../auth/dto/auth.dto';
import { Roles } from '../auth/roles.decorator';
import type { AuthenticatedRequest } from '../auth/auth.types';
import {
  CreateJobDto,
  JobAcceptedResponseDto,
  JobEventsResponseDto,
  JobListResponseDto,
  JobResponseDto,
  ListJobsQueryDto,
  ReviseScriptDto,
  ScriptRevisionAcceptedDto,
  SelectIdeaDto,
  SelectScriptDto,
} from './dto/job.dto';
import { JobsService } from './jobs.service';

@ApiTags('jobs')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorEnvelopeDto })
@Controller('v1/jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({ summary: 'Создать job (асинхронно, без ожидания AI)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Обязателен; повтор с тем же payload — реплей' })
  @ApiTooManyRequestsResponse({
    type: ErrorEnvelopeDto,
    description:
      'RATE_LIMITED (лимит AI-запросов на пользователя, details.scope=rate_limit, retry_after_sec/limit/window_sec) | BUDGET_EXCEEDED (дневной бюджет, details.scope=daily, resets_at 00:00 UTC, retry_after_sec); заголовок Retry-After',
  })
  @ApiHeader({ name: 'Retry-After', required: false, description: 'Секунды до сброса лимита/бюджета (429)' })
  @ApiAcceptedResponse({ type: JobAcceptedResponseDto })
  @ApiBadRequestResponse({ type: ErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  @ApiConflictResponse({ type: ErrorEnvelopeDto, description: 'IDEMPOTENCY_CONFLICT' })
  async create(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateJobDto,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<JobAcceptedResponseDto> {
    return this.jobs.createJob(req.user!, dto, idempotencyKey, req.id);
  }

  @Get()
  @ApiOperation({ summary: 'Список job профиля; фильтр status и курсор' })
  @ApiOkResponse({ type: JobListResponseDto })
  @ApiBadRequestResponse({ type: ErrorEnvelopeDto })
  async list(@Req() req: AuthenticatedRequest, @Query() query: ListJobsQueryDto): Promise<JobListResponseDto> {
    return this.jobs.listJobs(req.user!, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Статус, снимок и результат job' })
  @ApiOkResponse({ type: JobResponseDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  async get(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<JobResponseDto> {
    return this.jobs.getJob(req.user!, id);
  }

  @Post(':id/select-idea')
  @HttpCode(202)
  @ApiOperation({ summary: 'Выбрать идею (append-only) и запустить сценарий/раскадровку' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: JobAcceptedResponseDto })
  @ApiBadRequestResponse({ type: ErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  @ApiConflictResponse({ type: ErrorEnvelopeDto, description: 'IDEMPOTENCY_CONFLICT | JOB_STATE_CONFLICT' })
  async selectIdea(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SelectIdeaDto,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<JobAcceptedResponseDto> {
    return this.jobs.selectIdea(req.user!, id, dto, idempotencyKey);
  }

  @Post(':id/select-script')
  @HttpCode(202)
  @ApiOperation({ summary: 'F-08: выбрать slot-ready-вариант сценария; backend mapping в слоты без LLM-storyboard' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiTooManyRequestsResponse({ type: ErrorEnvelopeDto, description: 'RATE_LIMITED | BUDGET_EXCEEDED (заголовок Retry-After)' })
  @ApiHeader({ name: 'Retry-After', required: false, description: 'Секунды до сброса лимита/бюджета (429)' })
  @ApiAcceptedResponse({ type: JobAcceptedResponseDto })
  @ApiBadRequestResponse({ type: ErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  @ApiConflictResponse({ type: ErrorEnvelopeDto, description: 'IDEMPOTENCY_CONFLICT | JOB_STATE_CONFLICT' })
  async selectScript(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SelectScriptDto,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<JobAcceptedResponseDto> {
    return this.jobs.selectScript(req.user!, id, dto, idempotencyKey);
  }

  @Post(':id/script-variants/:variantId/revise')
  @HttpCode(201)
  @ApiOperation({ summary: 'F-08: ревизия варианта сценария промптом (новая версия, лимит 3 на job)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiTooManyRequestsResponse({ type: ErrorEnvelopeDto, description: 'RATE_LIMITED | BUDGET_EXCEEDED (заголовок Retry-After)' })
  @ApiHeader({ name: 'Retry-After', required: false, description: 'Секунды до сброса лимита/бюджета (429)' })
  @ApiCreatedResponse({ type: ScriptRevisionAcceptedDto })
  @ApiBadRequestResponse({ type: ErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  @ApiConflictResponse({ type: ErrorEnvelopeDto, description: 'IDEMPOTENCY_CONFLICT | JOB_STATE_CONFLICT' })
  async reviseScript(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('variantId', new ParseUUIDPipe()) variantId: string,
    @Body() dto: ReviseScriptDto,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
  ): Promise<ScriptRevisionAcceptedDto> {
    return this.jobs.reviseScript(req.user!, id, variantId, dto, idempotencyKey);
  }

  @Get(':id/events')
  @Roles('owner')
  @ApiOperation({ summary: 'События job (owner-only, метаданные без сырых промптов/ответов)' })
  @ApiOkResponse({ type: JobEventsResponseDto })
  @ApiNotFoundResponse({ type: ErrorEnvelopeDto })
  async events(
    @Req() req: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<JobEventsResponseDto> {
    return { items: await this.jobs.listEvents(req.user!, id) };
  }
}
