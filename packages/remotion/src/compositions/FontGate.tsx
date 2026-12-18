import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { cancelRender, continueRender, delayRender, staticFile } from 'remotion';
import { FONT_FILES } from '../fonts';

const CYRILLIC_SAMPLE = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ абвгдеёжзийклмнопрстуфхцчшщъыьэюя 0123456789';

function fontFaceCss(fonts: readonly string[]): string {
  const rules: string[] = [];
  for (const family of fonts) {
    const files = FONT_FILES[family];
    if (!files) {
      throw new Error(`Шрифт вне allowlist design-code.v1: ${family}`);
    }
    for (const [weight, file] of [
      [400, files.regular],
      [700, files.bold],
    ] as const) {
      rules.push(
        `@font-face{font-family:"${family}";src:url("${staticFile(`fonts/${file}`)}") format("truetype");font-weight:${weight};font-style:normal;font-display:block;}`,
      );
    }
  }
  return rules.join('\n');
}

/**
 * Загружает только локальные шрифты с кириллицей из фиксированного бандла
 * (public/fonts). Если шрифт не загрузился/нет глифов — рендер прерывается,
 * молчаливого fallback на системный шрифт нет.
 */
export const FontGate: React.FC<{ fonts: readonly string[]; children: ReactNode }> = ({ fonts, children }) => {
  const [handle] = useState(() => delayRender('reels-remotion-fonts', { retries: 1 }));
  // Строковый ключ стабилен, даже если массив fonts пересоздаётся при рендере.
  const fontsKey = fonts.join('|');
  const css = useMemo(() => fontFaceCss(fontsKey.split('|')), [fontsKey]);
  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      await document.fonts.ready;
      for (const family of fontsKey.split('|')) {
        if (!FONT_FILES[family]) throw new Error(`Шрифт вне allowlist design-code.v1: ${family}`);
        const regular = await document.fonts.load(`400 64px "${family}"`, CYRILLIC_SAMPLE);
        const bold = await document.fonts.load(`700 64px "${family}"`, CYRILLIC_SAMPLE);
        // Пустой массив означает, что @font-face не найден/не загрузился:
        // fallback на системный шрифт недопустим (TZ §2.1/§5.4).
        if (regular.length === 0) {
          throw new Error(`Шрифт ${family} (regular) не загружен из бандла`);
        }
        if (bold.length === 0) {
          throw new Error(`Шрифт ${family} (bold) не загружен из бандла`);
        }
        if (!document.fonts.check(`400 64px "${family}"`, CYRILLIC_SAMPLE)) {
          throw new Error(`Шрифт ${family} (regular) не готов`);
        }
        if (!document.fonts.check(`700 64px "${family}"`, CYRILLIC_SAMPLE)) {
          throw new Error(`Шрифт ${family} (bold) не готов`);
        }
      }
      if (!cancelled) continueRender(handle);
    };
    load().catch((error: unknown) => {
      cancelRender(error instanceof Error ? error : new Error(String(error)));
    });
    return () => {
      cancelled = true;
    };
  }, [handle, fontsKey]);
  return (
    <>
      <style>{css}</style>
      {children}
    </>
  );
};
