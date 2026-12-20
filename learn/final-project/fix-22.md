# fix-22: s35-legacy-v1-text — устаревший тест; правка продуктового кода не требуется

Дата: 2026-12-20.

Статус: разбор внепланового провала по прогону fix-21. Это не запрос правки
продуктового кода; правка нужна только тестовая. `senior` для продуктового кода не
требуется, новых требований/сценариев нет.

Основание: `learn/final-project/protocol.md`, раздел «Повторный прогон fix-21»
(наблюдение «Дополнительный внеплановый тест `s35-legacy-v1-text`»); `fix-21.md`;
`scenarios-media-rag.md` MR-16/MR-18; `tz-media-rag.md` §6, §7.2; `tz-sprint-3.5.md`
AC-S35-01 (и AC-S35-02/09/13); `scenarios-sprint-3.5.md` S35-01; `docs/architecture.md`
§24; `apps/api/tests/integration/s35-legacy-v1-text.test.ts`; `apps/api/tests/support/harness.ts`
(`createLegacyJob`); `apps/api/tests/support/media-fixtures.ts` (`activeTemplateInput`);
код: `jobs.service.ts` (`prepareNewJob`), `job.pipeline.ts` (`processSelection`),
`validation.ts` (`validateSlotSet`), `storyboard.ts` (`buildStoryboard`),
`template-spec.ts` (`checkTemplateCompatibility`).

## Вердикт

1. **Это не регрессия fix-21.** fix-21 добавляет только отказ нового job по версии без
   `storyboard_mode="llm_tools"` в `prepareNewJob`
   (`apps/api/src/jobs/jobs.service.ts:186–198`). Тест переведён на `createLegacyJob`
   (`harness.ts:448–541`), который вставляет job напрямую через
   `insertJobInTransaction`, минуя `prepareNewJob`. Падение происходит позже, на
   script-этапе, и вызвано тем, что тестовый шаблон — старый не-4-типовой шаблон без
   `composition` и без `storyboard_mode`. Такой путь не поддерживается с D-15
   (commit `e212987`), ещё до media-RAG/fix-21; на `HEAD` до fix-21 тест падал ещё
   раньше — `createJob` возвращал 422 `TEMPLATE_INCOMPATIBLE` на создании, потому что
   `prepareNewJob` уже требовал `composition_type` и `composition`. С D-15 файл удалён
   из `all.test.ts` и не участвует в штатных прогонах.
2. **Нужна только правка теста.** Продуктовый код не менять; требований и сценариев не
   менять. Основная рекомендация — удалить устаревший файл теста (это тестовая правка,
   не продуктовое поведение). Если команда хочет сохранить историческую проверку
   отрисовки `render-manifest.v1`, допускается переписать тест как фикстуру **уже
   существующего** старого job/draft: вставить job/draft-версию с v1-манифестом
   напрямую и проверять только render/preview/overflow, без создания нового job через
   текущий pipeline. Новый job по старому шаблону не создавать.
3. **На S35-01/AC-S35-* и старые job не влияет.**
   - AC-S35-01 прямо говорит: «Для Remotion/4 типов; legacy v1/ffmpeg не требуется»
     (`tz-sprint-3.5.md:1101–1109`); S35-01 в предусловиях и шаге 5 также запрещает
     отдельную legacy v1/ffmpeg-проверку (`scenarios-sprint-3.5.md:209–234`).
     AC-S35-02/09/13 и MVP-правило дополнительно снимают требование обратной
     совместимости legacy v1/v2 и старых job-снимков.
   - fix-21 не меняет старые job, их снимки, `storyboard.v2`, `render-manifest.v1/v2`,
     render/preview/approve/export. Проверенные в fix-21 старые job (`s35-v2-pipeline`
     и др.) проходят: там старый job на 4-типовом шаблоне с `composition`.
   - Упавший job — **новый** job, вставленный тестовым helper-ом по старому
     шаблону, а не старый job из истории. Его провал на script-этапе не доказывает
     регрессию старых job.
4. **Решение.** Идём по рекомендации: продуктовый код не правим, вопрос пользователю
   не выносим; разработчику — только тестовая правка (удаление устаревшего теста или
   его переписывание как прямой фикстуры уже созданного старого job/draft). Повторный
   прогон сценариев fix-21 не требуется; в отчёт/протокол достаточно зафиксировать,
   что `s35-legacy-v1-text` — устаревший внеплановый тест вне `all.test.ts` и вне
   сценариев/AC.

## Причина падения (цепочка)

- `s35-legacy-v1-text.test.ts:65–76` создаёт шаблон через `POST /v1/templates` с
  `activeTemplateInput()` (3 сцены, `slots` — один длинный текстовый слот), без
  `composition_type`, `composition`, `storyboard_mode`, `scenes`.
  `templates.service.ts:323–352` сохраняет именно такой `TemplateSpec`; композиция
  автоматически не добавляется.
- `s35-legacy-v1-text.test.ts:80` создаёт job через `createLegacyJob` — вставка минует
  `prepareNewJob` и новую проверку fix-21.
- `job.pipeline.ts:607–687` на выборе идеи запускает script-этап
  (`validateScriptVariantsOutput` → `validateScriptVariantsContent`).
- `validation.ts:428–446` проверяет слоты через `validateSlotSet(template, null, spec, …)`;
  `validation.ts:310–318` строит раскадровку `buildStoryboard(template, null, spec, slots)`.
- `storyboard.ts:36–45`: у шаблона нет `composition`, нет `storyboard_mode="llm_tools"` и
  media-сцен, поэтому вызывается `buildFromScript(template, script=null, …)`;
  `storyboard.ts:134` берёт `script?.scenes ?? []` → 0 сцен.
- `template-spec.ts:433–438` (`checkTemplateCompatibility`) видит
  `storyboard.scenes.length (0) != spec.sceneCount (3)` и возвращает
  `TEMPLATE_INCOMPATIBLE: число сцен раскадровки (0) не равно sceneCount шаблона (3)`.
  Script-этап завершается `AI_INVALID_OUTPUT`, job — `failed`; затем
  `POST /v1/jobs/{id}/render` отвечает 409 `DRAFT_NOT_READY`, на чём тест и падает
  (`.tmp/fix21-tester-s35-legacy-v1-text.log`).
- Это поведение существовало и до fix-21: с D-15 script.v2 не содержит сцен, а
  `buildStoryboard` для не-4-типового шаблона без `composition` не может собрать сцены
  без `script.v1`. Тест проверял legacy v1-путь, который после D-15 выведен из
  требований.

## Что делать (задача разработчику, только тест)

1. **Основной вариант:** удалить `apps/api/tests/integration/s35-legacy-v1-text.test.ts`
   как устаревший. Файл не входит в `all.test.ts` с D-15 и противоречит AC-S35-01 и
   сценарию S35-01 (legacy v1/ffmpeg не требуется). Продуктовый код, seed, миграции,
   контракты не менять.
2. **Допустимый вариант, если сохранять историческую регрессию v1-рендера:** переписать
   тест так, чтобы он не создавал новый job через pipeline. Подготовить уже
   существующий старый job/draft (в т.ч. строку job и `draft_versions` с
   `render-manifest.v1`), затем проверять только `RenderService`/render/preview и
   `TEXT_OVERFLOW`, как сейчас проверяется overflow-часть. Не использовать
   `POST /v1/jobs`, `createJob` и `createLegacyJob` с прохождением script/storyboard.
   Шаблон/версия для такого job могут быть старыми, но job не должен проходить текущий
   этап генерации сценария.
3. Не добавлять тест в `all.test.ts`; не ослаблять и не удалять проверки fix-21
   (`fix21-old-template-job`, `media-rag`, `jobs-create`, `jobs-revise-parent`,
   `s35-seed-legacy`, `s35-template-versions`, `s35-v2-pipeline`); не менять
   `prepareNewJob`, `validation.ts`, `storyboard.ts`; не возвращать старый путь для
   новых job по старым шаблонам.

## Критерий

- `s35-legacy-v1-text` не является красным тестом в CI: файл удалён либо переписан как
  прямой фикстурный тест уже созданного старого job/draft, без создания нового job по
  старому шаблону.
- `apps/api` unit/integration, включая `all.test.ts` и целевые тесты fix-21, зелёные;
  новое поведение fix-21 не меняется.
- В отчёте зафиксировано: падение `s35-legacy-v1-text` — следствие устаревшего
  legacy-теста (D-15), а не регрессия fix-21; старые job/AC-S35-* не затронуты.

## Какие сценарии перепроверить

- В рамках fix-21 — ничего дополнительно: MR-16, MR-18, MR-04 и регрессия старых job
  уже пройдены; их поведение этой тестовой правкой не меняется.
- Если тест переписан: достаточно прогнать его отдельно и убедиться, что он проверяет
  только v1-render уже созданного job/draft и не создаёт новый job.

## Не входит

Возврат legacy v1/v2-шаблонов в каталог новых job; разрешение новым job по старым
шаблонам; изменение `prepareNewJob`, script/storyboard-валидации, seed, миграций,
контрактов; переписывание истории S1–S3/S3.5 и старых job; `STATE.md`/`handoff.md`;
`protocol.md`; `scenarios-media-rag.md`/`tz-media-rag.md` (правка требований не
требуется).

## Возврат

```
СТАТУС: dev (только тестовая правка; senior/пользователь не требуются)
ФАЙЛЫ: learn/final-project/fix-22.md
ВОПРОС: нет
```
