-- Media-RAG (ADR-025, tz-media-rag.md §8): аддитивная миграция.
-- Новые таблицы медиа-библиотеки/индекса и nullable-метка storyboard_engine у jobs.
-- Старые job/снимки/шаблоны/template_media/music_tracks не переписываются.
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "storyboard_engine" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "media_assets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "profile_id" uuid NOT NULL REFERENCES "profiles"("id"),
  "kind" text NOT NULL,
  "source" text NOT NULL,
  "source_id" text,
  "title" text DEFAULT '' NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "language" text DEFAULT 'ru' NOT NULL,
  "tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "storage_key" text NOT NULL,
  "mime" text NOT NULL,
  "size" integer NOT NULL,
  "checksum" text NOT NULL,
  "width" integer,
  "height" integer,
  "duration_sec" double precision,
  "license" text,
  "license_url" text,
  "rights" text DEFAULT '' NOT NULL,
  "rights_basis" text DEFAULT '' NOT NULL,
  "rights_confirmed" boolean DEFAULT false NOT NULL,
  "owner_risk" boolean DEFAULT false NOT NULL,
  "owner_risk_basis" text DEFAULT '' NOT NULL,
  "owner_risk_by" uuid REFERENCES "users"("id"),
  "owner_risk_at" timestamp with time zone,
  "attribution" text,
  "toxic_flag" boolean DEFAULT false NOT NULL,
  "nsfw_flag" boolean DEFAULT false NOT NULL,
  "status" text DEFAULT 'imported' NOT NULL,
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "imported_at" timestamp with time zone,
  "indexed_at" timestamp with time zone,
  "last_error" text,
  "idempotency_key" text,
  "request_hash" text,
  CONSTRAINT "media_assets_kind_chk" CHECK ("kind" IN ('music', 'video_meme', 'photo_meme', 'photo')),
  CONSTRAINT "media_assets_source_chk" CHECK ("source" IN ('music', 'telegram-original', 'telegram-reels', 'russian_meme', 'coco')),
  CONSTRAINT "media_assets_status_chk" CHECK ("status" IN ('imported', 'indexed', 'active', 'failed', 'archived'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "media_assets_profile_source_checksum_uq"
  ON "media_assets" ("profile_id", "source", "checksum");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "media_assets_created_by_idempotency_uq"
  ON "media_assets" ("created_by", "idempotency_key") WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_assets_profile_kind_status_idx"
  ON "media_assets" ("profile_id", "kind", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_assets_profile_status_idx"
  ON "media_assets" ("profile_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "media_asset_texts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "asset_id" uuid NOT NULL REFERENCES "media_assets"("id") ON DELETE cascade,
  "profile_id" uuid NOT NULL REFERENCES "profiles"("id"),
  "language" text DEFAULT 'ru' NOT NULL,
  "field" text NOT NULL,
  "ordinal" integer DEFAULT 0 NOT NULL,
  "text" text NOT NULL,
  CONSTRAINT "media_asset_texts_field_chk" CHECK ("field" IN ('title', 'description', 'caption', 'ocr', 'scene_description', 'culture_comment', 'transcript', 'tag'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "media_asset_texts_asset_field_ordinal_uq"
  ON "media_asset_texts" ("asset_id", "field", "ordinal");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_asset_texts_asset_idx"
  ON "media_asset_texts" ("asset_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "media_search_index" (
  "asset_id" uuid PRIMARY KEY REFERENCES "media_assets"("id") ON DELETE cascade,
  "profile_id" uuid NOT NULL REFERENCES "profiles"("id"),
  "language" text DEFAULT 'ru' NOT NULL,
  "search_text" text NOT NULL,
  "search_tsv" tsvector,
  "embedding_e5" vector(768),
  "embedding_model" text NOT NULL,
  "embedding_revision" text,
  "source_checksum" text NOT NULL,
  "indexed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_search_index_profile_idx"
  ON "media_search_index" ("profile_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_search_index_tsv_gin"
  ON "media_search_index" USING gin ("search_tsv");
