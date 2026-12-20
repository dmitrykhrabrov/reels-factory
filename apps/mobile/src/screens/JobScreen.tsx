import { useEffect, useRef, useState } from 'react';
import { ApiError, type JobStatus } from '@reels/api-client';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { getApi } from '../api';
import { ErrorNotice } from '../components/ErrorNotice';
import { StatusBadge } from '../components/StatusBadge';
import { toUiError, type UiError } from '../errors';
import {
  asNonEmptyString,
  draftStatusLabel,
  formatCost,
  formatDateTime,
  promptKindLabel,
  scaleValueLabel,
  visualKindLabel,
} from '../format';
import { newIdempotencyKey } from '../idempotency';
import { colors, shared } from '../theme';
import type { Draft, Job, Profile } from '../types';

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

  // S3: статус/результат черновика. Approve/reject/rework и экспорт — только веб (S3/S4).
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftsError, setDraftsError] = useState<UiError | null>(null);
  const [draftsNonce, setDraftsNonce] = useState(0);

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

  useEffect(() => {
    if (!job || job.status !== 'succeeded') {
      setDrafts(null);
      setDraftsLoading(false);
      setDraftsError(null);
      return;
    }
    let cancelled = false;
    setDraftsLoading(true);
    setDraftsError(null);
    void getApi()
      .listJobDrafts(job.id)
      .then((response) => {
        if (!cancelled) setDrafts(response.items);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setDraftsError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setDraftsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [jobId, job?.status, draftsNonce]);

  const hasActiveDrafts =
    drafts !== null &&
    drafts.some((draft) =>
      draft.versions.some(
        (version) => version.status === 'pending' || version.status === 'rendering',
      ),
    );

  useEffect(() => {
    if (!hasActiveDrafts) return;
    const timer = setTimeout(() => setDraftsNonce((value) => value + 1), POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [hasActiveDrafts, draftsNonce]);

  function refresh(): void {
    setLoadError(null);
    setActionError(null);
    setPollNonce((value) => value + 1);
    setDraftsNonce((value) => value + 1);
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
  const storyboardV3 = job.storyboard && 'schema' in job.storyboard ? job.storyboard : null;
  const storyboardV2 = job.storyboard && !('schema' in job.storyboard) ? job.storyboard : null;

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
          Идеи готовы. Выберите одну идею, чтобы получить варианты сценария.
        </Text>
      ) : null}
      {job.status === 'awaiting_script' ? (
        <Text style={shared.muted}>
          Сценарии готовы. Выберите вариант сценария в веб-интерфейсе (F-08); после выбора раскадровка соберётся из
          шаблона.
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

        {job.style ? (
          <Text style={styles.line}>
            Стиль: {job.style.source === 'user' ? `версия ${job.style.version ?? '—'}` : 'fallback'}; уровни —
            юмор {job.style.levels.humor}, жёсткость {job.style.levels.harshness}, формальность{' '}
            {job.style.levels.formality}
          </Text>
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

      {storyboardV3 ? (
        <View style={shared.card}>
          <Text style={shared.subTitle}>Раскадровка (storyboard.v3)</Text>
          <Text style={shared.muted}>
            Шаблон: v{storyboardV3.template.version}, {storyboardV3.template.id} · всего{' '}
            {storyboardV3.total_duration_sec} с
          </Text>
          {storyboardV3.scenes.map((scene) => (
            <View key={scene.ordinal} style={styles.sceneCard}>
              <View style={styles.sceneHead}>
                <Text style={styles.bold}>Сцена {scene.ordinal}</Text>
                <Text style={shared.muted}>
                  {scene.start_sec}–{scene.start_sec + scene.duration_sec} с
                </Text>
              </View>
              {scene.media.length > 0 ? (
                <Text style={styles.line}>
                  <Text style={styles.bold}>Медиа: </Text>
                  {scene.media.map((media) => `${media.kind}: ${media.title || media.slot_id}`).join('; ')}
                </Text>
              ) : (
                <Text style={styles.line}>Медиа не выбрано для этой сцены.</Text>
              )}
              {scene.text.length > 0 ? (
                <Text style={styles.line}>
                  <Text style={styles.bold}>Текст: </Text>
                  {scene.text.map((text) => `${text.slot_id}: ${text.content}`).join('; ')}
                </Text>
              ) : null}
            </View>
          ))}
          <Text style={shared.muted}>
            Предпросмотр файлов и подтверждение рендера storyboard.v3 доступны в веб-версии; на
            Android доступны статус и метаданные.
          </Text>
        </View>
      ) : storyboardV2 ? (
        <View style={shared.card}>
          <Text style={shared.subTitle}>Раскадровка</Text>
          <Text style={shared.muted}>
            Шаблон: v{storyboardV2.template_version}, {storyboardV2.template_id}
          </Text>
          {storyboardV2.scenes.map((scene) => (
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
          {storyboardV2.slots.length > 0 ? (
            <>
              <Text style={shared.subTitle}>Слоты шаблона</Text>
              {storyboardV2.slots.map((slot) => (
                <Text key={`${slot.slot_id}:${slot.scene_ordinal}`} style={styles.line}>
                  <Text style={styles.bold}>{slot.slot_id}</Text> (сцена {slot.scene_ordinal}):{' '}
                  {slot.content}
                </Text>
              ))}
            </>
          ) : null}
        </View>
      ) : null}

      {job.status === 'succeeded' ? (
        <View style={shared.card}>
          <View style={styles.draftHead}>
            <Text style={shared.subTitle}>Черновик и версии</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: draftsLoading }}
              disabled={draftsLoading}
              onPress={() => setDraftsNonce((value) => value + 1)}
              style={[shared.secondaryButton, draftsLoading && shared.buttonDisabled]}
            >
              <Text style={shared.secondaryButtonText}>
                {draftsLoading ? 'Обновление…' : 'Обновить'}
              </Text>
            </Pressable>
          </View>
          <Text style={shared.muted}>
            Рендер, ревью (approve/reject) и rework выполняются в веб-версии; экспорт — только
            после одобрения владельцем. На Android доступны статус и метаданные версий.
          </Text>

          {draftsError ? (
            <ErrorNotice error={draftsError}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setDraftsNonce((value) => value + 1)}
                style={shared.secondaryButton}
              >
                <Text style={shared.secondaryButtonText}>Повторить</Text>
              </Pressable>
            </ErrorNotice>
          ) : null}
          {drafts === null && draftsError === null ? (
            <Text style={shared.muted}>Загрузка черновиков…</Text>
          ) : null}
          {drafts !== null && drafts.length === 0 ? (
            <Text style={shared.muted}>
              Черновиков пока нет. После рендера в веб-версии здесь появится статус версии.
            </Text>
          ) : null}
          {hasActiveDrafts ? (
            <Text style={shared.muted}>Есть версии в рендере. Статус обновляется автоматически.</Text>
          ) : null}

          {(drafts ?? []).map((draft) => (
            <View key={draft.id} style={styles.draftCard}>
              <Text style={styles.line} selectable>
                <Text style={styles.bold}>Черновик: </Text>
                {draft.id}
              </Text>
              <Text style={styles.line}>
                <Text style={styles.bold}>job_id: </Text>
                {draft.job_id}
              </Text>
              <Text style={styles.line}>
                <Text style={styles.bold}>Шаблон: </Text>
                v{draft.template_version}, {draft.template_id}
              </Text>
              <Text style={styles.line}>
                <Text style={styles.bold}>Создан: </Text>
                {formatDateTime(draft.created_at)}
              </Text>

              {draft.versions.map((version) => (
                <View key={version.id} style={styles.draftVersionCard}>
                  <View style={styles.sceneHead}>
                    <Text style={styles.bold}>Версия {version.version}</Text>
                    <Text style={styles.draftBadge}>{draftStatusLabel(version.status)}</Text>
                  </View>
                  <Text style={styles.line}>
                    <Text style={styles.bold}>Музыка: </Text>
                    {version.music_track_id ? 'трек выбран' : 'без музыки'}
                  </Text>
                  <Text style={styles.line}>
                    <Text style={styles.bold}>Файлы: </Text>
                    без музыки — {version.without_music.available ? 'создан' : 'нет'}; с музыкой —{' '}
                    {version.with_music.available ? 'создан' : 'нет'}
                  </Text>
                  <Text style={styles.line}>
                    <Text style={styles.bold}>Параметры: </Text>
                    {version.width !== null && version.height !== null
                      ? `${version.width}×${version.height}`
                      : '—'}
                    , {version.fps !== null ? `${version.fps} fps` : 'fps —'}, длительность{' '}
                    {version.duration_sec !== null ? `${version.duration_sec} с` : '—'}, кодек{' '}
                    {version.codec ?? '—'}, аудио{' '}
                    {version.audio === null ? '—' : version.audio ? 'есть' : 'нет'}
                  </Text>
                  <Text style={styles.line} selectable>
                    <Text style={styles.bold}>trace_id: </Text>
                    {version.trace_id}
                  </Text>
                  <Text style={styles.line}>
                    <Text style={styles.bold}>Создана: </Text>
                    {formatDateTime(version.created_at)}
                  </Text>
                  {version.error_code ? (
                    <Text style={styles.line}>
                      <Text style={styles.bold}>Ошибка: </Text>
                      {version.error_code}
                      {version.error_message ? ` — ${version.error_message}` : ''}
                    </Text>
                  ) : null}
                  {version.decision ? (
                    <Text style={styles.line}>
                      <Text style={styles.bold}>Решение владельца: </Text>
                      {version.decision}
                      {version.decision_reason ? ` — ${version.decision_reason}` : ''}
                    </Text>
                  ) : null}
                  {version.status === 'ready' ? (
                    <Text style={shared.muted}>Версия готова и ожидает ревью владельца (веб).</Text>
                  ) : null}
                  {version.status === 'approved' ? (
                    <Text style={shared.muted}>
                      Версия одобрена. Экспорт и предпросмотр — в веб-версии (файлы выдаются через
                      API из приватного bucket).
                    </Text>
                  ) : null}
                  {version.status === 'rejected' ? (
                    <Text style={shared.muted}>
                      Версия отклонена. Исправление — новой версией (rework) в веб-версии.
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          ))}
          <Text style={shared.muted}>
            Предпросмотр и скачивание файла черновика на Android не предусмотрены контрактом:
            доступны только метаданные и статус; approve/review — S4, не входит в S3.
          </Text>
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
  draftHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  draftCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
    gap: 4,
    backgroundColor: colors.card,
  },
  draftVersionCard: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 3,
  },
  draftBadge: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
});
