import time

import jwt

from app.core.config import get_settings
from conftest import PASSWORD, Actor, issue_offer, make_org, register, unique_email

settings = get_settings()


def test_unauthenticated_requests_are_rejected(client):
    for path in ["/api/v1/offers", "/api/v1/auth/me", "/api/v1/dashboard/summary", "/api/v1/audit/logs"]:
        assert client.get(path).status_code == 401, path


def test_registration_rules(client):
    email = unique_email("reg")
    body = {"email": email, "password": PASSWORD, "full_name": "Reg User", "role": "CANDIDATE"}
    assert client.post("/api/v1/auth/register", json=body).status_code == 201
    assert client.post("/api/v1/auth/register", json=body).status_code == 409

    weak = dict(body, email=unique_email("weak"), password="onlyletters")
    assert client.post("/api/v1/auth/register", json=weak).status_code == 422
    short = dict(body, email=unique_email("short"), password="a1")
    assert client.post("/api/v1/auth/register", json=short).status_code == 422

    # Privileged roles cannot be self-assigned.
    mod = dict(body, email=unique_email("mod"), role="MODERATOR")
    assert client.post("/api/v1/auth/register", json=mod).status_code == 400


def test_password_is_hashed_and_never_returned(client):
    from app.database.models import User
    from app.database.session import SessionLocal

    actor = register(client, "CANDIDATE")
    db = SessionLocal()
    stored = db.query(User).filter(User.id == actor.id).first().password_hash
    db.close()
    assert stored.startswith("pbkdf2_sha256$600000$")
    assert PASSWORD not in stored
    me = client.get("/api/v1/auth/me", headers=actor.headers).json()
    assert "password_hash" not in me and "password" not in me


def test_login_failure_and_lockout(client):
    actor = register(client, "CANDIDATE")
    bad = {"email": actor.email, "password": "WrongPassword1"}
    for _ in range(settings.LOGIN_MAX_FAILED_ATTEMPTS):
        assert client.post("/api/v1/auth/login", json=bad).status_code == 401
    # Locked out now, even with the correct password.
    assert client.post("/api/v1/auth/login", json={"email": actor.email, "password": PASSWORD}).status_code == 429
    # Unknown accounts get the same generic answer as wrong passwords.
    assert client.post("/api/v1/auth/login", json={"email": unique_email("nobody"), "password": "x1"}).status_code == 401


def test_logout_revokes_the_token(client):
    actor = register(client, "CANDIDATE")
    assert client.get("/api/v1/auth/me", headers=actor.headers).status_code == 200
    assert client.post("/api/v1/auth/logout", headers=actor.headers).status_code == 200
    assert client.get("/api/v1/auth/me", headers=actor.headers).status_code == 401
    # A fresh login still works.
    assert client.post("/api/v1/auth/login", json={"email": actor.email, "password": PASSWORD}).status_code == 200


def test_expired_and_forged_tokens_are_rejected(client):
    actor = register(client, "CANDIDATE")
    now = int(time.time())
    expired = jwt.encode({"sub": actor.id, "iat": now - 7200, "exp": now - 3600}, settings.get_jwt_secret(), "HS256")
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired}"}).status_code == 401
    forged = jwt.encode({"sub": actor.id, "exp": now + 3600, "role": "MODERATOR"}, "attacker-secret-" + "y" * 32, "HS256")
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    unsigned = jwt.encode({"sub": actor.id, "exp": now + 3600}, "", algorithm="none")
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {unsigned}"}).status_code == 401


def test_role_claim_in_token_is_ignored(client):
    """Even a validly signed token cannot escalate: the role comes from the database."""
    actor = register(client, "CANDIDATE")
    now = int(time.time())
    token = jwt.encode({"sub": actor.id, "exp": now + 3600, "role": "MODERATOR"}, settings.get_jwt_secret(), "HS256")
    assert client.get("/api/v1/admin/reports", headers={"Authorization": f"Bearer {token}"}).status_code == 403


def test_role_boundaries(client, world):
    cand, hr, admin, mod = world.candidate, world.recruiter, world.admin, world.moderator
    offer_body = {"candidate_name": "X Y", "candidate_email": unique_email("c"), "role_title": "Dev", "fixed_ctc": 10}

    # Candidate cannot use HR / admin functions.
    assert client.post("/api/v1/offers/issue", json=offer_body, headers=cand.headers).status_code == 403
    assert client.post(
        "/api/v1/organizations",
        json={"name": "Fake Corp", "domain": "fake-corp.in", "official_email": "hr@fake-corp.in"},
        headers=cand.headers,
    ).status_code == 403
    assert client.get("/api/v1/organizations/members", headers=cand.headers).status_code == 403
    assert client.post(
        "/api/v1/consent/requests", json={"candidate_email": cand.email, "purpose": "test"}, headers=cand.headers
    ).status_code == 403

    # HR and company admins cannot use moderator functions.
    for actor in (cand, hr, admin):
        assert client.get("/api/v1/admin/reports", headers=actor.headers).status_code == 403
        assert client.get("/api/v1/admin/restricted-registry", headers=actor.headers).status_code == 403
        assert client.get("/api/v1/admin/audit-logs/verify", headers=actor.headers).status_code == 403
        assert client.get("/api/v1/organizations", headers=actor.headers).status_code == 403

    # Moderators have no access to private offer records.
    assert client.get("/api/v1/offers", headers=mod.headers).status_code == 403
    assert client.post("/api/v1/offers/issue", json=offer_body, headers=mod.headers).status_code == 403

    # An HR user with no organization cannot issue offers.
    assert client.post("/api/v1/offers/issue", json=offer_body, headers=hr.headers).status_code == 403


def test_organization_cannot_verify_itself(client, world):
    admin = register(client, "COMPANY_ADMIN")
    org_id = make_org(client, admin, None, verify=False)
    payload = {"organization_id": org_id, "status": "VERIFIED", "verification_evidence": "Trust me"}
    assert client.post("/api/v1/organizations/verify", json=payload, headers=admin.headers).status_code == 403

    # Unverified organizations cannot issue offers.
    res = client.post(
        "/api/v1/offers/issue",
        json={"candidate_name": "A B", "candidate_email": unique_email("c"), "role_title": "Dev", "fixed_ctc": 100},
        headers=admin.headers,
    )
    assert res.status_code == 403

    # After moderator approval they can.
    assert client.post("/api/v1/organizations/verify", json=payload, headers=world.moderator.headers).status_code == 200
    issue_offer(client, admin, unique_email("c"))


def test_duplicate_domain_and_second_org_rejected(client, world):
    admin = register(client, "COMPANY_ADMIN")
    body = {"name": "Dup", "domain": "dup-domain-test.in", "official_email": "a@dup-domain-test.in"}
    assert client.post("/api/v1/organizations", json=body, headers=admin.headers).status_code == 201
    assert client.post("/api/v1/organizations", json=dict(body, domain="another.in"), headers=admin.headers).status_code == 409
    other = register(client, "COMPANY_ADMIN")
    assert client.post("/api/v1/organizations", json=body, headers=other.headers).status_code == 409
    bad = dict(body, domain="https://not a domain")
    assert client.post("/api/v1/organizations", json=bad, headers=other.headers).status_code == 422


def test_organization_isolation(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    oid = offer["id"]

    rival_admin = register(client, "COMPANY_ADMIN")
    make_org(client, rival_admin, world.moderator)

    for intruder in (rival_admin, world.outsider, world.other_candidate):
        assert client.get(f"/api/v1/offers/{oid}", headers=intruder.headers).status_code == 403
        assert client.get(f"/api/v1/offers/{oid}/pdf", headers=intruder.headers).status_code == 403
        assert oid not in [o["id"] for o in client.get("/api/v1/offers", headers=intruder.headers).json()]
    assert client.post(f"/api/v1/offers/{oid}/revoke", json={"reason": "hostile"}, headers=rival_admin.headers).status_code == 403
    assert client.patch(
        f"/api/v1/offers/{oid}/status", json={"offer_status": "DECLINED"}, headers=rival_admin.headers
    ).status_code == 403

    # Signing keys and members are scoped to the caller's organization.
    issue_offer(client, rival_admin, unique_email("c"))
    own = client.get("/api/v1/organizations/signing-keys", headers=world.admin.headers).json()
    rival = client.get("/api/v1/organizations/signing-keys", headers=rival_admin.headers).json()
    assert own and rival
    assert {k["organization_id"] for k in own} == {world.org_id}
    assert not {k["key_id"] for k in own} & {k["key_id"] for k in rival}
    assert all(m["email"] != world.admin.email for m in client.get("/api/v1/organizations/members", headers=rival_admin.headers).json())

    # Owner and issuing organization can read it.
    assert client.get(f"/api/v1/offers/{oid}", headers=world.candidate.headers).status_code == 200
    assert client.get(f"/api/v1/offers/{oid}", headers=world.admin.headers).status_code == 200


def test_membership_management(client, world):
    admin = register(client, "COMPANY_ADMIN")
    make_org(client, admin, world.moderator)
    hr = register(client, "HR")
    candidate = register(client, "CANDIDATE")

    def invite(email, role="SIGNER"):
        return client.post(
            "/api/v1/organizations/members/invite", json={"email": email, "member_role": role}, headers=admin.headers
        )

    # Candidates and members of other organizations cannot be added.
    assert invite(candidate.email).status_code == 400
    assert invite(world.admin.email).status_code == 409
    assert invite(hr.email, "ADMIN").status_code == 400  # HR account cannot be an org admin
    # Only the organization admin can invite.
    assert client.post(
        "/api/v1/organizations/members/invite", json={"email": hr.email}, headers=hr.headers
    ).status_code == 403

    res = invite(hr.email)
    assert res.status_code == 201, res.text
    member_id = res.json()["id"]
    assert res.json()["can_sign_offers"] is True
    offer = issue_offer(client, hr, unique_email("c"))

    # Suspension takes effect immediately on every organization-scoped route.
    res = client.patch(
        f"/api/v1/organizations/members/{member_id}", json={"membership_status": "SUSPENDED"}, headers=admin.headers
    )
    assert res.status_code == 200
    assert client.get(f"/api/v1/offers/{offer['id']}", headers=hr.headers).status_code == 403
    assert client.get("/api/v1/offers", headers=hr.headers).json() == []
    assert client.get("/api/v1/organizations/members", headers=hr.headers).status_code == 403
    assert client.post(
        "/api/v1/offers/issue",
        json={"candidate_name": "A B", "candidate_email": unique_email("c"), "role_title": "Dev", "fixed_ctc": 100},
        headers=hr.headers,
    ).status_code == 403

    # An admin cannot lock themselves out, and cannot touch another organization's members.
    own_member = next(m for m in client.get("/api/v1/organizations/members", headers=admin.headers).json() if m["email"] == admin.email)
    assert client.patch(
        f"/api/v1/organizations/members/{own_member['id']}", json={"membership_status": "SUSPENDED"}, headers=admin.headers
    ).status_code == 400
    assert client.patch(
        f"/api/v1/organizations/members/{member_id}", json={"membership_status": "ACTIVE"}, headers=world.admin.headers
    ).status_code == 404


def test_read_only_member_cannot_sign_or_revoke(client, world):
    admin = register(client, "COMPANY_ADMIN")
    make_org(client, admin, world.moderator)
    viewer = register(client, "HR")
    res = client.post(
        "/api/v1/organizations/members/invite",
        json={"email": viewer.email, "member_role": "HR_VIEWER", "can_sign_offers": True},
        headers=admin.headers,
    )
    assert res.status_code == 201 and res.json()["can_sign_offers"] is False
    offer = issue_offer(client, admin, unique_email("c"))
    assert client.get(f"/api/v1/offers/{offer['id']}", headers=viewer.headers).status_code == 200
    assert client.post(
        "/api/v1/offers/issue",
        json={"candidate_name": "A B", "candidate_email": unique_email("c"), "role_title": "Dev", "fixed_ctc": 100},
        headers=viewer.headers,
    ).status_code == 403
    assert client.post(f"/api/v1/offers/{offer['id']}/revoke", json={"reason": "nope"}, headers=viewer.headers).status_code == 403
