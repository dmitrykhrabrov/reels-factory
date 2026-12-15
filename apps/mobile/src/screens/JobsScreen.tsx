import { useEffect, useRef, useState } from 'react';
import { JOB_STATUSES } from '@reels/contracts';
import type { JobStatus } from '@reels/api-client';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { getApi } from '../api';
import { ErrorNotice } from '../components/ErrorNotice';
import { StatusBadge } from '../components/StatusBadge';
import { toUiError, type UiError } from '../errors';
import { asNonEmptyString, formatDateTime, statusLabel } from '../format';
import { colors, shared } from '../theme';
import type { JobSummary } from '../types';

const PAGE_SIZE = 20;
const STATUS_FILTERS: readonly (JobStatus | '')[] = ['', ...JOB_STATUSES];

interface JobsScreenProps {
  onOpenJob: (jobId: string) => void;
}

export function JobsScreen({ onOpenJob }: JobsScreenProps) {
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
    void getApi()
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
      const page = await getApi().listJobs({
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
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.titleRow}>
        <Text style={shared.sectionTitle}>Мои job</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: loading }}
          disabled={loading}
          onPress={() => setRefreshNonce((value) => value + 1)}
          style={[shared.secondaryButton, loading && shared.buttonDisabled]}
        >
          <Text style={shared.secondaryButtonText}>Обновить</Text>
        </Pressable>
      </View>

      <View style={styles.filters}>
        {STATUS_FILTERS.map((filter) => {
          const selected = statusFilter === filter;
          return (
            <Pressable
              key={filter === '' ? 'all' : filter}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setStatusFilter(filter)}
              style={[shared.chip, selected && shared.chipSelected]}
            >
              <Text style={[shared.chipText, selected && shared.chipTextSelected]}>
                {filter === '' ? 'Все статусы' : statusLabel(filter)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {error ? <ErrorNotice error={error} /> : null}
      {loading && items.length === 0 ? <Text style={shared.muted}>Загрузка…</Text> : null}
      {empty ? <Text style={shared.muted}>Job пока нет.</Text> : null}

      {items.map((job) => (
        <Pressable
          key={job.id}
          accessibilityRole="button"
          onPress={() => onOpenJob(job.id)}
          style={styles.jobCard}
        >
          <View style={styles.jobHead}>
            <StatusBadge status={job.status} />
            <Text style={styles.jobTitle}>{job.topic || 'Без темы'}</Text>
          </View>
          <Text style={shared.muted}>
            {job.template.title} · v{job.template.version} · {formatDateTime(job.created_at)}
          </Text>
          <Text style={shared.muted} selectable>
            job_id: {job.id}
          </Text>
          <Text style={shared.muted} selectable>
            trace_id: {job.trace_id}
          </Text>
        </Pressable>
      ))}

      {nextCursor !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: loadingMore }}
          disabled={loadingMore}
          onPress={() => void loadMore()}
          style={[shared.secondaryButton, loadingMore && shared.buttonDisabled]}
        >
          <Text style={shared.secondaryButtonText}>
            {loadingMore ? 'Загрузка…' : 'Показать ещё'}
          </Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 12,
    gap: 10,
    paddingBottom: 32,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  filters: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  jobCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 12,
    backgroundColor: colors.card,
    gap: 3,
  },
  jobHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  jobTitle: {
    flexShrink: 1,
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
});
