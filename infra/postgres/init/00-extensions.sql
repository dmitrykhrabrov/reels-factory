-- Sprint 1 uses PostgreSQL + pgvector image; RAG tables are added in Sprint 2.
-- Create the extension once on a fresh database. No RAG tables here.
CREATE EXTENSION IF NOT EXISTS vector;
