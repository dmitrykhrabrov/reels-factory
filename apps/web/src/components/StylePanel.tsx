import { useEffect, useRef, useState } from 'react';
import { buildStyleLayerText, styleLevelsFromSettings } from '@reels/contracts';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import { formatDateTime } from '../lib/format';
import type {
  Profile,
  StyleAnswers,
  StyleProfile,
  StyleProfileVersion,
  StyleVariants,
} from '../lib/types';
import { ErrorNotice } from './ErrorNotice';

type ScaleKey = 'humor' | 'harshness' | 'formality';
type LevelKey = '1' | '2' | '3';

const SCALES: Array<{
  key: ScaleKey;
  label: string;
  hint: string;
  levels: Array<{ key: LevelKey; label: string }>;
}> = [
  {
    key: 'humor',
    label: 'Юмор',
    hint: 'Опишите, какой юмор вам близок. Примеры шуток — необязательно; это только стилевой ориентир.',
    levels: [
      { key: '1', label: 'Лёгкий' },
      { key: '2', label: 'Средний' },
      { key: '3', label: 'Сильный' },
    ],
  },
  {
    key: 'harshness',
    label: 'Жёсткость',
    hint: 'Насколько прямо и жёстко можно формулировать мысль (без грубости и обвинений).',
    levels: [
      { key: '1', label: 'Мягко' },
      { key: '2', label: 'Умеренно жёстко' },
      { key: '3', label: 'Жёстко' },
    ],
  },
  {
    key: 'formality',
    label: 'Формальность',
    hint: 'Степень официальности речи.',
    levels: [
      { key: '1', label: 'Разговорно' },
      { key: '2', label: 'Нейтрально' },
      { key: '3', label: 'Официально' },
    ],
  },
];

const REFERENCE_SUGGESTIONS: Record<'comedians' | 'shows' | 'memes', string[]> = {
  comedians: ['Стендап', 'Импровизация', 'КВН'],
  shows: ['Подкаст', 'Интервью', 'Обзор'],
  memes: ['Мемы', 'Комикс', 'Реакции'],
};

interface AnswersForm {
  humorDescription: string;
  jokeExamples: string;
  comedians: string[];
  shows: string[];
  memes: string[];
  harshnessDescription: string;
  formalityDescription: string;
}

type VariantsState = Record<ScaleKey, Record<LevelKey, string>>;

function emptyVariants(): VariantsState {
  return {
    humor: { '1': '', '2': '', '3': '' },
    harshness: { '1': '', '2': '', '3': '' },
    formality: { '1': '', '2': '', '3': '' },
  };
}

function emptyAnswers(): AnswersForm {
  return {
    humorDescription: '',
    jokeExamples: '',
    comedians: [],
    shows: [],
    memes: [],
    harshnessDescription: '',
    formalityDescription: '',
  };
}

function answersFromVersion(version: StyleProfileVersion | null | undefined): AnswersForm {
  if (!version) return emptyAnswers();
  return {
    humorDescription: version.answers.humor.description,
    jokeExamples: (version.answers.humor.joke_examples ?? []).join('\n'),
    comedians: version.answers.humor.references?.comedians ?? [],
    shows: version.answers.humor.references?.shows ?? [],
    memes: version.answers.humor.references?.memes ?? [],
    harshnessDescription: version.answers.harshness.description,
    formalityDescription: version.answers.formality.description,
  };
}

function variantsFromVersion(version: StyleProfileVersion | null | undefined): VariantsState {
  const result = emptyVariants();
  if (!version) return result;
  for (const scale of ['humor', 'harshness', 'formality'] as const) {
    const block = version.variants[scale];
    if (!block) continue;
    for (const level of ['1', '2', '3'] as const) {
      result[scale][level] = block[level] ?? '';
    }
  }
  return result;
}

function tagsFromText(text: string): string[] {
  return text
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .slice(0, 10);
}

function TagEditor({
  label,
  values,
  suggestions,
  disabled,
  onChange,
}: {
  label: string;
  values: string[];
  suggestions: string[];
  disabled: boolean;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const [textMode, setTextMode] = useState(false);
  const [text, setText] = useState(values.join(', '));

  function add(tag: string): void {
    const trimmed = tag.trim();
    if (trimmed.length === 0 || values.includes(trimmed) || values.length >= 10) return;
    onChange([...values, trimmed]);
  }

  return (
    <div className="style-tags">
      <span className="style-tags-label">{label}</span>
      <div className="style-tags-list">
        {values.length === 0 ? <span className="meta">не выбрано</span> : null}
        {values.map((tag) => (
          <button
            key={tag}
            type="button"
            className="style-tag is-selected"
            disabled={disabled}
            onClick={() => onChange(values.filter((item) => item !== tag))}
            title="Убрать тег"
          >
            {tag} ×
          </button>
        ))}
      </div>
      <div className="style-tags-suggestions">
        {suggestions
          .filter((tag) => !values.includes(tag))
          .map((tag) => (
            <button
              key={tag}
              type="button"
              className="style-tag"
              disabled={disabled}
              onClick={() => add(tag)}
            >
              + {tag}
            </button>
          ))}
      </div>
      {textMode ? (
        <div className="style-tags-input">
          <input
            type="text"
            value={text}
            disabled={disabled}
            onChange={(event) => setText(event.target.value)}
            placeholder="Теги через запятую"
          />
          <button
            type="button"
            className="secondary"
            disabled={disabled}
            onClick={() => {
              onChange(tagsFromText(text));
              setTextMode(false);
            }}
          >
            Применить
          </button>
        </div>
      ) : (
        <div className="style-tags-input">
          <input
            type="text"
            value={draft}
            disabled={disabled}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add(draft);
                setDraft('');
              }
            }}
            placeholder="Добавить свой тег"
          />
          <button
            type="button"
            className="secondary"
            disabled={disabled || draft.trim().length === 0}
            onClick={() => {
              add(draft);
              setDraft('');
            }}
          >
            Добавить
          </button>
          <button
            type="button"
            className="secondary"
            disabled={disabled}
            onClick={() => {
              setText(values.join(', '));
              setTextMode(true);
            }}
          >
            Списком
          </button>
        </div>
      )}
    </div>
  );
}

export function StylePanel({ profile = null }: { profile?: Profile | null }) {
  const [data, setData] = useState<StyleProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<UiError | null>(null);
  const [actionError, setActionError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false);

  const [answers, setAnswers] = useState<AnswersForm>(() => emptyAnswers());
  const [variants, setVariants] = useState<VariantsState>(() => emptyVariants());
  const [stylePrompt, setStylePrompt] = useState('');

  function applyData(next: StyleProfile, preferDraft = true): void {
    setData(next);
    const source = preferDraft ? next.draft ?? next.active_version : next.active_version ?? next.draft;
    setAnswers(answersFromVersion(source));
    setVariants(variantsFromVersion(source));
    setStylePrompt(source?.style_prompt ?? '');
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void api
      .getStyleProfile()
      .then((response) => {
        if (cancelled) return;
        applyData(response);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(toUiError(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function runBusy(label: string, action: () => Promise<void>): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(label);
    setActionError(null);
    try {
      await action();
    } catch (error: unknown) {
      setActionError(toUiError(error));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  function buildAnswers(): StyleAnswers | null {
    const humorDescription = answers.humorDescription.trim();
    const harshnessDescription = answers.harshnessDescription.trim();
    const formalityDescription = answers.formalityDescription.trim();
    if (!humorDescription || !harshnessDescription || !formalityDescription) {
      setActionError({ message: 'Заполните описания юмора, жёсткости и формальности.' });
      return null;
    }
    const jokeExamples = answers.jokeExamples
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(0, 10);
    const references: NonNullable<StyleAnswers['humor']['references']> = {};
    if (answers.comedians.length > 0) references.comedians = answers.comedians;
    if (answers.shows.length > 0) references.shows = answers.shows;
    if (answers.memes.length > 0) references.memes = answers.memes;
    return {
      humor: {
        description: humorDescription,
        ...(jokeExamples.length > 0 ? { joke_examples: jokeExamples } : {}),
        ...(Object.keys(references).length > 0 ? { references } : {}),
      },
      harshness: { description: harshnessDescription },
      formality: { description: formalityDescription },
    };
  }

  function buildVariants(): StyleVariants | null {
    for (const scale of SCALES) {
      for (const level of scale.levels) {
        if (variants[scale.key][level.key].trim().length === 0) {
          setActionError({
            message: `Заполните вариант «${scale.label} — ${level.label}» или сгенерируйте варианты.`,
          });
          return null;
        }
      }
    }
    return {
      humor: { ...variants.humor },
      harshness: { ...variants.harshness },
      formality: { ...variants.formality },
    };
  }

  const onGenerate = (): void =>
    void runBusy('generate', async () => {
      const answersBody = buildAnswers();
      if (!answersBody) return;
      // Анкета сохраняется в единственный draft; затем LLM генерирует варианты.
      const afterPut = await api.putStyleProfile({ answers: answersBody });
      setData(afterPut);
      const afterPreview = await api.previewStyleProfile({});
      applyData(afterPreview);
    });

  const onSaveVariants = (): void =>
    void runBusy('save', async () => {
      const variantsBody = buildVariants();
      if (!variantsBody) return;
      const saved = await api.putStyleProfile({
        variants: variantsBody,
        style_prompt: stylePrompt.trim().length > 0 ? stylePrompt.trim() : null,
      });
      applyData(saved);
    });

  const onActivate = (): void =>
    void runBusy('activate', async () => {
      const draft = data?.draft;
      if (!draft) {
        setActionError({ message: 'Нет черновика для активации.' });
        return;
      }
      const activated = await api.activateStyleProfile({ version_id: draft.id });
      applyData(activated);
    });

  if (loading) return <p className="meta">Загрузка стиля…</p>;
  if (loadError) {
    return (
      <div className="panel">
        <ErrorNotice error={loadError}>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setLoading(true);
              setLoadError(null);
              void api
                .getStyleProfile()
                .then((response) => applyData(response))
                .catch((error: unknown) => setLoadError(toUiError(error)))
                .finally(() => setLoading(false));
            }}
          >
            Повторить
          </button>
        </ErrorNotice>
      </div>
    );
  }

  const active = data?.active_version ?? null;
  const draft = data?.draft ?? null;
  const versions = data?.versions ?? [];
  const disabled = busy !== null;
  // fix-24 §3.7: read-only снимок активной версии для уровней по умолчанию профиля
  // (или 2/2/2 без профиля); точные уровни job — в блоке «Стиль job».
  const activeLevels = profile
    ? styleLevelsFromSettings(profile.defaults)
    : { humor: 2 as const, harshness: 2 as const, formality: 2 as const };
  const activeVariant = (scale: ScaleKey, level: 1 | 2 | 3): string =>
    active?.variants?.[scale]?.[String(level)] ?? '';
  const activeSnapshot =
    active &&
    activeVariant('humor', activeLevels.humor) &&
    activeVariant('harshness', activeLevels.harshness) &&
    activeVariant('formality', activeLevels.formality)
      ? {
          source: 'user' as const,
          version_id: active.id,
          version: active.version,
          levels: activeLevels,
          variant_texts: {
            humor: activeVariant('humor', activeLevels.humor),
            harshness: activeVariant('harshness', activeLevels.harshness),
            formality: activeVariant('formality', activeLevels.formality),
          },
          style_prompt: active.style_prompt ?? null,
        }
      : null;

  return (
    <div className="stack">
      {!active ? (
        <section className="panel style-onboarding" aria-label="Онбординг стиля">
          <h2>Настроить стиль</h2>
          <p className="meta">
            Активного стиля пока нет — генерация идёт через общие настройки (fallback). Это не блокирует
            создание job; стиль можно настроить позже.
          </p>
        </section>
      ) : null}

      {active ? (
        <section className="panel" aria-labelledby="style-current-prompt-title">
          <details>
            <summary>
              <h2 id="style-current-prompt-title">Текущий промпт пользователя</h2>
            </summary>
            <p className="meta">
              Только чтение. Пример для уровней по умолчанию
              {profile ? ' профиля' : ' 2/2/2'}; точные уровни job — в блоке «Стиль job».
            </p>
            <h3>style_prompt</h3>
            <p>{active.style_prompt && active.style_prompt.trim().length > 0 ? active.style_prompt : 'не задан'}</p>
            <h3>9 вариантов по уровням</h3>
            <ul className="plain-list">
              {SCALES.flatMap((scale) =>
                scale.levels.map((level) => (
                  <li key={`${scale.key}-${level.key}`}>
                    <strong>
                      {scale.label} — {level.label} ({level.key}):
                    </strong>{' '}
                    {active.variants?.[scale.key]?.[level.key] ?? '—'}
                  </li>
                )),
              )}
            </ul>
            {activeSnapshot ? (
              <>
                <h3>
                  Собранный [STYLE] (уровни {activeLevels.humor}/{activeLevels.harshness}/
                  {activeLevels.formality})
                </h3>
                <div className="meta" style={{ whiteSpace: 'pre-wrap' }}>
                  {buildStyleLayerText(activeSnapshot)}
                </div>
              </>
            ) : (
              <p className="meta">Недостаточно данных для сборки [STYLE].</p>
            )}
          </details>
        </section>
      ) : null}

      <section className="panel" aria-labelledby="style-questionnaire-title">
        <h2 id="style-questionnaire-title">Анкета стиля</h2>
        <p className="meta">
          Три блока со свободным вводом. Примеры шуток — необязательно; любимые комики/шоу/мемы — теги с
          подсказками и своим вводом. Примеры — только стилевые ориентиры: финальный текст не копирует
          чужие шутки и не имитирует реальных людей.
        </p>

        <div className="style-question-block">
          <h3>Юмор</h3>
          <p className="meta">{SCALES[0]!.hint}</p>
          <label htmlFor="style-humor-description">Описание юмора</label>
          <textarea
            id="style-humor-description"
            rows={3}
            maxLength={500}
            disabled={disabled}
            value={answers.humorDescription}
            onChange={(event) => setAnswers((prev) => ({ ...prev, humorDescription: event.target.value }))}
          />
          <label htmlFor="style-joke-examples">Примеры шуток (необязательно, по одному в строке)</label>
          <textarea
            id="style-joke-examples"
            rows={3}
            maxLength={3000}
            disabled={disabled}
            value={answers.jokeExamples}
            onChange={(event) => setAnswers((prev) => ({ ...prev, jokeExamples: event.target.value }))}
          />
          <TagEditor
            label="Любимые комики"
            values={answers.comedians}
            suggestions={REFERENCE_SUGGESTIONS.comedians}
            disabled={disabled}
            onChange={(next) => setAnswers((prev) => ({ ...prev, comedians: next }))}
          />
          <TagEditor
            label="Любимые шоу"
            values={answers.shows}
            suggestions={REFERENCE_SUGGESTIONS.shows}
            disabled={disabled}
            onChange={(next) => setAnswers((prev) => ({ ...prev, shows: next }))}
          />
          <TagEditor
            label="Любимые мемы"
            values={answers.memes}
            suggestions={REFERENCE_SUGGESTIONS.memes}
            disabled={disabled}
            onChange={(next) => setAnswers((prev) => ({ ...prev, memes: next }))}
          />
        </div>

        <div className="style-question-block">
          <h3>Жёсткость</h3>
          <p className="meta">{SCALES[1]!.hint}</p>
          <label htmlFor="style-harshness-description">Описание жёсткости</label>
          <textarea
            id="style-harshness-description"
            rows={2}
            maxLength={500}
            disabled={disabled}
            value={answers.harshnessDescription}
            onChange={(event) => setAnswers((prev) => ({ ...prev, harshnessDescription: event.target.value }))}
          />
        </div>

        <div className="style-question-block">
          <h3>Формальность</h3>
          <p className="meta">{SCALES[2]!.hint}</p>
          <label htmlFor="style-formality-description">Описание формальности</label>
          <textarea
            id="style-formality-description"
            rows={2}
            maxLength={500}
            disabled={disabled}
            value={answers.formalityDescription}
            onChange={(event) => setAnswers((prev) => ({ ...prev, formalityDescription: event.target.value }))}
          />
        </div>

        {actionError ? <ErrorNotice error={actionError} /> : null}

        <div className="form-actions">
          <button type="button" className="primary" disabled={disabled} onClick={onGenerate}>
            {busy === 'generate' ? 'Генерация…' : 'Сгенерировать варианты'}
          </button>
          <span className="meta">LLM соберёт 3×3 вариантов и общий стилевой текст; предпросмотр можно править.</span>
        </div>
      </section>

      <section className="panel" aria-labelledby="style-variants-title">
        <h2 id="style-variants-title">Варианты стиля</h2>
        <p className="meta">
          Чёрновик: {draft ? `версия ${draft.version}` : 'нет — сначала заполните анкету и сгенерируйте варианты'}.
          Финальный промпт собирает composer; шкала job выбирает вариант своего уровня.
        </p>
        {SCALES.map((scale) => (
          <fieldset key={scale.key} className="style-variant-group">
            <legend>{scale.label}</legend>
            {scale.levels.map((level) => (
              <div key={level.key} className="style-variant-row">
                <label htmlFor={`style-${scale.key}-${level.key}`}>
                  {level.label} ({level.key})
                </label>
                <textarea
                  id={`style-${scale.key}-${level.key}`}
                  rows={2}
                  maxLength={300}
                  disabled={disabled}
                  value={variants[scale.key][level.key]}
                  onChange={(event) =>
                    setVariants((prev) => ({
                      ...prev,
                      [scale.key]: { ...prev[scale.key], [level.key]: event.target.value },
                    }))
                  }
                />
              </div>
            ))}
          </fieldset>
        ))}
        <label htmlFor="style-prompt">Общий стилевой текст (style_prompt, ≤600)</label>
        <textarea
          id="style-prompt"
          rows={3}
          maxLength={600}
          disabled={disabled}
          value={stylePrompt}
          onChange={(event) => setStylePrompt(event.target.value)}
        />

        <div className="form-actions">
          <button type="button" className="secondary" disabled={disabled || !draft} onClick={onSaveVariants}>
            {busy === 'save' ? 'Сохранение…' : 'Сохранить правки'}
          </button>
          <button type="button" className="primary" disabled={disabled || !draft} onClick={onActivate}>
            {busy === 'activate' ? 'Активация…' : 'Активировать'}
          </button>
          <span className="meta">Активная версия не меняется до активации нового черновика.</span>
        </div>
      </section>

      <section className="panel" aria-labelledby="style-history-title">
        <h2 id="style-history-title">История версий</h2>
        {versions.length === 0 ? (
          <p className="meta">Версий пока нет.</p>
        ) : (
          <ul className="plain-list">
            {versions.map((version) => (
              <li key={version.id}>
                v{version.version} · {version.status} · {formatDateTime(version.created_at)}
                {version.generated_by ? ` · ${version.generated_by}` : ''}
                {version.reviewed_by ? ' · подтверждено' : ''}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function StyleOnboardingBanner({ onOpen }: { onOpen: () => void }) {
  const [hasActive, setHasActive] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void api
      .getStyleProfile()
      .then((response) => {
        if (!cancelled) setHasActive(Boolean(response.active_version));
      })
      .catch(() => {
        // Онбординг неблокирующий: ошибка загрузки стиля не мешает генерации.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (hasActive) return null;
  return (
    <div className="style-banner" role="status">
      <span>Стиль ещё не настроен — генерация идёт через общие настройки.</span>
      <button type="button" className="secondary" onClick={onOpen}>
        Настроить стиль
      </button>
    </div>
  );
}
