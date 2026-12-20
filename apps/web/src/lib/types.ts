import type {
  AssistantChatResponseDto,
  AssistantThreadHistoryDto,
  CitationDto,
  JobListResponseDto,
  JobResponseDto,
  JobStyleMetadataDto,
  ProfileResponseDto,
  StyleAnswersDto,
  StyleProfilePutDto,
  StyleProfileResponseDto,
  StyleProfileVersionDto,
  StyleVariantsDto,
  RagDocumentDto,
  RagDocumentVersionDto,
  TemplateDto,
  UserDto,
} from '@reels/api-client';

/** Типы ниже выводятся из сгенерированного клиента; собственных DTO в приложении нет. */
export type Profile = ProfileResponseDto;
export type Template = TemplateDto;
export type Job = JobResponseDto;
export type JobSummary = JobListResponseDto['items'][number];
export type ScaleDefinition = Profile['scales'][number];
export type ScaleKey = ScaleDefinition['key'];
export type Settings = Profile['defaults'];

// Sprint 2: типы выводятся из тех же сгенерированных DTO.
export type UserRole = UserDto['role'];
export type AssistantMessage = AssistantThreadHistoryDto['messages'][number];
export type AssistantToolCall = AssistantChatResponseDto['tool_calls'][number];
export type AssistantPendingAction = AssistantChatResponseDto['pending_actions'][number];
export type AssistantUsage = AssistantChatResponseDto['usage'];
export type AssistantReply = AssistantChatResponseDto['reply'];
export type RagDocument = RagDocumentDto;
export type RagDocumentVersion = RagDocumentVersionDto;
export type RagDocumentStatus = RagDocumentDto['status'];
export type Citation = CitationDto;

// F-16: per-user стилевой профиль (4 шкалы, анкета/варианты/версии).
export type StyleProfile = StyleProfileResponseDto;
export type StyleProfileVersion = StyleProfileVersionDto;
export type StyleAnswers = StyleAnswersDto;
export type StyleVariants = StyleVariantsDto;
export type StyleProfilePut = StyleProfilePutDto;
export type JobStyleMetadata = JobStyleMetadataDto;
