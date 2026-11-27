-- Near-identical grants (task 4.6): the same call registered several times in the BDNS, such as
-- the three Cantabria "EIBT" calls (one per de minimis regime) or the lines of one call that share
-- its official text. The search shows the best of each group with "y N más de la misma
-- convocatoria", and the detail links to the others.
--
-- Same group = same issuing body + the same official text (the extract, or the PDF text when there
-- is no extract; at least 200 characters) + the same first 80 characters of the normalized title
-- (lower case, no accents, only letters and digits). Without the title condition, different lines
-- that share one extract would be grouped (two Canarias employment lines, test query Q4).
-- Grants without enough text get no key and are never grouped.
--
-- A generated column: PostgreSQL keeps it up to date on every insert and update (ingestion, demo
-- data), with no code in the worker.
ALTER TABLE grants ADD COLUMN variant_key TEXT GENERATED ALWAYS AS (
  CASE WHEN length(coalesce(full_text, pdf_text, '')) >= 200 THEN
    md5(
      coalesce(issuing_body, '') || '|' ||
      md5(coalesce(full_text, pdf_text)) || '|' ||
      left(
        trim(regexp_replace(
          translate(lower(title), 'áéíóúàèìòùäëïöüçñ', 'aeiouaeiouaeioucñ'),
          '[^a-z0-9ñ]+', ' ', 'g')),
        80)
    )
  END
) STORED;

CREATE INDEX grants_variant_key_idx ON grants (variant_key);
