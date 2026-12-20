-- F-15: unified assistant+RAG chat.
-- 1) assistant_messages keeps backend-computed grounding/fallback for history (additive).
-- 2) separate RAG chat is removed: old RAG threads/turns/messages are DELETED (not archived).
ALTER TABLE "assistant_messages" ADD COLUMN IF NOT EXISTS "grounding" text;
--> statement-breakpoint
ALTER TABLE "assistant_messages" ADD COLUMN IF NOT EXISTS "fallback_message" text;
--> statement-breakpoint
DROP TABLE IF EXISTS "rag_chat_messages";
--> statement-breakpoint
DROP TABLE IF EXISTS "rag_chat_turns";
--> statement-breakpoint
DROP TABLE IF EXISTS "rag_chat_threads";
