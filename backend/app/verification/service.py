"""Single source of truth for "is this stored offer record cryptographically trustworthy?".

Used by the offer vault, the public QR endpoint, the upload verification pipeline and the
compensation certificate, so every surface reports the same status for the same record.
"""
import hashlib
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Optional

from sqlalchemy.orm import Session

from app.cryptography.keys import (
    KEY_STATUS_REVOKED,
    VERIFYING_KEY_STATUSES,
    format_money,
    verify_offer_signature,
)
from app.database.models import Offer, Organization, SigningKey


@dataclass
class RegistryCheck:
    has_signed_record: bool = False
    signature_valid: bool = False
    record_consistent: bool = False
    key_id: Optional[str] = None
    key_status: str = "UNKNOWN"
    key_belongs_to_issuer: bool = False
    issuer_name: Optional[str] = None
    issuer_domain: Optional[str] = None
    issuer_status: str = "UNREGISTERED"
    offer_status: Optional[str] = None
    is_expired: bool = False
    signed_file_sha256: Optional[str] = None
    # VERIFIED | REVOKED | EXPIRED | UNVERIFIED — status of the stored record itself.
    status: str = "UNVERIFIED"
    reason: str = "No issuer-signed record exists for this offer."

    @property
    def trusted(self) -> bool:
        """The record is authentic and its issuer and key are currently trusted."""
        return (
            self.has_signed_record
            and self.signature_valid
            and self.record_consistent
            and self.key_belongs_to_issuer
            and self.key_status in VERIFYING_KEY_STATUSES
            and self.issuer_status == "VERIFIED"
        )


def _as_utc(value: Optional[datetime]) -> Optional[datetime]:
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _money_equal(db_value, payload_value) -> bool:
    try:
        return format_money(db_value) == format_money(Decimal(str(payload_value)))
    except (InvalidOperation, TypeError, ValueError):
        return False


def _record_matches_payload(offer: Offer, payload: dict) -> bool:
    """The database columns shown to users must equal what the issuer actually signed."""
    reference = payload.get("offer_reference") or payload.get("offer_id")  # schema 1.0 used offer_id
    compensation = payload.get("compensation") or {}
    checks = [
        reference == offer.offer_reference,
        payload.get("organization_id") == offer.organization_id,
        payload.get("file_sha256") == offer.file_sha256,
        payload.get("signing_key_id") == offer.signing_key_id,
        payload.get("role_title") == offer.role_title,
        compensation.get("currency") == offer.currency,
        _money_equal(offer.fixed_ctc, compensation.get("fixed_ctc")),
        _money_equal(offer.variable_ctc, compensation.get("variable_ctc")),
        _money_equal(offer.bonus, compensation.get("bonus")),
    ]
    if payload.get("schema_version") == "2.0":
        checks.append(payload.get("offer_id") == offer.id)
        checks.append((payload.get("joining_date") or None) == (offer.joining_date.isoformat() if offer.joining_date else None))
        expires_at = _as_utc(offer.expires_at)
        checks.append((payload.get("expires_at") or None) == (expires_at.isoformat() if expires_at else None))
        candidate = payload.get("candidate") or {}
        checks.append(candidate.get("name") == offer.candidate_name)
        checks.append(
            candidate.get("email_sha256")
            == hashlib.sha256((offer.candidate_email or "").lower().strip().encode("utf-8")).hexdigest()
        )
    return all(checks)


def evaluate_offer_record(db: Session, offer: Offer) -> RegistryCheck:
    result = RegistryCheck(offer_status=offer.offer_status, key_id=offer.signing_key_id)

    org = (
        db.query(Organization).filter(Organization.id == offer.organization_id).first()
        if offer.organization_id
        else None
    )
    if org:
        result.issuer_name = org.name
        result.issuer_domain = org.domain
        result.issuer_status = org.verification_status

    if offer.offer_status in {"ACCEPTED", "DECLINED"}:
        result.is_expired = False  # the validity window no longer applies once the candidate responded
    else:
        expires_at = _as_utc(offer.expires_at)
        result.is_expired = offer.offer_status == "EXPIRED" or (
            expires_at is not None and expires_at < datetime.now(timezone.utc)
        )

    payload = offer.signed_payload
    if not (isinstance(payload, dict) and offer.signature and offer.signing_key_id):
        return result
    result.has_signed_record = True
    result.signed_file_sha256 = payload.get("file_sha256")

    key = db.query(SigningKey).filter(SigningKey.key_id == offer.signing_key_id).first()
    if key:
        result.key_status = key.status
        # organization_id NULL marks a legacy platform key kept for verification only.
        result.key_belongs_to_issuer = key.organization_id is None or key.organization_id == offer.organization_id
        result.signature_valid = verify_offer_signature(payload, offer.signature, key.public_key)
    result.record_consistent = _record_matches_payload(offer, payload)

    if not key:
        result.reason = "The signing key referenced by this offer is not in the key registry."
    elif not result.signature_valid:
        result.reason = "The Ed25519 signature does not validate against the issuer's public key."
    elif not result.key_belongs_to_issuer:
        result.reason = "The signing key does not belong to the issuing organization."
    elif not result.record_consistent:
        result.reason = "The stored offer record no longer matches the data the issuer signed."
    elif key.status == KEY_STATUS_REVOKED:
        result.status = "REVOKED"
        result.reason = "The issuer revoked the signing key used for this offer, so its signature is no longer trusted."
    elif result.issuer_status != "VERIFIED":
        result.reason = f"The issuing organization is not currently verified (status: {result.issuer_status})."
    elif offer.offer_status == "REVOKED":
        result.status = "REVOKED"
        result.reason = "The issuing organization revoked this offer."
    elif result.is_expired:
        result.status = "EXPIRED"
        result.reason = "The signature is valid but the offer's validity period has ended."
    else:
        result.status = "VERIFIED"
        result.reason = "Valid Ed25519 signature from a verified issuer over this offer record."
    return result
