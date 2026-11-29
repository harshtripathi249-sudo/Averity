from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from sqlalchemy.orm import Session

from app.audit.service import record_audit_event
from app.auth.security import get_current_user
from app.core.rate_limit import client_ip, enforce_rate_limit
from app.core.storage import read_upload_limited, safe_display_filename, validate_pdf_upload
from app.cryptography.keys import sha256_bytes
from app.database.models import ForensicReport, Offer, SigningKey, User
from app.database.session import get_db
from app.forensics.analyzer import SUSPICIOUS_SCORE_THRESHOLD, analyze_pdf_forensics
from app.verification.service import RegistryCheck, evaluate_offer_record

router = APIRouter(prefix="/api/v1/verification", tags=["Verification Engine"])

PASSED, FAILED, NOT_PERFORMED, INFO = "PASSED", "FAILED", "NOT_PERFORMED", "INFO"


def _check(code: str, group: str, label: str, status: str, detail: str) -> dict:
    return {"code": code, "group": group, "label": label, "status": status, "detail": detail}


def _signed_offer_query(db: Session):
    # Candidate-uploaded vault copies also store a file hash; they are never a trusted record.
    return db.query(Offer).filter(Offer.signature.isnot(None), Offer.signed_payload.isnot(None))


def run_verification_pipeline(
    *,
    db: Session,
    pdf_bytes: bytes,
    filename: str,
    actor_user: Optional[User],
    explicit_offer_reference: Optional[str] = None,
) -> ForensicReport:
    validate_pdf_upload(pdf_bytes, filename)
    file_hash = sha256_bytes(pdf_bytes)
    forensics = analyze_pdf_forensics(pdf_bytes)
    extracted = forensics["extracted_fields"]
    score = forensics["indicator_score"]

    checks: list[dict] = [
        _check("FILE_VALID", "integrity", "File is a readable PDF", PASSED,
               "Extension, %PDF signature, size limit and structure were validated."),
        _check("SHA256_COMPUTED", "integrity", "SHA-256 of uploaded bytes", INFO, file_hash),
    ]

    explicit_ref = (explicit_offer_reference or "").strip().upper()[:64]
    extracted_ref = (extracted.get("offer_reference") or "").strip().upper()
    reference = explicit_ref or extracted_ref
    checks.append(
        _check(
            "REFERENCE_FOUND", "integrity", "Offer reference", INFO if reference else NOT_PERFORMED,
            (f"{reference} ({'entered by you' if explicit_ref else 'read from the document text'})")
            if reference else "No Averity offer reference was supplied or found in the document text.",
        )
    )

    # 1. Exact hash match against issuer-signed records, 2. otherwise look up by reference.
    offer = _signed_offer_query(db).filter(Offer.file_sha256 == file_hash).first()
    found_by = "hash" if offer else None
    if not offer and reference:
        offer = _signed_offer_query(db).filter(Offer.offer_reference == reference).first()
        found_by = "reference" if offer else None

    registry: Optional[RegistryCheck] = evaluate_offer_record(db, offer) if offer else None
    hash_match = False
    signature_valid = False

    if not offer or not registry:
        checks += [
            _check("REGISTRY_RECORD", "integrity", "Trusted issuer record", FAILED,
                   "No issuer-signed record matches this file's hash"
                   + (f" or the reference {reference}." if reference else ".")),
            _check("HASH_MATCH", "integrity", "File hash matches the registered hash", NOT_PERFORMED,
                   "There is no registered hash to compare against."),
            _check("SIGNATURE_VALID", "signature", "Ed25519 issuer signature", NOT_PERFORMED,
                   "There is no signed record to validate."),
            _check("ISSUER_VERIFIED", "signature", "Issuer is a verified organization", NOT_PERFORMED,
                   "The issuer is not registered with Averity."),
        ]
        if score >= SUSPICIOUS_SCORE_THRESHOLD:
            verdict = "SUSPICIOUS"
            explanation = (
                "SUSPICIOUS: No trusted issuer record exists for this document, and forensic analysis found "
                "indicators that warrant a closer look. These indicators are signals for investigation, not proof "
                "of fraud. Confirm the offer with the company through an independent channel."
            )
        else:
            verdict = "UNVERIFIED"
            explanation = (
                "UNVERIFIED: No issuer-signed record exists for this document, so it cannot be authenticated. "
                "This does not mean it is fake: companies that do not issue through Averity cannot be verified here. "
                "A clean forensic result is also not evidence that the document is genuine."
            )
    else:
        signature_valid = registry.signature_valid
        hash_match = bool(registry.signed_file_sha256) and registry.signed_file_sha256 == file_hash
        ref_label = offer.offer_reference

        checks.append(
            _check("REGISTRY_RECORD", "integrity", "Trusted issuer record", PASSED,
                   f"Record {ref_label} found by {'exact file hash' if found_by == 'hash' else 'offer reference'}.")
        )
        checks.append(
            _check(
                "HASH_MATCH", "integrity", "File hash matches the registered hash",
                PASSED if hash_match else FAILED,
                "The uploaded bytes are identical to the document the issuer signed."
                if hash_match
                else "The uploaded bytes differ from the document the issuer signed "
                     f"(registered hash begins {(registry.signed_file_sha256 or '')[:12]}…).",
            )
        )
        checks.append(
            _check("SIGNATURE_VALID", "signature", "Ed25519 issuer signature",
                   PASSED if signature_valid else FAILED,
                   f"Signature over the canonical offer payload validates with key {registry.key_id}."
                   if signature_valid else "The signature does not validate against the registered public key.")
        )
        checks.append(
            _check("RECORD_CONSISTENT", "signature", "Stored record matches the signed payload",
                   PASSED if registry.record_consistent else FAILED,
                   "Reference, issuer, hash and compensation fields equal the signed values."
                   if registry.record_consistent else "The stored record differs from what the issuer signed.")
        )
        key_ok = registry.key_status in {"ACTIVE", "ROTATED"} and registry.key_belongs_to_issuer
        checks.append(
            _check("SIGNING_KEY_STATUS", "signature", "Signing key is trusted",
                   PASSED if key_ok else FAILED,
                   f"Key {registry.key_id} status: {registry.key_status}."
                   + ("" if registry.key_belongs_to_issuer else " The key does not belong to the issuer."))
        )
        checks.append(
            _check("ISSUER_VERIFIED", "signature", "Issuer is a verified organization",
                   PASSED if registry.issuer_status == "VERIFIED" else FAILED,
                   f"{registry.issuer_name or 'Issuer'} — verification status {registry.issuer_status}.")
        )
        checks.append(
            _check("OFFER_NOT_REVOKED", "lifecycle", "Offer has not been revoked",
                   FAILED if offer.offer_status == "REVOKED" else PASSED,
                   f"Offer lifecycle status: {offer.offer_status}.")
        )
        checks.append(
            _check("OFFER_NOT_EXPIRED", "lifecycle", "Offer is within its validity period",
                   FAILED if registry.is_expired else PASSED,
                   "The validity period has ended." if registry.is_expired else "The offer has not expired.")
        )

        if not registry.trusted and registry.status != "REVOKED":
            # A record exists but cannot be trusted, so nothing can be concluded about the upload.
            verdict = "UNVERIFIED"
            explanation = f"UNVERIFIED: A record for {ref_label} exists but is not trusted. {registry.reason}"
        elif registry.key_status == "REVOKED":
            verdict = "REVOKED"
            explanation = f"REVOKED: {registry.reason}"
        elif not hash_match:
            verdict = "TAMPERED"
            explanation = (
                f"TAMPERED: A trusted, signed record exists for {ref_label}, but this file is not byte-identical "
                "to the document the issuer signed. The content may have been altered. Re-saving, printing to PDF "
                "or compressing a genuine file also changes its hash, so a mismatch alone does not establish "
                "intent. Ask for the original file."
            )
        elif registry.status == "REVOKED":
            verdict = "REVOKED"
            explanation = (
                f"REVOKED: This is the authentic document for {ref_label} (hash and signature match), "
                "but the issuing organization has revoked the offer."
            )
        elif registry.status == "EXPIRED":
            verdict = "EXPIRED"
            explanation = (
                f"EXPIRED: This is the authentic document for {ref_label} (hash and signature match), "
                "but the offer's validity period has ended."
            )
        else:
            verdict = "VERIFIED"
            explanation = (
                f"VERIFIED: The file is byte-identical to the document signed by {registry.issuer_name} "
                f"for {ref_label}, the Ed25519 signature is valid, and the issuer is a verified organization."
            )

    indicator_count = len(forensics["risk_indicators"])
    checks.append(
        _check(
            "FORENSIC_ANALYSIS", "forensics", "PDF forensic analysis", INFO,
            f"{indicator_count} heuristic indicator(s), score {score}/100. "
            "Indicators are prompts for review; they neither prove fraud nor, when absent, prove authenticity.",
        )
    )

    prior_same_hash = (
        db.query(ForensicReport)
        .filter(ForensicReport.uploaded_file_hash == file_hash)
        .count()
    )
    if prior_same_hash > 0:
        checks.append(
            _check(
                "DUPLICATE_DOCUMENT_CHECK",
                "integrity",
                "Duplicate document detection",
                INFO,
                f"Duplicate document hash detected: this exact PDF has already been verified {prior_same_hash} time(s) before.",
            )
        )
    else:
        checks.append(
            _check(
                "DUPLICATE_DOCUMENT_CHECK",
                "integrity",
                "Duplicate document detection",
                PASSED,
                "First time this exact PDF hash has been submitted to the verification engine.",
            )
        )

    report = ForensicReport(
        offer_id=offer.id if offer else None,
        uploaded_by=actor_user.id if actor_user else None,
        uploaded_filename=filename,
        uploaded_file_hash=file_hash,
        verdict=verdict,
        signature_valid=signature_valid,
        hash_match=hash_match,
        metadata_flags=forensics["metadata_flags"],
        structural_flags=forensics["structural_flags"],
        extracted_fields=extracted,
        risk_indicators=forensics["risk_indicators"],
        indicator_score=score,
        explanation=explanation,
        checks=checks,
    )
    db.add(report)
    db.flush()

    record_audit_event(
        db,
        action="VERIFICATION_PASSED" if verdict == "VERIFIED" else "VERIFICATION_FAILED",
        resource_type="forensic_report",
        resource_id=report.id,
        actor_id=actor_user.id if actor_user else None,
        organization_id=offer.organization_id if offer else None,
        event_metadata={
            "verdict": verdict,
            "file_hash": file_hash,
            "offer_reference": offer.offer_reference if offer else (reference or None),
            "hash_match": hash_match,
            "signature_valid": signature_valid,
        },
    )
    db.commit()
    db.refresh(report)
    return report


def serialize_report(db: Session, report: ForensicReport) -> dict:
    offer = db.query(Offer).filter(Offer.id == report.offer_id).first() if report.offer_id else None
    registry = evaluate_offer_record(db, offer) if offer and offer.signature else None
    return {
        "id": report.id,
        "offer_id": report.offer_id if registry else None,
        "offer_reference": offer.offer_reference if registry else None,
        "uploaded_filename": report.uploaded_filename,
        "uploaded_file_hash": report.uploaded_file_hash,
        "verdict": report.verdict,
        "signature_valid": report.signature_valid,
        "hash_match": report.hash_match,
        # Issuer identity and lifecycle only; never compensation or candidate details.
        "offer_status": offer.offer_status if registry else None,
        "issuer_name": registry.issuer_name if registry else None,
        "issuer_verification_status": registry.issuer_status if registry else None,
        "checks": report.checks or [],
        "metadata_flags": report.metadata_flags,
        "structural_flags": report.structural_flags,
        "extracted_fields": report.extracted_fields,
        "risk_indicators": report.risk_indicators,
        "indicator_score": report.indicator_score,
        "explanation": report.explanation,
        "created_at": report.created_at,
    }


@router.post("/check")
async def check_offer_pdf(
    file: UploadFile = File(...),
    offer_reference: Optional[str] = Form(default=None, max_length=64),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    enforce_rate_limit("verify", current_user.id, limit=30, window_seconds=300)
    pdf_bytes = await read_upload_limited(file)
    report = run_verification_pipeline(
        db=db,
        pdf_bytes=pdf_bytes,
        filename=safe_display_filename(file.filename, "uploaded_offer.pdf"),
        actor_user=current_user,
        explicit_offer_reference=offer_reference,
    )
    return serialize_report(db, report)


@router.get("/qr/{offer_reference}")
def verify_by_qr(offer_reference: str, request: Request, db: Session = Depends(get_db)):
    """Public registry lookup behind the QR code.

    Returns issuer and signature status only. It never returns candidate identity or compensation,
    and it cannot confirm that a particular PDF is the signed one: that needs the file itself.
    """
    enforce_rate_limit("qr", client_ip(request), limit=30, window_seconds=60)
    ref = offer_reference.strip().upper()[:64]
    offer = _signed_offer_query(db).filter(Offer.offer_reference == ref).first()
    if not offer:
        raise HTTPException(status_code=404, detail="Offer reference not found in Averity registry")

    registry = evaluate_offer_record(db, offer)
    return {
        "offer_reference": offer.offer_reference,
        "registry_status": registry.status,
        "status_reason": registry.reason,
        "issuer_name": registry.issuer_name or "Unknown",
        "issuer_domain": registry.issuer_domain,
        "issuer_verification_status": registry.issuer_status,
        "offer_status": offer.offer_status,
        "is_expired": registry.is_expired,
        "signing_key_id": registry.key_id,
        "signing_key_status": registry.key_status,
        "signature_valid": registry.signature_valid and registry.record_consistent,
        "file_sha256_prefix": (registry.signed_file_sha256 or "")[:16],
        "issued_at": offer.issued_at,
        "expires_at": offer.expires_at,
        "notice": (
            "This confirms a registry record exists for the reference printed on the document. It does not "
            "confirm that the PDF you hold is unaltered. Upload the PDF to compare its SHA-256 hash."
        ),
    }


@router.get("/keys/{key_id}")
def get_public_signing_key(key_id: str, request: Request, db: Session = Depends(get_db)):
    """Public key registry, so signatures can be checked independently of this API."""
    enforce_rate_limit("keys", client_ip(request), limit=60, window_seconds=60)
    key = db.query(SigningKey).filter(SigningKey.key_id == key_id).first()
    if not key:
        raise HTTPException(status_code=404, detail="Signing key not found")
    return {
        "key_id": key.key_id,
        "organization_id": key.organization_id,
        "algorithm": key.algorithm,
        "public_key": key.public_key,
        "status": key.status,
        "activated_at": key.activated_at,
        "rotated_at": key.rotated_at,
        "revoked_at": key.revoked_at,
    }


@router.get("/reports")
def list_my_verification_reports(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    reports = (
        db.query(ForensicReport)
        .filter(ForensicReport.uploaded_by == current_user.id)
        .order_by(ForensicReport.created_at.desc())
        .limit(25)
        .all()
    )
    return [
        {
            "id": r.id,
            "uploaded_filename": r.uploaded_filename,
            "uploaded_file_hash": r.uploaded_file_hash,
            "verdict": r.verdict,
            "indicator_score": r.indicator_score,
            "created_at": r.created_at,
        }
        for r in reports
    ]


@router.get("/{report_id}")
def get_verification_report(
    report_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report = db.query(ForensicReport).filter(ForensicReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Verification report not found")
    # Moderators reach reports only through a fraud report that the uploader linked (see moderation router).
    if report.uploaded_by != current_user.id:
        raise HTTPException(status_code=403, detail="Not authorized to view this verification report")
    return serialize_report(db, report)
