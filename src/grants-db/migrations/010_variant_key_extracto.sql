-- Near-identical grants (task 4.6), 29 Nov: the same call is sometimes registered twice, once as
-- "Orden de 23 de noviembre…" and once as "Extracto de la Orden de 23 de noviembre…" (944395 and
-- 944168). The title condition of 009 now ignores a leading "Extracto", "Extracto de la", "del",
-- "de los", "de las" or "de". Everything else is as in 009_variant_key.sql.
--
-- PostgreSQL 16 cannot change the expression of a generated column (SET EXPRESSION is PostgreSQL
-- 17), so the column is dropped (with its index) and added again; PostgreSQL computes it for every
-- row.
ALTER TABLE grants DROP COLUMN variant_key;

ALTER TABLE grants ADD COLUMN variant_key TEXT GENERATED ALWAYS AS (
  CASE WHEN length(coalesce(full_text, pdf_text, '')) >= 200 THEN
    md5(
      coalesce(issuing_body, '') || '|' ||
      md5(coalesce(full_text, pdf_text)) || '|' ||
      left(
        regexp_replace(
          trim(regexp_replace(
            translate(lower(title), 'áéíóúàèìòùäëïöüçñ', 'aeiouaeiouaeioucñ'),
            '[^a-z0-9ñ]+', ' ', 'g')),
          '^extracto (de las |de los |de la |del |de )?', ''),
        80)
    )
  END
) STORED;

CREATE INDEX grants_variant_key_idx ON grants (variant_key);
