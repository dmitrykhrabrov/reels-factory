import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { TemplateMediaDto, TemplateSpecDto } from '@reels/api-client';
import {
  ALLOWED_FONT_FAMILIES,
  COMPOSITION_TRANSITIONS,
  COMPOSITION_TYPES,
  DESIGN_CODE_VERSIONS,
  TRANSITION_DURATION_RANGES,
  getTextZoneSpec,
  isCompositionType,
  isValidHexColor,
  type CompositionSlotRole,
  type CompositionTransition,
  type CompositionType,
  type DesignCodeVersion,
} from '@reels/contracts';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import {
  compositionRoleLabel,
  compositionTransitionLabel,
  compositionTypeLabel,
  templateMediaKindLabel,
  templateMediaRightsConfirmed,
} from '../lib/media';
import {
  COMPOSITION_TO_CATEGORY,
  allowedMediaKindsForType,
  allowedRolesForType,
  checkTemplateForm,
  createEmptyTemplateForm,
  defaultTransitionDuration,
  emptyMediaRefForm,
  emptySceneForm,
  emptySlotForm,
  presetForType,
  resetCompositionForType,
  templateFormFromSpec,
  type MediaRefForm,
  type SceneForm,
  type SlotForm,
  type TemplateFormIssue,
  type TemplateVersionForm,
  type TextRefForm,
} from '../lib/template-composition';
import { fetchAllTemplateMedia } from '../lib/template-media';
import { ErrorNotice } from './ErrorNotice';
import { TemplateCompositionPreview } from './TemplateCompositionPreview';

const TYPE_DESCRIPTIONS: Record<CompositionType, string> = {
  photo_slideshow: '3–7 фото, Ken Burns и переходы; без видеофайла',
  meme_caption: '1–3 мема/картинки + подписи и CTA',
  author_intro_memes: 'авторское видео → мемы; медиа без звука',
  quote_card: 'крупная цитата; фон — цвет или фиксированное фото',
};

const EDITOR_INPUT_PREFIX = 'tpl-editor';

interface TemplateVersionEditorProps {
  mode: 'create' | 'version';
  templateId: string | null;
  initialSpec: TemplateSpecDto | null;
  /** Изменить значение, когда медиа-библиотека загрузила/изменила ассеты. */
  mediaRefreshKey?: number;
  onSaved: (saved: TemplateSpecDto, mode: 'create' | 'version') => void;
  onCancel: () => void;
}

function nextSlotId(slots: SlotForm[]): string {
  const used = new Set(slots.map((slot) => slot.id.trim()));
  let index = slots.length + 1;
  while (used.has(`slot_${index}`) || used.has('')) index += 1;
  return `slot_${index}`;
}

function issueContext(issue: TemplateFormIssue): string {
  const parts: string[] = [];
  if (issue.scene_ordinal !== undefined) parts.push(`сцена ${issue.scene_ordinal}`);
  if (issue.slot_id) parts.push(`слот ${issue.slot_id}`);
  if (issue.asset_id) parts.push(`ассет ${issue.asset_id}`);
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

function IssueList({ issues }: { issues: TemplateFormIssue[] }) {
  const visible = issues.slice(0, 12);
  return (
    <>
      <ul className="plain-list error-issues">
        {visible.map((issue, index) => (
          <li key={`${issue.code}-${index}`}>
            <code>{issue.code}</code>
            {' — '}
            {issue.message}
            {issueContext(issue)}
          </li>
        ))}
      </ul>
      {issues.length > visible.length ? (
        <p className="meta">Показаны первые {visible.length} из {issues.length}.</p>
      ) : null}
    </>
  );
}

/**
 * Минимальный owner-редактор версии шаблона поддерживаемого типа (Q-S35-3=A).
 * Без произвольной вёрстки: тип композиции, сцены/переходы, текстовые слоты,
 * фиксированные медиа из версии, палитра/шрифты. Сохраняет новую неизменяемую
 * версию через API; окончательную проверку выполняет сервер.
 */
export function TemplateVersionEditor({
  mode,
  templateId,
  initialSpec,
  mediaRefreshKey = 0,
  onSaved,
  onCancel,
}: TemplateVersionEditorProps) {
  const [form, setForm] = useState<TemplateVersionForm>(() =>
    initialSpec ? templateFormFromSpec(initialSpec) : createEmptyTemplateForm(),
  );
  const [media, setMedia] = useState<TemplateMediaDto[]>([]);
  const [mediaLoading, setMediaLoading] = useState(true);
  const [mediaError, setMediaError] = useState<UiError | null>(null);
  const [mediaNonce, setMediaNonce] = useState(0);

  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<UiError | null>(null);
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setMediaLoading(true);
    setMediaError(null);
    void fetchAllTemplateMedia()
      .then((items) => {
        if (!cancelled) setMedia(items);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setMediaError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setMediaLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mediaNonce, mediaRefreshKey]);

  const check = useMemo(() => checkTemplateForm(form, media), [form, media]);
  const totalDuration = useMemo(
    () =>
      Math.round(
        form.scenes.reduce((sum, scene) => {
          const value = Number(scene.duration_sec.replace(',', '.'));
          return sum + (Number.isFinite(value) ? value : 0);
        }, 0) * 1000,
      ) / 1000,
    [form.scenes],
  );

  const activeAllowedAssets = useMemo(() => {
    const allowedKinds = new Set(allowedMediaKindsForType(form.compositionType));
    return media.filter((asset) => asset.status === 'active' && allowedKinds.has(asset.kind));
  }, [media, form.compositionType]);

  function legacyNotice(): string | null {
    if (!initialSpec) return null;
    if (!isCompositionType(initialSpec.composition_type)) {
      return 'Текущая версия — legacy (вне поддерживаемых типов). При сохранении будет создана версия поддерживаемого типа; legacy-слоты и сцены автоматически не переносятся — настройте конфиг явно.';
    }
    if (initialSpec.slots.some((slot) => slot.kind !== 'text')) {
      return 'В версиях поддерживаемых типов допустимы только текстовые слоты: не-текстовые слоты legacy в новую версию не перенесены.';
    }
    return null;
  }

  function updateField<K extends keyof TemplateVersionForm>(
    field: K,
    value: TemplateVersionForm[K],
  ): void {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  function updateSlot(index: number, patch: Partial<SlotForm>): void {
    setForm((previous) => {
      const current = previous.slots[index];
      if (!current) return previous;
      const oldId = current.id;
      const nextSlots = previous.slots.map((slot, slotIndex) =>
        slotIndex === index ? { ...slot, ...patch } : slot,
      );
      const nextScenes =
        patch.id !== undefined && patch.id !== oldId
          ? previous.scenes.map((scene) => ({
              ...scene,
              text: scene.text.map((ref) =>
                ref.slot_id === oldId ? { ...ref, slot_id: patch.id ?? '' } : ref,
              ),
            }))
          : previous.scenes;
      return { ...previous, slots: nextSlots, scenes: nextScenes };
    });
  }

  function addSlot(): void {
    setForm((previous) => ({
      ...previous,
      slots: [
        ...previous.slots,
        {
          ...emptySlotForm(),
          id: nextSlotId(previous.slots),
          description: 'Текстовый слот',
        },
      ],
    }));
  }

  function removeSlot(index: number): void {
    setForm((previous) => {
      const slot = previous.slots[index];
      if (!slot) return previous;
      const removedId = slot.id;
      return {
        ...previous,
        slots: previous.slots.filter((_, slotIndex) => slotIndex !== index),
        scenes: previous.scenes.map((scene) => ({
          ...scene,
          text: scene.text.filter((ref) => ref.slot_id !== removedId),
        })),
      };
    });
  }

  function updateScene(index: number, patch: Partial<SceneForm>): void {
    setForm((previous) => ({
      ...previous,
      scenes: previous.scenes.map((scene, sceneIndex) =>
        sceneIndex === index ? { ...scene, ...patch } : scene,
      ),
    }));
  }

  function updateSceneTransition(index: number, transition: CompositionTransition): void {
    updateScene(index, {
      transition,
      transition_duration_sec: defaultTransitionDuration(transition),
    });
  }

  function addScene(): void {
    setForm((previous) => {
      if (previous.scenes.length >= 6) return previous;
      const used = new Set(previous.scenes.flatMap((scene) => scene.text.map((ref) => ref.slot_id)));
      const free = previous.slots.find((slot) => !used.has(slot.id.trim()));
      const text: TextRefForm[] = free
        ? [{ slot_id: free.id.trim(), role: 'main', max_lines: '' }]
        : [];
      return { ...previous, scenes: [...previous.scenes, emptySceneForm(text)] };
    });
  }

  function removeScene(index: number): void {
    setForm((previous) => {
      if (previous.scenes.length <= 3) return previous;
      return { ...previous, scenes: previous.scenes.filter((_, sceneIndex) => sceneIndex !== index) };
    });
  }

  function addSceneMedia(sceneIndex: number, assetId: string): void {
    const asset = media.find((item) => item.id === assetId);
    if (!asset) return;
    setForm((previous) => ({
      ...previous,
      scenes: previous.scenes.map((scene, index) =>
        index === sceneIndex
          ? { ...scene, media: [...scene.media, emptyMediaRefForm(asset.id, asset.checksum)] }
          : scene,
      ),
    }));
  }

  function updateSceneMedia(
    sceneIndex: number,
    mediaIndex: number,
    patch: Partial<MediaRefForm>,
  ): void {
    setForm((previous) => ({
      ...previous,
      scenes: previous.scenes.map((scene, index) =>
        index === sceneIndex
          ? {
              ...scene,
              media: scene.media.map((ref, refIndex) =>
                refIndex === mediaIndex ? { ...ref, ...patch } : ref,
              ),
            }
          : scene,
      ),
    }));
  }

  function removeSceneMedia(sceneIndex: number, mediaIndex: number): void {
    setForm((previous) => ({
      ...previous,
      scenes: previous.scenes.map((scene, index) =>
        index === sceneIndex
          ? { ...scene, media: scene.media.filter((_, refIndex) => refIndex !== mediaIndex) }
          : scene,
      ),
    }));
  }

  function addSceneText(sceneIndex: number): void {
    setForm((previous) => {
      const used = new Set(previous.scenes.flatMap((scene) => scene.text.map((ref) => ref.slot_id)));
      const free = previous.slots.find((slot) => !used.has(slot.id.trim()));
      if (!free) return previous;
      return {
        ...previous,
        scenes: previous.scenes.map((scene, index) =>
          index === sceneIndex
            ? {
                ...scene,
                text: [...scene.text, { slot_id: free.id.trim(), role: 'main', max_lines: '' }],
              }
            : scene,
        ),
      };
    });
  }

  function updateSceneText(sceneIndex: number, textIndex: number, patch: Partial<TextRefForm>): void {
    setForm((previous) => ({
      ...previous,
      scenes: previous.scenes.map((scene, index) =>
        index === sceneIndex
          ? {
              ...scene,
              text: scene.text.map((ref, refIndex) =>
                refIndex === textIndex ? { ...ref, ...patch } : ref,
              ),
            }
          : scene,
      ),
    }));
  }

  function removeSceneText(sceneIndex: number, textIndex: number): void {
    setForm((previous) => ({
      ...previous,
      scenes: previous.scenes.map((scene, index) =>
        index === sceneIndex
          ? { ...scene, text: scene.text.filter((_, refIndex) => refIndex !== textIndex) }
          : scene,
      ),
    }));
  }

  function changeDesignCodeVersion(version: DesignCodeVersion): void {
    setForm((previous) => {
      if (previous.designCodeVersion === version) return previous;
      const preset = presetForType(previous.compositionType, version);
      return { ...previous, designCodeVersion: version, slots: preset.slots, scenes: preset.scenes };
    });
  }

  function changeType(type: CompositionType): void {
    if (type === form.compositionType) return;
    if (
      !window.confirm(
        'Смена типа композиции пересоздаст сцены и текстовые слоты по пресету. Продолжить?',
      )
    ) {
      return;
    }
    setForm((previous) => resetCompositionForType(previous, type));
    setChecked(false);
    setBlockedMessage(null);
  }

  function updatePalette(index: number, value: string): void {
    setForm((previous) => ({
      ...previous,
      colorPalette: previous.colorPalette.map((color, colorIndex) =>
        colorIndex === index ? value : color,
      ),
    }));
  }

  function addPaletteColor(): void {
    setForm((previous) =>
      previous.colorPalette.length >= 3
        ? previous
        : { ...previous, colorPalette: [...previous.colorPalette, '#ffffff'] },
    );
  }

  function removePaletteColor(index: number): void {
    setForm((previous) =>
      previous.colorPalette.length <= 2
        ? previous
        : { ...previous, colorPalette: previous.colorPalette.filter((_, colorIndex) => colorIndex !== index) },
    );
  }

  function updateFont(index: 0 | 1, value: string): void {
    setForm((previous) => {
      const next = [...previous.fonts];
      if (index === 0) {
        next[0] = value;
      } else if (value.length === 0) {
        next.splice(1, 1);
      } else if (next.length < 2) {
        next.push(value);
      } else {
        next[1] = value;
      }
      return { ...previous, fonts: next.length > 0 ? next : [''] };
    });
  }

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;
    setChecked(true);
    setBlockedMessage(null);
    setSaveError(null);
    if (mediaLoading) {
      setBlockedMessage('Дождитесь загрузки медиа-библиотеки.');
      return;
    }
    if (mediaError !== null) {
      setBlockedMessage('Медиа-библиотека не загрузилась — обновите список медиа перед сохранением.');
      return;
    }
    if (check.issues.length > 0) {
      setBlockedMessage('Сохранение остановлено: исправьте ошибки проверки.');
      return;
    }
    if (mode === 'version' && (templateId === null || templateId.length === 0)) {
      setBlockedMessage('Не выбран шаблон для новой версии.');
      return;
    }
    setSaving(true);
    try {
      const saved =
        mode === 'create'
          ? await api.createTemplate(check.input)
          : await api.addTemplateVersion(templateId as string, check.input);
      onSaved(saved, mode);
    } catch (cause: unknown) {
      setSaveError(toUiError(cause));
    } finally {
      setSaving(false);
    }
  }

  const allowedRoleOptions = allowedRolesForType(form.compositionType, form.designCodeVersion);

  const usedSlotIds = new Set(form.scenes.flatMap((scene) => scene.text.map((ref) => ref.slot_id)));
  const hasFreeSlot = form.slots.some((slot) => !usedSlotIds.has(slot.id.trim()));

  const mediaKindOptions = activeAllowedAssets;
  const sceneMediaSelectIdPrefix = `${EDITOR_INPUT_PREFIX}-add-media`;
  const slotIds = new Set(form.slots.map((slot) => slot.id));
  const firstFont = form.fonts[0] ?? '';
  const secondFont = form.fonts[1] ?? '';

  return (
    <section className="panel template-editor" aria-labelledby="template-editor-title">
      <form onSubmit={(event) => void handleSave(event)}>
        <div className="panel-head">
          <div>
            <h3 id="template-editor-title">
              {mode === 'create'
                ? 'Новый шаблон поддерживаемого типа (TemplateSpec)'
                : `Новая версия шаблона «${initialSpec?.title ?? ''}»`}
            </h3>
            <p className="meta">
              Минимальный owner-редактор: тип, фиксированные медиа, сцены, переходы, слоты,
              палитра и шрифты. Без произвольной вёрстки. Сохранение создаёт неизменяемую версию;
              активация — отдельно в списке шаблонов.
            </p>
          </div>
          <div className="row">
            <span className="tag">{compositionTypeLabel(form.compositionType)}</span>
            <button type="button" className="secondary" onClick={onCancel} disabled={saving}>
              Отмена
            </button>
            <button
              type="submit"
              className="primary"
              disabled={saving || mediaLoading}
              title={mediaLoading ? 'Дождитесь загрузки медиа-библиотеки' : undefined}
            >
              {saving
                ? 'Сохранение…'
                : mode === 'create'
                  ? 'Создать шаблон'
                  : 'Создать новую версию'}
            </button>
          </div>
        </div>

        {legacyNotice() ? (
          <div className="notice notice-info inline-notice" role="status">
            {legacyNotice()}
          </div>
        ) : null}
        {saveError ? <ErrorNotice error={saveError} /> : null}
        {blockedMessage ? (
          <div className="notice notice-warn inline-notice" role="status">
            {blockedMessage}
          </div>
        ) : null}
        {mediaError ? (
          <ErrorNotice error={mediaError}>
            <button
              type="button"
              className="secondary"
              onClick={() => setMediaNonce((value) => value + 1)}
            >
              Обновить медиа-библиотеку
            </button>
          </ErrorNotice>
        ) : null}

        <div className="template-editor-grid">
          <div className="stack">
            <section className="editor-section">
              <h4>1. Тип композиции</h4>
              <fieldset className="composition-type-grid">
                <legend className="sr-only">Тип композиции</legend>
                {COMPOSITION_TYPES.map((type) => (
                  <label
                    key={type}
                    className={`type-card${form.compositionType === type ? ' is-selected' : ''}`}
                  >
                    <input
                      type="radio"
                      name="template-composition-type"
                      value={type}
                      checked={form.compositionType === type}
                      onChange={() => changeType(type)}
                    />
                    <span className="template-body">
                      <strong>{compositionTypeLabel(type)}</strong>
                      <span className="meta">{type}</span>
                      <span className="meta">{TYPE_DESCRIPTIONS[type]}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <p className="meta">
                Категория TemplateSpec: <code>{COMPOSITION_TO_CATEGORY[form.compositionType]}</code>
                . archived/legacy-шаблоны не предлагаются для новых job.
              </p>
              <div>
                <label htmlFor={`${EDITOR_INPUT_PREFIX}-design-code-version`}>
                  Версия дизайн-кода
                </label>
                <select
                  id={`${EDITOR_INPUT_PREFIX}-design-code-version`}
                  value={form.designCodeVersion}
                  onChange={(event) =>
                    changeDesignCodeVersion(event.target.value as DesignCodeVersion)
                  }
                >
                  {DESIGN_CODE_VERSIONS.map((version) => (
                    <option
                      key={version}
                      value={version}
                      disabled={version === 'design-code.v2' && form.compositionType !== 'quote_card'}
                    >
                      {version}
                      {version === 'design-code.v2' ? ' (только quote_card v6: list/source+caption B)' : ' (существующие/другие типы)'}
                    </option>
                  ))}
                </select>
                <p className="meta">
                  design-code.v2 — только для quote_card v6; design-code.v1 остаётся для
                  существующих шаблонов и других типов. Смена версии пересобирает пресет слотов/сцен.
                </p>
              </div>
            </section>

            <section className="editor-section">
              <h4>2. Основное</h4>
              <div className="form-grid">
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-title`}>
                    Название <span className="required">*</span>
                  </label>
                  <input
                    id={`${EDITOR_INPUT_PREFIX}-title`}
                    type="text"
                    maxLength={200}
                    value={form.title}
                    onChange={(event) => updateField('title', event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-status`}>Статус</label>
                  <select
                    id={`${EDITOR_INPUT_PREFIX}-status`}
                    value={form.status}
                    onChange={(event) =>
                      updateField('status', event.target.value as TemplateVersionForm['status'])
                    }
                  >
                    <option value="draft">Черновик</option>
                    <option value="active">Активен</option>
                    <option value="archived">В архиве</option>
                  </select>
                </div>
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-rights`}>
                    Права <span className="required">*</span>
                  </label>
                  <input
                    id={`${EDITOR_INPUT_PREFIX}-rights`}
                    type="text"
                    maxLength={100}
                    placeholder="own / licensed / user_provided"
                    value={form.rights}
                    onChange={(event) => updateField('rights', event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-source`}>
                    Источник <span className="required">*</span>
                  </label>
                  <input
                    id={`${EDITOR_INPUT_PREFIX}-source`}
                    type="text"
                    maxLength={500}
                    value={form.source}
                    onChange={(event) => updateField('source', event.target.value)}
                  />
                </div>
              </div>
              <label htmlFor={`${EDITOR_INPUT_PREFIX}-description`}>
                Описание <span className="required">*</span>
              </label>
              <textarea
                id={`${EDITOR_INPUT_PREFIX}-description`}
                rows={3}
                maxLength={4000}
                value={form.description}
                onChange={(event) => updateField('description', event.target.value)}
              />
            </section>

            <section className="editor-section">
              <h4>3. Палитра и шрифты (design-code.v1)</h4>
              <p className="meta">
                2 основных цвета + 1 акцент — только <code>#RRGGBB</code>. Шрифты — только
                allowlist с кириллицей (1–2). Для текста на медиа нужна палитра с контрастом
                ≥4.5:1 к подложке.
              </p>
              <div className="palette-grid">
                {form.colorPalette.map((color, index) => (
                  <div key={index} className="palette-row">
                    <input
                      type="color"
                      aria-label={`Цвет палитры ${index + 1}`}
                      value={isValidHexColor(color) ? color : '#000000'}
                      onChange={(event) => updatePalette(index, event.target.value)}
                    />
                    <input
                      type="text"
                      aria-label={`HEX палитры ${index + 1}`}
                      maxLength={7}
                      value={color}
                      onChange={(event) => updatePalette(index, event.target.value)}
                    />
                    <button
                      type="button"
                      className="secondary"
                      disabled={form.colorPalette.length <= 2}
                      onClick={() => removePaletteColor(index)}
                    >
                      Убрать
                    </button>
                  </div>
                ))}
              </div>
              <div className="row">
                <button
                  type="button"
                  className="secondary"
                  disabled={form.colorPalette.length >= 3}
                  onClick={addPaletteColor}
                >
                  Добавить цвет
                </button>
              </div>
              <div className="form-grid">
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-font-0`}>Шрифт 1</label>
                  <select
                    id={`${EDITOR_INPUT_PREFIX}-font-0`}
                    value={firstFont}
                    onChange={(event) => updateFont(0, event.target.value)}
                  >
                    <option value="">Выберите шрифт</option>
                    {ALLOWED_FONT_FAMILIES.map((font) => (
                      <option key={font} value={font}>
                        {font}
                      </option>
                    ))}
                    {firstFont && !(ALLOWED_FONT_FAMILIES as readonly string[]).includes(firstFont) ? (
                      <option value={firstFont}>{firstFont} (не в allowlist)</option>
                    ) : null}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-font-1`}>Шрифт 2 (опционально)</label>
                  <select
                    id={`${EDITOR_INPUT_PREFIX}-font-1`}
                    value={secondFont}
                    onChange={(event) => updateFont(1, event.target.value)}
                  >
                    <option value="">— второй шрифт не используется —</option>
                    {ALLOWED_FONT_FAMILIES.map((font) => (
                      <option key={font} value={font}>
                        {font}
                      </option>
                    ))}
                    {secondFont && !(ALLOWED_FONT_FAMILIES as readonly string[]).includes(secondFont) ? (
                      <option value={secondFont}>{secondFont} (не в allowlist)</option>
                    ) : null}
                  </select>
                </div>
              </div>
            </section>

            <section className="editor-section">
              <h4>4. Текстовые слоты</h4>
              <p className="meta">
                В версиях поддерживаемых типов все слоты — текстовые. Каждый слот должен быть размещён ровно в
                одной сцене. Пример текста нужен только для локальной проверки и не сохраняется.
              </p>
              {form.slots.length === 0 ? (
                <p className="meta">Слотов нет — добавьте хотя бы один.</p>
              ) : null}
              <div className="stack">
                {form.slots.map((slot, index) => (
                  <div key={index} className="slot-editor">
                    <div className="form-grid">
                      <div>
                        <label htmlFor={`${EDITOR_INPUT_PREFIX}-slot-id-${index}`}>id слота</label>
                        <input
                          id={`${EDITOR_INPUT_PREFIX}-slot-id-${index}`}
                          type="text"
                          maxLength={100}
                          value={slot.id}
                          onChange={(event) => updateSlot(index, { id: event.target.value })}
                        />
                      </div>
                      <div>
                        <label htmlFor={`${EDITOR_INPUT_PREFIX}-slot-max-${index}`}>
                          maxChars (1–2000)
                        </label>
                        <input
                          id={`${EDITOR_INPUT_PREFIX}-slot-max-${index}`}
                          type="number"
                          min={1}
                          max={2000}
                          value={slot.maxChars}
                          onChange={(event) => updateSlot(index, { maxChars: event.target.value })}
                        />
                      </div>
                      <div>
                        <label htmlFor={`${EDITOR_INPUT_PREFIX}-slot-desc-${index}`}>
                          Описание <span className="required">*</span>
                        </label>
                        <input
                          id={`${EDITOR_INPUT_PREFIX}-slot-desc-${index}`}
                          type="text"
                          maxLength={500}
                          value={slot.description}
                          onChange={(event) =>
                            updateSlot(index, { description: event.target.value })
                          }
                        />
                      </div>
                      <div>
                        <label htmlFor={`${EDITOR_INPUT_PREFIX}-slot-sample-${index}`}>
                          Пример текста (локально)
                        </label>
                        <input
                          id={`${EDITOR_INPUT_PREFIX}-slot-sample-${index}`}
                          type="text"
                          value={slot.sampleText}
                          onChange={(event) =>
                            updateSlot(index, { sampleText: event.target.value })
                          }
                        />
                      </div>
                    </div>
                    <label className="check-line" htmlFor={`${EDITOR_INPUT_PREFIX}-slot-req-${index}`}>
                      <input
                        id={`${EDITOR_INPUT_PREFIX}-slot-req-${index}`}
                        type="checkbox"
                        checked={slot.required}
                        onChange={(event) =>
                          updateSlot(index, { required: event.target.checked })
                        }
                      />
                      <span>Обязательный слот</span>
                    </label>
                    <div className="row">
                      <button
                        type="button"
                        className="secondary"
                        disabled={form.slots.length <= 1}
                        onClick={() => removeSlot(index)}
                      >
                        Удалить слот
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="row">
                <button type="button" className="secondary" onClick={addSlot}>
                  Добавить слот
                </button>
              </div>
            </section>

            <section className="editor-section">
              <div className="row">
                <h4>5. Сцены, переходы и фиксированные медиа</h4>
                <button
                  type="button"
                  className="secondary"
                  disabled={mediaLoading}
                  onClick={() => setMediaNonce((value) => value + 1)}
                >
                  {mediaLoading ? 'Загрузка медиа…' : 'Обновить медиа'}
                </button>
              </div>
              <p className="meta">
                3–6 сцен, сумма ≤30 с и целая (durationSec). Тайминги берутся из конфига
                шаблона. Для фото/мемов/авторского видео нужны активные медиа с подтверждёнными
                правами; медиа всегда без звука (mute=true). Сумма сцен сейчас:{' '}
                <strong>{totalDuration} с</strong>.
              </p>
              <div className="stack">
                {form.scenes.map((scene, sceneIndex) => {
                  const zoneSuffix =
                    scene.background_type === 'media' ? ' · фон: медиа сцены' : '';
                  return (
                    <article key={sceneIndex} className="scene-editor">
                      <div className="row">
                        <strong>Сцена {sceneIndex + 1}</strong>
                        <span className="meta">
                          {scene.media.length} медиа · {scene.text.length} слот(ов)
                          {zoneSuffix}
                        </span>
                        <button
                          type="button"
                          className="secondary"
                          disabled={form.scenes.length <= 3}
                          onClick={() => removeScene(sceneIndex)}
                        >
                          Удалить сцену
                        </button>
                      </div>
                      <div className="form-grid">
                        <div>
                          <label htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-duration`}>
                            Длительность, с
                          </label>
                          <input
                            id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-duration`}
                            type="number"
                            min={0.1}
                            step={0.1}
                            value={scene.duration_sec}
                            onChange={(event) =>
                              updateScene(sceneIndex, { duration_sec: event.target.value })
                            }
                          />
                        </div>
                        <div>
                          <label htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-transition`}>
                            Переход
                          </label>
                          <select
                            id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-transition`}
                            value={scene.transition}
                            onChange={(event) =>
                              updateSceneTransition(
                                sceneIndex,
                                event.target.value as CompositionTransition,
                              )
                            }
                          >
                            {COMPOSITION_TRANSITIONS.map((transition) => (
                              <option key={transition} value={transition}>
                                {compositionTransitionLabel(transition)}
                              </option>
                            ))}
                          </select>
                          <p className="meta">
                            Длительность:{' '}
                            {TRANSITION_DURATION_RANGES[scene.transition].minSec}–
                            {TRANSITION_DURATION_RANGES[scene.transition].maxSec} с
                          </p>
                        </div>
                        <div>
                          <label
                            htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-transition-duration`}
                          >
                            Длительность перехода, с
                          </label>
                          <input
                            id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-transition-duration`}
                            type="number"
                            min={0}
                            max={0.8}
                            step={0.05}
                            value={scene.transition_duration_sec}
                            onChange={(event) =>
                              updateScene(sceneIndex, {
                                transition_duration_sec: event.target.value,
                              })
                            }
                          />
                        </div>
                        <div>
                          <label htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-bg`}>
                            Фон сцены
                          </label>
                          <select
                            id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-bg`}
                            value={scene.background_type}
                            onChange={(event) =>
                              updateScene(sceneIndex, {
                                background_type: event.target.value as 'color' | 'media',
                              })
                            }
                          >
                            <option value="color">Цвет</option>
                            <option value="media">Медиа сцены</option>
                          </select>
                        </div>
                        {scene.background_type === 'color' ? (
                          <div>
                            <label htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-bg-color`}>
                              Цвет фона
                            </label>
                            <div className="palette-row">
                              <input
                                type="color"
                                aria-label={`Цвет фона сцены ${sceneIndex + 1}`}
                                value={
                                  isValidHexColor(scene.background_color)
                                    ? scene.background_color
                                    : '#000000'
                                }
                                onChange={(event) =>
                                  updateScene(sceneIndex, {
                                    background_color: event.target.value,
                                  })
                                }
                              />
                              <input
                                id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-bg-color`}
                                type="text"
                                maxLength={7}
                                value={scene.background_color}
                                onChange={(event) =>
                                  updateScene(sceneIndex, {
                                    background_color: event.target.value,
                                  })
                                }
                              />
                            </div>
                          </div>
                        ) : (
                          <p className="meta">
                            Фон — медиа сцены: добавьте минимум один активный ассет.
                          </p>
                        )}
                      </div>

                      <div className="scene-subsection">
                        <h5>Медиа сцены</h5>
                        {scene.media.length === 0 ? (
                          <p className="meta">
                            {form.compositionType === 'quote_card'
                              ? 'Медиа не обязательно для quote_card.'
                              : 'Добавьте фиксированное медиа (для CTA-сцены допустим цветной фон).'}
                          </p>
                        ) : null}
                        <div className="stack">
                          {scene.media.map((ref, refIndex) => {
                            const asset = media.find((item) => item.id === ref.asset_id);
                            const confirmed = asset ? templateMediaRightsConfirmed(asset) : false;
                            const ownerRisk = asset?.owner_risk === true;
                            return (
                              <div key={`${ref.asset_id}-${refIndex}`} className="media-ref-row">
                                <div>
                                  <strong>
                                    {asset
                                      ? `${templateMediaKindLabel(asset.kind)} · ${asset.id.slice(0, 8)}`
                                      : 'ассет не найден'}
                                  </strong>
                                  <div className="meta">
                                    id: <code>{ref.asset_id}</code> · checksum:{' '}
                                    <code>{ref.checksum.slice(0, 12)}…</code> · без звука
                                    (mute=true)
                                  </div>
                                  {asset ? (
                                    <div className="meta">
                                      статус: {asset.status} · права:{' '}
                                      {confirmed ? 'подтверждены' : 'НЕ подтверждены'}
                                      {ownerRisk ? ' · owner_risk (принятый риск владельца)' : ''}
                                      {asset.status !== 'active'
                                        ? ' · архив: новый рендер будет отклонён'
                                        : ''}
                                      {asset.checksum !== ref.checksum
                                        ? ' · checksum не совпадает с ассетом'
                                        : ''}
                                    </div>
                                  ) : null}
                                </div>
                                <div className="form-grid compact-grid">
                                  <div>
                                    <label
                                      htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-media-${refIndex}-in`}
                                    >
                                      in_sec
                                    </label>
                                    <input
                                      id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-media-${refIndex}-in`}
                                      type="number"
                                      min={0}
                                      step={0.1}
                                      value={ref.in_sec}
                                      onChange={(event) =>
                                        updateSceneMedia(sceneIndex, refIndex, {
                                          in_sec: event.target.value,
                                        })
                                      }
                                    />
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-media-${refIndex}-out`}
                                    >
                                      out_sec
                                    </label>
                                    <input
                                      id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-media-${refIndex}-out`}
                                      type="number"
                                      min={0}
                                      step={0.1}
                                      value={ref.out_sec}
                                      onChange={(event) =>
                                        updateSceneMedia(sceneIndex, refIndex, {
                                          out_sec: event.target.value,
                                        })
                                      }
                                    />
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-media-${refIndex}-fit`}
                                    >
                                      fit
                                    </label>
                                    <select
                                      id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-media-${refIndex}-fit`}
                                      value={ref.fit}
                                      onChange={(event) =>
                                        updateSceneMedia(sceneIndex, refIndex, {
                                          fit: event.target.value as 'cover' | 'contain',
                                        })
                                      }
                                    >
                                      <option value="cover">cover</option>
                                      <option value="contain">contain</option>
                                    </select>
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-media-${refIndex}-position`}
                                    >
                                      position
                                    </label>
                                    <select
                                      id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-media-${refIndex}-position`}
                                      value={ref.position}
                                      onChange={(event) =>
                                        updateSceneMedia(sceneIndex, refIndex, {
                                          position: event.target.value as
                                            | 'center'
                                            | 'top'
                                            | 'bottom',
                                        })
                                      }
                                    >
                                      <option value="center">center</option>
                                      <option value="top">top</option>
                                      <option value="bottom">bottom</option>
                                    </select>
                                  </div>
                                </div>
                                <div className="row">
                                  <button
                                    type="button"
                                    className="secondary"
                                    onClick={() => removeSceneMedia(sceneIndex, refIndex)}
                                  >
                                    Убрать медиа
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <label htmlFor={`${sceneMediaSelectIdPrefix}-${sceneIndex}`}>
                          Добавить активное медиа
                        </label>
                        <select
                          id={`${sceneMediaSelectIdPrefix}-${sceneIndex}`}
                          value=""
                          disabled={mediaLoading || mediaKindOptions.length === 0}
                          onChange={(event) => {
                            if (event.target.value.length > 0) {
                              addSceneMedia(sceneIndex, event.target.value);
                              event.target.value = '';
                            }
                          }}
                        >
                          <option value="">
                            {mediaLoading
                              ? 'Загрузка медиа…'
                              : mediaKindOptions.length === 0
                                ? 'Нет активных медиа нужного kind'
                                : 'Выберите ассет'}
                          </option>
                          {mediaKindOptions.map((asset) => (
                            <option key={asset.id} value={asset.id}>
                              {templateMediaKindLabel(asset.kind)} · {asset.id.slice(0, 8)} ·{' '}
                              {asset.width !== null && asset.height !== null
                                ? `${asset.width}×${asset.height}`
                                : '—'}
                              {asset.duration_sec !== null ? ` · ${asset.duration_sec} с` : ''}
                              {templateMediaRightsConfirmed(asset)
                                ? ' · права подтверждены'
                                : asset.owner_risk
                                  ? ' · owner_risk'
                                  : ' · права НЕ подтверждены'}
                            </option>
                          ))}
                        </select>
                        <p className="meta">
                          Допустимые kind для {compositionTypeLabel(form.compositionType)}:{' '}
                          {allowedMediaKindsForTypeLabel(form.compositionType)}.
                        </p>
                      </div>

                      <div className="scene-subsection">
                        <h5>Текст сцены</h5>
                        {scene.text.length === 0 ? (
                          <p className="meta">Текстовых слотов в сцене нет — добавьте хотя бы один.</p>
                        ) : null}
                        <div className="stack">
                          {scene.text.map((ref, refIndex) => {
                            const zone = getTextZoneSpec(ref.role, form.designCodeVersion);
                            return (
                              <div key={`${ref.slot_id}-${refIndex}`} className="text-ref-row">
                                <div>
                                  <label
                                    htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-text-${refIndex}-slot`}
                                  >
                                    Слот
                                  </label>
                                  <select
                                    id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-text-${refIndex}-slot`}
                                    value={ref.slot_id}
                                    onChange={(event) =>
                                      updateSceneText(sceneIndex, refIndex, {
                                        slot_id: event.target.value,
                                      })
                                    }
                                  >
                                    {form.slots.map((slot) => (
                                      <option key={slot.id} value={slot.id}>
                                        {slot.id || '(id не задан)'}
                                      </option>
                                    ))}
                                    {!slotIds.has(ref.slot_id) ? (
                                      <option value={ref.slot_id}>
                                        {ref.slot_id || '(пустой id)'}
                                      </option>
                                    ) : null}
                                  </select>
                                </div>
                                <div>
                                  <label
                                    htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-text-${refIndex}-role`}
                                  >
                                    Роль (зона)
                                  </label>
                                  <select
                                    id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-text-${refIndex}-role`}
                                    value={ref.role}
                                    onChange={(event) =>
                                      updateSceneText(sceneIndex, refIndex, {
                                        role: event.target.value as CompositionSlotRole,
                                      })
                                    }
                                  >
                                    {allowedRoleOptions.map((role) => (
                                      <option key={role} value={role}>
                                        {compositionRoleLabel(role)} ({role})
                                      </option>
                                    ))}
                                    {!allowedRoleOptions.includes(ref.role) ? (
                                      <option value={ref.role}>
                                        {compositionRoleLabel(ref.role)} ({ref.role}, недопустимо)
                                      </option>
                                    ) : null}
                                  </select>
                                  {zone ? (
                                    <p className="meta">
                                      Шрифт {zone.fontSizeMinPx}–{zone.fontSizeMaxPx} px, до{' '}
                                      {zone.maxLines} строк, {zone.fontWeight}
                                    </p>
                                  ) : null}
                                </div>
                                <div>
                                  <label
                                    htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-text-${refIndex}-max-lines`}
                                  >
                                    max_lines (опц.)
                                  </label>
                                  <input
                                    id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-text-${refIndex}-max-lines`}
                                    type="number"
                                    min={1}
                                    max={zone ? zone.maxLines : 4}
                                    value={ref.max_lines}
                                    onChange={(event) =>
                                      updateSceneText(sceneIndex, refIndex, {
                                        max_lines: event.target.value,
                                      })
                                    }
                                  />
                                  <p className="meta">
                                    По умолчанию — до {zone ? zone.maxLines : 4} строк роли.
                                  </p>
                                </div>
                                <div>
                                  <button
                                    type="button"
                                    className="secondary"
                                    onClick={() => removeSceneText(sceneIndex, refIndex)}
                                  >
                                    Убрать текст
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div className="row">
                          <button
                            type="button"
                            className="secondary"
                            disabled={!hasFreeSlot}
                            onClick={() => addSceneText(sceneIndex)}
                          >
                            {hasFreeSlot ? 'Добавить текст в сцену' : 'Все слоты уже размещены'}
                          </button>
                        </div>
                      </div>

                      <details className="scene-subsection">
                        <summary>Ken Burns (лёгкий zoom/pan, опционально)</summary>
                        <label className="check-line" htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-kb`}>
                          <input
                            id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-kb`}
                            type="checkbox"
                            checked={scene.ken_burns_enabled}
                            onChange={(event) =>
                              updateScene(sceneIndex, { ken_burns_enabled: event.target.checked })
                            }
                          />
                          <span>Включить Ken Burns для сцены</span>
                        </label>
                        {scene.ken_burns_enabled ? (
                          <div className="form-grid compact-grid">
                            <div>
                              <label
                                htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-kb-from`}
                              >
                                scale_from (1–1.06)
                              </label>
                              <input
                                id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-kb-from`}
                                type="number"
                                min={1}
                                max={1.06}
                                step={0.01}
                                value={scene.ken_burns_scale_from}
                                onChange={(event) =>
                                  updateScene(sceneIndex, {
                                    ken_burns_scale_from: event.target.value,
                                  })
                                }
                              />
                            </div>
                            <div>
                              <label htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-kb-to`}>
                                scale_to (1–1.06)
                              </label>
                              <input
                                id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-kb-to`}
                                type="number"
                                min={1}
                                max={1.06}
                                step={0.01}
                                value={scene.ken_burns_scale_to}
                                onChange={(event) =>
                                  updateScene(sceneIndex, {
                                    ken_burns_scale_to: event.target.value,
                                  })
                                }
                              />
                            </div>
                            <div>
                              <label htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-kb-px`}>
                                pan_x (−0.05…0.05)
                              </label>
                              <input
                                id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-kb-px`}
                                type="number"
                                min={-0.05}
                                max={0.05}
                                step={0.01}
                                value={scene.ken_burns_pan_x}
                                onChange={(event) =>
                                  updateScene(sceneIndex, {
                                    ken_burns_pan_x: event.target.value,
                                  })
                                }
                              />
                            </div>
                            <div>
                              <label htmlFor={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-kb-py`}>
                                pan_y (−0.05…0.05)
                              </label>
                              <input
                                id={`${EDITOR_INPUT_PREFIX}-scene-${sceneIndex}-kb-py`}
                                type="number"
                                min={-0.05}
                                max={0.05}
                                step={0.01}
                                value={scene.ken_burns_pan_y}
                                onChange={(event) =>
                                  updateScene(sceneIndex, {
                                    ken_burns_pan_y: event.target.value,
                                  })
                                }
                              />
                            </div>
                          </div>
                        ) : null}
                      </details>
                    </article>
                  );
                })}
              </div>
              <div className="row">
                <button
                  type="button"
                  className="secondary"
                  disabled={form.scenes.length >= 6}
                  onClick={addScene}
                >
                  Добавить сцену
                </button>
                <span className="meta">Сцен: {form.scenes.length} (3–6), сумма: {totalDuration} с</span>
              </div>
            </section>

            <details className="editor-section">
              <summary>Дополнительные поля TemplateSpec</summary>
              <div className="form-grid">
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-visual-style`}>
                    Визуальный стиль <span className="required">*</span>
                  </label>
                  <input
                    id={`${EDITOR_INPUT_PREFIX}-visual-style`}
                    type="text"
                    maxLength={200}
                    value={form.visualStyle}
                    onChange={(event) => updateField('visualStyle', event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-text-style`}>
                    Стиль текста <span className="required">*</span>
                  </label>
                  <input
                    id={`${EDITOR_INPUT_PREFIX}-text-style`}
                    type="text"
                    maxLength={200}
                    value={form.textStyle}
                    onChange={(event) => updateField('textStyle', event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-tags`}>Теги (через запятую)</label>
                  <input
                    id={`${EDITOR_INPUT_PREFIX}-tags`}
                    type="text"
                    value={form.tags}
                    onChange={(event) => updateField('tags', event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-examples`}>Примеры (через запятую)</label>
                  <input
                    id={`${EDITOR_INPUT_PREFIX}-examples`}
                    type="text"
                    value={form.examples}
                    onChange={(event) => updateField('examples', event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-logo-slot`}>logoSlot (id слита)</label>
                  <input
                    id={`${EDITOR_INPUT_PREFIX}-logo-slot`}
                    type="text"
                    maxLength={100}
                    value={form.logoSlot}
                    onChange={(event) => updateField('logoSlot', event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-author-video-slot`}>
                    authorVideoSlot (id слита)
                  </label>
                  <input
                    id={`${EDITOR_INPUT_PREFIX}-author-video-slot`}
                    type="text"
                    maxLength={100}
                    value={form.authorVideoSlot}
                    onChange={(event) => updateField('authorVideoSlot', event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor={`${EDITOR_INPUT_PREFIX}-music-mood`}>musicMood</label>
                  <input
                    id={`${EDITOR_INPUT_PREFIX}-music-mood`}
                    type="text"
                    maxLength={100}
                    value={form.musicMood}
                    onChange={(event) => updateField('musicMood', event.target.value)}
                  />
                </div>
              </div>
              <p className="meta">
                Роль/категория для поддерживаемых типов выводится из типа композиции; visualStyle сохраняется
                как метаданное поле.
              </p>
            </details>
          </div>

          <aside className="template-editor-aside">
            <TemplateCompositionPreview form={form} layouts={check.layouts} media={media} />
            <div className="template-check">
              <div className="row">
                <strong>Проверка примера</strong>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setChecked(true)}
                  disabled={mediaLoading}
                >
                  Проверить пример
                </button>
              </div>
              <p className="meta">
                Предварительная проверка в браузере по design-code.v1; окончательную проверку и
                сохранение выполняет API. Пример текста не сохраняется в версии.
              </p>
              {mediaLoading ? (
                <p className="meta">Загрузка медиа-библиотеки…</p>
              ) : check.issues.length > 0 ? (
                <div className="notice notice-error" role="status">
                  <div className="notice-title">
                    Проверка нашла ошибки: {check.issues.length}
                  </div>
                  <IssueList issues={check.issues} />
                </div>
              ) : checked ? (
                <div className="notice notice-success" role="status">
                  Структура, слоты, медиа и контраст по design-code.v1 — ошибок не найдено.
                  Сервер проверит конфиг ещё раз при сохранении.
                </div>
              ) : (
                <p className="meta">
                  Ошибок структуры пока не найдено. Нажмите «Проверить пример».
                </p>
              )}
              {check.warnings.length > 0 ? (
                <div className="notice notice-warn" role="status">
                  <div className="notice-title">
                    Примеры текста: {check.warnings.length} предупреждений
                  </div>
                  <IssueList issues={check.warnings} />
                </div>
              ) : null}
            </div>
          </aside>
        </div>
      </form>
    </section>
  );
}

function allowedMediaKindsForTypeLabel(type: CompositionType): string {
  const kinds = allowedMediaKindsForType(type);
  return type === 'quote_card' ? `${kinds.join(' + ')} (опционально)` : kinds.join(' + ');
}
