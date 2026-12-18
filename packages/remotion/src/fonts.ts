/**
 * Allowlist шрифтов с кириллицей из design-code.v1 и имена файлов, которые
 * кладутся в `public/fonts` бандла (и/или берутся из `REMOTION_FONTS_DIR`).
 * Модуль чистый: без Node/браузерных API — общий для сборки бандла, движка и
 * композиций.
 */
export interface FontFileSet {
  regular: string;
  bold: string;
}

export const FONT_FILES: Record<string, FontFileSet> = {
  'DejaVu Sans': { regular: 'DejaVuSans.ttf', bold: 'DejaVuSans-Bold.ttf' },
  'Liberation Sans': { regular: 'LiberationSans-Regular.ttf', bold: 'LiberationSans-Bold.ttf' },
};

/** Все файлы шрифтов, которые должны быть в образе worker (TZ §2.1/§5.1). */
export function allFontFiles(): string[] {
  const files: string[] = [];
  for (const set of Object.values(FONT_FILES)) {
    files.push(set.regular, set.bold);
  }
  return files;
}

export function fontFilesForFamilies(families: readonly string[]): string[] {
  const files: string[] = [];
  for (const family of families) {
    const set = FONT_FILES[family];
    if (!set) continue;
    files.push(set.regular, set.bold);
  }
  return [...new Set(files)];
}
