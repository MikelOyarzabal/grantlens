-- Deadline as free text and computed open/closed status (decision B, 2026-11-09).
-- The BDNS often gives the application period only as text, e.g.
-- "15 días hábiles desde el día siguiente a la publicación del extracto".

ALTER TABLE grants
  ADD COLUMN deadline_text TEXT,
  ADD COLUMN status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (status IN ('open', 'closed', 'unknown'));

CREATE INDEX grants_status_idx ON grants (status);
