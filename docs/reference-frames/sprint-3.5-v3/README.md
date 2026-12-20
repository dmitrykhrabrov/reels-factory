# Эталонные кадры F-18 (`design-code.v3`)

Назначение: воспроизводимые still-кадры PNG для проверки `design-code.v3` (F-18/B2+H2)
по всем 4 активным типам и `quote_micro`: hook 3 строки/60, main 6 строк/120,
quote 6 строк/120, safe zones 250/350/60.

Каталог `docs/reference-frames/sprint-3.5/` (v1/v2-эталоны) и его `manifest.json`
этим набором **не перезаписываются**. Для v3 используется отдельный каталог и
отдельный `manifest.json`; набор запускается командой `reference-frames:v3`.

## Состояние (2026-12-20, dev F-18)

- Целевой состав — 12 v3-кадров: `photo_slideshow-v3-max`, `photo_slideshow-v3-zones`,
  `meme_caption-v3-max`, `meme_caption-v3-zones`, `author_intro_memes-v3-max`,
  `author_intro_memes-v3-zones`, `author_intro_memes-v3-author-intro`,
  `quote_card-v3-max`, `quote_card-v3-zones`, `quote_card-v3-list`,
  `quote_card-v3-b-zones`, `quote_micro-v3-max`.
- Фактически в каталоге — **0 PNG и нет manifest.json**: рендер заблокирован
  окружением. `pnpm --filter @reels/remotion run reference-frames:v3` в
  dev-окружении 2026-12-20 падает на проверке бандла: существующий локальный
  `packages/remotion/dist/bundle/bundle-info.json` не содержит `design-code.v3`;
  пересборка бандла (`pnpm --filter @reels/remotion run bundle`) падает с
  `Error: spawn EPERM` (esbuild service), а запуск Chrome/Remotion — с
  `spawn EPERM`/named pipes (та же причина, что у S35-27).
- Код/фикстуры/манифест не подменялись макетом: PNG и `manifest.json` появятся
  только после реальной сборки бандла и запуска Remotion/Chrome в разрешённом
  окружении. Ручное изменение `bundle-info.json`/манифеста запрещено.
- `v1/v2`-кадры и `docs/reference-frames/sprint-3.5/manifest.json` не менялись;
  недостающие v2-кадры S35-27 этим набором не закрываются.

## Состав и проверки

| Тип | Max | Zones | Доп. |
|---|---|---|---|
| `photo_slideshow` | `photo_slideshow-v3-max.png` | `photo_slideshow-v3-zones.png` | — |
| `meme_caption` | `meme_caption-v3-max.png` | `meme_caption-v3-zones.png` | — |
| `author_intro_memes` | `author_intro_memes-v3-max.png` | `author_intro_memes-v3-zones.png` | `author_intro_memes-v3-author-intro.png` |
| `quote_card` | `quote_card-v3-max.png` | `quote_card-v3-zones.png` | `quote_card-v3-list.png`, `quote_card-v3-b-zones.png` |
| `quote_micro` | `quote_micro-v3-max.png` | — | — |

Max-тексты: hook 60 символов/3 строки, main 120/6 строк, quote 120/6 строк.
Проверяются `layoutText`, safe zones, отсутствие обрезки, шрифт не ниже lower bound
(72/48/42 по ролям), `hangingIndentPx` list ≥48 px по ширине маркера.

## Команда

```bash
# Собрать бандл (как для обычных эталонов), затем:
REMOTION_BUNDLE_DIR=/path/to/remotion-bundle \
REMOTION_CHROMIUM_PATH=/path/to/chrome-headless-shell \
FFMPEG_PATH=ffmpeg \
  pnpm --filter @reels/remotion run reference-frames:v3
```

Набор выбирается флагом `--v3` (или `REFERENCE_FRAMES_SET=v3`). Legacy-набор
`pnpm --filter @reels/remotion run reference-frames` по-прежнему формирует 24
v1/v2-кадра в `sprint-3.5` и не включает v3. `manifest.json` v3 фиксирует
`design_code_version: "design-code.v3"` и версию дизайн-кода каждого кадра.

Без Chrome unit-проверки фикстур/манифеста выполняются командой
`pnpm --filter @reels/remotion run test:unit`.
