import { useEffect, useState } from 'react';
import type { TemplateMediaDto } from '@reels/api-client';
import {
  CONTENT_AREA,
  SAFE_ZONES,
  resolveMediaTextColor,
  resolveTextColor,
} from '@reels/contracts';
import type { TemplateTextLayout, TemplateVersionForm } from '../lib/template-composition';
import {
  compositionRoleLabel,
  compositionTransitionLabel,
  templateMediaKindLabel,
} from '../lib/media';

const PREVIEW_WIDTH = 270;
const CANVAS_WIDTH = 1080;
const SCALE = PREVIEW_WIDTH / CANVAS_WIDTH;
const PREVIEW_HEIGHT = 1920 * SCALE;

interface TemplateCompositionPreviewProps {
  form: TemplateVersionForm;
  layouts: TemplateTextLayout[];
  media: TemplateMediaDto[];
}

/**
 * Визуальный ориентир дизайн-кода: safe zones, позиции слотов, перенос строк и
 * контраст. Это НЕ Remotion-рендер и не создаёт файл/экспорт; окончательная
 * проверка — валидация API и рендер worker.
 */
export function TemplateCompositionPreview({ form, layouts, media }: TemplateCompositionPreviewProps) {
  const [sceneNumber, setSceneNumber] = useState(1);

  useEffect(() => {
    if (sceneNumber > form.scenes.length) setSceneNumber(Math.max(1, form.scenes.length));
  }, [form.scenes.length, sceneNumber]);

  const scene = form.scenes[sceneNumber - 1];
  const sceneLayouts = layouts.filter((layout) => layout.sceneOrdinal === sceneNumber);
  const fontFamily = form.fonts[0]?.trim() || 'DejaVu Sans';

  if (!scene) {
    return (
      <div className="composition-preview-panel">
        <p className="meta">Сцен пока нет.</p>
      </div>
    );
  }

  const isMediaBackground = scene.background_type === 'media';
  const background = isMediaBackground ? '#3a4252' : scene.background_color;
  const textColor = isMediaBackground
    ? (resolveMediaTextColor(form.colorPalette) ?? '#ffffff')
    : (resolveTextColor(scene.background_color, form.colorPalette) ?? '#ffffff');

  return (
    <div className="composition-preview-panel">
      <div className="row">
        <strong>Предпросмотр дизайн-кода</strong>
        <span className="tag">design-code.v1</span>
      </div>
      <p className="meta">
        Схема safe zones, переносов и контраста. Это не Remotion-рендер; реальный ролик собирает
        worker по RenderManifest v2.
      </p>
      <label htmlFor="composition-preview-scene">Сцена</label>
      <select
        id="composition-preview-scene"
        value={sceneNumber}
        onChange={(event) => setSceneNumber(Number(event.target.value))}
      >
        {form.scenes.map((item, index) => (
          <option key={index} value={index + 1}>
            Сцена {index + 1} · {item.duration_sec} с · {item.transition}
          </option>
        ))}
      </select>

      <div
        className="composition-canvas"
        style={{
          width: PREVIEW_WIDTH,
          height: PREVIEW_HEIGHT,
          backgroundColor: background,
          fontFamily: `"${fontFamily}", "Liberation Sans", sans-serif`,
        }}
      >
        {isMediaBackground ? (
          <div className="composition-media-placeholder">
            <span>
              фон-медиа:{' '}
              {scene.media.length > 0
                ? scene.media
                    .map((ref) => {
                      const asset = media.find((item) => item.id === ref.asset_id);
                      return asset
                        ? `${templateMediaKindLabel(asset.kind)} ${asset.id.slice(0, 8)}`
                        : `ассет ${ref.asset_id.slice(0, 8)}`;
                    })
                    .join(', ')
                : 'не выбрано'}
            </span>
          </div>
        ) : null}

        <div
          className="composition-safe-zone"
          style={{
            left: CONTENT_AREA.x * SCALE,
            top: CONTENT_AREA.y * SCALE,
            width: CONTENT_AREA.width * SCALE,
            height: CONTENT_AREA.height * SCALE,
          }}
        >
          <span className="composition-safe-label">safe zone</span>
        </div>

        {sceneLayouts.map((layout, index) => {
          const lines = layout.lines;
          if (lines.length === 0) return null;
          return (
            <div
              key={`${layout.slotId}-${index}`}
              className="composition-text-zone"
              style={{
                left: layout.zone.x * SCALE,
                top: layout.zone.y * SCALE,
                width: layout.zone.width * SCALE,
                height: layout.zone.height * SCALE,
                fontSize: layout.fontSizePx * SCALE,
                lineHeight: layout.lineHeight,
                fontWeight: layout.zone.fontWeight,
                color: textColor,
                backgroundColor: layout.plate ? 'rgba(0, 0, 0, 0.72)' : undefined,
                padding: layout.plate ? `${24 * SCALE}px` : undefined,
              }}
            >
              {lines.map((line, lineIndex) => (
                <div key={lineIndex} className="composition-text-line">
                  {line}
                </div>
              ))}
            </div>
          );
        })}

        <span className="composition-safe-caption" style={{ bottom: 12 * SCALE }}>
          {SAFE_ZONES.top} px сверху · {SAFE_ZONES.bottom} px снизу · {SAFE_ZONES.side} px по бокам
        </span>
      </div>

      <div className="meta">
        Сцена {sceneNumber}: {scene.duration_sec} с, переход{' '}
        {compositionTransitionLabel(scene.transition)} ({scene.transition_duration_sec} с).
      </div>
      <div className="meta">
        Слоты сцены:{' '}
        {scene.text.length === 0
          ? 'нет'
          : scene.text
              .map(
                (ref) =>
                  `${ref.slot_id} (${compositionRoleLabel(ref.role)}${
                    ref.max_lines ? `, строк: ${ref.max_lines}` : ''
                  })`,
              )
              .join(' · ')}
      </div>
    </div>
  );
}
