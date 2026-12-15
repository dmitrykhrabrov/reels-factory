import type { JobRow } from '../database/schema';

/**
 * Метаданные снимка, которые дублируются в payload каждого события job:
 * версии промптов, шаблон, настройки и модель. Так требования FR-S1-13
 * выполняются для всех событий, не раскрывая полный промпт/ответ.
 */
export function jobMeta(job: JobRow): Record<string, unknown> {
  return {
    template_id: job.templateId,
    template_version: job.templateVersion,
    prompt_versions: job.promptVersions,
    settings: job.settings,
    model: job.model,
  };
}

export function withJobMeta(job: JobRow, extra?: Record<string, unknown>): Record<string, unknown> {
  return { ...jobMeta(job), ...(extra ?? {}) };
}
