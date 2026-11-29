"""Ed25519 signing keys, canonical payloads and signature verification.

Each organization owns its signing keys. The raw private key never leaves this module: it is
generated here, wrapped with AES-256-GCM under the deployment key-encryption key and stored only
as ciphertext. Only public keys are ever serialized to API responses.
"""
import base64
import hashlib
import json
import os
import secrets
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Optional

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.models import SigningKey

settings = get_settings()

PAYLOAD_SCHEMA_VERSION = "2.0"
KEY_STATUS_ACTIVE = "ACTIVE"
KEY_STATUS_ROTATED = "ROTATED"
KEY_STATUS_REVOKED = "REVOKED"
# A rotated key no longer signs but signatures it already produced stay valid.
VERIFYING_KEY_STATUSES = {KEY_STATUS_ACTIVE, KEY_STATUS_ROTATED}


class SigningKeyError(RuntimeError):
    pass


def canonicalize_payload(payload: dict[str, Any]) -> bytes:
    """Deterministic serialization used for both signing and verification.

    UTF-8 JSON, keys sorted lexicographically at every level, no insignificant whitespace,
    non-ASCII escaped. Payload values are restricted to strings, null and nested objects, so
    there is no number-formatting ambiguity.
    """
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def format_money(value: Decimal | float | int | None) -> str:
    return f"{Decimal(str(value or 0)):.2f}"


def _iso_utc(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


def _wrap_private_key(raw: bytes, key_id: str) -> str:
    nonce = os.urandom(12)
    ciphertext = AESGCM(settings.get_signing_kek()).encrypt(nonce, raw, key_id.encode("utf-8"))
    return "v1." + base64.b64encode(nonce + ciphertext).decode()


def _unwrap_private_key(blob: str, key_id: str) -> Ed25519PrivateKey:
    try:
        version, encoded = blob.split(".", 1)
        if version != "v1":
            raise ValueError("unsupported key wrapping version")
        data = base64.b64decode(encoded)
        raw = AESGCM(settings.get_signing_kek()).decrypt(data[:12], data[12:], key_id.encode("utf-8"))
        return Ed25519PrivateKey.from_private_bytes(raw)
    except Exception as exc:  # wrong KEK, corrupted ciphertext, key_id mismatch
        raise SigningKeyError(f"Signing key {key_id} could not be unwrapped") from exc


def create_signing_key(db: Session, organization_id: str) -> SigningKey:
    private_key = Ed25519PrivateKey.generate()
    raw_private = private_key.private_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PrivateFormat.Raw,
        encryption_algorithm=serialization.NoEncryption(),
    )
    raw_public = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    now = datetime.now(timezone.utc)
    key_id = f"org-{organization_id[:8]}-{now.strftime('%Y%m%d')}-{secrets.token_hex(4)}"
    record = SigningKey(
        organization_id=organization_id,
        key_id=key_id,
        public_key=base64.b64encode(raw_public).decode(),
        algorithm="Ed25519",
        status=KEY_STATUS_ACTIVE,
        activated_at=now,
        encrypted_private_key=_wrap_private_key(raw_private, key_id),
    )
    db.add(record)
    db.flush()
    return record


def get_active_signing_key(db: Session, organization_id: str, *, create: bool = True) -> Optional[SigningKey]:
    record = (
        db.query(SigningKey)
        .filter(
            SigningKey.organization_id == organization_id,
            SigningKey.status == KEY_STATUS_ACTIVE,
            SigningKey.encrypted_private_key.isnot(None),
        )
        .order_by(SigningKey.activated_at.desc())
        .first()
    )
    if record is None and create:
        record = create_signing_key(db, organization_id)
    return record


def rotate_signing_key(db: Session, organization_id: str) -> SigningKey:
    """Retire the organization's active key(s) and issue a new one. Old signatures stay valid."""
    now = datetime.now(timezone.utc)
    for key in (
        db.query(SigningKey)
        .filter(SigningKey.organization_id == organization_id, SigningKey.status == KEY_STATUS_ACTIVE)
        .all()
    ):
        key.status = KEY_STATUS_ROTATED
        key.rotated_at = now
    db.flush()
    return create_signing_key(db, organization_id)


def revoke_signing_key(db: Session, key: SigningKey, reason: str) -> SigningKey:
    """Mark a key as compromised. Every signature it produced stops being trusted."""
    key.status = KEY_STATUS_REVOKED
    key.revoked_at = datetime.now(timezone.utc)
    key.revocation_reason = reason
    key.encrypted_private_key = None
    db.flush()
    return key


def sign_payload(key: SigningKey, payload: dict[str, Any]) -> str:
    if key.status != KEY_STATUS_ACTIVE or not key.encrypted_private_key:
        raise SigningKeyError(f"Signing key {key.key_id} is not active")
    if payload.get("signing_key_id") != key.key_id:
        raise SigningKeyError("Payload signing_key_id does not match the signing key")
    private_key = _unwrap_private_key(key.encrypted_private_key, key.key_id)
    return base64.b64encode(private_key.sign(canonicalize_payload(payload))).decode()


def verify_offer_signature(payload: dict[str, Any], signature_b64: str, public_key_b64: str) -> bool:
    try:
        public_key = Ed25519PublicKey.from_public_bytes(base64.b64decode(public_key_b64))
        public_key.verify(base64.b64decode(signature_b64), canonicalize_payload(payload))
        return True
    except (InvalidSignature, ValueError, TypeError):
        return False


def build_canonical_offer_payload(
    *,
    offer_id: str,
    offer_reference: str,
    organization_id: str,
    issuer_id: str,
    file_sha256: str,
    candidate_name: str,
    candidate_email: str,
    role_title: str,
    department: Optional[str],
    employment_type: Optional[str],
    location: Optional[str],
    fixed_ctc: Decimal,
    variable_ctc: Decimal,
    bonus: Decimal,
    currency: str,
    joining_date: Optional[date],
    issued_at: datetime,
    expires_at: Optional[datetime],
    signing_key_id: str,
) -> dict[str, Any]:
    return {
        "schema_version": PAYLOAD_SCHEMA_VERSION,
        "offer_id": offer_id,
        "offer_reference": offer_reference,
        "organization_id": organization_id,
        "issuer_id": issuer_id,
        "file_sha256": file_sha256,
        "candidate": {
            "name": candidate_name,
            # The email is committed to without placing it in the payload in clear text.
            "email_sha256": hashlib.sha256(candidate_email.lower().strip().encode("utf-8")).hexdigest(),
        },
        "role_title": role_title,
        "department": department,
        "employment_type": employment_type,
        "location": location,
        "compensation": {
            "currency": currency,
            "fixed_ctc": format_money(fixed_ctc),
            "variable_ctc": format_money(variable_ctc),
            "bonus": format_money(bonus),
        },
        "joining_date": joining_date.isoformat() if joining_date else None,
        "issued_at": _iso_utc(issued_at),
        "expires_at": _iso_utc(expires_at),
        "signing_key_id": signing_key_id,
    }
