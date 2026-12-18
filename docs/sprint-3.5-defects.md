# Sprint 3.5 (Remotion/визуал) — дефекты B35-08

Дата: 2026-12-18; дополнено 2026-12-19 (D-13/D-14/D-15). Роль: разработчик (`dev`).
Источник: локальный прогон тестировщика (`learn/final-project/protocol.md`, раздел
Sprint 3.5, «Дефекты и замечания», «Что не проверено»), текущее рабочее дерево,
локальные unit/integration-прогоны разработчика. `.env` не читался и не печатался;
TZ, сценарии, review, requirements, scope, AGENTS, ADR, frontend, Docker/CI и
`docs/template-design.md` мной в этом заходе не изменялись (изменения DevOps/продукта,
уже присутствующие в рабочем дереве, отмечены в таблице). Критерии приёмки и сценарии
не переписывались.

Приоритеты: **P0** — блокирует happy path S3/визуал/безопасность; **P1** — блокирует
приёмку или эксплуатацию; **P2** — данные/документация/демо; **P3** — backlog.
Статусы: **исправлен** — исправление в коде и подтверждено локальным тестом;
**исправлен в дереве** — изменение есть, но независимая live/CI-проверка ещё не
выполнена; **открыт** — дефект/недостающий артефакт остаётся; **blocked** — среда или
данные не позволяют проверить.

## 1. Приоритизированный список

| ID | Приор. | Дефект | Шаги воспроизведения | След/доказательство | Статус |
|---|---|---|---|---|---|
| D-01 | P0 | **B35-01: обрезка/выход текста за кадр в рендере.** В v1 ffmpeg-пути текст рисовался одним `drawtext` с `fontsize=64`, без переноса по пиксельной ширине; длинная строка и длинные слова выходили за кадр/обрезались. | 1) Создать legacy-шаблон v1 (категория `quote`/`meme`), job и render с длинным текстом (кириллица, длинное слово, несколько строк). 2) До фикса: `renderFiles` использует `drawtext` `fontsize=64` и `y=(h-text_h)/2`; строка не переносится, край кадра обрезается. 3) После фикса: тот же сценарий — текст разбит на строки, размер уменьшен в пределах design-code, файл `ready`, ярких пикселей вне safe zones нет. | `learn/final-project/protocol.md`, «Дефекты и замечания», п.1; `apps/api/src/media/legacy-text-layout.ts:45,83`; `apps/api/src/media/render.service.ts:443-462,476-481`; unit `apps/api/tests/unit/s35-legacy-text-layout.test.ts`; integration `apps/api/tests/integration/s35-legacy-v1-text.test.ts` (реальный ffmpeg-рендер + проверка кадра вне `CONTENT_AREA`); unit 122/122, integration 58/58. | **исправлен** (локально; живой Remotion/Chrome — blocked) |
| D-02 | P0 | **B35-01: `safe_zones` не использовались в v1-рендере.** Манифест v1 хранил `safe_zones`, но ffmpeg-путь центрировал текст по всему кадру. | 1) Взять v1-манифест с `safe_zones: 250/350/60`. 2) До фикса: `drawtext` `y=(h-text_h)/2`, `x=(w-text_w)/2` — текст игнорирует контентную область. 3) После фикса: текст и подложка размещаются в зоне роли design-code (`quote`/`main`), размер/интерлиньяж/подложка — из `design-code.v1`; проверка кадра: вне `x 60..1020, y 250..1570` нет светлых пикселей. | `apps/api/src/media/legacy-text-layout.ts:45-71`; `apps/api/src/media/render.service.ts:443-462`; `apps/api/src/media/render-manifest.ts:115-128`; integration `apps/api/tests/integration/s35-legacy-v1-text.test.ts:126-166`; unit `apps/api/tests/unit/s35-design-code.test.ts`. | **исправлен** (локально) |
| D-03 | P0 | **B35-05: отсутствие медиа шаблонов в рендере.** До S3.5 сцена v1 строилась только как цветной фон + `drawtext`; фото/видео/мемы/авторское видео в рендер не входили. | 1) Создать шаблон с медиа-сценами (фото/мем/author_video), версия с `composition`/`media`. 2) Проверить, что `RenderManifest v2` содержит сцены/медиа/checksum/`mute=true` и worker загружает медиа из приватного S3 с проверкой SHA-256. 3) До S3.5: медиа-полей/таблицы/потока нет — рендер только цвет+текст. | `apps/api/drizzle/0006_sprint35_template_media.sql`; `apps/api/src/media/composition.ts`; `apps/api/src/media/render-manifest.ts` (v2); `apps/api/src/media/render.service.ts` (`renderFilesV2`); integration `s35-template-media`, `s35-remotion-pipeline`, `s35-template-versions`; unit `s35-composition`. | **исправлен в коде** (локальные тесты; реальные owner-медиа/приватный S3 и реальный Remotion — blocked) |
| D-04 | P1 | **B35-01: не было явной ошибки `TEXT_OVERFLOW` до рендера для legacy v1; старый v1-манифест не проверялся.** Молчаливая обрезка была возможна и для нового, и для ранее созданного манифеста. | 1) Собрать v1-манифест с текстом, не помещающимся даже на минимальном шрифте. 2) До фикса: manifest собирался без layout-проверки; worker рисовал `drawtext` без переноса. 3) После фикса: новый v1-манифест отклоняется 422 `TEXT_OVERFLOW` до draft/очереди; уже созданный v1-манифест с невместимым текстом в worker переходит в `failed`/`TEXT_OVERFLOW`, файл не становится `ready`. | `apps/api/src/media/render-manifest.ts:115-128`; `apps/api/src/media/drafts.service.ts:521-534`; worker-проверка `apps/api/src/media/render.service.ts:443-462`; unit `s35-legacy-text-layout.test.ts` (build→`TEXT_OVERFLOW`); integration `s35-legacy-v1-text.test.ts` (старый манифест → `failed TEXT_OVERFLOW`). | **исправлен** (локально) |
| D-05 | P1 | **B35-08: отсутствовал приоритизированный список дефектов с шагами/следами.** В `backlog.md` было только описание задачи. | Открыть `learn/final-project/backlog.md` §3 и `docs/sprint-3.5-defects.md`: до этого захода файла со списком/шагами не было; тестировщик зафиксировал это в S35-15. | Настоящий файл; `learn/final-project/protocol.md`, S35-15; `learn/final-project/backlog.md` §3.3. | **исправлен** (документ добавлен) |
| D-06 | P1 | **B35-02/18: `docs/template-design.md` не был синхронизирован с `design-code.v1`;** нет подтверждения владельца и эталонных кадров/эталонных фикстур по 4 типам. | 1) Сверить `docs/template-design.md` с TZ §2: safe zones, шкала, лимиты, контраст, подложки, слоты, переходы, 4 типа. 2) Проверить подтверждение владельца и эталонные кадры. 3) Продукт синхронизировал текст 18:48; подтверждение владельца и эталонные кадры остаются открытыми. | `docs/template-design.md:3-4,43+` (актуально `design-code.v1`); `learn/final-project/handoff.md` — запись 18:48; `protocol.md`, S35-01/S35-18; `docs/template-design.md:328-329` (подтверждение не получено). | **исправлен в дереве** (синхронизация текста); подтверждение владельца/эталоны — **открыт/blocked** |
| D-07 | P1 | **B35-18: README/runbook/`.env.example` не описывали Remotion/Chromium/бандл/шрифты/ресурсы.** | 1) Открыть `README.md`, `docs/runbook.md`, `infra/RUNBOOK.md`, `.env.example`. 2) До обновления: нет разделов/имён `REMOTION_*`/`TEMPLATE_MEDIA_*`. 3) По текущему дереву разделы и env-имена добавлены DevOps. | `README.md:61-108`; `docs/runbook.md:687+`; `infra/RUNBOOK.md:1133+`; `.env.example:190-203`; `learn/final-project/protocol.md`, п.4. | **исправлен в дереве** (DevOps); независимый live/CI-прогон в этом заходе не выполнялся |
| D-08 | P1 | **B35-10/19: образ worker и CI не собирали Remotion-бандл/Chrome/шрифты; не было замера 30-с ролика и решения по `mem_limit`/render-worker.** | 1) Проверить `infra/Dockerfile.api` и `.github/workflows/ci-cd.yml`: бандл, Chrome Headless Shell, шрифты, `REMOTION_*`, короткий `test:render`, проверка образа. 2) По текущему дереву шаги/проверки добавлены; реальная сборка образа/CI/замер 30-с на VPS не выполнялись (Docker/VPS в среде нет). | `infra/Dockerfile.api:68-113,141-142`; `.github/workflows/ci-cd.yml:174-194,392-406`; `docs/runbook.md:687+`; `protocol.md` S35-10/S35-19. | **исправлен в дереве** (DevOps); реальная сборка/CI/замер — **blocked** |
| D-09 | P1 | **Данные владельца: нет активных шаблонов 3 из 4 типов, фиксированных медиа и 10–20 треков.** В seed/БД активны только `quote_card`; `template_media=0`, `music_tracks=0`. | 1) После bootstrap/seed запросить каталог/`template_media`/`music_tracks`. 2) Активные `photo_slideshow`, `meme_caption`, `author_intro_memes` и медиа с подтверждёнными правами отсутствуют. | `protocol.md`, «Дефекты и замечания», п.6; seed/БД — по протоколу тестировщика; S35-06/S35-07/S35-10. | **открыт/blocked** (данные владельца; требование не ослаблено) |
| D-10 | P1 | **Нет подтверждения владельца `design-code.v1`/эталонных кадров и нового короткого demo Sprint 3.5.** | 1) Открыть `docs/template-design.md` §«Открытые вопросы». 2) Проверить demo-файл/ссылку Sprint 3.5 в отчёте. 3) Подтверждения и demo на 2026-12-18 нет. | `docs/template-design.md:328-329`; `protocol.md`, S35-01/S35-17/S35-18; `learn/final-project/handoff.md` 18:48. | **открыт/blocked** (продукт/приёмка) |
| D-11 | P2 | **Реальный Remotion `test:render` в песочнице тестировщика падает на `spawn EPERM` (Chrome).** Это ограничение среды, а не подтверждённый дефект кода; вне песочницы зафиксирован проход диспетчера, но независимым прогоном tester он не является. | 1) Запустить `pnpm --filter @reels/remotion test:render` в песочнице. 2) Получить `RemotionRenderError`/`spawn EPERM`. 3) Повторить в среде с доступным Chrome; в этом заходе реальный Remotion-рендер не проверялся. | `protocol.md`, «Реальный Remotion-рендер», п.7; `learn/final-project/handoff.md` 18:44 (диспетчерский проход вне sandbox). | **blocked** (среда) |
| D-12 | P0 | **Эталонные max-кадры 4 типов: текст выходит за правую границу контентной области/кадра.** На `photo_slideshow-max.png`, `meme_caption-max.png`, `author_intro_memes-max.png`, `quote_card-max.png` строка «уважает границы кадра» при 72 px выходила за 960 px/кадр. Причина — приближённые `charAdvanceRatio`/`FONT_METRICS` design-code.v1 занижали фактическую ширину DejaVu Sans Bold (расчёт ~892 px, фактические ~1018 px); Chrome/шрифт ни при чём. | 1) Сгенерировать `reference-frames` и открыть 4 max-кадра; сравнить строку с `CONTENT_AREA` (x 60..1020). 2) До фикса: `measureTextWidthPx` даёт ~892 px при 72 px, перенос/автоуменьшение не срабатывают. 3) После фикса: `measureTextWidthPx` использует реальные advance-таблицы DejaVu Sans/Liberation Sans (regular/bold) с консервативным запасом 1.03; `layoutText` переносит/уменьшает и возвращает `TEXT_OVERFLOW` при невместимости без обрезки. 4) `SceneRenderer` дополнительно не даёт строке выйти за зону (pre-wrap fallback, не silent clipping). 5) Эталонные max/long-word фикстуры согласованы с реальной шириной; критерии, лимиты и maxLines не ослаблены. | `packages/contracts/src/design-code.ts` (`measureTextWidthPx`, `layoutText`), `packages/contracts/src/font-advance.ts`; `packages/remotion/src/compositions/SceneRenderer.tsx`; `packages/remotion/tests/support/reference-fixtures.ts`; `packages/remotion/tests/support/true-type-metrics.ts`; `packages/remotion/tests/unit/text-width.test.ts` (21 эталон, реальные TTF-ширины, без Chrome); `apps/api/tests/unit/s35-design-code.test.ts`; API unit 122/122, remotion unit 30/30. | **исправлен** (локально, unit/реальные TTF-ширины; реальные PNG эталонов перегенерирует диспетчер) |

## 2. Проверки разработчика (2026-12-18)

Окружение: Windows/PowerShell; Node 20.19.6 и pnpm 9.15.0 из `.tools/`; PostgreSQL
`127.0.0.1:55442`, БД `reels_tester`; ffmpeg/ffprobe 9.0.2; `.env` не читался.

- `pnpm --filter @reels/api test:unit` — **122/122 pass, 0 fail, 0 skipped**.
  Добавлены 6 unit-тестов legacy v1: роль/зона, длинный текст/кириллица/длинное слово,
  перенос длинного слова, `TEXT_OVERFLOW` без обрезки, drawtext-параметры, проверка
  `buildRenderManifest` без изменения v1-схемы; D-12: реальные метрики DejaVu Sans Bold
  и `TEXT_OVERFLOW` вместо обрезки.
- `pnpm --filter @reels/api test:integration` с
  `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_tester` — **58/58 pass,
  0 fail, 0 skipped**. Добавлен тест `S35-01 legacy v1`: реальный ffmpeg-рендер длинного
  v1-текста, проверка кадра вне `CONTENT_AREA`, неизменность старого манифеста,
  `failed/TEXT_OVERFLOW` для ранее созданного манифеста с невместимым текстом.
- `pnpm --filter @reels/api typecheck` — pass; `build` — pass; `lint` — pass.
- D-12 (локально, без Chrome): `npm --prefix packages/remotion run test:unit` —
  **30/30 pass**, включая `text-width.test.ts` (фактические TTF-ширины DejaVu Sans
  Bold/Regular и Liberation Sans Bold/Regular для всех 21 эталонных фикстур,
  проверка выхода за `CONTENT_AREA` и `TEXT_OVERFLOW`); `npm --prefix packages/remotion
  run typecheck`/`lint` — pass; `npm --prefix packages/contracts run
  typecheck`/`lint`/`build` — pass; `npm --prefix apps/api run test:unit` —
  122/122; `npm --prefix apps/api run test:integration` — 58/58; API
  `typecheck`/`build`/`lint` — pass. Реальные PNG эталонов после D-12
  перегенерирует диспетчер (Chrome/реальный рендер в этом заходе не запускался).
- S1–S3-регрессия в integration сохранена (включая `s1-regression`, assistant/RAG/
  pending/threads, S3 media/render-failure/monitoring/observer, `contract-drift`).

### 2.1 Завершение D-13/D-14/D-15 (2026-12-19)

Окружение: Node 20.19.6 (`.tools/node20`), pnpm 9.15.0 (`.tools`), PostgreSQL
`127.0.0.1:55442`/`reels_tester`; `.env` не читался; commit/push не выполнялись.

- API unit — **128/128 pass, 0 fail, 0 skipped**; API integration — **58/58 pass,
  0 fail, 0 skipped** (добавлен `s35-d13-d14-d15.test.ts`; legacy v1 integration
  test исключён из S3.5-прогона, `s3-media-flow`/`s3-render-failure` переведены на
  4-типовый `quote_card`/Remotion-путь).
- Новый интеграционный тест проверяет: активный профильный промпт v2 и пустой
  `profiles.cta` после штатного seed; storyboard 4 типов строится из замороженной
  композиции (тайминги 2/3/4/5, фон/медиа из шаблона, без legacy-меток); модель
  возвращает только `slots`; CTA-запрет и переполнение дают retry с обратной
  связью, а после исчерпания — `failed` без draft/раскадровки; шаблон/версия
  фиксируются в job и смена на рендере отклоняется (`TEMPLATE_INCOMPATIBLE`).
- Убран fallback `requestedId ?? job.templateId`; `resolveTemplate` берёт
  шаблон/версию только из job; активный legacy-шаблон вне 4 типов теперь
  отклоняется на `POST /v1/jobs` (`TEMPLATE_INCOMPATIBLE`). D-13: `pixelCap`/
  `effectiveLimit` (`min(maxChars, pixelCap)`), отказ `TEMPLATE_INVALID` при
  `maxChars > pixelCap`, промпт без жёстких 80/60, финальный `TEXT_OVERFLOW`
  сохранён. D-14: CTA пишет модель, профиль без фиксированной фразы, словоформы
  проверяются в idea/script/storyboard/CTA, seed поднимает активный профильный
  промпт v2. D-15: storyboard.v2, backend собирает сцены/тайминги/фон/медиа, UI
  показывает шаблон, idea/script — текстовые. `design-code.v1`/safe zones и
  S1–S3-документы не менялись.
- API typecheck/build/lint, root `typecheck`/`lint`, web typecheck/lint — pass.
  `web build` (Vite/esbuild) в этой сессии остановлен sandbox-ошибкой
  `spawn EPERM` на загрузке `vite.config.ts`; это ограничение среды, не ошибка
  TypeScript. Реальная перегенерация эталонных PNG (`reference-frames`) также
  недоступна: Chrome `spawn EPERM`; `docs/reference-frames/sprint-3.5/manifest.json`
  обновлён из новых fixtures (CTA без запрещённых словоформ), PNG требуют
  перегенерации в среде с Chrome; `owner_confirmation` остаётся `pending`.
- Live/VPS/CI, реальный Remotion/Chrome, owner-данные, 30-с замер и demo —
  **blocked/не проверялись**.

## 3. Ограничения и что не проверено

- Реальный Remotion-рендер 4 типов, Chrome Headless Shell, образ worker, приватный
  S3/MinIO, owner-медиа с правами, live UI/браузер, VPS/Compose, CI, замер 30-с ролика,
  старый APK/устройство, owner-подтверждение и demo — **blocked** (см. `protocol.md`).
- В этом заходе не выполнялись deploy/commit/push, не менялись TZ, сценарии, критерии
  приёмки, миграции, контракты, frontend, Docker/CI и `.env`.
- Layout v1 намеренно вычисляется при рендере и не записывается в манифест: старые
  v1-манифесты остаются читаемыми и не переписываются; v2/Remotion-путь не затронут.
  Для новых v1-манифестов добавлена предварительная проверка до очереди.

## 4. Live-проверка владельца (2026-12-18 21:29)

Источник: production `c837b8a`, job `2b0b331d-25b1-4398-978a-677864c794ba`,
trace `61d01103-3904-4b9f-a92b-db05c7325944`, шаблон `quote_micro` vv3
(id `00000000-0000-4000-8000-000000000102`), рендер-trace
`61f1e332-a616-48c1-9edb-0fa24422b973`. Job не дошёл до видео; live happy path
не пройден.

| ID | Приор. | Дефект | Шаги воспроизведения | След/доказательство | Статус |
|---|---|---|---|---|---|
| D-13 | P0 | **Hook не помещается в зону при валидном maxChars.** Сгенерированный hook «Менять родителей — не ваша работа. Выбирать, как с ними общаться, — ваша.» — 73 символа, слот `hook_text`/промпт допускают 80; зона hook — 2 строки, минимум 72px. На подтверждении рендера — `TEXT_OVERFLOW`, сцена 1. Это корректная защита от обрезки, но генерация/лимит не согласованы с пиксельной ёмкостью. | 1) Создать job по шаблону `quote_micro` vv3. 2) Выбрать идею с hook 73 символа. 3) Подтвердить раскадровку/рендер. 4) Получить `TEXT_OVERFLOW`; видео не создано. | Job/trace выше; `apps/api/src/seed/seed-data.ts` (maxChars 13/35/25/20), `packages/contracts/src/text-capacity.ts` (pixelCap/effectiveLimit), `apps/api/src/media/composition.ts` и `template-spec.ts` (`TEMPLATE_INVALID` при maxChars > pixelCap), `apps/api/src/ai/prompt-composer.ts` (эффективный лимит, без жёстких 80/60), `apps/api/tests/unit/s35-composition.test.ts`, `apps/api/tests/unit/s35-seed-policy.test.ts`, `apps/api/tests/integration/s35-d13-d14-d15.test.ts`. | **исправлен** (локально: API unit 128/128, integration 58/58; live/CI и реальный Chrome не проверялись) |
| D-14 | P1 | **Старая CTA-фраза не удалена.** В ideas/scenario/слоте `cta` остаётся «Сохраните видео и поделитесь с тем, кому это нужно.». Решение пользователя «убираем» было зафиксировано в backlog, но не внесено в seed-профиль/промпт и production-данные. CTA-слот/design-code при этом не удалялись. | 1) Открыть job-детали: CTA в идеях, сценарии и слоте. 2) Сверить с решением пользователя. 3) В исходниках: `SEED_PROFILE.cta` и профильный промпт всё ещё содержат фразу. | Job/trace выше; `apps/api/src/seed/seed-data.ts` (профиль `cta=''`, профильный промпт v2, штатный seed обновляет профиль и вставляет новую активную версию), `packages/contracts/src/cta-policy.ts` (словоформы), `apps/api/src/ai/validation.ts` (idea/script/storyboard/CTA), `apps/api/tests/integration/s35-d13-d14-d15.test.ts`; `docs/reference-frames/sprint-3.5/manifest.json` обновлён, PNG-кадры требуют перегенерации. | **исправлен в дереве** (seed/профиль/промпт/фикстуры/манифест; API unit 128/128, integration 58/58; эталонные PNG требуют перегенерации в среде с Chrome — `spawn EPERM`; live/CI не проверялись) |
| D-15 | P1 | **Раскадровка job расходится с фиксированным шаблоном.** Для `quote_micro` vv3 (цветной фон, 5/5/5с) job показывает визуал «сток»/«видео автора» и сцены 4/7/4с. Модель/UI продолжают выводить legacy visual/timing; S3.5 требует фиксированные медиа/тайминги и «модель пишет только текстовые слоты». | 1) Создать job по `quote_micro` vv3. 2) Открыть раскадровку: сцены 4/7/4с, визуал «сток» и «видео автора». 3) Сравнить с версией шаблона v3 (`composition`: цветной фон, 3 сцены по 5с, media=[]). | Job/trace выше; `apps/api/src/media/storyboard.ts` (сцены/тайминги/фон/медиа из композиции), `packages/contracts/src/schemas/storyboard.v2.schema.json` (только слоты), `apps/api/src/ai/validation.ts` + `apps/api/src/jobs/job.pipeline.ts` (storyboard.v2/retry), `apps/api/src/media/drafts.service.ts` (шаблон/версия из job), `apps/web/src/components/JobScreen.tsx` (раскадровка из шаблона, idea/script без visual/timing), `apps/api/tests/integration/s35-d13-d14-d15.test.ts`, `apps/api/tests/integration/s35-template-versions.test.ts`. | **исправлен** (локально: API unit 128/128, integration 58/58; live/CI и Web build не проверялись; Web build заблокирован sandbox `spawn EPERM`) |

## 5. Перенос в backlog

Открытые пункты D-06 (подтверждение владельца/эталонные кадры), D-09 (данные
владельца), D-10 (demo/подтверждение), D-11 (среда Remotion) и незавершённые live/CI/
VPS-проверки вынесены в `learn/final-project/backlog.md` §3.3. Блокирующие визуальные
дефекты B35-01 и D-12 исправлены локально; реальные PNG эталонов после D-12
перегенерирует диспетчер. Happy path S3 на реальном сервисе остаётся предметом
независимого прогона/приёмки, а не подменяется локальным тестом.
