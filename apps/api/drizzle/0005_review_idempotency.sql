-- S3 (Day 33): идемпотентность POST /v1/review/{draftVersionId}/decision
-- (TZ §4 требует Idempotency-Key). Только аддитивные nullable-колонки:
-- старые reviews (если есть) остаются валидными, уникальность решения по версии
-- по-прежнему обеспечивает reviews_draft_version_uq.
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "idempotency_key" text;
--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "request_hash" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reviews_decided_by_idempotency_uq"
  ON "reviews" USING btree ("decided_by", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reviews_idempotency_idx"
  ON "reviews" USING btree ("decided_by", "idempotency_key");
