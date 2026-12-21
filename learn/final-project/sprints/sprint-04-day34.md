# Sprint 4 (Day 34) — «Надёжность и стоимость под нагрузкой»

Дата: 2026-12-21
Статус: план; ТЗ/сценарии — `learn/final-project/tz-day34.md`,
`learn/final-project/scenarios-day34.md` (v1.0; `согласовано: да` — гейт закрыт
диспетчером по делегированию владельца 2026-12-21 01:55); требования —
`requirements.md` §16; архитектура — `docs/architecture.md` §25; отчёт —
`learn/final-project/day34-report.md` (создают тестировщик/разработчик).
Основание: `backlog.md` §1 (задание Day 34), решения владельца 2026-12-21
(`deepseek-v4-pro` + `deepseek-flash` под одним ключом DeepSeek; цены с
официальной страницы DeepSeek; нагрузка и краткое отключение модели на
production 5–10 мин с возвратом; формат 5–7 мин + код), `sprint-03.5.md`
(оценка Day 34 — 10–14 ч, Q-B6), `tz-sprint-03.md` (границы).
S1–S3 и S3.5 критерии/ТЗ/сценарии/статусы не переписываются; история сохраняется.
Day 35 (Sprint 5) не входит и не начинается.

## 1. Цель

Взять метрики Day 33 и привести сервис в рабочее состояние под нагрузкой:
сократить стоимость (кэш, промпт, дешёвая модель, замер до/после), ограничить
расход (лимит на пользователя, дневной бюджет, понятное поведение при
исчерпании), пережить отказы (недоступная/ошибающаяся модель, зависание и
повтор, очередь при одновременных запросах, внятный ответ), проверить под
нагрузкой и сравнить с Днём 33. Результат: сервис с кэшем, лимитами и обработкой
отказов + `day34-report.md` + видео 5–7 мин + код.

## 2. Границы

### 2.1 Входит

- Роутинг основной/дешёвой модели (`deepseek-v4-pro`/`deepseek-flash`, один ключ,
  без OpenRouter/доп. провайдеров), цены pro/flash по env, фактическая модель в
  job/событиях/метриках.
- Кэш ответов повторяющихся AI-запросов в PostgreSQL (миграция `0014`, таблица
  `ai_response_cache`; без Redis), TTL/лимит записей, `ai.cache.hit` с cost 0,
  hit/miss-метрики; fake-режим не ломается.
- Аудит/сокращение промпта (`prompt-composer`), сохранение ограничений:
  валидации, CTA-бан, `maxChars`/`layoutText`, JSON-схемы, порядок слоёв.
- Лимит AI-запросов на пользователя (`RATE_LIMIT_AI_PER_MIN` → 429
  `RATE_LIMITED` + `Retry-After`); дневной бюджет (`AI_DAILY_BUDGET_USD` → 429
  `BUDGET_EXCEEDED` до создания job с временем сброса); сообщения в UI.
- Отказы: `AI_PROVIDER_ERROR`, `AI_TIMEOUT`/`ASSISTANT_TIMEOUT`/`STORYBOARD_TIMEOUT`
  с повтором; `AI_QUEUE_WAIT_TIMEOUT_MS` → `AI_QUEUE_TIMEOUT` + событие
  `ai.queue_timeout`; семафор `AI_CONCURRENCY` для LLM-вызовов API; внятный ответ
  вместо пустоты.
- Метрики Prometheus (модель `deepseek-v4-pro`/`deepseek-flash`, кэш, таймауты
  очереди; без high-cardinality); коды/OpenAPI/api-client аддитивно.
- Замер до/после и сравнение с Днём 33, нагрузочный прогон 20–50 параллельных
  запросов, краткое отключение модели на production (5–10 мин, с возвратом),
  `day34-report.md`, видео 5–7 мин + код, обновление `.env.example`/RUNBOOK.

### 2.2 Не входит

- OpenRouter и другие провайдеры/ключи; автопереключение провайдера/fallback;
  LLM-judge/адаптивный роутинг.
- Кэш эмбеддингов/поиска медиа/HTTP-ответов; шифрование кэша; ручной API очистки.
- Эмбеддеры e5-base/768, RAG-поиск медиа, стоимость эмбеддингов (без изменений).
- Рендер/Remotion/шаблоны/музыка/черновики/экспорт; mobile-экраны и mobile-контракт
  (показ `message` API); read-only preview; admin/monitoring API не меняются;
  observer/алерты S3 (наблюдаются, не меняются).
- Redis/внешний кэш, новые сервисы, OTel/ClickHouse/SaaS; биллинг/платежи/
  подписки/квоты; автопубликация; генеративное видео.
- Правка S1–S3/S3.5 критериев/ТЗ/сценариев/статусов; Day 35; push без команды.
- Автоматический учёт peak/off-peak в коде (цены — env + фиксация в отчёте);
  Chrome EPERM/эталоны v4 — внешний блокер, не подменять.

## 3. Что уже есть и что меняется

| Область | Было (S1–S3) | Day 34 |
|---|---|---|
| LLM-клиент | `DeepSeekLlmClient` (`LLM_MODEL`, `LLM_BASE_URL`, `LLM_API_KEY`), fake-режим, `LlmProviderError`/`LlmTimeoutError` | роутинг `primary`/`cheap` + цены по фактической модели; `MODELS` в Prometheus; маршрут в `LlmRequest`/`LlmChatRequest` |
| Стоимость/бюджет | `AI_INPUT/OUTPUT_PRICE`, `AI_DAILY_BUDGET_USD`, `AI_JOB_BUDGET_USD`, `BudgetService`, `BUDGET_EXCEEDED` 429/StageFailure | цены pro/flash; проверка до **создания job** с `resets_at`/`Retry-After`; UI-подсказки |
| Наблюдаемость | `job_events` (`ai.request/ai.response`, `assistant.llm.call`, `style_profile.llm.call`), `ai_exchanges`, Prometheus S3 | `ai.cache.hit`, `ai.queue_timeout`, `reels_ai_cache_requests_total`, `AI_QUEUE_TIMEOUT`/`RATE_LIMITED` в закрытых списках, метка `model` |
| Очередь | pg-boss (PostgreSQL), `WORKER_CONCURRENCY`, lease/heartbeat/sweep, `queue_wait_ms`, outbox | `AI_QUEUE_WAIT_TIMEOUT_MS` → `AI_QUEUE_TIMEOUT` (sweeper); `AI_CONCURRENCY` (семафор API); pg-boss-настройки без изменения |
| Ошибки/UI | конверт `AllExceptionsFilter` `{code,message,trace_id,details}`, `CODE_HINTS`/`ErrorNotice`/`extractErrorDetails`, job-карточка fix-01 | `CODE_HINTS` для `RATE_LIMITED`/`BUDGET_EXCEEDED`/`AI_QUEUE_TIMEOUT`/`AI_PROVIDER_ERROR`/`AI_TIMEOUT`; `Retry-After` в заголовке; тексты различимы |
| Идемпотентность | `Idempotency-Key` (jobs/assistant/review), replay 202 | rate-limit не отклоняет replay; replay не расходует лимит |
| Деплой/метрики | Prometheus+Grafana, `/metrics`, `/v1/monitoring/*`, `infra/.env.example`, `infra/RUNBOOK.md` | новые env/цены/процедура отключения; нагрузочный скрипт; обновление docs |

## 4. Оценка (10–14 ч, Q-B6)

| Пакет | Работа | Оценка |
|---|---|---|
| S34P-01 | Кэш ответов: `ai_response_cache` (миграция 0014, Drizzle), ключ, TTL/вытеснение, hit-событие/метрика, запись только после валидации, fake-режим | 2,5–3,5 ч |
| S34P-02 | Роутинг и цены: `primary`/`cheap`, `MODELS`, метка `model`, стоимость по фактической модели, пустой `LLM_CHEAP_MODEL` | 1,5–2,0 ч |
| S34P-03 | Промпт: аудит/сокращение `prompt-composer`, замер токенов/символов, валидация и CTA-бан сохранены | 1,0–1,5 ч |
| S34P-04 | Лимит/бюджет: `RATE_LIMITED` (скользящее окно, `Retry-After`), replay-исключение, бюджет до создания job, `resets_at`, OpenAPI/api-client, unit/integration | 1,0–1,5 ч |
| S34P-05 | Отказы/очередь/семафор: `AI_QUEUE_TIMEOUT` (sweeper, событие, метрика), `AI_CONCURRENCY`, `AI_PROVIDER_ERROR`/`AI_TIMEOUT` с безопасными деталями | 1,5–2,5 ч |
| S34P-06 | UI/коды: `CODE_HINTS`/`ErrorNotice`/`extractErrorDetails`, job-карточка, тексты для 429/ошибок, `Retry-After` | 0,5–1,0 ч |
| S34P-07 | Нагрузка/замер/отчёт/видео: baseline, скрипт, окно на VPS, `day34-report.md`, demo, `.env.example`/RUNBOOK | 1,5–2,5 ч |
| **Day 34 итого** | | **10–14 ч** |

Итого — 10–14 ч; лимит 49 ч не является гейтом (превышение принято владельцем,
`TIME.md`; в статусах — «осталось X–Y ч»). Вне Day 34: ручные ретесты Sprint 3.5
и эталоны/визуал — 1–3 ч по `TIME.md` (внешний Chrome-блокер). Тестировщик/DevOps
учтены в S34P-07 (нагрузка на VPS/отключение). Регрессия S1–S3/S3.5 — S34-17; Must
не сокращается.

## 5. Порядок работ

1. **Аналитик/гейты (закрыто).** `tz-day34.md` v1.0, `scenarios-day34.md` v1.0
   (S34-01…S34-17), план, `requirements.md` §16, `docs/architecture.md` §25,
   `infra/.env.example`, `backlog.md` §1 обновлены; гейт сценариев закрыт
   диспетчером по делегированию владельца 2026-12-21 01:55.
2. **Старший — ревью документа:** OK/блокеры, без повторного гейта пользователя.
3. **Разработчик.** S34P-01…06: миграция/кэш, роутинг/цены, промпт, лимиты/бюджет,
   отказы/очередь/семафор, UI/коды; OpenAPI/api-client; unit/integration;
   `migrations-additive`; `MODELS`; коды аддитивны; тесты без сети (fake).
4. **Тестировщик.** S34-01…S34-17 на стенде (fake) + unit/integration/regression;
   `day34-report.md` (замер до/после, S34-11); протокол со статусами.
5. **DevOps.** VPS env (`LLM_MODEL`/`LLM_CHEAP_MODEL`/цены/кэш/лимит/семафор/таймаут),
   deploy, нагрузочный прогон и отключение модели на production в согласованном
   окне 5–10 мин (с возвратом), `RUNBOOK.md`.
6. **Smoke на VPS.** После деплоя: `/health/ready`, контрольный job, `/metrics`
   scrape; S34-03/S34-14; возврат env.
7. **Демо/приёмка (видео 5–7 мин + код).** Видео по ТЗ §7; приёмка владельцем;
   push — только по прямой команде. Отчёт в `day34-report.md` финальный.

## 6. Ограничения и риски

- VPS-конкуренция за окно: нагрузка/отключение модели — на согласованном окне, не
  одновременно с другими прогонами; после — возврат конфигурации и проверка.
- Цены/окно peak/off-peak (peak 01:00–04:00 и 06:00–10:00 UTC пн–пт; base — остальное):
  фиксировать окно и цену в отчёте; автоматического учёта в коде нет.
- `tools` и `deepseek-flash`: в документации flash не указана моделью для
  tool/function calling → assistant/storyboard/script идут на pro; idea и
  style-preview — на flash (стадии с явным JSON-режимом).
- Пустой `LLM_CHEAP_MODEL` → всё на pro (валидная конфигурация); `LLM_MODEL` в
  прод-схеме имеет дефолт кода (`deepseek-chat` — история), поэтому в VPS env он
  задаётся явно (`deepseek-v4-pro`).
- Семафор и rate-limit in-process: один инстанс API; ограничение фиксируется в
  README/рисках (Redis не вводится).
- Кэш хранится в `jsonb` (как `ai_exchanges.raw_response`); API/мониторинг кэш не
  отдают; сырых текстов в метриках/логах/отчёте нет.
- Chrome EPERM/эталоны v4 и ручные ретесты F-16/F-18 residual — отдельно,
  не подменять; вне Day 34.
- Время: 10–14 ч; превышение диапазона — явный вопрос пользователю, не скрытое
  сокращение Must.

## 7. Что вне объёма

OpenRouter и другие провайдеры/ключи; автопереключение/fallback; LLM-judge/адаптивный
роутинг; кэш эмбеддингов/поиска медиа/HTTP-ответов; шифрование кэша; ручной API
очистки; эмбеддеры e5-base/768 и RAG-поиск медиа; рендер/Remotion/шаблоны/музыка/
черновики/экспорт; mobile-экраны; S3-метрики/observer/алерты не меняются; админ/
мониторинг API не меняются; Redis/внешний кэш; биллинг/платежи/квоты; автопубликация;
генеративное видео; правка S1–S3/S3.5 критериев/ТЗ/сценариев/статусов; Day 35;
push без команды.

## 8. Критерии выхода

AC-D34-01…12 из `tz-day34.md` §4 (сценарии S34-01…S34-17):

- AC-D34-01 — модели/цены: pro/flash, роутинг, фактическая модель в событиях/стоимости.
- AC-D34-02 — кэш: hit cost 0, ключ/TTL/вытеснение, invalid не кэшируется, миграция.
- AC-D34-03 — промпт: сокращение с замером, валидация/CTA/лимиты сохранены.
- AC-D34-04 — лимит: 429 `RATE_LIMITED` + `Retry-After`, replay, раздельность.
- AC-D34-05 — бюджет: 429 `BUDGET_EXCEEDED` до создания job, время сброса.
- AC-D34-06 — недоступная модель: ретраи → terminal `AI_PROVIDER_ERROR` с деталями.
- AC-D34-07 — зависание: таймаут/повтор/backoff → terminal с сообщением.
- AC-D34-08 — очередь/семафор: `AI_QUEUE_TIMEOUT`, `AI_CONCURRENCY`, `awaiting_*` не затронуты.
- AC-D34-09 — внятный ответ: конверт с `code/message/trace_id/details`, UI-карточка.
- AC-D34-10 — нагрузка/сравнение: 20–50 параллельных, 0 необработанных 5xx, метрики.
- AC-D34-11 — отключение модели: окно 5–10 мин, внятный текст, возврат и `/health/ready` 200.
- AC-D34-12 — документы/сдача: ТЗ/сценарии/план/гейты, `requirements.md` §16,
  `docs/architecture.md` §25, `.env.example`/RUNBOOK без секретов, `day34-report.md`,
  видео 5–7 мин + код.

## 9. Следующий шаг

1. Старший — ревью документа (OK/блокеры), без повторного гейта пользователя.
2. Разработчик: S34P-01…06 → тестировщик (S34-01…17) → DevOps → smoke → демо.
3. `day34-report.md`, `infra/RUNBOOK.md`/`.env.example` и документы — до сдачи;
   S1–S3/S3.5 критерии не переписываются; push — только по прямой команде.
