import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMetrics, quantiles, type MetricsJobInput } from '../../src/metrics/metrics.calculator';

const at = (ms: number) => new Date(1_700_000_000_000 + ms);

test('quantiles: nearest-rank и n=0', () => {
  assert.deepEqual(quantiles([30, 10, 50, 20, 40]), { p50: 30, p95: 50, p99: 50, n: 5 });
  const four = quantiles([10, 20, 30, 40]);
  assert.equal(four.p50, 20);
  assert.equal(four.p95, 40);
  assert.equal(four.p99, 40);
  assert.deepEqual(quantiles([]), { p50: null, p95: null, p99: null, n: 0 });
});

function sampleJobs(): MetricsJobInput[] {
  return [
    {
      id: 'j1',
      status: 'succeeded',
      createdAt: at(0),
      finishedAt: at(15_000),
      awaitingSelectionAt: at(4_000),
      selectionCreatedAt: at(8_000),
      costUsd: 0.3,
      events: [
        { event: 'stage.started', latencyMs: null, queueWaitMs: 1_000 },
        { event: 'ai.response', latencyMs: 200, queueWaitMs: null },
      ],
    },
    {
      id: 'j2',
      status: 'failed',
      createdAt: at(0),
      finishedAt: at(5_000),
      awaitingSelectionAt: null,
      selectionCreatedAt: null,
      costUsd: 0.1,
      events: [
        { event: 'retry.scheduled', latencyMs: null, queueWaitMs: null },
        { event: 'retry.scheduled', latencyMs: null, queueWaitMs: null },
        { event: 'fallback.manual', latencyMs: null, queueWaitMs: null },
      ],
    },
    {
      id: 'j3',
      status: 'awaiting_selection',
      createdAt: at(0),
      finishedAt: null,
      awaitingSelectionAt: at(1_000),
      selectionCreatedAt: null,
      costUsd: 0,
      events: [],
    },
  ];
}

test('computeMetrics: формулы TZ §6.7 (runs, rates, retries/fallback, cost, null-поля)', () => {
  const metrics = computeMetrics(sampleJobs(), { from: at(0), to: at(60_000) });
  assert.equal(metrics.runs, 3);
  assert.equal(metrics.succeeded, 1);
  assert.equal(metrics.failed, 1);
  assert.equal(metrics.awaiting_selection, 1);
  assert.equal(metrics.completion_rate, 0.333333);
  assert.equal(metrics.error_rate, 0.333333);
  assert.equal(metrics.success_rate, null);
  assert.equal(metrics.acceptance_rate, null);
  assert.equal(metrics.rework, null);
  assert.equal(metrics.retries, 2);
  assert.equal(metrics.fallback, 1);
  assert.equal(metrics.fallback_rate, 0.333333);
  assert.equal(metrics.cost_usd.total, 0.4);
  assert.equal(metrics.cost_usd.per_succeeded, 0.4);
  assert.equal(metrics.cost_usd.per_generated, null);
  assert.equal(metrics.cost_usd.per_accepted, null);
  assert.equal(metrics.latency_ms.render, null);
  // failed job не входит в latency; n — число succeeded-job с измерением
  assert.equal(metrics.latency_ms.end_to_end.n, 1);
  assert.equal(metrics.latency_ms.end_to_end.p50, 15_000);
  assert.equal(metrics.latency_ms.active.p50, 11_000);
  assert.equal(metrics.latency_ms.queue.p50, 1_000);
  assert.equal(metrics.latency_ms.ai.p50, 200);
  assert.equal(metrics.latency_ms.human_wait.p50, 4_000);
  assert.equal(metrics.window.from, at(0).toISOString());
  assert.equal(metrics.window.to, at(60_000).toISOString());
});

test('computeMetrics: пустое окно — нули и null-квантили', () => {
  const metrics = computeMetrics([], { from: at(0), to: at(1_000) });
  assert.equal(metrics.runs, 0);
  assert.equal(metrics.completion_rate, 0);
  assert.equal(metrics.error_rate, 0);
  assert.equal(metrics.fallback_rate, 0);
  assert.equal(metrics.cost_usd.total, 0);
  assert.equal(metrics.cost_usd.per_succeeded, null);
  assert.equal(metrics.latency_ms.end_to_end.n, 0);
  assert.equal(metrics.latency_ms.end_to_end.p50, null);
});
