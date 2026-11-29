import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.audit.service import GENESIS_HASH, verify_audit_chain
from app.database.models import AuditLog
from app.database.session import SessionLocal, engine
from conftest import download_pdf, issue_offer, make_org, make_plain_pdf, register, unique_email, verify_pdf

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def submit(client, actor, **overrides):
    body = {
        "target_type": "DOMAIN",
        "target_identifier": f"fake-{unique_email('x').split('@')[0]}.in",
        "report_category": "PAYMENT_DEMAND",
        "description": "Asked for INR 10,000 processing fee before the interview.",
    }
    body.update(overrides)
    return client.post("/api/v1/fraud-reports", json=body, headers=actor.headers)


def decide(client, moderator, report_id, decision, **extra):
    body = {"decision": decision, "decision_reason": "Reviewed the submitted evidence in full.", **extra}
    return client.post(f"/api/v1/admin/reports/{report_id}/decision", json=body, headers=moderator.headers)


def registry(client, moderator):
    return client.get("/api/v1/admin/restricted-registry", headers=moderator.headers).json()


def test_report_submission_and_validation(client, world):
    for category in ("FAKE_JOB_OFFER", "PAYMENT_DEMAND", "RECRUITER_IMPERSONATION", "SUSPICIOUS_DOMAIN", "MANIPULATED_DOCUMENT", "OTHER"):
        res = submit(client, world.candidate, report_category=category)
        assert res.status_code == 201, res.text
        assert res.json()["report_status"] == "SUBMITTED" and res.json()["created_at"]

    assert submit(client, world.candidate, report_category="NOT_A_CATEGORY").status_code == 400
    assert submit(client, world.candidate, target_type="PLANET").status_code == 400
    assert submit(client, world.candidate, description="short").status_code == 422
    assert client.post("/api/v1/fraud-reports", json={}).status_code == 401

    # Staff can report too; everyone sees only their own reports.
    mine = submit(client, world.recruiter).json()
    ids = [r["id"] for r in client.get("/api/v1/fraud-reports", headers=world.recruiter.headers).json()]
    assert ids == [mine["id"]]
    assert client.get(f"/api/v1/fraud-reports/{mine['id']}", headers=world.candidate.headers).status_code == 404


def test_a_report_never_blacklists_anything_by_itself(client, world):
    target = f"auto-list-{unique_email('x').split('@')[0]}.in"
    before = len(registry(client, world.moderator))
    for _ in range(3):
        assert submit(client, world.candidate, target_identifier=target).status_code == 201
    listed = registry(client, world.moderator)
    assert len(listed) == before and target not in [e["display_identifier"] for e in listed]

    # A suspicious verification result does not list anyone either.
    verify_pdf(client, world.candidate, make_plain_pdf("Suspicious looking offer"))
    assert len(registry(client, world.moderator)) == before
    # The registry is internal to moderators; there is no public or non-moderator view.
    assert client.get("/api/v1/admin/restricted-registry").status_code == 401
    assert client.get("/api/v1/admin/restricted-registry", headers=world.candidate.headers).status_code == 403


def test_evidence_upload_and_private_download(client, world):
    report = submit(client, world.candidate).json()
    rid = report["id"]

    def attach(actor, name, content):
        return client.post(f"/api/v1/fraud-reports/{rid}/evidence", files={"file": (name, content)}, headers=actor.headers)

    assert attach(world.candidate, "chat.png", PNG).status_code == 200
    res = attach(world.candidate, "mail.eml", b"From: scam@example.in\nSubject: Pay the deposit\n\nPay now.")
    assert res.status_code == 200
    evidence = res.json()["evidence"]
    assert [e["filename"] for e in evidence] == ["chat.png", "mail.eml"]
    assert "storage_key" not in res.text  # internal storage names are never exposed

    # Type and content checks.
    assert attach(world.candidate, "tool.exe", b"MZ\x90\x00").status_code == 400
    assert attach(world.candidate, "fake.png", b"not really a png").status_code == 400
    assert attach(world.candidate, "notes.txt", b"\x00\x01\x02binary").status_code == 400
    assert attach(world.candidate, "../../etc/passwd.png", PNG).json()["evidence"][-1]["filename"] == "passwd.png"
    # Other users cannot attach to or read someone else's report.
    assert attach(world.outsider, "x.png", PNG).status_code == 404
    assert client.get(f"/api/v1/fraud-reports/{rid}/evidence/0", headers=world.outsider.headers).status_code == 404

    for actor in (world.candidate, world.moderator):
        res = client.get(f"/api/v1/fraud-reports/{rid}/evidence/0", headers=actor.headers)
        assert res.status_code == 200 and res.content == PNG
        assert res.headers["content-disposition"].startswith("attachment")
        assert res.headers["x-content-type-options"] == "nosniff"
    assert client.get(f"/api/v1/fraud-reports/{rid}/evidence/99", headers=world.candidate.headers).status_code == 404

    # Evidence count is capped.
    for i in range(2):
        assert attach(world.candidate, f"more{i}.png", PNG).status_code == 200
    assert attach(world.candidate, "one-too-many.png", PNG).status_code == 400


def test_linked_verification_report_must_belong_to_reporter(client, world):
    theirs = verify_pdf(client, world.outsider, make_plain_pdf("Outsider upload")).json()
    assert submit(client, world.candidate, forensic_report_id=theirs["id"]).status_code == 400

    mine = verify_pdf(client, world.candidate, make_plain_pdf("Candidate upload")).json()
    res = submit(client, world.candidate, forensic_report_id=mine["id"], target_type="OFFER_DOCUMENT", report_category="MANIPULATED_DOCUMENT")
    assert res.status_code == 201
    detail = client.get(f"/api/v1/admin/reports/{res.json()['id']}", headers=world.moderator.headers).json()
    assert detail["forensic_report"]["verdict"] == mine["verdict"]
    assert detail["forensic_report"]["uploaded_file_hash"] == mine["uploaded_file_hash"]


def test_moderator_review_workflow(client, world):
    mod = world.moderator
    report = submit(client, world.candidate).json()
    rid = report["id"]

    # Non-moderators cannot review.
    for actor in (world.candidate, world.recruiter, world.admin):
        assert decide(client, actor, rid, "CONFIRMED").status_code == 403
        assert client.post(f"/api/v1/admin/reports/{rid}/notes", json={"note": "sneaky"}, headers=actor.headers).status_code == 403
        assert client.post(
            f"/api/v1/admin/reports/{rid}/request-evidence", json={"message": "please add more"}, headers=actor.headers
        ).status_code == 403

    assert rid in [r["id"] for r in client.get("/api/v1/admin/reports?status=SUBMITTED", headers=mod.headers).json()]

    # Under review -> request evidence -> reporter responds -> note -> decision.
    assert decide(client, mod, rid, "UNDER_REVIEW").json()["report"]["report_status"] == "UNDER_REVIEW"
    res = client.post(
        f"/api/v1/admin/reports/{rid}/request-evidence",
        json={"message": "Please upload the payment request screenshot."},
        headers=mod.headers,
    )
    assert res.json()["report"]["report_status"] == "NEEDS_MORE_INFORMATION"
    notes = [n["title"] for n in client.get("/api/v1/notifications", headers=world.candidate.headers).json()]
    assert any("evidence" in t.lower() for t in notes)

    res = client.post(f"/api/v1/fraud-reports/{rid}/evidence", files={"file": ("pay.png", PNG)}, headers=world.candidate.headers)
    assert res.json()["report_status"] == "UNDER_REVIEW"

    assert client.post(
        f"/api/v1/admin/reports/{rid}/notes", json={"note": "Domain registered last week; matches pattern."}, headers=mod.headers
    ).status_code == 201

    assert decide(client, mod, rid, "INVALID").status_code == 400
    assert decide(client, mod, rid, "CONFIRMED", decision_reason="ok").status_code == 422  # a real reason is required
    # Listing a target needs an explicit request with written evidence, and only on CONFIRMED.
    assert decide(client, mod, rid, "REJECTED", add_to_restricted_registry=True).status_code == 400
    assert decide(client, mod, rid, "CONFIRMED", add_to_restricted_registry=True).status_code == 400

    # Confirming without the flag lists nothing.
    before = len(registry(client, mod))
    res = decide(client, mod, rid, "CONFIRMED")
    assert res.status_code == 200 and res.json()["report"]["report_status"] == "CONFIRMED"
    assert res.json()["action"]["moderator_email"] == mod.email and res.json()["action"]["created_at"]
    assert len(registry(client, mod)) == before
    # A decided report cannot simply be re-decided.
    assert decide(client, mod, rid, "REJECTED").status_code == 409

    detail = client.get(f"/api/v1/admin/reports/{rid}", headers=mod.headers).json()
    assert [a["action_type"] for a in detail["actions"]][::-1] == [
        "DECISION_UNDER_REVIEW", "REQUEST_EVIDENCE", "NOTE", "DECISION_CONFIRMED",
    ]
    assert detail["report"]["reporter_email"] == world.candidate.email

    # The reporter sees decisions but not internal notes or moderator identities.
    mine = client.get(f"/api/v1/fraud-reports/{rid}", headers=world.candidate.headers)
    assert "NOTE" not in [a["action_type"] for a in mine.json()["moderation_actions"]]
    assert "matches pattern" not in mine.text and mod.email not in mine.text


def test_explicit_human_listing_and_appeal(client, world):
    mod = world.moderator
    target = f"confirmed-{unique_email('x').split('@')[0]}.in"
    rid = submit(client, world.candidate, target_identifier=target).json()["id"]
    res = decide(client, mod, rid, "CONFIRMED", add_to_restricted_registry=True,
                 evidence_summary="Payment demand email and bank details verified against two victims.")
    assert res.status_code == 200
    entry = next(e for e in registry(client, mod) if e["display_identifier"] == target)
    assert entry["incident_count"] == 1 and "bank details" in entry["evidence_summary"]

    # Appeals: only the reporter, only on a rejected report.
    rejected = submit(client, world.candidate).json()["id"]
    appeal = {"reason": "I have new evidence that was not considered."}
    assert client.post(f"/api/v1/fraud-reports/{rejected}/appeal", json=appeal, headers=world.candidate.headers).status_code == 409
    assert decide(client, mod, rejected, "REJECTED").status_code == 200
    assert client.post(f"/api/v1/fraud-reports/{rejected}/appeal", json=appeal, headers=world.outsider.headers).status_code == 404
    assert client.post(f"/api/v1/fraud-reports/{rejected}/appeal", json=appeal, headers=mod.headers).status_code == 404
    res = client.post(f"/api/v1/fraud-reports/{rejected}/appeal", json=appeal, headers=world.candidate.headers)
    assert res.status_code == 200 and res.json()["report_status"] == "APPEALED"
    # An appealed report can be decided again.
    assert decide(client, mod, rejected, "RESOLVED").status_code == 200


def test_audit_events_are_recorded_for_key_actions(client, world):
    candidate = register(client, "CANDIDATE")
    recruiter = register(client, "HR")
    admin = register(client, "COMPANY_ADMIN")
    make_org(client, admin, world.moderator)

    client.post("/api/v1/auth/login", json={"email": candidate.email, "password": "WrongPassword1"})
    client.post("/api/v1/auth/login", json={"email": candidate.email, "password": candidate.password})
    offer = issue_offer(client, admin, candidate.email)
    pdf = download_pdf(client, offer["id"], candidate)
    verify_pdf(client, candidate, pdf)
    verify_pdf(client, candidate, pdf + b"\n", reference=offer["offer_reference"])
    share = client.post(
        "/api/v1/consent/grant",
        json={"offer_id": offer["id"], "allowed_fields": ["fixed_ctc"], "recipient_email": recruiter.email},
        headers=candidate.headers,
    ).json()
    client.post("/api/v1/consent/share/access", json={"token": share["share_token"]}, headers=recruiter.headers)
    client.post(f"/api/v1/consent/{share['token_id']}/revoke", headers=candidate.headers)
    client.post("/api/v1/consent/share/access", json={"token": share["share_token"]}, headers=recruiter.headers)
    rid = submit(client, candidate).json()["id"]
    decide(client, world.moderator, rid, "REJECTED")

    everything = client.get("/api/v1/audit/logs?limit=200", headers=world.moderator.headers).json()
    actions = {e["action"] for e in everything}
    for expected in (
        "USER_REGISTERED", "USER_LOGIN", "USER_LOGIN_FAILED", "ORGANIZATION_CREATED", "ORGANIZATION_VERIFICATION_DECISION",
        "OFFER_CREATED", "OFFER_SIGNED", "VERIFICATION_PASSED", "VERIFICATION_FAILED", "CONSENT_CREATED",
        "SHARED_LINK_ACCESSED", "CONSENT_REVOKED", "SHARED_LINK_ACCESS_DENIED", "FRAUD_REPORT_SUBMITTED", "MODERATOR_DECISION",
    ):
        assert expected in actions, expected

    signed = next(e for e in everything if e["action"] == "OFFER_SIGNED" and e["resource_id"] == offer["id"])
    assert signed["id"] and signed["actor_id"] == admin.id and signed["organization_id"]
    assert signed["resource_type"] == "offer" and signed["timestamp"]
    assert signed["event_metadata"]["file_sha256"] == offer["file_sha256"]
    assert len(signed["event_hash"]) == 64 and len(signed["previous_hash"]) == 64

    # Scoping: a candidate sees only their own events, an org admin their organization's.
    own = client.get("/api/v1/audit/logs?limit=200", headers=candidate.headers).json()
    assert own and {e["actor_id"] for e in own} == {candidate.id}
    org_view = client.get("/api/v1/audit/logs?limit=200", headers=admin.headers).json()
    assert all(e["actor_id"] == admin.id or e["organization_id"] == signed["organization_id"] for e in org_view)
    assert "MODERATOR_DECISION" not in {e["action"] for e in org_view}
    only_signed = client.get("/api/v1/audit/logs?action=OFFER_SIGNED", headers=admin.headers).json()
    assert {e["action"] for e in only_signed} == {"OFFER_SIGNED"}


def test_audit_chain_verifies_and_rows_are_append_only(client, world):
    submit(client, world.candidate)
    result = client.get("/api/v1/admin/audit-logs/verify", headers=world.moderator.headers).json()
    assert result["valid"] is True and result["events_checked"] == result["total_events"] > 10

    db = SessionLocal()
    entries = db.query(AuditLog).order_by(AuditLog.timestamp.asc(), AuditLog.id.asc()).all()
    assert entries[0].previous_hash == GENESIS_HASH
    for prev, cur in zip(entries, entries[1:]):
        assert cur.previous_hash == prev.event_hash
    victim = entries[len(entries) // 2].id
    db.close()

    # There is no API to change audit events...
    for method in ("put", "patch", "delete"):
        assert getattr(client, method)(f"/api/v1/audit/logs/{victim}", headers=world.moderator.headers).status_code in (404, 405)

    # ...and the database itself refuses UPDATE and DELETE on the table.
    with engine.connect() as conn:
        with pytest.raises(DBAPIError):
            conn.execute(text("UPDATE audit_logs SET action = 'EDITED' WHERE id = :id"), {"id": victim})
        conn.rollback()
        with pytest.raises(DBAPIError):
            conn.execute(text("DELETE FROM audit_logs WHERE id = :id"), {"id": victim})
        conn.rollback()

    # If someone with direct database access removes the guard and edits a row, verification catches it.
    with engine.begin() as conn:
        conn.execute(text("DROP TRIGGER audit_logs_block_update"))
        conn.execute(text("UPDATE audit_logs SET action = 'EDITED' WHERE id = :id"), {"id": victim})
    try:
        db = SessionLocal()
        broken = verify_audit_chain(db)
        db.close()
        assert broken["valid"] is False and broken["broken_at_event_id"] == victim
        api_view = client.get("/api/v1/admin/audit-logs/verify", headers=world.moderator.headers).json()
        assert api_view["valid"] is False
    finally:
        # Put the row and the guard back so later tests see an intact chain.
        original = next(e.action for e in entries if e.id == victim)
        with engine.begin() as conn:
            conn.execute(text("UPDATE audit_logs SET action = :a WHERE id = :id"), {"a": original, "id": victim})
        from app.database.migrate import init_database

        init_database()
    assert client.get("/api/v1/admin/audit-logs/verify", headers=world.moderator.headers).json()["valid"] is True


def test_dashboard_figures_come_from_persisted_data(client, world):
    candidate = register(client, "CANDIDATE")
    recruiter = register(client, "HR")
    admin = register(client, "COMPANY_ADMIN")
    make_org(client, admin, world.moderator)

    empty = client.get("/api/v1/dashboard/summary", headers=candidate.headers).json()
    assert empty["offers"]["total"] == 0 and empty["consent"]["active_shares"] == 0 and empty["verifications"]["total"] == 0

    first = issue_offer(client, admin, candidate.email)
    second = issue_offer(client, admin, candidate.email)
    client.post(f"/api/v1/offers/{second['id']}/revoke", json={"reason": "Withdrawn"}, headers=admin.headers)
    pdf = download_pdf(client, first["id"], candidate)
    verify_pdf(client, candidate, pdf)
    verify_pdf(client, candidate, pdf + b"\n", reference=first["offer_reference"])
    share = client.post(
        "/api/v1/consent/grant",
        json={"offer_id": first["id"], "allowed_fields": ["fixed_ctc"], "recipient_email": recruiter.email},
        headers=candidate.headers,
    ).json()
    client.post("/api/v1/consent/requests", json={"candidate_email": candidate.email, "purpose": "Check offer"}, headers=recruiter.headers)
    rid = submit(client, candidate).json()["id"]

    mine = client.get("/api/v1/dashboard/summary", headers=candidate.headers).json()
    assert mine["role"] == "CANDIDATE"
    assert mine["offers"] == {"total": 2, "verified": 1, "revoked": 1, "expired": 0, "unverified": 0, "accepted": 0, "declined": 0}
    assert mine["verifications"]["verified"] == 1 and mine["verifications"]["tampered"] == 1
    assert mine["consent"] == {"active_shares": 1, "total_shares": 1, "pending_requests": 1}
    assert mine["fraud_reports"]["open"] == 1
    assert mine["recent_activity"] and all(e["actor_email"] == candidate.email for e in mine["recent_activity"])

    org = client.get("/api/v1/dashboard/summary", headers=admin.headers).json()
    assert org["offers"]["total"] == 2 and org["offers"]["revoked"] == 1
    assert org["organization"]["verification_status"] == "VERIFIED" and org["organization"]["active_members"] == 1

    theirs = client.get("/api/v1/dashboard/summary", headers=recruiter.headers).json()
    assert theirs["offers"]["total"] == 0 and theirs["consent"]["active_shares"] == 1 and theirs["consent"]["pending_requests"] == 1

    # Figures move when the data does.
    client.post(f"/api/v1/consent/{share['token_id']}/revoke", headers=candidate.headers)
    assert client.get("/api/v1/dashboard/summary", headers=candidate.headers).json()["consent"]["active_shares"] == 0

    before = client.get("/api/v1/dashboard/summary", headers=world.moderator.headers).json()
    assert before["role"] == "MODERATOR" and before["fraud_reports"]["pending"] >= 1
    assert "offers" not in before  # moderators get no offer data
    decide(client, world.moderator, rid, "REJECTED")
    after = client.get("/api/v1/dashboard/summary", headers=world.moderator.headers).json()
    assert after["fraud_reports"]["pending"] == before["fraud_reports"]["pending"] - 1
    assert after["fraud_reports"]["rejected"] == before["fraud_reports"]["rejected"] + 1
