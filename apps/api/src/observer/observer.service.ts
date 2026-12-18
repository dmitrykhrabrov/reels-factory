import { randomUUID } from 'node:crypto';
import type { ObserverConfig } from './observer-config';
import { ObserverMetrics } from './observer-metrics';
import { sendTelegramMessage, TelegramUnavailableError } from './telegram.client';
import type {
  MonitoringSummaryDto,
  MonitoringToolAggregateDto,
  MonitoringTopResponseDto,
} from '../monitoring/monitoring.dto';

export class ObserverHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ObserverHttpError';
  }
}

interface PendingReport {
  id: string;
  period_from: string;
  period_to: string;
  idempotency_key: string;
  status: string;
}

interface InternalAlert {
  id: string;
  rule: string;
  status: string;
  dedup_key: string;
  last_notified_at: string | null;
  first_fired_at: string;
}

interface ObserverDeps {
  fetchImpl?: typeof fetch;
  sendTelegram?: (text: string) => Promise<unknown>;
  log?: (obj: Record<string, unknown>, msg: string) => void;
}

const REPORT_TOP_N = 5;

function round(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Детерминированный observer (Q-S3-1=A, LLM нет):
 * - читает метрики только через read-only monitoring API (agent token);
 * - audit пишет только через внутренний endpoint (service token);
 * - сам формирует отчёт/алерты/ответы из чисел и шаблонов;
 * - доставка — Telegram-бот владельца, только исходящие (Q-S3-2).
 * Не является агентом-аналитиком промптов и не меняет настройки/tools/бюджет.
 */
export class ObserverService {
  private readonly fetchImpl: typeof fetch;
  private readonly sendTelegram: (text: string) => Promise<unknown>;
  private readonly log: (obj: Record<string, unknown>, msg: string) => void;
  private lastDegradedNotifyAt = 0;

  constructor(
    private readonly config: ObserverConfig,
    private readonly metrics: ObserverMetrics,
    deps: ObserverDeps = {},
  ) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.sendTelegram =
      deps.sendTelegram ?? ((text: string) => sendTelegramMessage(config, text, this.fetchImpl));
    this.log = deps.log ?? ((obj, msg) => console.log(JSON.stringify({ ...obj, msg })));
  }

  // ------------------------------------------------------------ HTTP

  private async apiFetch(url: string, token: string, init?: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        headers: {
          ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}),
          authorization: `Bearer ${token}`,
          ...(init?.headers ?? {}),
        },
        signal: AbortSignal.timeout(this.config.OBSERVER_HTTP_TIMEOUT_MS),
      });
    } catch {
      throw new ObserverHttpError(0, 'HTTP-источник недоступен');
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      const code =
        body && typeof body === 'object' && 'error' in body
          ? String((body as { error?: { code?: unknown } }).error?.code ?? `HTTP_${response.status}`)
          : `HTTP_${response.status}`;
      throw new ObserverHttpError(response.status, code);
    }
    return body;
  }

  private monitoringGet<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const url = new URL(`${this.config.MONITORING_API_URL.replace(/\/+$/, '')}${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return this.apiFetch(url.toString(), this.config.MONITORING_AGENT_TOKEN) as Promise<T>;
  }

  private internalPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
    return this.apiFetch(
      `${this.config.OBSERVER_AUDIT_API_URL.replace(/\/+$/, '')}/v1/internal/monitoring/observer/${path}`,
      this.config.OBSERVER_SERVICE_TOKEN,
      { method: 'POST', body: JSON.stringify(body) },
    ) as Promise<T>;
  }

  private internalGet<T>(path: string): Promise<T> {
    return this.apiFetch(
      `${this.config.OBSERVER_AUDIT_API_URL.replace(/\/+$/, '')}/v1/internal/monitoring/observer/${path}`,
      this.config.OBSERVER_SERVICE_TOKEN,
    ) as Promise<T>;
  }

  // ------------------------------------------------------------ metrics fetching

  private async fetchMetrics(period: { from: Date; to: Date }): Promise<{
    summary: MonitoringSummaryDto;
    topCost: MonitoringTopResponseDto;
    topLatency: MonitoringTopResponseDto;
    tools: MonitoringToolAggregateDto[];
  }> {
    const from = period.from.toISOString();
    const to = period.to.toISOString();
    const summary = await this.monitoringGet<MonitoringSummaryDto>('/v1/monitoring/summary', { from, to });
    const topCost = await this.monitoringGet<MonitoringTopResponseDto>('/v1/monitoring/top', {
      metric: 'cost',
      limit: REPORT_TOP_N,
      from,
      to,
    });
    const topLatency = await this.monitoringGet<MonitoringTopResponseDto>('/v1/monitoring/top', {
      metric: 'latency',
      limit: REPORT_TOP_N,
      from,
      to,
    });
    const toolCalls = await this.monitoringGet<{ items: MonitoringToolAggregateDto[] }>('/v1/monitoring/tool-calls', {
      from,
      to,
    });
    return { summary, topCost, topLatency, tools: toolCalls.items };
  }

  private buildPayload(
    period: { from: Date; to: Date },
    data: {
      summary: MonitoringSummaryDto;
      topCost: MonitoringTopResponseDto;
      topLatency: MonitoringTopResponseDto;
      tools: MonitoringToolAggregateDto[];
    },
  ): Record<string, unknown> {
    return {
      period: { from: period.from.toISOString(), to: period.to.toISOString() },
      requests_total: data.summary.requests_total,
      cost_usd: data.summary.cost_usd,
      tokens: data.summary.tokens,
      latency_ms: data.summary.latency_ms,
      error_rate: data.summary.error_rate,
      retry_rate: data.summary.retry_rate,
      budget: data.summary.budget,
      health: data.summary.health,
      sources: data.summary.sources,
      top_cost: data.topCost.items.map((item) => ({
        request_id: item.request_id,
        kind: item.kind,
        cost_usd: item.cost_usd,
        tokens: item.tokens,
      })),
      top_latency: data.topLatency.items.map((item) => ({
        request_id: item.request_id,
        kind: item.kind,
        latency_ms: item.latency_ms,
      })),
      tools: data.tools.map((tool) => ({
        tool: tool.tool,
        total: tool.total,
        succeeded: tool.succeeded,
        failed: tool.failed,
        latency_ms: tool.latency_ms,
      })),
    };
  }

  /** Детерминированный текст сводки (без секретов/ПД/текстов/промптов). */
  buildReportText(
    data: {
      summary: MonitoringSummaryDto;
      topCost: MonitoringTopResponseDto;
      topLatency: MonitoringTopResponseDto;
      tools: MonitoringToolAggregateDto[];
    },
    traceId: string,
  ): string {
    const s = data.summary;
    const lines: string[] = [];
    lines.push(`Reels Factory — сводка observer`);
    lines.push(`Период UTC: ${s.period.from} — ${s.period.to}`);
    lines.push(
      `Расход USD: всего ${round(s.cost_usd.total)}, LLM ${round(s.cost_usd.llm)}, embeddings ${round(s.cost_usd.embeddings)}`,
    );
    lines.push(
      `Токены: prompt ${s.tokens.prompt}, completion ${s.tokens.completion}, embedding ${s.tokens.embedding}`,
    );
    lines.push(`Запросов: ${s.requests_total}; доля ошибок ${(s.error_rate * 100).toFixed(2)}%; retry_rate ${(s.retry_rate * 100).toFixed(2)}%`);
    lines.push(
      `Latency мс: p50 ${s.latency_ms.p50 ?? 'н/д'}, p95 ${s.latency_ms.p95 ?? 'н/д'}, p99 ${s.latency_ms.p99 ?? 'н/д'} (n=${s.latency_ms.n})`,
    );
    lines.push(
      `Самые дорогие: ${data.topCost.items.length === 0 ? 'нет данных' : data.topCost.items.map((i) => `${i.request_id} (${i.kind}, ${round(i.cost_usd)} USD)`).join('; ')}`,
    );
    lines.push(
      `Самые медленные: ${data.topLatency.items.length === 0 ? 'нет данных' : data.topLatency.items.map((i) => `${i.request_id} (${i.kind}, ${Math.round(i.latency_ms)} мс)`).join('; ')}`,
    );
    lines.push(
      `Инструменты: ${data.tools.length === 0 ? 'вызовов нет' : data.tools.map((t) => `${t.tool}: ${t.total} (ok ${t.succeeded}, error ${t.failed})`).join('; ')}`,
    );
    lines.push(
      `Бюджет: ${round(s.budget.used_usd)} / ${round(s.budget.limit_usd)} USD (ratio ${round(s.budget.ratio, 4)}${s.budget.exceeded ? ', превышен' : ''})`,
    );
    const mainQueue = s.health.queues[0];
    lines.push(
      `Health: worker ${s.health.worker_online ? 'online' : 'offline'} (heartbeat ${s.health.worker_heartbeat_age_seconds ?? 'н/д'}с)` +
        (mainQueue
          ? `; очередь ${mainQueue.queue}: depth ${mainQueue.depth}, oldest ${Math.round(mainQueue.oldest_age_seconds)}с`
          : '') +
        `; очередей в срезе: ${s.health.queues.length}`,
    );
    lines.push(
      `Источник: postgres/events; prometheus=${s.sources.prometheus}${s.sources.degraded ? ' (DEGRADED: данные неполные)' : ''}. trace_id: ${traceId}`,
    );
    return lines.join('\n');
  }

  // ------------------------------------------------------------ delivery

  private async deliver(
    target: { reportId?: string; alertId?: string },
    text: string,
    traceId: string,
  ): Promise<boolean> {
    const maxAttempts = this.config.OBSERVER_DELIVERY_MAX_ATTEMPTS;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await this.sendTelegram(text);
        await this.internalPost('deliveries', {
          ...(target.reportId ? { report_id: target.reportId } : {}),
          ...(target.alertId ? { alert_id: target.alertId } : {}),
          channel: 'telegram',
          status: 'delivered',
          attempt,
          trace_id: traceId,
        }).catch(() => undefined);
        this.metrics.incDelivery('delivered');
        return true;
      } catch (error) {
        const code = error instanceof TelegramUnavailableError ? error.code : 'DELIVERY_ERROR';
        await this.internalPost('deliveries', {
          ...(target.reportId ? { report_id: target.reportId } : {}),
          ...(target.alertId ? { alert_id: target.alertId } : {}),
          channel: 'telegram',
          status: 'failed',
          attempt,
          error_code: code,
          trace_id: traceId,
        }).catch(() => undefined);
        this.metrics.incDelivery('failed');
        this.log({ event: 'observer.delivery.failed', attempt, errorCode: code, traceId }, 'telegram delivery failed');
        if (attempt < maxAttempts) {
          await new Promise((resolve) =>
            setTimeout(resolve, this.config.OBSERVER_DELIVERY_RETRY_BASE_MS * 2 ** (attempt - 1)),
          );
        }
      }
    }
    return false;
  }

  // ------------------------------------------------------------ reports

  private async auditRunComplete(input: {
    traceId: string;
    startedAt: Date;
    status: 'completed' | 'failed';
    periodFrom: Date;
    periodTo: Date;
    errorCode?: string;
    reportId?: string;
    payload?: Record<string, unknown>;
  }): Promise<void> {
    await this.internalPost('runs', {
      trace_id: input.traceId,
      started_at: input.startedAt.toISOString(),
      finished_at: new Date().toISOString(),
      status: input.status,
      period_from: input.periodFrom.toISOString(),
      period_to: input.periodTo.toISOString(),
      ...(input.errorCode ? { error_code: input.errorCode } : {}),
      ...(input.reportId ? { report_id: input.reportId } : {}),
      payload: input.payload ?? {},
    }).catch((error: unknown) => {
      this.log({ error: error instanceof Error ? error.name : 'unknown' }, 'observer run audit failed');
    });
  }

  async runScheduledReport(now = new Date()): Promise<{ reportId: string | null; status: string }> {
    const to = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
    const from = new Date(to.getTime() - this.config.OBSERVER_REPORT_PERIOD_HOURS * 60 * 60 * 1000);
    const traceId = randomUUID();
    const startedAt = new Date();
    const idempotencyKey = `scheduled:${from.toISOString()}:${to.toISOString()}`;
    let reportId: string | null = null;
    try {
      const data = await this.fetchMetrics({ from, to });
      const payload = this.buildPayload({ from, to }, data);
      const text = this.buildReportText(data, traceId);
      const audit = await this.internalPost<{
        id: string;
        status: string;
        delivery_status?: string;
        is_new?: boolean;
      }>('reports', {
        report_type: 'scheduled',
        period_from: from.toISOString(),
        period_to: to.toISOString(),
        status: 'generated',
        delivery_channel: 'telegram',
        delivery_status: 'pending',
        payload,
        idempotency_key: idempotencyKey,
        generated_at: new Date().toISOString(),
        trace_id: traceId,
      });
      reportId = audit.id;
      this.log({ event: 'observer.report.generated', reportId, traceId }, 'scheduled report generated');
      if (audit.status === 'delivered' || audit.delivery_status === 'delivered') {
        this.log({ event: 'observer.report.delivered', reportId, traceId, duplicate: true }, 'report already delivered');
        await this.auditRunComplete({ traceId, startedAt, status: 'completed', periodFrom: from, periodTo: to, reportId });
        this.metrics.incRun('ok');
        return { reportId, status: 'delivered' };
      }
      const delivered = await this.deliver({ reportId }, text, traceId);
      await this.auditRunComplete({
        traceId,
        startedAt,
        status: delivered ? 'completed' : 'failed',
        periodFrom: from,
        periodTo: to,
        reportId,
        ...(delivered ? {} : { errorCode: 'DELIVERY_FAILED' }),
      });
      this.metrics.incRun(delivered ? 'ok' : 'failed');
      return { reportId, status: delivered ? 'delivered' : 'failed' };
    } catch (error) {
      const code = error instanceof ObserverHttpError ? `HTTP_${error.status || 'DOWN'}` : 'REPORT_FAILED';
      this.log({ event: 'observer.run.failed', errorCode: code, traceId }, 'scheduled report failed');
      // Мониторинг/API недоступен: честно сообщаем владельцу о деградации, не выдаём нули.
      if (Date.now() - this.lastDegradedNotifyAt > this.config.MONITORING_ALERT_COOLDOWN_SEC * 1000) {
        this.lastDegradedNotifyAt = Date.now();
        await this.sendTelegram(
          `Reels Factory observer: мониторинг/API недоступен или данные неполные (${code}); отчёт за период ${from.toISOString()} — ${to.toISOString()} не сформирован.`,
        ).catch(() => undefined);
      }
      await this.auditRunComplete({
        traceId,
        startedAt,
        status: 'failed',
        periodFrom: from,
        periodTo: to,
        ...(reportId ? { reportId } : {}),
        errorCode: code,
      });
      this.metrics.incRun('failed');
      return { reportId, status: 'failed' };
    }
  }

  async processPendingReports(): Promise<number> {
    let pending: PendingReport[] = [];
    try {
      const response = await this.internalGet<{ items: PendingReport[] }>('pending-reports');
      pending = response.items ?? [];
    } catch {
      return 0;
    }
    let processed = 0;
    for (const report of pending) {
      try {
        await this.processManualReport(report);
        processed += 1;
      } catch {
        // Следующий tik повторит; запись остаётся queued/visible.
      }
    }
    return processed;
  }

  private async processManualReport(report: PendingReport): Promise<void> {
    const from = new Date(report.period_from);
    const to = new Date(report.period_to);
    const traceId = report.idempotency_key.startsWith('manual:') ? randomUUID() : report.id;
    const startedAt = new Date();
    const data = await this.fetchMetrics({ from, to });
    const payload = this.buildPayload({ from, to }, data);
    const text = this.buildReportText(data, traceId);
    const audit = await this.internalPost<{ id: string; status: string; delivery_status?: string }>('reports', {
      report_id: report.id,
      report_type: 'manual',
      period_from: from.toISOString(),
      period_to: to.toISOString(),
      status: 'generated',
      delivery_channel: 'telegram',
      delivery_status: 'pending',
      payload,
      idempotency_key: report.idempotency_key,
      generated_at: new Date().toISOString(),
      trace_id: auditTraceFallback(traceId),
    });
    if (audit.status === 'delivered' || audit.delivery_status === 'delivered') {
      await this.auditRunComplete({ traceId, startedAt, status: 'completed', periodFrom: from, periodTo: to, reportId: report.id });
      return;
    }
    const delivered = await this.deliver({ reportId: report.id }, text, traceId);
    await this.auditRunComplete({
      traceId,
      startedAt,
      status: delivered ? 'completed' : 'failed',
      periodFrom: from,
      periodTo: to,
      reportId: report.id,
      ...(delivered ? {} : { errorCode: 'DELIVERY_FAILED' }),
    });
    this.metrics.incRun(delivered ? 'ok' : 'failed');
  }

  // ------------------------------------------------------------ alerts

  async evaluateAlerts(now = new Date()): Promise<{ fired: string[]; resolved: string[] }> {
    const traceId = randomUUID();
    const startedAt = new Date();
    const windowSec = this.config.MONITORING_ERROR_RATE_WINDOW_SEC;
    const from = new Date(now.getTime() - windowSec * 1000);
    const fired: string[] = [];
    const resolved: string[] = [];
    try {
      const summary = await this.monitoringGet<MonitoringSummaryDto>('/v1/monitoring/summary', {
        from: from.toISOString(),
        to: now.toISOString(),
      });
      const openAlerts = (
        await this.internalGet<{ items: InternalAlert[] }>('alerts').catch(() => ({ items: [] as InternalAlert[] }))
      ).items;
      const openByKey = new Map(openAlerts.map((a) => [a.dedup_key, a]));
      const cooldownMs = this.config.MONITORING_ALERT_COOLDOWN_SEC * 1000;
      const active = new Map<
        string,
        { rule: string; windowSec: number; threshold: number; observed: number; message: string; payload: Record<string, unknown> }
      >();
      if (
        summary.requests_total >= this.config.MONITORING_ALERT_MIN_REQUESTS &&
        summary.error_rate > this.config.MONITORING_ERROR_RATE_THRESHOLD
      ) {
        const dedup = `error_spike:${windowSec}:${this.config.MONITORING_ERROR_RATE_THRESHOLD}`;
        active.set(dedup, {
          rule: 'error_spike',
          windowSec,
          threshold: this.config.MONITORING_ERROR_RATE_THRESHOLD,
          observed: summary.error_rate,
          message: `[ALERT] error_spike: error_rate=${(summary.error_rate * 100).toFixed(2)}% (порог ${(this.config.MONITORING_ERROR_RATE_THRESHOLD * 100).toFixed(2)}%, окно ${windowSec}с, n=${summary.requests_total}, retry_rate=${(summary.retry_rate * 100).toFixed(2)}%). trace_id: ${traceId}`,
          payload: {
            error_rate: summary.error_rate,
            requests_total: summary.requests_total,
            window_sec: windowSec,
            error_codes: 'see monitoring events',
          },
        });
      }
      if (summary.budget.exceeded || summary.budget.ratio >= this.config.MONITORING_BUDGET_ALERT_RATIO) {
        const dedup = `budget:${this.config.MONITORING_BUDGET_ALERT_RATIO}:${summary.budget.scope}`;
        active.set(dedup, {
          rule: 'budget',
          windowSec,
          threshold: this.config.MONITORING_BUDGET_ALERT_RATIO,
          observed: summary.budget.ratio,
          message: `[ALERT] budget: used=${round(summary.budget.used_usd)} / limit=${round(summary.budget.limit_usd)} USD (ratio ${round(summary.budget.ratio, 4)}, порог ${this.config.MONITORING_BUDGET_ALERT_RATIO}${summary.budget.exceeded ? ', превышен' : ''}). trace_id: ${traceId}`,
          payload: {
            used_usd: summary.budget.used_usd,
            limit_usd: summary.budget.limit_usd,
            ratio: summary.budget.ratio,
            scope: summary.budget.scope,
          },
        });
      }
      if (!summary.health.worker_online) {
        const staleAfter = Math.max(60, 4 * this.config.WORKER_HEARTBEAT_MS_FOR_ALERTS) / 1000;
        const dedup = `worker_down:${staleAfter}`;
        active.set(dedup, {
          rule: 'worker_down',
          windowSec,
          threshold: staleAfter,
          observed: summary.health.worker_heartbeat_age_seconds ?? -1,
          message: `[ALERT] worker_down: worker_online=false, heartbeat_age=${summary.health.worker_heartbeat_age_seconds ?? 'н/д'}с (порог ${staleAfter}с); очередь ${summary.health.queues[0]?.queue ?? 'н/д'} depth=${summary.health.queues[0]?.depth ?? 'н/д'}, oldest=${Math.round(summary.health.queues[0]?.oldest_age_seconds ?? 0)}с. Observer жив. trace_id: ${traceId}`,
          payload: {
            worker_online: false,
            worker_heartbeat_age_seconds: summary.health.worker_heartbeat_age_seconds,
            queues: summary.health.queues.map((q) => ({ queue: q.queue, depth: q.depth, oldest_age_seconds: q.oldest_age_seconds })),
          },
        });
      }
      for (const queue of summary.health.queues) {
        if (queue.depth > 0 && queue.oldest_age_seconds > this.config.MONITORING_QUEUE_OLDEST_AGE_SEC) {
          const dedup = `queue_backlog:${queue.queue}:${this.config.MONITORING_QUEUE_OLDEST_AGE_SEC}`;
          active.set(dedup, {
            rule: 'queue_backlog',
            windowSec,
            threshold: this.config.MONITORING_QUEUE_OLDEST_AGE_SEC,
            observed: queue.oldest_age_seconds,
            message: `[ALERT] queue_backlog: queue=${queue.queue}, depth=${queue.depth}, oldest_age=${Math.round(queue.oldest_age_seconds)}с (порог ${this.config.MONITORING_QUEUE_OLDEST_AGE_SEC}с). trace_id: ${traceId}`,
            payload: { queue: queue.queue, depth: queue.depth, oldest_age_seconds: queue.oldest_age_seconds },
          });
        }
      }
      for (const [dedup, condition] of active) {
        const existing = openByKey.get(dedup);
        const audit = await this.internalPost<{
          id: string;
          status: string;
          is_new?: boolean;
          last_notified_at?: string | null;
        }>('alerts', {
          rule: condition.rule,
          severity: 'warning',
          window_sec: condition.windowSec,
          threshold: condition.threshold,
          observed_value: condition.observed,
          status: 'open',
          dedup_key: dedup,
          payload: condition.payload,
          trace_id: traceId,
        });
        const lastNotified = existing?.last_notified_at ? new Date(existing.last_notified_at).getTime() : null;
        const cooldownActive = lastNotified !== null && now.getTime() - lastNotified < cooldownMs;
        if (audit.is_new || !cooldownActive) {
          const sent = await this.deliver({ alertId: audit.id }, condition.message, traceId);
          if (sent) fired.push(condition.rule);
          this.metrics.incAlert(condition.rule);
        }
      }
      // resolved: открытые алерты, условия которых больше не активны
      for (const alert of openAlerts) {
        if (active.has(alert.dedup_key)) continue;
        await this.internalPost('alerts', {
          rule: alert.rule,
          window_sec: windowSec,
          threshold: 0,
          observed_value: 0,
          status: 'resolved',
          dedup_key: alert.dedup_key,
          trace_id: traceId,
        }).catch(() => undefined);
        const sent = await this.deliver(
          { alertId: alert.id },
          `[RESOLVED] ${alert.rule} (${alert.dedup_key}): условие алерта больше не выполняется. trace_id: ${traceId}`,
          traceId,
        ).catch(() => false);
        if (sent) resolved.push(alert.rule);
      }
      await this.auditRunComplete({
        traceId,
        startedAt,
        status: 'completed',
        periodFrom: from,
        periodTo: now,
        payload: { fired: fired.length, resolved: resolved.length },
      });
      this.metrics.incRun('ok');
      return { fired, resolved };
    } catch (error) {
      this.log(
        { event: 'observer.run.failed', error: error instanceof Error ? error.name : 'unknown', traceId },
        'alert evaluation failed',
      );
      if (Date.now() - this.lastDegradedNotifyAt > this.config.MONITORING_ALERT_COOLDOWN_SEC * 1000) {
        this.lastDegradedNotifyAt = Date.now();
        await this.sendTelegram(
          `Reels Factory observer: мониторинг недоступен/данные неполные — оценка алертов не выполнена (trace_id: ${traceId}).`,
        ).catch(() => undefined);
      }
      await this.auditRunComplete({
        traceId,
        startedAt,
        status: 'failed',
        periodFrom: from,
        periodTo: now,
        errorCode: 'MONITORING_UNAVAILABLE',
      });
      this.metrics.incRun('failed');
      return { fired, resolved };
    }
  }
}

function auditTraceFallback(traceId: string): string {
  // trace_id в internal API — uuid; manual idempotency key может быть не uuid.
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(traceId) ? traceId : randomUUID();
}
