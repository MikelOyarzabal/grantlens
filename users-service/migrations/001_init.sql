-- users-db initial schema (PLAN.md section 5). Owned by users-service.

CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE profiles (
  user_id          UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  region           TEXT,              -- e.g. 'País Vasco'
  beneficiary_type TEXT,              -- 'persona_fisica' | 'pyme' | 'autonomo' | 'asociacion' | ...
  age_range        TEXT,
  interests        TEXT[] DEFAULT '{}',
  language         TEXT DEFAULT 'es'
);

CREATE TABLE saved_grants (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  grant_id          TEXT NOT NULL,    -- bdns_code; lives in another service, so NO foreign key
  title_snapshot    TEXT NOT NULL,    -- copy so the list still works if the grant disappears
  deadline_snapshot DATE,
  status            TEXT NOT NULL DEFAULT 'interested'
                    CHECK (status IN ('interested', 'applying', 'applied', 'discarded')),
  notes             TEXT,
  saved_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, grant_id)
);

CREATE TABLE alerts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query_text   TEXT NOT NULL,
  filters      JSONB NOT NULL DEFAULT '{}',
  frequency    TEXT NOT NULL DEFAULT 'weekly' CHECK (frequency IN ('daily', 'weekly')),
  last_sent_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX alerts_user_id_idx ON alerts (user_id);
