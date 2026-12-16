-- Multi-tenant, phase M1: every row belongs to a workspace (an organisation).
-- Today's data becomes the first workspace. Runs once, inside a transaction (see db.js).

CREATE TABLE IF NOT EXISTS organizations(
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
INSERT INTO organizations(name) SELECT 'Odessa Lab Technologies' WHERE NOT EXISTS (SELECT 1 FROM organizations);

-- No default on purpose: a query that forgets the workspace must fail, not land in workspace 1.
-- Old rows go to the first workspace. That is correct because only one workspace exists when this runs.
DO $$
DECLARE t text; first_org int := (SELECT min(id) FROM organizations);
BEGIN
 FOREACH t IN ARRAY ARRAY['users','sources','raw_posts','opportunities','checklist_items','notes','documents','drafts','audit_log','ai_usage','ingest_runs','settings'] LOOP
  EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS organization_id INT REFERENCES organizations(id)', t);
  EXECUTE format('UPDATE %I SET organization_id=$1 WHERE organization_id IS NULL', t) USING first_org;
  EXECUTE format('ALTER TABLE %I ALTER COLUMN organization_id SET NOT NULL', t);
  EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I(organization_id)', t||'_org_idx', t);
 END LOOP;
END $$;

-- Unique rules are now per workspace.
ALTER TABLE settings DROP CONSTRAINT IF EXISTS settings_pkey;
CREATE UNIQUE INDEX IF NOT EXISTS settings_org_key ON settings(organization_id,key);
ALTER TABLE sources DROP CONSTRAINT IF EXISTS sources_kind_value_key;
CREATE UNIQUE INDEX IF NOT EXISTS sources_org_kind_value ON sources(organization_id,kind,value);
ALTER TABLE raw_posts DROP CONSTRAINT IF EXISTS raw_posts_url_key;
ALTER TABLE raw_posts DROP CONSTRAINT IF EXISTS raw_posts_content_hash_key;
CREATE UNIQUE INDEX IF NOT EXISTS raw_posts_org_url ON raw_posts(organization_id,url);
CREATE UNIQUE INDEX IF NOT EXISTS raw_posts_org_hash ON raw_posts(organization_id,content_hash);
CREATE INDEX IF NOT EXISTS opportunities_org_stage_idx ON opportunities(organization_id,stage,deadline);

-- Rows that point at each other must be in the same workspace. The database refuses anything else,
-- even if the code has a bug. (Links to people, such as created_by, always come from the session.)
CREATE UNIQUE INDEX IF NOT EXISTS opportunities_org_id ON opportunities(organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS raw_posts_org_id ON raw_posts(organization_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS sources_org_id ON sources(organization_id,id);
DO $$
DECLARE c record;
BEGIN
 FOR c IN SELECT * FROM (VALUES
  ('checklist_items','opportunity_id','opportunities','id','ON DELETE CASCADE'),
  ('notes','opportunity_id','opportunities','id','ON DELETE CASCADE'),
  ('documents','opportunity_id','opportunities','id','ON DELETE CASCADE'),
  ('drafts','opportunity_id','opportunities','id','ON DELETE CASCADE'),
  ('opportunities','source_post_id','raw_posts','id','ON DELETE SET NULL (source_post_id)'),
  ('raw_posts','source_id','sources','id','ON DELETE SET NULL (source_id)')
 ) AS v(child,col,parent,pcol,action) LOOP
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname=c.child||'_same_org_'||c.col) THEN
   EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id,%I) REFERENCES %I(organization_id,%I) %s',
    c.child, c.child||'_same_org_'||c.col, c.col, c.parent, c.pcol, c.action);
  END IF;
 END LOOP;
END $$;
