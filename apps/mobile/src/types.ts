import type {
  JobListResponseDto,
  JobResponseDto,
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
