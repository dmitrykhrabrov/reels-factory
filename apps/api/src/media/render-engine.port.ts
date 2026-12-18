import type { RenderManifestV2, TemplateMediaKind } from '@reels/contracts';

/**
 * Контракт Remotion-движка (Sprint 3.5) для отдельного разработчика рендера.
 *
 * API/контракт уже фиксирует:
 *  - RenderManifest v2 (`render-manifest.v2`) собирается только кодом;
 *  - `renderEngineForManifest`/`validateRenderManifestV2` определены в
 *    `render-manifest.ts`;
 *  - worker проверяет manifest до очереди (API) и повторно (здесь);
 *  - медиа скачиваются из приватного S3 по asset_id, checksum сверяется;
 *  - движок рендерит video-only, музыка/мукс — существующий ffmpeg-путь S3.
 *
 * Реализация порта — `RemotionRendererService` (`remotion-renderer.service.ts`)
 * поверх пакета `@reels/remotion` (фиксированный бандл + Chrome Headless Shell +
 * шрифты из env `REMOTION_*`). Интерфейс не меняет контракт манифеста/API.
 */
export interface RemotionMediaInput {
  asset_id: string;
  kind: TemplateMediaKind;
  checksum: string;
  /** Локальный файл, скачанный worker-ом из приватного S3 и проверенный по SHA-256. */
  file_path: string;
  /**
   * Длительность исходного видео (template_media.duration_sec). Нужна движку для
   * in_sec/out_sec и детерминированного циклического повтора; для фото — null.
   * S3.5: поле добавлено к порту (в исходном интерфейсе его не было).
   */
  duration_sec: number | null;
}

export interface RemotionRenderInput {
  manifest: RenderManifestV2;
  /** Медиа-файлы сцен; соответствие asset_id → локальный файл. */
  media: RemotionMediaInput[];
  /** Каталог временных файлов конкретного запуска (очищает worker). */
  work_dir: string;
  /** Путь итогового video-only MP4 (без музыки). */
  output_file: string;
  timeout_ms: number;
  trace_id: string;
}

export interface RemotionRenderResult {
  /** Фактический video-only файл; worker проверяет ffprobe и кодирует/муксит музыку. */
  video_file: string;
}

/** Порт Remotion-рендера: одна фиксированная композиция на тип из манифеста. */
export interface RemotionRendererPort {
  readonly engine: 'remotion';
  render(input: RemotionRenderInput): Promise<RemotionRenderResult>;
}

export const REMOTION_RENDERER = Symbol('REMOTION_RENDERER');
