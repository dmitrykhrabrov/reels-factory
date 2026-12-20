import test from 'node:test';
import assert from 'node:assert/strict';
import type { TemplateSpec } from '@reels/contracts';
import {
  FIX03D_TEMPLATE_DEFINITIONS,
  buildFix03dTemplateSpecs,
  loadFix03dSeedMedia,
} from '../../src/seed/fix03d-media';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';
import { validateCompositionVersion, type CompositionAssetMap } from '../../src/media/composition';

function assetMap(entries: ReturnType<typeof loadFix03dSeedMedia>['entries']): CompositionAssetMap {
  return new Map(
    entries.map((entry) => [
      entry.item.id,
      {
        kind: entry.item.kind,
        status: 'active' as const,
        rightsConfirmed: entry.item.rights_confirmed,
        ownerRisk: entry.item.owner_risk,
        checksum: entry.checksum,
        durationSec: entry.item.duration_sec,
      },
    ]),
  );
}

test('fix-03d F-10/F-11: курируемая выборка — 6 оттенков, фильтры, лицензии/атрибуция, owner_risk', () => {
  const { manifest, entries } = loadFix03dSeedMedia();
  assert.equal(entries.length, manifest.items.length);
  assert.ok(entries.length >= 20 && entries.length <= 50, 'выборка 20–50, без массового импорта');

  const moods = new Set(manifest.moods);
  assert.deepEqual([...moods].sort(), ['весёлые', 'грустные', 'жёсткие', 'милые', 'официальные', 'фамильярные']);
  for (const mood of moods) {
    assert.ok(
      manifest.items.some((item) => item.mood.includes(mood)),
      `оттенок ${mood} представлен хотя бы одним примером`,
    );
  }

  for (const item of manifest.items) {
    assert.ok(item.mood.length > 0, `${item.id}: mood задан вручную`);
    assert.ok(item.description.length > 0, `${item.id}: описание`);
    assert.ok(item.source.length > 0, `${item.id}: источник`);
    assert.ok(item.attribution.length > 0, `${item.id}: атрибуция/лицензия`);
    assert.ok(item.screening_notes.length > 0, `${item.id}: заметка проверки`);
    assert.equal(item.screened, true, `${item.id}: фильтр toxic/offensive/NSFW/лиц/ПД пройден`);
    assert.equal(item.toxicity, 'none');
    // owner_risk — исключение, а не подтверждение прав: одновременно с rights_confirmed=true не ставим.
    assert.equal(item.owner_risk && item.rights_confirmed, false, `${item.id}: owner_risk не подменяет права`);
  }

  const photos = manifest.items.filter((item) => item.kind === 'photo');
  const harshPhotos = photos.filter((item) => item.mood.includes('жёсткие'));
  assert.ok(harshPhotos.length >= 2, 'фото «жёсткие» — минимум 2 примера (F-10 curation)');
  const imageMemes = manifest.items.filter((item) => item.kind === 'meme' && item.mime.startsWith('image/'));
  const videoMemes = manifest.items.filter((item) => item.kind === 'meme' && item.mime.startsWith('video/'));
  const authorVideos = manifest.items.filter((item) => item.kind === 'author_video');
  assert.equal(photos.length, 12, 'COCO photo — выборочно');
  assert.equal(imageMemes.length, 12, 'Russian Meme Dataset — выборочно');
  assert.ok(videoMemes.length + authorVideos.length >= 10 && videoMemes.length + authorVideos.length <= 20, 'Telegram 10–20 клипов');
  assert.ok(authorVideos.length >= 1 && videoMemes.length >= 1, 'есть и author_video, и meme');
  for (const photo of photos) {
    assert.equal(photo.owner_risk, false);
    assert.equal(photo.rights_confirmed, true, 'COCO: лицензия/атрибуция -> права подтверждены');
    assert.match(photo.rights, /CC BY 2\.0/);
    assert.match(photo.attribution, /Flickr/);
  }
  for (const item of manifest.items.filter((i) => i.kind === 'meme' || i.kind === 'author_video')) {
    assert.equal(item.owner_risk, true, `${item.id}: F-11/F-10 owner_risk`);
    assert.equal(item.rights_confirmed, false, `${item.id}: права не подменяются подтверждением`);
    assert.ok(item.owner_risk_basis.length > 0, `${item.id}: основание owner_risk`);
  }

  const assignment = manifest.assignments.author_intro_memes;
  assert.notEqual(assignment.author_video, assignment.meme, 'два разных клипа');
  assert.equal(manifest.items.find((item) => item.id === assignment.author_video)?.kind, 'author_video');
  assert.equal(manifest.items.find((item) => item.id === assignment.meme)?.kind, 'meme');
});

test('fix-03d F-01 C: 3 новых активных типа + quote_card = 4 типа; композиции валидны с owner_risk', () => {
  const { manifest, entries } = loadFix03dSeedMedia();
  const specs = buildFix03dTemplateSpecs(entries, manifest);
  assert.deepEqual(
    specs.map((item) => item.definition.compositionType).sort(),
    ['author_intro_memes', 'meme_caption', 'photo_slideshow'],
  );
  assert.deepEqual(FIX03D_TEMPLATE_DEFINITIONS.map((item) => item.id).sort(), [
    SEED_TEMPLATE_IDS.photo_slideshow,
    SEED_TEMPLATE_IDS.meme_caption,
    SEED_TEMPLATE_IDS.author_intro_memes,
  ].sort());

  const assets = assetMap(entries);
  for (const { spec } of specs) {
    assert.equal(spec.status, 'active');
    assert.equal(spec.composition_type !== undefined, true);
    const issues = validateCompositionVersion(spec, assets);
    assert.deepEqual(issues, [], `${spec.id}: композиция валидна (owner_risk пропускает media-gate)`);
  }

  const authorSpec = specs.find((item) => item.definition.compositionType === 'author_intro_memes')!.spec;
  assert.equal(authorSpec.composition!.scenes[1]!.transition, 'cut', 'переход author_video → meme только cut');
  const authorAssets = new Set(
    authorSpec.composition!.scenes.flatMap((scene) => scene.media.map((ref) => ref.asset_id)),
  );
  assert.equal(authorAssets.size, 2, 'ровно два разных клипа');
});

test('fix-03d F-11: owner_risk — общее исключение; два author_video / не-cut отклоняются', () => {
  const { manifest, entries } = loadFix03dSeedMedia();
  const specs = buildFix03dTemplateSpecs(entries, manifest);
  const author = specs.find((item) => item.definition.compositionType === 'author_intro_memes')!.spec;
  const assets = assetMap(entries);

  // Без rights_confirmed и без owner_risk — TEMPLATE_MEDIA_RIGHTS_REQUIRED.
  const noRights = new Map(assets);
  const mediaId = author.composition!.scenes[0]!.media[0]!.asset_id;
  const original = noRights.get(mediaId)!;
  noRights.set(mediaId, { ...original, rightsConfirmed: false, ownerRisk: false });
  assert.ok(
    validateCompositionVersion(author, noRights).some((issue) => issue.code === 'TEMPLATE_MEDIA_RIGHTS_REQUIRED'),
  );

  // Второе авторское видео — ошибка F-11-2.
  const authorVideos = entries.filter((entry) => entry.item.kind === 'author_video');
  assert.ok(authorVideos.length >= 2);
  const twoAuthors: TemplateSpec = structuredClone(author);
  const second = authorVideos.find((entry) => entry.item.id !== mediaId)!;
  twoAuthors.composition!.scenes[0]!.media.push({
    ...twoAuthors.composition!.scenes[0]!.media[0]!,
    asset_id: second.item.id,
    checksum: second.checksum,
    order: 2,
  });
  assert.ok(
    validateCompositionVersion(twoAuthors, assets).some(
      (issue) => issue.code === 'TEMPLATE_MEDIA_UNSUPPORTED' && issue.message.includes('ровно один author_video'),
    ),
  );

  // Переход author_video → meme не cut — ошибка.
  const fade: TemplateSpec = structuredClone(author);
  fade.composition!.scenes[1]!.transition = 'fade';
  fade.composition!.scenes[1]!.transition_duration_sec = 0.3;
  assert.ok(
    validateCompositionVersion(fade, assets).some(
      (issue) => issue.code === 'TEMPLATE_INVALID' && issue.message.includes('должен быть cut'),
    ),
  );
});
