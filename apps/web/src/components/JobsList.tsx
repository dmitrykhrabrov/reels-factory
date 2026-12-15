import { useEffect, useRef, useState } from 'react';
import { JOB_STATUSES } from '@reels/contracts';
import type { JobStatus } from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import { asNonEmptyString, formatDateTime, statusLabel } from '../lib/format';
import type { JobSummary } from '../lib/types';
import { ErrorNotice } from './ErrorNotice';
import { StatusBadge } from './StatusBadge';

const PAGE_SIZE = 20;

interface JobsListProps {
  onOpenJob: (jobId: string) => void;
}

export function JobsList({ onOpenJob }: JobsListProps) {
  const [statusFilter, setStatusFilter] = useState<JobStatus | ''>('');
  const [items, setItems] = useState<JobSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    void api
      .listJobs({
        status: statusFilter === '' ? undefined : statusFilter,
        limit: PAGE_SIZE,
      })
      .then((page) => {
        if (requestSeqRef.current !== seq) return;
        setItems(page.items);
        setNextCursor(asNonEmptyString(page.next_cursor));
      })
      .catch((error: unknown) => {
        if (requestSeqRef.current !== seq) return;
        setItems([]);
        setNextCursor(null);
        setError(toUiError(error));
      })
      .finally(() => {
        if (requestSeqRef.current === seq) setLoading(false);
      });
  }, [statusFilter, refreshNonce]);

  async function loadMore(): Promise<void> {
    if (nextCursor === null || loadingMore) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await api.listJobs({
        status: statusFilter === '' ? undefined : statusFilter,
        limit: PAGE_SIZE,
        cursor: nextCursor,
      });
      if (requestSeqRef.current !== seq) return;
      setItems((previous) => [...previous, ...page.items]);
      setNextCursor(asNonEmptyString(page.next_cursor));
    } catch (error: unknown) {
      if (requestSeqRef.current !== seq) return;
      setError(toUiError(error));
    } finally {
      if (requestSeqRef.current === seq) setLoadingMore(false);
    }
  }

  const empty = !loading && error === null && items.length === 0;

  return (
    <section className="panel" aria-labelledby="jobs-title">
      <div className="panel-head">
        <h2 id="jobs-title">Мои job</h2>
        <button
          type="button"
          className="secondary"
          disabled={loading}
          onClick={() => setRefreshNonce((value) => value + 1)}
        >
          Обновить
        </button>
      </div>

      <div className="filters">
        <label htmlFor="jobs-status">Статус</label>
        <select
          id="jobs-status"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value as JobStatus | '')}
        >
          <option value="">Все статусы</option>
          {JOB_STATUSES.map((status) => (
            <option key={status} value={status}>
              {statusLabel(status)}
            </option>
          ))}
        </select>
      </div>

      {error ? <ErrorNotice error={error} /> : null}
      {loading && items.length === 0 ? <p className="meta">Загрузка…</p> : null}
      {empty ? <p className="meta">Job пока нет.</p> : null}

      <ul className="job-list">
        {items.map((job) => (
          <li key={job.id}>
            <button type="button" className="job-item" onClick={() => onOpenJob(job.id)}>
              <span className="job-item-head">
                <StatusBadge status={job.status} />
                <strong>{job.topic || 'Без темы'}</strong>
              </span>
              <span className="meta">
                {job.template.title} · v{job.template.version} · {formatDateTime(job.created_at)}
              </span>
              <span className="meta">
                job_id: <code>{job.id}</code> · trace_id: <code>{job.trace_id}</code>
              </span>
            </button>
          </li>
        ))}
      </ul>

      {nextCursor !== null ? (
        <button
          type="button"
          className="secondary"
          disabled={loadingMore}
          onClick={() => void loadMore()}
        >
          {loadingMore ? 'Загрузка…' : 'Показать ещё'}
        </button>
      ) : null}
    </section>
  );
}
