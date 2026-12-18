import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPOSITION_TYPES } from '@reels/contracts';
import { REMOTION_COMPOSITION_IDS, REMOTION_COMPOSITION_ID_PATTERN, remotionCompositionId } from '../../src/composition-id';
import { COMPOSITION_DEFINITIONS } from '../../src/compositions/registry';
import { calculateCompositionMetadata } from '../../src/compositions/metadata';
import { quoteCardManifest } from '../support/fixtures';
import { buildCompositionProps } from '../../src/props';

test('зарегистрированы ровно 4 фиксированные композиции по одной на тип', () => {
  assert.deepEqual(
    COMPOSITION_DEFINITIONS.map((definition) => definition.type),
    [...COMPOSITION_TYPES],
  );
  assert.deepEqual(
    COMPOSITION_DEFINITIONS.map((definition) => definition.id),
    ['photo-slideshow', 'meme-caption', 'author-intro-memes', 'quote-card'],
  );
  assert.equal(new Set(COMPOSITION_DEFINITIONS.map((definition) => definition.id)).size, 4);
  for (const definition of COMPOSITION_DEFINITIONS) {
    assert.equal(typeof definition.component, 'function');
    // Remotion принимает id только a-z/A-Z/0-9/CJK/'-'; '_' из composition_type недопустим.
    assert.match(definition.id, REMOTION_COMPOSITION_ID_PATTERN);
    assert.ok(!definition.id.includes('_'));
    assert.equal(definition.id, REMOTION_COMPOSITION_IDS[definition.type]);
    assert.equal(definition.defaultProps.composition_type, definition.type);
    assert.equal(definition.defaultProps.composition_id, definition.type);
    assert.equal(definition.defaultProps.width, 1080);
    assert.equal(definition.defaultProps.height, 1920);
    assert.equal(definition.defaultProps.fps, 30);
    assert.equal(definition.defaultProps.duration_in_frames, 90);
    assert.equal(definition.defaultProps.scenes.length, 3);
  }
  assert.deepEqual(REMOTION_COMPOSITION_IDS, {
    photo_slideshow: 'photo-slideshow',
    meme_caption: 'meme-caption',
    author_intro_memes: 'author-intro-memes',
    quote_card: 'quote-card',
  });
});

test('выбор Remotion id по composition_type: только a-z/A-Z/0-9 и "-"', () => {
  for (const type of COMPOSITION_TYPES) {
    const id = remotionCompositionId(type);
    assert.match(id, REMOTION_COMPOSITION_ID_PATTERN);
    assert.ok(!id.includes('_'), `Remotion id для ${type} не должен содержать '_'`);
    assert.equal(id, REMOTION_COMPOSITION_IDS[type]);
  }
  assert.equal(remotionCompositionId('photo_slideshow'), 'photo-slideshow');
  assert.equal(remotionCompositionId('meme_caption'), 'meme-caption');
  assert.equal(remotionCompositionId('author_intro_memes'), 'author-intro-memes');
  assert.equal(remotionCompositionId('quote_card'), 'quote-card');
});

test('calculateMetadata: валидный Remotion id, длительность/формат, проверка суммы сцен', async () => {
  const { manifest } = quoteCardManifest();
  const props = buildCompositionProps(manifest, []);
  const metadata = await calculateCompositionMetadata({
    props,
    defaultProps: props,
    abortSignal: new AbortController().signal,
    compositionId: 'quote-card',
    isRendering: true,
  });
  assert.deepEqual(metadata, { durationInFrames: 120, fps: 30, width: 1080, height: 1920 });

  await assert.rejects(
    async () =>
      calculateCompositionMetadata({
        props,
        defaultProps: props,
        abortSignal: new AbortController().signal,
        compositionId: 'meme-caption',
        isRendering: true,
      }),
    /не соответствуют/,
  );

  // Старый underscore-id (composition_type) Remotion не примет — metadata его отклоняет.
  await assert.rejects(
    async () =>
      calculateCompositionMetadata({
        props,
        defaultProps: props,
        abortSignal: new AbortController().signal,
        compositionId: 'quote_card',
        isRendering: true,
      }),
    /не соответствуют/,
  );

  const broken = { ...props, duration_in_frames: 999 };
  await assert.rejects(
    async () =>
      calculateCompositionMetadata({
        props: broken,
        defaultProps: broken,
        abortSignal: new AbortController().signal,
        compositionId: 'quote-card',
        isRendering: true,
      }),
    /duration_in_frames/,
  );
});
