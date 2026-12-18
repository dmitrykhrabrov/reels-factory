# Эталонные кадры Sprint 3.5 (`design-code.v1`)

Назначение: воспроизводимые still-кадры PNG для визуальной проверки и подтверждения
владельцем нормативного дизайн-кода S35-01/S35-18 по 4 типам шаблонов Sprint 3.5.

Генерация выполняется детерминированной командой из `packages/remotion`; PNG и
`manifest.json` появляются в этом каталоге после её запуска. `README.md` — статическая
инструкция; `manifest.json` формируется скриптом и содержит
`owner_confirmation: "pending"` — подтверждение владельца фиксируется отдельно в рамках
приёмки, а не этим манифестом.

## Состав (21 кадр)

Для каждого типа: `short`, `max`, `long-word`, `zones`, `alt-style`; дополнительно
`author_intro_memes-author-intro.png` (авторское видео, текст только в верхней/нижней
зонах, центр без текста).

| Тип | Короткий | Максимальный | Длинные слова | Safe zones | Alt-style | Доп. |
|---|---|---|---|---|---|---|
| `photo_slideshow` | `photo_slideshow-short.png` | `photo_slideshow-max.png` | `photo_slideshow-long-word.png` | `photo_slideshow-zones.png` | `photo_slideshow-alt-style.png` | — |
| `meme_caption` | `meme_caption-short.png` | `meme_caption-max.png` | `meme_caption-long-word.png` | `meme_caption-zones.png` | `meme_caption-alt-style.png` | — |
| `author_intro_memes` | `author_intro_memes-short.png` | `author_intro_memes-max.png` | `author_intro_memes-long-word.png` | `author_intro_memes-zones.png` | `author_intro_memes-alt-style.png` | `author_intro_memes-author-intro.png` |
| `quote_card` | `quote_card-short.png` | `quote_card-max.png` | `quote_card-long-word.png` | `quote_card-zones.png` | `quote_card-alt-style.png` | — |

Что проверяется:

- `short` — базовый короткий текст (hook, центральная зона, CTA);
- `max` — предельное число строк каждой роли `design-code.v1` (все физические зоны);
- `long-word` — кириллица/`ё`, длинные слова, перенос по пиксельной ширине;
- `zones` — все физические зоны подписаны, видны safe zones и границы контентной области;
- `author-intro` — для `author_intro_memes`: центральная область авторского видео свободна,
  текст только в верхней/нижней зонах;
- `quote_card-zones` — дополнительно проверяет фото-фон и подложку/скрим (остальные
  `quote_card`-кадры — цветной фон).

Манифест фиксирует `design_code_version = design-code.v1`,
`bundle_version = composition-bundle.v1`, версию Remotion, canvas 1080×1920 30 fps,
safe zones 250/350/60, контентную область 60/250/960×1320, SHA-256 каждого PNG,
номер кадра, целевую сцену и текстовые слоты (роль, строки, размер шрифта, подложка).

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
