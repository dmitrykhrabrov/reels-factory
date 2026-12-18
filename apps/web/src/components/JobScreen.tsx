import { useEffect, useRef, useState } from 'react';
import { ApiError, type JobStatus } from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import {
  asNonEmptyString,
  formatCost,
  formatDateTime,
  promptKindLabel,
  scaleValueLabel,
  visualKindLabel,
} from '../lib/format';
import { newIdempotencyKey } from '../lib/idempotency';
import type { Job, Profile, UserRole } from '../lib/types';
import { DraftPanel } from './DraftPanel';
import { ErrorNotice } from './ErrorNotice';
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
  const [pollNonce, setPollNonce] = useState(0);
  const lastStatusRef = useRef<JobStatus | null>(null);
  const pendingSelectionRef = useRef<{ jobId: string; ideaId: string; key: string } | null>(
    null,
  );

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
  const isWorking = job.status === 'queued' || job.status === 'processing';
  const jobFailure: UiError | null =
    job.status === 'failed'
      ? job.error
        ? { message: job.error.message, code: job.error.code, trace_id: job.trace_id }
        : { message: 'Job завершился с ошибкой без описания.', trace_id: job.trace_id }
      : null;
  const failureHint = scopeHint(job.error?.details);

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
        <p className="meta">Идеи готовы. Выберите одну идею, чтобы запустить сценарий и раскадровку.</p>
      ) : null}

      {jobFailure ? (
        <ErrorNotice error={jobFailure}>
          {failureHint ? <p className="meta">{failureHint}</p> : null}
        </ErrorNotice>
      ) : null}
      {actionError ? <ErrorNotice error={actionError} /> : null}

      <section className="panel" aria-labelledby="job-info-title">
        <h3 id="job-info-title">Параметры job</h3>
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

      {job.script ? (
        <section className="panel" aria-labelledby="script-title">
          <h3 id="script-title">Сценарий</h3>
          <ol className="scene-list">
            {job.script.scenes.map((scene) => (
              <li key={scene.ordinal} className="scene-card">
                <div className="row">
                  <strong>Сцена {scene.ordinal}</strong>
                  <span className="meta">{scene.duration_sec} с</span>
                </div>
                <p className="scene-text">{scene.text}</p>
                <p>
                  <strong>Визуал:</strong> {scene.visual_note}
                </p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {job.storyboard ? (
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
                  <strong>Визуал:</strong> {visualKindLabel(scene.visual_kind)} —{' '}
                  {scene.visual_note}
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
