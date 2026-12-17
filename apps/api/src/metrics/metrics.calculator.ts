import type { LatencyQuantiles, MetricsResponse } from '@reels/contracts';

export interface MetricsJobInput {
  id: string;
  status: string;
  createdAt: Date;
  finishedAt: Date | null;
  awaitingSelectionAt: Date | null;
  selectionCreatedAt: Date | null;
  costUsd: number;
  events: Array<{ event: string; latencyMs: number | null; queueWaitMs: number | null }>;
}

export interface MetricsWindow {
  from: Date;
  to: Date;
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** pXX — nearest-rank по отсортированным значениям; при n=0 значение null. */
export function quantiles(values: number[]): LatencyQuantiles {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const q = (p: number): number | null => {
    if (n === 0) return null;
    const rank = Math.ceil((p / 100) * n);
    const index = Math.min(n - 1, Math.max(0, rank - 1));
    return sorted[index] ?? null;
  };
  return { p50: q(50), p95: q(95), p99: q(99), n };
}

/**
 * Формулы TZ §6.7. Окно [from, to) уже применено к списку job по created_at.
 * runs — число job (не попыток); failed входят в runs/error_rate, но не в latency.
 */
export function computeMetrics(
  jobs: MetricsJobInput[],
  window: MetricsWindow,
): Omit<MetricsResponse, 'assistant' | 'rag'> {
  const runs = jobs.length;
  const succeededJobs = jobs.filter((j) => j.status === 'succeeded');
  const succeeded = succeededJobs.length;
  const failed = jobs.filter((j) => j.status === 'failed').length;
  const awaiting = jobs.filter((j) => j.status === 'awaiting_selection').length;

  const retries = jobs.reduce((sum, job) => sum + job.events.filter((e) => e.event === 'retry.scheduled').length, 0);
  const fallback = jobs.filter((job) => job.events.some((e) => e.event === 'fallback.manual')).length;

  const endToEnd: number[] = [];
  const active: number[] = [];
  const queue: number[] = [];
  const ai: number[] = [];
  const humanWait: number[] = [];

  for (const job of succeededJobs) {
    if (!job.finishedAt) continue;
    const e2e = Math.max(0, job.finishedAt.getTime() - job.createdAt.getTime());
    const human = Math.max(
      0,
      job.awaitingSelectionAt && job.selectionCreatedAt
        ? job.selectionCreatedAt.getTime() - job.awaitingSelectionAt.getTime()
        : 0,
    );
    endToEnd.push(e2e);
    humanWait.push(human);
    active.push(Math.max(0, e2e - human));
    queue.push(job.events.reduce((sum, e) => sum + (e.queueWaitMs ?? 0), 0));
    ai.push(
      job.events
        .filter((e) => e.event === 'ai.response')
        .reduce((sum, e) => sum + (e.latencyMs ?? 0), 0),
    );
  }

  const totalCost = round6(jobs.reduce((sum, job) => sum + job.costUsd, 0));
  const rate = (numerator: number): number => (runs > 0 ? round6(numerator / runs) : 0);

  return {
    window: { from: window.from.toISOString(), to: window.to.toISOString() },
    runs,
    succeeded,
    failed,
    awaiting_selection: awaiting,
    completion_rate: rate(succeeded),
    error_rate: rate(failed),
    success_rate: null,
    acceptance_rate: null,
    rework: null,
    retries,
    fallback,
    fallback_rate: rate(fallback),
    latency_ms: {
      end_to_end: quantiles(endToEnd),
      active: quantiles(active),
      queue: quantiles(queue),
      ai: quantiles(ai),
      human_wait: quantiles(humanWait),
      render: null,
    },
    cost_usd: {
      total: totalCost,
      per_succeeded: succeeded > 0 ? round6(totalCost / succeeded) : null,
      per_generated: null,
      per_accepted: null,
    },
  };
}
