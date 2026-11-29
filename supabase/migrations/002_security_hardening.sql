-- Averity migration 002: per-organization signing keys, session revocation, verification detail,
-- append-only audit log, and Row Level Security on every table.
-- Apply after 001_initial_schema.sql. Local SQLite development applies the equivalent changes
-- automatically at startup (backend/app/database/migrate.py).

-- 1. Signing keys: each organization owns its keys. The private key is stored only as
--    AES-256-GCM ciphertext wrapped with SIGNING_KEY_ENCRYPTION_KEY, which lives outside the database.
ALTER TABLE signing_keys ADD COLUMN IF NOT EXISTS encrypted_private_key TEXT;
ALTER TABLE signing_keys ADD COLUMN IF NOT EXISTS rotated_at TIMESTAMPTZ;
ALTER TABLE signing_keys ADD COLUMN IF NOT EXISTS revocation_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_signing_keys_org_status ON signing_keys(organization_id, status);

-- Keys created before this migration have no stored private key and signed for every organization.
-- Keep them for verification only.
UPDATE signing_keys
   SET organization_id = NULL, status = 'ROTATED'
 WHERE encrypted_private_key IS NULL AND status = 'ACTIVE';

-- 2. Offers: revocation details.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS revocation_reason TEXT;

-- 3. Verification reports: per-check results (passed / failed / not performed).
ALTER TABLE forensic_reports ADD COLUMN IF NOT EXISTS checks JSONB;

-- 4. Session revocation: JWT IDs invalidated at logout.
CREATE TABLE IF NOT EXISTS revoked_tokens (
    jti VARCHAR(64) PRIMARY KEY,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_user ON revoked_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at);

-- 5. One organization per user (the API assumes a single membership).
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_members_single_org ON organization_members(user_id);

-- 6. Audit log is append-only. Rows cannot be updated or deleted, including by the application role.
--    Consequence: a user or organization referenced by an audit row cannot be hard-deleted
--    (the ON DELETE SET NULL would be an UPDATE). Deactivate accounts instead of deleting them.
CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs rows are append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_logs_block_update ON audit_logs;
CREATE TRIGGER audit_logs_block_update BEFORE UPDATE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();

DROP TRIGGER IF EXISTS audit_logs_block_delete ON audit_logs;
CREATE TRIGGER audit_logs_block_delete BEFORE DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();

-- 7. Row Level Security on every table that 001 left open. With RLS enabled and no policy,
--    Supabase's anon and authenticated roles get no access; the backend connects with the
--    service role and enforces authorization itself.
ALTER TABLE signing_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE moderation_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE blacklist_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE revoked_tokens ENABLE ROW LEVEL SECURITY;
