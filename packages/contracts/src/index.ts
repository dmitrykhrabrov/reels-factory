/**
 * Общий контракт Reels Factory.
 *
 * Здесь — статусы, коды ошибок, имена событий, JSON-схемы AI-ответов и общие типы.
 * OpenAPI 3.1 спецификация генерируется из Nest DTO (`apps/api`) в `openapi.json`;
 * типизированный клиент генерируется в `packages/api-client` из этой спецификации.
 */
import ideaSchema from './schemas/idea.v1.schema.json';
import scriptSchema from './schemas/script.v1.schema.json';
import scriptVariantsSchema from './schemas/script.v2.schema.json';
import scriptRevisionSchema from './schemas/script.v3.schema.json';
import scriptRepairSchema from './schemas/script.repair.v1.schema.json';
import storyboardSchema from './schemas/storyboard.v2.schema.json';
import storyboardV3Schema from './schemas/storyboard.v3.schema.json';
import assistantReplySchema from './schemas/assistant.reply.v1.schema.json';
import ragAnswerSchema from './schemas/rag.answer.v1.schema.json';
import styleProfileSchema from './schemas/style_profile.v1.schema.json';
import type {
  CompositionSlotRole,
  CompositionTransition,
  CompositionType,
  DesignCodeVersion,
  TemplateComposition,
  TemplateMediaKind,
  TemplateMediaStatus,
} from './design-code';
import type { JobStyleMetadata, StyleLevel } from './style';

/**
 * Sprint 3.5: нормативный дизайн-код/текст и закрытые списки типов. Модуль
 * общий для backend-валидации и будущего Remotion-рендерера.
 */
export * from './design-code';
export * from './text-capacity';
export * from './cta-policy';
export * from './style';

export const JOB_STATUSES = [
  'queued',
  'processing',
  'awaiting_selection',
  'awaiting_script',
  'succeeded',
  'failed',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = ['succeeded', 'failed'];

/** Допустимые переходы статусов (Sprint 1; F-08 добавил awaiting_script). */
export const JOB_STATUS_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  queued: ['processing', 'failed'],
  processing: ['awaiting_selection', 'awaiting_script', 'succeeded', 'failed'],
  awaiting_selection: ['queued', 'failed'],
  // F-08: processing→awaiting_script; выбор сценария→processing; ошибка→failed.
  awaiting_script: ['processing', 'failed'],
  succeeded: [],
  failed: [],
};

export const AI_STAGES = ['idea', 'script', 'storyboard'] as const;
export type AiStage = (typeof AI_STAGES)[number];

export const AI_SCHEMA_VERSIONS = {
  idea: 'v1',
  // F-08: сценарий генерируется первым и сразу под слоты замороженного шаблона
  // (2 варианта: script.v2). Отдельная LLM-стадия storyboard не вызывается;
  // сцены/тайминги/медиа backend собирает из шаблона.
  script: 'v2',
  // D-15: контракт слотов раскадровки сохранён как backend-контракт; LLM-стадия
  // storyboard не вызывается (F-08). Legacy storyboard.v1 не поддерживается.
  storyboard: 'v2',
} as const;

export const IDEA_SCHEMA = ideaSchema;
export const SCRIPT_SCHEMA = scriptSchema;
export const SCRIPT_VARIANTS_SCHEMA = scriptVariantsSchema;
export const SCRIPT_REVISION_SCHEMA = scriptRevisionSchema;
/** F-18/A: model-facing patch-схема адресного repair только проблемных слотов. */
export const SCRIPT_REPAIR_SCHEMA = scriptRepairSchema;
export const STORYBOARD_SCHEMA = storyboardSchema;
/** ADR-025: model-facing схема storyboard-этапа с tool-поиском (scenes/audio). */
export const STORYBOARD_V3_SCHEMA = storyboardV3Schema;
/** F-16: модель-фейсинг схема ответа LLM для стилевого слоя (3×3 + style_prompt). */
export const STYLE_PROFILE_SCHEMA = styleProfileSchema;

export const AI_SCHEMAS = {
  'idea.v1': ideaSchema,
  'script.v1': scriptSchema,
  'script.v2': scriptVariantsSchema,
  'script.v3': scriptRevisionSchema,
  'script.repair.v1': scriptRepairSchema,
  'storyboard.v2': storyboardSchema,
  'storyboard.v3': storyboardV3Schema,
} as const;
export type AiSchemaName = keyof typeof AI_SCHEMAS;

export const JOB_EVENT_NAMES = [
  'job.created',
  'job.enqueued',
  'job.started',
  'stage.started',
  'ai.request',
  'ai.response',
  // Day 34 (TZ §2.9): hit кэша ответов LLM и таймаут ожидания в очереди.
  'ai.cache.hit',
  'ai.queue_timeout',
  'validation.result',
  'retry.scheduled',
  'fallback.manual',
  'job.status_changed',
  'idea.selected',
  // F-08: script-first, выбор варианта и ревизия (аудит).
  'script.generated',
  'script.selected',
  'script.revised',
  // F-18/A: адресный repair проблемных слотов до сохранения вариантов.
  'script.repair.applied',
  // F-16: стилевой профиль (per-user): LLM-попытка и активация версии.
  'style_profile.llm.call',
  'style_profile.activated',
  // fix-24: безопасная диагностика fallback стиля (job_id/trace, scope job|assistant).
  'style_profile.fallback',
  // Media-RAG (ADR-025): storyboard-этап с tool-поиском.
  'storyboard.tool_call',
  'storyboard.generated',
  'storyboard.validated',
  'storyboard.failed',
  'storyboard.confirmed',
  'storyboard.audio_fallback',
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
  // Sprint 2 — аддитивные коды (TZ §7.2).
  'ASSISTANT_LOOP_LIMIT',
  'ASSISTANT_WRITE_LIMIT',
  'ASSISTANT_TIMEOUT',
  'BUDGET_EXCEEDED',
  'RAG_CHAT_BUDGET_EXCEEDED',
  'PENDING_ACTION_NOT_FOUND',
  'PENDING_ACTION_EXPIRED',
  'PENDING_ACTION_STATE_CONFLICT',
  'PENDING_ACTION_FAILED',
  'RAG_RIGHTS_REQUIRED',
  'RAG_PERSONAL_DATA_DENIED',
  'RAG_UNSUPPORTED_TYPE',
  'RAG_FILE_TOO_LARGE',
  'RAG_INDEX_IN_PROGRESS',
  'RAG_EMBEDDING_ERROR',
  'AI_PROVIDER_ERROR',
  'AI_TIMEOUT',
  'AI_INVALID_OUTPUT',
  // Sprint 3 — аддитивные коды (TZ §4).
  'TEMPLATE_INCOMPATIBLE',
  'TEMPLATE_NOT_ACTIVE',
  'RENDER_FAILED',
  'RENDER_TIMEOUT',
  'RENDER_BUSY',
  'RENDER_QUEUE_FULL',
  'DRAFT_NOT_READY',
  'DRAFT_NOT_APPROVED',
  'REVIEW_CONFLICT',
  'EXPORT_NOT_READY',
  'PREVIEW_UNAVAILABLE',
  'PREVIEW_RANGE_NOT_SATISFIABLE',
  'MUSIC_RIGHTS_REQUIRED',
  'MUSIC_UNSUPPORTED',
  'MUSIC_FILE_TOO_LARGE',
  'MONITORING_UNAVAILABLE',
  'MONITORING_AGENT_FORBIDDEN',
  // Day 34 (TZ §2.9): лимит AI-запросов на пользователя (429, отдельно от
  // MONITORING_RATE_LIMITED и BUDGET_EXCEEDED); аддитивно.
  'RATE_LIMITED',
  'MONITORING_RATE_LIMITED',
  'MONITORING_SCOPE_REQUIRED',
  // Sprint 3.5 — аддитивные коды (TZ §8).
  'COMPOSITION_UNSUPPORTED',
  'TEMPLATE_INVALID',
  'TEMPLATE_MEDIA_REQUIRED',
  'TEMPLATE_MEDIA_RIGHTS_REQUIRED',
  'TEMPLATE_MEDIA_RIGHTS_CONFLICT',
  'TEMPLATE_MEDIA_UNAVAILABLE',
  'TEMPLATE_MEDIA_CHECKSUM_MISMATCH',
  'TEMPLATE_MEDIA_UNSUPPORTED',
  'TEMPLATE_MEDIA_TOO_LARGE',
  'TEMPLATE_AUDIO_UNSUPPORTED',
  'TEXT_OVERFLOW',
  'MANIFEST_INVALID',
  'TEMPLATE_MEDIA_RANGE_NOT_SATISFIABLE',
  // F-16: конфликт состояния стилевого профиля (draft/active/archived).
  'STYLE_PROFILE_CONFLICT',
  // Media-RAG (ADR-025, tz-media-rag.md §6): аддитивные коды нового пути.
  'MEDIA_TOOL_ERROR',
  'MEDIA_TOOL_LIMIT',
  'MEDIA_ASSET_NOT_FOUND',
  'MEDIA_ASSET_UNSUPPORTED',
  'MEDIA_ASSET_RIGHTS_REQUIRED',
  'MEDIA_ASSET_INACTIVE',
  'MEDIA_ASSET_CHECKSUM_MISMATCH',
  'MEDIA_ASSET_DURATION_REQUIRED',
  'TEMPLATE_STORYBOARD_MODE_UNSUPPORTED',
  'STORYBOARD_INVALID',
  'STORYBOARD_ASSET_NOT_IN_RESULTS',
  'STORYBOARD_DURATION_EXCEEDED',
  'STORYBOARD_VIDEO_TRIM_FORBIDDEN',
  'STORYBOARD_TIMING_INVALID',
  'STORYBOARD_AUDIO_INVALID',
  'STORYBOARD_TEXT_MISMATCH',
  'STORYBOARD_NOT_READY',
  'STORYBOARD_TOOL_LIMIT',
  'STORYBOARD_TIMEOUT',
  'STORYBOARD_TOOL_ERROR',
  'MEDIA_IMPORT_FAILED',
  'MEDIA_INDEX_FAILED',
  'MEDIA_IMPORT_TOO_LARGE',
  'MEDIA_IMPORT_UNSUPPORTED_TYPE',
  'MEDIA_SEARCH_EMPTY',
  'MUSIC_SOURCE_UNSUPPORTED',
] as const;
export type HttpErrorCode = (typeof HTTP_ERROR_CODES)[number];

export const JOB_ERROR_CODES = [
  'AI_PROVIDER_ERROR',
  'AI_TIMEOUT',
  'AI_INVALID_OUTPUT',
  'BUDGET_EXCEEDED',
  // Day 34 (TZ §2.9): job не дождался обработки в очереди (терминальный, аддитивно).
  'AI_QUEUE_TIMEOUT',
  'WORKER_ERROR',
  // Media-RAG: storyboard-этап (ADR-025).
  'STORYBOARD_INVALID',
  'STORYBOARD_TOOL_LIMIT',
  'STORYBOARD_TIMEOUT',
  'STORYBOARD_ASSET_NOT_IN_RESULTS',
  'STORYBOARD_DURATION_EXCEEDED',
  'STORYBOARD_VIDEO_TRIM_FORBIDDEN',
  'STORYBOARD_TIMING_INVALID',
  'STORYBOARD_AUDIO_INVALID',
  'STORYBOARD_TEXT_MISMATCH',
  'MEDIA_TOOL_ERROR',
  'MEDIA_TOOL_LIMIT',
  'MEDIA_ASSET_RIGHTS_REQUIRED',
  'MEDIA_ASSET_INACTIVE',
  'MEDIA_ASSET_CHECKSUM_MISMATCH',
  'TEMPLATE_STORYBOARD_MODE_UNSUPPORTED',
] as const;
export type JobErrorCode = (typeof JOB_ERROR_CODES)[number];

export const PROMPT_KINDS = ['system', 'invariants', 'profile', 'design_code'] as const;
export type PromptKind = (typeof PROMPT_KINDS)[number];

export const USER_ROLES = ['owner', 'author'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SCALE_KEYS = ['temperature', 'humor', 'harshness', 'formality'] as const;
export type ScaleKey = (typeof SCALE_KEYS)[number];

/**
 * F-16: 4 шкалы. humor/harshness/formality — уровни 1..3; temperature — 0..1
 * (параметр вызова, не текст промпта). tone/seriousness/length удалены.
 */
export interface JobSettings {
  temperature: number;
  humor: StyleLevel;
  harshness: StyleLevel;
  formality: StyleLevel;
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
  status: 'draft' | 'active' | 'archived';
  version: string;
  rights: string;
  source: string;
  /** fix-23: аддитивно; поле уже приходит в JSON для llm_tools-версий. */
  storyboard_mode?: TemplateStoryboardMode;
}

// =====================================================================
// Sprint 3: медиа-контур (TemplateSpec, RenderManifest, статусы).
// =====================================================================

export const TEMPLATE_CATEGORIES = [
  'quote',
  'listicle',
  'meme',
  'author_face',
  'myth_fact',
  'before_after',
  'news',
  'tutorial',
  // Sprint 3.5: категория для нового типа photo_slideshow (аддитивно; старые
  // значения сохранены для истории S1/S3).
  'photo_slideshow',
] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

export const TEMPLATE_STATUSES = ['draft', 'active', 'archived'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

export const TEMPLATE_SLOT_KINDS = ['text', 'image', 'video', 'logo', 'audio'] as const;
export type TemplateSlotKind = (typeof TEMPLATE_SLOT_KINDS)[number];

export interface TemplateSpecSlot {
  id: string;
  kind: TemplateSlotKind;
  required: boolean;
  maxChars?: number;
  description: string;
}

/** TemplateSpec (docs/template-design.md) — неизменяемый снимок версии шаблона. */
export interface TemplateSpec {
  id: string;
  version: string;
  title: string;
  description: string;
  category: TemplateCategory;
  language: 'ru';
  durationSec: number;
  sceneCount: number;
  aspectRatio: '9:16';
  resolution: '1080x1920';
  fps: 30;
  tags: string[];
  slots: TemplateSpecSlot[];
  visualStyle: string;
  textStyle: string;
  colorPalette: string[];
  fonts: string[];
  logoSlot?: string;
  authorVideoSlot?: string;
  musicMood?: string;
  rights: 'own' | 'licensed' | 'user_provided';
  source: string;
  examples: string[];
  status: TemplateStatus;
  /** Sprint 3.5: только в новых версиях; старые снимки не переписываются. */
  composition_type?: CompositionType;
  design_code_version?: DesignCodeVersion;
  composition?: TemplateComposition;
  /** Media-RAG (ADR-025): новые версии для новых job; старые версии не переписываются. */
  storyboard_mode?: TemplateStoryboardMode;
  duration_range?: TemplateDurationRange;
  /** Media-сцены нового пути (TZ §5.6); старый `composition` — история S3.5. */
  scenes?: TemplateMediaScene[];
  audio_policy?: TemplateAudioPolicy;
}

/** ADR-025: режим раскадровки версии шаблона. */
export const TEMPLATE_STORYBOARD_MODES = ['llm_tools'] as const;
export type TemplateStoryboardMode = (typeof TEMPLATE_STORYBOARD_MODES)[number];

export const MEDIA_SLOT_KINDS = ['video_meme', 'photo_meme', 'photo'] as const;
export type MediaSlotKind = (typeof MEDIA_SLOT_KINDS)[number];

export interface TemplateDurationRange {
  min_sec: number;
  max_sec: number;
}

export interface TemplateTransitionOptions {
  allowed: CompositionTransition[];
  duration_sec: { min: number; max: number };
}

export interface TemplateMediaSlot {
  slot_id: string;
  kind: MediaSlotKind;
  role?: string;
  min_count: number;
  max_count: number;
}

export interface TemplateMediaScene {
  ordinal: number;
  /** Для фото-сцен: минимальная длительность; видео — из duration_sec ассета. */
  min_duration_sec?: number;
  transition_options: TemplateTransitionOptions;
  media_slots: TemplateMediaSlot[];
  text: Array<{ slot_id: string; role: CompositionSlotRole }>;
}

export interface TemplateAudioPolicy {
  allowed: boolean;
  mood?: string;
}

// =====================================================================
// Media-RAG (ADR-025): медиа-библиотека, 4 read-only search-tools, storyboard.v3.
// =====================================================================

export const MEDIA_ASSET_KINDS = ['music', 'video_meme', 'photo_meme', 'photo'] as const;
export type MediaAssetKind = (typeof MEDIA_ASSET_KINDS)[number];

export const MEDIA_ASSET_SOURCES = ['music', 'telegram-original', 'telegram-reels', 'russian_meme', 'coco'] as const;
export type MediaAssetSource = (typeof MEDIA_ASSET_SOURCES)[number];

export const MEDIA_ASSET_STATUSES = ['imported', 'indexed', 'active', 'failed', 'archived'] as const;
export type MediaAssetStatus = (typeof MEDIA_ASSET_STATUSES)[number];

export const MEDIA_ASSET_TEXT_FIELDS = [
  'title',
  'description',
  'caption',
  'ocr',
  'scene_description',
  'culture_comment',
  'transcript',
  'tag',
] as const;
export type MediaAssetTextField = (typeof MEDIA_ASSET_TEXT_FIELDS)[number];

export function isMediaAssetKind(value: unknown): value is MediaAssetKind {
  return typeof value === 'string' && (MEDIA_ASSET_KINDS as readonly string[]).includes(value);
}

export function isMediaAssetSource(value: unknown): value is MediaAssetSource {
  return typeof value === 'string' && (MEDIA_ASSET_SOURCES as readonly string[]).includes(value);
}

/** Соответствие media-слота сцены и пула/kind ассета. */
export const MEDIA_SLOT_KIND_TO_ASSET_KIND: Record<MediaSlotKind, MediaAssetKind> = {
  video_meme: 'video_meme',
  photo_meme: 'photo_meme',
  photo: 'photo',
};

/** 4 read-only инструмента поиска (TZ §4.1), allowlist assistant 8→12 (D-1.2=A). */
export const MEDIA_SEARCH_TOOL_NAMES = [
  'search_music',
  'search_video_memes',
  'search_photo_memes',
  'search_photo_images',
] as const;
export type MediaSearchToolName = (typeof MEDIA_SEARCH_TOOL_NAMES)[number];

export const MEDIA_SEARCH_TOOL_TO_KIND: Record<MediaSearchToolName, MediaAssetKind> = {
  search_music: 'music',
  search_video_memes: 'video_meme',
  search_photo_memes: 'photo_meme',
  search_photo_images: 'photo',
};

export const MEDIA_SEARCH_RESULT_LIMIT = 5 as const;

/** Результат поиска: без storage_key/прямых URL (файл/превью — через API). */
export interface MediaSearchItem {
  asset_id: string;
  kind: MediaAssetKind;
  title: string;
  description: string;
  language: string;
  duration_sec: number | null;
  source: MediaAssetSource;
  license: string | null;
  attribution: string | null;
  owner_risk: boolean;
  score: number;
  rank: number;
}

export interface MediaSearchToolResult {
  found: boolean;
  items: MediaSearchItem[];
}

/** Owner DTO медиа-ассета (без storage_key). */
export interface MediaAssetDto {
  id: string;
  profile_id: string;
  kind: MediaAssetKind;
  source: MediaAssetSource;
  source_id: string | null;
  title: string;
  description: string;
  language: string;
  tags: string[];
  mime: string;
  size: number;
  checksum: string;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  license: string | null;
  license_url: string | null;
  rights: string;
  rights_basis: string;
  rights_confirmed: boolean;
  owner_risk: boolean;
  owner_risk_basis: string;
  owner_risk_by: string | null;
  owner_risk_at: string | null;
  attribution: string | null;
  toxic_flag: boolean;
  nsfw_flag: boolean;
  status: MediaAssetStatus;
  created_by: string;
  created_at: string;
  imported_at: string | null;
  indexed_at: string | null;
  last_error: string | null;
}

/** Модель-фейсинг схема storyboard.v3 (только scenes/audio). */
export interface StoryboardV3ModelMedia {
  slot_id: string;
  asset_id: string;
}

export interface StoryboardV3ModelText {
  slot_id: string;
  content: string;
}

export interface StoryboardV3ModelScene {
  ordinal: number;
  start_sec: number;
  duration_sec: number;
  transition: CompositionTransition;
  transition_duration_sec: number;
  media: StoryboardV3ModelMedia[];
  text: StoryboardV3ModelText[];
}

export interface StoryboardV3ModelAudio {
  slot_id: string;
  asset_id: string;
  start_sec: number;
}

export interface StoryboardV3ModelOutput {
  scenes: StoryboardV3ModelScene[];
  audio?: StoryboardV3ModelAudio | null;
}

/** Снимок storyboard.v3 (job_artifacts) с серверными полями и метаданными ассетов. */
export interface StoryboardV3Media extends StoryboardV3ModelMedia {
  kind: MediaAssetKind;
  checksum: string;
  duration_sec: number | null;
  title: string;
  description: string;
  source: MediaAssetSource;
  license: string | null;
  attribution: string | null;
  owner_risk: boolean;
  preview_url?: string;
}

export interface StoryboardV3Text extends StoryboardV3ModelText {
  role: CompositionSlotRole;
}

export interface StoryboardV3Scene {
  ordinal: number;
  start_sec: number;
  duration_sec: number;
  transition: CompositionTransition;
  transition_duration_sec: number;
  media: StoryboardV3Media[];
  text: StoryboardV3Text[];
}

export interface StoryboardV3Audio extends StoryboardV3ModelAudio {
  checksum: string;
  duration_sec: number | null;
  title: string;
  description: string;
  source: MediaAssetSource;
  license: string | null;
  attribution: string | null;
  owner_risk: boolean;
  preview_url?: string;
}

export interface StoryboardV3Warning {
  code: string;
  message: string;
  scene_ordinal?: number;
}

export interface StoryboardV3 {
  schema: 'storyboard.v3';
  template: { id: string; version: string; composition_type: CompositionType };
  generated_by: 'llm_tools';
  timing_source: 'model';
  scenes: StoryboardV3Scene[];
  audio: StoryboardV3Audio | null;
  total_duration_sec: number;
  status: 'ready';
  warnings: StoryboardV3Warning[];
}

/** Sprint 3.5: медиа-ассет шаблона (без storage_key — он не отдаётся наружу). */
export interface TemplateMediaDto {
  id: string;
  kind: TemplateMediaKind;
  mime: string;
  size: number;
  checksum: string;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  rights: string;
  rights_basis: string;
  rights_confirmed: boolean;
  /** F-11/v1.5: общее исключение из проверок прав (флаг/основание/кто/когда/аудит). */
  owner_risk: boolean;
  owner_risk_basis: string;
  owner_risk_by: string | null;
  owner_risk_at: string | null;
  /** F-10/F-11: кураторские метаданные (mood — только вручную). */
  description: string;
  source: string;
  attribution: string;
  mood: string[];
  language: string;
  cultural_ref: string;
  toxicity: string;
  screened: boolean;
  screening_notes: string;
  status: TemplateMediaStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
}

/** Публичный тип медиа-ассета (алиас DTO; storage_key не входит). */
export type TemplateMedia = TemplateMediaDto;

/** Sprint 3.5: движок рендера выбирается по версии манифеста. */
export const RENDER_MANIFEST_V1_SCHEMA_VERSION = 'render-manifest.v1';
export const RENDER_MANIFEST_V2_SCHEMA_VERSION = 'render-manifest.v2';
export const RENDER_ENGINES = ['ffmpeg', 'remotion'] as const;
export type RenderEngine = (typeof RENDER_ENGINES)[number];

/** Фиксированный allowlist операций v2 (без произвольных команд/путей/фильтров/URL). */
export const RENDER_MANIFEST_V2_ALLOWED_OPERATIONS = [
  'remotion_composition',
  'ffmpeg_media_transcode',
  'ffmpeg_encode',
  'ffmpeg_mux',
  'aac_music',
] as const;
export type RenderManifestV2AllowedOperation = (typeof RENDER_MANIFEST_V2_ALLOWED_OPERATIONS)[number];

export interface RenderManifestV2Media {
  asset_id: string;
  kind: TemplateMediaKind;
  checksum: string;
  order: number;
  in_sec?: number;
  out_sec?: number;
  mute: true;
  fit: 'cover' | 'contain';
  position: 'center' | 'top' | 'bottom';
}

export interface RenderManifestV2Text {
  slot_id: string;
  role: CompositionSlotRole;
  content: string;
  max_lines: number;
  /** Раскладка, посчитанная нормативным design-code версии манифеста; рендерер рисует lines как есть. */
  layout: {
    font_family: string;
    font_weight: number;
    font_size_px: number;
    line_height: number;
    lines: string[];
    block_height_px: number;
    fits: boolean;
    /** Роль list (design-code.v2): пункты с нумерацией и висячий отступ не меньше 48 px. */
    list?: {
      items: Array<{ marker: string; lines: string[] }>;
      hanging_indent_px: number;
    };
  };
  /** Проверенный цвет текста (контраст ≥4.5:1 к фону/подложке). */
  color: string;
  /** Подложка/скрим для текста на фото/видео; null — цветной фон. */
  plate: { color: string; opacity: number } | null;
}

export interface RenderManifestV2Scene {
  ordinal: number;
  start_sec: number;
  duration_sec: number;
  transition: 'cut' | 'fade' | 'slide' | 'wipe' | 'zoom';
  transition_duration_sec: number;
  background: { type: 'color'; color: string } | { type: 'media' };
  media: RenderManifestV2Media[];
  text: RenderManifestV2Text[];
  ken_burns?: { scale_from: number; scale_to: number; pan_x?: number; pan_y?: number };
}

export interface RenderManifestV2Music {
  track_id: string;
  storage_key: string;
  checksum: string;
  title: string;
  duration_sec: number | null;
}

/** Immutable RenderManifest v2 (TZ §6.1). v1 не переписывается. */
export interface RenderManifestV2 {
  schema_version: 'render-manifest.v2';
  draft_version_id: string;
  job_id: string;
  engine: 'remotion';
  composition_type: CompositionType;
  template: {
    id: string;
    version: string;
    title: string;
    scene_count: number;
    duration_sec: number;
  };
  bundle_version: string;
  design_code_version: DesignCodeVersion;
  output: {
    aspect_ratio: '9:16';
    width: 1080;
    height: 1920;
    fps: 30;
    max_duration_sec: 30;
    video_codec: 'h264';
  };
  safe_zones: { top_px: number; bottom_px: number; side_px: number };
  timing_source: 'template';
  fonts: string[];
  color_palette: string[];
  scenes: RenderManifestV2Scene[];
  music: RenderManifestV2Music | null;
  variants: { without_music: true; with_music: boolean };
  allowed_operations: RenderManifestV2AllowedOperation[];
  checksum: string;
}

/** ADR-025: RenderManifest v3 нового пути (storyboard.v3 + media-библиотека). */
export const RENDER_MANIFEST_V3_SCHEMA_VERSION = 'render-manifest.v3';
export interface RenderManifestV3Media {
  asset_id: string;
  kind: MediaAssetKind;
  checksum: string;
  duration_sec: number | null;
  order: number;
  /** Звук медиа-ассета в сцене не используется; аудио — отдельная 0/1 дорожка. */
  mute: true;
  fit: 'cover' | 'contain';
  position: 'center' | 'top' | 'bottom';
}
export interface RenderManifestV3Scene {
  ordinal: number;
  start_sec: number;
  duration_sec: number;
  transition: CompositionTransition;
  transition_duration_sec: number;
  background: { type: 'color'; color: string } | { type: 'media' };
  media: RenderManifestV3Media[];
  text: RenderManifestV2Text[];
  timing_source: 'model';
}
export interface RenderManifestV3Audio {
  asset_id: string;
  checksum: string;
  /** 0 или start_sec сцены storyboard; дорожка не зацикливается. */
  start_sec: number;
  duration_sec: number | null;
}
export interface RenderManifestV3 {
  schema_version: 'render-manifest.v3';
  draft_version_id: string;
  job_id: string;
  engine: 'remotion';
  storyboard_engine: 'llm_tools';
  composition_type: CompositionType;
  template: {
    id: string;
    version: string;
    title: string;
    scene_count: number;
    duration_sec: number;
    duration_range: TemplateDurationRange;
  };
  bundle_version: string;
  design_code_version: DesignCodeVersion;
  output: {
    aspect_ratio: '9:16';
    width: 1080;
    height: 1920;
    fps: 30;
    max_duration_sec: 30;
    video_codec: 'h264';
  };
  safe_zones: { top_px: number; bottom_px: number; side_px: number };
  timing_source: 'model';
  fonts: string[];
  color_palette: string[];
  scenes: RenderManifestV3Scene[];
  audio: RenderManifestV3Audio | null;
  variants: { without_music: true; with_music: boolean };
  allowed_operations: RenderManifestV2AllowedOperation[];
  checksum: string;
}

export const TEMPLATE_SLOT_KINDS_S3 = TEMPLATE_SLOT_KINDS;

export const DRAFT_VERSION_STATUSES = [
  'pending',
  'rendering',
  'ready',
  'failed',
  'approved',
  'rejected',
] as const;
export type DraftVersionStatus = (typeof DRAFT_VERSION_STATUSES)[number];

export const RENDER_RUN_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'retrying'] as const;
export type RenderRunStatus = (typeof RENDER_RUN_STATUSES)[number];

export const REVIEW_DECISIONS = ['approve', 'reject'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const EXPORT_VARIANTS = ['with_music', 'without_music'] as const;
export type ExportVariant = (typeof EXPORT_VARIANTS)[number];

export const MUSIC_TRACK_STATUSES = ['active', 'archived'] as const;
export type MusicTrackStatus = (typeof MUSIC_TRACK_STATUSES)[number];

export const RENDER_OUTPUT = {
  aspectRatio: '9:16',
  width: 1080,
  height: 1920,
  fps: 30,
  maxDurationSec: 30,
  videoCodec: 'h264',
} as const;

export const RENDER_EVENT_NAMES = [
  'render.requested',
  'render.started',
  'render.completed',
  'render.failed',
  'render.retry.scheduled',
  'render.ffprobe.failed',
  'render.cleaned',
  'draft.version.created',
  'review.approved',
  'review.rejected',
  'review.rework',
  'export.generated',
  'export.downloaded',
  'template.version.created',
  'template.status.changed',
  'music.uploaded',
  'music.updated',
  'music.archived',
  // Sprint 3.5 — аддитивные события медиа шаблонов.
  'template.media.uploaded',
  'template.media.updated',
  'template.media.archived',
] as const;
export type RenderEventName = (typeof RENDER_EVENT_NAMES)[number];

export const OBSERVER_EVENT_NAMES = [
  'observer.run.started',
  'observer.run.completed',
  'observer.run.failed',
  'observer.metrics.fetched',
  'observer.report.generated',
  'observer.report.delivered',
  'observer.alert.triggered',
  'observer.alert.resolved',
  'observer.delivery.failed',
  'monitoring.query',
  'monitoring.denied',
] as const;
export type ObserverEventName = (typeof OBSERVER_EVENT_NAMES)[number];

export const MONITORING_REPORT_TYPES = ['scheduled', 'alert', 'manual'] as const;
export type MonitoringReportType = (typeof MONITORING_REPORT_TYPES)[number];

export const MONITORING_ALERT_RULES = ['error_spike', 'budget', 'worker_down', 'queue_backlog'] as const;
export type MonitoringAlertRule = (typeof MONITORING_ALERT_RULES)[number];

export const MONITORING_LABEL_ALLOWLIST = {
  kind: ['llm', 'embedding', 'tool'],
  stage: ['idea', 'script', 'storyboard', 'assistant', 'style_profile', 'rag_chat', 'rag_index', 'rag_search', 'render', 'observer'],
  provider: ['deepseek', 'fake', 'local', 'unknown'],
  model: ['deepseek-chat', 'deepseek-v4-pro', 'deepseek-flash', 'intfloat/multilingual-e5-base', 'fake-llm', 'fake', 'unknown'],
  status: ['ok', 'error', 'pending', 'running', 'ready', 'failed', 'approved', 'rejected'],
  type: ['prompt', 'completion', 'embedding'],
  reason: [
    'AI_PROVIDER_ERROR',
    'AI_TIMEOUT',
    'AI_INVALID_OUTPUT',
    'BUDGET_EXCEEDED',
    'RAG_EMBEDDING_ERROR',
    'RAG_TIMEOUT',
    'RENDER_FAILED',
    'RENDER_TIMEOUT',
    'WORKER_ERROR',
    'AI_QUEUE_TIMEOUT',
    'RATE_LIMITED',
    'other',
  ],
  error_code: [
    'AI_PROVIDER_ERROR',
    'AI_TIMEOUT',
    'AI_INVALID_OUTPUT',
    'BUDGET_EXCEEDED',
    'RAG_EMBEDDING_ERROR',
    'RAG_TIMEOUT',
    'RENDER_FAILED',
    'RENDER_TIMEOUT',
    'WORKER_ERROR',
    'ASSISTANT_TIMEOUT',
    'ASSISTANT_LOOP_LIMIT',
    'TOOL_TIMEOUT',
    'TOOL_ERROR',
    'AI_QUEUE_TIMEOUT',
    'RATE_LIMITED',
    'other',
  ],
  queue: ['reels-pipeline', 'reels-rag-index', 'reels-render', 'reels-observer'],
  scope: ['daily', 'job'],
  channel: ['telegram'],
  rule: ['error_spike', 'budget', 'worker_down', 'queue_backlog'],
} as const;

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

/**
 * F-08: slot-ready-сценарий. Модель на стадии script возвращает тексты слотов
 * замороженного шаблона, а не сцены/тайминги/visual; backend маппит выбранный
 * вариант в storyboard.v2 без отдельного LLM-storyboard.
 */
export interface ScriptVariantSlot {
  slot_id: string;
  content: string;
}

export interface ScriptVariantContent {
  slots: ScriptVariantSlot[];
}

/** Ответ модели script.v2: ровно 2 slot-ready-варианта. */
export interface ScriptVariantsModelV2 {
  variants: ScriptVariantContent[];
}

/** Ответ модели script.v3: новая версия одного варианта (ревизия промптом). */
export interface ScriptRevisionModelV3 {
  slots: ScriptVariantSlot[];
}

export type ScriptVariantSource = 'generation' | 'revision';
export type ScriptVariantStatus = 'active' | 'selected' | 'superseded';

/**
 * F-18/A: model-facing patch адресного repair — только проблемные слоты
 * (`variant_ordinal` + `slot_id`); сцены/тайминги/медиа модель не возвращает.
 * Для ревизии `variant_ordinal` = 1 или опущен.
 */
export interface ScriptRepairItem {
  variant_ordinal?: number;
  slot_id: string;
  content: string;
}

export interface ScriptRepairPatch {
  repairs: ScriptRepairItem[];
}

/** Безопасная repair-пометка варианта (rounds/slots/issues), модель поле не задаёт. */
export interface ScriptVariantRepairSlot {
  variant_ordinal: number;
  slot_id: string;
  issues: string[];
}

export interface ScriptVariantRepair {
  rounds: number;
  slots: ScriptVariantRepairSlot[];
  issues: string[];
}

export interface JobScriptVariant {
  id: string;
  version: number;
  ordinal: number;
  parent_id: string | null;
  source: ScriptVariantSource;
  status: ScriptVariantStatus;
  content: ScriptVariantContent;
  /** F-18/A: nullable repair-метаданные (rounds/slots/issues); модель не задаёт. */
  repair: ScriptVariantRepair | null;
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

/** D-15: ответ модели на стадии storyboard — только текстовые слоты. */
export interface StoryboardModelV2 {
  slots: Array<{ slot_id: string; content: string }>;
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
  /** Sprint 2: server-only ссылка на родителя (jobs.revise); у S1-job всегда null. */
  parent_job_id: string | null;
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
  /** F-16: безопасные metadata стиля (без текстов); null — старый job. */
  style?: JobStyleMetadata | null;
  model: string;
  prompt_versions: PromptVersionRef[];
  selected_idea_id: string | null;
  ideas?: JobIdea[];
  selected_idea?: JobIdea;
  /** F-08: 2 slot-ready-варианта сценария (с историей ревизий). */
  script_variants?: JobScriptVariant[];
  selected_script_variant_id: string | null;
  revision_count: number;
  script?: ScriptV1;
  /** storyboard.v2 — история S1–S3.5; storyboard.v3 — новый путь media-RAG. */
  storyboard?: StoryboardV1 | StoryboardV3;
  /** ADR-025: метка нового storyboard-этапа; у старых job отсутствует/null. */
  storyboard_engine?: 'llm_tools' | null;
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
  /** Sprint 2, аддитивно. */
  assistant: AssistantMetrics;
  rag: RagMetrics;
}

export interface AssistantMetrics {
  turns: number;
  failed: number;
  timeouts: number;
  loop_limit: number;
  avg_steps: number;
  n: number;
  clarifications: number;
  clarification_rate: number;
  tool_calls_total: number;
  tool_calls_succeeded: number;
  tool_calls_failed: number;
  tool_success_rate: number;
  pending_created: number;
  confirmed: number;
  cancelled: number;
  expired: number;
  failed_pending: number;
  confirm_rate: number;
  latency_ms: LatencyQuantiles;
  cost_usd: { llm: number; embeddings: number; total: number };
  tokens: { prompt: number; completion: number; total: number };
}

export interface RagMetrics {
  searches: number;
  search_empty: number;
  answers_total: number;
  answers_with_citations: number;
  not_found: number;
  invalid_citations: number;
  citation_rate: number;
  not_found_rate: number;
  invalid_citation_rate: number;
  documents_uploaded: number;
  documents_indexed: number;
  documents_failed: number;
  reindex_requests: number;
  index_latency_ms: LatencyQuantiles;
  embedding_tokens: number;
  cost_usd: { embeddings: number; llm: number; total: number };
}

/** Спека промпта: блоки строго в порядке приоритета слоёв. */
export const PROMPT_LAYER_ORDER = [
  'system',
  'invariants',
  'style',
  'profile',
  'design_code',
  'template',
  'mode',
  'request',
  'output',
] as const;
export type PromptLayerKind = (typeof PROMPT_LAYER_ORDER)[number];

// =====================================================================
// Sprint 2: помощник, pending actions, RAG, общий контракт цитат.
// =====================================================================

export const ASSISTANT_REPLY_SCHEMA = assistantReplySchema;
export const RAG_ANSWER_SCHEMA = ragAnswerSchema;

export interface AssistantReplyV1 {
  answer: string;
  needs_clarification: boolean;
  citation_chunk_ids: string[];
  no_answer_reason: null | 'not_found' | 'tool_error' | 'insufficient_data';
}

/** F-15: единый чат assistant+RAG; grounding вычисляет backend по фактам turn. */
export const ASSISTANT_GROUNDING_VALUES = ['documents', 'none'] as const;
export type AssistantGrounding = (typeof ASSISTANT_GROUNDING_VALUES)[number];

/** F-15: обязательная явная пометка ответа без опоры на документы. */
export const ASSISTANT_FALLBACK_MESSAGE =
  'В библиотеке не найдено; ответ без опоры на документы.';

export interface RagAnswerV1 {
  found: boolean;
  answer: string;
  citation_chunk_ids: string[];
}

/**
 * 8 tools S2 + 4 read-only поисковых инструмента media-RAG (ADR-025, D-1.2=A) = 12.
 * Прежние 8 tools/pending/confirm/safety сохраняются; история S2/S3 «ровно 8» не
 * переписывается, для новой версии действует этот allowlist.
 */
export const ASSISTANT_TOOL_NAMES = [
  'templates.find',
  'templates.filter',
  'templates.count',
  'jobs.count',
  'jobs.get',
  'knowledge.search',
  'jobs.create',
  'jobs.revise',
  'search_music',
  'search_video_memes',
  'search_photo_memes',
  'search_photo_images',
] as const;
export type AssistantToolName = (typeof ASSISTANT_TOOL_NAMES)[number];

/** Внутренние алиасы tool-вызовов; новых канонических имён не добавляет. */
export const ASSISTANT_TOOL_ALIASES: Readonly<Record<string, AssistantToolName>> = {
  'search-document': 'knowledge.search',
  search_document: 'knowledge.search',
  knowledge_search: 'knowledge.search',
};

export function canonicalAssistantToolName(name: string): string {
  return ASSISTANT_TOOL_ALIASES[name] ?? name;
}

export const ASSISTANT_WRITE_TOOL_NAMES = ['jobs.create', 'jobs.revise'] as const;
export type AssistantWriteToolName = (typeof ASSISTANT_WRITE_TOOL_NAMES)[number];

export function isAssistantWriteTool(name: string): name is AssistantWriteToolName {
  return (ASSISTANT_WRITE_TOOL_NAMES as readonly string[]).includes(name);
}

/** Поля, которые модель не может передать в аргументах инструмента. */
export const FORBIDDEN_TOOL_ARG_FIELDS = [
  'profile_id',
  'user_id',
  'role',
  'status',
  'cost',
  'model',
  'system_prompt',
] as const;

export const PENDING_ACTION_STATUSES = ['pending', 'confirmed', 'cancelled', 'expired', 'failed'] as const;
export type PendingActionStatus = (typeof PENDING_ACTION_STATUSES)[number];

/** Переходы state machine: только из pending; финальные статусы неизменяемы. */
export const PENDING_ACTION_TRANSITIONS: Record<PendingActionStatus, readonly PendingActionStatus[]> = {
  pending: ['confirmed', 'cancelled', 'expired', 'failed'],
  confirmed: [],
  cancelled: [],
  expired: [],
  failed: [],
};

export const RAG_DOCUMENT_STATUSES = ['uploaded', 'indexing', 'indexed', 'failed', 'archived'] as const;
export type RagDocumentStatus = (typeof RAG_DOCUMENT_STATUSES)[number];

export const RAG_VERSION_STATUSES = ['uploaded', 'indexing', 'indexed', 'failed'] as const;
export type RagVersionStatus = (typeof RAG_VERSION_STATUSES)[number];

export const RAG_INDEX_ERROR_CODES = [
  'RAG_EMBEDDING_ERROR',
  'RAG_EXTRACTION_FAILED',
  'RAG_NO_TEXT',
  'RAG_TIMEOUT',
  'RAG_EMBEDDING_DIMENSIONS_MISMATCH',
] as const;

export const RAG_SUPPORTED_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
] as const;

export const RAG_SUPPORTED_EXTENSIONS = ['.pdf', '.docx', '.txt'] as const;

/** Единый контракт цитаты/результата поиска: knowledge.search, RAG-чат, помощник. */
export interface Citation {
  document_id: string;
  document_title: string;
  document_version: string;
  chunk_id: string;
  page: number | null;
  char_start: number;
  char_end: number;
  text: string;
  score: number;
}

export type SearchResult = Citation;

export interface SearchResponse {
  found: boolean;
  results: SearchResult[];
}

export const ASSISTANT_NOT_FOUND_ANSWER = 'В библиотеке не найдено';

export const ASSISTANT_TOOL_ERROR_ANSWER =
  'Не удалось выполнить операцию: инструмент вернул ошибку. Попробуйте ещё раз позже.';

export const ASSISTANT_TOOL_ERROR_CODES = [
  'TOOL_VALIDATION_ERROR',
  'TOOL_NOT_FOUND',
  'TOOL_FORBIDDEN',
  'TOOL_CONFLICT',
  'TOOL_LIMIT_EXCEEDED',
  'TOOL_UNAVAILABLE',
  'TOOL_TIMEOUT',
  'TOOL_INTERNAL_ERROR',
  'NO_CHANGES',
] as const;
export type AssistantToolErrorCode = (typeof ASSISTANT_TOOL_ERROR_CODES)[number];

export interface AssistantToolError {
  code: AssistantToolErrorCode | string;
  message: string;
}

export type AssistantToolResult =
  | { ok: true; data: unknown }
  | { ok: false; error: AssistantToolError };

export interface TemplateSummary {
  id: string;
  title: string;
  description: string;
  category: string;
  style: string;
  duration_sec: number;
  scene_count: number;
  version: string;
}

const SETTINGS_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    temperature: { type: 'number', minimum: 0, maximum: 1 },
    humor: { type: 'integer', minimum: 1, maximum: 3 },
    harshness: { type: 'integer', minimum: 1, maximum: 3 },
    formality: { type: 'integer', minimum: 1, maximum: 3 },
  },
};

const FILTER_JSON_SCHEMA_PROPERTIES = {
  category: { type: 'string', minLength: 1, maxLength: 100 },
  style: { type: 'string', minLength: 1, maxLength: 100 },
  duration_min_sec: { type: 'integer', minimum: 1, maximum: 30 },
  duration_max_sec: { type: 'integer', minimum: 1, maximum: 30 },
};

const JOB_UPDATE_PROPERTIES = {
  template_id: { type: 'string', pattern: '^[0-9a-fA-F-]{36}$' },
  topic: { type: 'string', minLength: 1, maxLength: 2000 },
  audience: { type: 'string', maxLength: 1000 },
  link: { type: 'string', maxLength: 2000 },
  own_text: { type: 'string', maxLength: 4000 },
  settings: SETTINGS_JSON_SCHEMA,
};

/** ADR-025: единственный аргумент search-tools — непустой query; топ-5 фиксирован. */
export const MEDIA_SEARCH_QUERY_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['query'],
  properties: {
    query: { type: 'string', minLength: 1, maxLength: 500 },
  },
};

/**
 * Строгие JSON-схемы аргументов (additionalProperties:false). Проверяются на сервере
 * (Ajv) до выполнения инструмента; подсказка модели — только текст этих схем.
 */
export const ASSISTANT_TOOL_ARG_SCHEMAS: Record<AssistantToolName, Record<string, unknown>> = {
  'templates.find': {
    type: 'object',
    additionalProperties: false,
    required: ['query'],
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 200 },
      limit: { type: 'integer', minimum: 1, maximum: 5, default: 3 },
    },
  },
  'templates.filter': {
    type: 'object',
    additionalProperties: false,
    anyOf: [
      { required: ['category'] },
      { required: ['style'] },
      { required: ['duration_min_sec'] },
      { required: ['duration_max_sec'] },
    ],
    properties: {
      ...FILTER_JSON_SCHEMA_PROPERTIES,
      limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
    },
  },
  'templates.count': {
    type: 'object',
    additionalProperties: false,
    anyOf: [
      { required: ['category'] },
      { required: ['style'] },
      { required: ['duration_min_sec'] },
      { required: ['duration_max_sec'] },
    ],
    properties: { ...FILTER_JSON_SCHEMA_PROPERTIES },
  },
  'jobs.count': {
    type: 'object',
    additionalProperties: false,
    properties: {
      status: { enum: [...JOB_STATUSES] },
      template_id: { type: 'string', pattern: '^[0-9a-fA-F-]{36}$' },
      created_from: { type: 'string', minLength: 1, maxLength: 64 },
      created_to: { type: 'string', minLength: 1, maxLength: 64 },
    },
  },
  'jobs.get': {
    type: 'object',
    additionalProperties: false,
    required: ['job_id'],
    properties: { job_id: { type: 'string', pattern: '^[0-9a-fA-F-]{36}$' } },
  },
  'knowledge.search': {
    type: 'object',
    additionalProperties: false,
    required: ['query'],
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 500 },
      top_k: { type: 'integer', minimum: 1, maximum: 10, default: 5 },
      document_ids: {
        type: 'array',
        maxItems: 20,
        items: { type: 'string', pattern: '^[0-9a-fA-F-]{36}$' },
      },
    },
  },
  'jobs.create': {
    type: 'object',
    additionalProperties: false,
    required: ['template_id', 'topic'],
    properties: {
      template_id: { type: 'string', pattern: '^[0-9a-fA-F-]{36}$' },
      topic: { type: 'string', minLength: 1, maxLength: 2000 },
      audience: { type: 'string', maxLength: 1000 },
      link: { type: 'string', maxLength: 2000 },
      own_text: { type: 'string', maxLength: 4000 },
      settings: SETTINGS_JSON_SCHEMA,
    },
  },
  'jobs.revise': {
    type: 'object',
    additionalProperties: false,
    required: ['parent_job_id'],
    anyOf: [
      { required: ['template_id'] },
      { required: ['topic'] },
      { required: ['audience'] },
      { required: ['link'] },
      { required: ['own_text'] },
      { required: ['settings'] },
    ],
    properties: {
      parent_job_id: { type: 'string', pattern: '^[0-9a-fA-F-]{36}$' },
      ...JOB_UPDATE_PROPERTIES,
    },
  },
  // ADR-025: 4 read-only поисковых инструмента. Схема принимает только query:
  // profile_id/роль/top_k/пути/URL/команды отклоняются additionalProperties:false.
  search_music: MEDIA_SEARCH_QUERY_SCHEMA,
  search_video_memes: MEDIA_SEARCH_QUERY_SCHEMA,
  search_photo_memes: MEDIA_SEARCH_QUERY_SCHEMA,
  search_photo_images: MEDIA_SEARCH_QUERY_SCHEMA,
};

/** События Sprint 2 (аддитивно к JOB_EVENT_NAMES). */
export const ASSISTANT_EVENT_NAMES = [
  'assistant.turn.started',
  'assistant.llm.call',
  'tool.call.started',
  'tool.call.completed',
  'tool.call.failed',
  'assistant.pending_action.created',
  'assistant.pending_action.confirmed',
  'assistant.pending_action.cancelled',
  'assistant.pending_action.expired',
  'assistant.pending_action.failed',
  'assistant.clarification',
  'assistant.tool_error',
  'assistant.loop_limit',
  'assistant.turn.completed',
  'assistant.turn.failed',
  'assistant.citation.invalid',
] as const;
export type AssistantEventName = (typeof ASSISTANT_EVENT_NAMES)[number];

/** Media-RAG (ADR-025): события медиа-библиотеки/поиска (TZ §9). */
export const MEDIA_EVENT_NAMES = [
  'media.imported',
  'media.indexed',
  'media.reindexed',
  'media.failed',
  'media.search',
  'media.archived',
  'media.rights.updated',
] as const;
export type MediaEventName = (typeof MEDIA_EVENT_NAMES)[number];

export const RAG_EVENT_NAMES = [
  'rag.uploaded',
  'rag.version.uploaded',
  'rag.metadata.updated',
  'rag.rights.changed',
  'rag.archived',
  'rag.indexing.started',
  'rag.indexed',
  'rag.failed',
  'rag.retry.scheduled',
  'rag.reindex.requested',
  'rag.search',
  'rag.search.empty',
  'rag.chat.turn.completed',
  'rag.chat.turn.failed',
  'rag.chat.llm.call',
  'rag.embedding.call',
  'rag.answer.not_found',
  'rag.citation.invalid',
] as const;
export type RagEventName = (typeof RAG_EVENT_NAMES)[number];
