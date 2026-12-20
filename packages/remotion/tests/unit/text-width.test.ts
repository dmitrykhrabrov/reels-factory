import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTENT_AREA,
  DESIGN_CODE_V1,
  TEXT_ZONE_SPECS,
  getTextZoneSpec,
  layoutText,
} from '@reels/contracts';
import { buildCompositionProps } from '../../src/props';
import { buildReferenceCases } from '../support/reference-fixtures';
import { loadFontMetrics, type TrueTypeMetrics } from '../support/true-type-metrics';

const FONT_WEIGHTS: Record<string, number[]> = {
  'DejaVu Sans': [700, 500],
  'Liberation Sans': [700, 500],
};

/** D-12: прежняя строка при 72 px имела фактические ~1018 px при расчёте ~892 px. */
const D12_PROBLEM_LINE = 'уважает границы кадра';

test('D-12: фактические ширины DejaVu Sans Bold/Liberation Sans совместимы с design-code (без Chrome)', (t) => {
  const metrics = new Map<string, TrueTypeMetrics>();
  for (const [family, weights] of Object.entries(FONT_WEIGHTS)) {
    for (const weight of weights) {
      const loaded = loadFontMetrics(family, weight);
      if (!loaded) {
        t.skip(`закреплённый шрифт ${family} (${weight}) недоступен в тестовой среде`);
        return;
      }
      metrics.set(`${family}|${weight >= 600 ? 'bold' : 'regular'}`, loaded);
    }
  }
  const dejaVuBold = metrics.get('DejaVu Sans|bold')!;
  // Фиксируем именно дефект D-12: фактическая ширина этой строки больше 960 px.
  assert.ok(
    dejaVuBold.measure(D12_PROBLEM_LINE, 72) > TEXT_ZONE_SPECS.hook.width,
    'фактическая ширина проблемной строки должна быть больше контентной ширины',
  );

  for (const item of buildReferenceCases()) {
    const props = buildCompositionProps(item.manifest, item.media);
    const target = props.scenes[item.targetSceneOrdinal - 1]!;
    for (const text of target.texts) {
      const zone = getTextZoneSpec(text.role, props.design_code_version, item.compositionType);
      assert.ok(zone, `${item.id}/${text.slot_id}: зона роли ${text.role}`);
      const listIndent = text.list ? text.hanging_indent_px : 0;
      const maxWidth =
        zone!.width - (text.plate ? 2 * DESIGN_CODE_V1.platePaddingPx : 0) - listIndent;
      const fontKey = `${text.font_family}|${text.font_weight >= 600 ? 'bold' : 'regular'}`;
      const fontMetrics = metrics.get(fontKey);
      assert.ok(fontMetrics, `${item.id}/${text.slot_id}: нет метрик шрифта ${fontKey}`);
      // S35-27: колонка маркера не уже фактической ширины «N. » — иначе маркер
      // наезжает на текст и строки переразбиваются иначе, чем в манифесте.
      for (const entry of text.list ?? []) {
        const markerWidth = fontMetrics.measure(`${entry.marker} `, text.font_size_px);
        assert.ok(
          markerWidth <= text.hanging_indent_px + 0.01,
          `${item.id}/${text.slot_id}: маркер ${JSON.stringify(entry.marker)} ${markerWidth.toFixed(2)} px > отступ ${text.hanging_indent_px} px`,
        );
      }
      // Для list проверяются пункты (номер занимает висячий отступ); для остальных — строки.
      const lines = text.list ? text.list.flatMap((item) => item.lines) : text.lines;
      for (const line of lines) {
        const actualWidth = fontMetrics.measure(line, text.font_size_px);
        assert.ok(
          actualWidth <= maxWidth + 0.01,
          `${item.id}/${text.slot_id}: строка ${JSON.stringify(line)} фактически ${actualWidth.toFixed(2)} px > ${maxWidth} px при ${text.font_size_px}px`,
        );
        assert.ok(
          actualWidth <= zone!.width + 0.01,
          `${item.id}/${text.slot_id}: строка выходит за зону ${zone!.width}px`,
        );
        const left = zone!.x + (zone!.width - actualWidth) / 2;
        assert.ok(left >= CONTENT_AREA.x - 0.01, `${item.id}/${text.slot_id}: выход за левую границу контента`);
        assert.ok(
          left + actualWidth <= CONTENT_AREA.x + CONTENT_AREA.width + 0.01,
          `${item.id}/${text.slot_id}: выход за правую границу контента`,
        );
      }
    }
  }
});

test('D-12: переполнение даёт TEXT_OVERFLOW/fits=false, а не обрезку', () => {
  const layout = layoutText({
    text: 'Даже короткий ролик уважает границы кадра',
    role: 'hook',
    fontFamily: 'DejaVu Sans',
  });
  assert.equal(layout.fits, false);
  assert.equal(layout.overflow, true);
  assert.ok(layout.lines.length > TEXT_ZONE_SPECS.hook.maxLines);
  assert.equal(layout.fontSizePx, TEXT_ZONE_SPECS.hook.fontSizeLowerBoundPx);
});
