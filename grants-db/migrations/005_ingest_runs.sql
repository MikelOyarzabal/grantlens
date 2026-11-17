-- One row per ingestion run (scheduled, catch-up or manual --once).
-- The worker uses the last 'ok' run to decide whether it missed a nightly load,
-- and search-service reports it in /health as last_ingest_ok_at.

CREATE TABLE ingest_runs (
  id             BIGSERIAL PRIMARY KEY,
  started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at    TIMESTAMPTZ,
  status         TEXT NOT NULL DEFAULT 'running'
                 CHECK (status IN ('running', 'ok', 'failed')),
  grants_new     INTEGER,       -- grants inserted by this run
  grants_updated INTEGER,       -- grants that already existed and were updated
  error          TEXT           -- why it failed (status 'failed')
);
CREATE INDEX ingest_runs_status_idx ON ingest_runs (status, finished_at DESC);
