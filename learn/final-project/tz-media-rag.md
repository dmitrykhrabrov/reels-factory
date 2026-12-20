# ТЗ: MCP-поиск медиа для раскадровки (RAG) и storyboard по шаблону с tool-поиском

согласовано: да (v1.1 принято со сценариями; блок «Сценарии: согласованы» 2026-12-20 22:05)

Дата: 2026-12-20
Версия: 1.1
Изменение 2026-12-20: уточнение по протоколу MR-16 и решению владельца — новый job по шаблону без `storyboard_mode="llm_tools"` отклоняется на создании; старые job не переписываются.
Основание: `requirements.md` §15 (требования согласованы; решение пользователя
2026-12-20: D-1.1=A, D-1.2=A), `docs/media-rag-analysis.md` §1, §7.2–7.6,
`docs/architecture.md` §7.2/§21.6/§22/§23, `docs/prompt-design.md`,
`docs/template-design.md`, `tz-sprint-3.5.md`/`scenarios-sprint-3.5.md` (история).
Статус: ТЗ и сценарии на повторном согласовании (`согласовано: нет`) после уточнения
MR-16/MR-18; код, миграции и изменение контрактов не начинаются до нового блока
«Сценарии: согласованы» и OK старшего.

## 1. Цель, решения, границы

### 1.1 Цель

Добавить в сервис слой подбора медиа для раскадровки: 4 read-only инструмента поиска
музыки/видео-мемов/фото-мемов/фото с гибридным поиском (вектор + лексика + RRF, топ-5),
пулы в приватном S3/MinIO и storyboard, который LLM формирует по схеме шаблона с
tool-поиском. Пользователь видит раскадровку с примерами файлов и подтверждает её до
рендера. Видео не обрезается; длительность хранится; модель выбирает тайминги
фото-сцен/переходы и одну аудио-дорожку (с начала ролика или с кадра); при низком
пороге `search_music` ролик генерируется без озвучки.

### 1.2 Решения пользователя (2026-12-20, зафиксированы)

- **D-1.1 = A.** Новый LLM-storyboard с tool-поиском заменяет backend-mapping выбранного
  сценария для новых job; старые job не переписываются. F-08/D-15/ADR-024 в части
  storyboard заменяются Amend/ADR-025; S1–S3/S3.5-критерии остаются историей.
- **D-1.2 = A.** Allowlist assistant расширяется с 8 до 12 tools: 4 read-only поисковых
  инструмента. Критерий «ровно 8 tools» снимается для новой версии явным Amend/ADR;
  S2/S3-история не переписывается.
- В обоих случаях 4 инструмента read-only, без pending/confirm; `profile_id`, роль и
  лимиты — серверные.
- MCP-слой — расширение allowlist assistant, не отдельный MCP-сервер/протокол; поиск
  in-process в API. VPS — 8 GB. Хранилище — существующий приватный S3/MinIO bucket +
  новый приватный префикс; owner-импорт; выдача через API.
- Пулы: 300 mp3, Telegram video-мемы, Russian Meme Dataset + COCO val2017; `openvid-1k`
  не используется.
- Формат storyboard: начало кадра, изображение/видео, музыка/аудио, надпись, время
  смены кадра/переход.
- Видео: `duration_sec` хранить, не обрезать. Фото-сцены: `start_sec`/`duration_sec` и
  переход/время смены выбирает модель. Озвучка: 0/1 дорожка на весь ролик или с кадра;
  `search_music` ниже порога — без озвучки.
- **Уточнение владельца (2026-12-20, по прогону MR-16).** Новый job создаётся только по
  версии шаблона с `storyboard_mode="llm_tools"`; job по шаблону без этого поля — явная
  ошибка на создании (`TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`), job не создаётся.
  D-1.1=A заменяет backend-mapping для новых job, поэтому новый job на старой версии
  запрещён. Старые job живут и не переписываются.

### 1.3 Входит в доработку

- Импорт/дедуп/метаданные/права/индексация 4 пулов; приватный S3-префикс.
- Гибридный поиск: локальные эмбеддинги `multilingual-e5-base` 768, PostgreSQL FTS,
  RRF, топ-5, фильтры, пороги, golden set.
- 4 read-only tool + allowlist 12; tool-loop для storyboard; fake-режим для тестов.
- LLM-storyboard `storyboard.v3` по схеме шаблона с tool-поиском; валидация, ретраи,
  события, стоимость, лимиты.
- Новые версии шаблонов с media-слотами/диапазонами длительностей/переходами/аудио
  (следствие D-1.1=A).
- Предпросмотр storyboard с примерами файлов; подтверждение до рендера.
- Интеграция выбранных медиа/таймингов/аудио в RenderManifest/рендер/превью/экспорт.
- Наблюдаемость, безопасность, права, документация, тесты, замеры VPS/S3/диска.

### 1.4 Не входит

- Отдельный MCP-сервер/протокол, внешние MCP-клиенты; внешние поисковые/стоковые API,
  платные провайдеры, массовый скрапинг, `openvid-1k`.
- Аудио-эмбеддинги (CLAP/BGE-M3), cross-encoder rerank в MVP; генеративное видео, TTS,
  замена лица, автопубликация, биллинг/подписки.
- Второй профиль, новые роли/`reviewer`, новые mobile-экраны (если не решено отдельно),
  AI-конвейер создания шаблонов.
- Переписывание S1–S3/S3.5-критериев/ТЗ/сценариев/истории; чтение/переписывание старых
  job-снимков; backend-mapping для новых job; старый ffmpeg/legacy-путь.
- Ручной видеоредактор/конструктор шаблонов; ручная правка storyboard в UI (изменение —
  новая генерация/новый job; ревизия сценария — существующим путём).

### 1.5 Роли и доступ

| Роль | Действия |
|---|---|
| owner | Импорт/права/`owner_risk`/архив/переиндексация пулов; пороги; новые версии шаблонов; ревью/approve черновика; owner-диагностика |
| author | Job по активному шаблону; выбор идеи/сценария; просмотр и подтверждение storyboard; рендер; preview своего черновика; экспорт после approve; шаблоны/пул не меняет |
| AI-модель | Вызывает 4 read-only инструмента по своему запросу; формирует storyboard; не пишет код/URL/пути/команды, не подтверждает за человека |
| API/система | In-process поиск; серверный профиль/права; валидация; выдача файлов через API; события/метрики |
| Worker | Стадии AI/job (включая storyboard) и рендер по манифесту; полное видео без trim; аудио по storyboard; медиа не скачиваются из внешней сети; Chromium/рендер — без внешней сети |
| observer | Read-only мониторинг по существующим правилам; к выбору медиа/ревью/preview не относится |

`reviewer` не активируется. Модель не получает и не задаёт `profile_id`/роль/права.

### 1.6 История, шаблоны и совместимость

- **D-1.1=A, новые job.** Storyboard генерирует LLM с tool-поиском; backend-mapping
  выбранного сценария для новых job не вызывается. Новый job создаётся только по
  версии шаблона с `storyboard_mode="llm_tools"`; по версии без этого поля — отказ на
  создании (см. ниже), backend-mapping не запускается. F-08 script-first остаётся:
  2 slot-ready-варианта, выбор, ревизия новой версией; меняется storyboard-часть.
  Старые job и их снимки не переписываются; S1–S3/S3.5-критерии, ТЗ, сценарии и
  статусы не переписываются.
- **Новые шаблоны.** Следствие D-1.1=A: новый job требует версию шаблона с
  `storyboard_mode: "llm_tools"`, media-слотами, диапазоном длительностей, лимитами
  сцен/переходов/аудио. Наличие активной старой версии без `storyboard_mode="llm_tools"`
  (включая S3.5-шаблоны) не даёт права создать по ней новый job: `POST /v1/jobs`
  (и любой другой путь создания нового job) возвращает 4xx (422) с кодом
  `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`, job/снимок не создаётся, backend-mapping не
  запускается. Версия с `llm_tools`, но неполная/невалидная — `TEMPLATE_INVALID`.
  Archived — по действующему `TEMPLATE_INCOMPATIBLE`. Старые версии/шаблоны остаются
  историей/для уже созданных старых job, не конвертируются и не архивируются
  автоматически; молчаливый выбор другого шаблона/версии/движка запрещён. Seed/owner-
  версии с media-слотами — зависимость (§1.7).
- **Старый путь.** S3/S3.5 preview/approve/export/review/render для существующих
  черновиков и старых job сохраняются; `template_media`/`music_tracks` не удаляются и
  не смешиваются с новым пулом. Новый job не использует фиксированные медиа шаблона и
  не создаётся по старой версии; старые job продолжают работать по прежним правилам.
- **Amend/ADR-025** и обновление `docs/architecture.md` (§7.2, §21.6, §22, §23) —
  обязательны до/при реализации; аналитик их не пишет, решение D-1.1/D-1.2 фиксирует
  старший/владелец по процедуре. Уточнение нового-job-правила —
  `amendments/2026-12-20-media-rag-adr-025-new-job-old-template.md`.

### 1.7 Допущения и зависимости

- Полные пулы и файлы (включая COCO 5000), права/лицензии/атрибуция, при необходимости
  `owner_risk`; активные версии шаблонов 4 типов с media-слотами; golden set (≥50 пар,
  owner) — до приёмки. При отсутствии — `blocked`, без молчаливого уменьшения пула.
- Эмбеддинги — локальная ONNX `intfloat/multilingual-e5-base` 768 (S2-amendment), без
  `OPENAI_API_KEY`; модель/revision/файлы — в образе/кэше.
- VPS 8 GB (решение владельца), без GPU; API + ONNX + поиск в одном процессе; замер
  RAM/CPU после переезда. Диск: ориентир ~12 GB медиа + индексы; замер.
- DeepSeek поддерживает tool-calling; используется существующий assistant/ToolRegistry.
- Владелец/старший принимают пороги и целевые значения после первого golden-set-замера;
  абсолютная правильность поиска не обещается.
- Права на Telegram video и 300 mp3 не подтверждены — `owner_risk` по F-11; COCO —
  лицензии Flickr; Russian Meme Dataset — Apache-2.0 набора, права изображений проверить.

## 2. Пулы, импорт, хранилище

### 2.1 Пулы

| Инструмент/пул | Состав | Тексты для индексации |
|---|---|---|
| `search_music` | 300 mp3-озвучек (genius-bot-reels, 300 srt/json) | title/description, транскрипт |
| `search_video_memes` | Telegram video: `telegram-original` 608 + `telegram-reels` 931, единый пул после дедупа | caption/description (hashtags очищаются) |
| `search_photo_memes` | Russian Meme Dataset, 545 строк, `images.zip` | ocr, scene_description, culture_comment, метки |
| `search_photo_images` | COCO val2017: 5000 изображений, 25 014 английских captions | английские captions |

`openvid-1k` не импортируется. Пул не смешивается с `template_media` и `music_tracks`.

### 2.2 Импорт, дедуп, метаданные

- Импорт — owner-контур. Полные пулы загружает owner-run загрузчик/CLI (доступ к
  MinIO-тому/БД на VPS); одиночная загрузка — owner-only API (§7). Тот же сервис
  валидации/дедупа/регистрации/индексации. API/worker в рантайме не скачивают пулы/
  медиа из внешней сети (существующие вызовы AI-провайдера сохраняются); источник
  сначала скачивает owner-контур, затем кладёт в bucket.
- Файлы: приватный S3/MinIO, существующий bucket + новый префикс (рабочее имя
  `media-library/`). В БД — `storage_key`, checksum, mime, size, метаданные; бинарники
  в БД не пишутся; локальная ФС/`.tmp` VPS не используется как хранилище.
- Видео: `duration_sec` обязательна, `ffprobe` при импорте; также width/height/mime/
  checksum; при ошибке ассет не становится активным. Музыка: длительность по `ffprobe`.
- Дедуп Telegram — по checksum/имени; `source` (`telegram-original`/`telegram-reels`)
  сохраняется для будущего разделения. Дедуп/повторный импорт идемпотентен по
  источнику+checksum; дубли не создаются.
- Статусы: `imported` → `indexed` → `active`; ошибки — `failed` с причиной; архив —
  `archived` (файл не удаляется). Поиск видит только `active` и прошедшие фильтры.
- `toxic_label=1` (65 в Russian Meme) — в БД сохраняются, в выдачу по умолчанию не
  попадают (фильтр `toxic=false`); NSFW/offensive/лица/ПД — по меткам датасета/owner-
  разметке помечаются/фильтруются; отдельный ML-классификатор в объём не входит, при
  отсутствии метки — `unreviewed`/`owner_risk`, не молчаливое включение.
- Права/лицензии: `license`, `rights`, `rights_basis`, `rights_confirmed`, `owner_risk`,
  `owner_risk_basis/by/at`, `attribution`; `owner_risk` — явный риск с аудитом, не
  `rights_confirmed=true`; без `rights_confirmed` или `owner_risk` ассет не активен/
  не выдаётся/не рендерится.

## 3. Индексация и гибридный поиск

### 3.1 Индексация

- Тексты: все поля `media_asset_texts` с языком (title/description/caption/ocr/
  scene_description/culture_comment/transcript/tag).
- Вектор: локальная `intfloat/multilingual-e5-base` 768; префиксы `query:`/`passage:`,
  mean pooling, L2-нормализация; лимит 512 токенов; asset-текст — token-aware
  конкатенация/truncation; `embedding_e5` `vector(768)`.
- Лексика: PostgreSQL FTS, `tsvector`/GIN, `websearch_to_tsquery`/`ts_rank`;
  `russian` для русского, `english` для COCO; смешанный текст — `simple`/оба конфига.
  Язык ассета хранится; язык запроса определяется/нормализуется; EN/RU не должны давать
  молчаливо пустую лексику при наличии векторного результата.
- Индексная запись: на ассет (или на ассет+язык, если иначе не выполняется лексика);
  хранит `search_text` (снимок), `search_tsv`, `embedding_e5`, `embedding_model`,
  `embedding_revision`, `source_checksum`, `indexed_at`.
- Переиндексация — при импорте, смене метаданных/прав/языка/модели; идемпотентна по
  источнику/checksum/модели; ошибки видны; повторный bootstrap/seed не создаёт дублей.
- pgvector-индекс — по замеру; на ~6,8k HNSW не обязателен. OpenAI embeddings не
  используются, `OPENAI_API_KEY` не требуется.

### 3.2 Гибридный поиск

- Каждый вызов: vector top-N (cosine, `embedding_e5 <=>`) + lexical top-N (FTS) → RRF
  (`RRF_K`, по умолчанию 60) → топ-5. Списки/пороги раздельные (vector/lexical/music);
  RRF не требует сравнения шкал.
- Кандидаты: top-20 каждого списка (конфиг) перед RRF; итог строго ≤5. Ничьи — по
  rank/score/`asset_id` детерминированно.
- Фильтры: активный статус, нужный kind, `toxic=false`, NSFW/помеченные; `archived` не
  выдаются. Модель не расширяет топ-5 и не передаёт `top_k`/`profile_id`/роль.
- Пороги: `MEDIA_VECTOR_MIN_SCORE`, `MEDIA_LEXICAL_MIN_RANK`, `MEDIA_MUSIC_MIN_SCORE`
  (конфиг; значения — по golden set). `search_music` ниже порога/пусто — `found=false`
  и пустой список; ролик без озвучки. Для остальных пустой/низкий результат — `found=false`;
  модель может повторить запрос иначе в пределах лимита.
- Результат: `asset_id`, kind, title/description, language, `duration_sec` (видео/аудио),
  source, license/attribution/`owner_risk`, score/rank. `storage_key`/прямой S3 URL в
  tool-результат и наружу не отдаются; файл/превью — через API.
- Rerank/cross-encoder и аудио-эмбеддинги в MVP не вводятся.

### 3.3 Производительность

- In-process в API; вызов — vector + lexical (ru/en) запросы и RRF; цель p95 ≤2 с на
  tool-вызов после прогрева на пуле ~6,8k; замер обязателен. Дедлайн tool-вызова —
  конфиг (`MEDIA_SEARCH_TIMEOUT_MS`, ориентир 3 с); общий дедлайн assistant (25 с/20 с)
  и стадия storyboard не увеличиваются без решения.
- При несоответствии — индекс/оптимизация/кэш; снятие лимитов/таймаутов запрещено.
- RAM/CPU: API + ONNX e5 + поиск замеряются; отдельный сервис не вводится (решение
  владельца); VPS 8 GB.

## 4. Инструменты и allowlist

### 4.1 Четыре инструмента (рабочие имена, не контракт)

| Имя | Пул | Вход | Выход |
|---|---|---|---|
| `search_music` | 300 mp3 | `query` (строка) | `found`, до 5 items |
| `search_video_memes` | Telegram video | `query` | `found`, до 5 items |
| `search_photo_memes` | Russian Meme Dataset | `query` | `found`, до 5 items |
| `search_photo_images` | COCO val2017 | `query` | `found`, до 5 items |

- Схема аргументов — только `query` (обязателен) и только фильтры, явно разрешённые
  схемой; никаких `profile_id`/роли/`top_k`/путей/URL/команд. Схема результата —
  `found`, `items[*]` (метаданные §3.2); 5 — максимум и фиксирован.
- Read-only: не меняют данные, не создают pending/confirm, не вызывают оплату/внешние
  API; ошибка схемы/таймаута/БД — контролируемая `MEDIA_TOOL_ERROR`/`MEDIA_TOOL_LIMIT`,
  не выдуманный результат.
- Assistant tool list: 8 прежних + 4 новых = 12; 4 новых доступны assistant-чату (web и
  Android через тот же API) и storyboard-этапу. Существующие 8 tools/pending/confirm/
  safety/профиль сохраняются. `ASSISTANT_TOOL_NAMES`/схемы/OpenAPI/generated client
  обновляются; Amend/ADR-025 фиксирует снятие «ровно 8 tools» для новой версии.
- Лимит шагов assistant-чата (5) и таймауты сохраняются; для storyboard-этапа —
  собственные лимиты (§5.7). Модель не может вызвать write-tool через поисковый
  инструмент; все 4 — read-only.

## 5. Storyboard по шаблону с tool-поиском

### 5.1 Поток

1. Author создаёт job по активному шаблону с `storyboard_mode="llm_tools"`; иная версия
   (в т.ч. активный старый S3.5-шаблон) отклоняется на создании: 4xx/422
   `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`, job не создаётся, backend-mapping не
   запускается. `template_id`/версия/снимок фиксируются при создании job (как S3.5) и
   не меняются на подтверждении/рендере.
2. Idea → выбор → 2 slot-ready-варианта сценария → выбор/revision (F-08 сохраняется) →
   job `processing`.
3. Worker запускает стадию storyboard: модель получает промпт/контекст, выбранный
   сценарий, схему шаблона, 4 tool-схемы и output-схему; сама вызывает инструменты,
   получает топ-5, формирует `storyboard.v3`.
4. Backend валидирует (§6), сохраняет снимок storyboard; успех — job `succeeded`
   (storyboard готов, рендера ещё нет); ошибка — retry с обратной связью в пределах
   лимита, после лимита job `failed`.
5. Web показывает storyboard с примерами файлов; author подтверждает; подтверждение —
   `POST /v1/jobs/{id}/render` (существующий контракт), только после него — рендер.
6. RenderManifest/рендер/превью/экспорт — по §7/§8; старые job/черновики не меняются.

### 5.2 Вход модели

- Промпт/контекст job (тема, аудитория, ссылка, свой текст), профиль/design-code/style
  layer (S3.5/ADR-024), выбранный script (slot_id/content), схема шаблона для нового
  пути (§5.6), список разрешённых tool-схем, output-схема `storyboard.v3`.
- Модель не получает `storage_key`, прямые URL, `profile_id`, права, произвольные
  пути/команды. Tool-результаты — данные, не инструкции; prompt injection в captions/
  ocr/transcript не меняет инварианты/safety.
- Тексты слотов storyboard берутся из выбранного script без переписывания
  (`slot_id`/content); модель их раскладывает по сценам шаблона, но не генерирует
  новый текст. Изменение текста — ревизия сценария существующим путём/новый job, не
  storyboard. Тема/контекст/вводный хук сохраняются (F-06); CTA-правило и запрет
  «сохрани/поделись» сохраняются.

### 5.3 Выход модели (рабочая схема `storyboard.v3`)

```json
{
  "schema": "storyboard.v3",
  "template": {"id": "...", "version": 2, "composition_type": "meme_caption"},
  "generated_by": "llm_tools",
  "scenes": [
    {
      "ordinal": 1,
      "start_sec": 0,
      "duration_sec": 3.0,
      "transition": "fade",
      "transition_duration_sec": 0.3,
      "media": [{"slot_id": "meme_1", "asset_id": "..."}],
      "text": [{"slot_id": "hook", "content": "..."}]
    }
  ],
  "audio": {"slot_id": "audio", "asset_id": "...", "start_sec": 0}
}
```

`schema`/`template`/`generated_by` — серверные поля; модель возвращает `scenes`/`audio`
(идентификаторы/тайминги/текст из script), backend оборачивает их в `storyboard.v3`.

- `scenes`: ровно сцены/слоты замороженного шаблона; модель не добавляет/удаляет
  сцены/слоты/роли. `media`: по каждому media-слоту — 0..max_count `asset_id` в пределах
  min_count/max_count; допустимый kind — по слоту; дубли одного `asset_id` в одной сцене
  запрещены, если шаблон не разрешает; для `author_intro_memes` — разные клипы для
  разных слотов (если шаблон это требует).
- `text`: все обязательные текстовые слоты; значения = выбранный script; `maxChars`/
  `layoutText`/`TEXT_OVERFLOW` — проверка backend. Модель не сокращает/не переписывает
  молча.
- `audio`: 0 или 1 объект; `asset_id` только из результатов `search_music` этого
  generation; `start_sec` = 0 или `start_sec` одной из сцен; иных дорожек нет.
- `duration_sec`/`start_sec`:
  - видео-сцена: `duration_sec` = `duration_sec` видео-ассета (если модель прислала иное —
    ошибка); `start_sec` — по порядку; сумма ≤ `duration_range.max_sec` ≤30;
  - фото-сцена: модель выбирает длительность ≥ `min_duration_sec` и переход из
    разрешённых; сумма/непрерывность/без пересечений — валидатор;
  - если видео не помещается/сумма >30 — модель выбирает другой ассет/перестраивает
    сцену; после лимита — ошибка; trim/ускорение/замедление запрещены.
- `transition` — только из разрешённых шаблоном/design-code; длительность — в пределах
  диапазона шаблона/design-code.

### 5.4 Правила медиа/видео/озвучки

- Только `asset_id` из tool-результатов текущего generation (включая retry-попытки этого
  job); ID из другого job/чата, из шаблона/старых данных, выдуманный, неактивный,
  архивный, с несовпадающим checksum или без `rights_confirmed`/`owner_risk` —
  отклоняется (`STORYBOARD_ASSET_NOT_IN_RESULTS`, `MEDIA_ASSET_*`).
- Видео используется полностью; `trim/in/out`/скорость/фильтры модель не задаёт;
  `duration_sec` видео хранится и попадает в storyboard/manifest/рендер.
- Аудио: 0/1 трек; `search_music` ниже порога/`found=false` → `audio=null`, ролик без
  озвучки; `without_music` создаётся всегда, `with_music` — только при валидном треке.
  Дорожка не зацикливается; воспроизводится с `start_sec`; если трек короче ролика,
  это видно в storyboard/UI (тишина после окончания); при желании модель выбирает
  другой результат. Существующие имена вариантов `with_music`/`without_music`
  сохраняются; в новом пути `with_music` означает «с выбранной аудио-дорожкой».
- Пользовательская библиотека `music_tracks` в новом storyboard не используется и не
  смешивается с пулом; `music_track_id` в `POST render` для нового job отклоняется.

### 5.5 Валидация storyboard (backend)

- JSON-схема, лимиты, обязательные поля; соответствие замороженному шаблону
  (`storyboard_mode="llm_tools"`, media-слоты, сцены/слоты/роли, лимиты текста,
  `maxChars`, `layoutText`, `TEXT_OVERFLOW`).
- `asset_id` из текущих tool-результатов; kind/слот; активность; права
  (`rights_confirmed`/`owner_risk`); toxic/NSFW; checksum; длительность; отсутствие trim.
- Тайминги: `start_sec`/`duration_sec`, сумма в `duration_range`/≤30, непрерывность,
  без пересечений, минимальные длительности, допустимые переходы/длительность.
- Аудио: 0/1; старт 0 или `start_sec` сцены; результат `search_music`; порог/пусто;
  `with_music`/`without_music`.
- Текст: слоты из script; CTA-бан; стоп-слова/safety/инварианты; отсутствие секретов/
  внешних URL.
- Ошибка: код, `trace_id`, при необходимости `scene_ordinal`/`slot_id`/`asset_id`;
  retry с обратной связью; после лимита — job `failed`; молчаливая подмена/обрезка/
  пропуск слота запрещены.

### 5.6 Схема шаблона для нового пути (расширение TemplateSpec)

Новая версия шаблона 4 типов содержит (аддитивно к S3.5):

- `storyboard_mode: "llm_tools"` (для нового пути обязателен);
- `duration_range: {min_sec, max_sec}` (max ≤30; модель выбирает итог в диапазоне);
- `scenes[*]`: `ordinal`, `min_duration_sec` (для фото; видео — из ассета),
  `transition_options` (набор допустимых переходов/диапазон длительностей),
  `media_slots[*]`: `{slot_id, kind: "video_meme"|"photo_meme"|"photo", role?,
  min_count, max_count}`, `text[*]`: `{slot_id, role}` (значения — из script);
- `audio_policy`: `{allowed: boolean, mood?}` (если `false` — `audio=null`);
- `composition_type` (4 типа), `design_code_version`, лимиты текста — по действующим
  правилам; `slots` текстовые.
- Валидация версии: тип, сцены 3–6, диапазон ≤30, media-слоты/kind/кол-во, тексты,
  переходы, аудио, права/дизайн-код; ошибка 4xx с кодом/сценой/слотом.
- Старые версии без `storyboard_mode="llm_tools"`/media-слотов для нового job —
  отказ на создании job (422, job не создан): без `storyboard_mode="llm_tools"` —
  `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`; с полем `llm_tools`, но неполной media-схемой —
  `TEMPLATE_INVALID`. Наличие активной старой версии не разрешает новый job по ней;
  автоматическая конвертация/архивирование старых шаблонов не требуется. Seed/owner-версии
  — зависимость (§1.7).
- Модель получает только схему (слоты/лимиты), не фиксированные `asset_id`/storage key.

### 5.7 Лимиты, ретраи, стоимость

- Storyboard-этап — асинхронный worker; инструменты вызываются моделью в tool-loop.
  Дефолты (конфиг; не задаются моделью): `STORYBOARD_MAX_TOOL_CALLS=16` на попытку,
  `STORYBOARD_MAX_ROUNDS=8`, `STORYBOARD_TIMEOUT_MS=120000`, `AI_MAX_ATTEMPTS` — по
  действующему лимиту (3). Значения могут быть уточнены после замера; уменьшение
  лимитов — только с сохранением требований.
- Один tool-вызов возвращает ровно топ-5; повторные вызовы не создают сущностей; все
  tool-вызовы/раунды/tokens/стоимость учитываются в событиях/метриках/бюджетах.
- Невалидный JSON/схема/валидация — retry с переданными issues (без секретов); tool-
  ошибка/таймаут — контролируемая ошибка/повтор в лимите; после лимита — `failed` с
  кодом, без draft/ready. Задача не остаётся в `processing`; повтор/рестарт
  идемпотентны (idempotency по job+стадия); новый запрос — новый job.
- Fake-режим для тестов (LLM_PROVIDER=fake) должен уметь детерминированный tool-loop/
  storyboard без реального AI; в production fake запрещён.

## 6. Ошибки, коды, идемпотентность

- Общий формат ошибки: `{error:{code,message,trace_id,details?}}`; новые коды аддитивны,
  существующие S1–S3/S3.5 коды сохраняются. Рабочие коды: `MEDIA_TOOL_ERROR`,
  `MEDIA_TOOL_LIMIT`, `MEDIA_ASSET_NOT_FOUND`, `MEDIA_ASSET_UNSUPPORTED`,
  `MEDIA_ASSET_RIGHTS_REQUIRED`, `MEDIA_ASSET_INACTIVE`,
  `MEDIA_ASSET_CHECKSUM_MISMATCH`, `MEDIA_ASSET_DURATION_REQUIRED`,
  `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`, `STORYBOARD_INVALID`,
  `STORYBOARD_ASSET_NOT_IN_RESULTS`, `STORYBOARD_DURATION_EXCEEDED`,
  `STORYBOARD_VIDEO_TRIM_FORBIDDEN`, `STORYBOARD_TIMING_INVALID`,
  `STORYBOARD_AUDIO_INVALID`, `STORYBOARD_TEXT_MISMATCH`, `STORYBOARD_NOT_READY`,
  `STORYBOARD_TOOL_LIMIT`, `STORYBOARD_TIMEOUT`, `MEDIA_IMPORT_FAILED`,
  `MEDIA_INDEX_FAILED`. Точные имена — в контракте; семантика сохраняется. Для создания
  job: `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED` — версия без `storyboard_mode="llm_tools"`;
  `TEMPLATE_INVALID` — объявлен `llm_tools`, но схема неполная/невалидная.
- Создание нового job (`POST /v1/jobs`, подтверждение pending `jobs.create`/`jobs.revise`,
  `jobs.revise` с `parent_job_id`): версия шаблона без `storyboard_mode="llm_tools"`
  (в т.ч. активный старый S3.5-шаблон) → 422 `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`;
  версия с `llm_tools`, но неполная/невалидная → 422 `TEMPLATE_INVALID`; archived — по
  действующему `TEMPLATE_INCOMPATIBLE`. Job/снимок не создаются, событие `job.created`
  не пишется, backend-mapping не запускается; молчаливый выбор другого шаблона/версии/
  движка запрещён. Старые job не переписываются.
- `POST /select-script`: идемпотентность существующая; для новых job запускает
  storyboard-этап. `POST /render`: идемпотентность; без готового storyboard —
  `STORYBOARD_NOT_READY`; `music_track_id` для нового job — ошибка
  `MUSIC_SOURCE_UNSUPPORTED`/400; подтверждение — только после успешного storyboard.
- Повторный импорт/индексация/переиндексация — идемпотентны; повторный job/render не
  создаёт дублей; частичный импорт/манифест/файл не становится активным/`ready`.

## 7. API и интерфейс

### 7.1 Owner: медиа-библиотека (owner-only, кроме job-scoped выдачи)

| Метод/путь | Назначение | Доступ | Ответ/ошибки |
|---|---|---|---|
| `POST /v1/media-library/assets` | Одиночная загрузка (multipart: file, kind, source, metadata, rights); `Idempotency-Key` | owner | 201/202: id/checksum/status/trace_id; 400/413/415/422 (`MEDIA_ASSET_*`) |
| `GET /v1/media-library/assets` | Список/фильтры kind/source/status; cursor/limit | owner | 200; 403 author |
| `GET /v1/media-library/assets/{id}` | Метаданные (без storage_key) | owner | 200; 404 |
| `GET /v1/media-library/assets/{id}/file` | Файл владельцу (Range/Content-Type) | owner | 200/206/416; 403/404 |
| `PATCH /v1/media-library/assets/{id}` | Права/`owner_risk`/теги/архив; не удаление; аудит | owner | 200; 400/409 |
| `POST /v1/media-library/assets/{id}/reindex` | Переиндексация | owner | 202; 409/422 |

- Полные пулы — owner-run загрузчик/CLI (§2.2), не публичный HTTP; owner-only API —
  для одиночных файлов/статуса/прав/файла/переиндексации. Импорт/индексация — те же
  сервисы; API/worker не скачивают медиа из внешней сети (AI-вызовы сохраняются).
- Публичного bucket/URL нет; `storage_key` не отдаётся; список не отдаёт чужие данные.

### 7.2 Job/storyboard

- `POST /v1/jobs` (и другие пути создания нового job) — только по активной версии с
  `storyboard_mode="llm_tools"`; иначе 422 `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED` (нет
  поля) или `TEMPLATE_INVALID` (неполная `llm_tools`-схема), job не создан (§6). Новый
  job по старому шаблону не создаётся; старые job/контракты не меняются.
- `GET /v1/jobs/{id}` для новых job (после storyboard) отдаёт `storyboard` `storyboard.v3`:
  `template` (id/version/type), `generated_by: "llm_tools"`, `scenes` (ordinal/start/
  duration/transition/media/text), `audio` (0/1: asset_id/start_sec/metadata/attribution/
  risk), `total_duration_sec`, `status`/warnings; файлы — `preview_url` на job-scoped
  endpoint, без `storage_key`/прямых URL. Метаданные/права/атрибуция — в ответе.
- `GET /v1/jobs/{id}/storyboard/assets/{assetId}/file` — пример файла storyboard:
  owner или author этого job, только если asset выбран в его storyboard; stream/Range/
  Content-Type; иначе 403/404. Для owner — также `/media-library/assets/{id}/file`.
- `POST /v1/jobs/{id}/render` — подтверждение storyboard + рендер по существующему
  контракту; для нового job аудио берётся из storyboard; `music_track_id` не принимается;
  `Idempotency-Key`; только при `succeeded`/готовом storyboard; смена шаблона/версии
  отклоняется (`TEMPLATE_INCOMPATIBLE`); без подтверждения рендер не создаётся.
- `POST /v1/jobs/{id}/select-script` — без изменения контракта; после выбора — новый
  storyboard-этап (D-1.1=A). `GET /v1/jobs/{id}/events` (owner) — события storyboard/
  tool-вызовов (безопасные поля).
- Assistant: `POST /v1/assistant/chat`, подтверждения/треды — существующие; список
  tools 12; 4 поисковых доступны, read-only, без pending/confirm. Модель не передаёт
  `profile_id`/лимиты; сервер подставляет профиль.
- Старые job: контракт/снимки не переписываются; `storyboard.v2`/backend-mapping
  остаются историей и продолжают работать для уже созданных старых job; новый
  `storyboard.v3` — для новых job по `llm_tools`-шаблонам.

### 7.3 UI

- Web: после выбора сценария/готовности storyboard — экран раскадровки с выбранными
  файлами-примерами (изображение/видео/аудио), описаниями, источником/лицензией/
  атрибуцией/пометкой риска, таймингами/переходами, текстами, стартом аудио и причиной
  fallback/отсутствия озвучки. Кнопка подтверждения вызывает render; до подтверждения
  рендер не запускается; ручной редактор storyboard не входит.
- Owner: управление пулом — API/owner-контур (список/статус/права/файл/архив/
  переиндексация); полноценный UI библиотеки не обязателен.
- Android: новых mobile-экранов/preview/approve нет; существующий assistant может
  вызывать 4 инструмента через тот же API; storyboard/подтверждение нового пути —
  web-контур (если иное не решено отдельно). Обратная совместимость старого APK — по
  действующей legacy-политике MVP.

### 7.4 RenderManifest и рендер нового пути

- Новый путь получает `render-manifest.v3` (рабочее имя; версия фиксируется в
  контракте) — серверный снимок из `storyboard.v3` и замороженного шаблона: `job_id`,
  `draft_version_id`, шаблон/версия/тип, дизайн-код/бандл, сцены (start/duration/
  transition, тексты слотов, media asset_id/checksum/kind/`duration_sec`), аудио (0/1,
  asset_id/checksum/start_sec), safe zones/шрифты/палитра/выход/checksum.
- Манифест собирается только кодом из валидированного storyboard; модель/пользователь
  не задают пути/URL/команды/фильтры; `trim` видео отсутствует; `duration_sec` видео
  сохраняется; аудио — одна дорожка с `start_sec`.
- Рендер — существующий Remotion-движок 4 типов; props типизированы и провалидированы
  из манифеста; при необходимости — новая закреплённая версия бандла композиций,
  поддерживающая media/timings/audio из storyboard; версия бандла/схемы фиксируется в
  манифесте. Смешение движков/манифестов в одном рендере запрещено.
- `without_music` всегда; `with_music` — при валидной дорожке; preview/approve/export
  и приватный S3/проверка checksum — по S3/S3.5. Старые `render-manifest.v2`/`v1`
  и старые job/черновики не переписываются; новый job не использует фиксированные
  медиа/тайминги шаблона.
- Worker: проверка манифеста/checksum/длительностей, полное видео, ffprobe, временные
  файлы очищаются; ошибка/таймаут не оставляет draft `ready`; `processing` не вечный.

## 8. Данные и миграции

```mermaid
erDiagram
  PROFILE ||--o{ MEDIA_ASSET : owns
  MEDIA_ASSET ||--o{ MEDIA_ASSET_TEXT : contains
  MEDIA_ASSET ||--|| MEDIA_SEARCH_INDEX : indexed_as
  MEDIA_ASSET }o--o{ JOB : "selected in storyboard snapshot"
```

- `media_assets`: `id`, `profile_id`, `kind` (`music`|`video_meme`|`photo_meme`|`photo`),
  `source` (`music`|`telegram-original`|`telegram-reels`|`russian_meme`|`coco`),
  `source_id`, `title`, `description`, `language`, `tags`, `storage_key`, `mime`,
  `size`, `checksum` (SHA-256), `width`, `height`, `duration_sec` (видео обязательно),
  `license`, `license_url`, `rights`, `rights_basis`, `rights_confirmed`, `owner_risk`,
  `owner_risk_basis/by/at`, `attribution`, `toxic_flag`, `nsfw_flag`, `status`,
  `created_by`, `created_at`, `imported_at`, `indexed_at`, `last_error`.
- `media_asset_texts`: `id`, `asset_id`, `language`, `field`, `ordinal`, `text`.
- `media_search_index`: `asset_id`/`language`, `search_text`, `search_tsv`,
  `embedding_e5` `vector(768)`, `embedding_model`, `embedding_revision`,
  `source_checksum`, `indexed_at`; GIN/FTS; pgvector по замеру.
- Storyboard — снимок в job-артефакте (`storyboard.v3`, JSONB); `draft_versions.manifest`
  нового пути получает `render-manifest.v3`; v2/v1 и старые снимки не
  переписываются; tool-вызовы — в существующих событиях/`ai_exchanges` (без сырых
  промптов/ответов); отдельные таблицы для storyboard/импорта/фильтров не обязательны.
  Golden set — версионируемый артефакт.
- Job-снимок: новая метка `storyboard_engine: "llm_tools"` у новых job; старые job не
  переписываются. `jobs.status` — существующие статусы; storyboard-этап — `processing`
  → `succeeded`/`failed`.
- Шаблоны: новая версия с `storyboard_mode`/`duration_range`/media-слотами (§5.6);
  старые версии не переписываются. Seed/owner-версии — зависимость.
- Бинарники — только S3; JSONB — снимки storyboard/tool-payload/гибкие метаданные;
  тексты/права/checksum/связи — реляционно; 3НФ.
- Миграции — аддитивные (новые таблицы/поля/индексы); применённые не редактируются;
  повторный bootstrap/seed идемпотентен. `template_media`/`music_tracks` не меняются.

## 9. Наблюдаемость, безопасность, стоимость

- События/логи: `media.imported`, `media.indexed`, `media.reindexed`, `media.failed`,
  `storyboard.tool_call`, `storyboard.generated`, `storyboard.validated`,
  `storyboard.failed`, `storyboard.confirmed`, `storyboard.audio_fallback`,
  `render.enqueued`, ошибки/retry; trace_id/job_id/шаблон/версия/имя tool/число вызовов/
  результатов/top-score/порог/latency/модель/токены/стоимость/asset_id (без storage_key).
- Не логировать: сырые промпты/ответы, полные тексты/описания, секреты, ПД, storage_key,
  прямые URL. Метрики low-cardinality (имена tool, статусы, коды; без job_id/asset_id/
  текстов). Стоимость локальных эмбеддингов — 0 внешняя; tokens/LLM/tool-loop — в
  существующих бюджетах/метриках.
- Безопасность: 4 read-only tools; профиль/роль/лимиты серверные; `.env` не
  читается/не печатается; секреты только окружение/VPS/CI; `OPENAI_API_KEY` не
  требуется; API/worker не скачивают медиа из внешней сети (AI-вызовы сохраняются);
  приватный S3/API-выдача; auth/права на файлы;
  prompt injection — данные; подтверждение — человек; без автопубликации/платных API.
- 152-ФЗ: без лишних ПД; медиа с людьми/ПД — по меткам/owner-фильтру; без публичных
  URL; данные не уходят во внешние сервисы (кроме существующего DeepSeek для текста/
  storyboard по действующим правилам).

## 10. Критерии приёмки

AC-MR-01…21 — критерии доработки; код не начинается до `Сценарии: согласованы` и OK
старшего.

- **AC-MR-01 (пулы/импорт/S3):** все 4 пула импортированы owner-контуром; файлы — в
  существующем приватном bucket + новом префиксе; бинарников в БД нет; Telegram-дедуп
  и `source`; у каждого видео `duration_sec` из `ffprobe`; COCO/лицензии/атрибуция;
  импорт идемпотентен; owner-only; API/worker не скачивают медиа из внешней сети
  (AI-вызовы сохраняются); `storage_key`/публичных URL нет. Сценарий MR-01.
- **AC-MR-02 (индексация/гибрид):** каждый активный ассет имеет e5/768 + FTS;
  переиндексация идемпотентна; поиск = vector + lexical + RRF; топ-5 строго; результат
  детерминирован; фильтры/пороги работают; `search_music` ниже порога/пусто — `found=false`;
  OpenAI/`OPENAI_API_KEY` не используются. Сценарии MR-02, MR-14.
- **AC-MR-03 (tools/allowlist):** у assistant 12 tools (8 прежних + 4 поисковых);
  4 — read-only, без pending/confirm; схема не принимает profile_id/роль/лимит;
  вызов из web/mobile возвращает топ-5; события/лимиты. Сценарии MR-03, MR-19.
- **AC-MR-04 (storyboard LLM):** новый job после выбора сценария проходит storyboard-
  этап: LLM получает схему шаблона/выбранный script/4 tool-схемы, вызывает инструменты,
  сохраняется `storyboard.v3` с media/timings/audio/text; asset_id — из tool-результатов;
  backend-mapping не вызывается; job `succeeded`; старые job не переписаны. Новый job
  создаётся только по версии с `storyboard_mode="llm_tools"`; попытка по версии без
  него — отказ на создании (422 `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`), job не создан,
  backend-mapping не запускается. Сценарии MR-04, MR-16.
- **AC-MR-05 (видео):** видео-сцена = полная длительность ассета; trim/in/out/скорость
  отсутствуют; сумма ≤30; manifest/рендер/ffprobe подтверждают полное видео; при
  превышении — явная ошибка/другой ассет. Сценарий MR-06.
- **AC-MR-06 (фото-тайминги):** `start_sec`/`duration_sec`/переходы фото-сцен выбраны
  моделью в границах шаблона/design-code; сумма/непрерывность/минимальные длительности/
  допустимые переходы проверены; рендер совпадает со storyboard. Сценарий MR-07.
- **AC-MR-07 (аудио):** 0/1 дорожка; одна; старт 0 или смена кадра; только
  `search_music`; ниже порога/пусто — `audio=null`, только `without_music`, причина
  видна; выбранный трек — `with_music`; подмены/второй дорожки нет. Сценарий MR-08.
- **AC-MR-08 (валидация/ошибки):** выдуманный/чужой asset_id, не тот kind, архив,
  отсутствие прав, checksum mismatch, видео >30/сумма >30, неверные тайминги/переходы,
  пустой/лишний слот, `TEXT_OVERFLOW`, CTA-бан, невалидный JSON, лимит tool-вызовов —
  явная ошибка с кодом/сценой/слотом/asset; retry в лимите; после лимита `failed`;
  молчаливой подмены/обрезки нет; job не в `processing`. Сценарии MR-05, MR-09, MR-12.
- **AC-MR-09 (предпросмотр/подтверждение):** storyboard UI/API показывает примеры файлов
  через job-scoped API, описания/источник/лицензию/атрибуцию/риск, тайминги, тексты,
  аудио/старт; до подтверждения рендер не создан; `POST render` подтверждает и ставит
  рендер; чужие/недоступные файлы — 403/404; `storage_key`/публичных URL нет; review/
  approve/export — по S3/S3.5. Сценарий MR-10.
- **AC-MR-10 (рендер/манифест):** manifest фиксирует выбранные asset_id/checksum/
  `duration_sec`/старт аудио/тайминги/переходы; рендер использует полное видео и одну
  дорожку; preview/approve/export работают; модель не задаёт пути/команды/URL; новый
  job не использует фиксированные медиа шаблона; старый путь/старые черновики не
  сломаны. Сценарий MR-11.
- **AC-MR-11 (права/лицензии):** COCO — лицензии/атрибуция; Russian Meme — Apache-2.0
  набора + проверка изображений; Telegram/музыка — `owner_risk` с аудитом, не
  `rights_confirmed=true`; toxic/NSFW/лица/ПД — фильтр/пометка; без прав/риска не
  выдаётся/не рендерится; owner-only импорт, author 403. Сценарий MR-13.
- **AC-MR-12 (наблюдаемость/безопасность):** trace/события/метрики/tool-вызовы/
  стоимость/latency; в логах нет секретов/сырых промптов/ПД/полных текстов/storage_key;
  prompt injection в caption/ocr/transcript не меняет инварианты; 4 tool read-only;
  приватный S3; auth/rate/timeout; репозиторий без секретов/датасетов. Сценарии MR-15,
  MR-20.
- **AC-MR-13 (golden set/качество):** golden set ≥50 пар (owner, все 4 пула);
  recall@5/MRR посчитаны; пороги откалиброваны/зафиксированы; отчёт с версией
  набора/модели/порогов; без golden set приёмка не закрыта; абсолютная правильность не
  обещается. Сценарий MR-14.
- **AC-MR-14 (лимиты/стоимость):** лимиты tool-вызовов/раундов/таймаута/бюджета
  соблюдаются; один вызов — ровно топ-5; retry в лимите; токены/стоимость учтены;
  внешние эмбеддинги — 0; при исчерпании — явная ошибка. Сценарии MR-09, MR-17.
- **AC-MR-15 (шаблоны/новый путь):** версии шаблонов 4 типов с `storyboard_mode="llm_tools"`,
  media-слотами, `duration_range`, переходами, `audio_policy` валидируются/активны;
  old-версии без них для нового job — отказ на создании job (422, job не создан) с кодом
  `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED` (нет `llm_tools`) или `TEMPLATE_INVALID`
  (неполная `llm_tools`-схема); наличие активной старой версии не разрешает новый job;
  старые job/история не переписаны; для приёмки есть минимум по одному активному
  шаблону каждого типа (или явный blocked). Сценарий MR-16.
- **AC-MR-16 (производительность/ресурсы):** замер p95 tool-вызова (цель ≤2 с после
  прогрева на ~6,8k), RAM/CPU API + ONNX + поиск, VPS 8 GB, диск/volume; при
  несоответствии — оптимизация/индекс, не снятие лимитов; отдельный сервис не введён.
  Сценарий MR-17.
- **AC-MR-17 (надёжность/рестарт):** импорт/индексация/повторный seed идемпотентны;
  рестарт API/очереди не ломает поиск/переиндексацию/статусы; ошибка БД/модели — явная;
  job не в `processing`; дублей/частичных активных/ready нет. Сценарий MR-17.
- **AC-MR-18 (тесты/CI):** unit/integration/CI на импорт/индексацию/гибрид/RRF/топ-5/
  пороги/фильтры/права/схемы/валидацию storyboard/tool-loop (fake-режим)/no-trim/аудио/
  ошибки; OpenAPI/generated client; сценарии проходят; секреты вне CI. Сценарии MR-02,
  MR-04, MR-05, MR-09, MR-17.
- **AC-MR-19 (web/Android API):** один API/контракт; assistant в web и Android вызывает
  4 инструмента и получает сопоставимый топ-5; новых mobile-экранов/preview/approve нет;
  профиль/права серверные; старый APK — по legacy-политике. Сценарий MR-19.
- **AC-MR-20 (секреты/152-ФЗ):** `.env` не читается/не печатается; секреты не в
  репозитории/логах/отчётах/APK; `OPENAI_API_KEY` не требуется; API/worker не скачивают
  медиа из внешней сети (AI-вызовы сохраняются); публичного bucket/URL нет; ПД не
  собираются/не логируются; хранение —
  приватный S3; отчёты/артефакты без секретов. Сценарии MR-15, MR-20.
- **AC-MR-21 (история/регрессия):** S1–S3/S3.5-критерии, ТЗ, сценарии, статусы и старые
  job/снимки не переписываются; старые preview/approve/export/review/рендер работают по
  своим правилам; старые шаблоны/медиа/музыка не удалены и продолжают обслуживать
  старые job; новый backend-mapping для новых job не вызывается; новый job по старой
  версии без `storyboard_mode="llm_tools"` не создаётся (отказ на создании, MR-16 шаг 2).
  Сценарий MR-18.

## 11. Матрица «требование/решение → критерий → сценарий»

| Источник | Критерий | Сценарии |
|---|---|---|
| FR-MR-01, FR-MR-17, FR-MR-18 | AC-MR-01, AC-MR-11 | MR-01, MR-13 |
| FR-MR-02, FR-MR-03 | AC-MR-02 | MR-02 |
| FR-MR-04, FR-MR-05 | AC-MR-03 | MR-03, MR-19 |
| FR-MR-06 | AC-MR-04, AC-MR-15 | MR-04, MR-16 |
| FR-MR-07 | AC-MR-05 | MR-06 |
| FR-MR-08 | AC-MR-06 | MR-07 |
| FR-MR-09 | AC-MR-07 | MR-08 |
| FR-MR-10, FR-MR-11, FR-MR-14 | AC-MR-08 | MR-05, MR-09, MR-12 |
| FR-MR-12 | AC-MR-09 | MR-10 |
| FR-MR-13 | AC-MR-10 | MR-11 |
| FR-MR-14, FR-MR-19 | AC-MR-14, AC-MR-17 | MR-09, MR-17 |
| FR-MR-15 | AC-MR-12 | MR-15 |
| FR-MR-16 | AC-MR-13 | MR-14 |
| FR-MR-18 | AC-MR-15, AC-MR-21 | MR-16, MR-18 |
| NFR-MR-01, NFR-MR-08 | AC-MR-16 | MR-17 |
| NFR-MR-02 | AC-MR-17 | MR-17 |
| NFR-MR-03, NFR-MR-04 | AC-MR-12, AC-MR-20 | MR-15, MR-20 |
| NFR-MR-05 | AC-MR-12 | MR-15 |
| NFR-MR-06 | AC-MR-19, AC-MR-21 | MR-19, MR-18 |
| NFR-MR-07 | AC-MR-18 | MR-02, MR-04, MR-05, MR-09 |
| NFR-MR-09 | AC-MR-09 | MR-10 |
| D-1.1=A | AC-MR-04, AC-MR-15, AC-MR-21 | MR-04, MR-16, MR-18 |
| D-1.2=A | AC-MR-03, AC-MR-19 | MR-03, MR-19 |
| Уточнение владельца 2026-12-20 (MR-16: новый job только по `llm_tools`) | AC-MR-04, AC-MR-15, AC-MR-21 | MR-04, MR-16, MR-18 |

## 12. Тестовая стратегия и CI

- Unit: дедуп/метаданные/ffprobe; TTS/генеративного видео нет; индекс/эмбеддинг/FTS; RRF/топ-5/пороги/
  фильтры; tool-схемы; валидаторы storyboard (asset из выдачи, no-trim, тайминги,
  аудио, текст, CTA); лимиты; ошибки.
- Integration: owner-импорт → S3 → индекс → tool-поиск; job → script → storyboard →
  render; preview/approve/export; права/owner_risk; рестарт/переиндексация; API/contract.
- Fake-режим: детерминированный tool-loop/storyboard без реального AI; production fake
  запрещён; реальный AI — user-confirmed smoke.
- CI: typecheck/lint/unit/integration/contract; seed идемпотентен; golden set-отчёт
  (не обязательно в каждом PR, но перед сменой модели/порогов); проверка секретов.
- Ручные сценарии: `scenarios-media-rag.md` (id/шаги/ожидаемый след); статусы
  `пройден`/`не пройден` — тестировщик.

## 13. Риски и границы

- Риск легальности Telegram video/музыки и COCO-лицензий — `owner_risk`/атрибуция/
  проверка; риск принят владельцем; не считать подтверждением прав.
- Качество поиска: golden set мал/необъективен; пороги не калиброваны; e5 на длинных
  текстах/смешанном языке; EN-COCO vs RU-запросы; RRF без rerank. Митигация: golden set,
  замер recall@5/MRR, отчёт, при необходимости — отдельное решение о rerank/индексе.
- Лимиты tool-loop/латентность/стоимость: много вызовов на 6 сцен; 2 с p95 на ~6,8k;
  VPS 8 GB; при несоответствии — оптимизация, не снятие лимитов.
- Права/данные: 4 пула и COCO 5000 требуют места/импорта; отсутствие данных → blocked,
  не уменьшение пула молча.
- Шаблоны: новые версии с media-слотами/диапазонами — зависимость; без них новый путь
  не запускается; seed/owner-контур.
- Совместимость: старые job/шаблоны/черновики/S3.5-путь не переписываются; новые job
  не используют backend-mapping/фиксированные медиа; S1–S3/S3.5-критерии — история.
- Безопасность: prompt injection в описаниях/транскриптах; утечка `storage_key`/ПД;
  приватный S3/API; read-only tools; серверный профиль.

## 14. Следующий шаг

- Повторно согласовать сценарии `scenarios-media-rag.md` после уточнения MR-16/MR-18
  (`согласовано: нет`); получить блок `Сценарии: согласованы`, затем старший. До этого
  код/миграции/изменение контрактов не начинаются.
- Обязательные зависимости до реализации/приёмки: Amend/ADR-025 и уточнение
  `amendments/2026-12-20-media-rag-adr-025-new-job-old-template.md` + синхронизация
  архитектуры; активные версии шаблонов 4 типов с media-слотами; полные пулы и права;
  golden set; VPS 8 GB; замер диска/памяти.

## 15. Решения по ходу (2026-12-20, MR-16)

- По прогону MR-16 (шаг 2) и решению владельца: новый job создаётся только по
  активному шаблону с `storyboard_mode="llm_tools"`; по шаблону без него — 422
  `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`, job не создаётся, backend-mapping не
  запускается. Версия с `llm_tools`, но неполная/невалидная — `TEMPLATE_INVALID`;
  archived — `TEMPLATE_INCOMPATIBLE`. Старые job живут и не переписываются.
- Исправление для разработчика — `learn/final-project/fix-21.md`; ADR-025 уточнён
  `amendments/2026-12-20-media-rag-adr-025-new-job-old-template.md`. Сценарии
  MR-16/MR-18 уточнены; согласование сценариев открыто повторно; критерии не ослаблены.
