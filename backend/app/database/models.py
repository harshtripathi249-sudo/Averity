import uuid
from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship
from sqlalchemy.types import TypeDecorator
from app.database.session import Base


class UTCDateTime(TypeDecorator):
    """Timezone-aware UTC datetimes on every backend.

    SQLite has no timezone type and hands back naive values; without this the API would emit
    timestamps with no offset and browsers would read them as local time.
    """

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is not None and value.tzinfo is not None:
            value = value.astimezone(timezone.utc)
        return value

    def process_result_value(self, value, dialect):
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_uuid() -> str:
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"

    id = Column(String(36), primary_key=True, default=new_uuid)
    email = Column(String(255), nullable=False, unique=True, index=True)
    full_name = Column(String(255), nullable=False)
    role = Column(String(32), nullable=False, index=True)  # CANDIDATE, HR, COMPANY_ADMIN, MODERATOR
    auth_user_id = Column(String(36), unique=True, nullable=True)
    password_hash = Column(Text, nullable=True)
    email_verified_at = Column(UTCDateTime, nullable=True)
    account_status = Column(String(32), nullable=False, default="ACTIVE")
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)
    updated_at = Column(UTCDateTime, nullable=False, default=utcnow, onupdate=utcnow)


class Organization(Base):
    __tablename__ = "organizations"

    id = Column(String(36), primary_key=True, default=new_uuid)
    name = Column(String(255), nullable=False)
    domain = Column(String(255), nullable=False, index=True)
    official_email = Column(String(255), nullable=False)
    website = Column(String(512), nullable=True)
    registration_identifier = Column(String(128), nullable=True)
    country = Column(String(100), nullable=False, default="India")
    organization_type = Column(String(64), nullable=False, default="PRIVATE_COMPANY")
    verification_status = Column(String(32), nullable=False, default="PENDING", index=True)
    verified_at = Column(UTCDateTime, nullable=True)
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)
    updated_at = Column(UTCDateTime, nullable=False, default=utcnow, onupdate=utcnow)


class OrganizationMember(Base):
    __tablename__ = "organization_members"
    __table_args__ = (UniqueConstraint("organization_id", "user_id", name="uq_org_user"),)

    id = Column(String(36), primary_key=True, default=new_uuid)
    organization_id = Column(String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    member_role = Column(String(32), nullable=False)  # ADMIN, SIGNER, HR_VIEWER
    membership_status = Column(String(32), nullable=False, default="ACTIVE")  # INVITED, ACTIVE, SUSPENDED
    can_sign_offers = Column(Boolean, nullable=False, default=False)
    invited_by = Column(String(36), ForeignKey("users.id"), nullable=True)
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)

    organization = relationship("Organization")
    user = relationship("User", foreign_keys=[user_id])


class SigningKey(Base):
    __tablename__ = "signing_keys"

    id = Column(String(36), primary_key=True, default=new_uuid)
    organization_id = Column(String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=True)
    key_id = Column(String(128), nullable=False, unique=True, index=True)
    public_key = Column(Text, nullable=False)
    algorithm = Column(String(32), nullable=False, default="Ed25519")
    status = Column(String(32), nullable=False, default="ACTIVE")  # ACTIVE, ROTATED, REVOKED
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)
    activated_at = Column(UTCDateTime, nullable=False, default=utcnow)
    revoked_at = Column(UTCDateTime, nullable=True)
    # AES-256-GCM ciphertext of the raw Ed25519 private key. Never serialized to any API response.
    encrypted_private_key = Column(Text, nullable=True)
    rotated_at = Column(UTCDateTime, nullable=True)
    revocation_reason = Column(Text, nullable=True)


class Offer(Base):
    __tablename__ = "offers"

    id = Column(String(36), primary_key=True, default=new_uuid)
    organization_id = Column(String(36), ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True, index=True)
    candidate_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    issuer_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    offer_reference = Column(String(64), nullable=False, unique=True, index=True)
    candidate_name = Column(String(255), nullable=False)
    candidate_email = Column(String(255), nullable=False, index=True)
    role_title = Column(String(255), nullable=False)
    department = Column(String(128), nullable=True)
    employment_type = Column(String(64), nullable=True, default="FULL_TIME")
    location = Column(String(255), nullable=True)
    fixed_ctc = Column(Numeric(15, 2), nullable=False)
    variable_ctc = Column(Numeric(15, 2), nullable=True, default=0)
    bonus = Column(Numeric(15, 2), nullable=True, default=0)
    esop_details = Column(Text, nullable=True)
    currency = Column(String(10), nullable=False, default="INR")
    joining_date = Column(Date, nullable=True)
    issued_at = Column(UTCDateTime, nullable=True)
    expires_at = Column(UTCDateTime, nullable=True)
    additional_terms = Column(Text, nullable=True)
    offer_status = Column(String(32), nullable=False, default="ACTIVE")
    file_sha256 = Column(String(64), nullable=True, index=True)
    file_storage_path = Column(Text, nullable=True)
    signing_key_id = Column(String(128), nullable=True)
    signature = Column(Text, nullable=True)
    signed_payload = Column(JSON, nullable=True)
    revoked_at = Column(UTCDateTime, nullable=True)
    revocation_reason = Column(Text, nullable=True)
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)
    updated_at = Column(UTCDateTime, nullable=False, default=utcnow, onupdate=utcnow)

    organization = relationship("Organization")


class ForensicReport(Base):
    __tablename__ = "forensic_reports"

    id = Column(String(36), primary_key=True, default=new_uuid)
    offer_id = Column(String(36), ForeignKey("offers.id", ondelete="SET NULL"), nullable=True)
    uploaded_by = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    uploaded_filename = Column(String(255), nullable=False)
    uploaded_file_hash = Column(String(64), nullable=False, index=True)
    verdict = Column(String(32), nullable=False)  # VERIFIED, TAMPERED, SUSPICIOUS, UNVERIFIED, REVOKED, EXPIRED
    signature_valid = Column(Boolean, nullable=False, default=False)
    hash_match = Column(Boolean, nullable=False, default=False)
    metadata_flags = Column(JSON, nullable=False, default=list)
    structural_flags = Column(JSON, nullable=False, default=list)
    extracted_fields = Column(JSON, nullable=False, default=dict)
    risk_indicators = Column(JSON, nullable=False, default=list)
    indicator_score = Column(Integer, nullable=False, default=0)
    explanation = Column(Text, nullable=False)
    # Ordered list of {code, group, label, status: PASSED|FAILED|NOT_PERFORMED|INFO, detail}
    checks = Column(JSON, nullable=True)
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)


class ConsentRequest(Base):
    __tablename__ = "consent_requests"

    id = Column(String(36), primary_key=True, default=new_uuid)
    candidate_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    candidate_email = Column(String(255), nullable=False, index=True)
    requester_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    organization_id = Column(String(36), ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True)
    requested_fields = Column(JSON, nullable=False, default=list)
    purpose = Column(Text, nullable=False)
    request_status = Column(String(32), nullable=False, default="PENDING")  # PENDING, GRANTED, REJECTED, EXPIRED
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)
    expires_at = Column(UTCDateTime, nullable=False)

    organization = relationship("Organization")
    requester = relationship("User", foreign_keys=[requester_id])


class ConsentToken(Base):
    __tablename__ = "consent_tokens"

    id = Column(String(36), primary_key=True, default=new_uuid)
    offer_id = Column(String(36), ForeignKey("offers.id", ondelete="CASCADE"), nullable=False)
    candidate_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    requester_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    recipient_email = Column(String(255), nullable=False)
    recipient_org_name = Column(String(255), nullable=True)
    purpose = Column(Text, nullable=True)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    allowed_fields = Column(JSON, nullable=False, default=list)
    consent_version = Column(Integer, nullable=False, default=1)
    expires_at = Column(UTCDateTime, nullable=False)
    max_views = Column(Integer, nullable=False, default=3)
    successful_views = Column(Integer, nullable=False, default=0)
    revoked_at = Column(UTCDateTime, nullable=True)
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)

    offer = relationship("Offer")


class ConsentEvent(Base):
    __tablename__ = "consent_events"

    id = Column(String(36), primary_key=True, default=new_uuid)
    consent_token_id = Column(String(36), ForeignKey("consent_tokens.id", ondelete="CASCADE"), nullable=False, index=True)
    event_type = Column(String(64), nullable=False)
    actor_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    timestamp = Column(UTCDateTime, nullable=False, default=utcnow)
    relevant_metadata = Column(JSON, nullable=False, default=dict)


class FraudReport(Base):
    __tablename__ = "fraud_reports"

    id = Column(String(36), primary_key=True, default=new_uuid)
    reporter_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    target_type = Column(String(64), nullable=False)
    target_identifier = Column(String(255), nullable=False)
    report_category = Column(String(64), nullable=False)
    description = Column(Text, nullable=False)
    evidence_references = Column(JSON, nullable=False, default=list)
    forensic_report_id = Column(String(36), ForeignKey("forensic_reports.id", ondelete="SET NULL"), nullable=True)
    report_status = Column(String(32), nullable=False, default="SUBMITTED", index=True)
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)
    updated_at = Column(UTCDateTime, nullable=False, default=utcnow, onupdate=utcnow)

    reporter = relationship("User", foreign_keys=[reporter_id])


class ModerationAction(Base):
    __tablename__ = "moderation_actions"

    id = Column(String(36), primary_key=True, default=new_uuid)
    report_id = Column(String(36), ForeignKey("fraud_reports.id", ondelete="CASCADE"), nullable=False, index=True)
    moderator_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    action_type = Column(String(64), nullable=False)
    decision_reason = Column(Text, nullable=False)
    evidence_summary = Column(Text, nullable=True)
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)


class BlacklistEntry(Base):
    __tablename__ = "blacklist_entries"

    id = Column(String(36), primary_key=True, default=new_uuid)
    entity_type = Column(String(64), nullable=False)
    entity_identifier_hash = Column(String(64), nullable=False, index=True)
    display_identifier = Column(String(255), nullable=False)
    incident_count = Column(Integer, nullable=False, default=1)
    evidence_summary = Column(Text, nullable=False)
    verification_status = Column(String(32), nullable=False, default="CONFIRMED_RESTRICTED")
    listed_at = Column(UTCDateTime, nullable=False, default=utcnow)
    expires_at = Column(UTCDateTime, nullable=True)
    corrected_at = Column(UTCDateTime, nullable=True)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(String(36), primary_key=True, default=new_uuid)
    actor_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    organization_id = Column(String(36), ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True, index=True)
    action = Column(String(100), nullable=False)
    resource_type = Column(String(64), nullable=False)
    resource_id = Column(String(128), nullable=True)
    event_metadata = Column(JSON, nullable=False, default=dict)
    previous_hash = Column(String(64), nullable=False)
    event_hash = Column(String(64), nullable=False)
    timestamp = Column(UTCDateTime, nullable=False, default=utcnow, index=True)


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    notification_type = Column(String(64), nullable=False)
    title = Column(String(255), nullable=False)
    message = Column(Text, nullable=False)
    read_at = Column(UTCDateTime, nullable=True)
    created_at = Column(UTCDateTime, nullable=False, default=utcnow)


class RevokedToken(Base):
    """Denylist of JWT IDs invalidated before their natural expiry (logout)."""

    __tablename__ = "revoked_tokens"

    jti = Column(String(64), primary_key=True)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    expires_at = Column(UTCDateTime, nullable=False, index=True)
    revoked_at = Column(UTCDateTime, nullable=False, default=utcnow)
