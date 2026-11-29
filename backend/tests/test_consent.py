import hashlib
from datetime import datetime, timedelta, timezone

from app.database.models import ConsentRequest, ConsentToken
from app.database.session import SessionLocal
from conftest import issue_offer, make_plain_pdf, register, unique_email


def grant(client, candidate, offer_id, recipient_email, fields, **extra):
    body = {"offer_id": offer_id, "allowed_fields": fields, "recipient_email": recipient_email, **extra}
    return client.post("/api/v1/consent/grant", json=body, headers=candidate.headers)


def access(client, actor, token):
    headers = actor.headers if actor else {}
    return client.post("/api/v1/consent/share/access", json={"token": token}, headers=headers)


def test_field_filtering_hides_everything_not_consented(client, world):
    offer = issue_offer(
        client, world.admin, world.candidate.email,
        role_title="Principal Engineer", fixed_ctc=5123456, variable_ctc=611111, bonus=322222, location="Pune, India",
    )
    res = grant(client, world.candidate, offer["id"], world.recruiter.email, ["fixed_ctc", "offer_status"], max_views=5)
    assert res.status_code == 201, res.text
    token = res.json()["share_token"]
    assert res.json()["consent_version"] == 2

    cert = access(client, world.recruiter, token)
    assert cert.status_code == 200, cert.text
    data = cert.json()
    assert data["disclosed_data"] == {"fixed_ctc": 5123456.0, "currency": "INR", "offer_status": "ACTIVE"}
    assert data["allowed_fields"] == ["fixed_ctc", "offer_status"]
    assert data["verification"] == {
        "status": "VERIFIED", "signature_valid": True, "issuer_verified": True, "checked_at": data["verification"]["checked_at"],
    }
    assert data["successful_views"] == 1 and data["max_views"] == 5

    # Nothing that was withheld appears anywhere in the response: not the other amounts, the role,
    # the location, the employer, nor the offer reference (which would identify the employer via the QR lookup).
    org = client.get(f"/api/v1/organizations/{world.org_id}", headers=world.admin.headers).json()
    for hidden in ("611111", "322222", "Principal Engineer", "Pune", org["name"], org["domain"],
                   offer["offer_reference"], offer["id"], offer["file_sha256"], world.org_id):
        assert hidden not in cert.text, hidden

    # Sensitive responses are never cacheable.
    assert "no-store" in cert.headers["cache-control"]
    assert cert.headers["pragma"] == "no-cache"
    assert cert.headers["referrer-policy"] == "no-referrer"


def test_employer_identity_only_when_candidate_chooses(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    token = grant(client, world.candidate, offer["id"], world.recruiter.email,
                  ["employer_name", "role_title", "joining_date"]).json()["share_token"]
    disclosed = access(client, world.recruiter, token).json()["disclosed_data"]
    assert set(disclosed) == {"employer_name", "role_title", "joining_date"}
    assert disclosed["role_title"] == "Software Engineer"
    assert "fixed_ctc" not in disclosed and "currency" not in disclosed


def test_recipient_binding_and_authentication(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    token = grant(client, world.candidate, offer["id"], world.recruiter.email, ["fixed_ctc"]).json()["share_token"]

    assert access(client, None, token).status_code == 401
    assert access(client, world.outsider, token).status_code == 403
    assert access(client, world.other_candidate, token).status_code == 403
    assert access(client, world.recruiter, "x" * 43).status_code == 404
    # Denied attempts do not consume views.
    assert access(client, world.recruiter, token).json()["successful_views"] == 1
    # The token is not accepted in a URL any more.
    assert client.get(f"/api/v1/consent/share/{token}", headers=world.recruiter.headers).status_code in (404, 405)


def test_access_limit_is_enforced(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    token = grant(client, world.candidate, offer["id"], world.recruiter.email, ["fixed_ctc"], max_views=2).json()["share_token"]

    # The candidate's own preview does not use up the recipient's views.
    preview = access(client, world.candidate, token)
    assert preview.status_code == 200 and preview.json()["is_owner_preview"] is True
    assert preview.json()["successful_views"] == 0

    assert access(client, world.recruiter, token).json()["successful_views"] == 1
    assert access(client, world.recruiter, token).json()["successful_views"] == 2
    blocked = access(client, world.recruiter, token)
    assert blocked.status_code == 403 and "view limit" in blocked.json()["detail"].lower()

    db = SessionLocal()
    row = db.query(ConsentToken).filter(ConsentToken.token_hash == hashlib.sha256(token.encode()).hexdigest()).first()
    assert row.successful_views == 2  # never exceeds max_views
    db.close()


def test_revoked_link_stops_working_immediately(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    res = grant(client, world.candidate, offer["id"], world.recruiter.email, ["fixed_ctc"], max_views=10).json()
    token, token_id = res["share_token"], res["token_id"]
    assert access(client, world.recruiter, token).status_code == 200

    # Only the owning candidate can revoke.
    assert client.post(f"/api/v1/consent/{token_id}/revoke", headers=world.other_candidate.headers).status_code == 404
    assert client.post(f"/api/v1/consent/{token_id}/revoke", headers=world.recruiter.headers).status_code == 403
    assert access(client, world.recruiter, token).status_code == 200

    assert client.post(f"/api/v1/consent/{token_id}/revoke", headers=world.candidate.headers).status_code == 200
    denied = access(client, world.recruiter, token)
    assert denied.status_code == 403 and "revoked" in denied.json()["detail"]
    assert "fixed_ctc" not in denied.text
    assert access(client, world.candidate, token).status_code == 410


def test_expired_link_is_rejected(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    res = grant(client, world.candidate, offer["id"], world.recruiter.email, ["fixed_ctc"], expiry_hours=1).json()
    token = res["share_token"]
    assert access(client, world.recruiter, token).status_code == 200

    db = SessionLocal()
    row = db.query(ConsentToken).filter(ConsentToken.id == res["token_id"]).first()
    row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    db.commit()
    db.close()

    expired = access(client, world.recruiter, token)
    assert expired.status_code == 410 and "expired" in expired.json()["detail"]
    assert "disclosed_data" not in expired.text


def test_only_token_hash_is_stored(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    res = grant(client, world.candidate, offer["id"], world.recruiter.email, ["fixed_ctc"]).json()
    token = res["share_token"]
    assert len(token) >= 43  # 32 random bytes, URL-safe base64

    db = SessionLocal()
    row = db.query(ConsentToken).filter(ConsentToken.id == res["token_id"]).first()
    assert row.token_hash == hashlib.sha256(token.encode()).hexdigest()
    assert row.consent_version == 2 and row.allowed_fields == ["fixed_ctc"]
    assert row.recipient_email == world.recruiter.email
    db.close()

    # The raw token is not retrievable from any listing or audit trail afterwards.
    for path in ("/api/v1/consent/history", "/api/v1/audit/logs?limit=200", f"/api/v1/offers/{offer['id']}"):
        assert token not in client.get(path, headers=world.candidate.headers).text
    assert token not in client.get("/api/v1/audit/logs?limit=200", headers=world.moderator.headers).text


def test_candidates_can_only_share_their_own_signed_offers(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    # Someone else's offer.
    assert grant(client, world.other_candidate, offer["id"], world.recruiter.email, ["fixed_ctc"]).status_code == 404
    # Staff cannot create shares.
    assert grant(client, world.admin, offer["id"], world.recruiter.email, ["fixed_ctc"]).status_code == 403
    # Unknown or empty field lists.
    assert grant(client, world.candidate, offer["id"], world.recruiter.email, ["fixed_ctc", "candidate_email"]).status_code == 400
    assert grant(client, world.candidate, offer["id"], world.recruiter.email, []).status_code == 422
    # Out-of-range limits.
    assert grant(client, world.candidate, offer["id"], world.recruiter.email, ["fixed_ctc"], max_views=0).status_code == 422
    assert grant(client, world.candidate, offer["id"], world.recruiter.email, ["fixed_ctc"], expiry_hours=100000).status_code == 422
    # Sharing with yourself is pointless and rejected.
    assert grant(client, world.candidate, offer["id"], world.candidate.email, ["fixed_ctc"]).status_code == 400

    # An uploaded, unverifiable document cannot be turned into a certificate.
    stranger = register(client, "CANDIDATE")
    up = client.post(
        "/api/v1/offers/upload", files={"file": ("o.pdf", make_plain_pdf("Self-made offer"), "application/pdf")}, headers=stranger.headers
    ).json()
    assert grant(client, stranger, up["offer"]["id"], world.recruiter.email, ["fixed_ctc"]).status_code == 400


def test_certificate_reflects_current_offer_status(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    token = grant(client, world.candidate, offer["id"], world.recruiter.email, ["fixed_ctc"], max_views=5).json()["share_token"]
    assert access(client, world.recruiter, token).json()["verification"]["status"] == "VERIFIED"
    client.post(f"/api/v1/offers/{offer['id']}/revoke", json={"reason": "Withdrawn"}, headers=world.admin.headers)
    # The recipient is told the offer is revoked even though "offer_status" was not shared.
    assert access(client, world.recruiter, token).json()["verification"]["status"] == "REVOKED"


def test_recipient_history_does_not_leak_offer_identity(client, world):
    candidate = register(client, "CANDIDATE")
    recruiter = register(client, "HR")
    offer = issue_offer(client, world.admin, candidate.email, role_title="Secret Role Title")
    token = grant(client, candidate, offer["id"], recruiter.email, ["fixed_ctc"]).json()["share_token"]
    access(client, world.outsider, token)  # a failed attempt by someone else
    access(client, recruiter, token)

    theirs = client.get("/api/v1/consent/history", headers=recruiter.headers)
    assert len(theirs.json()) == 1
    for hidden in ("Secret Role Title", offer["offer_reference"], offer["id"], world.outsider.email):
        assert hidden not in theirs.text
    assert theirs.json()[0]["events"] == []

    mine = client.get("/api/v1/consent/history", headers=candidate.headers).json()
    assert mine[0]["offer_reference"] == offer["offer_reference"]
    event_types = [e["event_type"] for e in mine[0]["events"]]
    assert {"SHARE_LINK_CREATED", "SHARE_VIEWED", "FAILED_ACCESS_UNAUTHORIZED_RECIPIENT"} <= set(event_types)
    # The offer detail shows the same sharing activity to its owner.
    shares = client.get(f"/api/v1/offers/{offer['id']}", headers=candidate.headers).json()["shares"]
    assert shares[0]["recipient_email"] == recruiter.email and shares[0]["successful_views"] == 1
    assert client.get("/api/v1/consent/history", headers=world.moderator.headers).status_code == 403


def test_consent_request_flow(client, world):
    candidate = register(client, "CANDIDATE")
    recruiter = register(client, "HR")
    offer = issue_offer(client, world.admin, candidate.email)

    res = client.post(
        "/api/v1/consent/requests",
        json={"candidate_email": candidate.email, "requested_fields": ["fixed_ctc", "employer_name"], "purpose": "Competing offer check"},
        headers=recruiter.headers,
    )
    assert res.status_code == 201, res.text
    req_id = res.json()["id"]
    assert client.post(
        "/api/v1/consent/requests",
        json={"candidate_email": candidate.email, "requested_fields": ["salary_history"], "purpose": "Bad field"},
        headers=recruiter.headers,
    ).status_code == 400

    # Only the addressed candidate can answer it.
    body = {"offer_id": offer["id"], "allowed_fields": ["fixed_ctc"], "max_views": 1}
    assert client.post(f"/api/v1/consent/requests/{req_id}/grant", json=body, headers=world.other_candidate.headers).status_code == 404
    assert [r["id"] for r in client.get("/api/v1/consent/requests", headers=candidate.headers).json()] == [req_id]
    assert client.get("/api/v1/consent/requests", headers=world.other_candidate.headers).json() == []

    # The candidate grants fewer fields than were asked for; the requester becomes the bound recipient.
    granted = client.post(f"/api/v1/consent/requests/{req_id}/grant", json=body, headers=candidate.headers)
    assert granted.status_code == 201, granted.text
    assert granted.json()["recipient_email"] == recruiter.email
    cert = access(client, recruiter, granted.json()["share_token"]).json()
    assert set(cert["disclosed_data"]) == {"fixed_ctc", "currency"}
    assert client.post(f"/api/v1/consent/requests/{req_id}/grant", json=body, headers=candidate.headers).status_code == 409

    # Expired requests cannot be granted.
    res = client.post(
        "/api/v1/consent/requests", json={"candidate_email": candidate.email, "purpose": "Second request"}, headers=recruiter.headers
    )
    db = SessionLocal()
    row = db.query(ConsentRequest).filter(ConsentRequest.id == res.json()["id"]).first()
    row.expires_at = datetime.now(timezone.utc) - timedelta(hours=1)
    db.commit()
    db.close()
    assert client.post(f"/api/v1/consent/requests/{res.json()['id']}/grant", json=body, headers=candidate.headers).status_code == 410

    # Rejecting works and is final.
    res = client.post(
        "/api/v1/consent/requests", json={"candidate_email": candidate.email, "purpose": "Third request"}, headers=recruiter.headers
    )
    assert client.post(f"/api/v1/consent/requests/{res.json()['id']}/reject", headers=candidate.headers).status_code == 200
    assert client.post(f"/api/v1/consent/requests/{res.json()['id']}/grant", json=body, headers=candidate.headers).status_code == 409
