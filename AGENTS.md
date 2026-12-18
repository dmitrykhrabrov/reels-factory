# Финальный проект

Сервис генерации, сборки и форматирования вертикальных видео для Reels и TikTok.
Неделя 31: с нуля собрать монорепу (web + API + mobile), одну сквозную AI-фичу,
автодеплой на VPS и мобильный артефакт. Принятый лимит: до 49 ч (S3, решение 2026-12-18;
ранее 36–42 ч); 30 ч — исторический ориентир.

## Текущий этап

Discovery завершён. Границы согласованы, бизнес-требования v1.2 зафиксированы.
Требования v1.3 приняты; добавлены FR/NFR по логам и метрикам из Week 7,
AI-помощник с инструментами/подтверждениями/RAG.
В MVP один профиль; мобильный approve остаётся; по Day 32 мобильный помощник с RAG
возвращён. Второй профиль сокращён.
Архитектура согласована: TypeScript end-to-end, NestJS + Fastify, React/Vite, Expo,
PostgreSQL + pgvector + pg-boss, без Redis, S3/MinIO с S2, Caddy, Docker Compose, VPS.
Получены Day 31 и Day 32; Sprint 1 и Sprint 2 реализованы, production на S2-контуре
(S1 принят условно). Принятый лимит — до 49 ч (S3, решение 2026-12-18; ранее
36–42 ч); 30 ч — исторический ориентир. Sprint 1 — 11,25–12,25 ч, Sprint 2 — 11,5 ч,
Sprint 3 (Day 33) — 14–18 ч (медиа 8,5–10,5 + мониторинг/агент 4,5–6,0 + S2-amendment
e5-base/768 1,0–1,5), Sprint 4 — 3,5–4,5 ч, Sprint 5 — 1,75–2,75 ч; итого 42–49 ч.
Sprint 1 — Day 31, Sprint 2 — Day 32, Sprint 3 — Day 33. Sprint 2 включает полный
RAG Day 32 (загрузка/библиотека, S3/MinIO, метаданные, фиксированные эмбеддинги,
переиндексация, отдельный веб-RAG-чат); в Sprint 1 RAG и чата нет. Изменение задачи —
только `jobs.revise`: новый job с `parent_job_id`, старый job неизменяем.
Пользователь подтвердил: процедура ролей субагентами; каркас вне ролевого контура
откачен. Мобильный RAG подтверждён; формат Day 32 — видео + код. VPS/домен/CI получены.
Sprint 3 (Day 33) — оба контура по решению 2026-12-18: медиа-контур (видео/рендер,
10–20 шаблонов, музыка 10–20, ревью/экспорт) + мониторинг/агент-наблюдатель
(Prometheus + Grafana на том же VPS, per-request метрики, read-only monitoring API,
отдельный observer-worker, отчёт по расписанию, алерты, проверка намеренной поломкой).
Q-S3-1=A (S2-помощник и 8 tools не меняются); Q-S3-2=Telegram-бот владельца только для
исходящих отчётов/алертов, вопросы — через web/API, не через бота; Q-S3-3=лимит до 49 ч,
S4/S5 не трогать, Must не сокращать. Формат Day 33 — видео + код. Агент-наблюдатель —
read-only, не агент-аналитик промптов и без автоприменения; ревью черновиков — owner,
роль `reviewer` в S3 не активируется.
S2-amendment 2026-12-18 (`learn/final-project/amendments/2026-12-18-rag-e5-base.md`):
production embeddings — `EMBEDDING_PROVIDER=local`, локальная ONNX
`intfloat/multilingual-e5-base`, 768; OpenAI embeddings (`text-embedding-3-large`,
1536 — история S2) не используются; `OPENAI_API_KEY`
для эмбеддингов не требуется (причина: `api.openai.com` с VPS → 403
`unsupported_country_region_territory`, готовность проверялась только по конфигурации).
S2-помощник, 8 tools, pending/confirm, RAG-контракты и DeepSeek сохраняются; S1/S2-критерии
не переписываются; миграция `vector(1536)` → `vector(768)` и переиндексация — в S3.
S3-планы и ТЗ: `learn/final-project/sprints/sprint-03-day33.md`, `tz-sprint-03.md`,
`scenarios-sprint-03.md` (ревью preview — OK; сценарии согласованы, блок «Сценарии:
согласованы» получен; preview-реализация разрешена). Решение 2026-12-18:
read-only preview draft-версии до approve; скачивание/экспорт — только после approve;
отдельного download-draft нет; ревью — человек-owner, observer к ревью не относится
(`learn/final-project/amendments/2026-12-18-draft-preview.md`).
Бизнес-анализ: `docs/business-analysis.md`. Бизнес-требования: `docs/business-requirements.md`.
Use cases: `docs/use-cases.md`. User stories: `docs/user-stories.md`.
Prompt design: `docs/prompt-design.md`. Visual template design: `docs/template-design.md`.

## Контур

Если сообщение начинается строкой `Задача:` — прочитай `learn/contour.md` и веди по нему.
`Роль: <роль>` без `Задача:` — ручной вход в одну роль, без диспетчера.
Без `Задача:` и без `Роль:` — обычная задача по коду или документу. Первый ответ — сценарий
из пяти пунктов:

1. что делаем по пунктам задания;
2. как стыкуется с текущим проектом: какие границы, файлы и решения затрагивает;
3. как проверяем и что считаем провалом;
4. чего в этот заход не делаем;
5. вопросы, без ответа на которые сценарий разъедется.

Код — со следующего сообщения, после согласия. Если согласие уже в том же сообщении
(«делай», «приступай», «сценарий такой, пиши») — сценарий не нужен.

## Запреты

- `.env` не читать и не печатать. Токены и ключи — только в переменных окружения и секретах CI.
- Не выводить секреты в ответах, логах, отчётах и артефактах.
- `git push` — только по прямой команде пользователя.
- Автопубликация в TikTok/Reels, платежи, биллинг и платные подписки — только после
  отдельного решения пользователя.
- Генеративное видео через платные API — только после отдельного решения о бюджете.
- На этапе discovery не создавать код приложения, Docker, CI и инфраструктуру.
- Не менять границы проекта и критерии приёмки задним числом.

## Роли

- `learn/roles/product.md` — продукт, discovery, границы, экономика, приёмка.
- `learn/roles/analyst.md` — требования, ТЗ, сценарии.
- `learn/roles/senior.md` — старший аналитик/архитектор, ревью решений.
- `learn/roles/developer.md` — реализация и тесты.
- `learn/roles/tester.md` — независимый прогон сценариев.
- `learn/roles/devops.md` — инфраструктура, CI/CD, секреты, эксплуатация.
- `learn/roles/mentor.md` — учебный разбор, в контуре финального проекта не обязателен.

## Стиль

Русский, коротко, без эмодзи. Решения — в файлах, переписка — не источник требований.

## См. также

- `learn/contour.md` — роли, переходы, гейты, журнал.
- `docs/business-analysis.md` — бизнес-анализ и варианты границ.
- `docs/business-requirements.md` — бизнес-требования для аналитика.
- `docs/use-cases.md` — use cases и бизнес-правила.
- `docs/user-stories.md` — user stories с приоритетами.
- `docs/prompt-design.md` — prompt design code, настройки, логи.
- `docs/template-design.md` — визуальный дизайн-код шаблонов.
- `docs/telegram-template-export-analysis.md` — разбор экспорта шаблонов.
- `docs/week7-logs-metrics-analysis.md` — логи, метрики, наблюдаемость.
- `docs/architecture.md` — архитектура сервисов и инфраструктуры.
- `docs/demo-scenario.md` — черновик сценария демо.
- `learn/final-project/sprints/README.md` — режим спринтов.
- `learn/final-project/sprints/sprint-01-day31.md` — Sprint 1, Day 31.
- `learn/final-project/sprints/sprint-02-day32.md` — Sprint 2, Day 32.
- `learn/final-project/tz-sprint-03.md` — ТЗ Sprint 3 (Day 33).
- `learn/final-project/scenarios-sprint-03.md` — сценарии Sprint 3 (Day 33).
- `learn/final-project/sprints/sprint-03-day33.md` — Sprint 3, Day 33.
- `docs/product-questionnaire.md` — анкета для интервью.
- `learn/final-project/STATE.md` — текущий статус.
