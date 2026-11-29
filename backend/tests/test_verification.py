import json

import pymupdf

from app.database.models import Offer
from app.database.session import SessionLocal
from conftest import download_pdf, issue_offer, make_org, make_plain_pdf, register, unique_email, verify_pdf


def _check(report: dict, code: str) -> str:
    return next(c["status"] for c in report["checks"] if c["code"] == code)


def _edit_pdf(pdf: bytes, text: str) -> bytes:
    """A real content edit: draw new text on the first page and save a new file."""
    doc = pymupdf.open(stream=pdf, filetype="pdf")
    doc[0].insert_text((72, 500), text, fontsize=11)
    out = doc.tobytes()
    doc.close()
    return out


def test_genuine_pdf_is_verified(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email)
    pdf = download_pdf(client, offer["id"], world.candidate)

    report = verify_pdf(client, world.candidate, pdf).json()
    assert report["verdict"] == "VERIFIED"
    assert report["hash_match"] is True and report["signature_valid"] is True
    assert report["uploaded_file_hash"] == offer["file_sha256"]
    assert report["offer_reference"] == offer["offer_reference"]
    for code in ("FILE_VALID", "REGISTRY_RECORD", "HASH_MATCH", "SIGNATURE_VALID", "RECORD_CONSISTENT",
                 "SIGNING_KEY_STATUS", "ISSUER_VERIFIED", "OFFER_NOT_REVOKED", "OFFER_NOT_EXPIRED"):
        assert _check(report, code) == "PASSED", code
    # Averity's own PDFs carry no forensic indicators.
    assert report["risk_indicators"] == []
    # The three result families are reported separately.
    assert {c["group"] for c in report["checks"]} == {"integrity", "signature", "lifecycle", "forensics"}

    # Any authenticated party holding the file gets the same answer (e.g. a recruiter).
    assert verify_pdf(client, world.recruiter, pdf).json()["verdict"] == "VERIFIED"


def test_modified_pdf_is_detected_as_tampered(client, world):
    """Controlled demo: raise the salary in a genuine PDF and re-upload it."""
    offer = issue_offer(client, world.admin, world.candidate.email, fixed_ctc=1800000)
    genuine = download_pdf(client, offer["id"], world.candidate)
    forged = _edit_pdf(genuine, "Fixed Annual CTC: INR 9,900,000.00")
    assert forged != genuine

    # No reference typed in: it is read from the document text.
    res = verify_pdf(client, world.outsider, forged, name="forged.pdf")
    report = res.json()
    assert report["verdict"] == "TAMPERED"
    assert report["hash_match"] is False and report["signature_valid"] is True
    assert _check(report, "HASH_MATCH") == "FAILED"
    assert _check(report, "SIGNATURE_VALID") == "PASSED"
    assert "does not establish intent" in report["explanation"]

    # A single appended byte is enough to change the hash.
    assert verify_pdf(client, world.candidate, genuine + b"\n", reference=offer["offer_reference"]).json()["verdict"] == "TAMPERED"


def test_uploads_by_others_do_not_change_the_offer_status(client, world):
    candidate = register(client, "CANDIDATE")
    offer = issue_offer(client, world.admin, candidate.email)
    genuine = download_pdf(client, offer["id"], candidate)
    assert verify_pdf(client, world.outsider, _edit_pdf(genuine, "edited"), name="x.pdf").json()["verdict"] == "TAMPERED"

    # Guessing a reference with an unrelated file yields a verdict but none of the signed values:
    # not the compensation, not the candidate.
    res = verify_pdf(client, world.outsider, make_plain_pdf("Unrelated file"), reference=offer["offer_reference"])
    assert res.json()["verdict"] == "TAMPERED"
    for secret in ("1800000", "1,800,000", "200000", "100000", candidate.email, "Aarav"):
        assert secret not in res.text, secret

    detail = client.get(f"/api/v1/offers/{offer['id']}", headers=candidate.headers).json()
    assert detail["verification_verdict"] == "VERIFIED"


def test_unregistered_issuer_is_never_verified(client, world):
    clean = make_plain_pdf()
    report = verify_pdf(client, world.candidate, clean, name="acme-offer.pdf").json()
    assert report["verdict"] == "UNVERIFIED"
    assert report["hash_match"] is False and report["signature_valid"] is False
    assert report["issuer_name"] is None and report["offer_id"] is None
    assert _check(report, "REGISTRY_RECORD") == "FAILED"
    assert _check(report, "SIGNATURE_VALID") == "NOT_PERFORMED"
    assert _check(report, "HASH_MATCH") == "NOT_PERFORMED"
    assert "does not mean it is fake" in report["explanation"]

    # A made-up reference does not help.
    assert verify_pdf(client, world.candidate, clean, reference="AVERITY-ZZZZZZZZZZ").json()["verdict"] == "UNVERIFIED"


def test_forensic_indicators_make_an_unregistered_pdf_suspicious(client, world):
    doc = pymupdf.open(stream=make_plain_pdf(), filetype="pdf")
    doc.set_metadata({"producer": "iLovePDF", "creator": "Canva", "creationDate": "D:20240101000000Z", "modDate": "D:20250101000000Z"})
    page = doc[0]
    page.add_freetext_annot(pymupdf.Rect(72, 600, 300, 630), "INR 50,00,000")
    edited = doc.tobytes()
    doc.close()

    report = verify_pdf(client, world.candidate, edited, name="edited.pdf").json()
    assert report["verdict"] == "SUSPICIOUS"
    codes = {i["code"] for i in report["risk_indicators"]}
    assert {"EDITING_TOOL_METADATA", "MODIFIED_AFTER_CREATION", "OVERLAY_ANNOTATIONS"} <= codes
    assert report["indicator_score"] >= 20
    assert "not proof" in report["explanation"]
    assert report["extracted_fields"]["metadata"]["producer"] == "iLovePDF"
    # Indicators alone never produce TAMPERED or VERIFIED.
    assert report["hash_match"] is False and report["signature_valid"] is False


def test_invalid_uploads_are_rejected(client, world):
    h = world.candidate.headers

    def post(name, content, ctype="application/pdf"):
        return client.post("/api/v1/verification/check", files={"file": (name, content, ctype)}, headers=h)

    assert post("offer.pdf", b"").status_code == 400
    assert post("offer.txt", make_plain_pdf()).status_code == 400
    assert post("offer.pdf", b"MZ\x90\x00 not a pdf").status_code == 400
    assert post("offer.pdf", b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF").status_code == 400  # malformed
    assert post("offer.pdf", b"%PDF-1.4\n" + b"0" * (1024 * 1024 + 10)).status_code == 413  # over the 1 MB test limit

    # Password-protected PDFs cannot be analysed.
    doc = pymupdf.open(stream=make_plain_pdf(), filetype="pdf")
    encrypted = doc.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="secret", owner_pw="owner")
    doc.close()
    assert post("locked.pdf", encrypted).status_code == 400

    assert client.post("/api/v1/verification/check", files={"file": ("o.pdf", make_plain_pdf(), "application/pdf")}).status_code == 401


def test_expired_offer(client, world):
    candidate = register(client, "CANDIDATE")
    offer = issue_offer(client, world.admin, candidate.email)
    pdf = download_pdf(client, offer["id"], candidate)
    res = client.patch(f"/api/v1/offers/{offer['id']}/status", json={"offer_status": "EXPIRED"}, headers=world.admin.headers)
    assert res.status_code == 200
    report = verify_pdf(client, candidate, pdf).json()
    assert report["verdict"] == "EXPIRED"
    assert report["hash_match"] is True and report["signature_valid"] is True
    assert _check(report, "OFFER_NOT_EXPIRED") == "FAILED"


def test_suspended_issuer_is_not_trusted(client, world):
    admin = register(client, "COMPANY_ADMIN")
    org_id = make_org(client, admin, world.moderator)
    candidate = register(client, "CANDIDATE")
    offer = issue_offer(client, admin, candidate.email)
    pdf = download_pdf(client, offer["id"], candidate)
    res = client.post(
        "/api/v1/organizations/verify",
        json={"organization_id": org_id, "status": "SUSPENDED", "verification_evidence": "Impersonation complaint upheld"},
        headers=world.moderator.headers,
    )
    assert res.status_code == 200
    report = verify_pdf(client, candidate, pdf).json()
    assert report["verdict"] == "UNVERIFIED"
    assert _check(report, "ISSUER_VERIFIED") == "FAILED"
    # A tampered copy from an untrusted issuer is UNVERIFIED too, not TAMPERED.
    assert verify_pdf(client, candidate, pdf + b"\n", reference=offer["offer_reference"]).json()["verdict"] == "UNVERIFIED"


def test_public_qr_endpoint_reveals_no_private_data(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email, fixed_ctc=4321987)
    res = client.get(f"/api/v1/verification/qr/{offer['offer_reference']}")  # no authentication
    assert res.status_code == 200
    data = res.json()
    assert data["registry_status"] == "VERIFIED" and data["signature_valid"] is True
    assert data["file_sha256_prefix"] == offer["file_sha256"][:16]
    for secret in ("4321987", world.candidate.email, "Aarav", "candidate"):
        assert secret not in res.text
    assert not {"fixed_ctc", "candidate_name", "candidate_email", "role_title"} & set(data)
    assert client.get("/api/v1/verification/qr/AVERITY-AAAAAAAAAA").status_code == 404


def test_vault_upload_never_exposes_another_candidates_offer(client, world):
    offer = issue_offer(client, world.admin, world.candidate.email, fixed_ctc=7777777)
    genuine = download_pdf(client, offer["id"], world.candidate)
    stranger = register(client, "CANDIDATE")

    def upload(actor, content):
        return client.post("/api/v1/offers/upload", files={"file": ("o.pdf", content, "application/pdf")}, headers=actor.headers)

    # Even holding the exact genuine file, a non-owner gets the verdict and nothing else.
    for content in (genuine, genuine + b"\n"):
        res = upload(stranger, content)
        assert res.status_code == 201
        assert res.json()["offer"] is None
        # (The CTC printed in the file they already hold may be echoed back as "detected"; nothing
        # from the registry record is.)
        assert world.candidate.email not in res.text and "Aarav" not in res.text
        assert res.json()["report"]["extracted_fields"].keys() <= {
            "offer_reference", "detected_fixed_ctc", "detected_ctc_lpa", "page_count", "font_count",
            "fonts", "fonts_per_page", "metadata", "structure",
        }
    assert client.get("/api/v1/offers", headers=stranger.headers).json() == []

    # The owner gets their own record back.
    res = upload(world.candidate, genuine)
    assert res.json()["offer"]["id"] == offer["id"] and res.json()["report"]["verdict"] == "VERIFIED"

    # An unregistered document is stored as the candidate's own UNVERIFIED copy, once.
    plain = make_plain_pdf("Unregistered employer offer")
    first = upload(stranger, plain).json()
    assert first["saved_to_vault"] is True
    assert first["offer"]["verification_verdict"] == "UNVERIFIED" and first["offer"]["can_share"] is False
    assert upload(stranger, plain).json()["saved_to_vault"] is False
    assert len(client.get("/api/v1/offers", headers=stranger.headers).json()) == 1
    # A vault copy is never treated as a trusted record for someone else's upload of the same bytes.
    assert verify_pdf(client, world.other_candidate, plain).json()["verdict"] == "UNVERIFIED"
    # Staff cannot use the vault upload.
    assert upload(world.recruiter, plain).status_code == 403


def test_verification_report_is_private_to_the_uploader(client, world):
    report = verify_pdf(client, world.candidate, make_plain_pdf()).json()
    assert client.get(f"/api/v1/verification/{report['id']}", headers=world.candidate.headers).status_code == 200
    assert client.get(f"/api/v1/verification/{report['id']}", headers=world.outsider.headers).status_code == 403
    assert client.get(f"/api/v1/verification/{report['id']}", headers=world.moderator.headers).status_code == 403
    assert report["id"] in [r["id"] for r in client.get("/api/v1/verification/reports", headers=world.candidate.headers).json()]
