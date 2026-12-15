import type { JobStatus } from '@reels/api-client';
import { statusLabel } from '../lib/format';

export function StatusBadge({ status }: { status: JobStatus }) {
  return <span className={`status status-${status}`}>{statusLabel(status)}</span>;
}
