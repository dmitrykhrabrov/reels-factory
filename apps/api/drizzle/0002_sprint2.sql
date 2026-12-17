-- Sprint 2 (Day 32): аддитивные таблицы/колонки/индексы.
-- S1-таблицы, поля, статусы и события не переписываются.
-- pgvector: HNSW по косинусу; размерность 1536 (<= 2000) допустима.
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint

-- JOB (S1) получает nullable server-only родителя (jobs.revise).
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "parent_job_id" uuid;
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_parent_job_id_jobs_id_fk" FOREIGN KEY ("parent_job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "jobs_parent_idx" ON "jobs" USING btree ("parent_job_id");
--> statement-breakpoint

-- ---------------------------------------------------------------- assistant
CREATE TABLE "assistant_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_threads_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "assistant_threads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "assistant_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"trace_id" uuid NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"steps" integer DEFAULT 0 NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"llm_cost_usd" double precision DEFAULT 0 NOT NULL,
	"embedding_tokens" integer DEFAULT 0 NOT NULL,
	"embedding_cost_usd" double precision DEFAULT 0 NOT NULL,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer,
	"error_code" text,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_turns_thread_id_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "assistant_threads"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "assistant_turns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "assistant_turns_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "assistant_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"turn_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"citations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"needs_clarification" boolean,
	"no_answer_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_messages_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "assistant_turns"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "assistant_messages_thread_id_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "assistant_threads"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "assistant_tool_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"turn_id" uuid NOT NULL,
	"step" integer NOT NULL,
	"tool_call_id" text NOT NULL,
	"tool_name" text NOT NULL,
	"args" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"result_summary" jsonb,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_tool_calls_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "assistant_turns"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "assistant_pending_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"turn_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"tool_name" text NOT NULL,
	"args" jsonb NOT NULL,
	"summary" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"resulting_job_id" uuid,
	"error_code" text,
	"source_trace_id" uuid NOT NULL,
	"decision_trace_id" uuid,
	CONSTRAINT "assistant_pending_actions_thread_id_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "assistant_threads"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "assistant_pending_actions_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "assistant_turns"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "assistant_pending_actions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "assistant_pending_actions_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "assistant_pending_actions_resulting_job_id_jobs_id_fk" FOREIGN KEY ("resulting_job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint

-- ---------------------------------------------------------------- RAG
CREATE TABLE "rag_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"title" text NOT NULL,
	"author" text NOT NULL,
	"language" text NOT NULL,
	"rights" text DEFAULT '' NOT NULL,
	"rights_basis" text NOT NULL,
	"rights_confirmed" boolean DEFAULT false NOT NULL,
	"no_personal_data" boolean DEFAULT false NOT NULL,
	"current_version" text NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "rag_documents_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "rag_documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "rag_document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"version" text NOT NULL,
	"file_name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"checksum" text NOT NULL,
	"storage_key" text NOT NULL,
	"page_count" integer,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"error_code" text,
	"embedding_model" text,
	"embedding_dimensions" integer,
	"embedding_tokens" integer DEFAULT 0 NOT NULL,
	"embedding_cost_usd" double precision DEFAULT 0 NOT NULL,
	"indexed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "rag_document_versions_document_id_rag_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "rag_documents"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "rag_document_versions_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "rag_document_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "rag_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"version" text NOT NULL,
	"page" integer,
	"char_start" integer NOT NULL,
	"char_end" integer NOT NULL,
	"chunk_index" integer NOT NULL,
	"text" text NOT NULL,
	"embedding" vector(1536) NOT NULL,
	"embedding_model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rag_chunks_document_id_rag_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "rag_documents"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "rag_chunks_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "rag_document_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"trace_id" uuid NOT NULL,
	"document_id" uuid,
	"profile_id" uuid,
	"version" text,
	"event" text NOT NULL,
	"status" text,
	"error_code" text,
	"embedding_tokens" integer,
	"cost_usd" double precision,
	"latency_ms" integer,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rag_document_events_document_id_rag_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "rag_documents"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "rag_document_events_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "rag_index_outbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"version" text NOT NULL,
	"kind" text DEFAULT 'index' NOT NULL,
	"trace_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rag_index_outbox_document_id_rag_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "rag_documents"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "rag_index_outbox_version_id_rag_document_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "rag_document_versions"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "rag_chat_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rag_chat_threads_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "rag_chat_threads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "rag_chat_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"trace_id" uuid NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"question" text NOT NULL,
	"found" boolean,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"embedding_tokens" integer DEFAULT 0 NOT NULL,
	"embedding_cost_usd" double precision DEFAULT 0 NOT NULL,
	"latency_ms" integer,
	"error_code" text,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rag_chat_turns_thread_id_rag_chat_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "rag_chat_threads"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "rag_chat_turns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "rag_chat_turns_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "rag_chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"turn_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"found" boolean,
	"citations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trace_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rag_chat_messages_turn_id_rag_chat_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "rag_chat_turns"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "rag_chat_messages_thread_id_rag_chat_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "rag_chat_threads"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint

-- ---------------------------------------------------------------- индексы
CREATE INDEX "assistant_threads_profile_idx" ON "assistant_threads" USING btree ("profile_id","updated_at");
--> statement-breakpoint
CREATE INDEX "assistant_threads_user_idx" ON "assistant_threads" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_turns_user_idempotency_uq" ON "assistant_turns" USING btree ("user_id","idempotency_key");
--> statement-breakpoint
CREATE INDEX "assistant_turns_thread_idx" ON "assistant_turns" USING btree ("thread_id");
--> statement-breakpoint
CREATE INDEX "assistant_turns_created_idx" ON "assistant_turns" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX "assistant_turns_profile_idx" ON "assistant_turns" USING btree ("profile_id");
--> statement-breakpoint
CREATE INDEX "assistant_messages_thread_idx" ON "assistant_messages" USING btree ("thread_id","created_at");
--> statement-breakpoint
CREATE INDEX "assistant_messages_turn_idx" ON "assistant_messages" USING btree ("turn_id");
--> statement-breakpoint
CREATE INDEX "assistant_tool_calls_turn_idx" ON "assistant_tool_calls" USING btree ("turn_id");
--> statement-breakpoint
CREATE INDEX "assistant_tool_calls_tool_idx" ON "assistant_tool_calls" USING btree ("tool_name");
--> statement-breakpoint
CREATE INDEX "assistant_pending_actions_status_expires_idx" ON "assistant_pending_actions" USING btree ("status","expires_at");
--> statement-breakpoint
CREATE INDEX "assistant_pending_actions_thread_idx" ON "assistant_pending_actions" USING btree ("thread_id");
--> statement-breakpoint
CREATE INDEX "assistant_pending_actions_user_idx" ON "assistant_pending_actions" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "assistant_pending_actions_profile_idx" ON "assistant_pending_actions" USING btree ("profile_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "rag_documents_created_by_idempotency_uq" ON "rag_documents" USING btree ("created_by","idempotency_key");
--> statement-breakpoint
CREATE INDEX "rag_documents_profile_created_idx" ON "rag_documents" USING btree ("profile_id","created_at");
--> statement-breakpoint
CREATE INDEX "rag_documents_profile_status_idx" ON "rag_documents" USING btree ("profile_id","status");
--> statement-breakpoint
CREATE UNIQUE INDEX "rag_versions_document_version_uq" ON "rag_document_versions" USING btree ("document_id","version");
--> statement-breakpoint
CREATE UNIQUE INDEX "rag_versions_created_by_idempotency_uq" ON "rag_document_versions" USING btree ("created_by","idempotency_key");
--> statement-breakpoint
CREATE INDEX "rag_versions_document_idx" ON "rag_document_versions" USING btree ("document_id");
--> statement-breakpoint
CREATE INDEX "rag_versions_status_idx" ON "rag_document_versions" USING btree ("status");
--> statement-breakpoint
CREATE UNIQUE INDEX "rag_chunks_document_version_chunk_uq" ON "rag_chunks" USING btree ("document_id","version","chunk_index");
--> statement-breakpoint
CREATE INDEX "rag_chunks_document_version_idx" ON "rag_chunks" USING btree ("document_id","version");
--> statement-breakpoint
CREATE INDEX "rag_chunks_profile_idx" ON "rag_chunks" USING btree ("profile_id");
--> statement-breakpoint
CREATE INDEX "rag_chunks_embedding_hnsw" ON "rag_chunks" USING hnsw ("embedding" vector_cosine_ops);
--> statement-breakpoint
CREATE INDEX "rag_events_document_idx" ON "rag_document_events" USING btree ("document_id");
--> statement-breakpoint
CREATE INDEX "rag_events_trace_idx" ON "rag_document_events" USING btree ("trace_id");
--> statement-breakpoint
CREATE INDEX "rag_events_created_idx" ON "rag_document_events" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX "rag_events_event_idx" ON "rag_document_events" USING btree ("event");
--> statement-breakpoint
CREATE INDEX "rag_events_profile_idx" ON "rag_document_events" USING btree ("profile_id","created_at");
--> statement-breakpoint
CREATE INDEX "rag_index_outbox_pending_idx" ON "rag_index_outbox" USING btree ("dispatched_at");
--> statement-breakpoint
CREATE INDEX "rag_chat_threads_profile_idx" ON "rag_chat_threads" USING btree ("profile_id");
--> statement-breakpoint
CREATE INDEX "rag_chat_threads_user_idx" ON "rag_chat_threads" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "rag_chat_turns_user_idempotency_uq" ON "rag_chat_turns" USING btree ("user_id","idempotency_key");
--> statement-breakpoint
CREATE INDEX "rag_chat_turns_thread_idx" ON "rag_chat_turns" USING btree ("thread_id");
--> statement-breakpoint
CREATE INDEX "rag_chat_turns_created_idx" ON "rag_chat_turns" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX "rag_chat_turns_profile_idx" ON "rag_chat_turns" USING btree ("profile_id");
--> statement-breakpoint
CREATE INDEX "rag_chat_messages_thread_idx" ON "rag_chat_messages" USING btree ("thread_id","created_at");
--> statement-breakpoint
CREATE INDEX "rag_chat_messages_turn_idx" ON "rag_chat_messages" USING btree ("turn_id");
--> statement-breakpoint

-- ---------------------------------------------------------------- CHECK/статусы
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_status_check" CHECK ("status" IN ('running', 'completed', 'failed'));
--> statement-breakpoint
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_role_check" CHECK ("role" IN ('user', 'assistant'));
--> statement-breakpoint
ALTER TABLE "assistant_tool_calls" ADD CONSTRAINT "assistant_tool_calls_status_check" CHECK ("status" IN ('succeeded', 'failed'));
--> statement-breakpoint
ALTER TABLE "assistant_pending_actions" ADD CONSTRAINT "assistant_pending_actions_status_check" CHECK ("status" IN ('pending', 'confirmed', 'cancelled', 'expired', 'failed'));
--> statement-breakpoint
ALTER TABLE "rag_documents" ADD CONSTRAINT "rag_documents_status_check" CHECK ("status" IN ('uploaded', 'indexing', 'indexed', 'failed', 'archived'));
--> statement-breakpoint
ALTER TABLE "rag_document_versions" ADD CONSTRAINT "rag_document_versions_status_check" CHECK ("status" IN ('uploaded', 'indexing', 'indexed', 'failed'));
--> statement-breakpoint
ALTER TABLE "rag_chat_turns" ADD CONSTRAINT "rag_chat_turns_status_check" CHECK ("status" IN ('running', 'completed', 'failed'));
--> statement-breakpoint
ALTER TABLE "rag_chat_messages" ADD CONSTRAINT "rag_chat_messages_role_check" CHECK ("role" IN ('user', 'assistant'));
--> statement-breakpoint
