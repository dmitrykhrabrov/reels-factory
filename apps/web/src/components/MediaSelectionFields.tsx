import { useMemo } from 'react';
import type { MusicTrackDto, TemplateDto } from '@reels/api-client';
import type { UiError } from '../lib/errors';
import {
  buildTemplateOptions,
  compositionTypeLabel,
  formatDurationSec,
  musicTrackOptionLabel,
  parseTemplateKey,
  sceneCountLabel,
  templateCategoryLabel,
} from '../lib/media';
import { ErrorNotice } from './ErrorNotice';

export interface FallbackTemplate {
  id: string;
  version: string;
  title: string;
  category?: string | null;
  compositionType?: string | null;
  durationSec?: number | null;
  sceneCount?: number | null;
}

interface MediaSelectionFieldsProps {
  templates: TemplateDto[];
  tracks: MusicTrackDto[];
  loading: boolean;
  error: UiError | null;
  templateKeyValue: string;
  onTemplateKeyChange: (key: string) => void;
  musicTrackId: string;
  onMusicTrackIdChange: (id: string) => void;
  fallbackTemplate?: FallbackTemplate | null;
  disabled?: boolean;
  idPrefix: string;
}

/**
 * Общий выбор шаблона (id+version) и трека для рендера/новой версии.
 * Набор шаблонов — активные; резервный шаблон (job/текущей версии) добавляется,
 * чтобы не терять доступный по контракту шаблон из снимка job.
 */
export function MediaSelectionFields({
  templates,
  tracks,
  loading,
  error,
  templateKeyValue,
  onTemplateKeyChange,
  musicTrackId,
  onMusicTrackIdChange,
  fallbackTemplate,
  disabled = false,
  idPrefix,
}: MediaSelectionFieldsProps) {
  const options = useMemo(() => {
    const base = buildTemplateOptions(templates, fallbackTemplate ?? null);
    if (templateKeyValue.length > 0 && !base.some((option) => option.key === templateKeyValue)) {
      const parsed = parseTemplateKey(templateKeyValue);
      if (parsed) {
        base.unshift({
          key: templateKeyValue,
          id: parsed.id,
          version: parsed.version,
          title: 'Текущий шаблон',
          category: null,
          compositionType: null,
          durationSec: null,
          sceneCount: null,
          isFallback: true,
        });
      }
    }
    return base;
  }, [templates, fallbackTemplate, templateKeyValue]);

  const selectedTemplate = options.find((option) => option.key === templateKeyValue) ?? null;
  const selectedTrack = tracks.find((track) => track.id === musicTrackId) ?? null;
  const templateTypeLabel = (option: (typeof options)[number]): string | null =>
    option.compositionType
      ? compositionTypeLabel(option.compositionType)
      : option.category
        ? templateCategoryLabel(option.category)
        : null;
  const templateInputId = `${idPrefix}-template`;
  const trackInputId = `${idPrefix}-track`;

  return (
    <div className="media-selection">
      {loading ? <p className="meta">Загрузка шаблонов и музыкальной библиотеки…</p> : null}
      {error ? <ErrorNotice error={error} /> : null}

      <div className="form-grid">
        <div>
          <label htmlFor={templateInputId}>
            Шаблон <span className="required">*</span>
          </label>
          <select
            id={templateInputId}
            value={templateKeyValue}
            disabled={disabled}
            onChange={(event) => onTemplateKeyChange(event.target.value)}
          >
            {templateKeyValue.length === 0 ? <option value="">Выберите шаблон</option> : null}
            {options.length === 0 ? <option value="">Нет активных шаблонов</option> : null}
            {options.map((option) => (
              <option key={option.key} value={option.key}>
                {option.title} · v{option.version}
                {templateTypeLabel(option) ? ` · ${templateTypeLabel(option)}` : ''}
                {option.durationSec !== null ? ` · ${option.durationSec} с` : ''}
                {option.sceneCount !== null ? ` · ${sceneCountLabel(option.sceneCount)}` : ''}
                {option.isFallback ? ' · шаблон из снимка' : ''}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={trackInputId}>Музыка</label>
          <select
            id={trackInputId}
            value={musicTrackId}
            disabled={disabled}
            onChange={(event) => onMusicTrackIdChange(event.target.value)}
          >
            <option value="">Без музыки</option>
            {tracks.map((track) => (
              <option key={track.id} value={track.id}>
                {musicTrackOptionLabel(track)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {selectedTemplate ? (
        <p className="meta">
          Выбран шаблон: {selectedTemplate.title} (v{selectedTemplate.version}
          {templateTypeLabel(selectedTemplate) ? `, ${templateTypeLabel(selectedTemplate)}` : ''}
          {selectedTemplate.durationSec !== null
            ? `, ${formatDurationSec(selectedTemplate.durationSec)}`
            : ''}
          {selectedTemplate.sceneCount !== null ? `, ${sceneCountLabel(selectedTemplate.sceneCount)}` : ''}).
          Совместимость со слотами/лимитами/сценами проверяет сервер до рендера.
        </p>
      ) : null}

      {selectedTrack ? (
        <p className="meta">
          Трек: {selectedTrack.title}
          {selectedTrack.artist ? ` — ${selectedTrack.artist}` : ''}
          {selectedTrack.duration_sec !== null ? ` · ${selectedTrack.duration_sec} с` : ''}. Будут
          созданы версии «без музыки» и «с музыкой».
        </p>
      ) : (
        <p className="meta">
          Трек не выбран: будет создана только версия «без музыки»; вариант «с музыкой» не
          создаётся.
        </p>
      )}

      {!loading && !error && tracks.length === 0 ? (
        <p className="meta">
          Активных треков нет. Владелец может загрузить треки в разделе «Музыка»; рендер без
          музыки доступен.
        </p>
      ) : null}
    </div>
  );
}
