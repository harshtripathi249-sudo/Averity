import base64
import hashlib
import json
import re

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from app.cryptography.keys import canonicalize_payload, sha256_bytes, verify_offer_signature
from app.database.models import Offer, SigningKey
from app.database.session import SessionLocal
from conftest import download_pdf, issue_offer, make_org, register, unique_email, verify_pdf


def _db_offer(offer_id: str) -> Offer:
    db = SessionLocal()
    try:
        return db.query(Offer).filter(Offer.id == offer_id).first()
    finally:
        db.close()


def test_canonical_serialization_is_deterministic():
    a = {"b": "2", "a": {"y": None, "x": "é"}}
    b = {"a": {"x": "é", "y": None}, "b": "2"}
    assert canonicalize_payload(a) == canonicalize_payload(b)
    assert canonicalize_payload(a) == b'{"a":{"x":"\\u00e9","y":null},"b":"2"}'


def test_sha256_matches_hashlib():
    data = b"%PDF-1.7 sample bytes"
    assert sha256_bytes(data) == hashlib.sha256(data).hexdigest()


def test_issued_offer_is_hashed_signed_and_independently_verifiable(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    assert re.fullmatch(r"AVERITY-[A-HJ-NP-Z2-9]{10}", offer["offer_reference"])
    assert offer["has_signature"] is True
    assert offer["verification_verdict"] == "VERIFIED"

    # SHA-256 covers exactly the stored PDF bytes (QR code included).
    pdf = download_pdf(client, offer["id"], world.candidate)
    assert pdf.startswith(b"%PDF-")
    assert hashlib.sha256(pdf).hexdigest() == offer["file_sha256"]

    row = _db_offer(offer["id"])
    payload = row.signed_payload
    assert payload["schema_version"] == "2.0"
    assert payload["offer_id"] == offer["id"]
    assert payload["organization_id"] == world.org_id
    assert payload["file_sha256"] == offer["file_sha256"]
    assert payload["signing_key_id"] == offer["signing_key_id"]
    assert payload["compensation"] == {
        "currency": "INR", "fixed_ctc": "1800000.00", "variable_ctc": "200000.00", "bonus": "100000.00",
    }
    assert payload["issued_at"].endswith("+00:00")
    assert world.candidate.email not in json.dumps(payload)  # only a hash of the email is signed

    # Verify with nothing but the public key from the public registry and the cryptography library.
    key = client.get(f"/api/v1/verification/keys/{offer['signing_key_id']}").json()
    assert key["algorithm"] == "Ed25519" and key["status"] == "ACTIVE"
    public_key = Ed25519PublicKey.from_public_bytes(base64.b64decode(key["public_key"]))
    public_key.verify(base64.b64decode(row.signature), canonicalize_payload(payload))  # raises if invalid

    # Any change to the payload or the signature breaks verification.
    altered = json.loads(json.dumps(payload))
    altered["compensation"]["fixed_ctc"] = "9900000.00"
    assert verify_offer_signature(altered, row.signature, key["public_key"]) is False
    assert verify_offer_signature(payload, base64.b64encode(b"\x00" * 64).decode(), key["public_key"]) is False


def test_private_keys_never_leave_the_backend(client, world):
    offer = issue_offer(client, world.admin, unique_email("c"))
    listing = client.get("/api/v1/organizations/signing-keys", headers=world.admin.headers)
    public = client.get(f"/api/v1/verification/keys/{offer['signing_key_id']}")
    for res in (listing, public):
        assert res.status_code == 200
        assert "private" not in res.text.lower()

    db = SessionLocal()
    key = db.query(SigningKey).filter(SigningKey.key_id == offer["signing_key_id"]).first()
    db.close()
    # Stored wrapped (AES-GCM): nonce(12) + key(32) + tag(16) bytes, not a raw 32-byte key.
    assert key.encrypted_private_key.startswith("v1.")
    assert len(base64.b64decode(key.encrypted_private_key[3:])) == 60


def test_key_rotation_keeps_old_offers_valid(client, world):
    admin = register(client, "COMPANY_ADMIN")
    make_org(client, admin, world.moderator)
    candidate = register(client, "CANDIDATE")
    old = issue_offer(client, admin, candidate.email)

    # Only the organization's admin can rotate.
    assert client.post("/api/v1/organizations/signing-keys/rotate", headers=world.admin.headers).status_code == 201
    res = client.post("/api/v1/organizations/signing-keys/rotate", headers=admin.headers)
    assert res.status_code == 201
    new_key_id = res.json()["key_id"]
    assert new_key_id != old["signing_key_id"]

    statuses = {k["key_id"]: k["status"] for k in client.get("/api/v1/organizations/signing-keys", headers=admin.headers).json()}
    assert statuses[old["signing_key_id"]] == "ROTATED" and statuses[new_key_id] == "ACTIVE"

    new = issue_offer(client, admin, candidate.email)
    assert new["signing_key_id"] == new_key_id
    pdf = download_pdf(client, old["id"], candidate)
    assert verify_pdf(client, candidate, pdf).json()["verdict"] == "VERIFIED"


def test_key_revocation_distrusts_its_signatures(client, world):
    admin = register(client, "COMPANY_ADMIN")
    make_org(client, admin, world.moderator)
    candidate = register(client, "CANDIDATE")
    offer = issue_offer(client, admin, candidate.email)
    pdf = download_pdf(client, offer["id"], candidate)
    key_id = offer["signing_key_id"]

    # Another organization cannot revoke this key.
    assert client.post(
        f"/api/v1/organizations/signing-keys/{key_id}/revoke", json={"reason": "hostile attempt"}, headers=world.admin.headers
    ).status_code == 404
    res = client.post(
        f"/api/v1/organizations/signing-keys/{key_id}/revoke", json={"reason": "Laptop with key access stolen"}, headers=admin.headers
    )
    assert res.status_code == 200 and res.json()["status"] == "REVOKED"

    report = verify_pdf(client, candidate, pdf).json()
    assert report["verdict"] == "REVOKED"
    assert client.get(f"/api/v1/offers/{offer['id']}", headers=candidate.headers).json()["verification_verdict"] == "REVOKED"
    assert client.get(f"/api/v1/verification/qr/{offer['offer_reference']}").json()["registry_status"] == "REVOKED"

    # Issuing continues with a fresh key.
    replacement = issue_offer(client, admin, candidate.email)
    assert replacement["signing_key_id"] != key_id and replacement["verification_verdict"] == "VERIFIED"


def test_revoked_offer_is_terminal(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    pdf = download_pdf(client, offer["id"], world.candidate)
    res = client.post(f"/api/v1/offers/{offer['id']}/revoke", json={"reason": "Position withdrawn"}, headers=world.admin.headers)
    assert res.status_code == 200 and res.json()["offer_status"] == "REVOKED"

    for status in ("ACTIVE", "ACCEPTED"):
        res = client.patch(f"/api/v1/offers/{offer['id']}/status", json={"offer_status": status}, headers=world.admin.headers)
        assert res.status_code in (400, 409)
    assert client.post(f"/api/v1/offers/{offer['id']}/respond", json={"decision": "ACCEPTED"}, headers=world.candidate.headers).status_code == 409
    assert client.post(f"/api/v1/offers/{offer['id']}/revoke", json={"reason": "again"}, headers=world.admin.headers).status_code == 409
    assert verify_pdf(client, world.candidate, pdf).json()["verdict"] == "REVOKED"


def test_database_tampering_breaks_verification(client, world):
    """Editing the offer row without the private key cannot produce a VERIFIED record."""
    candidate = register(client, "CANDIDATE")
    offer = issue_offer(client, world.admin, candidate.email)
    db = SessionLocal()
    row = db.query(Offer).filter(Offer.id == offer["id"]).first()
    row.fixed_ctc = 9900000
    db.commit()
    db.close()

    detail = client.get(f"/api/v1/offers/{offer['id']}", headers=candidate.headers).json()
    assert detail["verification_verdict"] == "UNVERIFIED"
    assert detail["registry_checks"]["record_consistent"] is False
    pdf = download_pdf(client, offer["id"], candidate)
    assert verify_pdf(client, candidate, pdf).json()["verdict"] == "UNVERIFIED"


def test_offer_input_validation(client, world):
    base = {"candidate_name": "A B", "candidate_email": unique_email("c"), "role_title": "Dev", "fixed_ctc": 100}
    for bad in (
        {"fixed_ctc": -5},
        {"fixed_ctc": 0},
        {"variable_ctc": -1},
        {"currency": "DOGE"},
        {"employment_type": "WHATEVER"},
        {"candidate_email": "not-an-email"},
        {"joining_date": "2001-01-01"},
        {"offer_expiry_days": 0},
        {"candidate_name": "A"},
    ):
        res = client.post("/api/v1/offers/issue", json={**base, **bad}, headers=world.admin.headers)
        assert res.status_code == 422, (bad, res.text)
    # Offers cannot be addressed to staff accounts.
    res = client.post("/api/v1/offers/issue", json={**base, "candidate_email": world.recruiter.email}, headers=world.admin.headers)
    assert res.status_code == 400


def test_candidate_vault_and_response(client, world):
    candidate = register(client, "CANDIDATE")
    offer = issue_offer(client, world.admin, candidate.email, role_title="Data Engineer")
    issue_offer(client, world.admin, candidate.email, role_title="ML Engineer")

    listing = client.get("/api/v1/offers", headers=candidate.headers).json()
    assert len(listing) == 2
    assert [o["role_title"] for o in client.get("/api/v1/offers?q=data", headers=candidate.headers).json()] == ["Data Engineer"]
    assert len(client.get("/api/v1/offers?status=VERIFIED", headers=candidate.headers).json()) == 2
    assert client.get("/api/v1/offers?status=REVOKED", headers=candidate.headers).json() == []

    # Another candidate cannot respond to it; the owner can, once.
    assert client.post(f"/api/v1/offers/{offer['id']}/respond", json={"decision": "ACCEPTED"}, headers=world.other_candidate.headers).status_code == 403
    res = client.post(f"/api/v1/offers/{offer['id']}/respond", json={"decision": "ACCEPTED"}, headers=candidate.headers)
    assert res.status_code == 200 and res.json()["offer_status"] == "ACCEPTED"
    assert client.post(f"/api/v1/offers/{offer['id']}/respond", json={"decision": "DECLINED"}, headers=candidate.headers).status_code == 409
    assert "shares" in client.get(f"/api/v1/offers/{offer['id']}", headers=candidate.headers).json()
    assert "shares" not in client.get(f"/api/v1/offers/{offer['id']}", headers=world.admin.headers).json()
