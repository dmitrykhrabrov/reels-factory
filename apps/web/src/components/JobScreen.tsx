import { useEffect, useRef, useState } from 'react';
import { buildStyleLayerText } from '@reels/contracts';
import { ApiError, type JobStatus } from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import {
  asNonEmptyString,
  formatCost,
  formatDateTime,
  promptKindLabel,
  scaleValueLabel,
} from '../lib/format';
import { newIdempotencyKey } from '../lib/idempotency';
import type { Job, Profile, UserRole } from '../lib/types';
import { DraftPanel } from './DraftPanel';
import { ErrorNotice } from './ErrorNotice';
import { StoryboardV3Panel } from './StoryboardV3Panel';
import { StatusBadge } from './StatusBadge';

const POLL_INTERVAL_MS = 2000;
const POLL_RETRY_MS = 5000;

interface JobScreenProps {
  jobId: string;
  profile: Profile | null;
  role: UserRole;
  onBack: () => void;
}

function scopeHint(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const scope = (details as { scope?: unknown }).scope;
  if (scope === 'job') return 'Причина: превышен лимит AI-вызовов на одну задачу.';
  if (scope === 'daily') return 'Причина: превышен суточный лимит AI-вызовов (UTC).';
  return null;
}

export function JobScreen({ jobId, profile, role, onBack }: JobScreenProps) {
  const [job, setJob] = useState<Job | null>(null);
  const [loadError, setLoadError] = useState<UiError | null>(null);
  const [actionError, setActionError] = useState<UiError | null>(null);
  const [selectingIdeaId, setSelectingIdeaId] = useState<string | null>(null);
  const [selectingScriptVariantId, setSelectingScriptVariantId] = useState<string | null>(null);
  const [revisingVariantId, setRevisingVariantId] = useState<string | null>(null);
  const [revisionDrafts, setRevisionDrafts] = useState<Record<string, string>>({});
  const [pollNonce, setPollNonce] = useState(0);
  const lastStatusRef = useRef<JobStatus | null>(null);
  const pendingSelectionRef = useRef<{ jobId: string; ideaId: string; key: string } | null>(
    null,
  );
  const pendingScriptRef = useRef<{
    jobId: string;
    variantId: string;
    mode: 'select' | 'revise';
    prompt?: string;
    key: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const load = async (): Promise<void> => {
      try {
        const next = await api.getJob(jobId);
        if (cancelled) return;
        setJob(next);
        setLoadError(null);
        lastStatusRef.current = next.status;
        if (next.status !== 'awaiting_selection' || next.selected_idea_id !== null) {
          setActionError(null);
        }
        if (next.status === 'queued' || next.status === 'processing') {
          timer = window.setTimeout(() => {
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
          timer = window.setTimeout(() => {
            void load();
          }, POLL_RETRY_MS);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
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
      const accepted = await api.selectIdea(job.id, ideaId, key);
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

  async function handleSelectScript(variantId: string): Promise<void> {
    if (!job) return;
    setActionError(null);
    setSelectingScriptVariantId(variantId);

    const pending = pendingScriptRef.current;
    const key =
      pending && pending.jobId === job.id && pending.variantId === variantId && pending.mode === 'select'
        ? pending.key
        : newIdempotencyKey();
    pendingScriptRef.current = { jobId: job.id, variantId, mode: 'select', key };

    try {
      const accepted = await api.selectScript(job.id, variantId, key);
      pendingScriptRef.current = null;
      lastStatusRef.current = accepted.status;
      setJob((previous) => (previous ? { ...previous, status: accepted.status } : previous));
      setPollNonce((value) => value + 1);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 409) {
        pendingScriptRef.current = null;
      }
      setActionError(toUiError(error));
      setPollNonce((value) => value + 1);
    } finally {
      setSelectingScriptVariantId(null);
    }
  }

  async function handleReviseScript(variantId: string): Promise<void> {
    if (!job) return;
    const prompt = (revisionDrafts[variantId] ?? '').trim();
    if (prompt.length === 0) {
      setActionError({ message: 'Введите промпт для ревизии сценария.' });
      return;
    }
    setActionError(null);
    setRevisingVariantId(variantId);

    const pending = pendingScriptRef.current;
    const key =
      pending &&
      pending.jobId === job.id &&
      pending.variantId === variantId &&
      pending.mode === 'revise' &&
      pending.prompt === prompt
        ? pending.key
        : newIdempotencyKey();
    pendingScriptRef.current = { jobId: job.id, variantId, mode: 'revise', prompt, key };

    try {
      await api.reviseScript(job.id, variantId, prompt, key);
      pendingScriptRef.current = null;
      setRevisionDrafts((previous) => ({ ...previous, [variantId]: '' }));
      setPollNonce((value) => value + 1);
    } catch (error: unknown) {
      if (error instanceof ApiError && (error.status === 409 || error.status === 422)) {
        pendingScriptRef.current = null;
      }
      setActionError(toUiError(error));
      setPollNonce((value) => value + 1);
    } finally {
      setRevisingVariantId(null);
    }
  }

  if (!job) {
    return (
      <div className="panel">
        <div className="page-head">
          <button type="button" className="secondary" onClick={onBack}>
            ← К списку job
          </button>
        </div>
        {loadError ? (
          <ErrorNotice error={loadError}>
            <button type="button" className="secondary" onClick={refresh}>
              Повторить
            </button>
          </ErrorNotice>
        ) : (
          <p className="meta">Загрузка job…</p>
        )}
      </div>
    );
  }

  const ideas = job.ideas ?? (job.selected_idea ? [job.selected_idea] : []);
  const canSelect = job.status === 'awaiting_selection' && job.selected_idea_id === null;
  const scriptVariants = job.script_variants ?? [];
  const canSelectScript = job.status === 'awaiting_script' && job.selected_script_variant_id === null;
  const canReviseScript = canSelectScript && job.revision_count < 3;
  const isWorking = job.status === 'queued' || job.status === 'processing';
  const jobFailure: UiError | null =
    job.status === 'failed'
      ? job.error
        ? {
            message: job.error.message,
            code: job.error.code,
            trace_id: job.trace_id,
            ...(job.error.details ? { details: job.error.details } : {}),
          }
        : { message: 'Job завершился с ошибкой без описания.', trace_id: job.trace_id }
      : null;
  const failureHint = scopeHint(job.error?.details);
  const jobStyleTexts = job.style?.variant_texts;
  const jobStyleLayer =
    job.style && jobStyleTexts
      ? buildStyleLayerText({
          source: job.style.source,
          version_id: job.style.version_id,
          version: job.style.version,
          levels: job.style.levels,
          variant_texts: jobStyleTexts,
          style_prompt: job.style.style_prompt ?? null,
        })
      : null;

  return (
    <>
      <div className="page-head">
        <button type="button" className="secondary" onClick={onBack}>
          ← К списку job
        </button>
        <div className="row">
          <h2>Job</h2>
          <StatusBadge status={job.status} />
        </div>
        <button
          type="button"
          className="secondary"
          disabled={selectingIdeaId !== null}
          onClick={refresh}
        >
          Обновить
        </button>
      </div>

      {loadError ? <ErrorNotice error={loadError} /> : null}
      {isWorking ? (
        <p className="meta">Job обрабатывается. Статус обновляется автоматически.</p>
      ) : null}
      {job.status === 'awaiting_selection' ? (
        <p className="meta">Идеи готовы. Выберите одну идею, чтобы получить два варианта сценария.</p>
      ) : null}
      {job.status === 'awaiting_script' ? (
        <p className="meta">
          Сценарии готовы. Выберите вариант сценария — раскадровка соберётся из замороженного шаблона без отдельной
          LLM-стадии.
        </p>
      ) : null}

      {jobFailure ? (
        <ErrorNotice error={jobFailure}>
          {failureHint ? <p className="meta">{failureHint}</p> : null}
        </ErrorNotice>
      ) : null}
      {actionError ? <ErrorNotice error={actionError} /> : null}

      <section className="panel" aria-labelledby="job-info-title">
        <details>
          <summary>
            <h3 id="job-info-title">Параметры job</h3>
          </summary>
        <dl className="kv">
          <div>
            <dt>job_id</dt>
            <dd>
              <code>{job.id}</code>
            </dd>
          </div>
          <div>
            <dt>trace_id</dt>
            <dd>
              <code>{job.trace_id}</code>
            </dd>
          </div>
          <div>
            <dt>Профиль</dt>
            <dd>
              <code>{job.profile_id}</code>
            </dd>
          </div>
          <div>
            <dt>Шаблон</dt>
            <dd>
              {job.template.title} (v{job.template.version}){' '}
              <span className="meta">
                id: <code>{job.template.id}</code>
              </span>
            </dd>
          </div>
          <div>
            <dt>Создан</dt>
            <dd>{formatDateTime(job.created_at)}</dd>
          </div>
          <div>
            <dt>Обновлён</dt>
            <dd>{formatDateTime(job.updated_at)}</dd>
          </div>
          {job.finished_at ? (
            <div>
              <dt>Завершён</dt>
              <dd>{formatDateTime(job.finished_at)}</dd>
            </div>
          ) : null}
          <div>
            <dt>Модель</dt>
            <dd>{job.model}</dd>
          </div>
          <div>
            <dt>Использовано</dt>
            <dd>
              токены: {job.usage.prompt_tokens} / {job.usage.completion_tokens}, стоимость:{' '}
              {formatCost(job.usage.cost_usd)}
            </dd>
          </div>
        </dl>
        </details>
      </section>

      <section className="panel" aria-labelledby="job-input-title">
        <h3 id="job-input-title">Снимок запроса</h3>
        <dl className="kv">
          <div>
            <dt>Тема</dt>
            <dd>{job.input.topic}</dd>
          </div>
          <div>
            <dt>Аудитория</dt>
            <dd>{asNonEmptyString(job.input.audience) ?? 'не задано'}</dd>
          </div>
          <div>
            <dt>Ссылка</dt>
            <dd>{asNonEmptyString(job.input.link) ?? 'не задано'}</dd>
          </div>
          <div>
            <dt>Свой текст</dt>
            <dd>{asNonEmptyString(job.input.own_text) ?? 'не задано'}</dd>
          </div>
        </dl>

        {profile && profile.scales.length > 0 ? (
          <>
            <h4>Шкалы</h4>
            <ul className="plain-list">
              {profile.scales.map((scale) => (
                <li key={scale.key}>
                  {scale.label}: {scaleValueLabel(scale, job.settings[scale.key])}
                </li>
              ))}
            </ul>
          </>
        ) : null}

        {job.style ? (
          <p className="meta">
            Стиль: {job.style.source === 'user' ? `версия ${job.style.version ?? '—'}` : 'fallback (общие настройки)'}; уровни —
            юмор {job.style.levels.humor}, жёсткость {job.style.levels.harshness}, формальность {job.style.levels.formality}.
          </p>
        ) : null}

        <h4>Версии промптов</h4>
        <ul className="plain-list">
          {job.prompt_versions.map((prompt) => (
            <li key={`${prompt.kind}:${prompt.prompt_id}`}>
              {promptKindLabel(prompt.kind)} — v{prompt.version}{' '}
              <span className="meta">
                <code>{prompt.prompt_id}</code>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {job.style ? (
        <section className="panel" aria-labelledby="job-style-title">
          <details>
            <summary>
              <h3 id="job-style-title">Стиль job</h3>
            </summary>
            <dl className="kv">
              <div>
                <dt>Источник</dt>
                <dd>
                  {job.style.source === 'user'
                    ? 'пользовательская версия'
                    : 'fallback (общие настройки)'}
                </dd>
              </div>
              <div>
                <dt>Версия</dt>
                <dd>
                  {job.style.version !== null ? `v${job.style.version}` : '—'}
                  {job.style.version_id ? (
                    <>
                      {' '}
                      · <code>{job.style.version_id}</code>
                    </>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt>Уровни</dt>
                <dd>
                  юмор {job.style.levels.humor}, жёсткость {job.style.levels.harshness}, формальность{' '}
                  {job.style.levels.formality}
                </dd>
              </div>
            </dl>
            {jobStyleTexts ? (
              <>
                <h4>style_prompt</h4>
                <p>
                  {job.style.style_prompt && job.style.style_prompt.trim().length > 0
                    ? job.style.style_prompt
                    : 'не задан'}
                </p>
                <h4>Тексты уровней</h4>
                <ul className="plain-list">
                  <li>
                    <strong>Юмор ({job.style.levels.humor}):</strong> {jobStyleTexts.humor}
                  </li>
                  <li>
                    <strong>Жёсткость ({job.style.levels.harshness}):</strong>{' '}
                    {jobStyleTexts.harshness}
                  </li>
                  <li>
                    <strong>Формальность ({job.style.levels.formality}):</strong>{' '}
                    {jobStyleTexts.formality}
                  </li>
                </ul>
                {jobStyleLayer ? (
                  <>
                    <h4>Собранный [STYLE]</h4>
                    <div className="meta" style={{ whiteSpace: 'pre-wrap' }}>
                      {jobStyleLayer}
                    </div>
                  </>
                ) : null}
              </>
            ) : (
              <p className="meta">
                Тексты стиля не отдаются (job создан другим пользователем) или отсутствуют.
              </p>
            )}
          </details>
        </section>
      ) : null}

      {ideas.length > 0 || job.status === 'awaiting_selection' ? (
        <section className="panel" aria-labelledby="ideas-title">
          <h3 id="ideas-title">Идеи</h3>
          {canSelect ? <p className="meta">Выберите одну идею.</p> : null}
          {ideas.length === 0 ? <p className="meta">Идеи ещё не получены.</p> : null}
          <div className="idea-list">
            {ideas.map((idea) => {
              const selected =
                job.selected_idea_id === idea.idea_id ||
                job.selected_idea?.idea_id === idea.idea_id;
              return (
                <article
                  key={idea.idea_id}
                  className={`idea-card${selected ? ' is-selected' : ''}`}
                >
                  <div className="row">
                    <h4>
                      {idea.ordinal}. {idea.title}
                    </h4>
                    {selected ? <span className="tag">выбрана</span> : null}
                  </div>
                  <p>
                    <strong>Хук:</strong> {idea.hook}
                  </p>
                  <p>
                    <strong>Угол:</strong> {idea.angle}
                  </p>
                  <p>
                    <strong>Резюме:</strong> {idea.summary}
                  </p>
                  <p>
                    <strong>Источники:</strong>{' '}
                    {idea.source_refs.length > 0 ? idea.source_refs.join(' · ') : '—'}
                  </p>
                  {canSelect ? (
                    <button
                      type="button"
                      className="primary"
                      disabled={selectingIdeaId !== null}
                      onClick={() => void handleSelectIdea(idea.idea_id)}
                    >
                      {selectingIdeaId === idea.idea_id ? 'Выбор…' : 'Выбрать идею'}
                    </button>
                  ) : null}
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {scriptVariants.length > 0 || job.status === 'awaiting_script' ? (
        <section className="panel" aria-labelledby="script-title">
          <h3 id="script-title">Сценарий</h3>
          <p className="meta">
            Slot-ready варианты: тексты слотов замороженного шаблона. Сцены, тайминги, фон и медиа задаёт шаблон —
            см. раскадровку. Ревизия промптом создаёт новую версию и не перезаписывает выбранную.
          </p>
          <p className="meta">
            Ревизий: {job.revision_count} из 3
            {job.selected_script_variant_id ? (
              <>
                {' '}
                · выбран вариант <code>{job.selected_script_variant_id}</code>
              </>
            ) : null}
          </p>
          {scriptVariants.length === 0 ? <p className="meta">Варианты сценария ещё не получены.</p> : null}
          <div className="idea-list">
            {scriptVariants.map((variant) => {
              const selected = job.selected_script_variant_id === variant.id || variant.status === 'selected';
              const isActive = variant.status === 'active';
              const draft = revisionDrafts[variant.id] ?? '';
              const isRevising = revisingVariantId === variant.id;
              return (
                <article key={variant.id} className={`idea-card${selected ? ' is-selected' : ''}`}>
                  <div className="row">
                    <h4>
                      Вариант {variant.ordinal} · v{variant.version}
                    </h4>
                    {selected ? <span className="tag">выбран</span> : null}
                    {isActive && !selected ? <span className="tag">актуален</span> : null}
                    {variant.status === 'superseded' ? <span className="tag">заменён</span> : null}
                  </div>
                  <p className="meta">
                    Источник: {variant.source === 'revision' ? 'ревизия промптом' : 'первичная генерация'}
                    {variant.parent_id ? (
                      <>
                        {' '}
                        · родитель <code>{variant.parent_id}</code>
                      </>
                    ) : null}{' '}
                    · id <code>{variant.id}</code>
                  </p>
                  {variant.repair ? (
                    <p className="meta">
                      Текст адаптирован под лимиты: раундов {variant.repair.rounds}, слоты{' '}
                      {variant.repair.slots
                        .map(
                          (slot) =>
                            `вариант ${slot.variant_ordinal}/${slot.slot_id} (${slot.issues.join(', ')})`,
                        )
                        .join('; ')}
                      {variant.repair.issues.length > 0
                        ? ` · issues: ${variant.repair.issues.join(', ')}`
                        : ''}
                      . Итоговый текст показан ниже без обрезки.
                    </p>
                  ) : null}
                  <ul className="plain-list">
                    {variant.content.slots.map((slot) => (
                      <li key={slot.slot_id}>
                        <code>{slot.slot_id}</code>: {slot.content}
                      </li>
                    ))}
                  </ul>
                  {canSelectScript && isActive ? (
                    <button
                      type="button"
                      className="primary"
                      disabled={selectingScriptVariantId !== null || revisingVariantId !== null}
                      onClick={() => void handleSelectScript(variant.id)}
                    >
                      {selectingScriptVariantId === variant.id ? 'Выбор…' : 'Выбрать сценарий'}
                    </button>
                  ) : null}
                  {canReviseScript && isActive ? (
                    <>
                      <label htmlFor={`revision-${variant.id}`}>Промпт ревизии</label>
                      <textarea
                        id={`revision-${variant.id}`}
                        rows={2}
                        maxLength={4000}
                        value={draft}
                        disabled={isRevising}
                        placeholder="Например: сделай хук короче и мягче"
                        onChange={(event) =>
                          setRevisionDrafts((previous) => ({ ...previous, [variant.id]: event.target.value }))
                        }
                      />
                      <button
                        type="button"
                        className="secondary"
                        disabled={isRevising || selectingScriptVariantId !== null || draft.trim().length === 0}
                        onClick={() => void handleReviseScript(variant.id)}
                      >
                        {isRevising ? 'Ревизия…' : 'Ревизовать промптом'}
                      </button>
                    </>
                  ) : null}
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {job.script ? (
        <section className="panel" aria-labelledby="script-legacy-title">
          <h3 id="script-legacy-title">Сценарий (legacy)</h3>
          <p className="meta">
            Текстовая стадия. Сцены, тайминги, фон и медиа задаёт замороженный шаблон — см. раскадровку.
          </p>
          <ol className="scene-list">
            {job.script.scenes.map((scene) => (
              <li key={scene.ordinal} className="scene-card">
                <p className="scene-text">{scene.text}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {job.storyboard && 'schema' in job.storyboard && job.storyboard.schema === 'storyboard.v3' ? (
        <StoryboardV3Panel jobId={job.id} storyboard={job.storyboard} />
      ) : null}

      {job.storyboard && !('schema' in job.storyboard) ? (
        <section className="panel" aria-labelledby="storyboard-title">
          <h3 id="storyboard-title">Раскадровка</h3>
          <p className="meta">
            Шаблон: v{job.storyboard.template_version} ·{' '}
            <code>{job.storyboard.template_id}</code>
          </p>
          <ol className="scene-list">
            {job.storyboard.scenes.map((scene) => (
              <li key={scene.ordinal} className="scene-card">
                <div className="row">
                  <strong>Сцена {scene.ordinal}</strong>
                  <span className="meta">
                    {scene.start_sec}–{scene.start_sec + scene.duration_sec} с
                  </span>
                </div>
                <p>
                  <strong>Шаблон:</strong> {scene.visual_note}
                </p>
              </li>
            ))}
          </ol>

          {job.storyboard.slots.length > 0 ? (
            <>
              <h4>Слоты шаблона</h4>
              <ul className="plain-list">
                {job.storyboard.slots.map((slot) => (
                  <li key={`${slot.slot_id}:${slot.scene_ordinal}`}>
                    <code>{slot.slot_id}</code> (сцена {slot.scene_ordinal}): {slot.content}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}

      {job.status === 'succeeded' ? <DraftPanel job={job} role={role} /> : null}
    </>
  );
}
