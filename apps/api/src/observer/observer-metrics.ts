/**
 * Low-cardinality Prometheus-метрики observer (отдельный сервис). Без trace/job/
 * user/текстов; labels только status/rule/channel.
 */
export class ObserverMetrics {
  private readonly runs = new Map<string, number>();
  private readonly deliveries = new Map<string, number>();
  private readonly alerts = new Map<string, number>();

  incRun(status: string): void {
    const key = status === 'ok' ? 'ok' : status === 'failed' ? 'failed' : 'other';
    this.runs.set(key, (this.runs.get(key) ?? 0) + 1);
  }

  incDelivery(status: string): void {
    const key = status === 'delivered' ? 'delivered' : status === 'failed' ? 'failed' : 'other';
    this.deliveries.set(key, (this.deliveries.get(key) ?? 0) + 1);
  }

  incAlert(rule: string): void {
    const allowed = ['error_spike', 'budget', 'worker_down', 'queue_backlog'];
    const key = allowed.includes(rule) ? rule : 'other';
    this.alerts.set(key, (this.alerts.get(key) ?? 0) + 1);
  }

  render(): string {
    const lines: string[] = [];
    lines.push('# HELP reels_observer_runs_total Запуски observer');
    lines.push('# TYPE reels_observer_runs_total counter');
    for (const [status, value] of this.runs) lines.push(`reels_observer_runs_total{status="${status}"} ${value}`);
    lines.push('# HELP reels_observer_deliveries_total Доставка отчётов/алертов');
    lines.push('# TYPE reels_observer_deliveries_total counter');
    for (const [status, value] of this.deliveries) {
      lines.push(`reels_observer_deliveries_total{channel="telegram",status="${status}"} ${value}`);
    }
    lines.push('# HELP reels_observer_alerts_fired_total Срабатывания алертов');
    lines.push('# TYPE reels_observer_alerts_fired_total counter');
    for (const [rule, value] of this.alerts) lines.push(`reels_observer_alerts_fired_total{rule="${rule}"} ${value}`);
    return `${lines.join('\n')}\n`;
  }
}
