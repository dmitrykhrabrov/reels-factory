import path from 'node:path';
import {
  COMPOSITION_TYPE_MEDIA_RULES,
  DESIGN_CODE_V1,
  DESIGN_CODE_VERSION,
  DESIGN_CODE_V2_VERSION,
  DESIGN_CODE_V3_VERSION,
  DESIGN_CODE_V4_VERSION,
  KEN_BURNS_LIMITS,
  compositionRoleAllowlistFor,
  findUnsupportedGlyphs,
  getTextZoneSpec,
  isAllowedFont,
  isCompositionType,
  isDesignCodeVersion,
  isTransitionDurationValid,
  isValidHexColor,
  layoutText,
  type CompositionSlotRole,
  type CompositionTransition,
  type CompositionType,
  type DesignCodeVersion,
  type RenderManifestV2,
  type RenderManifestV2Scene,
  type RenderManifestV2Text,
  type TemplateMediaKind,
} from '@reels/contracts';
import {
  mediaSegmentTimeline,
  sceneDisplayWindow,
} from './layout';
import {
  CompositionPropsError,
  type RenderCompositionProps,
  type RenderMediaFileInput,
  type RenderMediaSegment,
  type RenderScene,
  type RenderTextSpec,
} from './types';

/**
 * Сборка типизированных props композиций из RenderManifest v2.
 * Только чистые проверки/вычисления: без сети, времени, случайности и БД.
 * Worker вызывает эту функцию после повторной валидации манифеста; ошибка
 * содержит код и сцену/слот/ассет, молчаливой обрезки/подмены нет.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.mkv']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

type PlainObject = Record<string, unknown>;

function isRecord(value: unknown): value is PlainObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(
  code: string,
  message: string,
  context: { sceneOrdinal?: number; slotId?: string; assetId?: string } = {},
): never {
  throw new CompositionPropsError(code, message, context.sceneOrdinal, context.slotId, context.assetId);
}

function r3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function resolveAlign(role: CompositionSlotRole): RenderTextSpec['align'] {
  return role === 'hook' || role === 'list' ? 'flex-start' : 'center';
}

/** Имя локального файла в public бандла: только UUID и безопасное расширение. */
export function mediaFileName(assetId: string, filePath: string): string {
  if (!UUID_RE.test(assetId)) {
    fail('MANIFEST_INVALID', 'asset_id медиа должен быть UUID');
  }
  const ext = path.extname(filePath).toLowerCase();
  if (!/^\.[a-z0-9]{1,5}$/.test(ext) || ext === '.') {
    fail('TEMPLATE_INVALID', `Недопустимое расширение медиа-файла: ${ext || 'нет'}`, { assetId });
  }
  return `media-${assetId}${ext}`;
}

export function mediaPublicSrc(assetId: string, filePath: string): string {
  return `media/${mediaFileName(assetId, filePath)}`;
}

function resolveMediaType(kind: TemplateMediaKind, filePath: string): 'image' | 'video' {
  const ext = path.extname(filePath).toLowerCase();
  if (kind === 'photo') return 'image';
  if (kind === 'author_video' || kind === 'video') return 'video';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  fail('TEMPLATE_INVALID', `Не удалось определить тип медиа по расширению: ${ext || 'нет'}`);
}

/** ADR-025: kind'ы media-библиотеки v3 → роли композиций v2 (без trim). */
function normalizeMediaKind(kind: string, compositionType: CompositionType): TemplateMediaKind {
  if (kind === 'video_meme') return compositionType === 'author_intro_memes' ? 'author_video' : 'video';
  if (kind === 'photo_meme') return 'meme';
  return kind as TemplateMediaKind;
}

function validateMediaRef(
  manifestMedia: RenderManifestV2Scene['media'][number],
  files: ReadonlyMap<string, RenderMediaFileInput>,
  sceneOrdinal: number,
  compositionType: CompositionType,
): RenderMediaFileInput {
  if (manifestMedia.mute !== true) {
    fail('TEMPLATE_AUDIO_UNSUPPORTED', `Сцена ${sceneOrdinal}: звук фиксированных медиа запрещён, mute должен быть true`, {
      sceneOrdinal,
      assetId: manifestMedia.asset_id,
    });
  }
  const file = files.get(manifestMedia.asset_id);
  if (!file) {
    fail('TEMPLATE_MEDIA_UNAVAILABLE', `Сцена ${sceneOrdinal}: локальный файл медиа ${manifestMedia.asset_id} не передан`, {
      sceneOrdinal,
      assetId: manifestMedia.asset_id,
    });
  }
  if (
    normalizeMediaKind(file.kind, compositionType) !== normalizeMediaKind(manifestMedia.kind, compositionType)
  ) {
    fail(
      'TEMPLATE_MEDIA_UNSUPPORTED',
      `Сцена ${sceneOrdinal}: kind медиа ${manifestMedia.asset_id} (${file.kind}) не совпадает с манифестом (${manifestMedia.kind})`,
      { sceneOrdinal, assetId: manifestMedia.asset_id },
    );
  }
  if (file.checksum !== manifestMedia.checksum) {
    fail('TEMPLATE_MEDIA_CHECKSUM_MISMATCH', `Сцена ${sceneOrdinal}: checksum медиа ${manifestMedia.asset_id} не совпадает с манифестом`, {
      sceneOrdinal,
      assetId: manifestMedia.asset_id,
    });
  }
  return file;
}

function buildMediaSegments(
  scene: RenderManifestV2Scene,
  sceneOrdinal: number,
  durationFrames: number,
  files: ReadonlyMap<string, RenderMediaFileInput>,
  compositionType: CompositionType,
  uniqueKinds: Set<TemplateMediaKind>,
): RenderMediaSegment[] {
  const sorted = [...scene.media].sort((a, b) => a.order - b.order);
  if (sorted.length > durationFrames) {
    fail(
      'TEMPLATE_INVALID',
      `Сцена ${sceneOrdinal}: длительность ${durationFrames} кадров меньше числа медиа-элементов ${sorted.length}`,
      { sceneOrdinal },
    );
  }
  const timeline = mediaSegmentTimeline(durationFrames, sorted.length);
  const segments: RenderMediaSegment[] = [];
  for (const [index, ref] of sorted.entries()) {
    const file = validateMediaRef(ref, files, sceneOrdinal, compositionType);
    const normalizedKind = normalizeMediaKind(ref.kind, compositionType);
    uniqueKinds.add(normalizedKind);
    const mediaType = resolveMediaType(normalizedKind, file.file_path);
    const sourceDurationSec = file.duration_sec;
    const inSec = ref.in_sec ?? null;
    const outSec = ref.out_sec ?? null;
    if (inSec !== null && (!Number.isFinite(inSec) || inSec < 0)) {
      fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}: in_sec медиа ${ref.asset_id} должен быть ≥ 0`, {
        sceneOrdinal,
        assetId: ref.asset_id,
      });
    }
    if (outSec !== null && (!Number.isFinite(outSec) || outSec <= 0)) {
      fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}: out_sec медиа ${ref.asset_id} должен быть > 0`, {
        sceneOrdinal,
        assetId: ref.asset_id,
      });
    }
    if (inSec !== null && outSec !== null && outSec <= inSec) {
      fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}: out_sec медиа ${ref.asset_id} должен быть больше in_sec`, {
        sceneOrdinal,
        assetId: ref.asset_id,
      });
    }
    if (mediaType === 'video') {
      if (typeof sourceDurationSec !== 'number' || !Number.isFinite(sourceDurationSec) || sourceDurationSec <= 0) {
        fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}: для видео ${ref.asset_id} неизвестна длительность`, {
          sceneOrdinal,
          assetId: ref.asset_id,
        });
      }
      if (inSec !== null && inSec >= sourceDurationSec - 1e-6) {
        fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}: in_sec медиа ${ref.asset_id} за пределами длительности`, {
          sceneOrdinal,
          assetId: ref.asset_id,
        });
      }
      if (outSec !== null && outSec > sourceDurationSec + 1e-6) {
        fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}: out_sec медиа ${ref.asset_id} больше длительности ассета`, {
          sceneOrdinal,
          assetId: ref.asset_id,
        });
      }
    }
    const sceneKenBurns = scene.ken_burns;
    if (sceneKenBurns) {
      const { scale_from: from, scale_to: to, pan_x: panX, pan_y: panY } = sceneKenBurns;
      if (
        typeof from !== 'number' ||
        typeof to !== 'number' ||
        from < KEN_BURNS_LIMITS.minScale ||
        to > KEN_BURNS_LIMITS.maxScale ||
        from > to ||
        (panX !== undefined && Math.abs(panX) > KEN_BURNS_LIMITS.maxPan) ||
        (panY !== undefined && Math.abs(panY) > KEN_BURNS_LIMITS.maxPan)
      ) {
        fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}: ken_burns вне допустимых пределов дизайн-кода`, { sceneOrdinal });
      }
    }
    const defaultKenBurns =
      compositionType === 'photo_slideshow' && mediaType === 'image'
        ? { scale_from: KEN_BURNS_LIMITS.minScale, scale_to: KEN_BURNS_LIMITS.maxScale }
        : null;
    const slot = timeline[index]!;
    segments.push({
      asset_id: ref.asset_id,
      kind: normalizedKind,
      media_type: mediaType,
      src: mediaPublicSrc(ref.asset_id, file.file_path),
      order: ref.order,
      start_frame: slot.start_frame,
      duration_frames: slot.duration_frames,
      fit: ref.fit,
      position: ref.position,
      in_sec: inSec,
      out_sec: outSec,
      source_duration_sec: typeof sourceDurationSec === 'number' && Number.isFinite(sourceDurationSec) ? sourceDurationSec : null,
      ken_burns: sceneKenBurns ? { ...sceneKenBurns } : defaultKenBurns,
    });
  }
  return segments;
}

function buildTexts(
  scene: RenderManifestV2Scene,
  sceneOrdinal: number,
  compositionType: CompositionType,
  manifest: RenderManifestV2,
  hasAuthorVideo: boolean,
  designCodeVersion: DesignCodeVersion,
): RenderTextSpec[] {
  const texts: RenderTextSpec[] = [];
  const allowedRoles = new Set<string>(compositionRoleAllowlistFor(compositionType, designCodeVersion));
  // main/quote и caption/source в v1 делят физические зоны; в v2 это отдельные
  // зоны (source/caption — B, list — своя зона). Два слота в одной физической
  // зоне сцены перекрылись бы (TZ §2.1: зоны не пересекаются).
  const occupiedZones = new Map<string, string>();
  for (const text of scene.text as RenderManifestV2Text[]) {
    if (!allowedRoles.has(text.role)) {
      fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: роль ${text.role} недопустима в ${designCodeVersion}`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    const textZone = getTextZoneSpec(text.role, designCodeVersion, compositionType);
    if (!textZone) {
      fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: роль ${text.role} недоступна в ${designCodeVersion}`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    const physicalZone =
      designCodeVersion === DESIGN_CODE_V2_VERSION ||
      designCodeVersion === DESIGN_CODE_V3_VERSION ||
      designCodeVersion === DESIGN_CODE_V4_VERSION
        ? textZone.zone
        : text.role === 'quote'
          ? 'main'
          : text.role === 'source'
            ? 'caption'
            : text.role;
    const occupiedBy = occupiedZones.get(physicalZone);
    if (occupiedBy) {
      fail(
        'TEMPLATE_INVALID',
        `Сцена ${sceneOrdinal}: слоты ${occupiedBy} и ${text.slot_id} используют одну текстовую зону ${physicalZone}`,
        { sceneOrdinal, slotId: text.slot_id },
      );
    }
    occupiedZones.set(physicalZone, text.slot_id);
    // TZ §2.2/§3.4: на авторском видео текст не перекрывает лицо — только верхние/
    // нижние зоны; центральные роли main/quote/list запрещены на сцене с author_video.
    if (
      compositionType === 'author_intro_memes' &&
      hasAuthorVideo &&
      (text.role === 'main' || text.role === 'quote' || text.role === 'list')
    ) {
      fail(
        'TEMPLATE_INVALID',
        `Сцена ${sceneOrdinal}, слот ${text.slot_id}: текст роли ${text.role} перекрывает центральную область авторского видео`,
        { sceneOrdinal, slotId: text.slot_id },
      );
    }
    if (typeof text.content !== 'string' || text.content.trim().length === 0) {
      fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: пустой текст`, { sceneOrdinal, slotId: text.slot_id });
    }
    if (!isValidHexColor(text.color)) {
      fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: некорректный цвет текста`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    const layout = text.layout;
    if (!isRecord(layout)) {
      fail('MANIFEST_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: нет раскладки`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    const zone = textZone;
    const maxLines = Math.max(1, Math.min(zone.maxLines, Number(text.max_lines) || zone.maxLines));
    if (!isAllowedFont(layout.font_family) || !manifest.fonts.includes(layout.font_family)) {
      fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: шрифт вне allowlist`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    if (
      typeof layout.font_size_px !== 'number' ||
      layout.font_size_px < zone.fontSizeLowerBoundPx ||
      layout.font_size_px > zone.fontSizeMaxPx
    ) {
      fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: размер шрифта вне диапазона роли`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    if (
      typeof layout.font_weight !== 'number' ||
      typeof layout.line_height !== 'number' ||
      typeof layout.block_height_px !== 'number' ||
      !Number.isFinite(layout.block_height_px)
    ) {
      fail('MANIFEST_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: нет метрик раскладки`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    if (layout.fits !== true) {
      fail('TEXT_OVERFLOW', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: текст не помещается в зону`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    if (!Array.isArray(layout.lines) || layout.lines.some((line) => typeof line !== 'string')) {
      fail('MANIFEST_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: нет строк раскладки`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    if (layout.lines.length === 0 || layout.lines.length > maxLines) {
      fail('TEXT_OVERFLOW', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: строк больше max_lines`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    if (layout.block_height_px > zone.height + 0.001) {
      fail('TEXT_OVERFLOW', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: высота текста больше зоны`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    const unsupported = findUnsupportedGlyphs(text.content);
    if (unsupported.length > 0) {
      fail('TEMPLATE_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: символы без глифов в шрифте`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    // Повторная нормативная проверка вместимости той же версии, что и в API.
    const recomputed = layoutText({
      text: text.content,
      role: text.role,
      fontFamily: layout.font_family,
      fontWeight: layout.font_weight,
      maxLines,
      plate: scene.background.type === 'media',
      designCodeVersion,
      compositionType,
    });
    if (!recomputed.fits || recomputed.unsupportedGlyphs.length > 0) {
      fail(
        recomputed.unsupportedGlyphs.length > 0 ? 'TEMPLATE_INVALID' : 'TEXT_OVERFLOW',
        `Сцена ${sceneOrdinal}, слот ${text.slot_id}: текст не помещается в зону ${text.role} (${designCodeVersion})`,
        { sceneOrdinal, slotId: text.slot_id },
      );
    }
    if (text.role === 'list' && !recomputed.list) {
      fail('MANIFEST_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: нет list-раскладки`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    if (text.role !== 'list' && layout.list !== undefined) {
      fail('MANIFEST_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: list-раскладка только для роли list`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    const plate = text.plate;
    if (scene.background.type === 'media' && plate === null) {
      fail('MANIFEST_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: для медиа-фона нужна подложка/скрим`, {
        sceneOrdinal,
        slotId: text.slot_id,
      });
    }
    if (plate !== null) {
      if (!isRecord(plate) || !isValidHexColor(plate.color) || typeof plate.opacity !== 'number' || plate.opacity < 0 || plate.opacity > 1) {
        fail('MANIFEST_INVALID', `Сцена ${sceneOrdinal}, слот ${text.slot_id}: некорректная подложка`, {
          sceneOrdinal,
          slotId: text.slot_id,
        });
      }
    }
    texts.push({
      slot_id: text.slot_id,
      role: text.role,
      content: text.content,
      max_lines: maxLines,
      color: text.color,
      plate: plate ? { color: plate.color, opacity: plate.opacity } : null,
      font_family: layout.font_family,
      font_weight: layout.font_weight,
      font_size_px: layout.font_size_px,
      line_height: layout.line_height,
      block_height_px: layout.block_height_px,
      lines: [...layout.lines],
      list: recomputed.list
        ? recomputed.list.items.map((item) => ({ marker: item.marker, lines: [...item.lines] }))
        : null,
      hanging_indent_px: recomputed.list?.hangingIndentPx ?? 0,
      zone: { x: zone.x, y: zone.y, width: zone.width, height: zone.height },
      align: resolveAlign(text.role),
      plate_padding_px: DESIGN_CODE_V1.platePaddingPx,
    });
  }
  return texts;
}

/** Проверяет выбранный тип/версию и собирает props. */
export function buildCompositionProps(
  manifest: RenderManifestV2,
  mediaFiles: readonly RenderMediaFileInput[],
): RenderCompositionProps {
  if (
    !isRecord(manifest) ||
    (manifest.schema_version !== 'render-manifest.v2' && manifest.schema_version !== 'render-manifest.v3')
  ) {
    fail('MANIFEST_INVALID', 'Ожидается RenderManifest v2/v3');
  }
  if (manifest.engine !== 'remotion') {
    fail('MANIFEST_INVALID', 'Движок манифеста должен быть remotion');
  }
  if (!isCompositionType(manifest.composition_type)) {
    fail('COMPOSITION_UNSUPPORTED', `Неизвестный composition_type: ${String(manifest.composition_type)}`);
  }
  const compositionType: CompositionType = manifest.composition_type;
  const designCodeVersion: DesignCodeVersion = isDesignCodeVersion(manifest.design_code_version)
    ? manifest.design_code_version
    : DESIGN_CODE_VERSION;
  if (!isDesignCodeVersion(manifest.design_code_version)) {
    fail('MANIFEST_INVALID', 'design_code_version должен быть design-code.v1, design-code.v2, design-code.v3 или design-code.v4');
  }
  if (designCodeVersion === DESIGN_CODE_V2_VERSION && compositionType !== 'quote_card') {
    fail('COMPOSITION_UNSUPPORTED', `design-code.v2 — только для quote_card (получено ${compositionType})`);
  }
  const output = manifest.output;
  if (
    !isRecord(output) ||
    output.width !== 1080 ||
    output.height !== 1920 ||
    output.fps !== 30 ||
    output.aspect_ratio !== '9:16' ||
    output.video_codec !== 'h264' ||
    output.max_duration_sec !== 30
  ) {
    fail('MANIFEST_INVALID', 'output должен быть 9:16 1080×1920 30 fps H.264 ≤30с');
  }
  const fps = 30;
  const safeZones = manifest.safe_zones;
  if (
    !isRecord(safeZones) ||
    safeZones.top_px !== DESIGN_CODE_V1.safeZones.top ||
    safeZones.bottom_px !== DESIGN_CODE_V1.safeZones.bottom ||
    safeZones.side_px !== DESIGN_CODE_V1.safeZones.side
  ) {
    fail('MANIFEST_INVALID', 'safe_zones не соответствуют дизайн-коду (250/350/60)');
  }
  if (!Array.isArray(manifest.fonts) || manifest.fonts.length < 1 || manifest.fonts.length > DESIGN_CODE_V1.maxFontsPerVideo) {
    fail('TEMPLATE_INVALID', `fonts: 1–${DESIGN_CODE_V1.maxFontsPerVideo}`);
  }
  for (const font of manifest.fonts) {
    if (typeof font !== 'string' || !isAllowedFont(font)) {
      fail('TEMPLATE_INVALID', `Шрифт вне allowlist: ${String(font)}`);
    }
  }
  if (
    !Array.isArray(manifest.color_palette) ||
    manifest.color_palette.length < DESIGN_CODE_V1.paletteMinColors ||
    manifest.color_palette.length > DESIGN_CODE_V1.paletteMaxColors ||
    manifest.color_palette.some((color) => !isValidHexColor(color))
  ) {
    fail('TEMPLATE_INVALID', `color_palette: ${DESIGN_CODE_V1.paletteMinColors}–${DESIGN_CODE_V1.paletteMaxColors} цветов #RRGGBB`);
  }
  if (!Array.isArray(manifest.scenes) || manifest.scenes.length < DESIGN_CODE_V1.minScenes || manifest.scenes.length > DESIGN_CODE_V1.maxScenes) {
    fail('MANIFEST_INVALID', `Сцен должно быть ${DESIGN_CODE_V1.minScenes}–${DESIGN_CODE_V1.maxScenes}`);
  }
  if (!isRecord(manifest.template) || typeof manifest.template.scene_count !== 'number' || typeof manifest.template.duration_sec !== 'number') {
    fail('MANIFEST_INVALID', 'template.scene_count/duration_sec обязательны');
  }
  if (manifest.template.scene_count !== manifest.scenes.length) {
    fail('MANIFEST_INVALID', 'template.scene_count не совпадает с числом сцен');
  }

  const files = new Map<string, RenderMediaFileInput>();
  for (const file of mediaFiles) {
    if (!isRecord(file) || typeof file.asset_id !== 'string' || !UUID_RE.test(file.asset_id)) {
      fail('MANIFEST_INVALID', 'Медиа-файл без корректного asset_id');
    }
    if (files.has(file.asset_id)) {
      fail('MANIFEST_INVALID', `Дубль локального файла медиа ${file.asset_id}`);
    }
    if (typeof file.file_path !== 'string' || file.file_path.length === 0) {
      fail('TEMPLATE_MEDIA_UNAVAILABLE', `Не передан локальный файл медиа ${file.asset_id}`, { assetId: file.asset_id });
    }
    if (typeof file.checksum !== 'string' || !/^[0-9a-f]{64}$/.test(file.checksum)) {
      fail('MANIFEST_INVALID', `Некорректный checksum медиа ${file.asset_id}`);
    }
    files.set(file.asset_id, file);
  }

  const uniqueKinds = new Set<TemplateMediaKind>();
  const uniqueAssetIds = new Set<string>();
  const scenes: RenderScene[] = [];
  let elapsedSec = 0;
  let previousEndFrame: number | null = null;

  for (const [index, scene] of manifest.scenes.entries()) {
    const ordinal = index + 1;
    if (!isRecord(scene) || scene.ordinal !== ordinal) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: ordinal должен идти подряд 1..N`, { sceneOrdinal: ordinal });
    }
    if (typeof scene.start_sec !== 'number' || Math.abs(scene.start_sec - r3(elapsedSec)) > 0.0011) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: start_sec не согласован с таймингами`, { sceneOrdinal: ordinal });
    }
    if (typeof scene.duration_sec !== 'number' || !Number.isFinite(scene.duration_sec) || scene.duration_sec <= 0) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: duration_sec должен быть > 0`, { sceneOrdinal: ordinal });
    }
    const startFrame = Math.round(scene.start_sec * fps);
    const endFrame = Math.round((scene.start_sec + scene.duration_sec) * fps);
    const durationFrames = endFrame - startFrame;
    if (durationFrames <= 0) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: длительность меньше кадра`, { sceneOrdinal: ordinal });
    }
    if (previousEndFrame !== null && startFrame !== previousEndFrame) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: тайминги не непрерывны`, { sceneOrdinal: ordinal });
    }
    if (typeof scene.transition !== 'string' || !isTransitionDurationValid(scene.transition as CompositionTransition, Number(scene.transition_duration_sec))) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: недопустимый переход/длительность`, { sceneOrdinal: ordinal });
    }
    const transition = scene.transition as CompositionTransition;
    const transitionFrames = Math.max(0, Math.round(Number(scene.transition_duration_sec) * fps));
    if (transition === 'cut' && transitionFrames !== 0) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: cut должен иметь длительность 0`, { sceneOrdinal: ordinal });
    }
    if (!isRecord(scene.background) || (scene.background.type !== 'color' && scene.background.type !== 'media')) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: background только color|media`, { sceneOrdinal: ordinal });
    }
    if (scene.background.type === 'color' && !isValidHexColor(scene.background.color)) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: background.color не #RRGGBB`, { sceneOrdinal: ordinal });
    }
    if (!Array.isArray(scene.media)) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: media должен быть массивом`, { sceneOrdinal: ordinal });
    }
    const mediaSegments = buildMediaSegments(scene, ordinal, durationFrames, files, compositionType, uniqueKinds);
    for (const segment of mediaSegments) uniqueAssetIds.add(segment.asset_id);
    if (scene.background.type === 'media' && mediaSegments.length === 0) {
      fail('TEMPLATE_MEDIA_REQUIRED', `Сцена ${ordinal}: background=media без медиа`, { sceneOrdinal: ordinal });
    }
    if (!Array.isArray(scene.text)) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: text должен быть массивом`, { sceneOrdinal: ordinal });
    }
    const hasAuthorVideo = mediaSegments.some((segment) => segment.kind === 'author_video');
    const texts = buildTexts(scene, ordinal, compositionType, manifest, hasAuthorVideo, designCodeVersion);
    if (mediaSegments.length === 0 && compositionType !== 'quote_card' && !texts.some((text) => text.role === 'cta')) {
      fail('TEMPLATE_MEDIA_REQUIRED', `Сцена ${ordinal}: для ${compositionType} нужен медиа-ассет (цветной фон допустим только у CTA-сцены)`, {
        sceneOrdinal: ordinal,
      });
    }
    scenes.push({
      ordinal,
      start_frame: startFrame,
      duration_frames: durationFrames,
      display_frames: durationFrames,
      transition,
      transition_duration_frames: transitionFrames,
      enter_transition: 'cut',
      enter_transition_duration_frames: 0,
      background:
        scene.background.type === 'color'
          ? { type: 'color', color: scene.background.color }
          : { type: 'media' },
      media: mediaSegments,
      texts,
    });
    elapsedSec += scene.duration_sec;
    previousEndFrame = endFrame;
  }

  const totalFrames = previousEndFrame ?? 0;
  if (totalFrames <= 0 || totalFrames > DESIGN_CODE_V1.maxDurationSec * fps) {
    fail('MANIFEST_INVALID', `Длительность вне 1–${DESIGN_CODE_V1.maxDurationSec}с`);
  }
  if (Math.abs(totalFrames / fps - manifest.template.duration_sec) > 0.0011) {
    fail('MANIFEST_INVALID', 'template.duration_sec не согласован со сценами');
  }

  for (const [index, scene] of scenes.entries()) {
    const next = scenes[index + 1] ?? null;
    const window = sceneDisplayWindow({
      startFrame: scene.start_frame,
      durationFrames: scene.duration_frames,
      isFirst: index === 0,
      transition: scene.transition,
      transitionFrames: scene.transition_duration_frames,
      nextStartFrame: next ? next.start_frame : null,
      nextTransition: next ? next.transition : 'cut',
      nextTransitionFrames: next ? next.transition_duration_frames : 0,
      totalFrames,
    });
    scene.display_frames = window.displayFrames;
    scene.enter_transition = window.enterTransition;
    scene.enter_transition_duration_frames = window.enterTransitionFrames;
    // Пока следующая сцена входит (fade/slide/wipe/zoom), предыдущая остаётся
    // под ней. Последний медиа-сегмент держится всё окно показа, иначе на
    // переходе был бы виден только фон сцены без её фото/видео.
    const extraFrames = scene.display_frames - scene.duration_frames;
    if (extraFrames > 0 && scene.media.length > 0) {
      scene.media[scene.media.length - 1]!.duration_frames += extraFrames;
    }
  }

  const mediaRule = COMPOSITION_TYPE_MEDIA_RULES[compositionType];
  if (uniqueAssetIds.size < mediaRule.minUniqueAssets || uniqueAssetIds.size > mediaRule.maxUniqueAssets) {
    fail(
      uniqueAssetIds.size < mediaRule.minUniqueAssets ? 'TEMPLATE_MEDIA_REQUIRED' : 'TEMPLATE_INVALID',
      `Для ${compositionType} нужно ${mediaRule.minUniqueAssets}–${mediaRule.maxUniqueAssets} уникальных медиа (сейчас ${uniqueAssetIds.size})`,
    );
  }
  if (mediaRule.requiresAuthorVideo && !uniqueKinds.has('author_video')) {
    fail('TEMPLATE_MEDIA_REQUIRED', `Для ${compositionType} нужно авторское видео (author_video)`);
  }
  if (mediaRule.requiresMeme && !uniqueKinds.has('meme')) {
    fail('TEMPLATE_MEDIA_REQUIRED', `Для ${compositionType} нужен хотя бы один мем (meme)`);
  }
  if (uniqueKinds.size > 0 && [...uniqueKinds].some((kind) => !mediaRule.allowedKinds.includes(kind))) {
    fail('TEMPLATE_MEDIA_UNSUPPORTED', `Медиа kind=${[...uniqueKinds].join(',')} недопустим для ${compositionType}`);
  }

  return {
    render_props_version: 'remotion-props.v1',
    composition_type: compositionType,
    composition_id: compositionType,
    width: 1080,
    height: 1920,
    fps: 30,
    duration_in_frames: totalFrames,
    scenes,
    design_code_version: designCodeVersion,
    fonts: [...manifest.fonts],
    palette: [...manifest.color_palette],
    safe_zones: { top_px: safeZones.top_px, bottom_px: safeZones.bottom_px, side_px: safeZones.side_px },
    plate_padding_px: DESIGN_CODE_V1.platePaddingPx,
    checksum: manifest.checksum,
  };
}
