-- Keys and server settings that Odessa Lab types on the platform page. One set for the whole app, never per workspace,
-- so this table has no organization_id. Values are encrypted (secrets.js); the page never gets them back.
CREATE TABLE IF NOT EXISTS platform_secrets(
 name TEXT PRIMARY KEY,
 value_enc TEXT NOT NULL,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_by INT
);
