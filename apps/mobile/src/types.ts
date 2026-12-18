import type {
  AssistantChatResponseDto,
  AssistantThreadHistoryDto,
  CitationDto,
  DraftDto,
  DraftVersionDto,
  JobListResponseDto,
  JobResponseDto,
  MusicTrackDto,
  ProfileResponseDto,
  TemplateDto,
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
export type AssistantMessage = AssistantThreadHistoryDto['messages'][number];
export type AssistantToolCall = AssistantChatResponseDto['tool_calls'][number];
export type AssistantPendingAction = AssistantChatResponseDto['pending_actions'][number];
export type AssistantUsage = AssistantChatResponseDto['usage'];
export type Citation = CitationDto;

// Sprint 3: медиа-контур — типы из того же generated client.
export type Draft = DraftDto;
export type DraftVersion = DraftVersionDto;
export type MusicTrack = MusicTrackDto;
export type DraftStatus = DraftVersionDto['status'];
