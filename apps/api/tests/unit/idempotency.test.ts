import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, hashRequest, requireIdempotencyKey } from '../../src/common/idempotency';

test('requireIdempotencyKey: отсутствие/пустой/мусор — 400 VALIDATION_ERROR', () => {
  assert.equal(requireIdempotencyKey('abc-123'), 'abc-123');
  for (const bad of [undefined, '', '   ', 'k'.repeat(201), 'ключ с пробелом']) {
    assert.throws(
      () => requireIdempotencyKey(bad),
      (error: unknown) => (error as { code?: string }).code === 'VALIDATION_ERROR',
    );
  }
});

test('canonicalJson: порядок ключей не влияет на hash', () => {
  assert.equal(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }));
  assert.equal(
    hashRequest({ topic: 'x', settings: { tone: 2, temperature: 0.7 } }),
    hashRequest({ settings: { temperature: 0.7, tone: 2 }, topic: 'x' }),
  );
  assert.notEqual(hashRequest({ topic: 'x' }), hashRequest({ topic: 'y' }));
  assert.notEqual(hashRequest({ topic: 'x', settings: {} }), hashRequest({ topic: 'x' }));
});
