import type {
  DraftDto,
  DraftVersionDto,
  MusicTrackDto,
  RenderRequestDto,
  TemplateDto,
} from '@reels/api-client';

/**
 * Подписи и небольшие помощники для медиа-контура S3.
 * DTO не дублируются: все поля берутся из generated @reels/api-client.
 */

const TEMPLATE_STATUS_LABELS: Record<string, string> = {
  draft: 'Черновик',
  active: 'Активен',
  archived: 'В архиве',
};

export function templateStatusLabel(status: string): string {
  return TEMPLATE_STATUS_LABELS[status] ?? status;
}

const TEMPLATE_CATEGORY_LABELS: Record<string, string> = {
  quote: 'Цитата',
  listicle: 'Список',
  meme: 'Мем',
  author_face: 'Автор в кадре',
  myth_fact: 'Миф и факт',
  before_after: 'До и после',
  news: 'Новость',
  tutorial: 'Совет',
};

export function templateCategoryLabel(category: string): string {
  return TEMPLATE_CATEGORY_LABELS[category] ?? category;
}

const SLOT_KIND_LABELS: Record<string, string> = {
  text: 'текст',
  image: 'изображение',
  video: 'видео',
  logo: 'логотип',
  audio: 'аудио',
};

export function slotKindLabel(kind: string): string {
  return SLOT_KIND_LABELS[kind] ?? kind;
}

const DRAFT_STATUS_LABELS: Record<string, string> = {
  pending: 'Ожидает рендера',
  rendering: 'Рендерится',
  ready: 'Готов',
  failed: 'Ошибка рендера',
  approved: 'Одобрен',
  rejected: 'Отклонён',
};

export function draftStatusLabel(status: string): string {
  return DRAFT_STATUS_LABELS[status] ?? status;
}

const MUSIC_STATUS_LABELS: Record<string, string> = {
  active: 'Активен',
  archived: 'В архиве',
};

export function musicStatusLabel(status: string): string {
  return MUSIC_STATUS_LABELS[status] ?? status;
}

const RIGHTS_LABELS: Record<string, string> = {
  own: 'собственные',
  licensed: 'лицензированные',
  user_provided: 'предоставлены пользователем',
};

export function rightsLabel(value: string): string {
  return RIGHTS_LABELS[value] ?? value;
}

export function variantLabel(variant: string): string {
  if (variant === 'with_music') return 'с музыкой';
  if (variant === 'without_music') return 'без музыки';
  return variant;
}

export function formatDurationSec(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value} с`;
}

export function formatDimensions(width: number | null, height: number | null): string {
  if (width === null || height === null) return '—';
  return `${width}×${height}`;
}

export function fileAvailableLabel(available: boolean): string {
  return available ? 'файл создан' : 'файла нет';
}

export function draftHasActiveVersions(drafts: DraftDto[]): boolean {
  return drafts.some((draft) =>
    draft.versions.some((version) => version.status === 'pending' || version.status === 'rendering'),
  );
}

export function versionHasFiles(version: DraftVersionDto): boolean {
  return version.without_music.available || version.with_music.available;
}

/** Составной ключ шаблона: id|version, чтобы различать версии одного шаблона. */
export function templateKey(id: string, version: string): string {
  return `${id}|${version}`;
}

export function parseTemplateKey(key: string): { id: string; version: string } | null {
  const separator = key.indexOf('|');
  if (separator <= 0 || separator === key.length - 1) return null;
  const id = key.slice(0, separator);
  const version = key.slice(separator + 1);
  if (id.length === 0 || version.length === 0) return null;
  return { id, version };
}

export interface TemplateOption {
  key: string;
  id: string;
  version: string;
  title: string;
  category: string | null;
  durationSec: number | null;
  sceneCount: number | null;
  isFallback: boolean;
}

export interface TemplateOptionSource {
  id: string;
  version: string;
  title: string;
  category?: string | null;
  durationSec?: number | null;
  sceneCount?: number | null;
}

/**
 * Собирает варианты выбора шаблона из активных шаблонов и резервного
 * (шаблон job / шаблон текущей версии), которого может не быть среди активных.
 */
export function buildTemplateOptions(
  templates: TemplateDto[],
  fallback?: TemplateOptionSource | null,
): TemplateOption[] {
  const options: TemplateOption[] = [];
  const seen = new Set<string>();
  for (const template of templates) {
    const key = templateKey(template.id, template.version);
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({
      key,
      id: template.id,
      version: template.version,
      title: template.title,
      category: template.category,
      durationSec: template.duration_sec,
      sceneCount: template.scene_count,
      isFallback: false,
    });
  }
  if (fallback) {
    const key = templateKey(fallback.id, fallback.version);
    if (!seen.has(key)) {
      options.push({
        key,
        id: fallback.id,
        version: fallback.version,
        title: fallback.title,
        category: fallback.category ?? null,
        durationSec: fallback.durationSec ?? null,
        sceneCount: fallback.sceneCount ?? null,
        isFallback: true,
      });
    }
  }
  return options;
}

export interface RenderRequestInput {
  templateId?: string;
  templateVersion?: string;
  musicTrackId?: string | null;
}

/** Собирает тело запроса рендера; DTO берётся из generated @reels/api-client. */
export function buildRenderRequest(input: RenderRequestInput): RenderRequestDto {
  const body: RenderRequestDto = {};
  if (input.templateId) body.template_id = input.templateId;
  if (input.templateVersion) body.template_version = input.templateVersion;
  if (input.musicTrackId) body.music_track_id = input.musicTrackId;
  return body;
}

export interface MusicUploadInput {
  file: Blob;
  title: string;
  artist?: string;
  mood?: string;
  rights: string;
  rights_basis: string;
  rights_confirmed: boolean;
}

/** FormData для POST /v1/music-tracks (multipart). */
export function buildMusicUploadForm(input: MusicUploadInput): FormData {
  const form = new FormData();
  form.append('file', input.file);
  form.append('title', input.title);
  if (input.artist && input.artist.trim().length > 0) form.append('artist', input.artist.trim());
  if (input.mood && input.mood.trim().length > 0) form.append('mood', input.mood.trim());
  form.append('rights', input.rights);
  form.append('rights_basis', input.rights_basis);
  if (input.rights_confirmed) form.append('rights_confirmed', 'true');
  return form;
}

export function musicTrackOptionLabel(track: MusicTrackDto): string {
  const parts = [track.title];
  if (track.artist) parts.push(track.artist);
  if (track.duration_sec !== null) parts.push(`${track.duration_sec} с`);
  parts.push(musicStatusLabel(track.status));
  return parts.join(' · ');
}

export function musicUploadSignature(input: {
  title: string;
  artist: string;
  mood: string;
  rights: string;
  rights_basis: string;
  rights_confirmed: boolean;
  file: { name: string; size: number; lastModified: number } | null;
}): string {
  return JSON.stringify(input);
}
