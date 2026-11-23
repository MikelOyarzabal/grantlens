-- Task 3.3 (alerts): when a grant is "new" for an alert. updated_at is no use for that: every
-- ingestion run touches every grant of the last 14 days.
--   first_seen_at: when the grant was first loaded into grants-db.
--   indexed_at:    when its embedded text last changed (chunk_embed.py), e.g. when the official
--                  extract arrives days later, or its deadline or region changes.
-- An alert reports grants whose GREATEST(first_seen_at, indexed_at) is after its last check.
ALTER TABLE grants
  ADD COLUMN first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN indexed_at TIMESTAMPTZ;

-- Grants already loaded: the day the BDNS received them (fechaRecepcion, 'YYYY-MM-DD'), so the
-- first check of an alert does not see every grant of the last month as just published.
UPDATE grants
SET first_seen_at = (raw->>'fechaRecepcion')::date::timestamptz,
    indexed_at = (raw->>'fechaRecepcion')::date::timestamptz
WHERE raw->>'fechaRecepcion' ~ '^\d{4}-\d{2}-\d{2}$';

CREATE INDEX grants_first_seen_at_idx ON grants (first_seen_at);
CREATE INDEX grants_indexed_at_idx ON grants (indexed_at);
