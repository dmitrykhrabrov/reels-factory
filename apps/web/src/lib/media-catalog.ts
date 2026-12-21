import { useCallback, useEffect, useState } from 'react';
import type { MusicTrackDto, TemplateDto } from '@reels/api-client';
import { api } from './api';
import { toUiError, type UiError } from './errors';
import { selectableTemplates } from './media';

export interface MediaCatalog {
  templates: TemplateDto[];
  tracks: MusicTrackDto[];
  loading: boolean;
  error: UiError | null;
  reload: () => void;
}

/**
 * Каталог для выбора шаблона/трека при рендере и rework:
 * активные шаблоны и активная музыкальная библиотека (одинаковый контракт для owner/author).
 */
export function useMediaCatalog(): MediaCatalog {
  const [templates, setTemplates] = useState<TemplateDto[]>([]);
  const [tracks, setTracks] = useState<MusicTrackDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<UiError | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void Promise.all([
      api.listTemplates(),
      api.listMusicTracks({ status: 'active', limit: 100 }),
    ])
      .then(([templateResponse, musicResponse]) => {
        if (cancelled) return;
        // Только активные шаблоны 4 типов со storyboard_mode=llm_tools (fix-23):
        // archived/legacy не предлагаются для новых job/рендеров.
        setTemplates(selectableTemplates(templateResponse.items));
        setTracks(musicResponse.items);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setTemplates([]);
        setTracks([]);
        setError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  return { templates, tracks, loading, error, reload };
}
