# Эталонные кадры Sprint 3.5 (`design-code.v1`/`design-code.v2`)

Назначение: воспроизводимые still-кадры PNG для визуальной проверки и подтверждения
владельцем нормативного дизайн-кода S35-01/S35-18/S35-27/S35-31 по 4 типам шаблонов
Sprint 3.5. Для `quote_card` предусмотрены эталоны `design-code.v2` (F-09/F-12):
4 сцены (hook → quote|list → source/caption одной сценой B → CTA).

Генерация выполняется детерминированной командой из `packages/remotion`; PNG и
`manifest.json` появляются в этом каталоге после её запуска. `README.md` — статическая
инструкция; `manifest.json` формируется скриптом и содержит
`owner_confirmation: "pending"` — подтверждение владельца фиксируется отдельно в рамках
приёмки, а не этим манифестом.

## Состояние и блокер (2026-12-20, S35-27)

- Целевой состав — 24 кадра (21 v1-кадр + 3 v2-эталона `quote_card`).
- Фактически в каталоге — **21 PNG** и `manifest.json` с
  `design_code_version: "design-code.v1"`, `frame_count: 21`: три v2-эталона
  **не сгенерированы**.
- Не сгенерированы: `quote_card-v2-max.png`, `quote_card-v2-list.png`,
  `quote_card-v2-b-zones.png`.
- Точный блокер: `pnpm --filter @reels/remotion run reference-frames` падает с
  `Error: spawn EPERM` на `openBrowser`/`launchChrome` (песочница запрещает
  `child_process.spawn` с pipe/stdout-stderr); ручной запуск Chrome с
  `--remote-debugging-port` также не проходит — Chrome падает с
  `FATAL:mojo...platform_channel.cc:112 Access denied (0x5)`. Код/фикстуры/манифест
  не подменялись; 24-кадровый манифест v2 появится только после реального рендера в
  окружении с разрешёнными Chrome/named pipes.
- Код и фикстуры уже содержат 24 кейса, включая 5-пунктный `v2-list` с висячим
  отступом по ширине маркера (не менее 48 px); `manifest.json` на диске остаётся
  прежним до пересборки.

## Состав (целевой — 24 кадра; фактически — 21 PNG + manifest v1/21)

Для каждого типа: `short`, `max`, `long-word`, `zones`, `alt-style`; дополнительно
`author_intro_memes-author-intro.png` (авторское видео, текст только в верхней/нижней
зонах, центр без текста) и три эталона `design-code.v2` для `quote_card` v6:
`quote_card-v2-max.png` (quote 5–6 строк), `quote_card-v2-list.png` (list-роль,
5 пунктов, нумерация 1.–5., висячий отступ по ширине маркера, не меньше 48 px),
`quote_card-v2-b-zones.png` (source y 250..830 и
caption y 870..1450 в одной сцене B на фото-фоне с подложкой).

| Тип | Короткий | Максимальный | Длинные слова | Safe zones | Alt-style | Доп. |
|---|---|---|---|---|---|---|
| `photo_slideshow` | `photo_slideshow-short.png` | `photo_slideshow-max.png` | `photo_slideshow-long-word.png` | `photo_slideshow-zones.png` | `photo_slideshow-alt-style.png` | — |
| `meme_caption` | `meme_caption-short.png` | `meme_caption-max.png` | `meme_caption-long-word.png` | `meme_caption-zones.png` | `meme_caption-alt-style.png` | — |
| `author_intro_memes` | `author_intro_memes-short.png` | `author_intro_memes-max.png` | `author_intro_memes-long-word.png` | `author_intro_memes-zones.png` | `author_intro_memes-alt-style.png` | `author_intro_memes-author-intro.png` |
| `quote_card` | `quote_card-short.png` | `quote_card-max.png` | `quote_card-long-word.png` | `quote_card-zones.png` | `quote_card-alt-style.png` | цель (не сгенерированы): `quote_card-v2-max.png`, `quote_card-v2-list.png`, `quote_card-v2-b-zones.png` |

Что проверяется:

- `short` — базовый короткий текст (hook, центральная зона, CTA);
- `max` — предельное число строк каждой роли `design-code.v1` (все физические зоны);
- `long-word` — кириллица/`ё`, длинные слова, перенос по пиксельной ширине;
- `zones` — все физические зоны подписаны, видны safe zones и границы контентной области;
- `author-intro` — для `author_intro_memes`: центральная область авторского видео свободна,
  текст только в верхней/нижней зонах;
- `quote_card-zones` — дополнительно проверяет фото-фон и подложку/скрим (остальные
  `quote_card`-кадры — цветной фон).

Манифест на диске сейчас фиксирует `design_code_version: design-code.v1` и 21 кадр;
после пересборки в окружении с Chrome целевой манифест — `design-code.v2` и 24 кадра
(v1-кадры остаются `design-code.v1`). Манифест фиксирует `bundle_version =
composition-bundle.v1`, версию Remotion, canvas 1080×1920 30 fps,
safe zones 250/350/60, контентную область 60/250/960×1320, SHA-256 каждого PNG,
номер кадра, целевую сцену и текстовые слоты (роль, строки, размер шрифта, подложка;
в пересобранном v2-манифесте для `list` — пункты/маркеры и фактический
`hanging_indent_px`).

## F-18/v3 (2026-12-20)

F-18/B2+H2 добавляет отдельный набор `design-code.v3` (12 кадров) в
`docs/reference-frames/sprint-3.5-v3/` (см. его README). Этот каталог и его
`manifest.json` v3-набором не перезаписываются; v3 запускается командой
`reference-frames:v3`. Рендер v3 в этом окружении blocked (`spawn EPERM` esbuild
при сборке бандла и Chrome/named pipes при запуске) — PNG/манифест не
подменялись, v2-gap S35-27 не закрыт.

## Команда запуска

```bash
# Сначала нужен собранный фиксированный бандл композиций:
pnpm --filter @reels/remotion run build
REMOTION_BUNDLE_DIR=/path/to/remotion-bundle \
REMOTION_FONTS_DIR=/path/to/fonts \
  pnpm --filter @reels/remotion run bundle

# Затем эталонные кадры (Chrome Headless Shell и ffmpeg обязательны):
REMOTION_BUNDLE_DIR=/path/to/remotion-bundle \
REMOTION_CHROMIUM_PATH=/path/to/chrome-headless-shell \
FFMPEG_PATH=ffmpeg \
  pnpm --filter @reels/remotion run reference-frames
```

Если `REMOTION_BUNDLE_DIR` не задан, используется `packages/remotion/dist/bundle`.
Если `REMOTION_CHROMIUM_PATH` не задан, скрипт ищет Chrome Headless Shell в
`node_modules/.remotion/chrome-headless-shell`. `REMOTION_FONTS_DIR` опционален:
шрифты `DejaVu Sans`/`Liberation Sans` уже входят в бандл. `REMOTION_DISABLE_SANDBOX=true`
включает `--no-sandbox` только при зафиксированном риске. `FFMPEG_PATH` нужен только для
подготовки синтетических тестовых фото/видео.

Скрипт: `packages/remotion/tests/reference/render-reference-frames.ts`.
Фикстуры: `packages/remotion/tests/support/reference-fixtures.ts`.
Проверки фикстур/манифеста (без Chrome): `pnpm --filter @reels/remotion run test:unit`.

## Детерминизм и ограничения

- Нет `Math.random`, текущего времени, сети и внешних URL в композициях; вход — фикстуры
  и типизированные props, кадр — фиксированный номер.
- Медиа в кадрах — **синтетические тестовые** (цветные фото/мем и 2-секундное авторское
  видео). Они не заменяют проверку реальных фиксированных медиа, лиц и прав владельцем.
- Эталонные кадры не заменяют замер S35-19 (30-секундный ролик/VPS/CI) и не являются
  доказательством всех сценариев S35-01…S35-19.
- Если меняется композиция/фикстура/дизайн-код, кадры нужно сгенерировать повторно;
  вручную PNG не редактируются. При расхождении с ТЗ/`docs/template-design.md` сначала
  исправляется код/фикстура и версия design-code, затем кадры и подтверждение владельца.
