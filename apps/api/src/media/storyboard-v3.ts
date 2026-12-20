import Ajv2020, { type ErrorObject } from 'ajv/dist/2020';
import {
  COMPOSITION_TRANSITIONS,
  MEDIA_SLOT_KIND_TO_ASSET_KIND,
  STORYBOARD_V3_SCHEMA,
  findForbiddenCtaWordForms,
  type CompositionSlotRole,
  type CompositionType,
  type ScriptVariantContent,
  type StoryboardV3,
  type StoryboardV3Audio,
  type StoryboardV3Media,
  type StoryboardV3ModelAudio,
  type StoryboardV3ModelOutput,
  type StoryboardV3Scene,
  type StoryboardV3Text,
  type TemplateMediaScene,
  type TemplateSpec,
} from '@reels/contracts';
import type { MediaAssetRow } from '../database/schema';
import { findInvariantViolations } from '../ai/validation';

export interface StoryboardV3Issue {
  code: string;
  message: string;
  path?: string;
  scene_ordinal?: number;
  slot_id?: string;
  asset_id?: string;
}

export interface StoryboardV3Validation {
  ok: boolean;
  issues: StoryboardV3Issue[];
  storyboard?: StoryboardV3;
  warnings?: StoryboardV3['warnings'];
}

const EPS = 1e-6;
const TRIM_KEYS = new Set([
  'in_sec',
  'out_sec',
  'trim',
  'trim_start',
  'trim_end',
  'speed',
  'playback_rate',
  'rate',
  'start_offset',
  'trimmed',
]);

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateSchema = ajv.compile(STORYBOARD_V3_SCHEMA as object);

function schemaIssues(errors: ErrorObject[] | null | undefined): StoryboardV3Issue[] {
  return (errors ?? []).map((error) => ({
    code: 'STORYBOARD_INVALID',
    path: error.instancePath || error.schemaPath,
    message: error.message ?? 'нарушение JSON-схемы storyboard.v3',
  }));
}

function findTrimFields(value: unknown, path: string, found: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findTrimFields(item, `${path}/${index}`, found));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (TRIM_KEYS.has(key)) found.push(`${path}/${key}`.replace(/^\//, ''));
    findTrimFields(child, `${path}/${key}`, found);
  }
}

function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= EPS;
}

function totalOf(scenes: ReadonlyArray<{ duration_sec: number }>): number {
  return Math.round(scenes.reduce((sum, scene) => sum + scene.duration_sec, 0) * 1e6) / 1e6;
}

/**
 * Валидация storyboard.v3 (TZ §5.5, ADR-025). Модель возвращает только
 * scenes/audio; серверные поля и метаданные ассетов добавляет backend.
 * Проверяет: JSON-схему, asset_id только из выдачи текущего generation,
 * kind/активность/права/checksum/длительность, no-trim, тайминги/переходы,
 * сумму ≤30 и duration_range, аудио 0/1 и старт, текст строго из script,
 * CTA/safety/внешние URL. Никакой молчаливой подмены/обрезки.
 */
export function validateStoryboardV3(input: {
  raw: string;
  spec: TemplateSpec;
  script: ScriptVariantContent;
  allowedAssetIds: ReadonlySet<string>;
  assets: ReadonlyMap<string, MediaAssetRow>;
  jobId: string;
  templateId: string;
  templateVersion: string;
  compositionType: CompositionType;
}): StoryboardV3Validation {
  const issues: StoryboardV3Issue[] = [];
  const push = (issue: StoryboardV3Issue): void => {
    issues.push(issue);
  };

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.raw);
  } catch {
    return { ok: false, issues: [{ code: 'STORYBOARD_INVALID', path: '$', message: 'ответ не является валидным JSON' }] };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, issues: [{ code: 'STORYBOARD_INVALID', path: '$', message: 'ожидался JSON-объект' }] };
  }
  const trimFields: string[] = [];
  findTrimFields(parsed, '', trimFields);
  if (trimFields.length > 0) {
    return {
      ok: false,
      issues: [
        {
          code: 'STORYBOARD_VIDEO_TRIM_FORBIDDEN',
          path: trimFields[0],
          message: 'trim/in/out/скорость видео запрещены: видео используется целиком',
        },
      ],
    };
  }
  if (!validateSchema(parsed)) {
    return { ok: false, issues: schemaIssues(validateSchema.errors) };
  }
  const output = parsed as StoryboardV3ModelOutput;
  const spec = input.spec;
  const templateScenes = spec.scenes ?? [];
  const audioPolicy = spec.audio_policy;
  if (spec.storyboard_mode !== 'llm_tools' || !Array.isArray(spec.scenes) || spec.scenes.length === 0) {
    return {
      ok: false,
      issues: [{ code: 'TEMPLATE_STORYBOARD_MODE_UNSUPPORTED', message: 'Шаблон не поддерживает storyboard_mode=llm_tools' }],
    };
  }
  if (!spec.duration_range || !audioPolicy) {
    return {
      ok: false,
      issues: [{ code: 'TEMPLATE_INVALID', message: 'В шаблоне отсутствуют duration_range/audio_policy' }],
    };
  }

  const scriptTexts = new Map(input.script.slots.map((slot) => [slot.slot_id, slot.content]));
  const slotDefs = new Map(spec.slots.map((slot) => [slot.id, slot]));
  const assets = input.assets;

  const modelScenes = [...output.scenes];
  if (modelScenes.length !== templateScenes.length) {
    push({
      code: 'STORYBOARD_INVALID',
      message: `число сцен storyboard (${modelScenes.length}) не равно числу сцен шаблона (${templateScenes.length})`,
    });
  }
  const sceneByOrdinal = new Map<number, TemplateMediaScene>();
  for (const scene of templateScenes) sceneByOrdinal.set(scene.ordinal, scene);

  let previousEnd = 0;
  const usedAssetIds = new Set<string>();
  const snapshotScenes: StoryboardV3Scene[] = [];

  const resolveAsset = (
    assetId: string,
    slotId: string,
    sceneOrdinal: number,
    expectedKind: string,
    slotKind: string,
  ): MediaAssetRow | null => {
    if (!input.allowedAssetIds.has(assetId)) {
      push({
        code: 'STORYBOARD_ASSET_NOT_IN_RESULTS',
        message: 'asset_id не входит в результаты поиска этого generation',
        scene_ordinal: sceneOrdinal,
        slot_id: slotId,
        asset_id: assetId,
      });
      return null;
    }
    const asset = assets.get(assetId);
    if (!asset) {
      push({
        code: 'STORYBOARD_ASSET_NOT_IN_RESULTS',
        message: 'asset_id не найден среди результатов поиска',
        scene_ordinal: sceneOrdinal,
        slot_id: slotId,
        asset_id: assetId,
      });
      return null;
    }
    if (asset.status !== 'active') {
      push({
        code: 'MEDIA_ASSET_INACTIVE',
        message: `ассет не активен (${asset.status})`,
        scene_ordinal: sceneOrdinal,
        slot_id: slotId,
        asset_id: assetId,
      });
      return null;
    }
    if (!asset.rightsConfirmed && !asset.ownerRisk) {
      push({
        code: 'MEDIA_ASSET_RIGHTS_REQUIRED',
        message: 'у ассета нет подтверждённых прав или owner_risk',
        scene_ordinal: sceneOrdinal,
        slot_id: slotId,
        asset_id: assetId,
      });
      return null;
    }
    if (asset.toxicFlag || asset.nsfwFlag) {
      push({
        code: 'STORYBOARD_INVALID',
        message: 'ассет помечен toxic/NSFW и не допускается в storyboard',
        scene_ordinal: sceneOrdinal,
        slot_id: slotId,
        asset_id: assetId,
      });
      return null;
    }
    if (asset.kind !== expectedKind) {
      push({
        code: 'STORYBOARD_INVALID',
        message: `kind ассета ${asset.kind} не соответствует media-слоту (${slotKind})`,
        scene_ordinal: sceneOrdinal,
        slot_id: slotId,
        asset_id: assetId,
      });
      return null;
    }
    return asset;
  };

  const sortedModelScenes = [...modelScenes].sort((a, b) => a.ordinal - b.ordinal);
  for (const modelScene of sortedModelScenes) {
    const templateScene = sceneByOrdinal.get(modelScene.ordinal);
    if (!templateScene) {
      push({
        code: 'STORYBOARD_INVALID',
        message: `сцена ordinal=${modelScene.ordinal} отсутствует в шаблоне`,
        scene_ordinal: modelScene.ordinal,
      });
      continue;
    }
    const sceneOrdinal = modelScene.ordinal;
    if (!close(modelScene.start_sec, previousEnd)) {
      push({
        code: 'STORYBOARD_TIMING_INVALID',
        message: `start_sec сцены ${sceneOrdinal} не равен концу предыдущей сцены`,
        scene_ordinal: sceneOrdinal,
      });
    }
    if (!(modelScene.duration_sec > 0)) {
      push({
        code: 'STORYBOARD_TIMING_INVALID',
        message: 'duration_sec сцены должен быть больше 0',
        scene_ordinal: sceneOrdinal,
      });
    }
    const transition = modelScene.transition;
    const transitionOptions = templateScene.transition_options;
    if (!(COMPOSITION_TRANSITIONS as readonly string[]).includes(transition) || !transitionOptions.allowed.includes(transition)) {
      push({
        code: 'STORYBOARD_TIMING_INVALID',
        message: `переход ${transition} не разрешён шаблоном`,
        scene_ordinal: sceneOrdinal,
      });
    }
    if (
      !Number.isFinite(modelScene.transition_duration_sec) ||
      modelScene.transition_duration_sec < transitionOptions.duration_sec.min - EPS ||
      modelScene.transition_duration_sec > transitionOptions.duration_sec.max + EPS
    ) {
      push({
        code: 'STORYBOARD_TIMING_INVALID',
        message: 'длительность перехода вне диапазона шаблона',
        scene_ordinal: sceneOrdinal,
      });
    }
    // --- media
    const slotsById = new Map(templateScene.media_slots.map((slot) => [slot.slot_id, slot]));
    const counts = new Map<string, number>();
    const sceneAssetIds = new Set<string>();
    const media: StoryboardV3Media[] = [];
    let sceneVideoDuration: number | null = null;
    for (const mediaRef of modelScene.media) {
      const slot = slotsById.get(mediaRef.slot_id);
      if (!slot) {
        push({
          code: 'STORYBOARD_INVALID',
          message: `media-слот ${mediaRef.slot_id} отсутствует в сцене ${sceneOrdinal}`,
          scene_ordinal: sceneOrdinal,
          slot_id: mediaRef.slot_id,
          asset_id: mediaRef.asset_id,
        });
        continue;
      }
      counts.set(slot.slot_id, (counts.get(slot.slot_id) ?? 0) + 1);
      if (sceneAssetIds.has(mediaRef.asset_id)) {
        push({
          code: 'STORYBOARD_INVALID',
          message: 'дубль asset_id в одной сцене запрещён',
          scene_ordinal: sceneOrdinal,
          slot_id: slot.slot_id,
          asset_id: mediaRef.asset_id,
        });
        continue;
      }
      sceneAssetIds.add(mediaRef.asset_id);
      const expectedKind = MEDIA_SLOT_KIND_TO_ASSET_KIND[slot.kind];
      const asset = resolveAsset(mediaRef.asset_id, slot.slot_id, sceneOrdinal, expectedKind, slot.kind);
      if (!asset) continue;
      if (asset.kind === 'video_meme') {
        if (asset.durationSec === null || !Number.isFinite(Number(asset.durationSec)) || Number(asset.durationSec) <= 0) {
          push({
            code: 'MEDIA_ASSET_DURATION_REQUIRED',
            message: 'у видео-ассета не заполнена duration_sec',
            scene_ordinal: sceneOrdinal,
            slot_id: slot.slot_id,
            asset_id: asset.id,
          });
          continue;
        }
        const expectedDuration = Number(asset.durationSec);
        if (sceneVideoDuration === null) sceneVideoDuration = expectedDuration;
        if (!close(modelScene.duration_sec, expectedDuration)) {
          push({
            code: 'STORYBOARD_VIDEO_TRIM_FORBIDDEN',
            message: `длительность видео-сцены (${modelScene.duration_sec}) не равна duration_sec ассета (${expectedDuration}); trim запрещён`,
            scene_ordinal: sceneOrdinal,
            slot_id: slot.slot_id,
            asset_id: asset.id,
          });
        }
      }
      media.push({
        slot_id: slot.slot_id,
        asset_id: asset.id,
        kind: asset.kind,
        checksum: asset.checksum,
        duration_sec: asset.durationSec === null ? null : Number(asset.durationSec),
        title: asset.title,
        description: asset.description,
        source: asset.source,
        license: asset.license,
        attribution: asset.attribution,
        owner_risk: asset.ownerRisk,
        preview_url: `/v1/jobs/${input.jobId}/storyboard/assets/${asset.id}/file`,
      });
    }
    for (const slot of templateScene.media_slots) {
      const count = counts.get(slot.slot_id) ?? 0;
      if (count < slot.min_count || count > slot.max_count) {
        push({
          code: 'STORYBOARD_INVALID',
          message: `media-слот ${slot.slot_id}: ${count} ассет(ов), допустимо ${slot.min_count}..${slot.max_count}`,
          scene_ordinal: sceneOrdinal,
          slot_id: slot.slot_id,
        });
      }
    }
    if (templateScene.media_slots.length > 0 && media.length === 0 && templateScene.media_slots.some((s) => s.min_count > 0)) {
      push({
        code: 'STORYBOARD_INVALID',
        message: 'в сцене нет обязательных media-ассетов',
        scene_ordinal: sceneOrdinal,
      });
    }
    if (
      sceneVideoDuration === null &&
      templateScene.min_duration_sec !== undefined &&
      modelScene.duration_sec < templateScene.min_duration_sec - EPS
    ) {
      push({
        code: 'STORYBOARD_TIMING_INVALID',
        message: `длительность фото-сцены ${modelScene.duration_sec} меньше min_duration_sec ${templateScene.min_duration_sec}`,
        scene_ordinal: sceneOrdinal,
      });
    }
    if (input.compositionType === 'author_intro_memes') {
      for (const id of sceneAssetIds) {
        if (usedAssetIds.has(id)) {
          push({
            code: 'STORYBOARD_INVALID',
            message: 'author_intro_memes: клипы в разных слотах должны быть разными',
            scene_ordinal: sceneOrdinal,
            asset_id: id,
          });
        }
      }
    }
    for (const id of sceneAssetIds) usedAssetIds.add(id);

    // --- text
    const expectedTexts = new Map(templateScene.text.map((entry) => [entry.slot_id, entry.role]));
    const providedTexts = new Map<string, string>();
    for (const textRef of modelScene.text) {
      if (!expectedTexts.has(textRef.slot_id)) {
        push({
          code: 'STORYBOARD_TEXT_MISMATCH',
          message: `текстовый слот ${textRef.slot_id} отсутствует в сцене ${sceneOrdinal}`,
          scene_ordinal: sceneOrdinal,
          slot_id: textRef.slot_id,
        });
        continue;
      }
      if (providedTexts.has(textRef.slot_id)) {
        push({
          code: 'STORYBOARD_TEXT_MISMATCH',
          message: `текстовый слот ${textRef.slot_id} указан более одного раза`,
          scene_ordinal: sceneOrdinal,
          slot_id: textRef.slot_id,
        });
        continue;
      }
      providedTexts.set(textRef.slot_id, textRef.content);
      const expected = scriptTexts.get(textRef.slot_id);
      if (expected === undefined) {
        push({
          code: 'STORYBOARD_TEXT_MISMATCH',
          message: `слот ${textRef.slot_id} отсутствует в выбранном сценарии`,
          scene_ordinal: sceneOrdinal,
          slot_id: textRef.slot_id,
        });
        continue;
      }
      if (textRef.content !== expected) {
        push({
          code: 'STORYBOARD_TEXT_MISMATCH',
          message: `текст слота ${textRef.slot_id} должен совпадать с выбранным сценарием без переписывания`,
          scene_ordinal: sceneOrdinal,
          slot_id: textRef.slot_id,
        });
      }
      const def = slotDefs.get(textRef.slot_id);
      if (def?.maxChars !== undefined && textRef.content.length > def.maxChars) {
        push({
          code: 'TEXT_OVERFLOW',
          message: `текст слота ${textRef.slot_id} длиннее ${def.maxChars} символов`,
          scene_ordinal: sceneOrdinal,
          slot_id: textRef.slot_id,
        });
      }
      const invariants = findInvariantViolations([textRef.content]);
      if (invariants.length > 0) {
        push({
          code: 'STORYBOARD_INVALID',
          message: `нарушение safety/инвариантов: ${invariants.join(', ')}`,
          scene_ordinal: sceneOrdinal,
          slot_id: textRef.slot_id,
        });
      }
      if (findForbiddenCtaWordForms(textRef.content).length > 0) {
        push({
          code: 'STORYBOARD_INVALID',
          message: 'запрещённый CTA (сохрани/поделись)',
          scene_ordinal: sceneOrdinal,
          slot_id: textRef.slot_id,
        });
      }
      if (/https?:\/\//i.test(textRef.content) || /(?:^|\s)www\./i.test(textRef.content)) {
        push({
          code: 'STORYBOARD_INVALID',
          message: 'внешние URL в тексте storyboard запрещены',
          scene_ordinal: sceneOrdinal,
          slot_id: textRef.slot_id,
        });
      }
    }
    for (const slotId of expectedTexts.keys()) {
      if (!providedTexts.has(slotId)) {
        push({
          code: 'STORYBOARD_TEXT_MISMATCH',
          message: `не заполнен обязательный текстовый слот ${slotId}`,
          scene_ordinal: sceneOrdinal,
          slot_id: slotId,
        });
      }
    }
    const text: StoryboardV3Text[] = [...providedTexts.entries()]
      .map(([slotId, content]) => ({ slot_id: slotId, content, role: expectedTexts.get(slotId) as CompositionSlotRole }))
      .filter((entry) => entry.role !== undefined);

    previousEnd = modelScene.start_sec + modelScene.duration_sec;
    snapshotScenes.push({
      ordinal: sceneOrdinal,
      start_sec: modelScene.start_sec,
      duration_sec: modelScene.duration_sec,
      transition,
      transition_duration_sec: modelScene.transition_duration_sec,
      media,
      text,
    });
  }

  // --- audio
  let audio: StoryboardV3Audio | null = null;
  const modelAudio = output.audio ?? null;
  if (audioPolicy.allowed === false) {
    if (modelAudio !== null) {
      push({ code: 'STORYBOARD_AUDIO_INVALID', message: 'audio_policy.allowed=false: аудио-дорожка запрещена' });
    }
  } else if (modelAudio) {
    const asset = resolveAudio(modelAudio, input, push);
    if (asset) {
      const sceneStarts = [...modelScenes.map((scene) => scene.start_sec), 0];
      if (!sceneStarts.some((start) => close(modelAudio.start_sec, start))) {
        push({
          code: 'STORYBOARD_AUDIO_INVALID',
          message: 'start_sec аудио должен быть 0 или началом одной из сцен',
          asset_id: modelAudio.asset_id,
        });
      }
      audio = {
        slot_id: modelAudio.slot_id,
        asset_id: asset.id,
        start_sec: modelAudio.start_sec,
        checksum: asset.checksum,
        duration_sec: asset.durationSec === null ? null : Number(asset.durationSec),
        title: asset.title,
        description: asset.description,
        source: asset.source,
        license: asset.license,
        attribution: asset.attribution,
        owner_risk: asset.ownerRisk,
        preview_url: `/v1/jobs/${input.jobId}/storyboard/assets/${asset.id}/file`,
      };
    }
  }

  // --- total duration
  const totalDuration = totalOf(snapshotScenes);
  if (totalDuration > 30 + EPS) {
    push({ code: 'STORYBOARD_DURATION_EXCEEDED', message: 'сумма длительностей storyboard превышает 30 секунд' });
  }
  if (input.spec.duration_range) {
    if (totalDuration > input.spec.duration_range.max_sec + EPS) {
      push({
        code: 'STORYBOARD_DURATION_EXCEEDED',
        message: `сумма длительностей ${totalDuration}с превышает duration_range.max_sec ${input.spec.duration_range.max_sec}с`,
      });
    }
    if (totalDuration < input.spec.duration_range.min_sec - EPS) {
      push({
        code: 'STORYBOARD_TIMING_INVALID',
        message: `сумма длительностей ${totalDuration}с меньше duration_range.min_sec ${input.spec.duration_range.min_sec}с`,
      });
    }
  }
  if (snapshotScenes.length > 0) {
    const last = snapshotScenes[snapshotScenes.length - 1]!;
    if (!close(last.start_sec + last.duration_sec, totalDuration)) {
      push({ code: 'STORYBOARD_TIMING_INVALID', message: 'сцены не непрерывны' });
    }
  }

  if (issues.length > 0) return { ok: false, issues };

  const warnings: StoryboardV3['warnings'] = [];
  if (audio === null && audioPolicy.allowed) {
    warnings.push({
      code: 'AUDIO_FALLBACK',
      message: 'Озвучка не выбрана (search_music ниже порога/пусто или модель оставила audio=null) — ролик без озвучки',
    });
  }
  const storyboard: StoryboardV3 = {
    schema: 'storyboard.v3',
    template: { id: input.templateId, version: input.templateVersion, composition_type: input.compositionType },
    generated_by: 'llm_tools',
    timing_source: 'model',
    scenes: snapshotScenes,
    audio,
    total_duration_sec: totalDuration,
    status: 'ready',
    warnings,
  };
  return { ok: true, issues: [], storyboard, warnings };
}

function resolveAudio(
  modelAudio: StoryboardV3ModelAudio,
  input: {
    allowedAssetIds: ReadonlySet<string>;
    assets: ReadonlyMap<string, MediaAssetRow>;
  },
  push: (issue: StoryboardV3Issue) => void,
): MediaAssetRow | null {
  if (!input.allowedAssetIds.has(modelAudio.asset_id)) {
    push({
      code: 'STORYBOARD_ASSET_NOT_IN_RESULTS',
      message: 'asset_id аудио не входит в результаты search_music этого generation',
      asset_id: modelAudio.asset_id,
    });
    return null;
  }
  const asset = input.assets.get(modelAudio.asset_id);
  if (!asset) {
    push({
      code: 'STORYBOARD_ASSET_NOT_IN_RESULTS',
      message: 'audio asset_id не найден среди результатов поиска',
      asset_id: modelAudio.asset_id,
    });
    return null;
  }
  if (asset.kind !== 'music') {
    push({ code: 'STORYBOARD_AUDIO_INVALID', message: 'аудио должно быть из пула music', asset_id: asset.id });
    return null;
  }
  if (asset.status !== 'active') {
    push({ code: 'MEDIA_ASSET_INACTIVE', message: `аудио-ассет не активен (${asset.status})`, asset_id: asset.id });
    return null;
  }
  if (!asset.rightsConfirmed && !asset.ownerRisk) {
    push({ code: 'MEDIA_ASSET_RIGHTS_REQUIRED', message: 'у аудио-ассета нет прав/owner_risk', asset_id: asset.id });
    return null;
  }
  if (asset.toxicFlag || asset.nsfwFlag) {
    push({ code: 'STORYBOARD_AUDIO_INVALID', message: 'аудио-ассет помечен toxic/NSFW', asset_id: asset.id });
    return null;
  }
  return asset;
}
