# fix-21: новый job по шаблону без storyboard_mode=llm_tools — отказ на создании

Статус: правка по прогону MR-16 (шаг 2); решение владельца 2026-12-20; сценарии/ТЗ
уточнены и находятся на повторном согласовании (`согласовано: нет`). Возврат после
исправления — старший; код до повторного блока `Сценарии: согласованы` и OK старшего
не меняется.

Дата: 2026-12-20.

Основание: `learn/final-project/protocol.md` раздел «Media-RAG (ADR-025,
storyboard.v3) — локальный независимый прогон MR-01…20» (MR-16, дефект MR-16);
решение владельца 2026-12-20 («новый job по старому шаблону без storyboard_mode —
явная ошибка; старые job живут и не переписываются»); `learn/final-project/tz-media-rag.md`
v1.1 (§1.2, §1.6, §5.1, §5.6, §6, §7.2, AC-MR-04, AC-MR-15, AC-MR-21);
`learn/final-project/scenarios-media-rag.md` v1.1 (MR-16 шаг 2, MR-18 шаги 3–4);
`amendments/2026-12-20-media-rag-adr-025-new-job-old-template.md`.

## Что не так по протоколу

- Новый job по старому S3.5-шаблону `SEED_TEMPLATE_IDS.quote_card` (v8, без
  `storyboard_mode`) через `POST /v1/jobs` возвращает **202**; job создаётся,
  `storyboard_engine` не выставляется, дальше работает старый путь/backend-mapping
  (`.tmp/mr2-tester-old-template-check.log`). Новый job по seed-шаблону с
  `storyboard_mode="llm_tools"` корректно получает `storyboard_engine=llm_tools`.
- Это противоречит MR-16 шаг 2 и провалу «новый job молча использует старый
  backend-mapping/фиксированные медиа»; по уточнению владельца новый job по старому
  шаблону должен быть ошибкой, а не старым путём.
- Причина в создании job: `apps/api/src/jobs/jobs.service.ts`, `prepareNewJob` —
  проверка допускает активную старую версию, если у неё есть 4-типовая `composition`
  (условие `!templateSpec.composition && !mediaStoryboard`), и не требует
  `storyboard_mode="llm_tools"` для нового job. Валидатор storyboard/рендера это не
  ловит, потому что job успевает уйти в старый pipeline.
- Старые job при этом не переписываются; проблема только у вновь создаваемых job.

## Что меняем в поведении

- Валидировать шаблон при создании нового job (до вставки job): версия должна иметь
  `storyboard_mode="llm_tools"`. Активный шаблон, но версия без этого поля (включая
  старые S3.5-шаблоны) → `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED` (422). Не заменять на
  `TEMPLATE_INCOMPATIBLE` и не оставлять старый путь как fallback.
- Версия с `storyboard_mode="llm_tools"`, но неполной/невалидной схемой (media-слоты,
  `duration_range`, `audio_policy`) → `TEMPLATE_INVALID` (422). Archived — по
  действующему `TEMPLATE_INCOMPATIBLE`.
- Проверка должна применяться ко всем путям создания нового job:
  `POST /v1/jobs`, подтверждение pending `jobs.create`/`jobs.revise`,
  `jobs.revise` с `parent_job_id` (общий `prepareNewJob`). Старый parent job не
  меняется.
- Ошибка — в API-коде до создания job: запись job, job-снимок, событие `job.created`
  и outbox не создаются; job не получает статус `queued`/`failed`; backend-mapping не
  запускается; другого шаблона/версии/движка молча не выбирает. Ответ — общий формат
  ошибки с `code`/`message`/`trace_id`, HTTP 422.
- Старые пути уже созданных job (`select-script`, `storyboard.v2`, render/preview/
  approve/export) не трогать: старые job продолжают работать. Старые версии/шаблоны не
  конвертировать и не архивировать автоматически; seed/историю не переписывать.
- Тесты: добавить отказ для активного старого шаблона (`quote_card` v8 без
  `storyboard_mode`) на `POST /v1/jobs`, confirm pending `jobs.create`/`jobs.revise`,
  `jobs.revise` с `parent_job_id`: 422, код, job не создан, `job.created`/ассеты не
  появились. Сохранить/подтвердить успешное создание по `llm_tools`-шаблону
  (`storyboard_engine=llm_tools`), `TEMPLATE_INVALID` для неполного `llm_tools`,
  `TEMPLATE_INCOMPATIBLE` для archived, и регрессию старых job. Существующие тесты,
  создающие новый job по старым шаблонам, перевести на `llm_tools`-шаблоны в части
  нового job, не ослабляя проверки и не удаляя проверки старых job.

## Критерий

- `POST /v1/jobs` по активной старой версии без `storyboard_mode="llm_tools"` → 422
  `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`; job/снимок/`job.created` отсутствуют;
  backend-mapping не запускался (по событиям/коду и `GET /v1/jobs/{id}` — job не
  найден).
- То же для confirm pending `jobs.create`/`jobs.revise` и `jobs.revise` с
  `parent_job_id`: отказ, новый job не создан, parent не изменён.
- Новый job по активному `llm_tools`-шаблону по-прежнему создаётся (202) и получает
  `storyboard_engine=llm_tools`; старый job продолжает открываться/подтверждаться/
  рендериться по старым правилам, storyboard.v2/снимок не переписан.
- Неполный `llm_tools`-шаблон → `TEMPLATE_INVALID`; archived → `TEMPLATE_INCOMPATIBLE`.
- Unit/integration зелёные; `media-rag`, `jobs-create`, `jobs-revise-parent`,
  `s35-seed-legacy`, `s35-template-versions`, `s35-v2-pipeline` и полный набор API не
  сломаны; seed не переписан.

## Какие сценарии перепроверить

- **MR-16** (все шаги; шаг 2 — отказ по старой версии, шаг 3 — старые job живы,
  шаг 4 — старые версии/seed не переписаны, шаг 5 — новый job не использует
  фиксированные медиа). В отчёте — `POST /v1/jobs` по старому `quote_card` v8: 422,
  код, job не создан; по `llm_tools` — 202.
- **MR-18** (история S1–S3/S3.5, старые job/черновики/preview/approve/export/render,
  шаг 3 — новый job только по `llm_tools`-шаблону, шаг 4 — старые шаблоны не удалены
  и не используются новым путём).
- **Регрессия старых job:** открыть/подтвердить/отрендерить ранее созданный старый
  job; `storyboard.v2`/снимок/статусы не изменились; старые шаблоны/`template_media`/
  `music_tracks` на месте.
- **MR-04** (новый путь по `llm_tools`): job создаётся, storyboard.v3/tool-loop,
  backend-mapping не вызывается.

## Не входит

Автоматическая архивация/конвертация старых шаблонов; переписывание старых job,
снимков, `storyboard.v2`/`render-manifest.v1/v2`; изменение allowlist 12/4 инструментов,
поиска, storyboard.v3/рендера нового пути; откат D-1.1=A/D-1.2=A; новые продуктовые
решения; `STATE.md`/`handoff.md`; код, seed и контракты аналитиком не меняются.
