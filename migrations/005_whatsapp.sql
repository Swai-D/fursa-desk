-- Multi-tenant, phase M6: WhatsApp alerts. WhatsApp is the main channel, email the second.
CREATE UNIQUE INDEX IF NOT EXISTS users_org_id ON users(organization_id,id);

-- 'whatsapp' = WhatsApp first, email only when WhatsApp is not possible; 'email' = email only; 'both' = both.
ALTER TABLE users ADD COLUMN IF NOT EXISTS alert_channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (alert_channel IN ('whatsapp','email','both'));
-- digits only (country code first). Set only after the person typed back the code we sent to that number.
ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_verified_at TIMESTAMPTZ;

-- A code waiting to be typed back. Short life, few tries.
CREATE TABLE IF NOT EXISTS whatsapp_codes(
 id BIGSERIAL PRIMARY KEY,
 organization_id INT NOT NULL REFERENCES organizations(id),
 user_id INT NOT NULL,
 number TEXT NOT NULL,
 code_hash TEXT NOT NULL,
 tries INT NOT NULL DEFAULT 0,
 expires_at TIMESTAMPTZ NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY (organization_id,user_id) REFERENCES users(organization_id,id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS whatsapp_codes_user ON whatsapp_codes(organization_id,user_id);

-- Every WhatsApp message costs money, so every one is counted (limits per workspace and for the whole app).
CREATE TABLE IF NOT EXISTS message_log(
 id BIGSERIAL PRIMARY KEY,
 organization_id INT NOT NULL REFERENCES organizations(id),
 user_id INT,
 channel TEXT NOT NULL CHECK (channel IN ('whatsapp')),
 kind TEXT NOT NULL CHECK (kind IN ('alert','code')),
 number_hash TEXT, -- for codes: a fingerprint of the number, to limit codes to one number (never the number itself)
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY (organization_id,user_id) REFERENCES users(organization_id,id) ON DELETE SET NULL (user_id));
CREATE INDEX IF NOT EXISTS message_log_org_time ON message_log(organization_id,created_at);
CREATE INDEX IF NOT EXISTS message_log_time ON message_log(created_at);
CREATE INDEX IF NOT EXISTS message_log_number ON message_log(number_hash,created_at) WHERE number_hash IS NOT NULL;

-- Customer workspaces that already have the plan get the WhatsApp limit too (same number as PLAN in limits.js).
UPDATE organizations SET limits=limits||'{"whatsappPerDay":20}'::jsonb
 WHERE limits<>'{}'::jsonb AND NOT (limits ? 'whatsappPerDay');
