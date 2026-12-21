import test from 'node:test';
import assert from 'node:assert/strict';
import { isSelectableTemplate, sceneCountLabel, selectableTemplates } from '../src/lib/media.js';

test('fix-23: isSelectableTemplate — active + 4 типа + storyboard_mode=llm_tools; legacy/archived/без composition → false', () => {
  assert.equal(
    isSelectableTemplate({ status: 'active', composition_type: 'photo_slideshow', storyboard_mode: 'llm_tools' }),
    true,
  );
  assert.equal(
    isSelectableTemplate({ status: 'active', composition_type: 'meme_caption', storyboard_mode: 'llm_tools' }),
    true,
  );
  // legacy без llm_tools (5 активных из 9) скрывается
  assert.equal(
    isSelectableTemplate({ status: 'active', composition_type: 'photo_slideshow', storyboard_mode: undefined }),
    false,
  );
  assert.equal(
    isSelectableTemplate({ status: 'active', composition_type: 'quote_card', storyboard_mode: undefined }),
    false,
  );
  assert.equal(
    isSelectableTemplate({ status: 'archived', composition_type: 'photo_slideshow', storyboard_mode: 'llm_tools' }),
    false,
  );
  assert.equal(
    isSelectableTemplate({ status: 'active', composition_type: undefined, storyboard_mode: 'llm_tools' }),
    false,
  );
});

test('fix-23: selectableTemplates скрывает 5 активных legacy без llm_tools и оставляет 4 llm_tools', () => {
  const legacy = [
    ['quote_card', 'v8'],
    ['meme_caption', 'v3'],
    ['photo_slideshow', 'v3'],
    ['author_intro_memes', 'v3'],
    ['photo_slideshow', 'v4'],
  ].map(([composition_type, version], index) => ({
    id: `legacy-${index}`,
    version,
    title: `legacy-${index}`,
    status: 'active',
    composition_type,
  }));
  const llmTools = ['quote_card', 'photo_slideshow', 'meme_caption', 'author_intro_memes'].map(
    (composition_type, index) => ({
      id: `llm-${index}`,
      version: 'v1',
      title: `llm-${index}`,
      status: 'active',
      composition_type,
      storyboard_mode: 'llm_tools',
    }),
  );
  const items = [...legacy, ...llmTools] as never;
  const selected = selectableTemplates(items as never) as Array<{ id: string }>;
  assert.equal(selected.length, 4);
  assert.ok(selected.every((item) => item.id.startsWith('llm-')));
});

test('fix-23: sceneCountLabel — склонение 1 сцена / 2 сцены / 3 сцены / 5 сцен', () => {
  assert.equal(sceneCountLabel(1), '1 сцена');
  assert.equal(sceneCountLabel(2), '2 сцены');
  assert.equal(sceneCountLabel(3), '3 сцены');
  assert.equal(sceneCountLabel(4), '4 сцены');
  assert.equal(sceneCountLabel(5), '5 сцен');
  assert.equal(sceneCountLabel(11), '11 сцен');
  assert.equal(sceneCountLabel(21), '21 сцена');
  assert.equal(sceneCountLabel(22), '22 сцены');
  assert.equal(sceneCountLabel(0), '0 сцен');
});
