"""End-to-end demo of the full AVerity workflow against a running development server.

Usage (backend running with APP_ENV=development so the demo accounts exist):

    python scripts/demo_e2e.py                      # http://localhost:8000
    python scripts/demo_e2e.py http://localhost:8010

Every step calls the real API and checks the real response. The script exits non-zero on the
first step that does not behave as expected. It creates data (an offer, a share, a fraud report,
a new organization) on the server it is pointed at.
"""
import io
import sys
import uuid

import httpx
import pymupdf
from reportlab.pdfgen import canvas

BASE = sys.argv[1].rstrip("/") if len(sys.argv) > 1 else "http://localhost:8000"
DEMO_PASSWORD = "AverityDemo#2026"
client = httpx.Client(base_url=BASE, timeout=60)
step_no = 0


def step(title: str) -> None:
    global step_no
    step_no += 1
    print(f"\n[{step_no:02d}] {title}")


def check(condition: bool, message: str) -> None:
    print(f"     {'PASS' if condition else 'FAIL'}  {message}")
    if not condition:
        sys.exit(1)


def login(email: str, password: str = DEMO_PASSWORD) -> dict:
    res = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    if res.status_code != 200:
        print(f"     FAIL  login as {email}: {res.status_code} {res.text}")
        print("           Is the backend running with APP_ENV=development and a seeded database?")
        sys.exit(1)
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def verify(headers: dict, pdf: bytes, name: str = "offer.pdf") -> dict:
    res = client.post("/api/v1/verification/check", files={"file": (name, pdf, "application/pdf")}, headers=headers)
    check(res.status_code == 200, f"verification request accepted ({res.status_code})")
    return res.json()


def main() -> None:
    print(f"AVerity end-to-end demo against {BASE}")

    step("Sign in as the four demo roles")
    admin = login("admin@razorpay-demo.in")
    candidate = login("rohan.deshmukh@example.in")
    recruiter = login("hr@stripe-demo.in")
    moderator = login("moderator@averity.trust")
    check(True, "company admin, candidate, HR recruiter and moderator signed in")

    step("Role boundaries are enforced by the API")
    check(client.get("/api/v1/admin/reports", headers=candidate).status_code == 403, "candidate cannot open the moderator queue")
    check(client.get("/api/v1/admin/reports", headers=recruiter).status_code == 403, "HR cannot open the moderator queue")
    check(client.get("/api/v1/offers", headers=moderator).status_code == 403, "moderator cannot browse offers")
    check(client.get("/api/v1/offers").status_code == 401, "anonymous requests are rejected")

    step("Company admin issues a signed offer")
    res = client.post(
        "/api/v1/offers/issue",
        json={
            "candidate_name": "Rohan Deshmukh",
            "candidate_email": "rohan.deshmukh@example.in",
            "role_title": "Staff Engineer",
            "department": "Payments Platform",
            "fixed_ctc": 4200000,
            "variable_ctc": 500000,
            "bonus": 300000,
        },
        headers=admin,
    )
    check(res.status_code == 201, f"offer issued ({res.status_code})")
    offer = res.json()
    print(f"           reference {offer['offer_reference']}  key {offer['signing_key_id']}")
    print(f"           sha256    {offer['file_sha256']}")
    check(offer["has_signature"] and offer["verification_verdict"] == "VERIFIED", "record is signed and VERIFIED")

    step("Candidate finds the offer in the vault and downloads the PDF")
    vault = client.get("/api/v1/offers", headers=candidate).json()
    check(offer["id"] in [o["id"] for o in vault], "offer appears in the candidate's vault")
    pdf = client.get(f"/api/v1/offers/{offer['id']}/pdf", headers=candidate).content
    check(pdf.startswith(b"%PDF-"), "PDF downloaded")
    check(client.get(f"/api/v1/offers/{offer['id']}", headers=recruiter).status_code == 403, "another organization's HR cannot read it")

    step("Genuine PDF verifies")
    report = verify(candidate, pdf)
    check(report["verdict"] == "VERIFIED" and report["hash_match"] and report["signature_valid"], "verdict VERIFIED (hash + Ed25519 signature)")

    step("Edited PDF is detected (salary raised inside the genuine file)")
    doc = pymupdf.open(stream=pdf, filetype="pdf")
    doc[0].insert_text((72, 500), "Fixed Annual CTC: INR 9,900,000.00", fontsize=11)
    forged = doc.tobytes()
    doc.close()
    report = verify(recruiter, forged, "forged.pdf")
    check(report["verdict"] == "TAMPERED" and not report["hash_match"], "verdict TAMPERED (hash mismatch against the signed record)")

    step("Document from an unregistered company cannot be verified")
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 720, "Offer of employment from Unknown Corp. Fixed CTC: INR 2,400,000")
    c.save()
    report = verify(candidate, buf.getvalue(), "unknown-corp.pdf")
    check(report["verdict"] in {"UNVERIFIED", "SUSPICIOUS"}, f"verdict {report['verdict']} (never VERIFIED)")

    step("Public QR lookup shows registry status without private data")
    res = client.get(f"/api/v1/verification/qr/{offer['offer_reference']}")
    check(res.status_code == 200 and res.json()["registry_status"] == "VERIFIED", "registry status VERIFIED")
    check("4200000" not in res.text and "rohan" not in res.text.lower(), "no compensation or candidate identity in the response")

    step("Candidate shares only Fixed CTC and offer status with one recruiter")
    res = client.post(
        "/api/v1/consent/grant",
        json={
            "offer_id": offer["id"],
            "allowed_fields": ["fixed_ctc", "offer_status"],
            "recipient_email": "hr@stripe-demo.in",
            "purpose": "Competing offer verification",
            "expiry_hours": 24,
            "max_views": 2,
        },
        headers=candidate,
    )
    check(res.status_code == 201, "sharing link created")
    share = res.json()
    print(f"           link  {BASE.replace('8000', '5173').replace('8010', '5173')}/share#<token shown once to the candidate>")

    step("Recruiter opens the certificate: selected fields only")
    res = client.post("/api/v1/consent/share/access", json={"token": share["share_token"]}, headers=recruiter)
    check(res.status_code == 200, "bound recipient can open it")
    cert = res.json()
    check(set(cert["disclosed_data"]) == {"fixed_ctc", "currency", "offer_status"}, f"disclosed: {cert['disclosed_data']}")
    check(cert["verification"]["status"] == "VERIFIED", "certificate backed by a verified signed record")
    for hidden in ("500000", "300000", "Staff Engineer", "Razorpay", offer["offer_reference"]):
        check(hidden not in res.text, f"'{hidden}' is absent from the response")
    check(client.post("/api/v1/consent/share/access", json={"token": share["share_token"]}, headers=admin).status_code == 403, "a different account is refused")

    step("Candidate revokes; the link stops working immediately")
    check(client.post(f"/api/v1/consent/{share['token_id']}/revoke", headers=candidate).status_code == 200, "revoked")
    res = client.post("/api/v1/consent/share/access", json={"token": share["share_token"]}, headers=recruiter)
    check(res.status_code == 403, "recruiter is now refused")

    step("Candidate files a fraud report with evidence")
    res = client.post(
        "/api/v1/fraud-reports",
        json={
            "target_type": "DOMAIN",
            "target_identifier": f"careers-fake-{uuid.uuid4().hex[:6]}.in",
            "report_category": "PAYMENT_DEMAND",
            "description": "Asked for a refundable security deposit of INR 15,000 before sending the offer letter.",
        },
        headers=candidate,
    )
    check(res.status_code == 201 and res.json()["report_status"] == "SUBMITTED", "report submitted")
    report_id = res.json()["id"]
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
    res = client.post(f"/api/v1/fraud-reports/{report_id}/evidence", files={"file": ("chat.png", png)}, headers=candidate)
    check(res.status_code == 200 and len(res.json()["evidence"]) == 1, "evidence attached")

    step("Moderator reviews: inspects evidence, marks under review, decides")
    res = client.get(f"/api/v1/fraud-reports/{report_id}/evidence/0", headers=moderator)
    check(res.status_code == 200 and res.content == png, "moderator can open the evidence")
    reason = {"decision_reason": "Evidence reviewed; payment demand confirmed from the screenshot."}
    res = client.post(f"/api/v1/admin/reports/{report_id}/decision", json={"decision": "UNDER_REVIEW", **reason}, headers=moderator)
    check(res.status_code == 200, "marked under review")
    res = client.post(f"/api/v1/admin/reports/{report_id}/decision", json={"decision": "CONFIRMED", **reason}, headers=moderator)
    check(res.status_code == 200 and res.json()["report"]["report_status"] == "CONFIRMED", "decision recorded with moderator and timestamp")

    step("A new organization cannot verify itself; the moderator approves it")
    suffix = uuid.uuid4().hex[:8]
    new_admin_email = f"admin-{suffix}@newco-{suffix}.in"
    res = client.post(
        "/api/v1/auth/register",
        json={"email": new_admin_email, "password": "NewCo#Passw0rd", "full_name": "New Company Admin", "role": "COMPANY_ADMIN"},
    )
    check(res.status_code == 201, "company admin registered")
    new_admin = {"Authorization": f"Bearer {res.json()['access_token']}"}
    res = client.post(
        "/api/v1/organizations",
        json={"name": f"NewCo {suffix} Pvt Ltd", "domain": f"newco-{suffix}.in", "official_email": new_admin_email},
        headers=new_admin,
    )
    check(res.status_code == 201 and res.json()["verification_status"] == "PENDING", "organization registered as PENDING")
    org_id = res.json()["id"]
    body = {"organization_id": org_id, "status": "VERIFIED", "verification_evidence": "Registration number checked against the registry"}
    check(client.post("/api/v1/organizations/verify", json=body, headers=new_admin).status_code == 403, "self-verification refused")
    offer_body = {"candidate_name": "Rohan Deshmukh", "candidate_email": "rohan.deshmukh@example.in", "role_title": "Engineer", "fixed_ctc": 1000000}
    check(client.post("/api/v1/offers/issue", json=offer_body, headers=new_admin).status_code == 403, "unverified organization cannot issue")
    check(client.post("/api/v1/organizations/verify", json=body, headers=moderator).status_code == 200, "moderator verifies the organization")
    check(client.post("/api/v1/offers/issue", json=offer_body, headers=new_admin).status_code == 201, "verified organization can now issue")

    step("Issuer revokes the first offer; the genuine PDF now reports REVOKED")
    res = client.post(f"/api/v1/offers/{offer['id']}/revoke", json={"reason": "Demo: position withdrawn"}, headers=admin)
    check(res.status_code == 200, "offer revoked")
    check(verify(candidate, pdf)["verdict"] == "REVOKED", "verdict REVOKED")

    step("Audit trail and dashboard")
    chain = client.get("/api/v1/admin/audit-logs/verify", headers=moderator).json()
    check(chain["valid"], f"hash chain intact across {chain['total_events']} events")
    summary = client.get("/api/v1/dashboard/summary", headers=candidate).json()
    check(summary["offers"]["total"] >= 1 and summary["verifications"]["tampered"] == 0, f"candidate dashboard: {summary['offers']}")
    mod_summary = client.get("/api/v1/dashboard/summary", headers=moderator).json()
    check(mod_summary["fraud_reports"]["confirmed"] >= 1, f"moderator dashboard: {mod_summary['fraud_reports']}")

    step("Sign out invalidates the session")
    check(client.post("/api/v1/auth/logout", headers=candidate).status_code == 200, "signed out")
    check(client.get("/api/v1/auth/me", headers=candidate).status_code == 401, "old token is rejected")

    print(f"\nAll {step_no} demo steps passed.")


if __name__ == "__main__":
    main()
