-- What text was embedded in Qdrant for each grant (task 1.4).
--   text_source: 'extract' = official extract (anuncios[].texto)
--                'fields'  = title + structured fields, when there is no extract
--                'pdf'     = text of the PDF (optional task 1.9)
--   text_hash:   SHA-256 of the embedding model + embedded text. When it changes
--                (e.g. the extract arrives days later) the grant is re-indexed.
-- Task 3.1 will only generate AI summaries when text_source is 'extract' or 'pdf'.

ALTER TABLE grants
  ADD COLUMN text_source TEXT CHECK (text_source IN ('extract', 'fields', 'pdf')),
  ADD COLUMN text_hash TEXT;
