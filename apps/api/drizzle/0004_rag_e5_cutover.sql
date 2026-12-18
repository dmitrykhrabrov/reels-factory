-- S2-amendment 2026-12-18 (e5-base/768): переключение чтения и удаление старой
-- колонки/индекса OpenAI 1536 отдельной forward-миграцией.
--
-- Безопасный путь: 0003 добавила nullable embedding_e5 vector(768) и HNSW-индекс;
-- приложение уже читает/пишет только embedding_e5 и переиндексирует существующие
-- чанки (scripts/reindex-embeddings.ts) без изменения chunk_id/текста/страниц/позиций.
-- Эта миграция удаляет старую колонку только если все чанки уже имеют e5-эмбеддинг
-- (или чанков нет). Иначе старая nullable-колонка сохраняется до завершения
-- переиндексации, чтобы не потерять данные; повторный запуск cutover — после неё
-- скриптом scripts/rag-cutover.ts (или следующей миграцией образа).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "rag_chunks" WHERE "embedding_e5" IS NULL) THEN
    DROP INDEX IF EXISTS "rag_chunks_embedding_hnsw";
    ALTER TABLE "rag_chunks" DROP COLUMN IF EXISTS "embedding";
  ELSE
    RAISE NOTICE 'rag e5 cutover: есть чанки без embedding_e5 — переиндексация ещё не завершена; старая колонка оставлена';
  END IF;
END $$;
