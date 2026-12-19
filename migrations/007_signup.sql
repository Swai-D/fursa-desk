-- M8: people can open their own workspace. Remember how a workspace began, and when its owner accepted the terms.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS signup TEXT NOT NULL DEFAULT 'platform' CHECK (signup IN ('platform','self'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
