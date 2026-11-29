export type UserRole = "CANDIDATE" | "HR" | "COMPANY_ADMIN" | "MODERATOR";

export type Verdict = "VERIFIED" | "TAMPERED" | "SUSPICIOUS" | "UNVERIFIED" | "REVOKED" | "EXPIRED";

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  account_status: string;
  email_verified_at?: string | null;
  organization_id?: string | null;
  organization_name?: string | null;
  organization_status?: string | null;
  member_role?: string | null;
  can_sign_offers: boolean;
}

export interface Organization {
  id: string;
  name: string;
  domain: string;
  official_email?: string;
  website?: string | null;
  registration_identifier?: string | null;
  country: string;
  organization_type: string;
  verification_status: "PENDING" | "VERIFIED" | "REJECTED" | "SUSPENDED";
  verified_at?: string | null;
  created_at?: string;
}

export interface OrgMember {
  id: string;
  user_id: string;
  email: string;
  full_name: string;
  member_role: string;
  membership_status: string;
  can_sign_offers: boolean;
}

export interface SigningKeyInfo {
  id: string;
  key_id: string;
  public_key: string;
  algorithm: string;
  status: "ACTIVE" | "ROTATED" | "REVOKED";
  activated_at: string;
  rotated_at?: string | null;
  revoked_at?: string | null;
  revocation_reason?: string | null;
}

export interface OfferShare {
  id: string;
  recipient_email: string;
  allowed_fields: string[];
  expires_at: string;
  max_views: number;
  successful_views: number;
  revoked_at?: string | null;
  created_at: string;
  status: string;
}

export interface Offer {
  id: string;
  offer_reference: string;
  organization_id?: string | null;
  organization_name: string;
  organization_domain?: string | null;
  organization_verified: boolean;
  candidate_name: string;
  candidate_email: string;
  role_title: string;
  department?: string | null;
  employment_type?: string | null;
  location?: string | null;
  fixed_ctc: number;
  variable_ctc: number;
  bonus: number;
  esop_details?: string | null;
  currency: string;
  joining_date?: string | null;
  issued_at?: string | null;
  expires_at?: string | null;
  is_expired: boolean;
  offer_status: string;
  revoked_at?: string | null;
  revocation_reason?: string | null;
  file_sha256?: string | null;
  has_pdf: boolean;
  signing_key_id?: string | null;
  signing_key_status?: string | null;
  has_signature: boolean;
  signature_valid: boolean;
  verification_verdict: Verdict;
  verification_reason: string;
  can_share: boolean;
  created_at: string;
}

export interface OfferDetail extends Offer {
  additional_terms?: string | null;
  registry_checks: {
    has_signed_record: boolean;
    signature_valid: boolean;
    record_consistent: boolean;
    signing_key_status: string;
    issuer_verification_status: string;
    is_expired: boolean;
  };
  shares?: OfferShare[];
}

export interface RiskIndicator {
  code: string;
  label: string;
  points: number;
  severity?: string;
  group?: string;
  detail: string;
}

export type CheckStatus = "PASSED" | "FAILED" | "NOT_PERFORMED" | "INFO";

export interface VerificationCheck {
  code: string;
  group: "integrity" | "signature" | "lifecycle" | "forensics";
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface ForensicReport {
  id: string;
  offer_id?: string | null;
  offer_reference?: string | null;
  uploaded_filename: string;
  uploaded_file_hash: string;
  verdict: Verdict;
  signature_valid: boolean;
  hash_match: boolean;
  offer_status?: string | null;
  issuer_name?: string | null;
  issuer_verification_status?: string | null;
  checks: VerificationCheck[];
  metadata_flags: Array<{ code: string; severity: string; detail: string }>;
  structural_flags: Array<{ code: string; severity: string; detail: string }>;
  extracted_fields: {
    page_count?: number;
    font_count?: number;
    fonts?: string[];
    metadata?: Record<string, string>;
    structure?: Record<string, unknown>;
    [key: string]: unknown;
  };
  risk_indicators: RiskIndicator[];
  indicator_score: number;
  explanation: string;
  created_at: string;
}

export interface VaultUploadResult {
  offer: Offer | null;
  saved_to_vault: boolean;
  report: ForensicReport;
}

export interface ConsentRequestItem {
  id: string;
  candidate_email: string;
  requester_id: string;
  requester_email: string;
  requester_name: string;
  organization_name: string;
  organization_verified: boolean;
  requested_fields: string[];
  purpose: string;
  request_status: "PENDING" | "GRANTED" | "REJECTED" | "EXPIRED";
  created_at: string;
  expires_at: string;
}

export interface ConsentHistoryItem {
  id: string;
  offer_id?: string;
  offer_reference?: string | null;
  role_title?: string | null;
  recipient_email: string;
  recipient_org_name?: string | null;
  purpose?: string | null;
  allowed_fields: string[];
  consent_version: number;
  expires_at: string;
  max_views: number;
  successful_views: number;
  revoked_at?: string | null;
  created_at: string;
  status: "ACTIVE" | "REVOKED" | "EXPIRED" | "VIEW_LIMIT_REACHED";
  events: Array<{
    id: string;
    event_type: string;
    timestamp: string;
    metadata: Record<string, unknown>;
  }>;
}

export interface ShareGrantResult {
  token_id: string;
  share_token: string;
  recipient_email: string;
  allowed_fields: string[];
  expires_at: string;
  max_views: number;
}

export interface SharedCertificate {
  certificate_id: string;
  candidate_name: string;
  recipient_email: string;
  recipient_org_name?: string | null;
  purpose?: string | null;
  is_owner_preview: boolean;
  allowed_fields: string[];
  disclosed_data: Record<string, string | number | null>;
  verification: {
    status: Verdict;
    signature_valid: boolean;
    issuer_verified: boolean;
    checked_at: string;
  };
  expires_at: string;
  successful_views: number;
  max_views: number;
  consent_version: number;
  created_at: string;
}

export interface EvidenceItem {
  index: number;
  filename: string;
  size_bytes: number;
  uploaded_at?: string | null;
}

export interface FraudReportItem {
  id: string;
  reporter_id: string;
  reporter_email?: string;
  reporter_role?: string;
  target_type: string;
  target_identifier: string;
  report_category: string;
  description: string;
  evidence: EvidenceItem[];
  forensic_report_id?: string | null;
  forensic_verdict?: string | null;
  forensic_hash?: string | null;
  report_status: string;
  can_appeal: boolean;
  can_add_evidence: boolean;
  created_at: string;
  updated_at: string;
}

export interface ModerationActionItem {
  id: string;
  action_type: string;
  decision_reason: string;
  created_at: string;
  moderator_email?: string | null;
  evidence_summary?: string | null;
}

export interface ModerationDetail {
  report: FraudReportItem;
  actions: ModerationActionItem[];
  forensic_report: {
    id: string;
    uploaded_filename: string;
    uploaded_file_hash: string;
    verdict: string;
    signature_valid: boolean;
    hash_match: boolean;
    indicator_score: number;
    risk_indicators: RiskIndicator[];
    explanation: string;
  } | null;
}

export interface AuditLogEntry {
  id: string;
  actor_id?: string | null;
  actor_email?: string | null;
  actor_role?: string | null;
  organization_id?: string | null;
  action: string;
  resource_type: string;
  resource_id?: string | null;
  event_metadata: Record<string, unknown>;
  previous_hash: string;
  event_hash: string;
  timestamp: string;
}

export interface AuditChainResult {
  valid: boolean;
  events_checked: number;
  total_events: number;
  broken_at_event_id?: string | null;
  detail: string;
  verified_at: string;
}

export interface ActivityItem {
  id: string;
  action: string;
  resource_type: string;
  actor_email?: string | null;
  timestamp: string;
}

export interface DashboardSummary {
  role: UserRole;
  generated_at: string;
  offers?: {
    total: number;
    verified: number;
    revoked: number;
    expired: number;
    unverified: number;
    accepted: number;
    declined: number;
  };
  verifications: {
    total: number;
    verified: number;
    tampered: number;
    suspicious: number;
    unverified: number;
    revoked_or_expired: number;
  };
  consent?: { active_shares: number; total_shares: number; pending_requests: number };
  fraud_reports: {
    open?: number;
    pending?: number;
    under_review?: number;
    awaiting_reporter?: number;
    appealed?: number;
    confirmed?: number;
    rejected?: number;
    total?: number;
  };
  organization?: { id: string; name: string; verification_status: string; active_members: number } | null;
  organizations?: { pending_verification: number; verified: number };
  restricted_registry_entries?: number;
  recent_activity: ActivityItem[];
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  read_at?: string | null;
  created_at: string;
}
