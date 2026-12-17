-- PostgreSQL + pgvector (Sprint 1) and RAG chunks (Sprint 2) use this extension.
-- Create it once on a fresh database. Tables are created by app migrations, not here.
CREATE EXTENSION IF NOT EXISTS vector;
