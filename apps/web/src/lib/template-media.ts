import type { TemplateMediaDto } from '@reels/api-client';
import { api } from './api';

/**
 * Помощники owner-медиа-библиотеки Sprint 3.5. DTO и запросы — только из
 * generated @reels/api-client; storage_key/публичных URL в UI нет.
 */

export interface TemplateMediaUploadInput {
  file: File;
  kind: TemplateMediaDto['kind'];
  rights: string;
  rights_basis: string;
  rights_confirmed: boolean;
}

/** FormData для POST /v1/template-media (multipart). */
export function buildTemplateMediaUploadForm(input: TemplateMediaUploadInput): FormData {
  const form = new FormData();
  form.append('file', input.file);
  form.append('kind', input.kind);
  form.append('rights', input.rights);
  form.append('rights_basis', input.rights_basis);
  // Передаём всегда: false — это осознанно неподтверждённые права,
  // их можно подтвердить позже через PATCH.
  form.append('rights_confirmed', input.rights_confirmed ? 'true' : 'false');
  return form;
}

export function templateMediaUploadSignature(input: {
  kind: string;
  rights: string;
  rights_basis: string;
  rights_confirmed: boolean;
  file: { name: string; size: number; lastModified: number } | null;
}): string {
  return JSON.stringify(input);
}

/**
 * Загружает полный список медиа (все kind/status) для owner-редактора версии.
 * API отдаёт cursor/limit; страницы читаются до конца, с предохранителем.
 */
export async function fetchAllTemplateMedia(): Promise<TemplateMediaDto[]> {
  const items: TemplateMediaDto[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const response = await api.listTemplateMedia({
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    items.push(...response.items);
    const next = response.next_cursor;
    if (next === null || next.length === 0) break;
    cursor = next;
  }
  return items;
}

/** `accept` для file input по выбранному kind (сервер всё равно проверяет MIME). */
export function templateMediaAccept(kind: TemplateMediaDto['kind']): string {
  if (kind === 'photo') return 'image/jpeg,image/png,image/webp';
  if (kind === 'video' || kind === 'author_video') return 'video/mp4,video/webm';
  return 'image/jpeg,image/png,image/webp,video/mp4,video/webm';
}

export function templateMediaIsVideo(media: Pick<TemplateMediaDto, 'kind' | 'mime'>): boolean {
  return media.mime.toLowerCase().startsWith('video/') || media.kind === 'video' || media.kind === 'author_video';
}

export function extensionForMime(mime: string): string {
  const normalized = mime.toLowerCase();
  if (normalized.includes('jpeg') || normalized.includes('jpg')) return '.jpg';
  if (normalized.includes('png')) return '.png';
  if (normalized.includes('webp')) return '.webp';
  if (normalized.includes('webm')) return '.webm';
  if (normalized.includes('mp4')) return '.mp4';
  return '.bin';
}

export function safeFileName(value: string): string {
  const cleaned = value.replace(/[\\/:*?"<>|]/g, '_').trim();
  return cleaned.length > 0 ? cleaned : 'media';
}
