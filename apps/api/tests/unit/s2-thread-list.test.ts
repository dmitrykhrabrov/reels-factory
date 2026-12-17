import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeThreadCursor, encodeThreadCursor, threadPreview } from '../../src/common/thread-list';
import { ValidationError } from '../../src/common/errors';

test('thread cursor: roundtrip updated_at/id, порядок и устойчивость', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const updatedAt = new Date('2026-12-17T01:23:45.678Z');
  const cursor = encodeThreadCursor(updatedAt, id);
  assert.match(cursor, /^[A-Za-z0-9_-]+$/);
  const decoded = decodeThreadCursor(cursor);
  assert.equal(decoded.id, id);
  assert.equal(decoded.updatedAt.toISOString(), updatedAt.toISOString());
});

test('thread cursor: некорректный курсор → 400 VALIDATION_ERROR', () => {
  for (const bad of ['not-a-cursor', '', 'eyJ1IjoidmFsdWUiLCJpIjoibm90LXV1aWQifQ']) {
    assert.throws(
      () => decodeThreadCursor(bad),
      (error: unknown) => error instanceof ValidationError && error.code === 'VALIDATION_ERROR',
    );
  }
});

test('thread preview: первое сообщение, одна строка, без управляющих символов, ≤200', () => {
  assert.equal(threadPreview(null), null);
  assert.equal(threadPreview(undefined), null);
  assert.equal(threadPreview('   \n\t '), null);
  assert.equal(threadPreview('  Первый\nвопрос\tпользователя  '), 'Первый вопрос пользователя');
  const long = 'а'.repeat(250);
  const preview = threadPreview(long);
  assert.ok(preview);
  assert.equal(Array.from(preview).length, 200);
  assert.ok(preview.endsWith('…'));
  assert.equal(threadPreview('коротко'), 'коротко');
});
