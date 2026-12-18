import type { UiError } from '../lib/errors';
import { compositionTypeLabel, templateCategoryLabel } from '../lib/media';
import type { Template } from '../lib/types';
import { ErrorNotice } from './ErrorNotice';

interface TemplatePickerProps {
  templates: Template[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  detail: Template | null;
  detailLoading: boolean;
  detailError: UiError | null;
}

export function TemplatePicker({
  templates,
  selectedId,
  onSelect,
  detail,
  detailLoading,
  detailError,
}: TemplatePickerProps) {
  return (
    <section className="panel" aria-labelledby="template-title">
      <h2 id="template-title">Шаблон</h2>
      <p className="meta">
        Предлагаются только активные шаблоны 4 типов Sprint 3.5. Визуал, фиксированные медиа и
        тайминги берутся из версии шаблона; вы задаёте тему и текстовые слоты. Архивные и
        legacy-шаблоны для новых job недоступны. Музыка выбирается при подтверждении
        раскадровки/рендере.
      </p>
      {templates.length === 0 ? (
        <p className="meta">
          Активных шаблонов 4 типов нет. Владелец должен создать/активировать шаблон или
          перевести legacy-шаблон в один из 4 типов.
        </p>
      ) : (
        <fieldset className="template-list">
          <legend className="sr-only">Выберите шаблон</legend>
          {templates.map((template) => (
            <label
              key={template.id}
              className={`template-card${selectedId === template.id ? ' is-selected' : ''}`}
            >
              <input
                type="radio"
                name="template_id"
                value={template.id}
                checked={selectedId === template.id}
                onChange={() => onSelect(template.id)}
              />
              <span className="template-body">
                <strong>{template.title}</strong>
                <span className="meta">
                  {template.composition_type
                    ? `${compositionTypeLabel(template.composition_type)} (${template.composition_type})`
                    : templateCategoryLabel(template.category)}{' '}
                  · {template.duration_sec} с · {template.scene_count} сцен · v{template.version}
                </span>
                <span>{template.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {!selectedId && templates.length > 0 ? (
        <p className="meta">Выберите шаблон, чтобы увидеть его контракт.</p>
      ) : null}
      {detailLoading ? <p className="meta">Загрузка карточки шаблона…</p> : null}
      {detailError ? <ErrorNotice error={detailError} /> : null}

      {detail ? (
        <div className="template-detail">
          <h3>
            {detail.title} <span className="meta">v{detail.version}</span>
          </h3>
          <p>{detail.description}</p>
          <dl className="kv">
            <div>
              <dt>Тип композиции</dt>
              <dd>
                {detail.composition_type
                  ? `${compositionTypeLabel(detail.composition_type)} (${detail.composition_type})`
                  : 'legacy (вне 4 типов)'}
                {detail.design_code_version ? ` · ${detail.design_code_version}` : ''}
              </dd>
            </div>
            <div>
              <dt>Категория</dt>
              <dd>{templateCategoryLabel(detail.category)}</dd>
            </div>
            <div>
              <dt>Стиль</dt>
              <dd>{detail.style}</dd>
            </div>
            <div>
              <dt>Длительность</dt>
              <dd>{detail.duration_sec} с</dd>
            </div>
            <div>
              <dt>Сцен</dt>
              <dd>{detail.scene_count}</dd>
            </div>
            <div>
              <dt>Формат</dt>
              <dd>
                {detail.aspect_ratio}, {detail.resolution}, {detail.fps} fps
              </dd>
            </div>
            <div>
              <dt>Статус</dt>
              <dd>{detail.status}</dd>
            </div>
            <div>
              <dt>Права</dt>
              <dd>{detail.rights}</dd>
            </div>
            <div>
              <dt>Источник</dt>
              <dd>{detail.source}</dd>
            </div>
          </dl>
          {detail.schema.scene_note ? <p className="meta">{detail.schema.scene_note}</p> : null}
          <h4>Слоты шаблона</h4>
          {detail.schema.slots.length === 0 ? (
            <p className="meta">Слотов нет.</p>
          ) : (
            <ul className="plain-list">
              {detail.schema.slots.map((slot) => (
                <li key={slot.id}>
                  <code>{slot.id}</code>
                  {slot.required ? ' · обязательный' : ' · необязательный'} · до {slot.maxChars}{' '}
                  симв. — {slot.description}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
