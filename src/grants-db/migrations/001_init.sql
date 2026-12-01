-- grants-db initial schema (PLAN.md section 5). Shared by search-service and ingestion-worker.

CREATE TABLE grants (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bdns_code         TEXT UNIQUE NOT NULL,
  title             TEXT NOT NULL,
  issuing_body      TEXT,
  region            TEXT,
  beneficiary_types TEXT[] DEFAULT '{}',
  budget_eur        NUMERIC,
  max_amount_eur    NUMERIC,
  open_date         DATE,
  deadline          DATE,
  source_url        TEXT,
  boe_id            TEXT,             -- e.g. 'BOE-B-2026-12345' when enriched from the BOE
  full_text         TEXT,
  raw               JSONB,            -- original BDNS response
  ai_summary        TEXT,
  ai_summary_model  TEXT,
  ai_summary_at     TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX grants_deadline_idx ON grants (deadline);
CREATE INDEX grants_region_idx ON grants (region);
