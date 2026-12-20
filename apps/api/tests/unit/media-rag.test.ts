import test from 'node:test';
import assert from 'node:assert/strict';
import type { MediaAssetRow } from '../../src/database/schema';
import type { ScriptVariantContent, StoryboardV3ModelOutput } from '@reels/contracts';
import { validateTemplateSpec } from '../../src/media/template-spec';
import { validateStoryboardV3 } from '../../src/media/storyboard-v3';
import { buildRenderManifestV3, validateRenderManifestV3 } from '../../src/media/render-manifest';
import { SEED_MEDIA_RAG_TEMPLATES } from '../../src/seed/seed-data';

const PHOTO_1 = '11111111-1111-4111-8111-111111111101';
const PHOTO_2 = '11111111-1111-4111-8111-111111111102';
const PHOTO_3 = '11111111-1111-4111-8111-111111111103';
const MUSIC_1 = '11111111-1111-4111-8111-111111111104';

function asset(id: string, kind: MediaAssetRow['kind'], durationSec: number | null): MediaAssetRow {
  return {
    id,
    profileId: '00000000-0000-4000-8000-000000000001',
    kind,
    source: kind === 'music' ? 'music' : 'coco',
    sourceId: null,
    title: `asset-${id}`,
    description: 'description',
    language: kind === 'music' ? 'ru' : 'en',
    tags: [],
    storageKey: `media-library/test/${id}`,
    mime: kind === 'music' ? 'audio/mpeg' : 'image/jpeg',
    size: 100,
    checksum: 'a'.repeat(64),
    width: 10,
    height: 10,
    durationSec,
    license: 'CC',
    licenseUrl: null,
    rights: 'licensed',
    rightsBasis: 'test',
    rightsConfirmed: true,
    ownerRisk: false,
    ownerRiskBasis: '',
    ownerRiskBy: null,
    ownerRiskAt: null,
    attribution: 'test',
    toxicFlag: false,
    nsfwFlag: false,
    status: 'active',
    createdBy: '00000000-0000-4000-8000-000000000011',
    createdAt: new Date(),
    importedAt: new Date(),
    indexedAt: new Date(),
    lastError: null,
    idempotencyKey: null,
    requestHash: null,
  };
}

const template = SEED_MEDIA_RAG_TEMPLATES[0]!;
const spec = template.spec;
const script: ScriptVariantContent = {
  slots: [
    { slot_id: 'hook_text', content: 'Проси помощи' },
    { slot_id: 'quote_text', content: 'Поддержка рядом' },
    { slot_id: 'cta', content: 'Напиши мне' },
  ],
};

function modelOutput(duration = 3.5): StoryboardV3ModelOutput {
  const d = duration;
  return {
    scenes: [
      {
        ordinal: 1,
        start_sec: 0,
        duration_sec: d,
        transition: 'fade',
        transition_duration_sec: 0.3,
        media: [{ slot_id: 'photo_1', asset_id: PHOTO_1 }],
        text: [{ slot_id: 'hook_text', content: 'Проси помощи' }],
      },
      {
        ordinal: 2,
        start_sec: d,
        duration_sec: d,
        transition: 'fade',
        transition_duration_sec: 0.3,
        media: [{ slot_id: 'photo_2', asset_id: PHOTO_2 }],
        text: [{ slot_id: 'quote_text', content: 'Поддержка рядом' }],
      },
      {
        ordinal: 3,
        start_sec: d * 2,
        duration_sec: d,
        transition: 'fade',
        transition_duration_sec: 0.3,
        media: [{ slot_id: 'photo_3', asset_id: PHOTO_3 }],
        text: [{ slot_id: 'cta', content: 'Напиши мне' }],
      },
    ],
    audio: { slot_id: 'audio', asset_id: MUSIC_1, start_sec: 0 },
  };
}

function validate(output: StoryboardV3ModelOutput, overrides: { allowed?: string[]; assets?: MediaAssetRow[] } = {}) {
  const assets = new Map<string, MediaAssetRow>();
  for (const row of overrides.assets ?? [asset(PHOTO_1, 'photo', null), asset(PHOTO_2, 'photo', null), asset(PHOTO_3, 'photo', null), asset(MUSIC_1, 'music', 8)]) {
    assets.set(row.id, row);
  }
  const allowed = new Set(
    overrides.allowed ?? [PHOTO_1, PHOTO_2, PHOTO_3, MUSIC_1],
  );
  return validateStoryboardV3({
    raw: JSON.stringify(output),
    spec,
    script,
    allowedAssetIds: allowed,
    assets,
    jobId: '22222222-2222-4222-8222-222222222222',
    templateId: template.id,
    templateVersion: 'v1',
    compositionType: 'quote_card',
  });
}

test('media-rag: шаблон storyboard_mode=llm_tools валидируется; неполная схема отклоняется', () => {
  const ok = validateTemplateSpec({ ...spec, id: template.id }, { maxScenes: 6, maxDurationSec: 30 });
  assert.equal(ok.ok, true, JSON.stringify(ok.issues));
  const missing = validateTemplateSpec({ ...spec, audio_policy: undefined, scenes: undefined }, { maxScenes: 6, maxDurationSec: 30 });
  assert.equal(missing.ok, false);
});

test('media-rag: storyboard.v3 — валидный LLM-storyboard с media/таймингами/аудио', () => {
  const result = validate(modelOutput());
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.ok(result.storyboard);
  assert.equal(result.storyboard!.generated_by, 'llm_tools');
  assert.equal(result.storyboard!.timing_source, 'model');
  assert.equal(result.storyboard!.audio?.asset_id, MUSIC_1);
  assert.equal(result.storyboard!.total_duration_sec, 10.5);
  assert.ok(result.storyboard!.scenes[0]!.media[0]!.preview_url!.includes('/storyboard/assets/'));
  assert.equal(result.storyboard!.scenes[0]!.media[0]!.checksum, 'a'.repeat(64));
});

test('media-rag: storyboard.v3 отклоняет asset_id не из выдачи и чужие права/архив', () => {
  const notInResults = validate(modelOutput(), { allowed: [PHOTO_2, PHOTO_3, MUSIC_1] });
  assert.equal(notInResults.ok, false);
  assert.ok(notInResults.issues.some((issue) => issue.code === 'STORYBOARD_ASSET_NOT_IN_RESULTS'));

  const archived = validate(modelOutput(), {
    assets: [asset(PHOTO_1, 'photo', null), asset(PHOTO_2, 'photo', null), asset(PHOTO_3, 'photo', null), asset(MUSIC_1, 'music', 8)].map((row) =>
      row.id === PHOTO_1 ? { ...row, status: 'archived' } : row,
    ),
  });
  assert.equal(archived.ok, false);
  assert.ok(archived.issues.some((issue) => issue.code === 'MEDIA_ASSET_INACTIVE'));

  const noRights = validate(modelOutput(), {
    assets: [asset(PHOTO_1, 'photo', null), asset(PHOTO_2, 'photo', null), asset(PHOTO_3, 'photo', null), asset(MUSIC_1, 'music', 8)].map((row) =>
      row.id === PHOTO_2 ? { ...row, rightsConfirmed: false, ownerRisk: false } : row,
    ),
  });
  assert.equal(noRights.ok, false);
  assert.ok(noRights.issues.some((issue) => issue.code === 'MEDIA_ASSET_RIGHTS_REQUIRED'));
});

test('media-rag: storyboard.v3 запрещает trim, >30/duration_range и неверный старт аудио', () => {
  const trimmed = modelOutput() as unknown as { scenes: Array<Record<string, unknown>> };
  (trimmed.scenes[0]!.media as Array<Record<string, unknown>>)[0]!.in_sec = 1;
  const trimResult = validate(trimmed as unknown as StoryboardV3ModelOutput);
  assert.equal(trimResult.ok, false);
  assert.ok(trimResult.issues.some((issue) => issue.code === 'STORYBOARD_VIDEO_TRIM_FORBIDDEN'));

  const tooLong = modelOutput(9);
  const longResult = validate(tooLong);
  assert.equal(longResult.ok, false);
  assert.ok(longResult.issues.some((issue) => issue.code === 'STORYBOARD_DURATION_EXCEEDED'));

  const badAudio = modelOutput();
  badAudio.audio = { slot_id: 'audio', asset_id: MUSIC_1, start_sec: 1.7 };
  const audioResult = validate(badAudio);
  assert.equal(audioResult.ok, false);
  assert.ok(audioResult.issues.some((issue) => issue.code === 'STORYBOARD_AUDIO_INVALID'));
});

test('media-rag: все 4 seed-шаблона llm_tools дают валидные storyboard.v3 и RenderManifest v3', () => {
  const assetsByKind: Record<string, MediaAssetRow> = {
    photo: asset(PHOTO_1, 'photo', null),
    photo_meme: asset(PHOTO_2, 'photo_meme', null),
    video_meme: asset(PHOTO_3, 'video_meme', 3),
    music: asset(MUSIC_1, 'music', 8),
  };
  for (const seed of SEED_MEDIA_RAG_TEMPLATES) {
    const templateSpec = seed.spec;
    const testScript: ScriptVariantContent = {
      slots: templateSpec.slots.map((slot) => ({ slot_id: slot.id, content: 'Тест' })),
    };
    const allowed = new Set(Object.values(assetsByKind).map((row) => row.id));
    const assets = new Map(Object.values(assetsByKind).map((row) => [row.id, row]));
    let elapsed = 0;
    const scenes = [...(templateSpec.scenes ?? [])]
      .sort((a, b) => a.ordinal - b.ordinal)
      .map((scene) => {
        const media: Array<{ slot_id: string; asset_id: string }> = [];
        let hasVideo = false;
        for (const slot of scene.media_slots) {
          if (slot.min_count < 1) continue;
          const row = assetsByKind[slot.kind]!;
          media.push({ slot_id: slot.slot_id, asset_id: row.id });
          if (row.kind === 'video_meme') hasVideo = true;
        }
        const duration = hasVideo ? 3 : 4;
        const start = elapsed;
        elapsed += duration;
        return {
          ordinal: scene.ordinal,
          start_sec: start,
          duration_sec: duration,
          transition: 'fade',
          transition_duration_sec: 0.3,
          media,
          text: scene.text.map((text) => ({ slot_id: text.slot_id, content: 'Тест' })),
        };
      });
    // Для шаблонов с duration_range.max_sec < суммы уменьшаем фото-сцены.
    const maxTotal = Math.min(30, templateSpec.duration_range?.max_sec ?? 30);
    let total = scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
    if (total > maxTotal) {
      for (const scene of [...scenes].reverse()) {
        if (total <= maxTotal) break;
        const sceneHasVideo = scene.media.some((media) => assets.get(media.asset_id)?.kind === 'video_meme');
        if (sceneHasVideo) continue;
        const reducible = scene.duration_sec - (templateSpec.scenes?.find((s) => s.ordinal === scene.ordinal)?.min_duration_sec ?? 1);
        const delta = Math.min(Math.max(0, reducible), total - maxTotal);
        scene.duration_sec -= delta;
        total -= delta;
      }
    }
    // Пересчёт start_sec после возможной корректировки.
    let cursor = 0;
    for (const scene of scenes) {
      scene.start_sec = cursor;
      cursor += scene.duration_sec;
    }
    const result = validateStoryboardV3({
      raw: JSON.stringify({ scenes, audio: null }),
      spec: templateSpec,
      script: testScript,
      allowedAssetIds: allowed,
      assets,
      jobId: '22222222-2222-4222-8222-222222222222',
      templateId: seed.id,
      templateVersion: 'v1',
      compositionType: templateSpec.composition_type!,
    });
    assert.equal(result.ok, true, `${seed.id}: ${JSON.stringify(result.issues)}`);
    const manifest = buildRenderManifestV3({
      draftVersionId: '33333333-3333-4333-8333-333333333333',
      jobId: '22222222-2222-4222-8222-222222222222',
      spec: templateSpec,
      storyboard: result.storyboard!,
    });
    assert.equal(validateRenderManifestV3(manifest).ok, true, `${seed.id}: manifest v3`);
  }
});

test('media-rag: storyboard.v3 — текст строго из script, CTA/safety, no-trim в manifest v3', () => {
  const rewritten = modelOutput();
  rewritten.scenes[0]!.text[0]!.content = 'Переписанный текст';
  const textResult = validate(rewritten);
  assert.equal(textResult.ok, false);
  assert.ok(textResult.issues.some((issue) => issue.code === 'STORYBOARD_TEXT_MISMATCH'));

  const cta = modelOutput();
  cta.scenes[2]!.text[0]!.content = 'Сохрани и поделись';
  const ctaResult = validate(cta);
  assert.equal(ctaResult.ok, false);
  assert.ok(ctaResult.issues.some((issue) => issue.code === 'STORYBOARD_TEXT_MISMATCH'));

  const valid = validate(modelOutput());
  assert.equal(valid.ok, true);
  const manifest = buildRenderManifestV3({
    draftVersionId: '33333333-3333-4333-8333-333333333333',
    jobId: '22222222-2222-4222-8222-222222222222',
    spec,
    storyboard: valid.storyboard!,
  });
  const checked = validateRenderManifestV3(manifest);
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  assert.equal(manifest.schema_version, 'render-manifest.v3');
  assert.equal(manifest.timing_source, 'model');
  assert.equal(manifest.variants.with_music, true);
  for (const scene of manifest.scenes) {
    for (const media of scene.media) {
      assert.ok(!('in_sec' in media));
      assert.ok(!('out_sec' in media));
      assert.ok(!('speed' in media));
    }
  }
});
