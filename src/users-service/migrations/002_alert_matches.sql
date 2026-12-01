-- Task 3.3: alerts are checked by a job (src/alerts-job.js) and their new grants are kept here.
-- last_checked_at: start of the last check of the alert; the next one asks search-service for
-- grants loaded (or whose text changed) after it. NULL until the first check.
ALTER TABLE alerts ADD COLUMN last_checked_at TIMESTAMPTZ;

CREATE TABLE alert_matches (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id          UUID NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  grant_id          TEXT NOT NULL,       -- bdns_code; a reference to search-service, no foreign key
  title_snapshot    TEXT NOT NULL,       -- copies, like saved_grants: the list works on its own
  deadline_snapshot DATE,
  score             REAL,
  matched_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  seen_at           TIMESTAMPTZ,         -- NULL until the user marks it as seen
  UNIQUE (alert_id, grant_id)            -- a grant is reported once per alert
);
CREATE INDEX alert_matches_unseen_idx ON alert_matches (alert_id) WHERE seen_at IS NULL;
