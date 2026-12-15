/**
 * Общий контракт Reels Factory.
 *
 * Здесь — статусы, коды ошибок, имена событий, JSON-схемы AI-ответов и общие типы.
 * OpenAPI 3.1 спецификация генерируется из Nest DTO (`apps/api`) в `openapi.json`;
 * типизированный клиент генерируется в `packages/api-client` из этой спецификации.
 */
import ideaSchema from './schemas/idea.v1.schema.json';
import scriptSchema from './schemas/script.v1.schema.json';
import storyboardSchema from './schemas/storyboard.v1.schema.json';

export const JOB_STATUSES = [
  'queued',
  'processing',
  'awaiting_selection',
  'succeeded',
  'failed',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = ['succeeded', 'failed'];

/** Допустимые переходы статусов (Sprint 1). */
export const JOB_STATUS_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  queued: ['processing', 'failed'],
  processing: ['awaiting_selection', 'succeeded', 'failed'],
  awaiting_selection: ['queued', 'failed'],
  succeeded: [],
  failed: [],
};

export const AI_STAGES = ['idea', 'script', 'storyboard'] as const;
export type AiStage = (typeof AI_STAGES)[number];

export const AI_SCHEMA_VERSIONS = {
  idea: 'v1',
  script: 'v1',
  storyboard: 'v1',
} as const;

export const IDEA_SCHEMA = ideaSchema;
export const SCRIPT_SCHEMA = scriptSchema;
export const STORYBOARD_SCHEMA = storyboardSchema;

export const AI_SCHEMAS = {
  'idea.v1': ideaSchema,
  'script.v1': scriptSchema,
  'storyboard.v1': storyboardSchema,
} as const;
export type AiSchemaName = keyof typeof AI_SCHEMAS;

export const JOB_EVENT_NAMES = [
  'job.created',
  'job.enqueued',
  'job.started',
  'stage.started',
  'ai.request',
  'ai.response',
  'validation.result',
  'retry.scheduled',
  'fallback.manual',
  'job.status_changed',
  'idea.selected',
  'job.succeeded',
  'job.failed',
] as const;
export type JobEventName = (typeof JOB_EVENT_NAMES)[number];

export const HTTP_ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'IDEMPOTENCY_CONFLICT',
  'JOB_STATE_CONFLICT',
  'INTERNAL_ERROR',
] as const;
export type HttpErrorCode = (typeof HTTP_ERROR_CODES)[number];

export const JOB_ERROR_CODES = [
  'AI_PROVIDER_ERROR',
  'AI_TIMEOUT',
  'AI_INVALID_OUTPUT',
  'BUDGET_EXCEEDED',
  'WORKER_ERROR',
] as const;
export type JobErrorCode = (typeof JOB_ERROR_CODES)[number];

export const PROMPT_KINDS = ['system', 'invariants', 'profile', 'design_code'] as const;
export type PromptKind = (typeof PROMPT_KINDS)[number];

export const USER_ROLES = ['owner', 'author'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SCALE_KEYS = [
  'temperature',
  'tone',
  'humor',
  'harshness',
  'seriousness',
  'formality',
  'length',
] as const;
export type ScaleKey = (typeof SCALE_KEYS)[number];

export type LengthValue = 'short' | 'medium' | 'long';

export interface JobSettings {
  temperature: number;
  tone: number;
  humor: number;
  harshness: number;
  seriousness: number;
  formality: number;
  length: LengthValue;
}

export interface JobInput {
  topic: string;
  audience?: string | null;
  link?: string | null;
  own_text?: string | null;
}

export interface ScaleOption {
  value: string | number;
  label: string;
}

export interface ScaleDefinition {
  key: ScaleKey;
  label: string;
  description: string;
  min?: number;
  max?: number;
  step?: number;
  default: number | string;
  /** Подписи краёв и середины шкалы. */
  minLabel?: string;
  midLabel?: string;
  maxLabel?: string;
  options?: ScaleOption[];
}

export interface PromptVersionRef {
  kind: PromptKind;
  prompt_id: string;
  version: number;
  name?: string;
}

export interface ActivePrompt extends PromptVersionRef {
  name: string;
  content: string;
}

export interface TemplateSlot {
  id: string;
  kind: 'text';
  required: boolean;
  maxChars: number;
  description: string;
}

export interface TemplateContract {
  category: string;
  style: string;
  duration_sec: number;
  scene_count: number;
  aspect_ratio: '9:16';
  resolution: string;
  fps: number;
  slots: TemplateSlot[];
  scene_note?: string;
}

export interface TemplateDto {
  id: string;
  title: string;
  description: string;
  category: string;
  style: string;
  duration_sec: number;
  scene_count: number;
  aspect_ratio: string;
  resolution: string;
  fps: number;
  slots: TemplateSlot[];
  schema: TemplateContract;
  status: 'active';
  version: string;
  rights: string;
  source: string;
}

export interface IdeaOutput {
  title: string;
  hook: string;
  angle: string;
  summary: string;
  source_refs: string[];
}

export interface JobIdea extends IdeaOutput {
  idea_id: string;
  ordinal: number;
}

export interface IdeaV1 {
  ideas: IdeaOutput[];
}

export interface ScriptScene {
  ordinal: number;
  duration_sec: number;
  text: string;
  visual_note: string;
}

export interface ScriptV1 {
  scenes: ScriptScene[];
}

export type VisualKind = 'text' | 'stock' | 'author_video' | 'none';

export interface StoryboardScene {
  ordinal: number;
  start_sec: number;
  duration_sec: number;
  visual_kind: VisualKind;
  visual_note: string;
}

export interface StoryboardSlot {
  slot_id: string;
  scene_ordinal: number;
  content: string;
}

export interface StoryboardV1 {
  template_id: string;
  template_version: string;
  scenes: StoryboardScene[];
  slots: StoryboardSlot[];
}

export interface JobError {
  code: JobErrorCode | string;
  message: string;
  details?: Record<string, unknown>;
}

export interface JobUsage {
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: number;
}

export interface JobResponse {
  id: string;
  profile_id: string;
  status: JobStatus;
  trace_id: string;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
  template: {
    id: string;
    version: string;
    title: string;
  };
  input: JobInput;
  settings: JobSettings;
  model: string;
  prompt_versions: PromptVersionRef[];
  selected_idea_id: string | null;
  ideas?: JobIdea[];
  selected_idea?: JobIdea;
  script?: ScriptV1;
  storyboard?: StoryboardV1;
  error?: JobError;
  usage: JobUsage;
}

export interface JobEventDto {
  id: number;
  trace_id: string;
  job_id: string | null;
  event: JobEventName | string;
  stage: AiStage | string | null;
  attempt: number | null;
  status: string | null;
  error_code: string | null;
  model: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cost_usd: number | null;
  latency_ms: number | null;
  queue_wait_ms: number | null;
  payload: Record<string, unknown> | null;
  created_at: string;
}

export interface ErrorEnvelope {
  error: {
    code: HttpErrorCode | string;
    message: string;
    trace_id: string;
    details?: Record<string, unknown>;
  };
}

export interface LatencyQuantiles {
  p50: number | null;
  p95: number | null;
  p99: number | null;
  n: number;
}

export interface MetricsResponse {
  window: { from: string; to: string };
  runs: number;
  succeeded: number;
  failed: number;
  awaiting_selection: number;
  completion_rate: number;
  error_rate: number;
  success_rate: null;
  acceptance_rate: null;
  rework: null;
  retries: number;
  fallback: number;
  fallback_rate: number;
  latency_ms: {
    end_to_end: LatencyQuantiles;
    active: LatencyQuantiles;
    queue: LatencyQuantiles;
    ai: LatencyQuantiles;
    human_wait: LatencyQuantiles;
    render: null;
  };
  cost_usd: {
    total: number;
    per_succeeded: number | null;
    per_generated: null;
    per_accepted: null;
  };
}

/** Спека промпта: блоки строго в порядке приоритета слоёв. */
export const PROMPT_LAYER_ORDER = [
  'system',
  'invariants',
  'profile',
  'design_code',
  'template',
  'mode',
  'request',
  'output',
] as const;
export type PromptLayerKind = (typeof PROMPT_LAYER_ORDER)[number];
