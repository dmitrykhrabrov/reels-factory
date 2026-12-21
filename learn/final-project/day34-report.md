# Day 34 (Sprint 4) — отчёт замера «до/после», нагрузка и отключение модели

Статус: **каркас (не заполнен замером) — заполняет тестировщик/DevOps** в
согласованном окне на production/VPS (и/или локальный baseline на коде до
изменений). Основание: `learn/final-project/tz-day34.md` §6, FR-D34-37, FR-D34-38,
FR-D34-39, FR-D34-40; сценарии `scenarios-day34.md` S34-11…S34-14.

Дата: — (UTC). Ответственный: —. Коммит/ветка: —. Окно UTC: —.

## 1. Условия прогона

| Параметр | Значение |
|---|---|
| Окно UTC (начало–конец) | — |
| Часы peak/off-peak (peak: 01:00–04:00 и 06:00–10:00 UTC пн–пт; base — остальное) | — |
| `LLM_MODEL` / `LLM_CHEAP_MODEL` | `deepseek-v4-pro` / `deepseek-flash` (имена; значения — VPS) |
| Цена основной (pro), USD/1M: вход/выход | — (base 0.66/1.98, peak 1.32/3.96) |
| Цена дешёвой (flash), USD/1M: вход/выход | — (base 0.15/0.60, peak 0.30/1.20) |
| Формула стоимости | `prompt_tokens/1e6 × input + completion_tokens/1e6 × output`, по цене **фактической** модели; peak/off-peak автоматически не учитывается (цены — env) |
| Метод baseline | — (метрики Дня 33 / локальный baseline на коде до изменений — указать) |
| Пользователь (owner/author) | — (роль; без паролей/токенов) |
| N нагрузочного прогона | N1 = 30 `POST /v1/jobs`, N2 = 20 `POST /v1/assistant/chat` |

Секреты/`.env`/сырые ответы провайдера в отчёт не попадают.

## 2. Сравнение «День 33 → Day 34» (заполняет тестировщик)

| Показатель | День 33 (baseline) | Day 34 | Δ | Комментарий |
|---|---|---|---|---|
| `reels_ai_requests_total` | — | — | — | |
| `reels_ai_cost_usd_total` | — | — | — | стоимость по фактической модели |
| `reels_ai_cost_usd_total{model="deepseek-flash"}` | — | — | — | idea/style-preview |
| `reels_ai_cost_usd_total{model="deepseek-v4-pro"}` | — | — | — | script/storyboard/assistant |
| `reels_ai_request_duration_seconds` p50 / p95 | — | — | — | |
| `reels_ai_retries_total` | — | — | — | |
| `reels_ai_errors_total{error_code=…}` | — | — | — | |
| Доля кэш-хитов (`reels_ai_cache_requests_total{result="hit"}` / (hit+miss)) | — | — | — | |
| `queue_wait_ms` p50 / p95 (из событий) | — | — | — | |
| `reels_queue_depth` пик | — | — | — | |
| `reels_rate_limit_rejected_total{endpoint=…}` | — | — | — | доля 429 |
| `reels_ai_semaphore_in_flight` пик | — | — | — | API in-flight ≤ `AI_CONCURRENCY` |
| `reels_budget_used_usd` / `reels_budget_limit_usd` | — | — | — | |
| Ошибки 5xx необработанные | — | — | — | ожидается 0 |

Объяснение разницы (peak/off-peak, кэш, роутинг, промпт, модель) — —.

## 3. Промпт: токены/символы до/после (S34-04, FR-D34-18…21)

Один и тот же контрольный набор входов (5–8 тем/аудиторий/текстов/шаблонов):
идея/сценарий (генерация/ревизия/repair), `prompt_sha256` до/после.

| Стадия | `prompt_tokens` до | `prompt_tokens` после | Символы до | Символы после | `prompt_sha256` до → после |
|---|---|---|---|---|---|
| idea | — | — | — | — | — |
| script (generation) | — | — | — | — | — |
| script (revision) | — | — | — | — | — |
| script (repair) | — | — | — | — | — |

Проверено сохранение ограничений: CTA-бан (`FORBIDDEN_CTA_WORD_FORMS`,
«плохо/хорошо», «нейтральный финал»), `maxChars`/`layoutText`, JSON-схемы и имена,
порядок слоёв `PROMPT_LAYER_ORDER`, русский язык, safety/инварианты; валидаторы не
ослаблены; доля валидных ответов на контрольном наборе не хуже baseline. Новые
prompt-версии в БД не создавались (seed-тексты не менялись — сокращение в
`prompt-composer`, `prompt_sha256` меняется); старые снимки job не переписаны. — /
не проверено.

## 4. Нагрузочный прогон (S34-12, FR-D34-38)

Команда:

```
BASE_URL=https://<домен> LOADTEST_USER_EMAIL=... LOADTEST_USER_PASSWORD=... \
NJOBS=30 NCHAT=20 node infra/scripts/day34-loadtest.mjs
```

| Параметр | Значение |
|---|---|
| N1 / N2 | — |
| `RATE_LIMIT_AI_PER_MIN` | — (20 и/или 0/≥N) |
| Принято 202/200, 429 `RATE_LIMITED`, 429 `BUDGET_EXCEEDED`, 5xx | — |
| latency p50 / p95 (POST /v1/jobs) | — |
| latency p50 / p95 (POST /v1/assistant/chat) | — |
| Финальные статусы job (`awaiting_*`/`failed`/…) | — |
| `AI_QUEUE_TIMEOUT` (при дефолтном пороге — 0) | — |
| `queue_wait_ms` p50 / p95 / max | — |
| `reels_ai_cache_requests_total` hit/miss | — |
| `reels_queue_depth` пик / `reels_ai_semaphore_in_flight` пик | — |
| Стоимость суммарно / на job | — |
| `/health/ready` после прогона; висящих `queued`/`processing` | — |

## 5. Отключение модели (S34-14, FR-D34-39)

Способ (обратимый, несекретный — временный неверный `LLM_BASE_URL` в VPS `.env` с
рестартом API/worker; `LLM_API_KEY` не печатать и не менять): —. Окно UTC: —.

| Что видит пользователь | Факт |
|---|---|
| job → `failed` `AI_PROVIDER_ERROR`/`AI_TIMEOUT`, `error_details` (`stage`, `attempt`, `provider`, `provider_code`, `provider_type`, `provider_status?`, `model`), `trace_id` | — |
| UI job-карточка — понятный текст, не пустота | — |
| assistant `POST /v1/assistant/chat` → 502 `AI_PROVIDER_ERROR` с сообщением/`trace_id` | — |
| `reels_ai_errors_total{error_code=…}` растёт; observer/алерты S3 не изменены | — |
| После возврата: `/health/ready` 200, контрольный job успешен, очереди пусты | — |
| Длительность окна ≤ 10 мин; изменения env возвращены; ключи не выведены | — |

## 6. Ограничения и что не проверено

- — (указать: реальный ли прогон или локальный baseline/fake; peak/off-peak;
  доступность VPS; S34-03/S34-12/S34-14 — на скольких эндпоинтах; мобильное
  приложение — только `message` API, отдельные экраны не входят).
- Кэш/лимит/семафор in-process (один процесс API, без Redis) — при нескольких
  инстансах не разделяются.
- В отчёте нет секретов, ключей, сырых ответов провайдера и пользовательских
  текстов — подтверждено.
