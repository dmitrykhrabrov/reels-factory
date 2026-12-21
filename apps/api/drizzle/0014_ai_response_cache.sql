-- Day 34 (Sprint 4, tz-day34.md §2.10): аддитивная миграция.
-- Кэш ответов LLM в PostgreSQL (без Redis): одна строка = один ключ кэша (sha256).
-- Связей FK с jobs/users/ai_exchanges нет; данные S1–S3.5 не переписываются.
CREATE TABLE IF NOT EXISTS "ai_response_cache" (
  "cache_key" text PRIMARY KEY NOT NULL,
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "kind" text DEFAULT 'llm' NOT NULL,
  "stage" text,
  "response" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone,
  "hit_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_response_cache_expires_idx"
  ON "ai_response_cache" ("expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_response_cache_last_used_idx"
  ON "ai_response_cache" ("last_used_at");
