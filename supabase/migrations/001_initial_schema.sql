-- Averity Initial Database Schema (PostgreSQL / Supabase)
-- Includes all 14 core entities, indexes, constraints, and Row Level Security (RLS) policies.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. users
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) NOT NULL UNIQUE,
    full_name VARCHAR(255) NOT NULL,
    role VARCHAR(32) NOT NULL CHECK (role IN ('CANDIDATE', 'HR', 'COMPANY_ADMIN', 'MODERATOR')),
    auth_user_id UUID UNIQUE,
    password_hash TEXT,
    email_verified_at TIMESTAMPTZ,
    account_status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (account_status IN ('ACTIVE', 'SUSPENDED', 'DELETED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- 2. organizations
CREATE TABLE IF NOT EXISTS organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    domain VARCHAR(255) NOT NULL,
    official_email VARCHAR(255) NOT NULL,
    website VARCHAR(512),
    registration_identifier VARCHAR(128),
    country VARCHAR(100) NOT NULL DEFAULT 'India',
    organization_type VARCHAR(64) NOT NULL DEFAULT 'PRIVATE_COMPANY',
    verification_status VARCHAR(32) NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED')),
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_organizations_domain ON organizations(domain);
CREATE INDEX IF NOT EXISTS idx_organizations_status ON organizations(verification_status);

-- 3. organization_members
CREATE TABLE IF NOT EXISTS organization_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    member_role VARCHAR(32) NOT NULL CHECK (member_role IN ('ADMIN', 'SIGNER', 'HR_VIEWER')),
    membership_status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (membership_status IN ('INVITED', 'ACTIVE', 'SUSPENDED')),
    can_sign_offers BOOLEAN NOT NULL DEFAULT FALSE,
    invited_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_org_user UNIQUE (organization_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_org_members_org ON organization_members(organization_id);
CREATE INDEX IF NOT EXISTS idx_org_members_user ON organization_members(user_id);

-- 4. signing_keys (never store private keys here)
CREATE TABLE IF NOT EXISTS signing_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    key_id VARCHAR(128) NOT NULL UNIQUE,
    public_key TEXT NOT NULL,
    algorithm VARCHAR(32) NOT NULL DEFAULT 'Ed25519',
    status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ROTATED', 'REVOKED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_signing_keys_key_id ON signing_keys(key_id);

-- 5. offers
CREATE TABLE IF NOT EXISTS offers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
    candidate_id UUID REFERENCES users(id) ON DELETE SET NULL,
    issuer_id UUID REFERENCES users(id) ON DELETE SET NULL,
    offer_reference VARCHAR(64) NOT NULL UNIQUE,
    candidate_name VARCHAR(255) NOT NULL,
    candidate_email VARCHAR(255) NOT NULL,
    role_title VARCHAR(255) NOT NULL,
    department VARCHAR(128),
    employment_type VARCHAR(64) DEFAULT 'FULL_TIME',
    location VARCHAR(255),
    fixed_ctc NUMERIC(15, 2) NOT NULL,
    variable_ctc NUMERIC(15, 2) DEFAULT 0,
    bonus NUMERIC(15, 2) DEFAULT 0,
    esop_details TEXT,
    currency VARCHAR(10) NOT NULL DEFAULT 'INR',
    joining_date DATE,
    issued_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    additional_terms TEXT,
    offer_status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (offer_status IN ('DRAFT', 'ACTIVE', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'JOINED', 'EXPIRED', 'REVOKED', 'UNREGISTERED_UPLOAD')),
    file_sha256 VARCHAR(64),
    file_storage_path TEXT,
    signing_key_id VARCHAR(128),
    signature TEXT,
    signed_payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_offers_sha256 ON offers(file_sha256);
CREATE INDEX IF NOT EXISTS idx_offers_reference ON offers(offer_reference);
CREATE INDEX IF NOT EXISTS idx_offers_candidate_email ON offers(candidate_email);
CREATE INDEX IF NOT EXISTS idx_offers_org ON offers(organization_id);

-- 6. forensic_reports
CREATE TABLE IF NOT EXISTS forensic_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    offer_id UUID REFERENCES offers(id) ON DELETE SET NULL,
    uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    uploaded_filename VARCHAR(255) NOT NULL,
    uploaded_file_hash VARCHAR(64) NOT NULL,
    verdict VARCHAR(32) NOT NULL CHECK (verdict IN ('VERIFIED', 'TAMPERED', 'SUSPICIOUS', 'UNVERIFIED', 'REVOKED', 'EXPIRED')),
    signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
    hash_match BOOLEAN NOT NULL DEFAULT FALSE,
    metadata_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
    structural_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
    extracted_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
    risk_indicators JSONB NOT NULL DEFAULT '[]'::jsonb,
    indicator_score INTEGER NOT NULL DEFAULT 0,
    explanation TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_forensic_hash ON forensic_reports(uploaded_file_hash);
CREATE INDEX IF NOT EXISTS idx_forensic_uploader ON forensic_reports(uploaded_by);

-- 7. consent_requests
CREATE TABLE IF NOT EXISTS consent_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    candidate_id UUID REFERENCES users(id) ON DELETE CASCADE,
    candidate_email VARCHAR(255) NOT NULL,
    requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
    requested_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    purpose TEXT NOT NULL,
    request_status VARCHAR(32) NOT NULL DEFAULT 'PENDING' CHECK (request_status IN ('PENDING', 'GRANTED', 'REJECTED', 'EXPIRED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_consent_req_candidate ON consent_requests(candidate_email);
CREATE INDEX IF NOT EXISTS idx_consent_req_requester ON consent_requests(requester_id);

-- 8. consent_tokens
CREATE TABLE IF NOT EXISTS consent_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    offer_id UUID NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
    candidate_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requester_id UUID REFERENCES users(id) ON DELETE SET NULL,
    recipient_email VARCHAR(255) NOT NULL,
    recipient_org_name VARCHAR(255),
    purpose TEXT,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    allowed_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    consent_version INTEGER NOT NULL DEFAULT 1,
    expires_at TIMESTAMPTZ NOT NULL,
    max_views INTEGER NOT NULL DEFAULT 3,
    successful_views INTEGER NOT NULL DEFAULT 0,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_consent_tokens_hash ON consent_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_consent_tokens_candidate ON consent_tokens(candidate_id);

-- 9. consent_events
CREATE TABLE IF NOT EXISTS consent_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    consent_token_id UUID NOT NULL REFERENCES consent_tokens(id) ON DELETE CASCADE,
    event_type VARCHAR(64) NOT NULL,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    relevant_metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_consent_events_token ON consent_events(consent_token_id);

-- 10. fraud_reports
CREATE TABLE IF NOT EXISTS fraud_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_type VARCHAR(64) NOT NULL,
    target_identifier VARCHAR(255) NOT NULL,
    report_category VARCHAR(64) NOT NULL,
    description TEXT NOT NULL,
    evidence_references JSONB NOT NULL DEFAULT '[]'::jsonb,
    forensic_report_id UUID REFERENCES forensic_reports(id) ON DELETE SET NULL,
    report_status VARCHAR(32) NOT NULL DEFAULT 'SUBMITTED' CHECK (report_status IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_MORE_INFORMATION', 'RESPONSE_REQUESTED', 'CONFIRMED', 'REJECTED', 'APPEALED', 'RESOLVED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fraud_reports_status ON fraud_reports(report_status);
CREATE INDEX IF NOT EXISTS idx_fraud_reports_reporter ON fraud_reports(reporter_id);

-- 11. moderation_actions
CREATE TABLE IF NOT EXISTS moderation_actions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id UUID NOT NULL REFERENCES fraud_reports(id) ON DELETE CASCADE,
    moderator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action_type VARCHAR(64) NOT NULL,
    decision_reason TEXT NOT NULL,
    evidence_summary TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mod_actions_report ON moderation_actions(report_id);

-- 12. blacklist_entries (Restricted Moderator Registry)
CREATE TABLE IF NOT EXISTS blacklist_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type VARCHAR(64) NOT NULL,
    entity_identifier_hash VARCHAR(64) NOT NULL,
    display_identifier VARCHAR(255) NOT NULL,
    incident_count INTEGER NOT NULL DEFAULT 1,
    evidence_summary TEXT NOT NULL,
    verification_status VARCHAR(32) NOT NULL DEFAULT 'CONFIRMED_RESTRICTED' CHECK (verification_status IN ('CONFIRMED_RESTRICTED', 'APPEALED', 'REMOVED')),
    listed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    corrected_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_blacklist_hash ON blacklist_entries(entity_identifier_hash);

-- 13. audit_logs (Hash-chained tamper-evident log)
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    resource_type VARCHAR(64) NOT NULL,
    resource_id VARCHAR(128),
    event_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    previous_hash VARCHAR(64) NOT NULL,
    event_hash VARCHAR(64) NOT NULL,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_org ON audit_logs(organization_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_ts ON audit_logs(timestamp DESC);

-- 14. notifications
CREATE TABLE IF NOT EXISTS notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    notification_type VARCHAR(64) NOT NULL,
    title VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);

-- Enable Row Level Security (RLS) for Supabase
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE forensic_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE fraud_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Basic RLS policies (Backend service_role bypasses RLS while enforcing RBAC; anon/authenticated Supabase clients are restricted)
CREATE POLICY users_self_select ON users FOR SELECT USING (auth.uid() = auth_user_id);
CREATE POLICY offers_candidate_select ON offers FOR SELECT USING (
    candidate_id IN (SELECT id FROM users WHERE auth_user_id = auth.uid())
);
CREATE POLICY notifications_self_select ON notifications FOR SELECT USING (
    user_id IN (SELECT id FROM users WHERE auth_user_id = auth.uid())
);
