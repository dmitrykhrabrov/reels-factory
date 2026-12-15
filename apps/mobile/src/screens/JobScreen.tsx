import { useEffect, useRef, useState } from 'react';
import { ApiError, type JobStatus } from '@reels/api-client';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { getApi } from '../api';
import { ErrorNotice } from '../components/ErrorNotice';
import { StatusBadge } from '../components/StatusBadge';
import { toUiError, type UiError } from '../errors';
import {
  asNonEmptyString,
  formatCost,
  formatDateTime,
  promptKindLabel,
  scaleValueLabel,
  visualKindLabel,
} from '../format';
import { newIdempotencyKey } from '../idempotency';
import { colors, shared } from '../theme';
import type { Job, Profile } from '../types';

const POLL_INTERVAL_MS = 2000;
const POLL_RETRY_MS = 5000;

interface JobScreenProps {
  jobId: string;
  profile: Profile | null;
  onBack: () => void;
}

function scopeHint(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const scope = (details as { scope?: unknown }).scope;
  if (scope === 'job') return 'Причина: превышен лимит AI-вызовов на одну задачу.';
  if (scope === 'daily') return 'Причина: превышен суточный лимит AI-вызовов (UTC).';
  return null;
}

export function JobScreen({ jobId, profile, onBack }: JobScreenProps) {
  const [job, setJob] = useState<Job | null>(null);
  const [loadError, setLoadError] = useState<UiError | null>(null);
  const [actionError, setActionError] = useState<UiError | null>(null);
  const [selectingIdeaId, setSelectingIdeaId] = useState<string | null>(null);
  const [pollNonce, setPollNonce] = useState(0);
  const lastStatusRef = useRef<JobStatus | null>(null);
  const pendingSelectionRef = useRef<{ jobId: string; ideaId: string; key: string } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = async (): Promise<void> => {
      try {
        const next = await getApi().getJob(jobId);
        if (cancelled) return;
        setJob(next);
        setLoadError(null);
        lastStatusRef.current = next.status;
        if (next.status !== 'awaiting_selection' || next.selected_idea_id !== null) {
          setActionError(null);
        }
        if (next.status === 'queued' || next.status === 'processing') {
          timer = setTimeout(() => {
            void load();
          }, POLL_INTERVAL_MS);
        }
      } catch (error: unknown) {
        if (cancelled) return;
        const ui = toUiError(error);
        setLoadError(ui);
        const last = lastStatusRef.current;
        const permanentFailure =
          ui.status === 400 || ui.status === 401 || ui.status === 403 || ui.status === 404;
        if (!permanentFailure && (last === null || last === 'queued' || last === 'processing')) {
          timer = setTimeout(() => {
            void load();
          }, POLL_RETRY_MS);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [jobId, pollNonce]);

  function refresh(): void {
    setLoadError(null);
    setActionError(null);
    setPollNonce((value) => value + 1);
  }

  async function handleSelectIdea(ideaId: string): Promise<void> {
    if (!job) return;
    setActionError(null);
    setSelectingIdeaId(ideaId);

    const pending = pendingSelectionRef.current;
    const key =
      pending && pending.jobId === job.id && pending.ideaId === ideaId
        ? pending.key
        : newIdempotencyKey();
    pendingSelectionRef.current = { jobId: job.id, ideaId, key };

    try {
      const accepted = await getApi().selectIdea(job.id, ideaId, key);
      pendingSelectionRef.current = null;
      lastStatusRef.current = accepted.status;
      setJob((previous) =>
        previous ? { ...previous, status: accepted.status, trace_id: accepted.trace_id } : previous,
      );
      setPollNonce((value) => value + 1);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 409) {
        pendingSelectionRef.current = null;
      }
      setActionError(toUiError(error));
      setPollNonce((value) => value + 1);
    } finally {
      setSelectingIdeaId(null);
    }
  }

  if (!job) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable accessibilityRole="button" onPress={onBack} style={shared.secondaryButton}>
          <Text style={shared.secondaryButtonText}>← К списку job</Text>
        </Pressable>
        {loadError ? (
          <ErrorNotice error={loadError}>
            <Pressable
              accessibilityRole="button"
              onPress={refresh}
              style={shared.secondaryButton}
            >
              <Text style={shared.secondaryButtonText}>Повторить</Text>
            </Pressable>
          </ErrorNotice>
        ) : (
          <Text style={shared.muted}>Загрузка job…</Text>
        )}
      </ScrollView>
    );
  }

  const ideas = job.ideas ?? (job.selected_idea ? [job.selected_idea] : []);
  const canSelect = job.status === 'awaiting_selection' && job.selected_idea_id === null;
  const isWorking = job.status === 'queued' || job.status === 'processing';
  const jobFailure: UiError | null =
    job.status === 'failed'
      ? job.error
        ? { message: job.error.message, code: job.error.code, trace_id: job.trace_id }
        : { message: 'Job завершился с ошибкой без описания.', trace_id: job.trace_id }
      : null;
  const failureHint = scopeHint(job.error?.details);

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.topRow}>
        <Pressable accessibilityRole="button" onPress={onBack} style={shared.secondaryButton}>
          <Text style={shared.secondaryButtonText}>← К списку job</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: selectingIdeaId !== null }}
          disabled={selectingIdeaId !== null}
          onPress={refresh}
          style={[shared.secondaryButton, selectingIdeaId !== null && shared.buttonDisabled]}
        >
          <Text style={shared.secondaryButtonText}>Обновить</Text>
        </Pressable>
      </View>

      <View style={styles.titleRow}>
        <Text style={shared.sectionTitle}>Job</Text>
        <StatusBadge status={job.status} />
      </View>

      {loadError ? <ErrorNotice error={loadError} /> : null}
      {isWorking ? (
        <Text style={shared.muted}>Job обрабатывается. Статус обновляется автоматически.</Text>
      ) : null}
      {job.status === 'awaiting_selection' ? (
        <Text style={shared.muted}>
          Идеи готовы. Выберите одну идею, чтобы запустить сценарий и раскадровку.
        </Text>
      ) : null}

      {jobFailure ? (
        <ErrorNotice error={jobFailure}>
          {failureHint ? <Text style={shared.muted}>{failureHint}</Text> : null}
        </ErrorNotice>
      ) : null}
      {actionError ? <ErrorNotice error={actionError} /> : null}

      <View style={shared.card}>
        <Text style={shared.subTitle}>Параметры job</Text>
        <Text style={styles.line} selectable>
          <Text style={styles.bold}>job_id: </Text>
          {job.id}
        </Text>
        <Text style={styles.line} selectable>
          <Text style={styles.bold}>trace_id: </Text>
          {job.trace_id}
        </Text>
        <Text style={styles.line} selectable>
          <Text style={styles.bold}>profile_id: </Text>
          {job.profile_id}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Шаблон: </Text>
          {job.template.title} (v{job.template.version})
        </Text>
        <Text style={styles.line} selectable>
          <Text style={styles.bold}>template_id: </Text>
          {job.template.id}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Создан: </Text>
          {formatDateTime(job.created_at)}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Обновлён: </Text>
          {formatDateTime(job.updated_at)}
        </Text>
        {job.finished_at ? (
          <Text style={styles.line}>
            <Text style={styles.bold}>Завершён: </Text>
            {formatDateTime(job.finished_at)}
          </Text>
        ) : null}
        <Text style={styles.line}>
          <Text style={styles.bold}>Модель: </Text>
          {job.model}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Использовано: </Text>
          токены {job.usage.prompt_tokens} / {job.usage.completion_tokens}, стоимость{' '}
          {formatCost(job.usage.cost_usd)}
        </Text>
      </View>

      <View style={shared.card}>
        <Text style={shared.subTitle}>Снимок запроса</Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Тема: </Text>
          {job.input.topic}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Аудитория: </Text>
          {asNonEmptyString(job.input.audience) ?? 'не задано'}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Ссылка: </Text>
          {asNonEmptyString(job.input.link) ?? 'не задано'}
        </Text>
        <Text style={styles.line}>
          <Text style={styles.bold}>Свой текст: </Text>
          {asNonEmptyString(job.input.own_text) ?? 'не задано'}
        </Text>

        {profile && profile.scales.length > 0 ? (
          <>
            <Text style={shared.subTitle}>Шкалы</Text>
            {profile.scales.map((scale) => (
              <Text key={scale.key} style={styles.line}>
                {scale.label}: {scaleValueLabel(scale, job.settings[scale.key])}
              </Text>
            ))}
          </>
        ) : null}

        <Text style={shared.subTitle}>Версии промптов</Text>
        {job.prompt_versions.map((prompt) => (
          <Text key={`${prompt.kind}:${prompt.prompt_id}`} style={styles.line}>
            {promptKindLabel(prompt.kind)} — v{prompt.version}
          </Text>
        ))}
      </View>

      {ideas.length > 0 || job.status === 'awaiting_selection' ? (
        <View style={shared.card}>
          <Text style={shared.subTitle}>Идеи</Text>
          {canSelect ? <Text style={shared.muted}>Выберите одну идею.</Text> : null}
          {ideas.length === 0 ? <Text style={shared.muted}>Идеи ещё не получены.</Text> : null}
          {ideas.map((idea) => {
            const selected =
              job.selected_idea_id === idea.idea_id || job.selected_idea?.idea_id === idea.idea_id;
            return (
              <View key={idea.idea_id} style={[styles.ideaCard, selected && styles.ideaSelected]}>
                <View style={styles.ideaHead}>
                  <Text style={styles.ideaTitle}>
                    {idea.ordinal}. {idea.title}
                  </Text>
                  {selected ? <Text style={styles.selectedTag}>выбрана</Text> : null}
                </View>
                <Text style={styles.line}>
                  <Text style={styles.bold}>Хук: </Text>
                  {idea.hook}
                </Text>
                <Text style={styles.line}>
                  <Text style={styles.bold}>Угол: </Text>
                  {idea.angle}
                </Text>
                <Text style={styles.line}>
                  <Text style={styles.bold}>Резюме: </Text>
                  {idea.summary}
                </Text>
                <Text style={styles.line}>
                  <Text style={styles.bold}>Источники: </Text>
                  {idea.source_refs.length > 0 ? idea.source_refs.join(' · ') : '—'}
                </Text>
                {canSelect ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: selectingIdeaId !== null }}
                    disabled={selectingIdeaId !== null}
                    onPress={() => void handleSelectIdea(idea.idea_id)}
                    style={[
                      shared.primaryButton,
                      styles.selectButton,
                      selectingIdeaId !== null && shared.buttonDisabled,
                    ]}
                  >
                    <Text style={shared.primaryButtonText}>
                      {selectingIdeaId === idea.idea_id ? 'Выбор…' : 'Выбрать идею'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}

      {job.script ? (
        <View style={shared.card}>
          <Text style={shared.subTitle}>Сценарий</Text>
          {job.script.scenes.map((scene) => (
            <View key={scene.ordinal} style={styles.sceneCard}>
              <View style={styles.sceneHead}>
                <Text style={styles.bold}>Сцена {scene.ordinal}</Text>
                <Text style={shared.muted}>{scene.duration_sec} с</Text>
              </View>
              <Text style={styles.line}>{scene.text}</Text>
              <Text style={styles.line}>
                <Text style={styles.bold}>Визуал: </Text>
                {scene.visual_note}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {job.storyboard ? (
        <View style={shared.card}>
          <Text style={shared.subTitle}>Раскадровка</Text>
          <Text style={shared.muted}>
            Шаблон: v{job.storyboard.template_version}, {job.storyboard.template_id}
          </Text>
          {job.storyboard.scenes.map((scene) => (
            <View key={scene.ordinal} style={styles.sceneCard}>
              <View style={styles.sceneHead}>
                <Text style={styles.bold}>Сцена {scene.ordinal}</Text>
                <Text style={shared.muted}>
                  {scene.start_sec}–{scene.start_sec + scene.duration_sec} с
                </Text>
              </View>
              <Text style={styles.line}>
                <Text style={styles.bold}>Визуал: </Text>
                {visualKindLabel(scene.visual_kind)} — {scene.visual_note}
              </Text>
            </View>
          ))}
          {job.storyboard.slots.length > 0 ? (
            <>
              <Text style={shared.subTitle}>Слоты шаблона</Text>
              {job.storyboard.slots.map((slot) => (
                <Text key={`${slot.slot_id}:${slot.scene_ordinal}`} style={styles.line}>
                  <Text style={styles.bold}>{slot.slot_id}</Text> (сцена {slot.scene_ordinal}):{' '}
                  {slot.content}
                </Text>
              ))}
            </>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 12,
    gap: 12,
    paddingBottom: 32,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  line: {
    color: colors.text,
    fontSize: 14,
  },
  bold: {
    fontWeight: '700',
  },
  ideaCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
    gap: 4,
    backgroundColor: colors.card,
  },
  ideaSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.selectedBackground,
  },
  ideaHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  ideaTitle: {
    flexShrink: 1,
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  selectedTag: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  selectButton: {
    marginTop: 8,
  },
  sceneCard: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 8,
    gap: 3,
  },
  sceneHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
});
