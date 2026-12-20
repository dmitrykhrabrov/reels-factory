import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bundle } from '@remotion/bundler';
import { DESIGN_CODE_VERSIONS, DESIGN_CODE_V3_VERSION, RENDERER_BUNDLE_VERSION } from '@reels/contracts';
import { allFontFiles } from '../fonts';
import { resolveFontFiles } from '../engine/fonts';

/**
 * Сборка фиксированного бандла 4 композиций для образа worker.
 * Запускается на этапе сборки образа (не в рантайме): `pnpm --filter @reels/remotion bundle`.
 *  - entry: собранный dist/index.js;
 *  - шрифты с кириллицей копируются в public/fonts из REMOTION_FONTS_DIR или
 *    системных каталогов; отсутствие любого шрифта allowlist — ошибка сборки;
 *  - REMOTION_BUNDLE_DIR задаёт каталог результата (по умолчанию dist/bundle).
 * Браузер в рантайме не скачивается; версия бандла/дизайн-кода пишется в bundle-info.json.
 */
async function main(): Promise<void> {
  const packageRoot = path.resolve(__dirname, '..', '..');
  const entryPoint = path.join(__dirname, '..', 'index.js');
  if (!fs.existsSync(entryPoint)) {
    throw new Error(`Нет собранного entry point ${entryPoint}; сначала выполните build`);
  }
  const target = path.resolve(process.env.REMOTION_BUNDLE_DIR || path.join(packageRoot, 'dist', 'bundle'));
  const cwd = process.cwd();
  const root = path.parse(target).root;
  if (target === root || target === packageRoot || target === cwd || target.length < root.length + 3) {
    throw new Error(`Небезопасный REMOTION_BUNDLE_DIR=${target}`);
  }
  const fontsDir = process.env.REMOTION_FONTS_DIR && process.env.REMOTION_FONTS_DIR.trim().length > 0
    ? process.env.REMOTION_FONTS_DIR
    : undefined;
  const resolvedFonts = resolveFontFiles(fontsDir);
  const missingFonts = allFontFiles().filter((file) => !resolvedFonts.files[file]);
  if (missingFonts.length > 0) {
    throw new Error(
      `Для бандла не найдены шрифты с кириллицей: ${missingFonts.join(', ')}. Установите шрифты в образ или задайте REMOTION_FONTS_DIR`,
    );
  }

  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-remotion-fonts-'));
  try {
    const fontsStaging = path.join(staging, 'fonts');
    fs.mkdirSync(fontsStaging, { recursive: true });
    for (const [name, source] of Object.entries(resolvedFonts.files)) {
      fs.copyFileSync(source, path.join(fontsStaging, name));
    }

    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });

    let lastLogged = -1;
    // По умолчанию — штатный webpack из @remotion/bundler. Rspack (builtin SWC)
    // входит в тот же @remotion/bundler и нужен только там, где внешний
    // esbuild-процесс недоступен (изолированная dev-среда); требует Node 20.19+.
    const useRspack = process.env.REMOTION_BUNDLER === 'rspack';
    await bundle({
      entryPoint,
      outDir: target,
      publicDir: staging,
      rootDir: packageRoot,
      ...(useRspack ? { rspack: true } : {}),
      onProgress: (progress: number) => {
        // Remotion передаёт прогресс в процентах 0..100.
        const step = Math.floor(progress / 20);
        if (step !== lastLogged) {
          lastLogged = step;
          console.log(`remotion bundle: ${Math.round(progress)}%`);
        }
      },
    });

    const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const info = {
      schema_version: 'remotion-bundle.v1',
      version: RENDERER_BUNDLE_VERSION,
      design_code_version: DESIGN_CODE_V3_VERSION,
      design_code_versions: [...DESIGN_CODE_VERSIONS],
      remotion_version: packageJson.dependencies?.remotion ?? null,
      chrome_mode: 'headless-shell',
      fonts: allFontFiles(),
    };
    fs.writeFileSync(path.join(target, 'bundle-info.json'), `${JSON.stringify(info, null, 2)}\n`, 'utf8');
    if (!fs.existsSync(path.join(target, 'index.html'))) {
      throw new Error('Бандл собран без index.html');
    }
    console.log(
      `remotion bundle: ${target} (${RENDERER_BUNDLE_VERSION}, ${DESIGN_CODE_VERSIONS.join('|')})`,
    );
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
