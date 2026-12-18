import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hexToRgba,
  kenBurnsTransform,
  mediaSegmentTimeline,
  sceneDisplayWindow,
  textAppearance,
  timelineProgress,
  transitionProgress,
  transitionStyle,
} from '../../src/layout';

test('раскладка: кадры сцены делятся между медиа-сегментами без потерь', () => {
  assert.deepEqual(mediaSegmentTimeline(30, 3), [
    { start_frame: 0, duration_frames: 10 },
    { start_frame: 10, duration_frames: 10 },
    { start_frame: 20, duration_frames: 10 },
  ]);
  assert.deepEqual(mediaSegmentTimeline(31, 3), [
    { start_frame: 0, duration_frames: 11 },
    { start_frame: 11, duration_frames: 10 },
    { start_frame: 21, duration_frames: 10 },
  ]);
  assert.deepEqual(mediaSegmentTimeline(2, 3), [
    { start_frame: 0, duration_frames: 1 },
    { start_frame: 1, duration_frames: 1 },
    { start_frame: 2, duration_frames: 0 },
  ]);
  assert.deepEqual(mediaSegmentTimeline(90, 0), []);
  assert.throws(() => mediaSegmentTimeline(0, 2));
  assert.throws(() => mediaSegmentTimeline(10, -1));
});

test('переходы: только cut/fade/slide/wipe/zoom и допустимые стили', () => {
  assert.deepEqual(transitionStyle('cut', 0.5), {});
  assert.deepEqual(transitionStyle('fade', 0), { opacity: 0 });
  assert.deepEqual(transitionStyle('fade', 1), { opacity: 1 });
  assert.deepEqual(transitionStyle('slide', 0), { transform: 'translateX(100%)' });
  assert.deepEqual(transitionStyle('slide', 1), { transform: 'translateX(0%)' });
  assert.deepEqual(transitionStyle('wipe', 0.25), { clipPath: 'inset(0 0 0 75%)' });
  assert.deepEqual(transitionStyle('zoom', 0), { opacity: 0, transform: 'scale(1)' });
  assert.deepEqual(transitionStyle('zoom', 1), { opacity: 1, transform: 'scale(1.06)' });
});

test('Ken Burns и появление текста детерминированы и в пределах дизайн-кода', () => {
  const kb = { scale_from: 1, scale_to: 1.06, pan_x: 0.05, pan_y: -0.05 };
  assert.equal(kenBurnsTransform(kb, 0), 'translate(0%, 0%) scale(1)');
  assert.equal(kenBurnsTransform(kb, 1), 'translate(5%, -5%) scale(1.06)');
  assert.equal(kenBurnsTransform(kb, 2), 'translate(5%, -5%) scale(1.06)');
  assert.deepEqual(textAppearance(0, 30), { opacity: 0, translateY: 12 });
  assert.deepEqual(textAppearance(8, 30), { opacity: 1, translateY: 0 });
  assert.deepEqual(textAppearance(100, 30), { opacity: 1, translateY: 0 });
  assert.equal(timelineProgress(0, 30), 0);
  assert.equal(timelineProgress(29, 30), 1);
  assert.equal(timelineProgress(0, 1), 1);
  assert.equal(transitionProgress(0, 9), 0);
  assert.equal(transitionProgress(9, 9), 1);
  assert.equal(transitionProgress(0, 0), 1);
});

test('окно показа сцены: переход следующей сцены накладывается на предыдущую', () => {
  const first = sceneDisplayWindow({
    startFrame: 0,
    durationFrames: 30,
    isFirst: true,
    transition: 'fade',
    transitionFrames: 9,
    nextStartFrame: 30,
    nextTransition: 'fade',
    nextTransitionFrames: 9,
    totalFrames: 120,
  });
  assert.deepEqual(first, { displayFrames: 39, enterTransition: 'cut', enterTransitionFrames: 0 });
  const second = sceneDisplayWindow({
    startFrame: 30,
    durationFrames: 30,
    isFirst: false,
    transition: 'wipe',
    transitionFrames: 9,
    nextStartFrame: 60,
    nextTransition: 'cut',
    nextTransitionFrames: 0,
    totalFrames: 120,
  });
  assert.deepEqual(second, { displayFrames: 30, enterTransition: 'wipe', enterTransitionFrames: 9 });
  const last = sceneDisplayWindow({
    startFrame: 90,
    durationFrames: 30,
    isFirst: false,
    transition: 'fade',
    transitionFrames: 9,
    nextStartFrame: null,
    nextTransition: 'fade',
    nextTransitionFrames: 9,
    totalFrames: 120,
  });
  assert.deepEqual(last, { displayFrames: 30, enterTransition: 'fade', enterTransitionFrames: 9 });
});

test('подложка: hex + opacity → rgba', () => {
  assert.equal(hexToRgba('#000000', 0.72), 'rgba(0, 0, 0, 0.72)');
  assert.equal(hexToRgba('#ffb703', 0.5), 'rgba(255, 183, 3, 0.5)');
});
