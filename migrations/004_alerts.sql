-- Multi-tenant, phase M5: email alerts.
-- Each person can switch their own alerts off (Settings > My alerts).
ALTER TABLE users ADD COLUMN IF NOT EXISTS alerts_fit BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS alerts_deadlines BOOLEAN NOT NULL DEFAULT TRUE;

-- One row per alert already sent, so the same alert is never sent twice.
-- 'fit' = a new opportunity in the Inbox that fits well; 'd7' and 'd1' = deadline in 7 days and in 1 day.
CREATE TABLE IF NOT EXISTS alert_log(
 id BIGSERIAL PRIMARY KEY,
 organization_id INT NOT NULL REFERENCES organizations(id),
 opportunity_id INT NOT NULL,
 kind TEXT NOT NULL CHECK (kind IN ('fit','d7','d1')),
 sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(opportunity_id,kind),
 FOREIGN KEY (organization_id,opportunity_id) REFERENCES opportunities(organization_id,id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS alert_log_org_time ON alert_log(organization_id,sent_at);

-- What is already in the Inbox when alerts start does not count as new.
INSERT INTO alert_log(organization_id,opportunity_id,kind)
 SELECT organization_id,id,'fit' FROM opportunities WHERE fit_score IS NOT NULL ON CONFLICT DO NOTHING;
