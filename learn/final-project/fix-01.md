# fix-01 — F-02: `AI_INVALID_OUTPUT` (CTA-бан idea/script) и диагностика всех `StageFailure`

Дата: 2026-12-19. Роль: аналитик. Статус: fix к разработчику/на ревью старшего.
Источник: `learn/final-project/live-feedback.md` F-02; job
`3ce8ee7e-bd67-4f1d-9315-5fc6df4cab85`, trace
`485bc01b-f912-4a95-86c9-6f5d82ab5deb`; шаблон `quote_micro` vv4 (id 102), профиль v2;
тема «дети», аудитория «родители», свой текст «буллинг в школе»; 3 попытки, 13,88 с,
prompt 5598 / completion 1878 токенов, стоимость 0.003577 USD. F-01 в этот fix не
входит. Код/design-code не изменялись.

## 1. Что не так

Job падает с `AI_INVALID_OUTPUT` после всех попыток. По коду это значит: модель
ответила, но каждый ответ отклонён валидацией; после `AI_MAX_ATTEMPTS` job получает
`failed`/`AI_INVALID_OUTPUT`. Это не таймаут и не ошибка провайдера.

Причина по коду подтверждается как минимум в части контракта генерации:

- `apps/api/src/ai/validation.ts` применяет `ctaBanIssues` (формализованный список
  словоформ `FORBIDDEN_CTA_WORD_FORMS`, `packages/contracts/src/cta-policy.ts`) к:
  - idea — `title`/`hook`/`angle`/`summary` (`validateIdeaOutput`);
  - script — `scene.text`/`scene.visual_note` (`validateScriptOutput`);
  - storyboard/CTA — `slot.content` (`validateStoryboardOutput`).
- `apps/api/src/ai/prompt-composer.ts` (`outputText`) добавляет явное правило CTA-бана
  **только** в `storyboardRules` (условие `stage === 'storyboard'`). Ветки `idea` и
  `script` содержат только общие правила («1–3 идеи», число сцен/длительность) и не
  сообщают модели ни запрет, ни список словоформ.
- Профильный промпт v2 в seed (`apps/api/src/seed/seed-data.ts:291`) содержит общую
  строку «Не используй призывы сохранять или делиться роликом; валидатор отклонит такую
  формулировку». Она попадает в system-слой, но не перечисляет проверяемые словоформы
  и говорит именно о призывах «роликом»; валидатор же банит любую из словоформ
  `сохрани`, `сохраните`, `сохраняй`, `сохраняйте`, `сохраним`, `поделись`,
  `поделитесь`, `делись`, `делитесь`, `поделимся` в любом контексте поля. Поэтому
  естественное «сохраните спокойствие/контакт» в idea/script тоже будет отклонено, а
  output-контракт idea/script об этом не предупреждает.

Итог: валидатор и output-контракт idea/script не согласованы. Модель может выдать
содержательно нормальный JSON, который отклоняется по правилу, отсутствующему в
правилах стадии. Это и есть дефект F-02; сам CTA-бан и его список не ослабляются.

## 2. Что подтверждено и что нет

Подтверждено по коду:
- CTA-бан проверяется в idea/script/storyboard/CTA;
- в output-контракте idea/script правила нет;
- в профильном prompt v2 есть только общая формулировка, а не список словоформ/границы
  контекста.

Не подтверждено по имеющимся данным:
- точная стадия job и точные `issues` (в live-feedback указано, что UI их не показал).
  Косвенный признак: 5598 prompt-токенов / 3 попытки ≈ 1866 на попытку и 1878 / 3 ≈ 626
  completion-токенов на попытку — это больше похоже на idea/script, чем на storyboard,
  где в промпте ещё выбранная идея и сценарий; но это не доказательство.
- Поэтому в fix включена диагностика: сохранять `stage`/`attempt` и безопасные детали
  для всех `StageFailure` в `job.error.details`, показывать stage/details/issues в UI.
  Без этого нельзя отличить CTA-бан idea/script от переполнения storyboard
  (лимиты v4 13/35/25/20), ошибки `storyboard.v2`, сбоя провайдера/таймаута/бюджета или
  worker-ошибки.

Альтернативы:
- жёсткие лимиты v4 (13/35/25/20) применяются только на storyboard (`maxChars`/`pixelCap`);
  идея и сценарий их не проверяют. Если job упал на idea/script, лимиты не причина;
- `storyboard.v2` — модель может вернуть старую структуру, но prompt и схема
  согласованы (`storyboard.v2` требует только `slots`); при таком отказе нужен stage из
  `validation.result`;
- транзиентный невалидный JSON менее вероятен при 3 одинаковых попытках.

Вывод: CTA-пробел idea/script — подтверждённый дефект и главный кандидат; для
окончательного выбора стадии нужны `issues`/stage. Fix должен закрыть дефект и сразу
сделать причину видимой, чтобы ручной тест не остановился снова на общем сообщении.

## 3. Что меняем

### 3.1 Prompt: единое правило CTA-бана для всех стадий, где оно проверяется

В `apps/api/src/ai/prompt-composer.ts` (`outputText`) добавить общее правило CTA-бана в
output-контракт **всех** стадий `idea`, `script`, `storyboard`, а не только storyboard.
Правило должно:

- использовать единый источник словоформ — `FORBIDDEN_CTA_WORD_FORMS` из
  `packages/contracts/src/cta-policy.ts` (импорт из `@reels/contracts`), не дублировать
  список строкой в коде;
- перечислять запрещённые словоформы и объяснять область: любые поля ответа
  (idea: title/hook/angle/summary; script: scene.text/visual_note; storyboard: slots,
  включая cta), а не только CTA-слот; валидатор отклонит такую формулировку;
- разрешать инфинитивы `сохранить`/`поделиться`, если это не призыв (как в
  `cta-policy.ts`), и явно отделять их от запрещённых повелительных форм;
- содержать короткий негативный пример без старой CTA-фразы (например, «не: призыв из
  списка выше; хорошо: нейтральный финал без призыва») и нейтральную замену; пример не
  должен воспроизводить старую CTA-фразу из профиля;
- не дублировать противоречиво правило storyboard; slot-специфичное правило storyboard
  оставить, но общий запрет должен быть виден и в idea/script.

Профиль v2/seed и существующие prompt-версии не переписывать: правило добавляется
кодом композитора для всех стадий. Если production-профиль v2 фактически не содержит
общую строку — это не важно: output-контракт теперь всё равно содержит точное правило.

### 3.2 Диагностика всех `StageFailure` (чтобы стадия/причина были видны)

`job.error.details` (поле уже есть в API `GET /v1/jobs/{id}`) должен для **всех**
`StageFailure` содержать `stage` и `attempt` (где применимо), а для конкретных кодов —
безопасные детали. Сырые ответы/промпты/полные тексты/секреты/ПД не сохраняются.

| Код | `error_details` (безопасно) |
|---|---|
| `AI_INVALID_OUTPUT` | `stage`, `attempt`, `issues` (уже передаются; до 10, path/message, сцена/слот) |
| `AI_PROVIDER_ERROR` | `stage`, `attempt`, `provider` (deepseek/fake), `provider_code` (безопасный код: `missing_api_key`, `network`, `http_error`, `invalid_response`, `empty_response`, `fake_error`), `provider_type` (безопасная категория/тип, если известна), `provider_status` (HTTP-статус, если известен) |
| `AI_TIMEOUT` | `stage`, `attempt`, `timeout_ms` (`AI_STAGE_TIMEOUT_MS`), при необходимости `type: "stage_timeout"` |
| `BUDGET_EXCEEDED` | `stage`, `attempt`, `scope` (`job`/`daily`; уже передаётся) |
| `WORKER_ERROR` | `stage`/`attempt`, если известны; `type` — безопасный код класса/ошибки (например, `template_not_found`, `template_snapshot_mismatch`, `prompt_version_missing`, `unexpected`); без сырого message/stack |

Что для этого нужно:
- `apps/api/src/jobs/job.pipeline.ts`: в `generateStage` передавать `stage`/`attempt` в
  `StageFailure.details` для `AI_INVALID_OUTPUT`, `AI_PROVIDER_ERROR`, `AI_TIMEOUT` и
  `BUDGET_EXCEEDED` (`scope` уже есть); для `AI_INVALID_OUTPUT` сохранить `issues`.
  Для `WORKER_ERROR` передавать stage из `processIdea`/`processSelection`/
  `processQueueMessage` (где известен) и безопасный тип; ошибки загрузки шаблона/промпта
  маркировать типом, не сырым текстом.
- `apps/api/src/ai/llm.port.ts` и адаптеры (`deepseek-llm.client.ts`,
  `fake-llm.client.ts`): у `LlmProviderError` должны быть безопасные поля
  `provider`, `provider_status`, `provider_code`/`provider_type` (без raw response/body);
  `provider` можно брать из `LlmClient.provider`. Не парсить и не выводить
  `error.message` как диагностику.
- `apps/api/src/jobs/jobs.service.ts` уже возвращает `error.details`; контракт API не
  меняется.
- `apps/web/src/components/JobScreen.tsx`: сейчас `jobFailure` строится только из
  `message/code/trace_id` и не передаёт `job.error.details` в `ErrorNotice`. Передать
  `details` в `UiError` для `job.error`.
- `apps/web/src/components/ErrorNotice.tsx` (и при необходимости helper в
  `apps/web/src/lib/errors.ts`): показывать `stage` и безопасные поля из whitelist
  (`stage`, `attempt`, `scope`, `timeout_ms`, `provider`, `provider_code`,
  `provider_type`, `provider_status`, `type`), а для `AI_INVALID_OUTPUT` — уже
  поддерживаемый список `issues`.
  Произвольные ключи `details` не выводить; лимит issues — до 10.
- Не выводить полные тексты/секреты/ПД; показывать только allowlist-поля, path/code/
  message и scene/slot. Это не замена исправлению prompt, а обязательная часть
  разблокировки ручного теста: при следующем отказе владелец увидит стадию и причину
  для любого кода, а не только общее сообщение.

### 3.3 Что не меняется

- `cta-policy.ts`, список словоформ, `validation.ts` и сам CTA-бан — не ослаблять;
  idea/script/storyboard/CTA продолжают проверяться.
- `design-code.v1`, safe zones, `maxChars`/`pixelCap`, шаблоны v4, `storyboard.v2`,
  seed/профиль/prompt-версии — без изменений.
- F-01 (два активных шаблона) и UI мониторинга F-04 (после ручного теста) — отдельные
  вопросы, в fix не входят.

## 4. Критерий готовности

1. Для `stage=idea` и `stage=script` output-контракт содержит CTA-бан и тот же список
   словоформ, что `FORBIDDEN_CTA_WORD_FORMS`; то же для storyboard; старая CTA-фраза
   в промпте отсутствует.
2. Idea/script/storyboard/CTA с запрещённой словоформой по-прежнему отклоняются;
   идея/сценарий без запрещённых словоформ (включая инфинитивы) проходят.
3. На job с тем же входом (quote_micro vv4, профиль v2, «дети»/«родители»/«буллинг в
   школе») нет `AI_INVALID_OUTPUT` на idea/script из-за отсутствующего правила; при
   любом следующем отказе job-детали/UI показывают stage и issues (path/message).
4. Для всех `StageFailure` (`AI_INVALID_OUTPUT`, `AI_PROVIDER_ERROR`, `AI_TIMEOUT`,
   `BUDGET_EXCEEDED`, `WORKER_ERROR`) `error_details` содержит `stage`/`attempt` (где
   применимо) и соответствующие безопасные детали из таблицы §3.2; UI показывает stage
   и details; сырых ответов/промптов/секретов/ПД нет.
5. `design-code.v1`/safe zones/лимиты и `storyboard.v2` не изменены; F-01 не затронут;
   UI мониторинга F-04 не входит.
6. Тесты S3.5/API, включая обновлённый prompt-composer и диагностику ошибок, зелёные;
   повторный ручной прогон S35-21 (CTA) и S35-14 (happy path) проходит в доступном
   объёме.

## 5. Тесты и перепроверка

- Unit `prompt-composer`: для всех трёх стадий в user-сообщении есть CTA-правило и
  словоформы; нет старой CTA-фразы; нет жёстких «80/60»; для storyboard сохранены
  эффективные лимиты/`storyboard.v2`.
- **Важно:** существующий тест `apps/api/tests/unit/prompt-composer.test.ts` проверяет
  `findForbiddenCtaWordForms(all) === []` по всему промпту. После добавления списка в
  правило промпт намеренно будет содержать словоформы. Тест нужно переписать: проверять
  наличие правила во всех стадиях и отсутствие старой CTA-фразы, а не отсутствие
  словоформ в самом тексте инструкции. Не ослаблять проверку валидатора.
- Unit `validators`: idea/script/storyboard/CTA с запрещённой словоформой — отказ;
  инфинитивы не блокируются (существующие тесты сохранить/расширить).
- Integration на idea/script/storyboard (через `FAKE_LLM_STAGE`/fake-режимы):
  `AI_INVALID_OUTPUT` с `error_details.stage`/`attempt`/`issues`; для всех кодов
  `AI_PROVIDER_ERROR`, `AI_TIMEOUT`, `BUDGET_EXCEEDED`, `WORKER_ERROR` — `stage`,
  `attempt` (где применимо), `provider`/`provider_code`/`provider_type`/
  `provider_status`, `timeout_ms`, `scope`, `type` или `WORKER_ERROR`-тип; проверить
  отсутствие сырых
  `prompt`/`response`/`body`/`message`/секретов в `error_details`.
- Unit/автоматическая проверка `ErrorNotice`/UI-хелпера (если есть): stage и
  whitelist-поля рендерятся; issues показываются; остальные ключи не выводятся. Полный
  web-harness/браузер не входит — UI проверить вручную после deploy.
- Ручная перепроверка: S35-21 (CTA-бан и production-промпт), S35-14 (happy path).
  S35-20 (лимиты/`TEXT_OVERFLOW`) — только если диагностика покажет, что причина всё же
  storyboard-лимиты; тогда это отдельное продуктовое решение, не этот fix.

## 6. Requirements/TZ/сценарии и гейт

- `requirements.md` §14 (FR-S35-13) и TZ §2.6 уже требуют CTA-бан в
  idea/script/storyboard/cta; требование не меняется. Это исправление реализации
  (prompt/контракт + диагностика), а не новая возможность.
- TZ дополнен разделом «Решения по ходу» (F-02) без изменения сценариев.
- Сценарии Sprint 3.5 v1.3 не меняются; новый гейт «Сценарии: согласованы» не нужен.
  Перепроверка — по S35-21 и S35-14; S35-20 — условно по результату диагностики.
  Для S35-21: «нет призывов» проверяется в содержательных данных/сгенерированных
  текстах; текст самого запрета/негативный пример в промпте не является CTA-призывом.
  Если тестировщик считает эту оговорку изменением сценария, вопрос выносится старшему,
  но текст сценария не менялся.
- Возврат: senior. F-01 и UI мониторинга F-04 (после ручного теста) остаются
  отдельно.

## 7. Что не проверено

- Production-БД, job events и точные `issues` не читались; стадия F-02 по данным
  live-feedback не установлена однозначно. Токены 5598/1878 и код указывают на
  idea/script, но окончательно это покажет диагностика/события.
- Реальный DeepSeek/LLM, production-профиль v2 (фактическое содержимое), UI после
  исправления, deploy и ручной прогон не выполнялись. Код не изменялся.
