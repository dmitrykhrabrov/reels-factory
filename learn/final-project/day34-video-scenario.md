# Day 34 — сценарий видео для сдачи (5–7 минут)

Статус: рабочий сценарий для съёмки. Дата: 2026-12-21.
Основание: задание Day 34 (формат «видео + код»), `learn/final-project/tz-day34.md`,
`scenarios-day34.md`, отчёт `day34-report.md`, production `aba921d` (2026-12-21).
Обновление 2026-12-21 13:58: задеплоен `58abd00` (fix-23 + fix-24): в выборе шаблона
теперь только 4 `llm_tools`-шаблона (legacy скрыты), в Job появился раскрываемый
блок «Стиль job», в разделе «Стиль» — «Текущий промпт пользователя». Сценарий ниже
с этим совместим; для шаблона используйте «Цитата с подбором фото (LLM tool-поиск)».
Цель видео: показать, что сервис стал дешевле, ограничен по расходу и переживает
отказы; показать код и замер до/после.

## 0. Перед записью (не снимаем)

1. **Production.** `https://reelsfactory.space/api/health/ready` → 200, commit
   `aba921d411a6a1352b848dbcbe521a544ea91813`, все checks `ok`, worker `online`.
2. **Env VPS** (`/opt/reels-factory/.env`, root-консоль, ключи не показывать):
   ```
   LLM_MODEL=deepseek-v4-pro
   LLM_CHEAP_MODEL=deepseek-flash
   AI_INPUT_PRICE_PER_1M_USD=0.66
   AI_OUTPUT_PRICE_PER_1M_USD=1.98
   AI_CHEAP_INPUT_PRICE_PER_1M_USD=0.15
   AI_CHEAP_OUTPUT_PRICE_PER_1M_USD=0.60
   AI_CACHE_ENABLED=true
   RATE_LIMIT_AI_PER_MIN=20
   AI_CONCURRENCY=2
   AI_QUEUE_WAIT_TIMEOUT_MS=120000
   ```
   После правки — redeploy `aba921d`, затем повторно `/health/ready` (200).
3. **Вход в браузере** под owner; открыты вкладки: `Генерация`, `Мои job`,
   `Стиль`, `Мониторинг` (owner). Токены/пароли в кадр не попадают.
4. **Подготовить два одинаковых запроса для кэша.** Тема, например,
   «Как просить о помощи и не чувствовать вины», шаблон `llm_tools` (например
   «Цитата с подбором фото (LLM tool-поиск)»), настройки по умолчанию. Job A
   создать и дождаться прохождения `idea` (статус `awaiting_script`/`awaiting_selection`
   — как поведёт себя UI); Job B создать с той же темой/шаблоном/настройками,
   но НОВЫМ `Idempotency-Key` (в UI — просто новое создание). Job B нужен для
   показа кэша на стадии `idea`.
5. **Терминал для loadtest** (пароли заданы в env до записи, в кадр не попадают):
   ```
   BASE_URL=https://reelsfactory.space
   LOADTEST_USER_EMAIL=<owner email>
   LOADTEST_USER_PASSWORD=<не показывать>
   NJOBS=30 NCHAT=20
   ```
   Запуск: `node infra/scripts/day34-loadtest.mjs`.
6. **Заполнить `day34-report.md`** реальными числами после замеров: стоимость/
   токены до (День 33) и после, кэш hit rate, p95, error/retry rate, результат
   отключения модели. Без чисел таблицу в кадре не показывать.
7. **Root-консоль VPS** для временных переключений (раздел 5): заранее проверить
   строки `AI_DAILY_BUDGET_USD`, `LLM_BASE_URL`, `AI_STAGE_TIMEOUT_MS`; значения
   секретов не выводить. Команды менять только точечно (`sed -i`), без `cat .env`.
8. **Проверить UI-путь**: создать пробный job, дойти до `awaiting_script`,
   убедиться, что ошибок нет; после — удалить/не показывать пробные job.
9. **Сценарий-подсказка** для голоса — держать перед глазами; монтаж: вырезать
   ожидания > 5 секунд, но оставить моменты 429/ошибок и восстановления.

## 1. Таймкод-план (цель 6:30)

| Время | Экран | Действие | Ожидаемый результат | Голос (коротко) |
|---|---|---|---|---|
| 0:00–0:30 | Титул + `Мониторинг` | Показать сводку Дня 33/сервиса | Есть метрики Дня 33 | «В Дне 33 у нас были метрики, но не было ограничений и защиты от отказов. В Дне 34 мы добавили кэш, лимиты, дешёвую модель для простых шагов и обработку сбоев». |
| 0:30–0:55 | Терминал/браузер | `curl -s https://reelsfactory.space/api/health/ready` или открыть URL | 200, `commit aba921d`, checks ok, worker online | «День 34 выкатан: commit aba921d, CI зелёный, worker онлайн». |
| 0:55–2:00 | `Мои job` + DevTools/терминал | Открыть Job A (тема T). Показать его стадию `idea`, модель/стоимость. Создать Job B с той же темой T. Открыть Job B, в DevTools выполнить сниппет ниже, показать `ai.cache.hit` | Во втором job `idea` не вызывает провайдера: событие `ai.cache.hit` (cost 0), стоимость Job B ниже | «Повторный запрос с тем же промптом и моделью не уходит в модель: срабатывает кэш в PostgreSQL. Hit пишется в события с нулевой стоимостью». |
| 2:00–2:50 | `Мониторинг → Запросы (per-request)` / Job | Показать строки Job A/B с моделями: `idea` → `deepseek-flash`, `script`/`storyboard` → `deepseek-v4-pro` | В метриках/запросах видно фактическую модель и стоимость | «Простые шаги — idea и стиль — уходят на flash, сложные — script и storyboard с tool-поиском — на pro. Роутинг в одном клиенте, без второго провайдера и второго ключа». |
| 2:50–3:20 | `day34-report.md` / diff | Показать таблицу токенов до/после и фрагмент diff `prompt-composer.ts` | Сокращение промпта, тесты/валидаторы не изменены | «Из промптов убраны дублирующие фразы: idea −177, script −339, storyboard −271 символ; валидаторы, CTA-правила, схемы и порядок слоёв не менялись». |
| 3:20–3:55 | Терминал | Запустить `node infra/scripts/day34-loadtest.mjs` (30 job + 20 chat) | В выводе: 202/200, часть 429 `RATE_LIMITED` с `Retry-After`, 0 необработанных 5xx; p50/p95, финальные статусы | «Держим лимит 20 запросов в минуту на пользователя: лишние получают 429 с Retry-After, а не падают в 500. Нагрузка — 30 job и 20 сообщений ассистента параллельно». |
| 3:55–4:20 | Браузер / API | Показать UI-ошибку 429 `RATE_LIMITED` (или ответ `POST /v1/jobs` с `Retry-After`) | Понятный текст, time to reset, trace_id | «Пользователь видит, что это лимит запросов, а не ошибка сервиса, и через сколько повторить». |
| 4:20–4:40 | Root-консоль / браузер | Временно `AI_DAILY_BUDGET_USD=0` → redeploy → создать job | 429 `BUDGET_EXCEEDED`, `resets_at` 00:00 UTC, Retry-After; job не создан | «Дневной бюджет проверяется до создания job; при исчерпании — 429 с временем сброса, никаких скрытых списаний». |
| 4:40–5:30 | Root-консоль / UI | Отключить модель: `LLM_BASE_URL=https://api.deepseek.com.invalid`, redeploy; создать job; показать ошибку; затем `AI_STAGE_TIMEOUT_MS=10`, redeploy; создать job; показать `AI_TIMEOUT`/ретраи | Job `failed`: `AI_PROVIDER_ERROR`/`AI_TIMEOUT`, stage/attempt/provider/model, trace_id; UI-карточка с текстом, не пусто; ассистент — 502 с сообщением | «Провайдер недоступен — ретраи с backoff, затем понятная ошибка; запрос завис — таймаут стадии и повтор; пользователь всегда получает текст и trace_id». |
| 5:30–5:55 | `Мониторинг` / терминал | Показать очередь: 30 job стоят `queued`, worker обрабатывает по одному, `reels_queue_depth`, `queue_wait_ms`, `reels_ai_semaphore_in_flight`; при необходимости — `AI_QUEUE_TIMEOUT` с порогом 1,5 с | Очередь растёт и разгружается, нет 5xx; таймаут ожидания тоже даёт понятный `failed` | «Очередь — pg-boss: одновременные запросы ждут, а не падают. Семафор ограничивает параллельные LLM-вызовы API. Ожидание дольше порога — AI_QUEUE_TIMEOUT с текстом». |
| 5:55–6:25 | `day34-report.md` + `Мониторинг` | Показать таблицу «День 33 → Day 34» и сводку мониторинга | Цифры до/после: стоимость, доля кэш-хитов, p95, ошибки/ретраи, бюджет | «Расход до/после, доля кэш-хитов, p95, error/retry rate — всё в отчёте. Экономия на простых шагах и кэше, лимиты и бюджет не дают уйти в перерасход». |
| 6:25–6:40 | Терминал / UI | Вернуть env (`AI_DAILY_BUDGET_USD`, `LLM_BASE_URL`, `AI_STAGE_TIMEOUT_MS`), redeploy, `/health/ready`, один успешный контрольный job | readiness 200, worker online, контрольный job проходит | «Восстановили конфигурацию, сервис в рабочем состоянии. Код, тесты и отчёт — в репозитории». |

## 2. Команды и сниппеты

### Проверка production

```bash
curl -s https://reelsfactory.space/api/health/ready
```

### События job (показать `ai.cache.hit`)

В DevTools браузера при открытой странице приложения (токен берётся из сессии, не
печатается):

```js
await (async () => {
  const t = sessionStorage.getItem('reels.access_token');
  const r = await fetch('/api/v1/jobs/' + '<JOB_B_ID>' + '/events', {
    headers: { authorization: 'Bearer ' + t },
  }).then((x) => x.json());
  console.table((r.items ?? []).map((e) => ({
    event: e.event, stage: e.stage, status: e.status, model: e.model,
    cost_usd: e.cost_usd, created_at: e.created_at,
  })).filter((e) => e.event.includes('cache') || e.event === 'ai.response'));
})();
```

В таблице должны быть `ai.cache.hit` (cost 0) для `idea` и `ai.response` только для
последующих стадий; для Job A — `ai.response` и на `idea`.

### 429 лимит

```bash
# из терминала с заранее заданными LOADTEST_* переменными
node infra/scripts/day34-loadtest.mjs
```

Для точечного показа:

```bash
curl -s -o /tmp/j.json -w '%{http_code} %header{retry-after}\n' \
  -X POST https://reelsfactory.space/api/v1/jobs \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: demo-$RANDOM" \
  -d '{"topic":"Лимит запросов","template_id":"<ID>"}'
```

### Бюджет (временно, root-консоль VPS)

```bash
cd /opt/reels-factory
# заменить значение точечно; ключи не печатать
sed -i 's/^AI_DAILY_BUDGET_USD=.*/AI_DAILY_BUDGET_USD=0/' .env
sudo -n /usr/local/sbin/reels-deploy deploy aba921d411a6a1352b848dbcbe521a544ea91813
```

После показа: вернуть `AI_DAILY_BUDGET_USD=5` и redeploy.

### Отключение модели / таймаут (временно)

```bash
cd /opt/reels-factory
sed -i 's#^LLM_BASE_URL=.*#LLM_BASE_URL=https://api.deepseek.com.invalid#' .env
sudo -n /usr/local/sbin/reels-deploy deploy aba921d411a6a1352b848dbcbe521a544ea91813
```

После показа вернуть исходный `LLM_BASE_URL=https://api.deepseek.com`.

Таймаут:

```bash
sed -i 's/^AI_STAGE_TIMEOUT_MS=.*/AI_STAGE_TIMEOUT_MS=10/' .env
# redeploy; после показа вернуть 30000
```

**Важно:** ключи (`LLM_API_KEY`, `JWT_SECRET`, S3-ключи) в кадр не показывать;
не применять `cat .env`. При записи экрана закрыть все вкладки с токенами.

### Очередь и метрики

- `Мониторинг → Сводка за период` (запросы, error rate, retry rate, бюджет).
- `Мониторинг → Запросы (per-request)` — модель, токены, стоимость, latency.
- `Мониторинг → Самые дорогие / самые медленные запросы`.
- `Мониторинг → Алерты` — observer (S3), без изменений.
- При наличии Grafana: график `reels_queue_depth`, `reels_ai_cache_requests_total`.

## 3. Что обязательно показать (чек-лист по заданию)

- [ ] Кэш повторяющихся запросов (видно событие `ai.cache.hit`, cost 0).
- [ ] Сокращение промпта (токены/символы до/после).
- [ ] Дешёвая модель для простых шагов (`idea`/style → `deepseek-flash`,
      сложные → `deepseek-v4-pro`).
- [ ] Замер расхода до/после (таблица отчёта).
- [ ] Лимит запросов на пользователя (429 `RATE_LIMITED`, `Retry-After`).
- [ ] Дневной бюджет (429 `BUDGET_EXCEEDED`, время сброса до 00:00 UTC).
- [ ] Понятное поведение при исчерпании (разные коды/тексты в UI).
- [ ] Модель недоступна/ошибка (job `failed` с деталями, assistant 502, не пустота).
- [ ] Зависание: таймаут и повтор (события retry, `AI_TIMEOUT`).
- [ ] Очередь при параллельных запросах (30 job, очередь, worker).
- [ ] Нагрузочный прогон и сравнение с Днём 33.
- [ ] Восстановление после отключения модели (readiness, контрольный job).

## 4. Если что-то пошло не так при записи

- Запрос упал 429 — подождать окно 60 с (или увеличить `RATE_LIMIT_AI_PER_MIN`
  не более чем на 1–2 минуты, затем вернуть 20).
- Модель/ключ недоступны — не менять `LLM_API_KEY`, вернуть `LLM_BASE_URL`,
  убедиться в `/health/ready`; контрольный job можно пропустить, если окно
  ограничено, но восстановление показать обязательно.
- Ошибка деплоя при смене env — вернуть прежние значения и повторить redeploy;
  не оставлять сервис в тестовом состоянии.
- Если production-окно недоступно — записать локально с `LLM_PROVIDER=fake` и
  отдельно показать production readiness/код; в видео честно указать, какая часть
  локальная, а какая production (S34-11/S34-12/S34-14).

## 5. Ограничения, которые сказать честно

- Кэш и семафор — in-process/PostgreSQL без Redis; при нескольких инстансах API
  кэш общий в БД, семафор — на процесс.
- Цены — из env (pro 0.66/1.98 и flash 0.15/0.60 за 1M off-peak; peak выше).
  Для честного сравнения фиксировать окно UTC прогона.
- Кэш TTL и лимит записей настраиваются (`AI_CACHE_TTL_SEC`,
  `AI_CACHE_MAX_ENTRIES`); в видео достаточно показать hit и TTL-значение.
- Временные изменения env для демо — только на окно 5–10 минут, затем возврат.
- День 34 не меняет S1–S3.5-критерии и design-code; `fix-23`/`fix-24` — отдельный
  пакет (после Day 34).
