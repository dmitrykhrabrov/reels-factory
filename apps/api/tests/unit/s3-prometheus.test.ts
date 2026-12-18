import test from 'node:test';
import assert from 'node:assert/strict';
import { PrometheusService } from '../../src/metrics/prometheus.service';
import type { AppConfigService } from '../../src/config';
import type { DatabaseService } from '../../src/database/database.service';

function config(overrides: Record<string, unknown> = {}): AppConfigService {
  return {
    get: () => ({
      METRICS_ENABLED: true,
      LLM_PROVIDER: 'deepseek',
      LLM_MODEL: 'deepseek-chat',
      EMBEDDING_PROVIDER: 'local',
      EMBEDDING_MODEL: 'intfloat/multilingual-e5-base',
      PG_BOSS_SCHEMA: 'pgboss',
      AI_DAILY_BUDGET_USD: 5,
      AI_JOB_BUDGET_USD: 0.5,
      WORKER_HEARTBEAT_MS: 10000,
      ...overrides,
    }),
  } as unknown as AppConfigService;
}

function database(used = 1.5): DatabaseService {
  return {
    pool: {
      query: async (sql: string) => {
        if (sql.includes('SUM(cost_usd)')) return { rows: [{ total: used }] };
        if (sql.includes('.job') && sql.includes('depth')) return { rows: [{ depth: 2, oldest: 30 }] };
        if (sql.includes('worker_heartbeats')) return { rows: [{ last_seen_at: new Date() }] };
        return { rows: [] };
      },
    },
  } as unknown as DatabaseService;
}

test('Prometheus: per-request метрики из событий, low-cardinality labels, без trace/job/текстов', async () => {
  const prometheus = new PrometheusService(config(), database());
  prometheus.recordJobEvent({
    event: 'ai.response',
    stage: 'idea',
    status: 'ok',
    model: 'deepseek-chat',
    promptTokens: 10,
    completionTokens: 5,
    costUsd: 0.001,
    latencyMs: 100,
  });
  prometheus.recordJobEvent({
    event: 'assistant.llm.call',
    status: 'completed',
    model: 'deepseek-chat',
    promptTokens: 7,
    completionTokens: 3,
    costUsd: 0.0005,
    latencyMs: 50,
  });
  prometheus.recordJobEvent({
    event: 'ai.response',
    stage: 'script',
    status: 'error',
    errorCode: 'AI_TIMEOUT',
    model: 'deepseek-chat',
    latencyMs: 30000,
    payload: { scope: 'job' },
  });
  prometheus.recordJobEvent({ event: 'retry.scheduled', stage: 'script', errorCode: 'AI_TIMEOUT' });
  prometheus.recordJobEvent({ event: 'tool.call.completed', payload: { tool_name: 'knowledge.search' } });
  prometheus.recordJobEvent({ event: 'tool.call.failed', payload: { tool_name: 'jobs.create' } });
  prometheus.recordRagEvent({ event: 'rag.embedding.call', status: 'completed', embeddingTokens: 50, costUsd: 0, latencyMs: 20 });
  prometheus.recordRagEvent({ event: 'rag.search', status: 'failed', errorCode: 'RAG_TIMEOUT', embeddingTokens: 5, latencyMs: 5 });
  prometheus.recordRagEvent({ event: 'rag.retry.scheduled', errorCode: 'RAG_TIMEOUT' });

  const text = await prometheus.render();

  for (const name of [
    'reels_ai_requests_total',
    'reels_ai_tokens_total',
    'reels_ai_cost_usd_total',
    'reels_ai_request_duration_seconds',
    'reels_ai_retries_total',
    'reels_tool_calls_total',
    'reels_ai_errors_total',
    'reels_ai_requests_replayed_total',
    'reels_budget_used_usd',
    'reels_budget_limit_usd',
    'reels_budget_exceeded_total',
    'reels_queue_depth',
    'reels_queue_oldest_age_seconds',
    'reels_render_jobs_total',
    'reels_render_duration_seconds',
    'reels_worker_heartbeat_age_seconds',
    'reels_worker_up',
    'reels_observer_runs_total',
    'reels_observer_deliveries_total',
    'reels_observer_alerts_fired_total',
  ]) {
    assert.ok(text.includes(`# TYPE ${name} `), `${name} должна быть в /metrics`);
  }
  assert.match(text, /reels_ai_requests_total\{kind="llm",model="deepseek-chat",provider="deepseek",stage="idea",status="ok"\} 1/);
  assert.match(text, /reels_ai_requests_total\{kind="llm",model="deepseek-chat",provider="deepseek",stage="assistant",status="ok"\} 1/);
  assert.match(text, /reels_ai_tokens_total\{kind="llm",model="deepseek-chat",provider="deepseek",stage="idea",type="prompt"\} 10/);
  assert.match(text, /reels_ai_cost_usd_total\{kind="llm",model="deepseek-chat",provider="deepseek",stage="idea"\} 0\.001/);
  assert.match(text, /reels_ai_request_duration_seconds_bucket\{[^}]*kind="llm"[^}]*le="0\.1"/);
  assert.match(text, /reels_ai_retries_total\{kind="llm",reason="AI_TIMEOUT",stage="script"\} 1/);
  assert.match(text, /reels_tool_calls_total\{status="ok",tool="knowledge\.search"\} 1/);
  assert.match(text, /reels_tool_calls_total\{status="error",tool="jobs\.create"\} 1/);
  assert.match(text, /reels_ai_errors_total\{error_code="AI_TIMEOUT",kind="llm",stage="script"\} 1/);
  assert.match(text, /reels_ai_requests_total\{kind="embedding",model="intfloat\/multilingual-e5-base",provider="local",stage="rag_index",status="ok"\} 1/);
  assert.match(text, /reels_ai_tokens_total\{kind="embedding",model="intfloat\/multilingual-e5-base",provider="local",stage="rag_index",type="embedding"\} 50/);
  assert.match(text, /reels_ai_errors_total\{error_code="RAG_TIMEOUT",kind="embedding",stage="rag_search"\} 1/);
  assert.match(text, /reels_ai_retries_total\{kind="embedding",reason="RAG_TIMEOUT",stage="rag_index"\} 1/);
  assert.match(text, /reels_budget_used_usd\{scope="daily"\} 1\.5/);
  assert.match(text, /reels_budget_limit_usd\{scope="daily"\} 5/);
  assert.match(text, /reels_queue_depth\{queue="reels-pipeline"\} 2/);
  assert.match(text, /reels_queue_oldest_age_seconds\{queue="reels-pipeline"\} 30/);
  assert.match(text, /reels_worker_up 1/);
  // Low-cardinality: никаких trace/job/user/document/текстов в labels.
  assert.ok(!text.includes('trace_id='));
  assert.ok(!text.includes('job_id='));
  assert.ok(!text.includes('user_id='));
  assert.ok(!text.includes('document_id='));
  assert.ok(!text.includes('prompt='));
});

test('Prometheus: при METRICS_ENABLED=false отдаётся заглушка, без утечки данных', async () => {
  const prometheus = new PrometheusService(config({ METRICS_ENABLED: false }), database());
  prometheus.recordJobEvent({ event: 'ai.response', stage: 'idea', status: 'ok', promptTokens: 1, completionTokens: 1, latencyMs: 1 });
  const text = await prometheus.render();
  assert.equal(text, '# metrics disabled\n');
});
