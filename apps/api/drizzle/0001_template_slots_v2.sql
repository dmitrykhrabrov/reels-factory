-- Template contract v2: hook/hook_text 80 chars, CTA 60 chars.
-- Existing v1 templates are upgraded in place; fresh databases are seeded with v2
-- by run-seed after migrations (the WHERE matches no rows on a fresh database).
UPDATE "templates" AS t
SET
  "version" = 'v2',
  "slots" = COALESCE((
    SELECT jsonb_agg(
      CASE
        WHEN s.elem->>'id' IN ('hook', 'hook_text')
          THEN jsonb_set(s.elem, '{maxChars}', '80'::jsonb, true)
        WHEN s.elem->>'id' = 'cta'
          THEN jsonb_set(s.elem, '{maxChars}', '60'::jsonb, true)
        ELSE s.elem
      END
      ORDER BY s.ord
    )
    FROM jsonb_array_elements(t."slots") WITH ORDINALITY AS s(elem, ord)
  ), '[]'::jsonb),
  "schema" = jsonb_set(
    t."schema",
    '{slots}',
    COALESCE((
      SELECT jsonb_agg(
        CASE
          WHEN s.elem->>'id' IN ('hook', 'hook_text')
            THEN jsonb_set(s.elem, '{maxChars}', '80'::jsonb, true)
          WHEN s.elem->>'id' = 'cta'
            THEN jsonb_set(s.elem, '{maxChars}', '60'::jsonb, true)
          ELSE s.elem
        END
        ORDER BY s.ord
      )
      FROM jsonb_array_elements(t."schema"->'slots') WITH ORDINALITY AS s(elem, ord)
    ), '[]'::jsonb),
    true
  )
WHERE t."version" = 'v1'
  AND t."id" IN (
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000102',
    '00000000-0000-4000-8000-000000000103',
    '00000000-0000-4000-8000-000000000104'
  );
