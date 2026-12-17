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

test('fake embeddings: 1536 измерений, детерминизм, нормализация', () => {
  const a = fakeEmbeddingVector('привязанность и доверие', 1536);
  const b = fakeEmbeddingVector('привязанность и доверие', 1536);
  assert.equal(a.length, 1536);
  assert.deepEqual(a, b);
  const norm = Math.sqrt(a.reduce((sum, v) => sum + v * v, 0));
  assert.ok(Math.abs(norm - 1) < 1e-9);
});

test('fake embeddings: одинаковые слова дают больший косинус, чем несвязанные', () => {
  const q = fakeEmbeddingVector('страх привязанности и доверие', 1536);
  const related = fakeEmbeddingVector('страх привязанности в отношениях', 1536);
  const unrelated = fakeEmbeddingVector('футбол чемпионат мира гол', 1536);
  const relatedScore = cosine(q, related);
  const unrelatedScore = cosine(q, unrelated);
  assert.ok(relatedScore > unrelatedScore);
  assert.ok(relatedScore > 0);
  assert.ok(Math.abs(unrelatedScore) < 0.2);
});

test('fake embeddings: пустой текст даёт нормализованный вектор', () => {
  const v = fakeEmbeddingVector('', 1536);
  assert.equal(v.length, 1536);
  assert.equal(v[0], 1);
  assert.equal(v.filter((x) => x !== 0).length, 1);
});

test('embedding: проверка размерности отклоняет 1024/3072', () => {
  assert.doesNotThrow(() => assertVectorDimensions([[0.1, 0.2]], 2));
  assert.throws(() => assertVectorDimensions([[0.1, 0.2]], 1536), EmbeddingError);
  assert.throws(() => assertVectorDimensions([Array(3072).fill(0)], 1536), EmbeddingError);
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
