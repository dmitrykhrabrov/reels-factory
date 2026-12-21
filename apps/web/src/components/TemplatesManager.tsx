import { useEffect, useState } from 'react';
import type { TemplateDto, TemplateSpecDto, UpdateTemplateStatusDto } from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import {
  compositionTypeLabel,
  isCompositionTypeValue,
  rightsLabel,
  sceneCountLabel,
  slotKindLabel,
  templateCategoryLabel,
  templateStatusLabel,
} from '../lib/media';
import type { UserRole } from '../lib/types';
import { ErrorNotice } from './ErrorNotice';
import { TemplateMediaLibrary } from './TemplateMediaLibrary';
import { TemplateVersionEditor } from './TemplateVersionEditor';

type TemplateStatus = UpdateTemplateStatusDto['status'];
type TypeFilter = 'all' | 'four' | 'legacy' | NonNullable<TemplateDto['composition_type']>;

const STATUS_FILTERS: Array<'all' | TemplateStatus> = ['all', 'draft', 'active', 'archived'];
const TYPE_FILTERS: Array<{ value: TypeFilter; label: string }> = [
  { value: 'all', label: 'Все типы' },
  { value: 'four', label: 'Только поддерживаемые типы' },
  { value: 'legacy', label: 'Legacy (вне поддерживаемых типов)' },
  { value: 'photo_slideshow', label: compositionTypeLabel('photo_slideshow') },
  { value: 'meme_caption', label: compositionTypeLabel('meme_caption') },
  { value: 'author_intro_memes', label: compositionTypeLabel('author_intro_memes') },
  { value: 'quote_card', label: compositionTypeLabel('quote_card') },
];

type EditorState =
  | { mode: 'create'; templateId: null; initialSpec: null }
  | { mode: 'version'; templateId: string; initialSpec: TemplateSpecDto | null };

interface TemplatesManagerProps {
  role: UserRole;
}

/**
 * Owner-экран Sprint 3.5: поддерживаемые типы шаблонов, статусы/фильтры, legacy/архив,
 * медиа-библиотека, создание/новая версия с конфигом сцен, активация/архив.
 * Author управление не видит; API всё равно проверяет права (403).
 */
export function TemplatesManager({ role }: TemplatesManagerProps) {
  const isOwner = role === 'owner';

  const [statusFilter, setStatusFilter] = useState<'all' | TemplateStatus>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [search, setSearch] = useState('');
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

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorSeq, setEditorSeq] = useState(0);

  const [showMediaLibrary, setShowMediaLibrary] = useState(false);
  const [mediaRefreshKey, setMediaRefreshKey] = useState(0);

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
    // При смене выбранного шаблона закрываем редактор, чтобы не перенести черновик.
    setEditor(null);
    setActionError(null);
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
            Управление шаблонами, версиями, медиа и статусами доступно только владельцу. Автору
            доступны фактически активные шаблоны при создании job.
          </div>
        </div>
      </div>
    );
  }

  const selectedTemplate = items?.find((item) => item.id === selectedId) ?? null;
  const detailTitle = selectedTemplate?.title ?? versions?.[0]?.title ?? 'Шаблон';

  const normalizedSearch = search.trim().toLowerCase();
  const visibleItems = (items ?? []).filter((template) => {
    const isFour = isCompositionTypeValue(template.composition_type);
    if (typeFilter === 'four' && !isFour) return false;
    if (typeFilter === 'legacy' && isFour) return false;
    if (
      typeFilter !== 'all' &&
      typeFilter !== 'four' &&
      typeFilter !== 'legacy' &&
      template.composition_type !== typeFilter
    ) {
      return false;
    }
    if (normalizedSearch.length > 0) {
      const haystack = [
        template.title,
        template.description,
        template.id,
        template.category,
        template.style,
        template.composition_type ?? '',
        compositionTypeLabel(template.composition_type ?? ''),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(normalizedSearch)) return false;
    }
    return true;
  });

  function refresh(): void {
    setRefreshNonce((value) => value + 1);
    if (selectedId !== null) setVersionsNonce((value) => value + 1);
  }

  function openTemplate(template: TemplateDto): void {
    setSelectedId(template.id);
    setActionError(null);
    setActionNotice(null);
  }

  function openCreate(): void {
    setEditor({ mode: 'create', templateId: null, initialSpec: null });
    setEditorSeq((value) => value + 1);
    setActionError(null);
    setActionNotice(null);
  }

  function openVersion(): void {
    if (selectedId === null || versions === null || versions.length === 0) return;
    setEditor({
      mode: 'version',
      templateId: selectedId,
      initialSpec: versions[0] ?? null,
    });
    setEditorSeq((value) => value + 1);
    setActionError(null);
    setActionNotice(null);
  }

  function handleSaved(saved: TemplateSpecDto, mode: 'create' | 'version'): void {
    setEditor(null);
    setActionError(null);
    setActionNotice(
      mode === 'create'
        ? `Шаблон создан: id ${saved.id}, версия ${saved.version}, статус ${templateStatusLabel(saved.status)}. Проверьте конфиг и активируйте шаблон.`
        : `Версия создана: ${saved.version}, статус ${templateStatusLabel(saved.status)}. Старые версии сохранены; активация — отдельно.`,
    );
    if (mode === 'create') {
      setStatusFilter('all');
      setTypeFilter('all');
      setSearch('');
    }
    setSelectedId(saved.id);
    setVersionsNonce((value) => value + 1);
    setRefreshNonce((value) => value + 1);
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
          ? previous.map((item) => (item.id === updated.id ? { ...item, ...updated } : item))
          : previous,
      );
      setRefreshNonce((value) => value + 1);
    } catch (cause: unknown) {
      setActionError(toUiError(cause));
    } finally {
      setStatusBusyId(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="row">
            <h2>Шаблоны</h2>
            <span className="tag">owner-only управление</span>
          </div>
          <p className="meta">
            Видео-шаблоны поддерживаемых типов и фиксированные медиа. Один раз собрали — используем во всех
            генерациях; меняются только текстовые слоты.
          </p>
        </div>
        <div className="row">
          <button
            type="button"
            className="secondary"
            onClick={() => setShowMediaLibrary((value) => !value)}
          >
            {showMediaLibrary ? 'Скрыть медиа-библиотеку' : 'Медиа-библиотека'}
          </button>
          <button type="button" className="secondary" onClick={refresh} disabled={loading}>
            Обновить
          </button>
          <button type="button" className="primary" onClick={openCreate}>
            Новый шаблон
          </button>
        </div>
      </div>

      <div className="notice notice-info inline-notice" role="status">
        <strong>Поддерживаемые типы композиций:</strong> photo_slideshow, meme_caption,
        author_intro_memes, quote_card. Каталог показывает только фактические активные шаблоны:
        тип без активной версии не заявляется как доступный. Legacy-шаблоны вне
        поддерживаемых типов переводятся владельцем или архивируются; новые job и новые версии с archived не
        создаются. Старые версии/job/v1-манифесты остаются читаемыми.
      </div>

      {showMediaLibrary ? (
        <TemplateMediaLibrary
          role={role}
          onChanged={() => setMediaRefreshKey((value) => value + 1)}
        />
      ) : null}

      {actionError ? <ErrorNotice error={actionError} /> : null}
      {actionNotice ? (
        <div className="notice notice-success inline-notice" role="status">
          {actionNotice}
        </div>
      ) : null}

      {editor ? (
        <TemplateVersionEditor
          key={`${editor.mode}-${editorSeq}-${editor.initialSpec?.version ?? 'new'}`}
          mode={editor.mode}
          templateId={editor.templateId}
          initialSpec={editor.initialSpec}
          mediaRefreshKey={mediaRefreshKey}
          onSaved={handleSaved}
          onCancel={() => {
            setEditor(null);
            setActionError(null);
          }}
        />
      ) : null}

      <section className="panel" aria-labelledby="templates-list-title">
        <div className="panel-head">
          <h3 id="templates-list-title">Библиотека шаблонов</h3>
          <span className="meta">Всего: {items === null ? '…' : items.length}</span>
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
          <label htmlFor="tpl-type-filter">Тип</label>
          <select
            id="tpl-type-filter"
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value as TypeFilter)}
          >
            {TYPE_FILTERS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <label htmlFor="tpl-search">Поиск</label>
          <input
            id="tpl-search"
            type="search"
            placeholder="Название, id, тип, категория"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        {listError ? (
          <ErrorNotice error={listError}>
            <button type="button" className="secondary" onClick={refresh} disabled={loading}>
              Повторить
            </button>
          </ErrorNotice>
        ) : null}
        {items === null && listError === null ? <p className="meta">Загрузка шаблонов…</p> : null}
        {items !== null && visibleItems.length === 0 && listError === null ? (
          <p className="meta">Шаблонов по выбранным фильтрам нет.</p>
        ) : null}
        <ul className="job-list">
          {visibleItems.map((template) => {
            const isFour = isCompositionTypeValue(template.composition_type);
            const isSelected = selectedId === template.id;
            const notOffered = template.status !== 'active' || !isFour;
            return (
              <li key={template.id}>
                <article className="job-item">
                  <div className="job-item-head">
                    <strong>{template.title}</strong>
                    <span className={`status status-${template.status}`}>
                      {templateStatusLabel(template.status)}
                    </span>
                    <span className="tag">v{template.version}</span>
                    {isFour ? (
                      <span className="tag">{compositionTypeLabel(template.composition_type ?? '')}</span>
                    ) : (
                      <span className="tag">legacy</span>
                    )}
                  </div>
                  <span className="meta">
                    {isFour
                      ? `${compositionTypeLabel(template.composition_type ?? '')} · ${template.duration_sec} с · ${sceneCountLabel(template.scene_count)} · ${template.aspect_ratio}`
                      : `${templateCategoryLabel(template.category)} · стиль ${template.style} · ${template.duration_sec} с · ${sceneCountLabel(template.scene_count)}`}
                    {template.design_code_version ? ` · ${template.design_code_version}` : ''}
                  </span>
                  <span className="meta">
                    Слоты:{' '}
                    {template.slots.length === 0
                      ? '—'
                      : template.slots
                          .slice(0, 6)
                          .map((slot) => `${slot.id} (${slotKindLabel(slot.kind)})`)
                          .join(' · ')}
                    {template.slots.length > 6 ? ` · … ещё ${template.slots.length - 6}` : ''}
                  </span>
                  <span className="meta">
                    Права: {rightsLabel(template.rights)} · источник: {template.source}
                  </span>
                  <span className="meta">
                    id: <code>{template.id}</code>
                  </span>
                  {template.status === 'archived' ? (
                    <p className="meta">Архив: новые job и новые draft-версии не создаются.</p>
                  ) : null}
                  {template.status !== 'archived' && !isFour ? (
                    <p className="meta">
                      Legacy вне поддерживаемых типов: для новых job не предлагается. Создайте
                      версию поддерживаемого типа или архивируйте шаблон.
                    </p>
                  ) : null}
                  {template.status === 'draft' && isFour ? (
                    <p className="meta">Черновик: не предлагается для новых job до активации.</p>
                  ) : null}
                  <div className="row">
                    <button
                      type="button"
                      className={isSelected ? 'primary' : 'secondary'}
                      onClick={() => openTemplate(template)}
                    >
                      {isSelected ? 'Выбран' : 'Открыть'}
                    </button>
                    {isSelected ? (
                      <>
                        {template.status !== 'active' ? (
                          <button
                            type="button"
                            className="secondary"
                            disabled={statusBusyId !== null || !isFour}
                            title={
                              isFour
                                ? undefined
                                : 'Legacy-шаблон нельзя активировать для новых job: нужна версия поддерживаемого типа'
                            }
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
                        {notOffered ? (
                          <span className="meta">Для новых job не предлагается.</span>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      </section>

      {selectedId !== null ? (
        <section className="panel" aria-labelledby="template-detail-title">
          <div className="panel-head">
            <div>
              <h3 id="template-detail-title">Шаблон и версии</h3>
              <p className="meta">{detailTitle}</p>
            </div>
            <div className="row">
              <button
                type="button"
                className="secondary"
                disabled={versions === null || versionsLoading || versions.length === 0}
                onClick={openVersion}
                title={
                  versions === null || versionsLoading
                    ? 'Дождитесь загрузки версий'
                    : versions.length === 0
                      ? 'Нет версий для новой'
                      : undefined
                }
              >
                Новая версия
              </button>
              <button type="button" className="secondary" onClick={() => setSelectedId(null)}>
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
                <dt>Тип</dt>
                <dd>
                  {isCompositionTypeValue(selectedTemplate.composition_type)
                    ? `${compositionTypeLabel(selectedTemplate.composition_type)} (${selectedTemplate.composition_type})`
                    : 'legacy (вне поддерживаемых типов)'}
                </dd>
              </div>
              <div>
                <dt>Категория / стиль</dt>
                <dd>
                  {templateCategoryLabel(selectedTemplate.category)} · {selectedTemplate.style}
                </dd>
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
          ) : (
            <p className="meta">Загрузка карточки шаблона…</p>
          )}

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
          {versions === null && versionsError === null ? (
            <p className="meta">Загрузка версий…</p>
          ) : null}
          {versions !== null && versions.length === 0 ? (
            <p className="meta">История версий пуста.</p>
          ) : null}
          {versions !== null && versions.length > 0 ? (
            <div className="stack">
              {versions.map((version) => {
                const isFour = isCompositionTypeValue(version.composition_type);
                return (
                  <article key={`${version.id}-${version.version}`} className="version-card">
                    <div className="row">
                      <strong>v{version.version}</strong>
                      <span className={`status status-${version.status}`}>
                        {templateStatusLabel(version.status)}
                      </span>
                      <span className="tag">
                        {isFour ? compositionTypeLabel(version.composition_type ?? '') : 'legacy'}
                      </span>
                      <span className="meta">
                        {version.durationSec} с · {sceneCountLabel(version.sceneCount)}
                        {version.design_code_version ? ` · ${version.design_code_version}` : ''}
                      </span>
                    </div>
                    <p>{version.description}</p>
                    {isFour && version.composition ? (
                      <>
                        <div className="meta">
                          Тип композиции: {compositionTypeLabel(version.composition_type ?? '')} ·
                          тайминги: {version.composition.timing_source} · сцен:{' '}
                          {version.composition.scenes.length}
                        </div>
                        <details className="manifest-details">
                          <summary>Сцены, переходы, медиа и слоты версии</summary>
                          <ol className="plain-list">
                            {version.composition.scenes.map((scene) => (
                              <li key={scene.ordinal}>
                                Сцена {scene.ordinal}: {scene.duration_sec} с ·{' '}
                                {scene.transition} ({scene.transition_duration_sec} с) · фон:{' '}
                                {scene.background.type === 'color'
                                  ? `цвет ${scene.background.color ?? '—'}`
                                  : 'медиа сцены'}{' '}
                                · медиа:{' '}
                                {scene.media.length === 0
                                  ? '—'
                                  : scene.media
                                      .map(
                                        (ref) =>
                                          `${ref.asset_id.slice(0, 8)} (${ref.checksum.slice(0, 8)}…)`,
                                      )
                                      .join(', ')}{' '}
                                · текст:{' '}
                                {scene.text.length === 0
                                  ? '—'
                                  : scene.text
                                      .map((ref) => `${ref.slot_id}→${ref.role}`)
                                      .join(', ')}
                                {scene.ken_burns
                                  ? ` · Ken Burns ${scene.ken_burns.scale_from}→${scene.ken_burns.scale_to}`
                                  : ''}
                              </li>
                            ))}
                          </ol>
                        </details>
                      </>
                    ) : isFour ? (
                      <p className="meta">
                        У версии указан тип композиции, но конфиг сцен отсутствует — сервер
                        отклонит такой конфиг.
                      </p>
                    ) : (
                      <p className="meta">
                        Legacy-версия вне поддерживаемых типов Sprint 3.5. Новые job/версии с ней
                        не создаются; для перевода создайте новую версию поддерживаемого типа.
                      </p>
                    )}
                    <div className="meta">
                      Слоты:{' '}
                      {version.slots.length === 0
                        ? '—'
                        : version.slots
                            .map(
                              (slot) =>
                                `${slot.id} (${slotKindLabel(slot.kind)}, ${
                                  slot.required ? 'обязательный' : 'необязательный'
                                }${
                                  slot.maxChars !== undefined && slot.maxChars !== null
                                    ? `, до ${slot.maxChars}`
                                    : ''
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
                      {version.authorVideoSlot
                        ? ` · authorVideoSlot: ${version.authorVideoSlot}`
                        : ''}
                      {version.musicMood ? ` · musicMood: ${version.musicMood}` : ''}
                    </div>
                    {version.examples.length > 0 ? (
                      <div className="meta">Примеры: {version.examples.join(' · ')}</div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : null}
          <p className="meta">
            История версий неизменяема: изменение визуала/медиа/конфига — только новой версией.
            Активация версии не меняет уже созданные черновики и их manifest.
          </p>
        </section>
      ) : null}
    </>
  );
}
