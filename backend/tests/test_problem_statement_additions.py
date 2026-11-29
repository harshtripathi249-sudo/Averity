"""Tests for duplicate detection, HR offer check, transparency, comparison, and registry lookup."""
from tests.conftest import make_moderator, make_org, register


def test_transparency_compare_duplicate_and_hr_offer_check(client):
    mod = make_moderator(client)
    admin = register(client, "COMPANY_ADMIN", name="Admin PS")
    make_org(client, admin, mod, verify=True)

    cand = register(client, "CANDIDATE", name="Candidate PS")
    hr = register(client, "HR", name="HR PS")

    # 1. Issue signed offer
    offer_res = client.post(
        "/api/v1/offers/issue",
        json={
            "candidate_name": "Candidate PS",
            "candidate_email": cand.email,
            "role_title": "Staff Engineer",
            "fixed_ctc": 2400000,
            "variable_ctc": 300000,
            "bonus": 100000,
        },
        headers=admin.headers,
    )
    assert offer_res.status_code == 201, offer_res.text
    offer = offer_res.json()

    # 2. Transparency dashboard shows anonymized benchmark without PII
    trans = client.get("/api/v1/dashboard/transparency", headers=hr.headers)
    assert trans.status_code == 200, trans.text
    body = trans.json()
    assert any(b["role_title"] == "Staff Engineer" for b in body["benchmarks"])

    # 3. Candidate side-by-side comparison
    comp = client.get("/api/v1/dashboard/compare-offers", headers=cand.headers)
    assert comp.status_code == 200
    assert len(comp.json()) >= 1
    assert comp.json()[0]["total_ctc"] == 2800000.0

    # 4. HR consent-gated check BEFORE consent -> consented=False
    pre_check = client.get(
        "/api/v1/consent/candidate-offer-check",
        params={"candidate_email": cand.email},
        headers=hr.headers,
    )
    assert pre_check.status_code == 200
    assert pre_check.json()["consented"] is False
    assert pre_check.json()["holds_other_offer"] is None

    # 5. Candidate grants consent -> HR check returns consented=True, holds_other_offer=True
    grant = client.post(
        "/api/v1/consent/grant",
        json={
            "offer_id": offer["id"],
            "allowed_fields": ["fixed_ctc", "offer_status"],
            "recipient_email": hr.email,
            "expiry_hours": 24,
            "max_views": 3,
        },
        headers=cand.headers,
    )
    assert grant.status_code == 201

    post_check = client.get(
        "/api/v1/consent/candidate-offer-check",
        params={"candidate_email": cand.email},
        headers=hr.headers,
    )
    assert post_check.status_code == 200
    assert post_check.json()["consented"] is True
    assert post_check.json()["holds_other_offer"] is True

    # 6. Duplicate document check on verification
    pdf_bytes = client.get(f"/api/v1/offers/{offer['id']}/pdf", headers=cand.headers).content
    v1 = client.post("/api/v1/verification/check", files={"file": ("o1.pdf", pdf_bytes, "application/pdf")}, headers=cand.headers)
    v2 = client.post("/api/v1/verification/check", files={"file": ("o2.pdf", pdf_bytes, "application/pdf")}, headers=cand.headers)
    assert v1.status_code == 200 and v2.status_code == 200
    dup_check = next(c for c in v2.json()["checks"] if c["code"] == "DUPLICATE_DOCUMENT_CHECK")
    assert "Duplicate document hash detected" in dup_check["detail"]

    # 7. Candidate lifecycle: ACCEPTED -> JOINED
    r_acc = client.post(f"/api/v1/offers/{offer['id']}/respond", json={"decision": "ACCEPTED"}, headers=cand.headers)
    assert r_acc.status_code == 200
    r_join = client.post(f"/api/v1/offers/{offer['id']}/respond", json={"decision": "JOINED"}, headers=cand.headers)
    assert r_join.status_code == 200
    assert r_join.json()["offer_status"] == "JOINED"

    # 8. Confirmed restricted registry lookup endpoint for candidate/HR
    reg = client.get("/api/v1/fraud-reports/registry/check", params={"q": "nonexistent"}, headers=cand.headers)
    assert reg.status_code == 200
    assert reg.json() == []
