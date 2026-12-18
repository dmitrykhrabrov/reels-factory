import { useEffect, useState, type FormEvent } from 'react';
import type {
  TemplateDto,
  TemplateSpecDto,
  TemplateSpecInputDto,
  UpdateTemplateStatusDto,
} from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import {
  rightsLabel,
  slotKindLabel,
  templateCategoryLabel,
  templateStatusLabel,
} from '../lib/media';
import type { UserRole } from '../lib/types';
import { ErrorNotice } from './ErrorNotice';

type TemplateStatus = UpdateTemplateStatusDto['status'];
type TemplateCategory = TemplateSpecInputDto['category'];
type SlotKind = TemplateSpecInputDto['slots'][number]['kind'];

const STATUS_FILTERS: Array<'all' | TemplateStatus> = ['all', 'draft', 'active', 'archived'];
const CATEGORIES: TemplateCategory[] = [
  'quote',
  'listicle',
  'meme',
  'author_face',
  'myth_fact',
  'before_after',
  'news',
  'tutorial',
];
const SLOT_KINDS: SlotKind[] = ['text', 'image', 'video', 'logo', 'audio'];

interface SlotForm {
  id: string;
  kind: SlotKind;
  required: boolean;
  maxChars: string;
  description: string;
}

interface TemplateForm {
  title: string;
  description: string;
  category: TemplateCategory;
  durationSec: string;
  sceneCount: string;
  visualStyle: string;
  textStyle: string;
  colorPalette: string;
  fonts: string;
  tags: string;
  rights: string;
  source: string;
  examples: string;
  logoSlot: string;
  authorVideoSlot: string;
  musicMood: string;
  status: TemplateStatus;
  slots: SlotForm[];
}

function emptySlot(): SlotForm {
  return { id: '', kind: 'text', required: false, maxChars: '80', description: '' };
}

function emptyForm(): TemplateForm {
  return {
    title: '',
    description: '',
    category: 'quote',
    durationSec: '20',
    sceneCount: '4',
    visualStyle: '',
    textStyle: '',
    colorPalette: '#111111, #ffffff, #ffcc00',
    fonts: 'Inter',
    tags: '',
    rights: 'own',
    source: '',
    examples: '',
    logoSlot: '',
    authorVideoSlot: '',
    musicMood: '',
    status: 'draft',
    slots: [{ id: 'hook_text', kind: 'text', required: true, maxChars: '80', description: 'Хук' }],
  };
}

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function formFromSpec(spec: TemplateSpecDto): TemplateForm {
  return {
    title: spec.title,
    description: spec.description,
    category: spec.category,
    durationSec: String(spec.durationSec),
    sceneCount: String(spec.sceneCount),
    visualStyle: spec.visualStyle,
    textStyle: spec.textStyle,
    colorPalette: spec.colorPalette.join(', '),
    fonts: spec.fonts.join(', '),
    tags: spec.tags.join(', '),
    rights: spec.rights,
    source: spec.source,
    examples: spec.examples.join(', '),
    logoSlot: spec.logoSlot ?? '',
    authorVideoSlot: spec.authorVideoSlot ?? '',
    musicMood: spec.musicMood ?? '',
    status: spec.status,
    slots: spec.slots.map((slot) => ({
      id: slot.id,
      kind: slot.kind,
      required: slot.required,
      maxChars: slot.maxChars === undefined || slot.maxChars === null ? '' : String(slot.maxChars),
      description: slot.description,
    })),
  };
}

function buildInput(form: TemplateForm): { input: TemplateSpecInputDto | null; error: string | null } {
  const title = form.title.trim();
  const description = form.description.trim();
  const visualStyle = form.visualStyle.trim();
  const textStyle = form.textStyle.trim();
  const rights = form.rights.trim();
  const source = form.source.trim();
  if (title.length === 0) return { input: null, error: 'Укажите название шаблона.' };
  if (description.length === 0) return { input: null, error: 'Укажите описание шаблона.' };
  if (visualStyle.length === 0) return { input: null, error: 'Укажите визуальный стиль.' };
  if (textStyle.length === 0) return { input: null, error: 'Укажите стиль текста.' };
  if (rights.length === 0) return { input: null, error: 'Укажите права на шаблон.' };
  if (source.length === 0) return { input: null, error: 'Укажите источник шаблона.' };

  const durationSec = Number(form.durationSec);
  if (!Number.isInteger(durationSec) || durationSec < 1 || durationSec > 30) {
    return { input: null, error: 'Длительность шаблона — целое число от 1 до 30 секунд.' };
  }
  const sceneCount = Number(form.sceneCount);
  if (!Number.isInteger(sceneCount) || sceneCount < 3 || sceneCount > 6) {
    return { input: null, error: 'Число сцен — целое число от 3 до 6.' };
  }

  const colorPalette = splitList(form.colorPalette);
  if (colorPalette.length < 1 || colorPalette.length > 8) {
    return { input: null, error: 'Палитра: от 1 до 8 цветов через запятую.' };
  }
  const fonts = splitList(form.fonts);
  if (fonts.length < 1 || fonts.length > 2) {
    return { input: null, error: 'Шрифты: от 1 до 2 названий через запятую.' };
  }
  const tags = splitList(form.tags);
  const examples = splitList(form.examples);
  if (tags.length > 30) return { input: null, error: 'Тегов не больше 30.' };
  if (examples.length > 20) return { input: null, error: 'Примеров не больше 20.' };

  if (form.slots.length === 0) {
    return { input: null, error: 'Нужен хотя бы один слот шаблона.' };
  }
  const seen = new Set<string>();
  const slots: TemplateSpecInputDto['slots'] = [];
  for (const slot of form.slots) {
    const id = slot.id.trim();
    const slotDescription = slot.description.trim();
    if (id.length === 0) return { input: null, error: 'У каждого слота должен быть id.' };
    if (id.length > 100) return { input: null, error: `id слота «${id}» длиннее 100 символов.` };
    if (seen.has(id)) return { input: null, error: `Дубль id слота: ${id}.` };
    seen.add(id);
    if (slotDescription.length === 0) {
      return { input: null, error: `У слота ${id} должно быть описание.` };
    }
    if (slot.kind === 'text') {
      const maxChars = Number(slot.maxChars);
      if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > 2000) {
        return {
          input: null,
          error: `Для текстового слота ${id} укажите maxChars (целое 1–2000).`,
        };
      }
      slots.push({
        id,
        kind: slot.kind,
        required: slot.required,
        maxChars,
        description: slotDescription,
      });
    } else {
      slots.push({
        id,
        kind: slot.kind,
        required: slot.required,
        description: slotDescription,
      });
    }
  }

  const input: TemplateSpecInputDto = {
    title,
    description,
    category: form.category,
    durationSec,
    sceneCount,
    slots,
    visualStyle,
    textStyle,
    colorPalette,
    fonts,
    rights,
    source,
    status: form.status,
  };
  if (tags.length > 0) input.tags = tags;
  if (examples.length > 0) input.examples = examples;
  if (form.logoSlot.trim().length > 0) input.logoSlot = form.logoSlot.trim();
  if (form.authorVideoSlot.trim().length > 0) input.authorVideoSlot = form.authorVideoSlot.trim();
  if (form.musicMood.trim().length > 0) input.musicMood = form.musicMood.trim();

  return { input, error: null };
}

interface TemplatesManagerProps {
  role: UserRole;
}

export function TemplatesManager({ role }: TemplatesManagerProps) {
  const isOwner = role === 'owner';

  const [statusFilter, setStatusFilter] = useState<'all' | TemplateStatus>('all');
  const [items, setItems] = useState<TemplateDto[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<UiError | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [versions, setVersions] = useState<TemplateSpecDto[] | null>(null);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState<UiError | null>(null);
  const [versionsNonce, setVersionsNonce] = useState(0);

  const [actionError, setActionError] = useState<UiError | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);

  const [editorMode, setEditorMode] = useState<'create' | 'version' | null>(null);
  const [form, setForm] = useState<TemplateForm>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOwner) {
      setItems([]);
      setLoading(false);
      setListError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setListError(null);
    void api
      .listTemplatesByStatus(statusFilter)
      .then((response) => {
        if (cancelled) return;
        setItems(response.items);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setListError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwner, statusFilter, refreshNonce]);

  useEffect(() => {
    if (!isOwner || selectedId === null) {
      setVersions(null);
      setVersionsError(null);
      setVersionsLoading(false);
      return;
    }
    let cancelled = false;
    setVersions(null);
    setVersionsLoading(true);
    setVersionsError(null);
    void api
      .listTemplateVersions(selectedId)
      .then((response) => {
        if (cancelled) return;
        setVersions(response.items);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setVersionsError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setVersionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwner, selectedId, versionsNonce]);

  useEffect(() => {
    // При смене выбранного шаблона закрываем форму, чтобы не перенести черновик.
    setEditorMode(null);
    setFormError(null);
    setActionError(null);
    setActionNotice(null);
  }, [selectedId]);

  if (!isOwner) {
    return (
      <div className="panel">
        <div className="page-head">
          <h2>Шаблоны</h2>
        </div>
        <div className="notice notice-info" role="status">
          <div className="notice-title">Только владелец</div>
          <div>
            Управление шаблонами, версиями и статусами доступно только владельцу. Автору доступны
            активные шаблоны при создании job.
          </div>
        </div>
      </div>
    );
  }

  const selectedTemplate = items?.find((item) => item.id === selectedId) ?? null;

  function updateField<K extends keyof TemplateForm>(field: K, value: TemplateForm[K]): void {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  function updateSlot(index: number, patch: Partial<SlotForm>): void {
    setForm((previous) => ({
      ...previous,
      slots: previous.slots.map((slot, slotIndex) =>
        slotIndex === index ? { ...slot, ...patch } : slot,
      ),
    }));
  }

  function addSlot(): void {
    setForm((previous) => ({ ...previous, slots: [...previous.slots, emptySlot()] }));
  }

  function removeSlot(index: number): void {
    setForm((previous) => ({
      ...previous,
      slots: previous.slots.filter((_, slotIndex) => slotIndex !== index),
    }));
  }

  function openCreate(): void {
    setEditorMode('create');
    setForm(emptyForm());
    setFormError(null);
    setActionError(null);
    setActionNotice(null);
  }

  function openVersion(): void {
    if (!selectedTemplate) return;
    const latest = versions?.[0];
    setEditorMode('version');
    setForm(latest ? formFromSpec(latest) : emptyForm());
    setFormError(null);
    setActionError(null);
    setActionNotice(null);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!isOwner || saving || editorMode === null) return;
    setFormError(null);
    setActionError(null);
    setActionNotice(null);
    const built = buildInput(form);
    if (!built.input) {
      setFormError(built.error ?? 'Проверьте поля шаблона.');
      return;
    }
    setSaving(true);
    try {
      if (editorMode === 'create') {
        const created = await api.createTemplate(built.input);
        setActionNotice(
          `Шаблон создан: id ${created.id}, версия ${created.version}, статус ${templateStatusLabel(created.status)}.`,
        );
        setEditorMode(null);
        setSelectedId(created.id);
        setRefreshNonce((value) => value + 1);
      } else if (selectedId !== null) {
        const created = await api.addTemplateVersion(selectedId, built.input);
        setActionNotice(
          `Версия создана: ${created.version}, статус ${templateStatusLabel(created.status)}. Старые версии сохранены.`,
        );
        setEditorMode(null);
        setVersionsNonce((value) => value + 1);
        setRefreshNonce((value) => value + 1);
      }
    } catch (cause: unknown) {
      setActionError(toUiError(cause));
    } finally {
      setSaving(false);
    }
  }

  async function handleStatus(id: string, status: TemplateStatus): Promise<void> {
    if (!isOwner || statusBusyId !== null) return;
    setActionError(null);
    setActionNotice(null);
    setStatusBusyId(id);
    try {
      const updated = await api.updateTemplateStatus(id, status);
      setActionNotice(
        `Статус шаблона «${updated.title}» изменён на ${templateStatusLabel(updated.status)}.`,
      );
      setItems((previous) =>
        previous
          ? previous.map((item) =>
              item.id === updated.id
                ? { ...item, ...updated }
                : item,
            )
          : previous,
      );
      setRefreshNonce((value) => value + 1);
    } catch (cause: unknown) {
      setActionError(toUiError(cause));
    } finally {
      setStatusBusyId(null);
    }
  }

  function refresh(): void {
    setRefreshNonce((value) => value + 1);
    if (selectedId !== null) setVersionsNonce((value) => value + 1);
  }

  return (
    <>
      <div className="page-head">
        <div className="row">
          <h2>Шаблоны</h2>
          <span className="tag">owner-only управление</span>
        </div>
        <div className="row">
          <button type="button" className="secondary" onClick={refresh} disabled={loading}>
            Обновить
          </button>
          <button type="button" className="primary" onClick={openCreate}>
            Новый шаблон
          </button>
        </div>
      </div>

      <p className="meta">
        Версии неизменяемы: новая версия — отдельная запись, старая сохраняется. Статусы: draft —
        не выбирается для новых job, active — доступен, archived — не выбирается, история
        сохраняется. Активных шаблонов должно быть 10–20.
      </p>

      {actionError ? <ErrorNotice error={actionError} /> : null}
      {actionNotice ? (
        <div className="notice notice-success inline-notice" role="status">
          {actionNotice}
        </div>
      ) : null}

      {editorMode !== null ? (
        <section className="panel" aria-labelledby="template-editor-title">
          <h3 id="template-editor-title">
            {editorMode === 'create'
              ? 'Новый шаблон (TemplateSpec)'
              : `Новая версия шаблона «${selectedTemplate?.title ?? selectedTemplate?.source ?? ''}»`}
          </h3>
          <p className="meta">
            Поля соответствуют TemplateSpec: слоты, лимиты текста, длительность, сцены, права,
            источник. Некорректные значения отклоняются сервером с понятной ошибкой.
          </p>
          {formError ? (
            <div className="notice notice-error inline-notice" role="alert">
              {formError}
            </div>
          ) : null}
          <form onSubmit={(event) => void handleSave(event)}>
            <div className="form-grid">
              <div>
                <label htmlFor="tpl-title">
                  Название <span className="required">*</span>
                </label>
                <input
                  id="tpl-title"
                  type="text"
                  maxLength={200}
                  value={form.title}
                  onChange={(event) => updateField('title', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-category">Категория</label>
                <select
                  id="tpl-category"
                  value={form.category}
                  onChange={(event) => updateField('category', event.target.value as TemplateCategory)}
                >
                  {CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {templateCategoryLabel(category)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="tpl-duration">
                  Длительность, с <span className="required">*</span>
                </label>
                <input
                  id="tpl-duration"
                  type="number"
                  min={1}
                  max={30}
                  value={form.durationSec}
                  onChange={(event) => updateField('durationSec', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-scenes">
                  Сцен (3–6) <span className="required">*</span>
                </label>
                <input
                  id="tpl-scenes"
                  type="number"
                  min={3}
                  max={6}
                  value={form.sceneCount}
                  onChange={(event) => updateField('sceneCount', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-visual">Визуальный стиль</label>
                <input
                  id="tpl-visual"
                  type="text"
                  maxLength={200}
                  value={form.visualStyle}
                  onChange={(event) => updateField('visualStyle', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-text-style">Стиль текста</label>
                <input
                  id="tpl-text-style"
                  type="text"
                  maxLength={200}
                  value={form.textStyle}
                  onChange={(event) => updateField('textStyle', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-palette">Палитра (цвета через запятую)</label>
                <input
                  id="tpl-palette"
                  type="text"
                  value={form.colorPalette}
                  onChange={(event) => updateField('colorPalette', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-fonts">Шрифты (1–2 через запятую)</label>
                <input
                  id="tpl-fonts"
                  type="text"
                  value={form.fonts}
                  onChange={(event) => updateField('fonts', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-rights">
                  Права <span className="required">*</span>
                </label>
                <input
                  id="tpl-rights"
                  type="text"
                  maxLength={100}
                  placeholder="own / licensed / user_provided"
                  value={form.rights}
                  onChange={(event) => updateField('rights', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-source">
                  Источник <span className="required">*</span>
                </label>
                <input
                  id="tpl-source"
                  type="text"
                  maxLength={500}
                  value={form.source}
                  onChange={(event) => updateField('source', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-tags">Теги (через запятую)</label>
                <input
                  id="tpl-tags"
                  type="text"
                  value={form.tags}
                  onChange={(event) => updateField('tags', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-status">Статус</label>
                <select
                  id="tpl-status"
                  value={form.status}
                  onChange={(event) => updateField('status', event.target.value as TemplateStatus)}
                >
                  <option value="draft">Черновик</option>
                  <option value="active">Активен</option>
                  <option value="archived">В архиве</option>
                </select>
              </div>
              <div>
                <label htmlFor="tpl-logo">logoSlot (id слита)</label>
                <input
                  id="tpl-logo"
                  type="text"
                  maxLength={100}
                  value={form.logoSlot}
                  onChange={(event) => updateField('logoSlot', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-author-video">authorVideoSlot (id слита)</label>
                <input
                  id="tpl-author-video"
                  type="text"
                  maxLength={100}
                  value={form.authorVideoSlot}
                  onChange={(event) => updateField('authorVideoSlot', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="tpl-music-mood">musicMood</label>
                <input
                  id="tpl-music-mood"
                  type="text"
                  maxLength={100}
                  value={form.musicMood}
                  onChange={(event) => updateField('musicMood', event.target.value)}
                />
              </div>
            </div>

            <label htmlFor="tpl-description">
              Описание <span className="required">*</span>
            </label>
            <textarea
              id="tpl-description"
              rows={3}
              maxLength={4000}
              value={form.description}
              onChange={(event) => updateField('description', event.target.value)}
            />

            <label htmlFor="tpl-examples">Примеры (через запятую)</label>
            <input
              id="tpl-examples"
              type="text"
              value={form.examples}
              onChange={(event) => updateField('examples', event.target.value)}
            />

            <h4>Слоты шаблона</h4>
            {form.slots.length === 0 ? (
              <p className="meta">Слотов нет — добавьте хотя бы один.</p>
            ) : null}
            <div className="stack">
              {form.slots.map((slot, index) => (
                <div key={index} className="slot-editor">
                  <div className="form-grid">
                    <div>
                      <label htmlFor={`tpl-slot-id-${index}`}>id слота</label>
                      <input
                        id={`tpl-slot-id-${index}`}
                        type="text"
                        maxLength={100}
                        value={slot.id}
                        onChange={(event) => updateSlot(index, { id: event.target.value })}
                      />
                    </div>
                    <div>
                      <label htmlFor={`tpl-slot-kind-${index}`}>Тип</label>
                      <select
                        id={`tpl-slot-kind-${index}`}
                        value={slot.kind}
                        onChange={(event) =>
                          updateSlot(index, { kind: event.target.value as SlotKind })
                        }
                      >
                        {SLOT_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {slotKindLabel(kind)}
                          </option>
                        ))}
                      </select>
                    </div>
                    {slot.kind === 'text' ? (
                      <div>
                        <label htmlFor={`tpl-slot-max-${index}`}>maxChars (1–2000)</label>
                        <input
                          id={`tpl-slot-max-${index}`}
                          type="number"
                          min={1}
                          max={2000}
                          value={slot.maxChars}
                          onChange={(event) =>
                            updateSlot(index, { maxChars: event.target.value })
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                  <label htmlFor={`tpl-slot-desc-${index}`}>Описание слота</label>
                  <input
                    id={`tpl-slot-desc-${index}`}
                    type="text"
                    value={slot.description}
                    onChange={(event) => updateSlot(index, { description: event.target.value })}
                  />
                  <label className="check-line" htmlFor={`tpl-slot-req-${index}`}>
                    <input
                      id={`tpl-slot-req-${index}`}
                      type="checkbox"
                      checked={slot.required}
                      onChange={(event) => updateSlot(index, { required: event.target.checked })}
                    />
                    <span>Обязательный слот</span>
                  </label>
                  <button
                    type="button"
                    className="secondary"
                    disabled={form.slots.length <= 1}
                    onClick={() => removeSlot(index)}
                  >
                    Удалить слот
                  </button>
                </div>
              ))}
            </div>
            <div className="row">
              <button type="button" className="secondary" onClick={addSlot}>
                Добавить слот
              </button>
            </div>

            <div className="form-actions">
              <button type="submit" className="primary" disabled={saving}>
                {saving
                  ? 'Сохранение…'
                  : editorMode === 'create'
                    ? 'Создать шаблон'
                    : 'Создать новую версию'}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={saving}
                onClick={() => {
                  setEditorMode(null);
                  setFormError(null);
                }}
              >
                Отмена
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel" aria-labelledby="templates-list-title">
        <div className="panel-head">
          <h3 id="templates-list-title">Библиотека шаблонов</h3>
        </div>
        <div className="filters">
          <label htmlFor="tpl-status-filter">Статус</label>
          <select
            id="tpl-status-filter"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as 'all' | TemplateStatus)}
          >
            {STATUS_FILTERS.map((status) => (
              <option key={status} value={status}>
                {status === 'all' ? 'Все статусы' : templateStatusLabel(status)}
              </option>
            ))}
          </select>
        </div>

        {listError ? (
          <ErrorNotice error={listError}>
            <button type="button" className="secondary" onClick={refresh} disabled={loading}>
              Повторить
            </button>
          </ErrorNotice>
        ) : null}
        {items === null && listError === null ? <p className="meta">Загрузка шаблонов…</p> : null}
        {items !== null && items.length === 0 && listError === null ? (
          <p className="meta">Шаблонов в выбранном статусе нет.</p>
        ) : null}
        <ul className="job-list">
          {(items ?? []).map((template) => (
            <li key={template.id}>
              <article className="job-item">
                <div className="job-item-head">
                  <strong>{template.title}</strong>
                  <span className={`status status-${template.status}`}>
                    {templateStatusLabel(template.status)}
                  </span>
                  <span className="tag">v{template.version}</span>
                </div>
                <span className="meta">
                  {templateCategoryLabel(template.category)} · {template.style} ·{' '}
                  {template.duration_sec} с · {template.scene_count} сцен ·{' '}
                  {template.aspect_ratio}
                  {' · '}
                  {template.resolution} · {template.fps} fps
                </span>
                <span className="meta">
                  Права: {rightsLabel(template.rights)} · источник: {template.source}
                </span>
                <span className="meta">
                  id: <code>{template.id}</code>
                </span>
                <div className="row">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setSelectedId(template.id)}
                  >
                    {selectedId === template.id ? 'Выбран' : 'Открыть'}
                  </button>
                  {selectedId === template.id ? (
                    <>
                      {template.status !== 'active' ? (
                        <button
                          type="button"
                          className="secondary"
                          disabled={statusBusyId !== null}
                          onClick={() => void handleStatus(template.id, 'active')}
                        >
                          {statusBusyId === template.id ? 'Сохранение…' : 'Активировать'}
                        </button>
                      ) : null}
                      {template.status !== 'draft' ? (
                        <button
                          type="button"
                          className="secondary"
                          disabled={statusBusyId !== null}
                          onClick={() => void handleStatus(template.id, 'draft')}
                        >
                          В черновик
                        </button>
                      ) : null}
                      {template.status !== 'archived' ? (
                        <button
                          type="button"
                          className="secondary"
                          disabled={statusBusyId !== null}
                          onClick={() => void handleStatus(template.id, 'archived')}
                        >
                          В архив
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </article>
            </li>
          ))}
        </ul>
      </section>

      {selectedId !== null ? (
        <section className="panel" aria-labelledby="template-detail-title">
          <div className="panel-head">
            <h3 id="template-detail-title">Шаблон и версии</h3>
            <div className="row">
              <button
                type="button"
                className="secondary"
                disabled={!selectedTemplate || versionsLoading}
                onClick={openVersion}
              >
                Новая версия
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => setSelectedId(null)}
              >
                Закрыть
              </button>
            </div>
          </div>
          {selectedTemplate ? (
            <dl className="kv">
              <div>
                <dt>Название</dt>
                <dd>{selectedTemplate.title}</dd>
              </div>
              <div>
                <dt>Статус</dt>
                <dd>
                  <span className={`status status-${selectedTemplate.status}`}>
                    {templateStatusLabel(selectedTemplate.status)}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Категория</dt>
                <dd>{templateCategoryLabel(selectedTemplate.category)}</dd>
              </div>
              <div>
                <dt>Текущая версия</dt>
                <dd>v{selectedTemplate.version}</dd>
              </div>
              <div>
                <dt>id</dt>
                <dd>
                  <code>{selectedTemplate.id}</code>
                </dd>
              </div>
              <div>
                <dt>Права</dt>
                <dd>
                  {rightsLabel(selectedTemplate.rights)} · {selectedTemplate.source}
                </dd>
              </div>
            </dl>
          ) : null}

          {versionsError ? (
            <ErrorNotice error={versionsError}>
              <button
                type="button"
                className="secondary"
                onClick={() => setVersionsNonce((value) => value + 1)}
              >
                Повторить
              </button>
            </ErrorNotice>
          ) : null}
          {versionsLoading ? <p className="meta">Загрузка версий…</p> : null}
          {versions !== null && versions.length === 0 ? (
            <p className="meta">История версий пуста.</p>
          ) : null}
          {versions !== null && versions.length > 0 ? (
            <div className="stack">
              {versions.map((version) => (
                <article key={`${version.id}-${version.version}`} className="version-card">
                  <div className="row">
                    <strong>v{version.version}</strong>
                    <span className={`status status-${version.status}`}>
                      {templateStatusLabel(version.status)}
                    </span>
                    <span className="meta">
                      {templateCategoryLabel(version.category)} · {version.durationSec} с ·{' '}
                      {version.sceneCount} сцен
                    </span>
                  </div>
                  <p>{version.description}</p>
                  <div className="meta">
                    Слоты:{' '}
                    {version.slots.length === 0
                      ? '—'
                      : version.slots
                          .map(
                            (slot) =>
                              `${slot.id} (${slotKindLabel(slot.kind)}${slot.required ? ', обязательный' : ''}${
                                slot.maxChars ? `, до ${slot.maxChars}` : ''
                              })`,
                          )
                          .join(' · ')}
                  </div>
                  <div className="meta">
                    Стиль: {version.visualStyle} · текст: {version.textStyle} · палитра:{' '}
                    {version.colorPalette.join(', ')} · шрифты: {version.fonts.join(', ')}
                  </div>
                  <div className="meta">
                    Права: {rightsLabel(version.rights)} · источник: {version.source}
                    {version.tags.length > 0 ? ` · теги: ${version.tags.join(', ')}` : ''}
                    {version.logoSlot ? ` · logoSlot: ${version.logoSlot}` : ''}
                    {version.authorVideoSlot ? ` · authorVideoSlot: ${version.authorVideoSlot}` : ''}
                    {version.musicMood ? ` · musicMood: ${version.musicMood}` : ''}
                  </div>
                  {version.examples.length > 0 ? (
                    <div className="meta">Примеры: {version.examples.join(' · ')}</div>
                  ) : null}
                </article>
              ))}
            </div>
          ) : null}
          <p className="meta">
            История версий неизменяема. Статус задаётся для шаблона в целом; новая версия
            наследует выбранный при создании статус и становится текущей.
          </p>
        </section>
      ) : null}
    </>
  );
}
