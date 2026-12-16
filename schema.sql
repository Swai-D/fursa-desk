-- Runs on every start. Every statement must be safe to run again.
CREATE TABLE IF NOT EXISTS users(
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','member','viewer')),
  password_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users(lower(email));
-- Phase 7: first-sign-in welcome and the getting-started checklist
ALTER TABLE users ADD COLUMN IF NOT EXISTS seen_welcome BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_hidden BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS auth_sessions(
  id UUID PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_activity TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS sources(
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('account','hashtag')),
  value TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (kind, value));

CREATE TABLE IF NOT EXISTS raw_posts(
  id SERIAL PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  caption TEXT,
  image_urls JSONB NOT NULL DEFAULT '[]',
  posted_at TIMESTAMPTZ,
  source_id INT REFERENCES sources(id) ON DELETE SET NULL,
  content_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS opportunities(
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  organisation TEXT NOT NULL,
  description TEXT,
  amount NUMERIC(16,2) CHECK (amount >= 0),
  currency TEXT,
  amount_note TEXT,
  deadline DATE,
  application_url TEXT,
  eligibility JSONB NOT NULL DEFAULT '[]',
  fit_score INT CHECK (fit_score BETWEEN 0 AND 100),
  fit_reason TEXT,
  summary TEXT,
  stage TEXT NOT NULL DEFAULT 'Inbox' CHECK (stage IN ('Inbox','Reviewing','Applying','Submitted','Won','Rejected','Dismissed')),
  source_post_id INT REFERENCES raw_posts(id) ON DELETE SET NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS opportunities_stage_idx ON opportunities(stage, deadline);

CREATE TABLE IF NOT EXISTS checklist_items(
  id SERIAL PRIMARY KEY,
  opportunity_id INT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  done BOOLEAN NOT NULL DEFAULT FALSE,
  position INT NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS notes(
  id SERIAL PRIMARY KEY,
  opportunity_id INT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now());

-- opportunity_id is empty for reusable files (pitch deck, company profile, certificates)
CREATE TABLE IF NOT EXISTS documents(
  id SERIAL PRIMARY KEY,
  opportunity_id INT REFERENCES opportunities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INT NOT NULL,
  data BYTEA NOT NULL,
  uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());

-- used from the drafting phase; each save is a new version
CREATE TABLE IF NOT EXISTS drafts(
  id SERIAL PRIMARY KEY,
  opportunity_id INT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  version INT NOT NULL,
  body TEXT NOT NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (opportunity_id, version));

CREATE TABLE IF NOT EXISTS audit_log(
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INT,
  details JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());

-- Phase 4: Instagram collection and Claude analysis
ALTER TABLE raw_posts ADD COLUMN IF NOT EXISTS author TEXT;
ALTER TABLE raw_posts ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','added','skipped','failed'));
ALTER TABLE raw_posts ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0;
ALTER TABLE raw_posts ADD COLUMN IF NOT EXISTS note TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS opportunities_source_post ON opportunities(source_post_id) WHERE source_post_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS settings(
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL);

CREATE TABLE IF NOT EXISTS ai_usage(
  id SERIAL PRIMARY KEY,
  raw_post_id INT REFERENCES raw_posts(id) ON DELETE SET NULL,
  model TEXT NOT NULL,
  input_tokens INT NOT NULL,
  output_tokens INT NOT NULL,
  cost_usd NUMERIC(12,6) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS ingest_runs(
  id SERIAL PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'running',
  new_posts INT NOT NULL DEFAULT 0,
  added INT NOT NULL DEFAULT 0,
  message TEXT);
