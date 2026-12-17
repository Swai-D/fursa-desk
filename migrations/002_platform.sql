-- Multi-tenant, phase M2: the Odessa Lab platform workspace, trial and payment dates, payment records.

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS is_platform BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS paid_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT FALSE;

-- At most one platform workspace.
CREATE UNIQUE INDEX IF NOT EXISTS organizations_one_platform ON organizations(is_platform) WHERE is_platform;

-- The platform workspace holds platform admins and nobody else; a customer workspace never holds one.
-- Each person's flag must equal their workspace's flag, and the database checks it.
CREATE UNIQUE INDEX IF NOT EXISTS organizations_id_platform ON organizations(id,is_platform);
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='users_platform_matches_workspace') THEN
  ALTER TABLE users ADD CONSTRAINT users_platform_matches_workspace
   FOREIGN KEY (organization_id,is_platform_admin) REFERENCES organizations(id,is_platform);
 END IF;
END $$;

-- Payments are recorded by hand (M-Pesa, Selcom, bank). The same receipt cannot be recorded twice.
CREATE TABLE IF NOT EXISTS workspace_payments(
  id SERIAL PRIMARY KEY,
  organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  amount_tzs BIGINT NOT NULL CHECK (amount_tzs>0),
  method TEXT NOT NULL,
  reference TEXT NOT NULL,
  paid_until TIMESTAMPTZ NOT NULL,
  note TEXT,
  recorded_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS workspace_payments_org_idx ON workspace_payments(organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_payments_receipt ON workspace_payments(organization_id,lower(method),lower(reference));
