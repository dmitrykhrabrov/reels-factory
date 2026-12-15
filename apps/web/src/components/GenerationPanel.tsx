import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ApiError,
  type CreateJobDto,
  type JobAcceptedResponseDto,
} from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import { newIdempotencyKey } from '../lib/idempotency';
import type { Profile, ScaleDefinition, ScaleKey, Settings, Template } from '../lib/types';
import { ErrorNotice } from './ErrorNotice';
import { TemplatePicker } from './TemplatePicker';

interface GenerationPanelProps {
  profile: Profile;
  templates: Template[];
  onCreated: (accepted: JobAcceptedResponseDto) => void;
}

interface ScaleControlProps {
  scale: ScaleDefinition;
  value: string | number;
  onChange: (value: string | number) => void;
}

function ScaleControl({ scale, value, onChange }: ScaleControlProps) {
  const inputId = `scale-${scale.key}`;

  return (
    <div className="scale-row">
      <label htmlFor={inputId} className="scale-label">
        {scale.label}
      </label>
      <p className="meta">{scale.description}</p>
      {scale.options ? (
        <select
          id={inputId}
          value={String(value)}
          onChange={(event) => {
            const option = scale.options?.find((item) => String(item.value) === event.target.value);
            if (option) onChange(option.value);
          }}
        >
          {scale.options.map((option) => (
            <option key={String(option.value)} value={String(option.value)}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <div className="range-line">
          <input
            id={inputId}
            type="range"
            min={scale.min ?? 0}
            max={scale.max ?? 1}
            step={scale.step ?? (scale.key === 'temperature' ? 0.1 : 1)}
            value={typeof value === 'number' ? value : Number(scale.default) || 0}
            onChange={(event) => onChange(Number(event.target.value))}
          />
          <output htmlFor={inputId} className="scale-value">
            {String(value)}
          </output>
        </div>
      )}
      {scale.minLabel || scale.midLabel || scale.maxLabel ? (
        <div className="scale-edges">
          <span>{scale.minLabel}</span>
          <span>{scale.midLabel}</span>
          <span>{scale.maxLabel}</span>
        </div>
      ) : null}
    </div>
  );
}

export function GenerationPanel({ profile, templates, onCreated }: GenerationPanelProps) {
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [templateDetail, setTemplateDetail] = useState<Template | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<UiError | null>(null);

  const [topic, setTopic] = useState('');
  const [audience, setAudience] = useState('');
  const [link, setLink] = useState('');
  const [ownText, setOwnText] = useState('');
  const [settings, setSettings] = useState<Settings>(() => ({ ...profile.defaults }));
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<UiError | null>(null);

  const pendingCreateRef = useRef<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    if (selectedTemplateId === null) {
      setTemplateDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }

    let cancelled = false;
    setTemplateDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    void api
      .getTemplate(selectedTemplateId)
      .then((template) => {
        if (!cancelled) setTemplateDetail(template);
      })
      .catch((error: unknown) => {
        if (!cancelled) setDetailError(toUiError(error));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedTemplateId]);

  function setScaleValue(key: ScaleKey, value: string | number): void {
    if (key === 'length') {
      if (value === 'short' || value === 'medium' || value === 'long') {
        setSettings((previous) => ({ ...previous, length: value }));
      }
      return;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    setSettings((previous) => {
      switch (key) {
        case 'temperature':
          return { ...previous, temperature: value };
        case 'tone':
          return { ...previous, tone: value };
        case 'humor':
          return { ...previous, humor: value };
        case 'harshness':
          return { ...previous, harshness: value };
        case 'seriousness':
          return { ...previous, seriousness: value };
        case 'formality':
          return { ...previous, formality: value };
        default:
          return previous;
      }
    });
  }

  function buildPayload(): CreateJobDto | null {
    if (selectedTemplateId === null) return null;
    const payload: CreateJobDto = {
      template_id: selectedTemplateId,
      topic,
      settings,
    };
    if (audience.length > 0) payload.audience = audience;
    if (link.length > 0) payload.link = link;
    if (ownText.length > 0) payload.own_text = ownText;
    return payload;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitError(null);

    if (selectedTemplateId === null) {
      setSubmitError({ message: 'Сначала выберите шаблон.' });
      return;
    }
    if (topic.trim().length === 0) {
      setSubmitError({ message: 'Заполните поле «Тема».' });
      return;
    }
    const payload = buildPayload();
    if (!payload) return;

    const signature = JSON.stringify(payload);
    const pending = pendingCreateRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    pendingCreateRef.current = { signature, key };

    setSubmitting(true);
    try {
      const accepted = await api.createJob(payload, key);
      pendingCreateRef.current = null;
      onCreated(accepted);
    } catch (error) {
      // Тот же ключ с другим payload сервер отвергает; для нового payload нужен новый ключ.
      if (error instanceof ApiError && error.status === 409) {
        pendingCreateRef.current = null;
      }
      setSubmitError(toUiError(error));
    } finally {
      setSubmitting(false);
    }
  }

  const ready = selectedTemplateId !== null && topic.trim().length > 0;

  return (
    <>
      <TemplatePicker
        templates={templates}
        selectedId={selectedTemplateId}
        onSelect={setSelectedTemplateId}
        detail={templateDetail}
        detailLoading={detailLoading}
        detailError={detailError}
      />

      <section className="panel" aria-labelledby="prompt-title">
        <h2 id="prompt-title">Промпт видео</h2>
        <form onSubmit={handleSubmit}>
          <label htmlFor="job-topic">
            Тема <span className="required">*</span>
          </label>
          <textarea
            id="job-topic"
            name="topic"
            rows={3}
            required
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
          />

          <label htmlFor="job-audience">Аудитория</label>
          <input
            id="job-audience"
            name="audience"
            type="text"
            value={audience}
            onChange={(event) => setAudience(event.target.value)}
          />

          <label htmlFor="job-link">Ссылка</label>
          <input
            id="job-link"
            name="link"
            type="text"
            inputMode="url"
            value={link}
            onChange={(event) => setLink(event.target.value)}
          />
          <p className="meta">Ссылка не скачивается и не подменяет источник.</p>

          <label htmlFor="job-own-text">Свой текст</label>
          <textarea
            id="job-own-text"
            name="own_text"
            rows={4}
            value={ownText}
            onChange={(event) => setOwnText(event.target.value)}
          />
          <p className="meta">Относится только к конкретному видео и не сохраняется в профиль.</p>

          <fieldset className="scale-list">
            <legend>Шкалы</legend>
            {profile.scales.map((scale) => (
              <ScaleControl
                key={scale.key}
                scale={scale}
                value={settings[scale.key]}
                onChange={(value) => setScaleValue(scale.key, value)}
              />
            ))}
          </fieldset>

          {submitError ? <ErrorNotice error={submitError} /> : null}

          <div className="form-actions">
            <button type="submit" className="primary" disabled={submitting || !ready}>
              {submitting ? 'Создание…' : 'Создать job'}
            </button>
            {!ready ? (
              <span className="meta">Заполните тему и выберите шаблон.</span>
            ) : (
              <span className="meta">После создания job обрабатывается асинхронно.</span>
            )}
          </div>
        </form>
      </section>
    </>
  );
}
