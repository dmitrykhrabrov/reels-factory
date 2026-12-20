import { Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import {
  monitoringAlerts,
  monitoringDeliveries,
  monitoringObserverRuns,
  monitoringReports,
  type MonitoringAlertRow,
  type MonitoringReportRow,
} from '../database/schema';
import { AppError, IdempotencyConflictError, NotFoundError, ValidationError } from '../common/errors';
import { createLogger } from '../observability/logger';
import {
  mergeMonitoringIssues,
  monitoringRetryReason,
  safeMonitoringAttempt,
  safeMonitoringBackoffMs,
  safeMonitoringErrorCode,
  safeMonitoringNextAttempt,
  safeMonitoringProvider,
  safeMonitoringProviderCode,
  safeMonitoringProviderStatus,
  safeMonitoringProviderType,
  safeMonitoringStage,
  sanitizeMonitoringIssues,
} from './monitoring-diagnostics';
import type {
  ObserverAlertAuditDto,
  ObserverDeliveryAuditDto,
  ObserverReportAuditDto,
  ObserverRunAuditDto,
  MonitoringAskDto,
  MonitoringBudgetQueryDto,
  MonitoringBudgetResponseDto,
  MonitoringSummaryDto,
  MonitoringTimeseriesQueryDto,
  MonitoringTopQueryDto,
  MonitoringToolAggregateDto,
  MonitoringToolCallsQueryDto,
  MonitoringRequestsQueryDto,
  MonitoringAlertsResponseDto,
  MonitoringReportsResponseDto,
  MonitoringRequestDetailDto,
  MonitoringRequestItemDto,
  MonitoringRequestsResponseDto,
  MonitoringRetryEventDto,
  MonitoringFailureDto,
  MonitoringIssueDto,
  MonitoringTopResponseDto,
  MonitoringTimeseriesResponseDto,
  MonitoringModelCallDto,
  MonitoringToolCallDto,
  ObserverAuditResponseDto,
} from './monitoring.dto';

const MAX_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;
const DEFAULT_PROFILE_ID = '00000000-0000-4000-8000-000000000001';
const REQUEST_CTE = `
WITH req AS (
  SELECT j.id::text AS request_id, j.trace_id::text AS trace_id, 'job'::text AS kind,
         j.id::uuid AS job_id, NULL::uuid AS turn_id,
         j.cost_usd::float8 AS cost_usd, (j.prompt_tokens + j.completion_tokens)::int AS tokens,
         COALESCE(EXTRACT(EPOCH FROM (COALESCE(j.finished_at, j.updated_at) - j.created_at)) * 1000, 0)::float8 AS latency_ms,
         0::int AS tools_count,
         (SELECT count(*) FROM job_events e WHERE e.job_id = j.id AND e.event = 'ai.response')::int AS attempts,
         j.status::text AS status, j.error_code::text AS error_code, j.created_at
    FROM jobs j WHERE j.profile_id = $1 AND j.created_at >= $2 AND j.created_at < $3
  UNION ALL
  SELECT t.id::text, t.trace_id::text, 'assistant'::text, NULL::uuid, t.id::uuid,
         t.cost_usd::float8, (t.prompt_tokens + t.completion_tokens + t.embedding_tokens)::int,
         COALESCE(t.latency_ms, 0)::float8,
         (SELECT count(*) FROM assistant_tool_calls c WHERE c.turn_id = t.id)::int,
         t.steps::int, t.status::text, t.error_code::text, t.created_at
    FROM assistant_turns t WHERE t.profile_id = $1 AND t.created_at >= $2 AND t.created_at < $3
)`;

function percentile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const pos = (sorted.length - 1) * q;
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  const value = sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (pos - lower);
  return Math.round(value * 100) / 100;
}

function quantiles(values: number[]): { p50: number | null; p95: number | null; p99: number | null; n: number } {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  return {
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    n: sorted.length,
  };
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ c: createdAt.toISOString(), i: id }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { c?: unknown; i?: unknown };
    if (typeof parsed.c !== 'string' || typeof parsed.i !== 'string') throw new Error('bad');
    const createdAt = new Date(parsed.c);
    if (Number.isNaN(createdAt.getTime())) throw new Error('bad date');
    return { createdAt, id: parsed.i };
  } catch {
    throw new ValidationError('Некорректный курсор пагинации');
  }
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function asNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asObject(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

@Injectable()
export class MonitoringService {
  private readonly log = createLogger('monitoring');

  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
  ) {}

  // ------------------------------------------------------------ period

  private resolvePeriod(query: { from?: string; to?: string }): { from: Date; to: Date } {
    const now = new Date();
    const to = query.to ? new Date(query.to) : now;
    if (Number.isNaN(to.getTime())) throw new ValidationError('to: некорректная дата');
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - 24 * 60 * 60 * 1000);
    if (Number.isNaN(from.getTime())) throw new ValidationError('from: некорректная дата');
    if (from >= to) throw new ValidationError('from должен быть меньше to');
    if (to.getTime() - from.getTime() > MAX_WINDOW_MS) {
      throw new ValidationError('Окно периода не должно превышать 90 дней');
    }
    return { from, to };
  }

  private periodDto(period: { from: Date; to: Date }): { from: string; to: string } {
    return { from: period.from.toISOString(), to: period.to.toISOString() };
  }

  private async prometheusStatus(): Promise<'ok' | 'unavailable' | 'not_configured'> {
    const url = this.config.get().PROMETHEUS_URL;
    if (!url) return 'not_configured';
    try {
      const response = await fetch(`${url.replace(/\/+$/, '')}/-/healthy`, {
        signal: AbortSignal.timeout(1500),
      });
      return response.ok ? 'ok' : 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  private async sources(): Promise<MonitoringSummaryDto['sources']> {
    const prometheus = await this.prometheusStatus();
    return {
      postgres: 'ok',
      prometheus,
      degraded: prometheus === 'unavailable',
    };
  }

  private profileIdForAudit(): string {
    return this.config.get().MONITORING_AGENT_PROFILE_ID ?? DEFAULT_PROFILE_ID;
  }

  // ------------------------------------------------------------ data queries

  private async requestsInPeriod(profileId: string, period: { from: Date; to: Date }): Promise<MonitoringRequestItemDto[]> {
    const result = await this.database.pool.query(
      `${REQUEST_CTE}
       SELECT request_id, trace_id, kind, job_id::text AS job_id, turn_id::text AS turn_id,
              cost_usd, tokens, latency_ms, tools_count, attempts, status, error_code, created_at
         FROM req ORDER BY created_at DESC, request_id DESC`,
      [profileId, period.from, period.to],
    );
    return (result.rows as Array<Record<string, unknown>>).map((row, index) => ({
      rank: index + 1,
      request_id: String(row.request_id),
      trace_id: String(row.trace_id),
      kind: String(row.kind),
      job_id: (row.job_id as string | null) ?? null,
      turn_id: (row.turn_id as string | null) ?? null,
      cost_usd: asNumber(row.cost_usd),
      tokens: asNumber(row.tokens),
      latency_ms: asNumber(row.latency_ms),
      tools_count: asNumber(row.tools_count),
      attempts: asNumber(row.attempts),
      status: String(row.status),
      error_code: (row.error_code as string | null) ?? null,
      created_at: iso(row.created_at as string | Date) ?? new Date(0).toISOString(),
    }));
  }

  private async eventsAggregate(period: { from: Date; to: Date }): Promise<{
    llmCost: number;
    embeddingCost: number;
    prompt: number;
    completion: number;
    embeddingTokens: number;
    retries: number;
  }> {
    const job = await this.database.pool.query(
      `SELECT COALESCE(SUM(cost_usd) FILTER (WHERE event IN ('ai.response','assistant.llm.call','style_profile.llm.call')), 0)::float8 AS llm_cost,
              COALESCE(SUM(prompt_tokens) FILTER (WHERE event IN ('ai.response','assistant.llm.call','style_profile.llm.call')), 0)::float8 AS prompt,
              COALESCE(SUM(completion_tokens) FILTER (WHERE event IN ('ai.response','assistant.llm.call','style_profile.llm.call')), 0)::float8 AS completion,
              count(*) FILTER (WHERE event = 'retry.scheduled')::int AS retries
         FROM job_events WHERE created_at >= $1 AND created_at < $2`,
      [period.from, period.to],
    );
    const rag = await this.database.pool.query(
      `SELECT COALESCE(SUM(cost_usd) FILTER (WHERE event = 'rag.chat.llm.call'), 0)::float8 AS llm_cost,
              COALESCE(SUM(CASE WHEN event = 'rag.chat.llm.call' THEN NULLIF(payload->>'prompt_tokens','')::int ELSE 0 END), 0)::float8 AS prompt,
              COALESCE(SUM(CASE WHEN event = 'rag.chat.llm.call' THEN NULLIF(payload->>'completion_tokens','')::int ELSE 0 END), 0)::float8 AS completion,
              COALESCE(SUM(cost_usd) FILTER (WHERE event IN ('rag.embedding.call','rag.search')), 0)::float8 AS embedding_cost,
              COALESCE(SUM(embedding_tokens) FILTER (WHERE event IN ('rag.embedding.call','rag.search')), 0)::float8 AS embedding_tokens,
              count(*) FILTER (WHERE event = 'rag.retry.scheduled')::int AS retries
         FROM rag_document_events WHERE created_at >= $1 AND created_at < $2`,
      [period.from, period.to],
    );
    const j = job.rows[0] as Record<string, unknown>;
    const r = rag.rows[0] as Record<string, unknown>;
    return {
      llmCost: asNumber(j.llm_cost) + asNumber(r.llm_cost),
      embeddingCost: asNumber(r.embedding_cost),
      prompt: asNumber(j.prompt) + asNumber(r.prompt),
      completion: asNumber(j.completion) + asNumber(r.completion),
      embeddingTokens: asNumber(r.embedding_tokens),
      retries: asNumber(j.retries) + asNumber(r.retries),
    };
  }

  private async toolAggregates(profileId: string, period: { from: Date; to: Date }, tool?: string): Promise<MonitoringToolAggregateDto[]> {
    const result = await this.database.pool.query(
      `SELECT c.tool_name AS tool,
              count(*)::int AS total,
              count(*) FILTER (WHERE c.status = 'succeeded')::int AS succeeded,
              count(*) FILTER (WHERE c.status = 'failed')::int AS failed,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY c.latency_ms) AS p50,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY c.latency_ms) AS p95,
              percentile_cont(0.99) WITHIN GROUP (ORDER BY c.latency_ms) AS p99,
              count(c.latency_ms)::int AS n
         FROM assistant_tool_calls c
         JOIN assistant_turns t ON t.id = c.turn_id
        WHERE t.profile_id = $1 AND t.created_at >= $2 AND t.created_at < $3
          AND ($4::text IS NULL OR c.tool_name = $4)
        GROUP BY c.tool_name ORDER BY total DESC, c.tool_name`,
      [profileId, period.from, period.to, tool ?? null],
    );
    return (result.rows as Array<Record<string, unknown>>).map((row) => ({
      tool: String(row.tool),
      total: asNumber(row.total),
      succeeded: asNumber(row.succeeded),
      failed: asNumber(row.failed),
      latency_ms: {
        p50: row.p50 === null ? null : asNumber(row.p50),
        p95: row.p95 === null ? null : asNumber(row.p95),
        p99: row.p99 === null ? null : asNumber(row.p99),
        n: asNumber(row.n),
      },
    }));
  }

  private async dailyCostUsd(): Promise<number> {
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const result = await this.database.pool.query(
      `SELECT (
         COALESCE((SELECT SUM(cost_usd) FROM job_events
                   WHERE created_at >= $1 AND cost_usd IS NOT NULL
                     AND event IN ('ai.response', 'assistant.llm.call', 'style_profile.llm.call')), 0)
         +
         COALESCE((SELECT SUM(cost_usd) FROM rag_document_events
                   WHERE created_at >= $1 AND cost_usd IS NOT NULL
                     AND event IN ('rag.embedding.call', 'rag.search', 'rag.chat.llm.call')), 0)
       )::float8 AS total`,
      [dayStart],
    );
    return asNumber((result.rows[0] as { total?: unknown } | undefined)?.total);
  }

  private async budgetDto(scope: 'daily' | 'job'): Promise<MonitoringBudgetResponseDto> {
    const c = this.config.get();
    const used = await this.dailyCostUsd();
    const limit = scope === 'daily' ? c.AI_DAILY_BUDGET_USD : c.AI_JOB_BUDGET_USD;
    return {
      scope,
      limit_usd: limit,
      used_usd: used,
      remaining_usd: Math.max(0, Math.round((limit - used) * 1e9) / 1e9),
      ratio: limit > 0 ? used / limit : used > 0 ? 1 : 0,
      exceeded: used >= limit,
    };
  }

  private async healthDto(): Promise<MonitoringSummaryDto['health']> {
    const c = this.config.get();
    const queues = [c.JOBS_QUEUE_NAME, c.RAG_QUEUE_NAME, c.RENDER_QUEUE_NAME];
    const items: MonitoringSummaryDto['health']['queues'] = [];
    let depth = 0;
    let oldest = 0;
    for (const [index, queue] of queues.entries()) {
      try {
        const res = await this.database.pool.query(
          `SELECT count(*)::int AS depth,
                  COALESCE(EXTRACT(EPOCH FROM (now() - min(created_on)))::float8, 0) AS oldest
             FROM "${c.PG_BOSS_SCHEMA}".job
            WHERE name = $1 AND state IN ('created', 'retry')`,
          [queue],
        );
        const row = res.rows[0] as { depth?: unknown; oldest?: unknown } | undefined;
        const d = asNumber(row?.depth);
        const o = Math.max(0, asNumber(row?.oldest));
        items.push({ queue, depth: d, oldest_age_seconds: o });
        if (index === 0) {
          depth = d;
          oldest = o;
        }
      } catch {
        items.push({ queue, depth: 0, oldest_age_seconds: 0 });
      }
    }
    let online = false;
    let heartbeatAge: number | null = null;
    try {
      const res = await this.database.pool.query(
        `SELECT last_seen_at FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1`,
      );
      const lastSeen = (res.rows[0] as { last_seen_at?: string | Date } | undefined)?.last_seen_at;
      if (lastSeen) {
        heartbeatAge = Math.max(0, Math.round((Date.now() - new Date(lastSeen).getTime()) / 1000));
        online = heartbeatAge <= Math.max(60, 4 * c.WORKER_HEARTBEAT_MS) / 1000;
      }
    } catch {
      // heartbeat недоступен — worker_online=false без выдуманных нулей возраста
    }
    void depth;
    void oldest;
    return {
      worker_online: online,
      worker_heartbeat_age_seconds: heartbeatAge,
      queues: items,
    };
  }

  // ------------------------------------------------------------ public read API

  async summary(profileId: string, query: { from?: string; to?: string }): Promise<MonitoringSummaryDto> {
    const period = this.resolvePeriod(query);
    try {
      const requests = await this.requestsInPeriod(profileId, period);
      const events = await this.eventsAggregate(period);
      const tools = await this.toolAggregates(profileId, period);
      const latencies = requests.map((r) => r.latency_ms);
      const total = requests.length;
      const failed = requests.filter((r) => ['failed', 'error'].includes(r.status)).length;
      const sources = await this.sources();
      const budget = await this.budgetDto('daily');
      const health = await this.healthDto();
      const c = this.config.get();
      return {
        period: this.periodDto(period),
        requests_total: total,
        cost_usd: {
          llm: Math.round(events.llmCost * 1e9) / 1e9,
          embeddings: Math.round(events.embeddingCost * 1e9) / 1e9,
          total: Math.round((events.llmCost + events.embeddingCost) * 1e9) / 1e9,
        },
        tokens: {
          prompt: events.prompt,
          completion: events.completion,
          embedding: events.embeddingTokens,
        },
        latency_ms: quantiles(latencies),
        error_rate: total > 0 ? failed / total : 0,
        retry_rate: total > 0 ? events.retries / total : 0,
        tools,
        budget: { ...budget, scope: 'daily' },
        sources,
        health,
      };
      void c;
    } catch (error) {
      if (error instanceof AppError) throw error;
      this.log.error({ error: error instanceof Error ? error.name : 'unknown' }, 'monitoring summary failed');
      throw new AppError('MONITORING_UNAVAILABLE', 503, 'Источник метрик недоступен');
    }
  }

  async top(profileId: string, query: MonitoringTopQueryDto): Promise<MonitoringTopResponseDto> {
    const period = this.resolvePeriod(query);
    const metric = query.metric ?? 'cost';
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));
    const orderColumn = metric === 'latency' ? 'latency_ms' : 'cost_usd';
    const result = await this.database.pool.query(
      `${REQUEST_CTE}
       SELECT request_id, trace_id, kind, job_id::text AS job_id, turn_id::text AS turn_id,
              cost_usd, tokens, latency_ms, tools_count, attempts, status, error_code, created_at
         FROM req
        WHERE ($4::text IS NULL OR kind = $4)
        ORDER BY ${orderColumn} DESC, created_at DESC, request_id DESC
        LIMIT $5`,
      [profileId, period.from, period.to, query.kind ?? null, limit],
    );
    const items = (result.rows as Array<Record<string, unknown>>).map((row, index) => ({
      rank: index + 1,
      request_id: String(row.request_id),
      trace_id: String(row.trace_id),
      kind: String(row.kind),
      job_id: (row.job_id as string | null) ?? null,
      turn_id: (row.turn_id as string | null) ?? null,
      cost_usd: asNumber(row.cost_usd),
      tokens: asNumber(row.tokens),
      latency_ms: asNumber(row.latency_ms),
      tools_count: asNumber(row.tools_count),
      attempts: asNumber(row.attempts),
      status: String(row.status),
      error_code: (row.error_code as string | null) ?? null,
      created_at: iso(row.created_at as string | Date) ?? new Date(0).toISOString(),
    }));
    return { items, period: this.periodDto(period), sources: await this.sources() };
  }

  async requests(profileId: string, query: MonitoringRequestsQueryDto): Promise<MonitoringRequestsResponseDto> {
    const period = this.resolvePeriod(query);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const sort = query.sort ?? 'created_at';
    const order = query.order ?? 'desc';
    if (query.cursor && sort !== 'created_at') {
      throw new ValidationError('cursor поддерживается только для sort=created_at');
    }
    const conditions: string[] = [];
    const params: unknown[] = [profileId, period.from, period.to];
    if (query.kind) {
      params.push(query.kind);
      conditions.push(`kind = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      conditions.push(`status = $${params.length}`);
    }
    if (query.error_code) {
      params.push(query.error_code);
      conditions.push(`error_code = $${params.length}`);
    }
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      params.push(cursor.createdAt);
      const dateParam = `$${params.length}`;
      params.push(cursor.id);
      const idParam = `$${params.length}`;
      conditions.push(
        order === 'desc'
          ? `(created_at < ${dateParam} OR (created_at = ${dateParam} AND request_id < ${idParam}))`
          : `(created_at > ${dateParam} OR (created_at = ${dateParam} AND request_id > ${idParam}))`,
      );
    }
    const orderColumn = sort === 'cost' ? 'cost_usd' : sort === 'latency' ? 'latency_ms' : 'created_at';
    params.push(limit + 1);
    const limitParam = `$${params.length}`;
    const result = await this.database.pool.query(
      `${REQUEST_CTE}
       SELECT request_id, trace_id, kind, job_id::text AS job_id, turn_id::text AS turn_id,
              cost_usd, tokens, latency_ms, tools_count, attempts, status, error_code, created_at
         FROM req
        ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}
        ORDER BY ${orderColumn} ${order.toUpperCase()}, request_id ${order.toUpperCase()}
        LIMIT ${limitParam}`,
      params,
    );
    const rows = result.rows as Array<Record<string, unknown>>;
    const page = rows.slice(0, limit);
    const items = page.map((row, index) => ({
      rank: index + 1,
      request_id: String(row.request_id),
      trace_id: String(row.trace_id),
      kind: String(row.kind),
      job_id: (row.job_id as string | null) ?? null,
      turn_id: (row.turn_id as string | null) ?? null,
      cost_usd: asNumber(row.cost_usd),
      tokens: asNumber(row.tokens),
      latency_ms: asNumber(row.latency_ms),
      tools_count: asNumber(row.tools_count),
      attempts: asNumber(row.attempts),
      status: String(row.status),
      error_code: (row.error_code as string | null) ?? null,
      created_at: iso(row.created_at as string | Date) ?? new Date(0).toISOString(),
    }));
    const last = page[page.length - 1];
    const next =
      rows.length > limit && last
        ? encodeCursor(new Date(String(last.created_at)), String(last.request_id))
        : null;
    return { items, next_cursor: next, limit };
  }

  private async findRequest(profileId: string, id: string): Promise<MonitoringRequestItemDto | null> {
    const wideFrom = new Date(0);
    const wideTo = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const result = await this.database.pool.query(
      `${REQUEST_CTE}
       SELECT request_id, trace_id, kind, job_id::text AS job_id, turn_id::text AS turn_id,
              cost_usd, tokens, latency_ms, tools_count, attempts, status, error_code, created_at
         FROM req WHERE request_id = $4 LIMIT 1`,
      [profileId, wideFrom, wideTo, id],
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      rank: 1,
      request_id: String(row.request_id),
      trace_id: String(row.trace_id),
      kind: String(row.kind),
      job_id: (row.job_id as string | null) ?? null,
      turn_id: (row.turn_id as string | null) ?? null,
      cost_usd: asNumber(row.cost_usd),
      tokens: asNumber(row.tokens),
      latency_ms: asNumber(row.latency_ms),
      tools_count: asNumber(row.tools_count),
      attempts: asNumber(row.attempts),
      status: String(row.status),
      error_code: (row.error_code as string | null) ?? null,
      created_at: iso(row.created_at as string | Date) ?? new Date(0).toISOString(),
    };
  }

  async requestDetail(profileId: string, id: string): Promise<MonitoringRequestDetailDto> {
    const request = await this.findRequest(profileId, id);
    if (!request) throw new NotFoundError('Запрос не найден');
    const c = this.config.get();
    const calls: MonitoringModelCallDto[] = [];
    const retryEvents: MonitoringRetryEventDto[] = [];
    const issues: MonitoringIssueDto[] = [];
    let retries = 0;
    let stage: string | null = null;
    let attempt: number | null = null;
    let failure: MonitoringFailureDto | null = null;
    try {
      const jobEvents = await this.database.pool.query(
        `SELECT event, stage, status, error_code, model, prompt_tokens, completion_tokens, cost_usd, latency_ms, attempt, payload, created_at
           FROM job_events WHERE trace_id = $1
            AND event IN ('ai.response','assistant.llm.call')
          ORDER BY created_at ASC, id ASC`,
        [request.trace_id],
      );
      for (const row of jobEvents.rows as Array<Record<string, unknown>>) {
        const ok = row.status === 'ok' || row.status === 'completed';
        const eventPayload = asObject(row.payload);
        calls.push({
          kind: 'llm',
          stage: row.event === 'assistant.llm.call' ? 'assistant' : String(row.stage ?? 'other'),
          provider: safeMonitoringProvider(eventPayload.provider) ?? c.LLM_PROVIDER,
          provider_code: safeMonitoringProviderCode(eventPayload.provider_code),
          provider_type: safeMonitoringProviderType(eventPayload.provider_type),
          provider_status: safeMonitoringProviderStatus(eventPayload.provider_status),
          model: (row.model as string | null) ?? c.LLM_MODEL,
          prompt_tokens: row.prompt_tokens === null ? null : asNumber(row.prompt_tokens),
          completion_tokens: row.completion_tokens === null ? null : asNumber(row.completion_tokens),
          embedding_tokens: null,
          cost_usd: row.cost_usd === null ? null : asNumber(row.cost_usd),
          latency_ms: row.latency_ms === null ? null : asNumber(row.latency_ms),
          status: ok ? 'ok' : 'error',
          error_code: (row.error_code as string | null) ?? null,
          attempt: row.attempt === null ? null : asNumber(row.attempt),
          purpose:
            eventPayload.purpose === 'generation' ||
            eventPayload.purpose === 'revision' ||
            eventPayload.purpose === 'repair'
              ? eventPayload.purpose
              : null,
          repair_round:
            eventPayload.repair_round === undefined ? null : safeMonitoringAttempt(eventPayload.repair_round),
          created_at: iso(row.created_at as string | Date),
        });
      }

      // F-04: причина retry и безопасные issues по job-событиям. В ответ
      // попадают только закрытый код, причина, номер попытки и whitelist issues.
      const jobRetries = await this.database.pool.query(
        `SELECT stage, attempt, error_code, payload, created_at
           FROM job_events WHERE trace_id = $1 AND event = 'retry.scheduled'
          ORDER BY created_at ASC, id ASC`,
        [request.trace_id],
      );
      for (const row of jobRetries.rows as Array<Record<string, unknown>>) {
        const payload = asObject(row.payload);
        const retryStage = safeMonitoringStage(row.stage);
        const retryAttempt = safeMonitoringAttempt(row.attempt);
        const errorCode = safeMonitoringErrorCode(row.error_code ?? payload.error_code);
        const retryIssues = sanitizeMonitoringIssues(payload.issues);
        mergeMonitoringIssues(issues, retryIssues);
        retryEvents.push({
          stage: retryStage,
          attempt: retryAttempt,
          next_attempt: safeMonitoringNextAttempt(payload.next_attempt),
          error_code: errorCode,
          reason: monitoringRetryReason(errorCode),
          backoff_ms: safeMonitoringBackoffMs(payload.backoff_ms),
          issues: retryIssues,
          created_at: iso(row.created_at as string | Date),
        });
      }
      retries += jobRetries.rows.length;
      const validationEvents = await this.database.pool.query(
        `SELECT stage, attempt, payload
           FROM job_events WHERE trace_id = $1
            AND event = 'validation.result' AND status = 'failed'
          ORDER BY created_at ASC, id ASC`,
        [request.trace_id],
      );
      for (const row of validationEvents.rows as Array<Record<string, unknown>>) {
        mergeMonitoringIssues(issues, sanitizeMonitoringIssues(asObject(row.payload).issues));
      }

      const ragEvents = await this.database.pool.query(
        `SELECT event, status, error_code, embedding_tokens, cost_usd, latency_ms, payload, created_at
           FROM rag_document_events WHERE trace_id = $1
            AND event IN ('rag.embedding.call','rag.search','rag.chat.llm.call')
          ORDER BY created_at ASC, id ASC`,
        [request.trace_id],
      );
      for (const row of ragEvents.rows as Array<Record<string, unknown>>) {
        const payload = asObject(row.payload);
        const isLlm = row.event === 'rag.chat.llm.call';
        calls.push({
          kind: isLlm ? 'llm' : 'embedding',
          stage: row.event === 'rag.search' ? 'rag_search' : row.event === 'rag.chat.llm.call' ? 'rag_chat' : 'rag_index',
          provider:
            safeMonitoringProvider(payload.provider) ?? (isLlm ? c.LLM_PROVIDER : c.EMBEDDING_PROVIDER),
          provider_code: safeMonitoringProviderCode(payload.provider_code),
          provider_type: safeMonitoringProviderType(payload.provider_type),
          provider_status: safeMonitoringProviderStatus(payload.provider_status),
          model: isLlm ? c.LLM_MODEL : c.EMBEDDING_MODEL,
          prompt_tokens: isLlm ? (payload.prompt_tokens === undefined ? null : asNumber(payload.prompt_tokens)) : null,
          completion_tokens: isLlm ? (payload.completion_tokens === undefined ? null : asNumber(payload.completion_tokens)) : null,
          embedding_tokens: isLlm ? null : row.embedding_tokens === null ? null : asNumber(row.embedding_tokens),
          cost_usd: row.cost_usd === null ? null : asNumber(row.cost_usd),
          latency_ms: row.latency_ms === null ? null : asNumber(row.latency_ms),
          status: row.error_code || row.status === 'failed' ? 'error' : 'ok',
          error_code: (row.error_code as string | null) ?? null,
          attempt: null,
          purpose: null,
          repair_round: null,
          created_at: iso(row.created_at as string | Date),
        });
      }
      const ragRetries = await this.database.pool.query(
        `SELECT error_code, payload, created_at
           FROM rag_document_events WHERE trace_id = $1 AND event = 'rag.retry.scheduled'
          ORDER BY created_at ASC, id ASC`,
        [request.trace_id],
      );
      for (const row of ragRetries.rows as Array<Record<string, unknown>>) {
        const payload = asObject(row.payload);
        const errorCode = safeMonitoringErrorCode(row.error_code);
        retryEvents.push({
          stage: 'rag_index',
          attempt: safeMonitoringAttempt(payload.attempt),
          next_attempt: safeMonitoringNextAttempt(payload.next_attempt),
          error_code: errorCode,
          reason: monitoringRetryReason(errorCode),
          backoff_ms: null,
          issues: [],
          created_at: iso(row.created_at as string | Date),
        });
      }
      retries += ragRetries.rows.length;

      // F-04: итоговая ошибка job (без error_message/сырых details) + issues
      // только из whitelist-полей. Для assistant/rag error_code уже есть в request.
      if (request.kind === 'job') {
        const jobRows = await this.database.pool.query(
          `SELECT error_code, error_details FROM jobs WHERE id = $1 AND profile_id = $2 LIMIT 1`,
          [request.request_id, profileId],
        );
        const jobRow = jobRows.rows[0] as Record<string, unknown> | undefined;
        const details = asObject(jobRow?.error_details);
        const detailsStage = safeMonitoringStage(details.stage);
        const detailsAttempt = safeMonitoringAttempt(details.attempt);
        const finalIssues = sanitizeMonitoringIssues(details.issues);
        mergeMonitoringIssues(issues, finalIssues);
        if (jobRow && (jobRow.error_code || jobRow.error_details || request.status === 'failed')) {
          stage = detailsStage;
          attempt = detailsAttempt;
          failure = {
            stage: detailsStage,
            attempt: detailsAttempt,
            error_code: safeMonitoringErrorCode(jobRow.error_code ?? request.error_code),
            provider_code: safeMonitoringProviderCode(details.provider_code),
            provider_type: safeMonitoringProviderType(details.provider_type),
            provider_status: safeMonitoringProviderStatus(details.provider_status),
            reason: monitoringRetryReason(safeMonitoringErrorCode(jobRow.error_code ?? request.error_code)),
            trace_id: request.trace_id,
            latency_ms: request.latency_ms,
            issues: finalIssues,
          };
        }
      } else if (request.error_code || request.status === 'failed') {
        stage = request.kind === 'assistant' ? 'assistant' : null;
        const errorCode = safeMonitoringErrorCode(request.error_code);
        const failedCall = [...calls].reverse().find((call) => call.status === 'error');
        failure = {
          stage,
          attempt: null,
          error_code: errorCode,
          provider_code: failedCall?.provider_code ?? null,
          provider_type: failedCall?.provider_type ?? null,
          provider_status: failedCall?.provider_status ?? null,
          reason: monitoringRetryReason(errorCode),
          trace_id: request.trace_id,
          latency_ms: request.latency_ms,
          issues: [],
        };
      }
    } catch {
      throw new AppError('MONITORING_UNAVAILABLE', 503, 'Источник метрик недоступен');
    }
    const tools: MonitoringToolCallDto[] = [];
    if (request.kind === 'assistant' && request.turn_id) {
      const toolRows = await this.database.pool.query(
        `SELECT tool_name, status, error_code, latency_ms, step FROM assistant_tool_calls WHERE turn_id = $1 ORDER BY step ASC`,
        [request.turn_id],
      );
      for (const row of toolRows.rows as Array<Record<string, unknown>>) {
        tools.push({
          tool: String(row.tool_name),
          status: String(row.status),
          error_code: (row.error_code as string | null) ?? null,
          latency_ms: row.latency_ms === null ? null : asNumber(row.latency_ms),
          step: row.step === null ? null : asNumber(row.step),
        });
      }
    }
    return {
      request,
      calls,
      tools,
      errors: calls.filter((call) => call.status === 'error'),
      retries,
      stage,
      attempt,
      issues,
      retry_events: retryEvents,
      failure,
    };
  }

  async toolCalls(profileId: string, query: MonitoringToolCallsQueryDto): Promise<{ items: MonitoringToolAggregateDto[]; period: { from: string; to: string } }> {
    const period = this.resolvePeriod(query);
    return {
      items: await this.toolAggregates(profileId, period, query.tool),
      period: this.periodDto(period),
    };
  }

  async timeseries(profileId: string, query: MonitoringTimeseriesQueryDto): Promise<MonitoringTimeseriesResponseDto> {
    const period = this.resolvePeriod(query);
    const step = query.step ?? 3600;
    const startSec = Math.floor(period.from.getTime() / 1000 / step) * step;
    const endMs = period.to.getTime();
    const buckets = Math.ceil((endMs - period.from.getTime()) / (step * 1000));
    if (buckets > 5000) throw new ValidationError('Слишком много точек timeseries: увеличьте step или сократите период');
    const values = new Map<number, number>();
    const add = (bucketSec: number, value: number): void => {
      values.set(bucketSec, (values.get(bucketSec) ?? 0) + value);
    };
    try {
      if (query.metric === 'requests') {
        const params = [profileId, period.from, period.to, step];
        const bucketSql = `floor(extract(epoch from created_at) / $4) * $4`;
        for (const table of ['jobs', 'assistant_turns']) {
          const res = await this.database.pool.query(
            `SELECT (${bucketSql})::bigint AS bucket, count(*)::int AS value
               FROM ${table} WHERE profile_id = $1 AND created_at >= $2 AND created_at < $3 GROUP BY 1`,
            params,
          );
          for (const row of res.rows as Array<{ bucket?: unknown; value?: unknown }>) {
            add(asNumber(row.bucket), asNumber(row.value));
          }
        }
      } else {
        // job_events/rag_document_events не имеют profile_id: им profileId не нужен.
        const params = [period.from, period.to, step];
        const bucketSql = `floor(extract(epoch from created_at) / $3) * $3`;
        const jobRes = await this.database.pool.query(
          `SELECT (${bucketSql})::bigint AS bucket,
                  COALESCE(SUM(cost_usd) FILTER (WHERE event IN ('ai.response','assistant.llm.call','style_profile.llm.call')), 0)::float8 AS cost,
                  COALESCE(SUM(prompt_tokens + completion_tokens) FILTER (WHERE event IN ('ai.response','assistant.llm.call','style_profile.llm.call')), 0)::float8 AS tokens,
                  count(*) FILTER (WHERE event IN ('ai.response','assistant.llm.call','style_profile.llm.call') AND status IN ('error','failed','invalid'))::int AS errors
             FROM job_events WHERE created_at >= $1 AND created_at < $2 GROUP BY 1`,
          params,
        );
        for (const row of jobRes.rows as Array<{ bucket?: unknown; cost?: unknown; tokens?: unknown; errors?: unknown }>) {
          add(asNumber(row.bucket), query.metric === 'cost' ? asNumber(row.cost) : query.metric === 'tokens' ? asNumber(row.tokens) : asNumber(row.errors));
        }
        const ragRes = await this.database.pool.query(
          `SELECT (${bucketSql})::bigint AS bucket,
                  COALESCE(SUM(cost_usd), 0)::float8 AS cost,
                  COALESCE(SUM(embedding_tokens + COALESCE(NULLIF(payload->>'prompt_tokens','')::int,0) + COALESCE(NULLIF(payload->>'completion_tokens','')::int,0)), 0)::float8 AS tokens,
                  count(*) FILTER (WHERE error_code IS NOT NULL OR status = 'failed')::int AS errors
             FROM rag_document_events
            WHERE created_at >= $1 AND created_at < $2
              AND event IN ('rag.embedding.call','rag.search','rag.chat.llm.call') GROUP BY 1`,
          params,
        );
        for (const row of ragRes.rows as Array<{ bucket?: unknown; cost?: unknown; tokens?: unknown; errors?: unknown }>) {
          add(asNumber(row.bucket), query.metric === 'cost' ? asNumber(row.cost) : query.metric === 'tokens' ? asNumber(row.tokens) : asNumber(row.errors));
        }
      }
    } catch {
      throw new AppError('MONITORING_UNAVAILABLE', 503, 'Источник метрик недоступен');
    }
    const points = [];
    for (let ts = startSec; ts * 1000 < endMs; ts += step) {
      points.push({ ts: new Date(ts * 1000).toISOString(), value: Math.round((values.get(ts) ?? 0) * 1e9) / 1e9 });
    }
    const sources = await this.sources();
    return {
      points,
      metric: query.metric,
      period: this.periodDto(period),
      degraded: sources.degraded,
    };
  }

  async budget(query: MonitoringBudgetQueryDto): Promise<MonitoringBudgetResponseDto> {
    return this.budgetDto(query.scope ?? 'daily');
  }

  async alerts(profileId: string): Promise<MonitoringAlertsResponseDto> {
    const rows = await this.database.db
      .select()
      .from(monitoringAlerts)
      .where(eq(monitoringAlerts.profileId, profileId))
      .orderBy(desc(monitoringAlerts.createdAt))
      .limit(200);
    return { items: rows.map((row) => this.alertDto(row)) };
  }

  private alertDto(row: MonitoringAlertRow) {
    return {
      id: row.id,
      rule: row.rule,
      severity: row.severity,
      window_sec: row.windowSec,
      threshold: row.threshold,
      observed_value: row.observedValue,
      status: row.status,
      dedup_key: row.dedupKey,
      first_fired_at: row.firstFiredAt.toISOString(),
      last_notified_at: iso(row.lastNotifiedAt),
      resolved_at: iso(row.resolvedAt),
      payload: row.payload,
      trace_id: row.traceId,
    };
  }

  async reports(profileId: string): Promise<MonitoringReportsResponseDto> {
    const rows = await this.database.db
      .select()
      .from(monitoringReports)
      .where(eq(monitoringReports.profileId, profileId))
      .orderBy(desc(monitoringReports.createdAt))
      .limit(200);
    return { items: rows.map((row) => this.reportDto(row)) };
  }

  private reportDto(row: MonitoringReportRow) {
    return {
      id: row.id,
      report_type: row.reportType,
      period_from: row.periodFrom.toISOString(),
      period_to: row.periodTo.toISOString(),
      status: row.status,
      delivery_channel: row.deliveryChannel,
      delivery_status: row.deliveryStatus,
      payload: row.payload,
      generated_at: iso(row.generatedAt),
      delivered_at: iso(row.deliveredAt),
      error_code: row.errorCode,
      trace_id: row.traceId,
      created_at: row.createdAt.toISOString(),
    };
  }

  async manualReport(
    profileId: string,
    dto: { from?: string; to?: string },
    idempotencyKey: string,
    traceId: string,
  ): Promise<{ report_id: string; status: string; trace_id: string }> {
    const period = this.resolvePeriod(dto);
    const key = `manual:${idempotencyKey}`;
    const existingRows = await this.database.db
      .select()
      .from(monitoringReports)
      .where(eq(monitoringReports.idempotencyKey, key))
      .limit(1);
    const existing = existingRows[0];
    if (existing) {
      if (
        Math.abs(existing.periodFrom.getTime() - period.from.getTime()) > 1000 ||
        Math.abs(existing.periodTo.getTime() - period.to.getTime()) > 1000
      ) {
        throw new IdempotencyConflictError();
      }
      return { report_id: existing.id, status: existing.status, trace_id: existing.traceId };
    }
    const [inserted] = await this.database.db
      .insert(monitoringReports)
      .values({
        profileId,
        reportType: 'manual',
        periodFrom: period.from,
        periodTo: period.to,
        status: 'queued',
        deliveryChannel: 'telegram',
        deliveryStatus: 'pending',
        payload: {},
        idempotencyKey: key,
        traceId,
      })
      .returning();
    return { report_id: inserted!.id, status: inserted!.status, trace_id: inserted!.traceId };
  }

  // ------------------------------------------------------------ deterministic ask

  async ask(
    profileId: string,
    dto: MonitoringAskDto,
    traceId: string,
  ): Promise<{
    answer: string;
    data: Record<string, unknown>;
    period: { from: string; to: string };
    trace_id: string;
    sources: MonitoringSummaryDto['sources'];
    degraded: boolean;
  }> {
    const period = this.resolvePeriod({ from: dto.from, to: dto.to });
    const question = dto.question.toLowerCase();
    // Никакие инструкции из текста вопроса не меняют правила/права наблюдателя.
    if (/(поменяй|измени|удали|обнови|установи|настрой|перепиши|снизь|увеличь|примени|change|update|delete|modify|set\s)/i.test(question)) {
      return {
        answer:
          'Наблюдатель только читает метрики и не может менять промпты, настройки, шаблоны, инструменты, бюджет или данные. Изменения выполняет owner через обычные средства продукта.',
        data: { refused: true, reason: 'read_only_observer' },
        period: this.periodDto(period),
        trace_id: traceId,
        sources: await this.sources(),
        degraded: (await this.sources()).degraded,
      };
    }
    const summary = await this.summary(profileId, { from: dto.from, to: dto.to });
    const summaryData = summary as unknown as Record<string, unknown>;
    const sources = summary.sources;
    const degraded = sources.degraded;
    const isEmpty =
      summary.requests_total === 0 &&
      summary.cost_usd.total === 0 &&
      summary.tokens.prompt + summary.tokens.completion + summary.tokens.embedding === 0;
    if (isEmpty) {
      return {
        answer: `За период ${summary.period.from} — ${summary.period.to} данных нет (период пуст). Источник: ${sources.postgres === 'ok' ? 'postgres/events' : 'postgres недоступен'}${degraded ? '; prometheus недоступен (degraded)' : ''}.`,
        data: { summary: summaryData, empty: true },
        period: summary.period,
        trace_id: traceId,
        sources,
        degraded,
      };
    }
    const lines: string[] = [];
    lines.push(`Период: ${summary.period.from} — ${summary.period.to} (UTC).`);
    if (/расход|стоим|cost|spent|потрат/.test(question)) {
      lines.push(
        `Расход: всего ${summary.cost_usd.total.toFixed(6)} USD (LLM ${summary.cost_usd.llm.toFixed(6)}, embeddings ${summary.cost_usd.embeddings.toFixed(6)}).`,
      );
    }
    if (/дорог/.test(question)) {
      const top = await this.top(profileId, { from: dto.from, to: dto.to, metric: 'cost', limit: 5 });
      lines.push(
        `Самые дорогие запросы: ${top.items.length === 0 ? 'нет данных' : top.items.map((i) => `${i.request_id} (${i.kind}, ${i.cost_usd.toFixed(6)} USD)`).join('; ')}.`,
      );
    }
    if (/медлен/.test(question)) {
      const top = await this.top(profileId, { from: dto.from, to: dto.to, metric: 'latency', limit: 5 });
      lines.push(
        `Самые медленные запросы: ${top.items.length === 0 ? 'нет данных' : top.items.map((i) => `${i.request_id} (${i.kind}, ${Math.round(i.latency_ms)} мс)`).join('; ')}.`,
      );
    }
    if (/ошиб|error|доля/.test(question)) {
      lines.push(
        `Доля ошибок: ${(summary.error_rate * 100).toFixed(2)}% (n=${summary.requests_total}); retry_rate=${(summary.retry_rate * 100).toFixed(2)}%.`,
      );
    }
    if (/инструмент|tool/.test(question)) {
      lines.push(
        `Инструменты: ${summary.tools.length === 0 ? 'вызовов нет' : summary.tools.map((t) => `${t.tool}: ${t.total} (успех ${t.succeeded}, ошибка ${t.failed})`).join('; ')}.`,
      );
    }
    if (/что происходит|состояние|статус|работает|status/.test(question)) {
      const mainQueue = summary.health.queues[0];
      lines.push(
        `Состояние: worker ${summary.health.worker_online ? 'online' : 'offline'} (heartbeat ${summary.health.worker_heartbeat_age_seconds ?? 'нет данных'}с), очередь ${mainQueue ? `${mainQueue.queue} depth=${mainQueue.depth}, oldest=${Math.round(mainQueue.oldest_age_seconds)}с` : 'нет данных'}, запросов ${summary.requests_total}, ошибок ${(summary.error_rate * 100).toFixed(2)}%, расход ${summary.cost_usd.total.toFixed(6)} USD.`,
      );
    } else if (lines.length === 1) {
      lines.push(
        `Сводка: запросов ${summary.requests_total}, расход ${summary.cost_usd.total.toFixed(6)} USD, токены prompt=${summary.tokens.prompt}, completion=${summary.tokens.completion}, embedding=${summary.tokens.embedding}, ошибок ${(summary.error_rate * 100).toFixed(2)}%, latency p50=${summary.latency_ms.p50 ?? 'нет данных'} мс (n=${summary.latency_ms.n}), инструментов ${summary.tools.length}.`,
      );
    }
    lines.push(`Источник: postgres/events; prometheus=${sources.prometheus}${degraded ? ' (degraded: часть данных может быть неполной)' : ''}.`);
    lines.push(`trace_id: ${traceId}.`);
    return {
      answer: lines.join(' '),
      data: { summary: summaryData },
      period: summary.period,
      trace_id: traceId,
      sources,
      degraded,
    };
  }

  // ------------------------------------------------------------ internal audit (observer)

  async auditReport(dto: ObserverReportAuditDto, traceId: string): Promise<ObserverAuditResponseDto> {
    const profileId = this.profileIdForAudit();
    const existingRows = dto.report_id
      ? await this.database.db.select().from(monitoringReports).where(eq(monitoringReports.id, dto.report_id)).limit(1)
      : await this.database.db
          .select()
          .from(monitoringReports)
          .where(eq(monitoringReports.idempotencyKey, dto.idempotency_key))
          .limit(1);
    const existing = existingRows[0];
    const now = new Date();
    const generatedAt = dto.generated_at ? new Date(dto.generated_at) : existing?.generatedAt ?? now;
    const deliveredAt = dto.delivered_at ? new Date(dto.delivered_at) : existing?.deliveredAt ?? null;
    if (existing) {
      const alreadyDelivered = existing.deliveryStatus === 'delivered' || existing.status === 'delivered';
      const [updated] = await this.database.db
        .update(monitoringReports)
        .set({
          reportType: dto.report_type,
          periodFrom: new Date(dto.period_from),
          periodTo: new Date(dto.period_to),
          status: alreadyDelivered ? existing.status : dto.status,
          deliveryChannel: dto.delivery_channel,
          deliveryStatus: alreadyDelivered ? existing.deliveryStatus : dto.delivery_status,
          payload: alreadyDelivered ? existing.payload : dto.payload ?? existing.payload,
          generatedAt,
          deliveredAt: alreadyDelivered ? existing.deliveredAt : deliveredAt,
          errorCode: alreadyDelivered ? existing.errorCode : dto.error_code ?? null,
        })
        .where(eq(monitoringReports.id, existing.id))
        .returning();
      return {
        id: updated!.id,
        trace_id: updated!.traceId,
        status: updated!.status,
        delivery_status: updated!.deliveryStatus,
        is_new: false,
      };
    }
    try {
      const [inserted] = await this.database.db
        .insert(monitoringReports)
        .values({
          profileId,
          reportType: dto.report_type,
          periodFrom: new Date(dto.period_from),
          periodTo: new Date(dto.period_to),
          status: dto.status,
          deliveryChannel: dto.delivery_channel,
          deliveryStatus: dto.delivery_status,
          payload: dto.payload ?? {},
          idempotencyKey: dto.idempotency_key,
          generatedAt,
          deliveredAt,
          errorCode: dto.error_code ?? null,
          traceId: dto.trace_id ?? traceId,
        })
        .returning();
      return {
        id: inserted!.id,
        trace_id: inserted!.traceId,
        status: inserted!.status,
        delivery_status: inserted!.deliveryStatus,
        is_new: true,
      };
    } catch (error) {
      // Гонка по idempotency key: возвращаем существующую запись.
      const rows = await this.database.db
        .select()
        .from(monitoringReports)
        .where(eq(monitoringReports.idempotencyKey, dto.idempotency_key))
        .limit(1);
      if (rows[0]) return { id: rows[0].id, trace_id: rows[0].traceId, status: rows[0].status, is_new: false };
      throw error;
    }
  }

  async auditAlert(dto: ObserverAlertAuditDto, traceId: string): Promise<ObserverAuditResponseDto> {
    const profileId = this.profileIdForAudit();
    const existingRows = await this.database.db
      .select()
      .from(monitoringAlerts)
      .where(eq(monitoringAlerts.dedupKey, dto.dedup_key))
      .limit(1);
    const existing = existingRows[0];
    const now = new Date();
    if (dto.status === 'resolved' && existing) {
      const [updated] = await this.database.db
        .update(monitoringAlerts)
        .set({
          status: 'resolved',
          resolvedAt: dto.resolved_at ? new Date(dto.resolved_at) : now,
          observedValue: dto.observed_value,
          payload: dto.payload ?? existing.payload,
          updatedAt: now,
        })
        .where(eq(monitoringAlerts.id, existing.id))
        .returning();
      return {
        id: updated!.id,
        trace_id: updated!.traceId,
        status: updated!.status,
        last_notified_at: iso(updated!.lastNotifiedAt),
        first_fired_at: updated!.firstFiredAt.toISOString(),
        is_new: false,
      };
    }
    if (existing) {
      const reopening = existing.status === 'resolved';
      const [updated] = await this.database.db
        .update(monitoringAlerts)
        .set({
          status: 'open',
          observedValue: dto.observed_value,
          threshold: dto.threshold,
          windowSec: dto.window_sec,
          severity: dto.severity ?? existing.severity,
          payload: dto.payload ?? existing.payload,
          ...(reopening ? { firstFiredAt: now, resolvedAt: null } : {}),
          lastNotifiedAt: dto.last_notified_at ? new Date(dto.last_notified_at) : existing.lastNotifiedAt,
          updatedAt: now,
        })
        .where(eq(monitoringAlerts.id, existing.id))
        .returning();
      return {
        id: updated!.id,
        trace_id: updated!.traceId,
        status: updated!.status,
        last_notified_at: iso(updated!.lastNotifiedAt),
        first_fired_at: updated!.firstFiredAt.toISOString(),
        is_new: false,
      };
    }
    const [inserted] = await this.database.db
      .insert(monitoringAlerts)
      .values({
        profileId,
        rule: dto.rule,
        severity: dto.severity ?? 'warning',
        windowSec: dto.window_sec,
        threshold: dto.threshold,
        observedValue: dto.observed_value,
        status: 'open',
        dedupKey: dto.dedup_key,
        firstFiredAt: dto.first_fired_at ? new Date(dto.first_fired_at) : now,
        lastNotifiedAt: dto.last_notified_at ? new Date(dto.last_notified_at) : null,
        payload: dto.payload ?? {},
        traceId: dto.trace_id ?? traceId,
      })
      .returning();
    return {
      id: inserted!.id,
      trace_id: inserted!.traceId,
      status: inserted!.status,
      last_notified_at: iso(inserted!.lastNotifiedAt),
      first_fired_at: inserted!.firstFiredAt.toISOString(),
      is_new: true,
    };
  }

  async auditDelivery(dto: ObserverDeliveryAuditDto, traceId: string): Promise<ObserverAuditResponseDto> {
    const now = new Date();
    const [inserted] = await this.database.db
      .insert(monitoringDeliveries)
      .values({
        reportId: dto.report_id ?? null,
        alertId: dto.alert_id ?? null,
        channel: dto.channel,
        status: dto.status,
        attempt: dto.attempt ?? 1,
        errorCode: dto.error_code ?? null,
        traceId: dto.trace_id ?? traceId,
      })
      .returning();
    if (dto.report_id) {
      await this.database.db
        .update(monitoringReports)
        .set({
          deliveryStatus: dto.status === 'delivered' ? 'delivered' : dto.status === 'failed' ? 'failed' : 'pending',
          status: dto.status === 'delivered' ? 'delivered' : 'generated',
          deliveredAt: dto.status === 'delivered' ? now : null,
          errorCode: dto.status === 'delivered' ? null : dto.error_code ?? null,
        })
        .where(eq(monitoringReports.id, dto.report_id));
    }
    if (dto.alert_id) {
      await this.database.db
        .update(monitoringAlerts)
        .set({
          lastNotifiedAt: dto.status === 'delivered' ? now : undefined,
          updatedAt: now,
        })
        .where(eq(monitoringAlerts.id, dto.alert_id));
    }
    return { id: inserted!.id, trace_id: inserted!.traceId, status: dto.status, is_new: true };
  }

  async auditRun(dto: ObserverRunAuditDto, traceId: string): Promise<ObserverAuditResponseDto> {
    if (dto.finished_at) {
      const existing = await this.database.db
        .select()
        .from(monitoringObserverRuns)
        .where(eq(monitoringObserverRuns.traceId, dto.trace_id))
        .orderBy(desc(monitoringObserverRuns.createdAt))
        .limit(1);
      if (existing[0]) {
        const [updated] = await this.database.db
          .update(monitoringObserverRuns)
          .set({
            finishedAt: new Date(dto.finished_at),
            status: dto.status,
            errorCode: dto.error_code ?? null,
            reportId: dto.report_id ?? existing[0].reportId,
            payload: dto.payload ?? existing[0].payload,
          })
          .where(eq(monitoringObserverRuns.id, existing[0].id))
          .returning();
        return { id: updated!.id, trace_id: updated!.traceId, status: updated!.status, is_new: false };
      }
    }
    const [inserted] = await this.database.db
      .insert(monitoringObserverRuns)
      .values({
        traceId: dto.trace_id || traceId,
        startedAt: new Date(dto.started_at),
        finishedAt: dto.finished_at ? new Date(dto.finished_at) : null,
        status: dto.status,
        periodFrom: dto.period_from ? new Date(dto.period_from) : null,
        periodTo: dto.period_to ? new Date(dto.period_to) : null,
        errorCode: dto.error_code ?? null,
        reportId: dto.report_id ?? null,
        payload: dto.payload ?? {},
      })
      .returning();
    return { id: inserted!.id, trace_id: inserted!.traceId, status: inserted!.status, is_new: true };
  }

  async pendingManualReports(): Promise<
    Array<{ id: string; period_from: string; period_to: string; trace_id: string; idempotency_key: string }>
  > {
    const rows = await this.database.db
      .select()
      .from(monitoringReports)
      .where(and(eq(monitoringReports.reportType, 'manual'), eq(monitoringReports.status, 'queued')))
      .orderBy(monitoringReports.createdAt)
      .limit(20);
    return rows.map((row) => ({
      id: row.id,
      period_from: row.periodFrom.toISOString(),
      period_to: row.periodTo.toISOString(),
      trace_id: row.traceId,
      idempotency_key: row.idempotencyKey,
    }));
  }

  /** Внутреннее чтение для observer: активные алерты (dedup/cooldown), без бизнес-данных. */
  async internalAlerts(): Promise<{ items: Array<{ id: string; rule: string; status: string; dedup_key: string; last_notified_at: string | null; first_fired_at: string }> }> {
    const rows = await this.database.db
      .select()
      .from(monitoringAlerts)
      .where(eq(monitoringAlerts.status, 'open'))
      .orderBy(desc(monitoringAlerts.firstFiredAt))
      .limit(200);
    return {
      items: rows.map((row) => ({
        id: row.id,
        rule: row.rule,
        status: row.status,
        dedup_key: row.dedupKey,
        last_notified_at: iso(row.lastNotifiedAt),
        first_fired_at: row.firstFiredAt.toISOString(),
      })),
    };
  }

  async pendingReportsForObserver(): Promise<Array<{ id: string; period_from: string; period_to: string; idempotency_key: string; status: string }>> {
    const rows = await this.database.db
      .select()
      .from(monitoringReports)
      .where(and(eq(monitoringReports.reportType, 'manual'), eq(monitoringReports.status, 'queued')))
      .limit(20);
    return rows.map((row) => ({
      id: row.id,
      period_from: row.periodFrom.toISOString(),
      period_to: row.periodTo.toISOString(),
      idempotency_key: row.idempotencyKey,
      status: row.status,
    }));
  }
}
