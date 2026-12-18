import { useEffect, useState } from 'react';
import type { DraftVersionDto } from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import { variantLabel, versionHasFiles } from '../lib/media';
import { ErrorNotice } from './ErrorNotice';

type PreviewVariant = 'with_music' | 'without_music';

interface DraftPreviewProps {
  version: DraftVersionDto;
}

function previewErrorHint(error: UiError): string | null {
  if (error.code === 'DRAFT_NOT_READY') {
    return 'Версия ещё не готова: предпросмотр станет доступен после успешного рендера.';
  }
  if (error.code === 'PREVIEW_UNAVAILABLE') {
    return 'Выбранный вариант файла не создан. Выберите другой вариант или дождитесь рендера.';
  }
  if (error.status === 403) return 'Нет прав на предпросмотр этой версии.';
  if (error.status === 401) return 'Сессия истекла — войдите снова.';
  if (error.status === 404) return 'Версия или файл предпросмотра не найдены.';
  return null;
}

/**
 * Read-only предпросмотр draft-версии через GET /v1/drafts/{id}/versions/{version}/preview.
 * Не является скачиванием/экспортом: не создаёт exports, не меняет статус/ревью,
 * не предлагает download-кнопку. Вариант по умолчанию — with_music, если создан,
 * иначе without_music. Object URL отзывается при смене версии/варианта/размонтировании.
 */
export function DraftPreview({ version }: DraftPreviewProps) {
  const availableVariants: PreviewVariant[] = [];
  if (version.with_music.available) availableVariants.push('with_music');
  if (version.without_music.available) availableVariants.push('without_music');
  const defaultVariant: PreviewVariant | null = availableVariants[0] ?? null;

  const [variant, setVariant] = useState<PreviewVariant | null>(defaultVariant);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    setVariant(defaultVariant);
  }, [version.id, defaultVariant]);

  useEffect(() => {
    if (variant === null) {
      setUrl(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setLoading(true);
    setError(null);
    setUrl(null);
    void api
      .previewDraftVersion(version.draft_id, version.version, variant)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [variant, version.draft_id, version.version]);

  if (!versionHasFiles(version) || variant === null) {
    if (version.status === 'pending' || version.status === 'rendering') {
      return (
        <div className="preview-block draft-preview">
          <h4>Предпросмотр версии</h4>
          <p className="meta">Версия ещё рендерится — предпросмотр появится после готовности.</p>
        </div>
      );
    }
    return (
      <div className="preview-block draft-preview">
        <h4>Предпросмотр версии</h4>
        <p className="meta">
          Файлы версии не созданы — предпросмотр недоступен. Скачивание и экспорт возможны
          только после approve владельцем.
        </p>
      </div>
    );
  }

  const hint = error ? previewErrorHint(error) : null;

  return (
    <div className="preview-block draft-preview">
      <h4>Предпросмотр версии (read-only)</h4>
      <p className="meta">
        Просмотр до approve не является скачиванием или экспортом: запись экспорта не
        создаётся, статус и ревью не меняются. Скачивание и экспорт — только после approve.
      </p>
      {availableVariants.length > 1 ? (
        <div className="row" role="group" aria-label="Вариант предпросмотра">
          {availableVariants.map((item) => (
            <button
              key={item}
              type="button"
              className={variant === item ? 'primary' : 'secondary'}
              onClick={() => setVariant(item)}
            >
              {variantLabel(item)}
            </button>
          ))}
        </div>
      ) : (
        <p className="meta">Вариант: {variantLabel(variant)}.</p>
      )}
      {loading ? <p className="meta">Загрузка предпросмотра…</p> : null}
      {error ? (
        <ErrorNotice error={error}>
          {hint ? <p className="meta">{hint}</p> : null}
        </ErrorNotice>
      ) : null}
      {url !== null && !loading ? (
        <video
          className="video-preview"
          controls
          controlsList="nodownload"
          playsInline
          preload="metadata"
          src={url}
        >
          Ваш браузер не поддерживает предпросмотр видео.
        </video>
      ) : null}
    </div>
  );
}
