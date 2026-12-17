-- Multi-tenant, phase M3: limits per workspace, set only by Odessa Lab.
-- {} means "no platform limit" (the first workspace). New customer workspaces get the plan limits when they are made.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS limits JSONB NOT NULL DEFAULT '{}';
