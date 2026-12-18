import { createHash } from 'node:crypto';
import type { ScriptV1, StoryboardV1, TemplateSpec } from '@reels/contracts';
import { canonicalJson } from '../common/idempotency';

export const RENDER_MANIFEST_SCHEMA_VERSION = 'render-manifest.v1';

export interface RenderManifestMusic {
  track_id: string;
  storage_key: string;
  checksum: string;
  title: string;
  duration_sec: number | null;
}

export interface RenderManifestScene {
  ordinal: number;
  start_sec: number;
  duration_sec: number;
  text: string;
  visual_kind: string;
  visual_note: string;
  background_color: string;
}

export interface RenderManifest {
  schema_version: string;
  draft_version_id: string;
  job_id: string;
  template: {
    id: string;
    version: string;
    title: string;
    category: string;
    scene_count: number;
    duration_sec: number;
  };
  output: {
    aspect_ratio: '9:16';
    width: 1080;
    height: 1920;
    fps: 30;
    max_duration_sec: 30;
    video_codec: 'h264';
  };
  safe_zones: { top_px: number; bottom_px: number; side_px: number };
  fonts: string[];
  color_palette: string[];
  scenes: RenderManifestScene[];
  music: RenderManifestMusic | null;
  variants: { without_music: true; with_music: boolean };
  allowed_operations: ['color_background', 'drawtext', 'concat', 'h264', 'aac_music'];
  checksum: string;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Собирает неизменяемый RenderManifest кодом (не моделью/пользователем):
 * никаких произвольных ffmpeg-команд, путей и фильтров — только allowlist.
 */
export function buildRenderManifest(input: {
  draftVersionId: string;
  jobId: string;
  spec: TemplateSpec;
  storyboard: StoryboardV1;
  script: ScriptV1 | null;
  music: RenderManifestMusic | null;
}): RenderManifest {
  const { spec, storyboard } = input;
  const scenes = storyboard.scenes.map((scene, index) => {
    const slotTexts = storyboard.slots
      .filter((slot) => slot.scene_ordinal === scene.ordinal && slot.content.trim().length > 0)
      .map((slot) => slot.content.trim());
    const scriptScene = input.script?.scenes.find((s) => s.ordinal === scene.ordinal);
    const text = slotTexts.length > 0 ? slotTexts.join('\n') : (scriptScene?.text ?? '');
    const palette = spec.colorPalette.length > 0 ? spec.colorPalette : ['#111111', '#ffffff'];
    return {
      ordinal: scene.ordinal,
      start_sec: round3(scene.start_sec),
      duration_sec: round3(scene.duration_sec),
      text,
      visual_kind: scene.visual_kind,
      visual_note: scene.visual_note,
      background_color: palette[index % palette.length] ?? '#111111',
    };
  });
  const base: Omit<RenderManifest, 'checksum'> = {
    schema_version: RENDER_MANIFEST_SCHEMA_VERSION,
    draft_version_id: input.draftVersionId,
    job_id: input.jobId,
    template: {
      id: spec.id,
      version: spec.version,
      title: spec.title,
      category: spec.category,
      scene_count: spec.sceneCount,
      duration_sec: spec.durationSec,
    },
    output: {
      aspect_ratio: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      max_duration_sec: 30,
      video_codec: 'h264',
    },
    safe_zones: { top_px: 250, bottom_px: 350, side_px: 60 },
    fonts: spec.fonts.slice(0, 2),
    color_palette: spec.colorPalette.slice(0, 8),
    scenes,
    music: input.music,
    variants: { without_music: true, with_music: input.music !== null },
    allowed_operations: ['color_background', 'drawtext', 'concat', 'h264', 'aac_music'],
  };
  const checksum = createHash('sha256').update(canonicalJson(base)).digest('hex');
  return { ...base, checksum };
}

export function manifestTotalDurationSec(manifest: RenderManifest): number {
  return manifest.scenes.reduce((sum, scene) => sum + Number(scene.duration_sec || 0), 0);
}

export function assertManifestSafe(manifest: RenderManifest): string[] {
  const issues: string[] = [];
  if (manifest.output.width !== 1080 || manifest.output.height !== 1920) issues.push('разрешение не 1080x1920');
  if (manifest.output.fps !== 30) issues.push('fps не 30');
  if (manifest.output.aspect_ratio !== '9:16') issues.push('соотношение не 9:16');
  if (manifest.scenes.length < 3 || manifest.scenes.length > 6) issues.push('число сцен вне 3–6');
  const total = manifestTotalDurationSec(manifest);
  if (total <= 0 || total > 30.001) issues.push('длительность вне 1–30 секунд');
  for (const scene of manifest.scenes) {
    if (scene.duration_sec <= 0) issues.push(`сцена ${scene.ordinal}: неположительная длительность`);
  }
  return issues;
}

/** Проверка ffprobe-результата против manifest (частичный/битый файл не становится ready). */
export function validateProbedOutput(
  manifest: RenderManifest,
  probe: {
    width: number | null;
    height: number | null;
    fps: number | null;
    videoCodec: string | null;
    hasAudio: boolean;
    durationSec: number | null;
  },
  variant: 'with_music' | 'without_music',
): string[] {
  const issues: string[] = [];
  if (probe.width !== 1080) issues.push(`ширина ${probe.width} != 1080`);
  if (probe.height !== 1920) issues.push(`высота ${probe.height} != 1920`);
  if (probe.fps === null || Math.abs(probe.fps - 30) > 0.05) issues.push(`fps ${probe.fps} != 30`);
  if (probe.videoCodec !== 'h264') issues.push(`видеокодек ${probe.videoCodec} != h264`);
  if (probe.durationSec === null || probe.durationSec <= 0 || probe.durationSec > 30.5) {
    issues.push(`длительность ${probe.durationSec} вне 1–30с`);
  }
  const total = manifestTotalDurationSec(manifest);
  if (probe.durationSec !== null && Math.abs(probe.durationSec - total) > 1.5) {
    issues.push(`длительность ${probe.durationSec} не совпадает с manifest ${total}`);
  }
  if (variant === 'with_music' && !probe.hasAudio) issues.push('with_music: нет аудиодорожки');
  if (variant === 'without_music' && probe.hasAudio) issues.push('without_music: неожиданная аудиодорожка');
  return issues;
}
