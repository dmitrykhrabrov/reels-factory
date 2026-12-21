import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { ASSISTANT_TOOL_NAMES } from '@reels/contracts';

type Labels = Record<string, string>;

const BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300];

const STAGES = ['idea', 'script', 'storyboard', 'assistant', 'style_profile', 'rag_chat', 'rag_index', 'rag_search', 'render', 'observer', 'other'];
const KINDS = ['llm', 'embedding', 'tool', 'other'];
const PROVIDERS = ['deepseek', 'fake', 'local', 'unknown', 'other'];
// Day 34 (FR-D34-06): pro/flash добавлены в закрытый список; неизвестная модель → other.
const MODELS = ['deepseek-chat', 'deepseek-v4-pro', 'deepseek-flash', 'intfloat/multilingual-e5-base', 'fake-llm', 'fake', 'unknown', 'other'];
const STATUSES = ['ok', 'error', 'pending', 'running', 'ready', 'failed', 'approved', 'rejected', 'other'];
const REASONS = ['AI_PROVIDER_ERROR', 'AI_TIMEOUT', 'AI_INVALID_OUTPUT', 'BUDGET_EXCEEDED', 'AI_QUEUE_TIMEOUT', 'RATE_LIMITED', 'RAG_EMBEDDING_ERROR', 'RAG_TIMEOUT', 'RENDER_FAILED', 'RENDER_TIMEOUT', 'WORKER_ERROR', 'ASSISTANT_TIMEOUT', 'ASSISTANT_LOOP_LIMIT', 'TOOL_TIMEOUT', 'TOOL_ERROR', 'other'];
const ERROR_CODES = [...REASONS, 'RAG_EXTRACTION_FAILED', 'RAG_NO_TEXT', 'RAG_PAGE_LIMIT_EXCEEDED', 'TOOL_VALIDATION_ERROR', 'TOOL_FORBIDDEN'];
/** Закрытый список эндпоинтов лимита/бюджета (метка endpoint, без путей с id). */
const RATE_LIMIT_ENDPOINTS = [
  'jobs_create',
  'assistant_chat',
  'style_profile_preview',
  'knowledge_reindex',
  'knowledge_document_reindex',
  'jobs_revise',
  'jobs_select_script',
  'other',
];
const QUEUES = ['reels-pipeline', 'reels-rag-index', 'reels-render', 'reels-observer'];
const SCOPES = ['daily', 'job', 'other'];
const RULES = ['error_spike', 'budget', 'worker_down', 'queue_backlog'];
const TOOLS = [...ASSISTANT_TOOL_NAMES, 'unknown'];

function pick(value: string | null | undefined, allowed: readonly string[], fallback = 'other'): string {
  if (value && allowed.includes(value)) return value;
  return fallback;
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function labelKey(labels: Labels): string {
  return Object.keys(labels)
    .sort()
    .map((k) => `${k}=${labels[k]}`)
    .join(',');
}

function formatLabels(labels: Labels, extra?: Labels): string {
  const all = { ...labels, ...(extra ?? {}) };
  const keys = Object.keys(all).sort();
  if (keys.length === 0) return '';
  return `{${keys.map((k) => `${k}="${escapeLabel(all[k] ?? '')}"`).join(',')}}`;
}

class CounterSeries {
  private readonly values = new Map<string, { labels: Labels; value: number }>();
  constructor(
    readonly name: string,
    readonly help: string,
    readonly labelNames: readonly string[],
  ) {}
  inc(labels: Labels, value = 1): void {
    const key = labelKey(labels);
    const existing = this.values.get(key);
    if (existing) existing.value += value;
    else this.values.set(key, { labels, value });
  }
  render(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    for (const { labels, value } of this.values.values()) {
      lines.push(`${this.name}${formatLabels(labels)} ${Number.isFinite(value) ? value : 0}`);
    }
    return lines;
  }
}

class GaugeSeries {
  private readonly values = new Map<string, { labels: Labels; value: number }>();
  constructor(
    readonly name: string,
    readonly help: string,
  ) {}
  set(labels: Labels, value: number): void {
    const key = labelKey(labels);
    this.values.set(key, { labels, value });
  }
  render(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} gauge`];
    for (const { labels, value } of this.values.values()) {
      lines.push(`${this.name}${formatLabels(labels)} ${Number.isFinite(value) ? value : 0}`);
    }
    return lines;
  }
}

class HistogramSeries {
  private readonly values = new Map<string, { labels: Labels; buckets: number[]; sum: number; count: number }>();
  constructor(
    readonly name: string,
    readonly help: string,
  ) {}
  observe(labels: Labels, value: number): void {
    const key = labelKey(labels);
    let entry = this.values.get(key);
    if (!entry) {
      entry = { labels, buckets: BUCKETS.map(() => 0), sum: 0, count: 0 };
      this.values.set(key, entry);
    }
    for (let i = 0; i < BUCKETS.length; i++) {
      if (value <= BUCKETS[i]!) entry.buckets[i] = (entry.buckets[i] ?? 0) + 1;
    }
    entry.sum += value;
    entry.count += 1;
  }
  render(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const entry of this.values.values()) {
      for (let i = 0; i < BUCKETS.length; i++) {
        lines.push(
          `${this.name}_bucket${formatLabels(entry.labels, { le: String(BUCKETS[i]) })} ${entry.buckets[i] ?? 0}`,
        );
      }
      lines.push(`${this.name}_bucket${formatLabels(entry.labels, { le: '+Inf' })} ${entry.count}`);
      lines.push(`${this.name}_sum${formatLabels(entry.labels)} ${entry.sum}`);
      lines.push(`${this.name}_count${formatLabels(entry.labels)} ${entry.count}`);
    }
    return lines;
  }
}

export interface JobEventMetricInput {
  event: string;
  stage?: string | null;
  status?: string | null;
  errorCode?: string | null;
  model?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  costUsd?: number | null;
  latencyMs?: number | null;
  payload?: Record<string, unknown> | null;
}

export interface RagEventMetricInput {
  event: string;
  status?: string | null;
  errorCode?: string | null;
  embeddingTokens?: number | null;
  costUsd?: number | null;
  latencyMs?: number | null;
  payload?: Record<string, unknown> | null;
}

/**
 * Low-cardinality Prometheus-метрики S3. Имена и labels зафиксированы TZ §2.3.
 * Никаких trace_id/job_id/user_id/текстов/аргументов в labels. Стоимость/токены
 * берутся из существующих событий S1/S2 (не пересчитываются другим способом).
 */
@Injectable()
export class PrometheusService {
  private readonly requests = new CounterSeries(
    'reels_ai_requests_total',
    'Вызовы модели/эмбеддингов по статусу',
    ['kind', 'stage', 'provider', 'model', 'status'],
  );
  private readonly tokens = new CounterSeries(
    'reels_ai_tokens_total',
    'Токены prompt/completion/embedding',
    ['kind', 'stage', 'provider', 'model', 'type'],
  );
  private readonly cost = new CounterSeries(
    'reels_ai_cost_usd_total',
    'Стоимость внешних AI-вызовов, USD (локальные embeddings = 0)',
    ['kind', 'stage', 'provider', 'model'],
  );
  private readonly duration = new HistogramSeries(
    'reels_ai_request_duration_seconds',
    'Latency вызова модели/эмбеддингов, секунды',
  );
  private readonly retries = new CounterSeries('reels_ai_retries_total', 'Повторы/retry', ['kind', 'stage', 'reason']);
  private readonly toolCalls = new CounterSeries('reels_tool_calls_total', 'Вызовы инструментов', ['tool', 'status']);
  private readonly errors = new CounterSeries('reels_ai_errors_total', 'Ошибки AI/эмбеддингов', ['kind', 'stage', 'error_code']);
  private readonly replays = new CounterSeries('reels_ai_requests_replayed_total', 'Идемпотентные replay', ['kind']);
  private readonly budgetUsed = new GaugeSeries('reels_budget_used_usd', 'Израсходовано за период бюджета');
  private readonly budgetLimit = new GaugeSeries('reels_budget_limit_usd', 'Лимит бюджета');
  private readonly budgetExceeded = new CounterSeries('reels_budget_exceeded_total', 'Отказы по бюджету', ['scope']);
  private readonly queueDepth = new GaugeSeries('reels_queue_depth', 'Глубина очереди');
  private readonly queueOldest = new GaugeSeries('reels_queue_oldest_age_seconds', 'Возраст старейшей задачи, секунды');
  private readonly renderJobs = new CounterSeries('reels_render_jobs_total', 'Рендеры по статусу', ['status']);
  private readonly renderDuration = new HistogramSeries('reels_render_duration_seconds', 'Длительность рендера, секунды');
  private readonly workerHeartbeatAge = new GaugeSeries('reels_worker_heartbeat_age_seconds', 'Возраст heartbeat worker, секунды');
  private readonly workerUp = new GaugeSeries('reels_worker_up', 'Worker online по heartbeat');
  private readonly observerRuns = new CounterSeries('reels_observer_runs_total', 'Запуски observer', ['status']);
  private readonly observerDeliveries = new CounterSeries('reels_observer_deliveries_total', 'Доставка отчётов/алертов', ['channel', 'status']);
  private readonly observerAlerts = new CounterSeries('reels_observer_alerts_fired_total', 'Срабатывания алертов', ['rule']);
  // Day 34 (FR-D34-17/36): кэш, лимит, семафор, таймауты очереди. Только закрытые списки.
  private readonly cacheRequests = new CounterSeries(
    'reels_ai_cache_requests_total',
    'Обращения к кэшу AI-ответов (hit/miss)',
    ['result', 'kind', 'stage'],
  );
  private readonly queueTimeouts = new CounterSeries(
    'reels_ai_queue_timeouts_total',
    'Job не дождался обработки в очереди (AI_QUEUE_TIMEOUT)',
    [],
  );
  private readonly rateLimitRejected = new CounterSeries(
    'reels_rate_limit_rejected_total',
    'Отклонённые AI-запросы/бюджет по эндпоинту',
    ['endpoint'],
  );
  private readonly semaphoreInFlight = new GaugeSeries('reels_ai_semaphore_in_flight', 'LLM-вызовы API в работе (семафор)');
  private readonly semaphoreWait = new HistogramSeries('reels_ai_semaphore_wait_seconds', 'Ожидание семафора LLM API, секунды');

  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
  ) {}

  private aiLabels(kind: string, stage: string | null | undefined, provider: string, model: string | null | undefined): Labels {
    const c = this.config.get();
    return {
      kind: pick(kind, KINDS),
      stage: pick(stage, STAGES),
      provider: pick(provider, PROVIDERS, 'unknown'),
      model: pick(model ?? (kind === 'embedding' ? c.EMBEDDING_MODEL : c.LLM_MODEL), MODELS, 'other'),
    };
  }

  private currentProvider(): string {
    return this.config.get().LLM_PROVIDER;
  }

  recordJobEvent(row: JobEventMetricInput): void {
    const payload = row.payload ?? {};
    if (row.event === 'ai.response' || row.event === 'assistant.llm.call' || row.event === 'style_profile.llm.call') {
      const kind = 'llm';
      const stage = row.event === 'assistant.llm.call' ? 'assistant' : row.event === 'style_profile.llm.call' ? 'style_profile' : row.stage;
      const labels = this.aiLabels(kind, stage, this.currentProvider(), row.model);
      const ok = row.status === 'ok' || row.status === 'completed';
      this.requests.inc({ ...labels, status: ok ? 'ok' : 'error' });
      if (row.promptTokens) this.tokens.inc({ ...labels, type: 'prompt' }, row.promptTokens);
      if (row.completionTokens) this.tokens.inc({ ...labels, type: 'completion' }, row.completionTokens);
      if (row.costUsd) this.cost.inc(labels, row.costUsd);
      if (row.latencyMs !== null && row.latencyMs !== undefined) this.duration.observe(labels, row.latencyMs / 1000);
      if (!ok) {
        const errorCode = pick(row.errorCode, ERROR_CODES);
        this.errors.inc({ kind, stage: labels.stage ?? 'other', error_code: errorCode });
        if (row.errorCode === 'BUDGET_EXCEEDED') {
          const scopeRaw = typeof payload.scope === 'string' ? payload.scope : 'daily';
          this.budgetExceeded.inc({ scope: pick(scopeRaw, SCOPES) });
        }
      }
    } else if (row.event === 'retry.scheduled') {
      this.retries.inc({
        kind: 'llm',
        stage: pick(row.stage, STAGES),
        reason: pick(row.errorCode, REASONS),
      });
    } else if (row.event === 'tool.call.completed' || row.event === 'tool.call.failed') {
      const toolName = typeof payload.tool_name === 'string' ? payload.tool_name : 'unknown';
      this.toolCalls.inc({
        tool: pick(toolName, TOOLS, 'unknown'),
        status: row.event === 'tool.call.completed' ? 'ok' : 'error',
      });
    } else if (row.event === 'ai.cache.hit') {
      // Day 34 (FR-D34-13/17, review 4): hit считается отдельно, без requests/cost;
      // stage/kind — из безопасного payload события; model — фактическая.
      const kind = pick(typeof payload.kind === 'string' ? payload.kind : 'llm', KINDS);
      const stage = pick(row.stage ?? (typeof payload.stage === 'string' ? payload.stage : null), STAGES);
      this.cacheRequests.inc({ result: 'hit', kind, stage });
    } else if (row.event === 'ai.queue_timeout') {
      // Day 34 (FR-D34-30/36): выбрана отдельная метрика reels_ai_queue_timeouts_total.
      this.queueTimeouts.inc({});
    }
  }

  /** Day 34: miss кэша (событие не пишется; метрика — из обёртки LLM). */
  recordCacheMiss(kind: string, stage: string | null | undefined): void {
    this.cacheRequests.inc({ result: 'miss', kind: pick(kind, KINDS), stage: pick(stage, STAGES) });
  }

  /** Day 34: hit кэша не из job-события (assistant/style-profile — не в job_events). */
  recordCacheHit(kind: string, stage: string | null | undefined): void {
    this.cacheRequests.inc({ result: 'hit', kind: pick(kind, KINDS), stage: pick(stage, STAGES) });
  }

  /** Day 34 (FR-D34-23/36): отказ по лимиту/бюджету (эндпоинт из закрытого списка). */
  incRateLimitRejected(endpoint: string): void {
    this.rateLimitRejected.inc({ endpoint: pick(endpoint, RATE_LIMIT_ENDPOINTS) });
  }

  /** Day 34 (FR-D34-32): текущее число LLM-вызовов API в работе. */
  setSemaphoreInFlight(value: number): void {
    this.semaphoreInFlight.set({}, value);
  }

  observeSemaphoreWait(seconds: number): void {
    this.semaphoreWait.observe({}, seconds);
  }

  recordRagEvent(row: RagEventMetricInput): void {
    const c = this.config.get();
    if (row.event === 'rag.embedding.call' || row.event === 'rag.search') {
      const kind = 'embedding';
      const stage = row.event === 'rag.search' ? 'rag_search' : 'rag_index';
      const labels = this.aiLabels(kind, stage, c.EMBEDDING_PROVIDER, c.EMBEDDING_MODEL);
      const ok = !row.errorCode && row.status !== 'failed';
      this.requests.inc({ ...labels, status: ok ? 'ok' : 'error' });
      if (row.embeddingTokens) this.tokens.inc({ ...labels, type: 'embedding' }, row.embeddingTokens);
      if (row.costUsd) this.cost.inc(labels, row.costUsd);
      if (row.latencyMs !== null && row.latencyMs !== undefined) this.duration.observe(labels, row.latencyMs / 1000);
      if (!ok) {
        this.errors.inc({ kind, stage, error_code: pick(row.errorCode, ERROR_CODES) });
        if (row.errorCode === 'BUDGET_EXCEEDED') this.budgetExceeded.inc({ scope: 'daily' });
      }
    } else if (row.event === 'rag.chat.llm.call') {
      const labels = this.aiLabels('llm', 'rag_chat', this.currentProvider(), c.LLM_MODEL);
      const ok = !row.errorCode && row.status !== 'failed';
      this.requests.inc({ ...labels, status: ok ? 'ok' : 'error' });
      const payload = row.payload ?? {};
      const prompt = typeof payload.prompt_tokens === 'number' ? payload.prompt_tokens : 0;
      const completion = typeof payload.completion_tokens === 'number' ? payload.completion_tokens : 0;
      if (prompt) this.tokens.inc({ ...labels, type: 'prompt' }, prompt);
      if (completion) this.tokens.inc({ ...labels, type: 'completion' }, completion);
      if (row.costUsd) this.cost.inc(labels, row.costUsd);
      if (row.latencyMs !== null && row.latencyMs !== undefined) this.duration.observe(labels, row.latencyMs / 1000);
      if (!ok) {
        const errorCode = pick(row.errorCode, ERROR_CODES);
        this.errors.inc({ kind: 'llm', stage: 'rag_chat', error_code: errorCode });
        if (row.errorCode === 'BUDGET_EXCEEDED') this.budgetExceeded.inc({ scope: 'daily' });
      }
    } else if (row.event === 'rag.retry.scheduled') {
      this.retries.inc({ kind: 'embedding', stage: 'rag_index', reason: pick(row.errorCode, REASONS) });
    }
  }

  incReplay(kind: 'job' | 'assistant' | 'rag_chat' | 'other'): void {
    this.replays.inc({ kind: pick(kind, KINDS) });
  }

  incRender(status: 'ok' | 'error' | 'other'): void {
    this.renderJobs.inc({ status: pick(status, STATUSES) });
  }

  observeRenderDuration(seconds: number): void {
    this.renderDuration.observe({}, seconds);
  }

  incBudgetExceeded(scope: string): void {
    this.budgetExceeded.inc({ scope: pick(scope, SCOPES) });
  }

  incObserverRun(status: string): void {
    this.observerRuns.inc({ status: pick(status, STATUSES) });
  }

  incObserverDelivery(status: string): void {
    this.observerDeliveries.inc({ channel: 'telegram', status: pick(status, STATUSES) });
  }

  incObserverAlert(rule: string): void {
    this.observerAlerts.inc({ rule: pick(rule, RULES) });
  }

  /** Обновляет DB-производные gauge (бюджет, очереди, heartbeat) при scrape. */
  async collectDbGauges(): Promise<void> {
    const c = this.config.get();
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    try {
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
      const used = Number((result.rows[0] as { total?: unknown } | undefined)?.total ?? 0);
      this.budgetUsed.set({ scope: 'daily' }, used);
      this.budgetLimit.set({ scope: 'daily' }, c.AI_DAILY_BUDGET_USD);
      this.budgetUsed.set({ scope: 'job' }, used);
      this.budgetLimit.set({ scope: 'job' }, c.AI_JOB_BUDGET_USD);
    } catch {
      // Источник недоступен: gauge не обновляем; /metrics не должен ронять приложение.
    }
    for (const queue of QUEUES) {
      try {
        const res = await this.database.pool.query(
          `SELECT count(*)::int AS depth,
                  COALESCE(EXTRACT(EPOCH FROM (now() - min(created_on)))::float8, 0) AS oldest
             FROM "${c.PG_BOSS_SCHEMA}".job
            WHERE name = $1 AND state IN ('created', 'retry')`,
          [queue],
        );
        const row = res.rows[0] as { depth?: unknown; oldest?: unknown } | undefined;
        this.queueDepth.set({ queue }, Number(row?.depth ?? 0));
        this.queueOldest.set({ queue }, Math.max(0, Number(row?.oldest ?? 0)));
      } catch {
        // pg-boss ещё не создан — нулевые значения не выдаём как факт о глубине:
        // просто не обновляем gauge.
      }
    }
    try {
      const res = await this.database.pool.query(
        `SELECT last_seen_at FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1`,
      );
      const lastSeen = (res.rows[0] as { last_seen_at?: Date | string } | undefined)?.last_seen_at;
      if (lastSeen) {
        const age = Math.max(0, (now.getTime() - new Date(lastSeen).getTime()) / 1000);
        const staleAfter = Math.max(60, 4 * c.WORKER_HEARTBEAT_MS) / 1000;
        this.workerHeartbeatAge.set({}, age);
        this.workerUp.set({}, age <= staleAfter ? 1 : 0);
      }
    } catch {
      // heartbeat — информационный сигнал.
    }
  }

  async render(): Promise<string> {
    const c = this.config.get();
    if (!c.METRICS_ENABLED) {
      return '# metrics disabled\n';
    }
    await this.collectDbGauges();
    const blocks: string[][] = [
      this.requests.render(),
      this.tokens.render(),
      this.cost.render(),
      this.duration.render(),
      this.retries.render(),
      this.toolCalls.render(),
      this.errors.render(),
      this.replays.render(),
      this.budgetUsed.render(),
      this.budgetLimit.render(),
      this.budgetExceeded.render(),
      this.queueDepth.render(),
      this.queueOldest.render(),
      this.renderJobs.render(),
      this.renderDuration.render(),
      this.workerHeartbeatAge.render(),
      this.workerUp.render(),
      this.observerRuns.render(),
      this.observerDeliveries.render(),
      this.observerAlerts.render(),
      this.cacheRequests.render(),
      this.queueTimeouts.render(),
      this.rateLimitRejected.render(),
      this.semaphoreInFlight.render(),
      this.semaphoreWait.render(),
    ];
    return `${blocks.map((b) => b.join('\n')).join('\n')}\n`;
  }
}
