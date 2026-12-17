import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAssistantMetrics,
  computeRagMetrics,
  type AssistantMetricsTurnInput,
} from '../../src/metrics/metrics-s2.calculator';

function turn(overrides: Partial<AssistantMetricsTurnInput> = {}): AssistantMetricsTurnInput {
  return {
    status: 'completed',
    errorCode: null,
    steps: 2,
    latencyMs: 100,
    llmCostUsd: 0.01,
    embeddingCostUsd: 0.002,
    promptTokens: 100,
    completionTokens: 50,
    clarifications: 0,
    ...overrides,
  };
}

test('assistant metrics: формулы, знаменатели включают ошибки, n и null-квантили', () => {
  const metrics = computeAssistantMetrics({
    turns: [
      turn({ status: 'completed', steps: 2, latencyMs: 100, clarifications: 1 }),
      turn({ status: 'failed', errorCode: 'ASSISTANT_LOOP_LIMIT', steps: 5, latencyMs: 300 }),
      turn({ status: 'failed', errorCode: 'ASSISTANT_TIMEOUT', steps: 0, latencyMs: null }),
    ],
    toolCalls: [{ status: 'succeeded' }, { status: 'failed' }, { status: 'succeeded' }],
    pending: [{ status: 'confirmed' }, { status: 'cancelled' }, { status: 'expired' }],
  });
  assert.equal(metrics.turns, 3);
  assert.equal(metrics.failed, 2);
  assert.equal(metrics.timeouts, 1);
  assert.equal(metrics.loop_limit, 1);
  assert.equal(metrics.n, 3);
  assert.equal(metrics.avg_steps, Math.round(((2 + 5 + 0) / 3) * 1e6) / 1e6);
  assert.equal(metrics.clarifications, 1);
  assert.equal(metrics.clarification_rate, 0.333333);
  assert.equal(metrics.tool_calls_total, 3);
  assert.equal(metrics.tool_calls_succeeded, 2);
  assert.equal(metrics.tool_calls_failed, 1);
  assert.equal(metrics.tool_success_rate, 0.666667);
  assert.equal(metrics.pending_created, 3);
  assert.equal(metrics.confirmed, 1);
  assert.equal(metrics.cancelled, 1);
  assert.equal(metrics.expired, 1);
  assert.equal(metrics.confirm_rate, 0.333333);
  assert.equal(metrics.latency_ms.n, 2);
  assert.equal(metrics.latency_ms.p50, 100);
  assert.equal(metrics.latency_ms.p95, 300);
  assert.equal(metrics.cost_usd.llm, 0.03);
  assert.equal(metrics.cost_usd.embeddings, 0.006);
  assert.equal(metrics.cost_usd.total, 0.036);
  assert.equal(metrics.tokens.total, 450);
});

test('assistant metrics: пустое окно — нули и null-квантили', () => {
  const metrics = computeAssistantMetrics({ turns: [], toolCalls: [], pending: [] });
  assert.equal(metrics.turns, 0);
  assert.equal(metrics.avg_steps, 0);
  assert.equal(metrics.tool_success_rate, 0);
  assert.equal(metrics.confirm_rate, 0);
  assert.deepEqual(metrics.latency_ms, { p50: null, p95: null, p99: null, n: 0 });
});

test('rag metrics: searches/answers/citations/documents/embeddings и rates', () => {
  const metrics = computeRagMetrics({
    events: [
      { event: 'rag.search', latencyMs: 20, embeddingTokens: 10, costUsd: 0.0001 },
      { event: 'rag.search.empty', latencyMs: 20, embeddingTokens: null, costUsd: null },
      { event: 'rag.embedding.call', latencyMs: 30, embeddingTokens: 100, costUsd: 0.0002 },
      { event: 'rag.chat.llm.call', latencyMs: 40, embeddingTokens: null, costUsd: 0.001 },
      { event: 'rag.citation.invalid', latencyMs: null, embeddingTokens: null, costUsd: null },
      { event: 'rag.uploaded', latencyMs: null, embeddingTokens: null, costUsd: null },
      { event: 'rag.indexed', latencyMs: 500, embeddingTokens: null, costUsd: null },
      { event: 'rag.indexed', latencyMs: 700, embeddingTokens: null, costUsd: null },
      { event: 'rag.failed', latencyMs: 10, embeddingTokens: null, costUsd: null },
      { event: 'rag.reindex.requested', latencyMs: null, embeddingTokens: null, costUsd: null },
    ],
    turns: [{ found: true }, { found: false }, { found: null }],
  });
  assert.equal(metrics.searches, 1);
  assert.equal(metrics.search_empty, 1);
  assert.equal(metrics.answers_total, 3);
  assert.equal(metrics.answers_with_citations, 1);
  assert.equal(metrics.not_found, 1);
  assert.equal(metrics.invalid_citations, 1);
  assert.equal(metrics.citation_rate, 0.333333);
  assert.equal(metrics.not_found_rate, 0.333333);
  assert.equal(metrics.invalid_citation_rate, 0.333333);
  assert.equal(metrics.documents_uploaded, 1);
  assert.equal(metrics.documents_indexed, 2);
  assert.equal(metrics.documents_failed, 1);
  assert.equal(metrics.reindex_requests, 1);
  assert.deepEqual(metrics.index_latency_ms, { p50: 500, p95: 700, p99: 700, n: 2 });
  assert.equal(metrics.embedding_tokens, 110);
  assert.equal(metrics.cost_usd.embeddings, 0.0003);
  assert.equal(metrics.cost_usd.llm, 0.001);
  assert.equal(metrics.cost_usd.total, 0.0013);
});

test('rag metrics: пустое окно — нули и n=0 null', () => {
  const metrics = computeRagMetrics({ events: [], turns: [] });
  assert.equal(metrics.searches, 0);
  assert.equal(metrics.answers_total, 0);
  assert.equal(metrics.citation_rate, 0);
  assert.equal(metrics.embedding_tokens, 0);
  assert.deepEqual(metrics.index_latency_ms, { p50: null, p95: null, p99: null, n: 0 });
});
