import fs from 'node:fs';
import path from 'node:path';
import { allFontFiles, FONT_FILES, fontFilesForFamilies } from '../fonts';

/**
 * Локальные шрифты с кириллицей: без скачивания в рантайме. Источник —
 * REMOTION_FONTS_DIR (если задан) или системные каталоги образа. Файлы кладутся
 * в public/fonts бандла/копии бандла под именами из design-code allowlist.
 */

const SYSTEM_FONT_DIRS = [
  '/usr/share/fonts/truetype/dejavu',
  '/usr/share/fonts/truetype/liberation',
  '/usr/share/fonts/truetype/liberation2',
  '/usr/share/fonts/dejavu',
  '/usr/share/fonts/liberation',
  '/usr/share/fonts',
  '/usr/local/share/fonts',
  'C:/Windows/Fonts',
  '/Library/Fonts',
  '/System/Library/Fonts/Supplemental',
];

function findFileInDir(dir: string, fileName: string): string | null {
  const direct = path.join(dir, fileName);
  try {
    if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;
  } catch {
    // ignore unreadable candidate
  }
  try {
    const entries = fs.readdirSync(dir, { recursive: true }) as string[];
    for (const entry of entries) {
      if (path.basename(entry) === fileName) {
        const candidate = path.join(dir, entry);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
      }
    }
  } catch {
    // ignore unreadable/inapplicable directory
  }
  return null;
}

export interface ResolvedFonts {
  /** Имя файла в public/fonts → абсолютный локальный путь. */
  files: Record<string, string>;
  missing: string[];
}

export function resolveFontFiles(fontsDir?: string | null): ResolvedFonts {
  const dirs = fontsDir && fontsDir.trim().length > 0 ? [fontsDir] : SYSTEM_FONT_DIRS;
  const files: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of allFontFiles()) {
    let found: string | null = null;
    for (const dir of dirs) {
      found = findFileInDir(dir, name);
      if (found) break;
    }
    if (found) files[name] = found;
    else missing.push(name);
  }
  return { files, missing };
}

/** Копирует доступные шрифты в целевой каталог (например, public/fonts). */
export function stageFonts(targetDir: string, fontsDir?: string | null): ResolvedFonts {
  const resolved = resolveFontFiles(fontsDir);
  fs.mkdirSync(targetDir, { recursive: true });
  for (const [name, source] of Object.entries(resolved.files)) {
    fs.copyFileSync(source, path.join(targetDir, name));
  }
  return resolved;
}

export function requiredFontFilesFor(families: readonly string[]): string[] {
  return fontFilesForFamilies(families);
}

export function missingFontsFor(publicDir: string, families: readonly string[]): string[] {
  return requiredFontFilesFor(families).filter((file) => !fs.existsSync(path.join(publicDir, 'fonts', file)));
}

export { allFontFiles, FONT_FILES };
