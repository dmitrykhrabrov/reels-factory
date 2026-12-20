import { useEffect, useState } from 'react';
import type { JobResponseDto } from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import { ErrorNotice } from './ErrorNotice';

type StoryboardUnion = NonNullable<JobResponseDto['storyboard']>;
export type StoryboardV3 = Extract<StoryboardUnion, { schema: 'storyboard.v3' }>;

interface StoryboardV3PanelProps {
  jobId: string;
  storyboard: StoryboardV3;
}

interface PreviewState {
  url: string;
  kind: string;
  label: string;
}

/**
 * ADR-025: предпросмотр storyboard.v3 с примерами файлов через job-scoped API.
 * До подтверждения рендер не запускается; сам экран только показывает снимок.
 */
export function StoryboardV3Panel({ jobId, storyboard }: StoryboardV3PanelProps) {
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<UiError | null>(null);

  useEffect(() => {
    if (!preview) return;
    const url = preview.url;
    return () => URL.revokeObjectURL(url);
  }, [preview]);

  async function openPreview(assetId: string, kind: string, label: string): Promise<void> {
    if (busyKey !== null || !assetId) return;
    setBusyKey(assetId);
    setError(null);
    try {
      const blob = await api.downloadStoryboardAsset(jobId, assetId);
      const url = URL.createObjectURL(blob);
      setPreview({ url, kind, label });
    } catch (cause: unknown) {
      setError(toUiError(cause));
    } finally {
      setBusyKey(null);
    }
  }

  const audioWarning = storyboard.warnings.find((warning) => warning.code === 'AUDIO_FALLBACK');

  return (
    <section className="panel" aria-labelledby="storyboard-v3-title">
      <h3 id="storyboard-v3-title">Раскадровка (storyboard.v3, LLM tool-поиск)</h3>
      <p className="meta">
        Шаблон: v{storyboard.template.version} · <code>{storyboard.template.id}</code> · всего{' '}
        {storyboard.total_duration_sec} с
      </p>
      <ol className="scene-list">
        {storyboard.scenes.map((scene) => (
          <li key={scene.ordinal} className="scene-card">
            <div className="row">
              <strong>Сцена {scene.ordinal}</strong>
              <span className="meta">
                {scene.start_sec}–{scene.start_sec + scene.duration_sec} с · переход {scene.transition}{' '}
                ({scene.transition_duration_sec} с)
              </span>
            </div>
            {scene.media.length > 0 ? (
              <ul className="plain-list">
                {scene.media.map((media) => (
                  <li key={`${scene.ordinal}:${media.slot_id}:${media.asset_id}`}>
                    <strong>{media.title || media.slot_id}</strong>{' '}
                    <span className="meta">
                      {media.kind} · {media.source}
                      {media.duration_sec !== null ? ` · ${media.duration_sec} с` : ''}
                    </span>
                    {media.description ? <div>{media.description}</div> : null}
                    <div className="meta">
                      Лицензия: {media.license ?? 'не указана'} · Атрибуция: {media.attribution ?? 'не указана'}
                      {media.owner_risk ? ' · Риск владельца (owner_risk)' : ''}
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busyKey !== null}
                      onClick={() => void openPreview(media.asset_id, media.kind, media.title || media.slot_id)}
                    >
                      {busyKey === media.asset_id ? 'Загрузка…' : 'Показать пример'}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="meta">Медиа не выбрано для этой сцены.</p>
            )}
            {scene.text.length > 0 ? (
              <ul className="plain-list">
                {scene.text.map((text) => (
                  <li key={text.slot_id}>
                    <code>{text.slot_id}</code> ({text.role}): {text.content}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>

      <h4>Озвучка</h4>
      {storyboard.audio ? (
        <div>
          <strong>{storyboard.audio.title}</strong>{' '}
          <span className="meta">
            {storyboard.audio.source} · старт {storyboard.audio.start_sec} с
            {storyboard.audio.duration_sec !== null ? ` · длительность ${storyboard.audio.duration_sec} с` : ''}
          </span>
          {storyboard.audio.description ? <div>{storyboard.audio.description}</div> : null}
          <div className="meta">
            Лицензия: {storyboard.audio.license ?? 'не указана'} · Атрибуция:{' '}
            {storyboard.audio.attribution ?? 'не указана'}
            {storyboard.audio.owner_risk ? ' · Риск владельца (owner_risk)' : ''}
          </div>
          <button
            type="button"
            className="secondary"
            disabled={busyKey !== null}
            onClick={() =>
              void openPreview(storyboard.audio!.asset_id, 'music', storyboard.audio!.title || 'audio')
            }
          >
            {busyKey === storyboard.audio.asset_id ? 'Загрузка…' : 'Показать трек'}
          </button>
        </div>
      ) : (
        <p className="meta">
          {audioWarning?.message ??
            'Озвучка не выбрана (search_music ниже порога/пусто или audio=null) — ролик без озвучки.'}
        </p>
      )}

      {storyboard.warnings.length > 0 ? (
        <ul className="plain-list">
          {storyboard.warnings.map((warning, index) => (
            <li key={`${warning.code}:${index}`}>
              <code>{warning.code}</code>: {warning.message}
            </li>
          ))}
        </ul>
      ) : null}

      {error ? <ErrorNotice error={error} /> : null}
      {preview ? (
        <div className="preview-block">
          <h4>Пример файла: {preview.label}</h4>
          {preview.kind === 'video_meme' ? (
            <video className="video-preview" controls src={preview.url} />
          ) : preview.kind === 'music' ? (
            <audio controls src={preview.url} />
          ) : (
            <img alt={preview.label} src={preview.url} />
          )}
          <button type="button" className="secondary" onClick={() => setPreview(null)}>
            Закрыть пример
          </button>
        </div>
      ) : null}
    </section>
  );
}
