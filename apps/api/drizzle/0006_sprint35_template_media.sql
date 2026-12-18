-- Sprint 3.5 (Remotion/визуал, 2026-12-18): аддитивная таблица фиксированных
-- медиа шаблонов. Бинарники — только в приватном S3/MinIO; в БД метаданные,
-- права и checksum. storage_key наружу через API не отдаётся; удаление запрещено
-- (только status=archived). Существующие S1/S2/S3-таблицы, поля и снимки
-- (template_versions.spec, draft_versions.manifest) не переписываются.
-- JSONB версий/манифестов получает новые поля без изменения старых записей.
CREATE TABLE IF NOT EXISTS "template_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"storage_key" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"checksum" text NOT NULL,
	"width" integer,
	"height" integer,
	"duration_sec" double precision,
	"rights" text DEFAULT '' NOT NULL,
	"rights_basis" text DEFAULT '' NOT NULL,
	"rights_confirmed" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	CONSTRAINT "template_media_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "template_media_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "template_media_created_by_idempotency_uq"
  ON "template_media" USING btree ("created_by", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "template_media_profile_created_idx"
  ON "template_media" USING btree ("profile_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "template_media_profile_kind_status_idx"
  ON "template_media" USING btree ("profile_id", "kind", "status");
