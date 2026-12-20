# @reels/remotion — Sprint 3.5

Фиксированные Remotion-композиции и worker-движок рендера.

- 4 композиции: `photo_slideshow`, `meme_caption`, `author_intro_memes`, `quote_card`.
  Одна композиция на тип; экземпляр шаблона — только `RenderManifest v2` → типизированные
  props (`buildCompositionProps`). Модель/пользователь не передают код, CSS, URL, пути,
  команды, фильтры или медиа.
- Remotion id (регистрация/`selectComposition`): `photo-slideshow`, `meme-caption`,
  `author-intro-memes`, `quote-card` (Remotion не допускает `_`); `composition_type` в
  манифесте остаётся с подчёркиваниями и маппится на id в `src/composition-id.ts`.
- Props/раскладка: `src/props.ts` (проверки manifest/медиа/текста, зоны `design-code.v1`/`v2`,
  тайминги сцен), `src/layout.ts` (переходы/сегменты медиа/Ken Burns — чистые функции).
- Бандл собирается в образе worker: `packages/remotion/dist/bundle` (или `REMOTION_BUNDLE_DIR`).
  В `public/fonts` попадают `DejaVu Sans` и `Liberation Sans` (Regular/Bold) с кириллицей.
- Worker-путь: `src/engine/render.ts` → `renderRemotionVideo` (экспорт пакета).
  Бандл копируется в рабочий каталог, медиа — в `public/media`, шрифты — в `public/fonts`;
  Chrome Headless Shell задаётся `REMOTION_CHROMIUM_PATH`; рантайм ничего не скачивает.
  Выход: H.264, 1080×1920, 30 fps, видеодорожка без аудио. Parallel encoding Remotion
  отключён (`disallowParallelEncoding`), hardware acceleration — `disable`, color space —
  `default`; при ошибке ffmpeg в сообщение сохраняется хвост stderr (до 4000 символов).

## Сборка и проверка

```bash
pnpm --filter @reels/remotion run typecheck
pnpm --filter @reels/remotion run build
pnpm --filter @reels/remotion run test:unit
# сборка фиксированного бандла (в образе worker):
REMOTION_BUNDLE_DIR=/app/remotion-bundle \
REMOTION_FONTS_DIR=/usr/share/fonts/truetype \
  pnpm --filter @reels/remotion run bundle
# реальный короткий рендер 4 типов + ffprobe (нужны бандл/браузер/ffmpeg):
REMOTION_BUNDLE_DIR=... REMOTION_CHROMIUM_PATH=... \
FFMPEG_PATH=ffmpeg FFPROBE_PATH=ffprobe \
  pnpm --filter @reels/remotion run test:render
# эталонные still-кадры PNG для 4 типов (S35-01/S35-18) в docs/reference-frames/sprint-3.5:
REMOTION_BUNDLE_DIR=... REMOTION_CHROMIUM_PATH=... FFMPEG_PATH=ffmpeg \
  pnpm --filter @reels/remotion run reference-frames
```

Эталонные кадры: `docs/reference-frames/sprint-3.5/` (README и `manifest.json`).
Код/фикстуры содержат 24 кейса, включая 3 эталона `design-code.v2`; на диске
фактически 21 PNG и manifest `design-code.v1` — v2-кадры требуют пересборки в
окружении с Chrome (в текущей песочнице `spawn EPERM`/mojo `Access denied`), см.
README каталога. Манифест фиксирует `composition-bundle.v1`, safe zones, SHA-256 PNG
и `owner_confirmation: pending`.
Фикстуры и команда — `tests/support/reference-fixtures.ts`, `tests/reference/render-reference-frames.ts`.

`REMOTION_BUNDLER=rspack` — необязательный build-time переключатель для сред, где внешний
esbuild-процесс недоступен (штатный путь — webpack из `@remotion/bundler`).

## Runtime env (имена — TZ §11)

- `REMOTION_BUNDLE_DIR` — каталог собранного бандла (`index.html`, `bundle-info.json`, `public/fonts`).
- `REMOTION_CHROMIUM_PATH` — файл Chrome Headless Shell; без него рендер завершается ошибкой.
- `REMOTION_FONTS_DIR` — необязательный каталог локальных шрифтов; если задан, шрифты копируются
  в копию бандла (иначе используются шрифты, зашитые в бандл при сборке).
- `REMOTION_CONCURRENCY` — внутренняя concurrency Remotion (по умолчанию 1).
- `REMOTION_DISABLE_SANDBOX=true` — добавляет `--no-sandbox` (по умолчанию false; только с
  зафиксированным риском в ADR/runbook).

Таймаут/retry/lease/heartbeat/очистка/ffprobe/музыка/приватный S3 — в
`apps/api/src/media/render.service.ts` (v2 → Remotion, v1 → ffmpeg).
