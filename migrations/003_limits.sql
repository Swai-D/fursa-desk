-- Multi-tenant, phase M3: limits per workspace, set only by Odessa Lab.
-- {} means "no platform limit" (the first workspace). New customer workspaces get the plan limits when they are made.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS limits JSONB NOT NULL DEFAULT '{}';
-- Customer workspaces made before this phase get the plan too. Only the first workspace stays without limits. (Same numbers as PLAN in limits.js.)
UPDATE organizations SET limits='{"maxSources":5,"runsPerDay":2,"postsPerSource":10,"dailyUsd":0.5,"monthlyUsd":8,"draftsAtOnce":1}'::jsonb
 WHERE NOT is_platform AND limits='{}'::jsonb AND id<>(SELECT min(id) FROM organizations WHERE NOT is_platform);
-- the totals add up a day or a month of AI cost at a time
CREATE INDEX IF NOT EXISTS ai_usage_org_time ON ai_usage(organization_id,created_at);
CREATE INDEX IF NOT EXISTS ai_usage_time ON ai_usage(created_at);
