import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  MonitoringAlertsResponseDto,
  MonitoringAskResponseDto,
  MonitoringBudgetResponseDto,
  MonitoringManualReportResponseDto,
  MonitoringReportsResponseDto,
  MonitoringRequestDetailDto,
  MonitoringRequestsResponseDto,
  MonitoringSummaryDto,
  MonitoringTopResponseDto,
} from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import { formatDateTime } from '../lib/format';
import {
  alertRuleLabel,
  alertStatusLabel,
  deliveryStatusLabel,
  formatInt,
  formatMs,
  formatPercent,
  formatRatio,
  formatUsd,
  periodLabel,
  periodLastHours,
  reportStatusLabel,
  reportTypeLabel,
  requestKindLabel,
  sourceStatusLabel,
} from '../lib/monitoring';
import { newIdempotencyKey } from '../lib/idempotency';
import type { UserRole } from '../lib/types';
import { ErrorNotice } from './ErrorNotice';

interface MonitoringPanelProps {
  role: UserRole;
}

export function MonitoringPanel({ role }: MonitoringPanelProps) {
  const isOwner = role === 'owner';

  const [period, setPeriod] = useState<{ from: string; to: string }>(() => periodLastHours(24));
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [activePreset, setActivePreset] = useState<string>('24h');
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [summary, setSummary] = useState<MonitoringSummaryDto | null>(null);
  const [topCost, setTopCost] = useState<MonitoringTopResponseDto | null>(null);
  const [topLatency, setTopLatency] = useState<MonitoringTopResponseDto | null>(null);
  const [alerts, setAlerts] = useState<MonitoringAlertsResponseDto | null>(null);
  const [reports, setReports] = useState<MonitoringReportsResponseDto | null>(null);
  const [budgetDaily, setBudgetDaily] = useState<MonitoringBudgetResponseDto | null>(null);
  const [budgetJob, setBudgetJob] = useState<MonitoringBudgetResponseDto | null>(null);

  const [kindFilter, setKindFilter] = useState<'' | 'job' | 'assistant' | 'rag_chat'>('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortFilter, setSortFilter] = useState<'created_at' | 'cost' | 'latency'>('created_at');
  const [requests, setRequests] = useState<MonitoringRequestsResponseDto | null>(null);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requestsError, setRequestsError] = useState<UiError | null>(null);
  const [requestsNonce, setRequestsNonce] = useState(0);

  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MonitoringRequestDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<UiError | null>(null);
  const [detailNonce, setDetailNonce] = useState(0);

  const [question, setQuestion] = useState('');
  const [askBusy, setAskBusy] = useState(false);
  const [askError, setAskError] = useState<UiError | null>(null);
  const [askResult, setAskResult] = useState<MonitoringAskResponseDto | null>(null);

  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<UiError | null>(null);
  const [reportNotice, setReportNotice] = useState<MonitoringManualReportResponseDto | null>(null);
  const pendingReportRef = useRef<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    if (!isOwner) {
      setSummary(null);
      setTopCost(null);
      setTopLatency(null);
      setAlerts(null);
      setReports(null);
      setBudgetDaily(null);
      setBudgetJob(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void Promise.all([
      api.monitoringSummary(period),
      api.monitoringTop({ ...period, metric: 'cost', limit: 10 }),
      api.monitoringTop({ ...period, metric: 'latency', limit: 10 }),
      api.monitoringBudget('daily'),
      api.monitoringBudget('job'),
      api.monitoringAlerts(),
      api.monitoringReports(),
    ])
      .then(([summaryResponse, topCostResponse, topLatencyResponse, daily, job, alertList, reportList]) => {
        if (cancelled) return;
        setSummary(summaryResponse);
        setTopCost(topCostResponse);
        setTopLatency(topLatencyResponse);
        setBudgetDaily(daily);
        setBudgetJob(job);
        setAlerts(alertList);
        setReports(reportList);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwner, period, refreshNonce]);

  useEffect(() => {
    if (!isOwner) {
      setRequests(null);
      setRequestsError(null);
      setRequestsLoading(false);
      return;
    }
    let cancelled = false;
    setRequestsLoading(true);
    setRequestsError(null);
    void api
      .monitoringRequests({
        from: period.from,
        to: period.to,
        kind: kindFilter === '' ? undefined : kindFilter,
        status: statusFilter.trim().length > 0 ? statusFilter.trim() : undefined,
        sort: sortFilter,
        order: 'desc',
        limit: 20,
      })
      .then((response) => {
        if (cancelled) return;
        setRequests(response);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setRequestsError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setRequestsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwner, period, kindFilter, statusFilter, sortFilter, requestsNonce]);

  useEffect(() => {
    if (!isOwner || selectedRequestId === null) {
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }
    let cancelled = false;
    setDetail(null);
    setDetailLoading(true);
    setDetailError(null);
    void api
      .monitoringRequestDetail(selectedRequestId)
      .then((response) => {
        if (cancelled) return;
        setDetail(response);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setDetailError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwner, selectedRequestId, detailNonce]);

  if (!isOwner) {
    return (
      <div className="panel">
        <div className="page-head">
          <h2>Мониторинг</h2>
        </div>
        <div className="notice notice-info" role="status">
          <div className="notice-title">Только владелец</div>
          <div>
            Мониторинг, отчёты, алерты и Q&amp;A доступны только владельцу. Данные мониторинга
            не содержат текстов документов, ПД и секретов.
          </div>
        </div>
      </div>
    );
  }

  function applyPreset(hours: number, preset: string): void {
    setActivePreset(preset);
    setRangeError(null);
    setPeriod(periodLastHours(hours));
  }

  function applyCustom(): void {
    if (customFrom.trim().length === 0 || customTo.trim().length === 0) {
      setRangeError('Укажите обе границы периода.');
      return;
    }
    const fromDate = new Date(customFrom);
    const toDate = new Date(customTo);
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      setRangeError('Некорректная дата/время периода.');
      return;
    }
    if (fromDate.getTime() >= toDate.getTime()) {
      setRangeError('Начало периода должно быть раньше конца.');
      return;
    }
    setRangeError(null);
    setActivePreset('custom');
    setPeriod({ from: fromDate.toISOString(), to: toDate.toISOString() });
  }

  function refresh(): void {
    setRefreshNonce((value) => value + 1);
    setRequestsNonce((value) => value + 1);
    if (selectedRequestId !== null) setDetailNonce((value) => value + 1);
  }

  async function loadMoreRequests(): Promise<void> {
    if (requests === null || requests.next_cursor === null || requestsLoading) return;
    setRequestsLoading(true);
    setRequestsError(null);
    try {
      const page = await api.monitoringRequests({
        from: period.from,
        to: period.to,
        kind: kindFilter === '' ? undefined : kindFilter,
        status: statusFilter.trim().length > 0 ? statusFilter.trim() : undefined,
        sort: sortFilter,
        order: 'desc',
        limit: 20,
        cursor: requests.next_cursor,
      });
      setRequests((previous) =>
        previous
          ? { ...previous, items: [...previous.items, ...page.items], next_cursor: page.next_cursor }
          : page,
      );
    } catch (cause: unknown) {
      setRequestsError(toUiError(cause));
    } finally {
      setRequestsLoading(false);
    }
  }

  async function handleAsk(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (askBusy) return;
    const trimmed = question.trim();
    if (trimmed.length === 0) {
      setAskError({ message: 'Введите вопрос о состоянии сервиса.' });
      return;
    }
    setAskBusy(true);
    setAskError(null);
    setAskResult(null);
    try {
      const response = await api.monitoringAsk({
        question: trimmed,
        from: period.from,
        to: period.to,
      });
      setAskResult(response);
    } catch (cause: unknown) {
      setAskError(toUiError(cause));
    } finally {
      setAskBusy(false);
    }
  }

  async function handleManualReport(): Promise<void> {
    if (reportBusy) return;
    setReportError(null);
    setReportNotice(null);
    const signature = JSON.stringify({ from: period.from, to: period.to });
    const pending = pendingReportRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    pendingReportRef.current = { signature, key };
    setReportBusy(true);
    try {
      const response = await api.monitoringManualReport(
        { from: period.from, to: period.to },
        key,
      );
      pendingReportRef.current = null;
      setReportNotice(response);
      setRefreshNonce((value) => value + 1);
    } catch (cause: unknown) {
      const ui = toUiError(cause);
      if (ui.status !== undefined) pendingReportRef.current = null;
      setReportError(ui);
    } finally {
      setReportBusy(false);
    }
  }

  const degraded = summary?.sources.degraded ?? false;

  return (
    <>
      <div className="page-head">
        <div className="row">
          <h2>Мониторинг</h2>
          <span className="tag">owner-only · read-only</span>
        </div>
        <button type="button" className="secondary" disabled={loading} onClick={refresh}>
          Обновить
        </button>
      </div>
      <p className="meta">
        Период: {periodLabel(period)} (UTC в API). Источники: PostgreSQL (per-request
        выборка) и Prometheus (агрегаты). При недоступности источника показывается явная
        деградация, а не нули. Тексты документов/промптов, ПД и секреты в ответах не
        отдаются.
      </p>

      <section className="panel" aria-labelledby="monitoring-period-title">
        <h3 id="monitoring-period-title">Период</h3>
        <div className="row">
          <button
            type="button"
            className={activePreset === '24h' ? 'primary' : 'secondary'}
            onClick={() => applyPreset(24, '24h')}
          >
            Последние 24 ч
          </button>
          <button
            type="button"
            className={activePreset === '7d' ? 'primary' : 'secondary'}
            onClick={() => applyPreset(24 * 7, '7d')}
          >
            Последние 7 дней
          </button>
          <button
            type="button"
            className={activePreset === '30d' ? 'primary' : 'secondary'}
            onClick={() => applyPreset(24 * 30, '30d')}
          >
            Последние 30 дней
          </button>
        </div>
        <div className="form-grid">
          <div>
            <label htmlFor="monitoring-from">С (локальное время браузера)</label>
            <input
              id="monitoring-from"
              type="datetime-local"
              value={customFrom}
              onChange={(event) => setCustomFrom(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="monitoring-to">По (локальное время браузера)</label>
            <input
              id="monitoring-to"
              type="datetime-local"
              value={customTo}
              onChange={(event) => setCustomTo(event.target.value)}
            />
          </div>
        </div>
        {rangeError ? (
          <div className="notice notice-warn inline-notice" role="status">
            {rangeError}
          </div>
        ) : null}
        <div className="row">
          <button type="button" className="secondary" onClick={applyCustom}>
            Применить период
          </button>
        </div>
      </section>

      {degraded ? (
        <div className="notice notice-warn" role="status">
          <div className="notice-title">Деградация источника</div>
          <div>
            Один из источников мониторинга недоступен; часть данных неполная. Значения не
            подменяются нулями — проверьте источники и повторите позже.
          </div>
        </div>
      ) : null}
      {error ? (
        <ErrorNotice error={error}>
          <button type="button" className="secondary" onClick={refresh} disabled={loading}>
            Повторить
          </button>
        </ErrorNotice>
      ) : null}
      {loading && summary === null && error === null ? (
        <p className="meta">Загрузка сводки мониторинга…</p>
      ) : null}

      {summary ? (
        <section className="panel" aria-labelledby="monitoring-summary-title">
          <div className="panel-head">
            <h3 id="monitoring-summary-title">Сводка за период</h3>
            <span className="meta">
              источники: PostgreSQL {sourceStatusLabel(summary.sources.postgres)} · Prometheus{' '}
              {sourceStatusLabel(summary.sources.prometheus)}
            </span>
          </div>
          <div className="metric-grid">
            <div className="metric-card">
              <div className="meta">Запросов</div>
              <strong>{formatInt(summary.requests_total)}</strong>
            </div>
            <div className="metric-card">
              <div className="meta">Расход</div>
              <strong>{formatUsd(summary.cost_usd.total)}</strong>
              <div className="meta">
                LLM {formatUsd(summary.cost_usd.llm)} · embeddings{' '}
                {formatUsd(summary.cost_usd.embeddings)}
              </div>
            </div>
            <div className="metric-card">
              <div className="meta">Доля ошибок</div>
              <strong>{formatPercent(summary.error_rate)}</strong>
              <div className="meta">retry rate: {formatPercent(summary.retry_rate)}</div>
            </div>
            <div className="metric-card">
              <div className="meta">Latency (n={summary.latency_ms.n})</div>
              <strong>
                p50 {formatMs(summary.latency_ms.p50)} · p95 {formatMs(summary.latency_ms.p95)} ·
                p99 {formatMs(summary.latency_ms.p99)}
              </strong>
            </div>
            <div className="metric-card">
              <div className="meta">Токены</div>
              <strong>{formatInt(summary.tokens.prompt + summary.tokens.completion + summary.tokens.embedding)}</strong>
              <div className="meta">
                prompt {formatInt(summary.tokens.prompt)} · completion{' '}
                {formatInt(summary.tokens.completion)} · embedding{' '}
                {formatInt(summary.tokens.embedding)}
              </div>
            </div>
            <div className="metric-card">
              <div className="meta">Бюджет (сводка)</div>
              <strong>
                {formatUsd(summary.budget.used_usd)} / {formatUsd(summary.budget.limit_usd)}
              </strong>
              <div className="meta">
                {formatRatio(summary.budget.ratio)}
                {summary.budget.exceeded ? ' · превышен' : ''}
              </div>
            </div>
            <div className="metric-card">
              <div className="meta">Worker</div>
              <strong>{summary.health.worker_online ? 'online' : 'offline'}</strong>
              <div className="meta">
                heartbeat:{' '}
                {summary.health.worker_heartbeat_age_seconds === null
                  ? 'нет данных'
                  : `${Math.round(summary.health.worker_heartbeat_age_seconds)} с`}
              </div>
            </div>
          </div>

          <h4>Очереди</h4>
          {summary.health.queues.length === 0 ? (
            <p className="meta">Данных об очередях нет.</p>
          ) : (
            <ul className="plain-list">
              {summary.health.queues.map((queue) => (
                <li key={queue.queue}>
                  <code>{queue.queue}</code>: depth {formatInt(queue.depth)}, oldest{' '}
                  {Math.round(queue.oldest_age_seconds)} с
                </li>
              ))}
            </ul>
          )}

          <h4>Инструменты за период</h4>
          {summary.tools.length === 0 ? (
            <p className="meta">Вызовов инструментов за период нет.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Инструмент</th>
                    <th>Всего</th>
                    <th>Успех</th>
                    <th>Ошибка</th>
                    <th>p50</th>
                    <th>p95</th>
                    <th>p99</th>
                    <th>n</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.tools.map((tool) => (
                    <tr key={tool.tool}>
                      <td>
                        <code>{tool.tool}</code>
                      </td>
                      <td>{formatInt(tool.total)}</td>
                      <td>{formatInt(tool.succeeded)}</td>
                      <td>{formatInt(tool.failed)}</td>
                      <td>{formatMs(tool.latency_ms.p50)}</td>
                      <td>{formatMs(tool.latency_ms.p95)}</td>
                      <td>{formatMs(tool.latency_ms.p99)}</td>
                      <td>{formatInt(tool.latency_ms.n)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {budgetDaily || budgetJob ? (
        <section className="panel" aria-labelledby="monitoring-budget-title">
          <h3 id="monitoring-budget-title">Бюджет</h3>
          <div className="metric-grid">
            {budgetDaily ? (
              <div className="metric-card">
                <div className="meta">Дневной ({budgetDaily.scope})</div>
                <strong>
                  {formatUsd(budgetDaily.used_usd)} / {formatUsd(budgetDaily.limit_usd)}
                </strong>
                <div className="meta">
                  остаток {formatUsd(budgetDaily.remaining_usd)} ·{' '}
                  {formatRatio(budgetDaily.ratio)}
                  {budgetDaily.exceeded ? ' · превышен' : ''}
                </div>
              </div>
            ) : null}
            {budgetJob ? (
              <div className="metric-card">
                <div className="meta">На задачу ({budgetJob.scope})</div>
                <strong>
                  {formatUsd(budgetJob.used_usd)} / {formatUsd(budgetJob.limit_usd)}
                </strong>
                <div className="meta">
                  остаток {formatUsd(budgetJob.remaining_usd)} · {formatRatio(budgetJob.ratio)}
                  {budgetJob.exceeded ? ' · превышен' : ''}
                </div>
              </div>
            ) : null}
          </div>
          <p className="meta">
            Правила бюджета не меняются мониторингом; наблюдатель только читает метрики.
          </p>
        </section>
      ) : null}

      <div className="monitor-columns">
        <section className="panel" aria-labelledby="monitoring-top-cost-title">
          <h3 id="monitoring-top-cost-title">Самые дорогие запросы</h3>
          {topCost?.sources.degraded ? (
            <p className="notice notice-warn inline-notice">Источник деградирован.</p>
          ) : null}
          {topCost === null ? (
            <p className="meta">Нет данных.</p>
          ) : topCost.items.length === 0 ? (
            <p className="meta">За период запросов нет.</p>
          ) : (
            <ul className="plain-list">
              {topCost.items.map((item) => (
                <li key={`cost-${item.request_id}`}>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setSelectedRequestId(item.request_id)}
                  >
                    #{item.rank} {requestKindLabel(item.kind)} · {formatUsd(item.cost_usd)} ·{' '}
                    {formatInt(item.tokens)} ток. · {formatMs(item.latency_ms)}
                  </button>{' '}
                  <span className="meta">
                    статус {item.status}
                    {item.error_code ? ` (${item.error_code})` : ''} · tools {item.tools_count} ·
                    attempts {item.attempts}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-labelledby="monitoring-top-latency-title">
          <h3 id="monitoring-top-latency-title">Самые медленные запросы</h3>
          {topLatency?.sources.degraded ? (
            <p className="notice notice-warn inline-notice">Источник деградирован.</p>
          ) : null}
          {topLatency === null ? (
            <p className="meta">Нет данных.</p>
          ) : topLatency.items.length === 0 ? (
            <p className="meta">За период запросов нет.</p>
          ) : (
            <ul className="plain-list">
              {topLatency.items.map((item) => (
                <li key={`latency-${item.request_id}`}>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setSelectedRequestId(item.request_id)}
                  >
                    #{item.rank} {requestKindLabel(item.kind)} · {formatMs(item.latency_ms)} ·{' '}
                    {formatUsd(item.cost_usd)}
                  </button>{' '}
                  <span className="meta">
                    статус {item.status}
                    {item.error_code ? ` (${item.error_code})` : ''} · tools {item.tools_count} ·
                    attempts {item.attempts}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="panel" aria-labelledby="monitoring-requests-title">
        <div className="panel-head">
          <h3 id="monitoring-requests-title">Запросы (per-request)</h3>
        </div>
        <div className="filters">
          <label htmlFor="monitoring-kind">Тип</label>
          <select
            id="monitoring-kind"
            value={kindFilter}
            onChange={(event) =>
              setKindFilter(event.target.value as '' | 'job' | 'assistant' | 'rag_chat')
            }
          >
            <option value="">Все</option>
            <option value="job">Job</option>
            <option value="assistant">Помощник</option>
            <option value="rag_chat">RAG-чат</option>
          </select>
          <label htmlFor="monitoring-status-filter">Статус</label>
          <input
            id="monitoring-status-filter"
            type="text"
            value={statusFilter}
            placeholder="например, failed"
            onChange={(event) => setStatusFilter(event.target.value)}
          />
          <label htmlFor="monitoring-sort">Сортировка</label>
          <select
            id="monitoring-sort"
            value={sortFilter}
            onChange={(event) =>
              setSortFilter(event.target.value as 'created_at' | 'cost' | 'latency')
            }
          >
            <option value="created_at">По времени</option>
            <option value="cost">По стоимости</option>
            <option value="latency">По latency</option>
          </select>
        </div>
        {requestsError ? (
          <ErrorNotice error={requestsError}>
            <button
              type="button"
              className="secondary"
              onClick={() => setRequestsNonce((value) => value + 1)}
            >
              Повторить
            </button>
          </ErrorNotice>
        ) : null}
        {requests === null && requestsError === null ? (
          <p className="meta">Загрузка запросов…</p>
        ) : null}
        {requests !== null && requests.items.length === 0 ? (
          <p className="meta">Запросов по фильтрам за период нет.</p>
        ) : null}
        {requests !== null && requests.items.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Тип</th>
                  <th>Статус</th>
                  <th>Стоимость</th>
                  <th>Токены</th>
                  <th>Latency</th>
                  <th>Tools</th>
                  <th>Attempts</th>
                  <th>Создан</th>
                </tr>
              </thead>
              <tbody>
                {requests.items.map((item) => (
                  <tr key={item.request_id}>
                    <td>
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => setSelectedRequestId(item.request_id)}
                      >
                        {requestKindLabel(item.kind)}
                      </button>{' '}
                      <span className="meta">
                        <code>{item.job_id ?? item.turn_id ?? item.request_id}</code>
                      </span>
                    </td>
                    <td>
                      {item.status}
                      {item.error_code ? ` (${item.error_code})` : ''}
                    </td>
                    <td>{formatUsd(item.cost_usd)}</td>
                    <td>{formatInt(item.tokens)}</td>
                    <td>{formatMs(item.latency_ms)}</td>
                    <td>{item.tools_count}</td>
                    <td>{item.attempts}</td>
                    <td>{formatDateTime(item.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {requests !== null && requests.next_cursor !== null ? (
          <button
            type="button"
            className="secondary"
            disabled={requestsLoading}
            onClick={() => void loadMoreRequests()}
          >
            {requestsLoading ? 'Загрузка…' : 'Показать ещё'}
          </button>
        ) : null}

        {selectedRequestId !== null ? (
          <div className="request-detail">
            <div className="row">
              <h4>Детали запроса</h4>
              <button
                type="button"
                className="secondary"
                onClick={() => setSelectedRequestId(null)}
              >
                Закрыть
              </button>
            </div>
            {detailLoading ? <p className="meta">Загрузка деталей…</p> : null}
            {detailError ? (
              <ErrorNotice error={detailError}>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setDetailNonce((value) => value + 1)}
                >
                  Повторить
                </button>
              </ErrorNotice>
            ) : null}
            {detail ? (
              <>
                <div className="meta">
                  request_id: <code>{detail.request.request_id}</code> · trace_id:{' '}
                  <code>{detail.request.trace_id}</code> · статус {detail.request.status} ·
                  stage {detail.stage ?? '—'} · attempt {detail.attempt ?? '—'} · попыток{' '}
                  {detail.request.attempts} · retries {detail.retries} · latency{' '}
                  {formatMs(detail.request.latency_ms)} · tools {detail.request.tools_count}
                </div>
                {detail.failure ? (
                  <div className="notice notice-warn inline-notice" role="status">
                    <div className="notice-title">Ошибка запроса</div>
                    <div className="meta">
                      stage: {detail.failure.stage ?? '—'} · attempt:{' '}
                      {detail.failure.attempt ?? '—'} · error_code:{' '}
                      <code>{detail.failure.error_code ?? 'без кода'}</code>
                      {detail.failure.provider_code
                        ? ` · provider_code: ${detail.failure.provider_code} · provider_type: ${
                            detail.failure.provider_type ?? '—'
                          }${detail.failure.provider_status !== null ? ` · provider_status: ${detail.failure.provider_status}` : ''}`
                        : ''}{' '}
                      · latency: {formatMs(detail.failure.latency_ms)} · trace_id:{' '}
                      <code>{detail.failure.trace_id}</code>
                    </div>
                    <div>{detail.failure.reason}</div>
                  </div>
                ) : null}
                <h4>Вызовы модели</h4>
                {detail.calls.length === 0 ? (
                  <p className="meta">Вызовов модели нет.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Kind</th>
                          <th>Stage</th>
                          <th>Provider</th>
                          <th>Provider code</th>
                          <th>Provider type</th>
                          <th>Provider status</th>
                          <th>Model</th>
                          <th>Prompt</th>
                          <th>Completion</th>
                          <th>Embedding</th>
                          <th>Cost</th>
                          <th>Latency</th>
                          <th>Status</th>
                          <th>Attempt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.calls.map((call, index) => (
                          <tr key={`${call.kind}-${call.stage}-${index}`}>
                            <td>{call.kind}</td>
                            <td>{call.stage}</td>
                            <td>{call.provider ?? '—'}</td>
                            <td>{call.provider_code ?? '—'}</td>
                            <td>{call.provider_type ?? '—'}</td>
                            <td>{call.provider_status ?? '—'}</td>
                            <td>{call.model ?? '—'}</td>
                            <td>{call.prompt_tokens ?? '—'}</td>
                            <td>{call.completion_tokens ?? '—'}</td>
                            <td>{call.embedding_tokens ?? '—'}</td>
                            <td>{call.cost_usd === null ? '—' : formatUsd(call.cost_usd)}</td>
                            <td>{call.latency_ms === null ? '—' : formatMs(call.latency_ms)}</td>
                            <td>
                              {call.status}
                              {call.error_code ? ` (${call.error_code})` : ''}
                            </td>
                            <td>{call.attempt ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <h4>Инструменты</h4>
                {detail.tools.length === 0 ? (
                  <p className="meta">Вызовов инструментов нет.</p>
                ) : (
                  <ul className="plain-list">
                    {detail.tools.map((tool, index) => (
                      <li key={`${tool.tool}-${index}`}>
                        <code>{tool.tool}</code> · {tool.status}
                        {tool.error_code ? ` (${tool.error_code})` : ''} ·{' '}
                        {tool.latency_ms === null ? 'latency —' : formatMs(tool.latency_ms)}
                      </li>
                    ))}
                  </ul>
                )}
                <h4>Ошибки</h4>
                {detail.errors.length === 0 ? (
                  <p className="meta">Ошибок нет.</p>
                ) : (
                  <ul className="plain-list">
                    {detail.errors.map((call, index) => (
                      <li key={`error-${index}`}>
                        {call.kind}/{call.stage}: <code>{call.error_code ?? 'без кода'}</code>{' '}
                        {call.provider_code
                          ? `· provider_code: ${call.provider_code} · provider_type: ${
                              call.provider_type ?? '—'
                            }${
                              call.provider_status !== null ? ` · provider_status: ${call.provider_status}` : ''
                            } `
                          : ''}
                        {call.attempt !== null ? `(attempt ${call.attempt})` : ''}
                      </li>
                    ))}
                  </ul>
                )}
                <h4>Issues валидации</h4>
                {detail.issues.length === 0 ? (
                  <p className="meta">Issues валидации нет.</p>
                ) : (
                  <ul className="plain-list">
                    {detail.issues.map((issue, index) => (
                      <li key={`issue-${index}`}>
                        <code>{issue.path || '—'}</code> · {issue.message || '—'}
                        <span className="meta">
                          {' '}
                          · сцена {issue.scene ?? '—'} · слот {issue.slot ?? '—'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <h4>Причины retry</h4>
                {detail.retry_events.length === 0 ? (
                  <p className="meta">Retry не было.</p>
                ) : (
                  <ul className="plain-list">
                    {detail.retry_events.map((retry, index) => (
                      <li key={`retry-${index}`}>
                        stage {retry.stage ?? '—'} · attempt {retry.attempt ?? '—'}
                        {retry.next_attempt !== null ? ` → ${retry.next_attempt}` : ''} · code{' '}
                        <code>{retry.error_code ?? 'без кода'}</code> · {retry.reason}
                        {retry.backoff_ms !== null
                          ? ` · backoff ${formatMs(retry.backoff_ms)}`
                          : ''}
                        {retry.created_at ? ` · ${formatDateTime(retry.created_at)}` : ''}
                        {retry.issues.length > 0 ? (
                          <span className="meta">
                            {' '}
                            · issues:{' '}
                            {retry.issues
                              .map((issue) => `${issue.path || '—'}: ${issue.message || '—'}`)
                              .join('; ')}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="panel" aria-labelledby="monitoring-ask-title">
        <h3 id="monitoring-ask-title">Вопрос о состоянии сервиса</h3>
        <p className="meta">
          Ответ строится детерминированно только по метрикам за период; LLM не используется.
          Вопросы — через web/API, не через Telegram-бота. Если данных нет или источник
          деградирован, ответ скажет об этом прямо.
        </p>
        <form onSubmit={(event) => void handleAsk(event)}>
          <label htmlFor="monitoring-question">Вопрос</label>
          <textarea
            id="monitoring-question"
            rows={2}
            value={question}
            placeholder="Что происходит? Сколько расход за период? Какие самые дорогие запросы?"
            onChange={(event) => setQuestion(event.target.value)}
          />
          {askError ? <ErrorNotice error={askError} /> : null}
          <div className="form-actions">
            <button type="submit" className="primary" disabled={askBusy}>
              {askBusy ? 'Запрос…' : 'Спросить'}
            </button>
          </div>
        </form>
        {askResult ? (
          <div className="notice notice-info inline-notice" role="status">
            <div className="notice-title">Ответ наблюдателя</div>
            <p className="pre-line">{askResult.answer}</p>
            <div className="meta">
              период: {periodLabel(askResult.period)} · trace_id:{' '}
              <code>{askResult.trace_id}</code> · источники: PostgreSQL{' '}
              {sourceStatusLabel(askResult.sources.postgres)} · Prometheus{' '}
              {sourceStatusLabel(askResult.sources.prometheus)}
              {askResult.degraded ? ' · деградация' : ''}
            </div>
          </div>
        ) : null}
      </section>

      <div className="monitor-columns">
        <section className="panel" aria-labelledby="monitoring-alerts-title">
          <div className="panel-head">
            <h3 id="monitoring-alerts-title">Алерты</h3>
          </div>
          {alerts === null ? (
            <p className="meta">Нет данных.</p>
          ) : alerts.items.length === 0 ? (
            <p className="meta">Алертов нет.</p>
          ) : (
            <ul className="plain-list">
              {alerts.items.map((alert) => (
                <li key={alert.id}>
                  <strong>{alertRuleLabel(alert.rule)}</strong>{' '}
                  <span className={`status status-${alert.status}`}>
                    {alertStatusLabel(alert.status)}
                  </span>{' '}
                  <span className="meta">
                    severity {alert.severity} · окно {alert.window_sec} с · порог{' '}
                    {alert.threshold} · наблюдено {alert.observed_value}
                  </span>
                  <div className="meta">
                    первое срабатывание {formatDateTime(alert.first_fired_at)}
                    {alert.resolved_at ? ` · закрыт ${formatDateTime(alert.resolved_at)}` : ''} ·
                    trace_id: <code>{alert.trace_id}</code>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-labelledby="monitoring-reports-title">
          <div className="panel-head">
            <h3 id="monitoring-reports-title">Отчёты observer</h3>
            <button
              type="button"
              className="secondary"
              disabled={reportBusy}
              onClick={() => void handleManualReport()}
            >
              {reportBusy ? 'Запуск…' : 'Запустить отчёт за период'}
            </button>
          </div>
          {reportError ? <ErrorNotice error={reportError} /> : null}
          {reportNotice ? (
            <div className="notice notice-success inline-notice" role="status">
              Отчёт поставлен в очередь: report_id: <code>{reportNotice.report_id}</code> · статус{' '}
              {reportNotice.status} · trace_id: <code>{reportNotice.trace_id}</code>
            </div>
          ) : null}
          {reports === null ? (
            <p className="meta">Нет данных.</p>
          ) : reports.items.length === 0 ? (
            <p className="meta">Отчётов пока нет.</p>
          ) : (
            <ul className="plain-list">
              {reports.items.map((report) => (
                <li key={report.id}>
                  <strong>{reportTypeLabel(report.report_type)}</strong> ·{' '}
                  {reportStatusLabel(report.status)} · доставка{' '}
                  {deliveryStatusLabel(report.delivery_status)} ({report.delivery_channel})
                  <div className="meta">
                    период {formatDateTime(report.period_from)} —{' '}
                    {formatDateTime(report.period_to)} · создан{' '}
                    {formatDateTime(report.created_at)}
                    {report.generated_at ? ` · сформирован ${formatDateTime(report.generated_at)}` : ''}
                    {report.delivered_at ? ` · доставлен ${formatDateTime(report.delivered_at)}` : ''}
                    {report.error_code ? ` · ошибка ${report.error_code}` : ''}
                  </div>
                  <div className="meta">
                    report_id: <code>{report.id}</code> · trace_id: <code>{report.trace_id}</code>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
