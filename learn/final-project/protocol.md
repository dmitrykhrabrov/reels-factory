# Протокол независимого тестирования Sprint 1 (Day 31)

Тестировщик: независимый субагент-тестировщик.
Дата: 2026-12-16.
Проверено состояние репозитория: `HEAD` `23c2a46` плюс незакоммиченные изменения
рабочего дерева (на момент начала прогона — 13 modified, 2 untracked; `git status`
приведён в дефекте D2).
Окружение: Windows; системный Node v20.16.0 не использован; проверки выполнены
Node v20.19.6 и pnpm 9.15.0 из `.tools/`; временный embedded PostgreSQL 17 на
порту 55433; API и worker запущены отдельными процессами на `127.0.0.1:3100` с
`LLM_PROVIDER=fake`, тестовая БД `reels_api_tester`; production/.env не читались.
VPS, GitHub Actions/GHCR, Android SDK/устройство и реальный AI-ключ недоступны.

## Сводка

- Статические проверки: root `typecheck` — pass (форсированный прогон),
  root `lint` — pass (форсированный прогон), `apps/api build` — pass,
  `contract:check` — pass. Root `build` не подтверждён: Vite/esbuild падает с
  `spawn EPERM` в среде исполнения (см. «Что не проверено»).
- Backend-тесты: unit 25/25 pass; integration 11/11 pass; обязательный
  `worker-redelivery` 1/1 pass. Все три набора запущены прямым запуском
  скомпилированных тестов, потому что `node --test` в этом Windows-окружении
  падает с `spawn EPERM`.
- Клиент API (`@reels/api-client`): прямой прогон тестов — **3/5, 2 теста
  падают**; сгенерированный клиент не передаёт `Idempotency-Key`. Реальный
  `client.login()` получил `415 VALIDATION_ERROR`. Это дефект D1, блокирующий
  web/mobile сценарии и CI.
- Реальный API-прогон (72 проверки) — pass: login, `/v1/me`, read-only профиль,
  4 активных шаблона, `POST /v1/jobs` 202, polling, идемпотентный replay,
  409, `select-idea`, `succeeded`, script/storyboard, owner-only events/metrics,
  health live/ready с `APP_COMMIT_SHA`, ошибки с `trace_id`, worker heartbeat.
- Seed: один профиль «Психология»; 4 активных шаблона; 4 активных версии
  промптов (system/invariants/profile/design_code); 2 пользователя (owner/author);
  пароли — Argon2id; повторные migrate/seed идемпотентны (`usersCreated` 2 → 0).
- Границы Sprint 1: в OpenAPI только 12 ожидаемых маршрутов; нет `register`,
  RAG/assistant/tools/approve/review/draft/export, S3/MinIO; в БД только
  Sprint-1 таблицы; второго профиля и переключателя нет; в коде нет RAG/tools/
  видео/рендера (встречаются только отрицательные комментарии, `render: null`
  в метриках и enum `visual_kind: author_video` в контракте storyboard; видео
  при этом не создаётся).
- Секреты: в рабочем дереве и истории `main` (2 коммита) высокоточные шаблоны
  секретов не найдены; отслеживаются только `.env.example` и
  `infra/.env.example`; `.env` отсутствует. Пароли/ключи в отчёт не выводились.
- Live-часть (VPS, деплой, reboot, bootstrap, APK, реальный AI) не выполнялась:
  нет доступов/стенда. Она отмечена как blocked, а не pass.

Итог по сценариям: **3 pass, 5 failed, 7 blocked**.

## Сценарии

| ID | Сценарий | Статус | Доказательство / команда |
|---|---|---|---|
| S1-01 | Логин и профиль в вебе | failed | API-часть pass: реальный login 200, `/v1/me`, профиль, 4 шаблона, 401 на неверный пароль с `trace_id`; seed — один профиль. Но web использует `createApiClient`, а реальный `client.login()` вернул `415 VALIDATION_ERROR` (`trace_id` `e8ba656d-2021-49b9-9d0e-039fbcec8706`); `packages/api-client/tests/client.test.mjs` — 2 fail. Vite-сборка локально не выполнена. |
| S1-02 | Роли, один профиль и запрет лишнего доступа | pass | Реальный API: без токена `GET /v1/jobs` → 401 с `trace_id`; author → 403 на `/v1/admin/metrics` и `/v1/jobs/{id}/events`; owner → 200; `POST /v1/register` → 404 в конверте с `trace_id`; `profile_id` в теле → 400; OpenAPI не содержит регистрации/правки промптов; профиль один; роль `admin` отсутствует. Интеграционный тест `api.test` pass. |
| S1-03 | Промпт → идеи в вебе | failed | API-часть pass: `POST /v1/jobs` 202 за 77 мс; job `850a37c1-f55d-493e-a8d8-96cace00692c`, trace `81c97734-2a7b-44c3-93e5-033b84d96075`; polling до `awaiting_selection`; 1–3 идеи с полными полями; replay 202; конфликт 409; снимок job совпадает с payload. Но web не может выполнить логин/запросы из-за D1; клиентский тест `createJob` падает (нет `Idempotency-Key`). |
| S1-04 | Выбор идеи → сценарий и раскадровка в вебе | failed | API-часть pass: `select-idea` 202, тот же trace, `succeeded`, script по `scene_count` = 4 и сумме длительностей ≤ 25 с, storyboard привязан к шаблону, все обязательные слоты заполнены; повтор выбора 202 без новой работы; новый ключ → 409 `JOB_STATE_CONFLICT`; тот же ключ с другой идеей → 409 `IDEMPOTENCY_CONFLICT`; одна `job_selections`. Но web-клиент теряет `Idempotency-Key` (D1), клиентский тест `selectIdea` падает. |
| S1-05 | Очередь, статусы и идемпотентность | pass | Реальный API: два job (A и B), оба 202; список, фильтр по статусу, курсор/пагинация; replay A с тем же ключом → тот же `job_id`/`trace_id` и текущий статус; изменённый payload → 409 `IDEMPOTENCY_CONFLICT`; событие/статусы видны. Дополнительный job B: `f36cef33-da44-4c2d-860d-f99d2eb8bdfe`. `worker-redelivery` прямым запуском — 1/1 pass; тест рестарта worker с job в `processing` — pass. Штатная команда `pnpm test:worker-redelivery` в этом окружении падает только на `spawn EPERM` (см. ограничения). |
| S1-06 | Ошибки AI, валидация, таймаут, бюджет | failed | API/fake-режимы pass: integration `errors.test` 8/8 — `transient_provider_error` (retry, стоимость обеих попыток), `provider_error` → `AI_PROVIDER_ERROR` + `fallback.manual`, `invalid_json` → `AI_INVALID_OUTPUT`, `invariant_violation`, `timeout` → `AI_TIMEOUT`, бюджет job/суток → `BUDGET_EXCEEDED` с `scope=job|daily`, выбор в `failed` → 409; HTTP-валидация 400; job не остаётся в `processing`. UI-часть сценария не проверена: web не может войти и выполнить job из-за D1; Vite-сборка локально недоступна. |
| S1-07 | Trace, события, стоимость и метрики | pass | Owner events 200, author 403; все события несут один trace `81c97734-2a7b-44c3-93e5-033b84d96075`; есть `job.created`, `job.enqueued`, `job.started`, `stage.started`, `ai.request`, `ai.response`, `validation.result`, `job.status_changed`, `idea.selected`, `job.succeeded`; ровно один `idea.selected` и один `succeeded`. `ai_exchanges` содержит полные prompt/raw_response (4 записи, длины prompt 5605–7260, response 539–929; содержимое не выводилось). API-события не содержат сырой промпт. Логи API/worker: `traceId` есть, Authorization/JWT/пароль/тело запроса не логируются. Owner metrics 200: `runs=2`, `succeeded=1`, `completion_rate=0.5`, `error_rate=0`, `cost.usd=0.00048`; `success_rate`, `acceptance_rate`, `rework`, `per_generated`, `per_accepted`, `latency.render` — `null`; latency `n=1`; cost per succeeded = total. |
| S1-08 | Тот же запрос из Android; сравнение с web | blocked | APK/Android-устройство/Android SDK отсутствуют; Android-сценарий не запускался. Дополнительно D1 ломает логин и запросы в мобильном клиенте (тот же `@reels/api-client`). |
| S1-09 | Монорепа, общий контракт и CI | failed | Структура монорепы, OpenAPI 3.1, сгенерированный клиент, drift-check по `openapi.json`/`types.gen.ts`, отсутствие Redis проходят. Но прямой прогон `packages/api-client/tests/client.test.mjs` — 3/5, падают `createJob` и `selectIdea` из-за отсутствующего `Idempotency-Key`; этот тест входит в `pnpm test`, то есть CI в текущем виде не может быть зелёным. Фактический GitHub run недоступен. Рабочее дерево грязное (D2): часть нужных для CI/APK файлов не закоммичена. |
| S1-10 | Автодеплой push → VPS, повторный деплой | blocked | VPS/SSH/домен/GitHub Actions/GHCR недоступны; workflow и runbook проверены только статически. Реальный push/деплой/TLS/smoke не выполнялись. |
| S1-11 | Перезапуск VPS и восстановление | blocked | Нет VPS/root-доступа для reboot. Локально проверен только рестарт worker с job в `processing` (integration pass); reboot VPS и восстановление очереди на стенде не проверялись. |
| S1-12 | Подъём с нуля одной командой | blocked | Нет чистого VPS/Docker-стенда. Локально на чистой БД `db:migrate` и `db:seed` выполнены дважды: без дублей, 1 профиль, 4 шаблона, 2 пользователя; повторный seed `usersCreated=0`. Реальная команда compose/TLS/health на VPS не проверялась. |
| S1-13 | APK в CI и установка | blocked | Нет GitHub Actions/артефакта APK, нет Android SDK/Gradle/adb/устройства. Expo prebuild и Gradle-сборка не выполнялись; APK не скачивался и не устанавливался. Дополнительно D1 сломает вход в собранном приложении. |
| S1-14 | Секреты вне репозитория и артефактов | blocked | Локальная часть pass: `.env` отсутствует, отслеживаются только `.env.example`/`infra/.env.example`; высокоточные шаблоны секретов (private key, AWS/GitHub/OpenAI-подобные, JWT-подобные, URL с паролем) не найдены в рабочем дереве и истории; AI-ключей нет в web/mobile. VPS, CI-логи, web-бандл и APK недоступны; их секрет-скан не выполнялся. Значения секретов не печатались. |
| S1-15 | Демо, видеозапись и отчёт Sprint 1 | blocked | Демо-видео и публичный стенд отсутствуют; S1-10…S1-13 не выполнены; реальный AI-провайдер не проверялся. Данный `protocol.md` подготовлен, но видеозапись демо и финальная приёмка не проводились. |

## Дефекты

### D1 (critical): сгенерированный API-клиент теряет заголовки запросов

Файл: `packages/api-client/src/index.ts`, строки 123–129 (обёртка `fetch`).

Причина: `openapi-fetch` вызывает переданный `fetch` с `Request` в `input` и
`init === undefined`. Обёртка строит заголовки только из `init?.headers`, затем
передаёт в `fetchImpl` `{ ...init, headers }`; заголовки исходного `Request`,
включая `Content-Type` и `Idempotency-Key`, теряются. Остаётся только
`Authorization`, который обёртка добавляет сама.

Следствия:
- `client.login()` → HTTP 415 `VALIDATION_ERROR` (нет `Content-Type`);
- `client.createJob()` теряет `Content-Type` и `Idempotency-Key`; реальный
  запрос отклонён 415 `VALIDATION_ERROR`, job не создан (при переданном
  `Content-Type` отсутствие ключа дало бы 400);
- `client.selectIdea()` не передаёт `Idempotency-Key`;
- web (`apps/web/src/lib/api.ts`) и mobile (`apps/mobile/src/api.ts`) используют
  этот же клиент, поэтому login и все генерации/job-действия из UI не работают.

Доказательства:
- `node packages/api-client/tests/client.test.mjs` (после `tsc`): 5 тестов,
  3 pass, 2 fail. Падения: `createJob` — ожидался `Idempotency-Key` `idem-1`,
  получен `null`; `selectIdea` — ожидался `idem-2`, получен `null`.
- Реальный HTTP к поднятому API: `createApiClient({ baseUrl: 'http://127.0.0.1:3100' })`,
  `client.login({ email: 'author@example.org', password: '...' })` →
  `415 VALIDATION_ERROR`, trace `e8ba656d-2021-49b9-9d0e-039fbcec8706`.
- Реальный `client.createJob(...)` с полученным валидным JWT: `415
  VALIDATION_ERROR`, trace `7ebf2ba1-2b8c-40ef-874e-cb95f1994eef`; число job
  осталось 2, новый job не создан.
- Тест контрактного fixture через `client.getJob` (без тела) проходит, что
  подтверждает: дело не в контракте, а в обёртке и заголовках.

Ожидаемое исправление: сохранять заголовки `Request` (`input instanceof Request`)
при merged headers и передавать собранный `Request` в `fetchImpl`; после
исправления перегенерировать/пересобрать клиент и прогнать
`packages/api-client/tests/client.test.mjs` и CI `pnpm test`.

### D2 (high): пакет проверен в грязном рабочем дереве; часть изменений не в git

`git status --short` на момент начала тестирования:

```
 M .github/workflows/android-apk.yml
 M README.md
 M apps/mobile/README.md
 M apps/mobile/src/format.ts
 M apps/mobile/src/screens/JobScreen.tsx
 M apps/web/README.md
 M apps/web/src/components/JobScreen.tsx
 M apps/web/src/lib/format.ts
 M docs/runbook.md
 M infra/RUNBOOK.md
 M learn/final-project/STATE.md
 M learn/final-project/devops.md
 M learn/final-project/handoff.md
?? apps/mobile/.gitignore
?? apps/mobile/metro.config.js
```

Последствия: проверенное рабочее дерево не совпадает с `HEAD`; CI/деплой из
`HEAD` не увидят эти правки. В частности, `apps/mobile/metro.config.js` и
`.github/workflows/android-apk.yml` не закоммичены, хотя workflow/README
требуют Metro-конфиг и проверяют его. `STATE.md`/`handoff.md` также изменены
(их не менял тестировщик; на момент ревью они уже были dirty). Нужно закоммитить
согласованный пакет и повторить CI-прогон; иначе нельзя утверждать, что CI/APK
собираются из зафиксированной версии.

### D3 (процессное, не дефект кода): отчёт о причине падения Vite неточен

В `handoff.md` и `STATE.md` падение root `build`/Vite объясняется Node 20.16.
Повторный прогон на Node v20.19.6 (bundled) в этой среде всё равно даёт
`spawn EPERM` на загрузке `vite.config.ts` через esbuild. Воспроизвести
сборку web в песочнице не удалось; это environment-blocked, а не доказанная
несовместимость только с Node 20.16. В CI на Linux Node 20 latest сборка может
проходить, но фактический run недоступен.

## Что не проверено

- VPS: деплой push→VPS, TLS/Caddy, GHCR, повторный деплой, reboot с job в
  `processing`, подъём с нуля одной командой — нет VPS/SSH/домена/GitHub.
- GitHub Actions/GHCR: фактические CI-run, зелёность jobs, артефакты, логи,
  защищённые Environment-секреты — нет доступа/remote.
- Android: Expo prebuild, Gradle release/debug-signed release, APK-артефакт,
  SHA-256, установка и запуск без Metro, production API URL — нет Android
  SDK/Gradle/adb/устройства и APK.
- Реальный AI-провайдер DeepSeek и реальный ключ: не проверялись; все AI-прогоны
  выполнены на fake-LLM.
- Браузерный UI и скриншоты S1-01/S1-03/S1-04/S1-06/S1-08: Vite-сборка локально
  блокирована `spawn EPERM`, а сгенерированный клиент сломан (D1).
- Полный prompt/response через root-only VPS-процедуру runbook: проверено
  только локальное защищённое хранилище `ai_exchanges`; содержимое не выводилось.
- Секрет-скан VPS, CI-логов, web-бандла и APK: недоступны; выполнен только
  локальный скан репозитория/истории.

## Ограничения среды (не pass)

- `node --test` в Windows-окружении падает с `spawn EPERM` (исполнитель
  тестов не может создать дочерний процесс). Поэтому unit/integration/
  worker-redelivery проверены прямым запуском скомпилированных файлов:
  `node apps/api/dist-test/tests/unit/all.test.js` — 25/25;
  `node apps/api/dist-test/tests/integration/all.test.js` — 11/11;
  `node apps/api/dist-test/tests/integration/worker-redelivery.test.js` — 1/1.
  Штатные команды `pnpm test:unit`, `pnpm test:integration`,
  `pnpm test:worker-redelivery` при этом завершаются `spawn EPERM` до
  выполнения тестов. Это ограничение песочницы, а не доказанный дефект кода;
  в CI на Linux ожидается обычный запуск, но фактический CI не проверялся.
- Root `build`: API собирается, web Vite не проверен из-за того же ограничения
  (esbuild spawn EPERM). Root typecheck/lint и API build — pass.
- Android SDK/Gradle/adb отсутствуют; Expo prebuild/APK не выполнялись.

## Вердикт

**failed.**

Причина: подтверждённый локальный дефект D1 в общем `@reels/api-client` ломает
вход и идемпотентные job-действия из web и mobile, а тесты клиента, входящие в
CI, падают 2/5. Пакет нельзя принять даже до учёта environment-blocked live-
сценариев. После исправления D1 и фиксации рабочего дерева (D2) нужен повторный
прогон api-client тестов, root `build`/CI и затем live-приёмка на VPS с
APK, реальным AI-ключом и GitHub Actions. Live-часть сейчас честно blocked, а не
passed.

```
ИТОГ: 3 pass / 5 failed / 7 blocked из 15
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: исправить D1 и закоммитить рабочее дерево; затем повторный прогон
БЛОК: VPS/GitHub/Android SDK/реальный AI-ключ для S1-08, S1-10…S1-15
```
