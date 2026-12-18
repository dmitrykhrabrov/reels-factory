import test from 'node:test';
import assert from 'node:assert/strict';
import { assertVectorDimensions, EmbeddingError, EmbeddingTimeoutError } from '../../src/ai/embedding.port';
import { estimateTokens, fakeEmbeddingVector } from '../../src/ai/fake-embedding.client';

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

test('fake embeddings: 768 измерений (e5-base), детерминизм, нормализация', () => {
  const a = fakeEmbeddingVector('привязанность и доверие', 768);
  const b = fakeEmbeddingVector('привязанность и доверие', 768);
  assert.equal(a.length, 768);
  assert.deepEqual(a, b);
  const norm = Math.sqrt(a.reduce((sum, v) => sum + v * v, 0));
  assert.ok(Math.abs(norm - 1) < 1e-9);
});

test('fake embeddings: одинаковые слова дают больший косинус, чем несвязанные', () => {
  const q = fakeEmbeddingVector('страх привязанности и доверие', 768);
  const related = fakeEmbeddingVector('страх привязанности в отношениях', 768);
  // Подобрано без коллизий хешей в 768 измерениях: fake — это хеш-мешок слов,
  // поэтому отдельные несвязанные токены могут случайно попасть в одну корзину.
  const unrelated = fakeEmbeddingVector('футбол хоккей теннис баскетбол волейбол', 768);
  const relatedScore = cosine(q, related);
  const unrelatedScore = cosine(q, unrelated);
  assert.ok(relatedScore > unrelatedScore);
  assert.ok(relatedScore > 0);
  assert.ok(Math.abs(unrelatedScore) < 0.2);
});

test('fake embeddings: пустой текст даёт нормализованный вектор', () => {
  const v = fakeEmbeddingVector('', 768);
  assert.equal(v.length, 768);
  assert.equal(v[0], 1);
  assert.equal(v.filter((x) => x !== 0).length, 1);
});

test('embedding: проверка размерности отклоняет 1024/1536', () => {
  assert.doesNotThrow(() => assertVectorDimensions([[0.1, 0.2]], 2));
  assert.throws(() => assertVectorDimensions([[0.1, 0.2]], 768), EmbeddingError);
  assert.throws(() => assertVectorDimensions([Array(1536).fill(0)], 768), EmbeddingError);
  assert.throws(() => assertVectorDimensions([[NaN]], 1), EmbeddingError);
});

test('embedding: ошибки имеют устойчивый код RAG_EMBEDDING_ERROR, timeout — его подкласс', () => {
  assert.equal(new EmbeddingError('x').code, 'RAG_EMBEDDING_ERROR');
  assert.ok(new EmbeddingTimeoutError() instanceof EmbeddingError);
});

test('оценка токенов embeddings минимум 1', () => {
  assert.equal(estimateTokens(''), 1);
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(estimateTokens('a'.repeat(400)), 100);
});
