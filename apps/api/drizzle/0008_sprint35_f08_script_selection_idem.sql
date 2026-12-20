-- Sprint 3.5 / fix-03b (F-08): идемпотентность выбора сценария отдельно от ревизии.
-- Ранее select-script перезаписывал idempotency_key/request_hash строки
-- job_script_variants, где хранился ключ ревизии; повтор revise с тем же
-- Idempotency-Key после выбора давал 409 JOB_STATE_CONFLICT вместо replay 201.
-- Ключи/хеши выбора вынесены в отдельные nullable-колонки, ключи ревизии
-- остаются в idempotency_key/request_hash. Применённая миграция 0007 не
-- редактируется; миграция идемпотентна (IF NOT EXISTS / WHERE).
ALTER TABLE "job_script_variants" ADD COLUMN IF NOT EXISTS "selection_idempotency_key" text;
--> statement-breakpoint
ALTER TABLE "job_script_variants" ADD COLUMN IF NOT EXISTS "selection_request_hash" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "job_script_variants_job_selection_idempotency_uq"
  ON "job_script_variants" USING btree ("job_id", "selection_idempotency_key")
  WHERE "selection_idempotency_key" IS NOT NULL;
--> statement-breakpoint
-- Для уже выбранных строк старый ключ в idempotency_key — ключ выбора
-- (select-script его перезаписывал): переносим в колонки выбора и очищаем
-- колонки ревизии, чтобы ключи не смешивались. Потерянный ключ ревизии
-- восстановить нельзя; на чистой БД и в тестах шаг ничего не меняет.
UPDATE "job_script_variants"
SET "selection_idempotency_key" = "idempotency_key",
    "selection_request_hash" = "request_hash",
    "idempotency_key" = NULL,
    "request_hash" = NULL
WHERE "selected_at" IS NOT NULL
  AND "idempotency_key" IS NOT NULL;
