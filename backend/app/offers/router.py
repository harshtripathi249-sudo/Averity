import secrets
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import desc, or_
from sqlalchemy.orm import Session

from app.audit.service import record_audit_event
from app.auth.security import get_current_user, require_roles
from app.core.rate_limit import enforce_rate_limit
from app.core.storage import (
    read_private_document,
    read_upload_limited,
    safe_display_filename,
    save_private_document,
    validate_pdf_upload,
)
from app.cryptography.keys import (
    SigningKeyError,
    build_canonical_offer_payload,
    get_active_signing_key,
    sha256_bytes,
    sign_payload,
    verify_offer_signature,
)
from app.database.models import ConsentToken, Notification, Offer, User, new_uuid
from app.database.session import get_db
from app.offers.pdf_generator import generate_offer_pdf
from app.organizations.service import (
    get_active_membership,
    get_organization,
    require_active_membership,
    require_membership_of,
)
from app.verification.router import run_verification_pipeline, serialize_report
from app.verification.service import RegistryCheck, evaluate_offer_record

router = APIRouter(prefix="/api/v1/offers", tags=["Offers"])

SUPPORTED_CURRENCIES = {"INR", "USD", "EUR", "GBP", "AED", "SGD"}
EMPLOYMENT_TYPES = {"FULL_TIME", "PART_TIME", "CONTRACT", "INTERNSHIP"}
# 32 unambiguous characters; 10 of them give 50 bits, so references cannot be enumerated.
_REFERENCE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
MAX_CTC = Decimal("100000000000")


def generate_offer_reference() -> str:
    return "AVERITY-" + "".join(secrets.choice(_REFERENCE_ALPHABET) for _ in range(10))


def _clean(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    value = " ".join(value.split())
    return value or None


class CreateOfferRequest(BaseModel):
    candidate_name: str = Field(min_length=2, max_length=200)
    candidate_email: EmailStr
    role_title: str = Field(min_length=2, max_length=200)
    department: Optional[str] = Field(default="Engineering", max_length=120)
    employment_type: str = "FULL_TIME"
    location: Optional[str] = Field(default="Bengaluru, India", max_length=200)
    fixed_ctc: Decimal = Field(gt=0, le=MAX_CTC, decimal_places=2)
    variable_ctc: Decimal = Field(default=Decimal("0"), ge=0, le=MAX_CTC, decimal_places=2)
    bonus: Decimal = Field(default=Decimal("0"), ge=0, le=MAX_CTC, decimal_places=2)
    esop_details: Optional[str] = Field(default=None, max_length=500)
    currency: str = "INR"
    joining_date: Optional[date] = None
    offer_expiry_days: int = Field(default=14, ge=1, le=180)
    additional_terms: Optional[str] = Field(default=None, max_length=2000)

    @field_validator("currency")
    @classmethod
    def _currency(cls, value: str) -> str:
        value = value.upper().strip()
        if value not in SUPPORTED_CURRENCIES:
            raise ValueError(f"Currency must be one of {', '.join(sorted(SUPPORTED_CURRENCIES))}")
        return value

    @field_validator("employment_type")
    @classmethod
    def _employment_type(cls, value: str) -> str:
        value = value.upper().strip()
        if value not in EMPLOYMENT_TYPES:
            raise ValueError(f"Employment type must be one of {', '.join(sorted(EMPLOYMENT_TYPES))}")
        return value

    @field_validator("joining_date")
    @classmethod
    def _joining_date(cls, value: Optional[date]) -> Optional[date]:
        if value and value < date.today() - timedelta(days=1):
            raise ValueError("Joining date cannot be in the past")
        return value


class UpdateOfferStatusRequest(BaseModel):
    offer_status: str


class RespondToOfferRequest(BaseModel):
    decision: str


class RevokeOfferRequest(BaseModel):
    reason: str = Field(default="Revoked by issuing organization", min_length=3, max_length=500)


def _is_owner(offer: Offer, user: User) -> bool:
    return user.role == "CANDIDATE" and (
        offer.candidate_id == user.id or (offer.candidate_email or "").lower() == user.email.lower()
    )


def _authorize_offer_read(db: Session, offer: Offer, user: User) -> None:
    """Candidates read their own offers; organization members read their organization's offers."""
    if user.role == "CANDIDATE":
        if not _is_owner(offer, user):
            raise HTTPException(status_code=403, detail="Not authorized to access this offer")
        return
    if user.role in {"HR", "COMPANY_ADMIN"}:
        require_membership_of(db, user, offer.organization_id)
        return
    raise HTTPException(status_code=403, detail="Not authorized to access offer records")


def serialize_offer(db: Session, offer: Offer, registry: Optional[RegistryCheck] = None) -> dict:
    registry = registry or evaluate_offer_record(db, offer)
    return {
        "id": offer.id,
        "offer_reference": offer.offer_reference,
        "organization_id": offer.organization_id,
        "organization_name": registry.issuer_name or "Unregistered Issuer",
        "organization_domain": registry.issuer_domain,
        "organization_verified": registry.issuer_status == "VERIFIED",
        "candidate_name": offer.candidate_name,
        "candidate_email": offer.candidate_email,
        "role_title": offer.role_title,
        "department": offer.department,
        "employment_type": offer.employment_type,
        "location": offer.location,
        "fixed_ctc": float(offer.fixed_ctc),
        "variable_ctc": float(offer.variable_ctc or 0),
        "bonus": float(offer.bonus or 0),
        "esop_details": offer.esop_details,
        "currency": offer.currency,
        "joining_date": offer.joining_date,
        "issued_at": offer.issued_at,
        "expires_at": offer.expires_at,
        "is_expired": registry.is_expired,
        "offer_status": offer.offer_status,
        "revoked_at": offer.revoked_at,
        "revocation_reason": offer.revocation_reason,
        "file_sha256": offer.file_sha256,
        "has_pdf": bool(offer.file_storage_path),
        "signing_key_id": offer.signing_key_id,
        "signing_key_status": registry.key_status if registry.has_signed_record else None,
        "has_signature": registry.has_signed_record,
        "signature_valid": registry.signature_valid and registry.record_consistent,
        # Status of the registry record, recomputed on every read. Uploads by other users never change it.
        "verification_verdict": registry.status,
        "verification_reason": registry.reason,
        "can_share": registry.has_signed_record,
        "created_at": offer.created_at,
    }


@router.post("/issue", status_code=status.HTTP_201_CREATED)
@router.post("", status_code=status.HTTP_201_CREATED, include_in_schema=False)
def issue_offer(
    payload: CreateOfferRequest,
    current_user: User = Depends(require_roles("COMPANY_ADMIN", "HR")),
    db: Session = Depends(get_db),
):
    membership = require_active_membership(db, current_user)
    if not membership.can_sign_offers:
        raise HTTPException(status_code=403, detail="You are not an authorized offer signer for your organization")

    org = get_organization(db, membership.organization_id)
    if not org or org.verification_status != "VERIFIED":
        raise HTTPException(
            status_code=403,
            detail="Organization must be VERIFIED by Averity Trust & Safety before issuing signed offers",
        )

    candidate_name = _clean(payload.candidate_name) or ""
    role_title = _clean(payload.role_title) or ""
    if len(candidate_name) < 2 or len(role_title) < 2:
        raise HTTPException(status_code=422, detail="Candidate name and role title are required")
    candidate_email = payload.candidate_email.lower().strip()
    candidate_user = db.query(User).filter(User.email == candidate_email).first()
    if candidate_user and candidate_user.role != "CANDIDATE":
        raise HTTPException(status_code=400, detail="This email belongs to a non-candidate account")

    now = datetime.now(timezone.utc).replace(microsecond=0)
    expires_at = now + timedelta(days=payload.offer_expiry_days)
    if payload.joining_date and payload.joining_date < now.date():
        raise HTTPException(status_code=422, detail="Joining date cannot be in the past")

    offer_id = new_uuid()
    offer_ref = generate_offer_reference()
    while db.query(Offer).filter(Offer.offer_reference == offer_ref).first():
        offer_ref = generate_offer_reference()

    department = _clean(payload.department)
    location = _clean(payload.location)
    esop_details = _clean(payload.esop_details)
    additional_terms = _clean(payload.additional_terms)

    # 1. Final PDF. The QR code holds only the verification URL, never the hash, so embedding it
    #    cannot change the bytes after they are hashed.
    pdf_bytes = generate_offer_pdf(
        offer_reference=offer_ref,
        organization_name=org.name,
        organization_domain=org.domain,
        candidate_name=candidate_name,
        candidate_email=candidate_email,
        role_title=role_title,
        department=department,
        employment_type=payload.employment_type,
        location=location,
        fixed_ctc=payload.fixed_ctc,
        variable_ctc=payload.variable_ctc,
        bonus=payload.bonus,
        esop_details=esop_details,
        currency=payload.currency,
        joining_date=payload.joining_date,
        issued_at=now,
        expires_at=expires_at,
        additional_terms=additional_terms,
    )

    # 2. SHA-256 of exactly those bytes.
    file_sha256 = sha256_bytes(pdf_bytes)

    # 3. Canonical payload naming the organization's active key, 4. Ed25519 signature.
    try:
        key = get_active_signing_key(db, org.id)
        canonical_payload = build_canonical_offer_payload(
            offer_id=offer_id,
            offer_reference=offer_ref,
            organization_id=org.id,
            issuer_id=current_user.id,
            file_sha256=file_sha256,
            candidate_name=candidate_name,
            candidate_email=candidate_email,
            role_title=role_title,
            department=department,
            employment_type=payload.employment_type,
            location=location,
            fixed_ctc=payload.fixed_ctc,
            variable_ctc=payload.variable_ctc,
            bonus=payload.bonus,
            currency=payload.currency,
            joining_date=payload.joining_date,
            issued_at=now,
            expires_at=expires_at,
            signing_key_id=key.key_id,
        )
        signature_b64 = sign_payload(key, canonical_payload)
    except SigningKeyError as exc:
        raise HTTPException(status_code=503, detail="Offer signing is unavailable for this organization") from exc

    # Never persist a signature that does not verify with the published public key.
    if not verify_offer_signature(canonical_payload, signature_b64, key.public_key):
        raise HTTPException(status_code=500, detail="Signature self-check failed; offer was not issued")

    storage_path = save_private_document(pdf_bytes, ext=".pdf")

    offer = Offer(
        id=offer_id,
        organization_id=org.id,
        candidate_id=candidate_user.id if candidate_user else None,
        issuer_id=current_user.id,
        offer_reference=offer_ref,
        candidate_name=candidate_name,
        candidate_email=candidate_email,
        role_title=role_title,
        department=department,
        employment_type=payload.employment_type,
        location=location,
        fixed_ctc=payload.fixed_ctc,
        variable_ctc=payload.variable_ctc,
        bonus=payload.bonus,
        esop_details=esop_details,
        currency=payload.currency,
        joining_date=payload.joining_date,
        issued_at=now,
        expires_at=expires_at,
        additional_terms=additional_terms,
        offer_status="ACTIVE",
        file_sha256=file_sha256,
        file_storage_path=storage_path,
        signing_key_id=key.key_id,
        signature=signature_b64,
        signed_payload=canonical_payload,
    )
    db.add(offer)
    db.flush()

    if candidate_user:
        db.add(
            Notification(
                user_id=candidate_user.id,
                notification_type="OFFER_ISSUED",
                title="New signed offer in your vault",
                message=f"{org.name} issued offer {offer_ref} for {role_title}.",
            )
        )

    record_audit_event(
        db,
        action="OFFER_CREATED",
        resource_type="offer",
        resource_id=offer.id,
        actor_id=current_user.id,
        organization_id=org.id,
        event_metadata={"offer_reference": offer_ref},
    )
    record_audit_event(
        db,
        action="OFFER_SIGNED",
        resource_type="offer",
        resource_id=offer.id,
        actor_id=current_user.id,
        organization_id=org.id,
        event_metadata={"offer_reference": offer_ref, "file_sha256": file_sha256, "signing_key_id": key.key_id},
    )
    db.commit()
    db.refresh(offer)
    return serialize_offer(db, offer)


@router.get("")
def list_offers(
    q: Optional[str] = Query(default=None, max_length=100),
    status_filter: Optional[str] = Query(default=None, alias="status", max_length=32),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(Offer)
    if current_user.role == "CANDIDATE":
        query = query.filter(
            or_(Offer.candidate_id == current_user.id, Offer.candidate_email == current_user.email)
        )
    elif current_user.role in {"HR", "COMPANY_ADMIN"}:
        membership = get_active_membership(db, current_user)
        if not membership:
            return []
        query = query.filter(Offer.organization_id == membership.organization_id)
    else:
        raise HTTPException(status_code=403, detail="Moderators cannot browse private candidate offer records")

    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(
            or_(Offer.role_title.ilike(like), Offer.offer_reference.ilike(like), Offer.candidate_name.ilike(like))
        )

    results = [serialize_offer(db, o) for o in query.order_by(desc(Offer.created_at)).all()]
    if status_filter and status_filter.upper() != "ALL":
        wanted = status_filter.upper()
        results = [r for r in results if wanted in {r["verification_verdict"], r["offer_status"]}]
    return results


def _get_offer_or_404(db: Session, offer_id: str) -> Offer:
    offer = db.query(Offer).filter(Offer.id == offer_id).first()
    if not offer:
        raise HTTPException(status_code=404, detail="Offer not found")
    return offer


@router.get("/{offer_id}")
def get_offer_detail(
    offer_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    offer = _get_offer_or_404(db, offer_id)
    _authorize_offer_read(db, offer, current_user)

    registry = evaluate_offer_record(db, offer)
    data = serialize_offer(db, offer, registry)
    data["additional_terms"] = offer.additional_terms
    data["registry_checks"] = {
        "has_signed_record": registry.has_signed_record,
        "signature_valid": registry.signature_valid,
        "record_consistent": registry.record_consistent,
        "signing_key_status": registry.key_status,
        "issuer_verification_status": registry.issuer_status,
        "is_expired": registry.is_expired,
    }

    # Sharing activity is the candidate's own data; the issuing organization never sees it.
    if _is_owner(offer, current_user):
        now = datetime.now(timezone.utc)
        shares = (
            db.query(ConsentToken)
            .filter(ConsentToken.offer_id == offer.id, ConsentToken.candidate_id == current_user.id)
            .order_by(desc(ConsentToken.created_at))
            .all()
        )
        data["shares"] = [
            {
                "id": t.id,
                "recipient_email": t.recipient_email,
                "allowed_fields": t.allowed_fields,
                "expires_at": t.expires_at,
                "max_views": t.max_views,
                "successful_views": t.successful_views,
                "revoked_at": t.revoked_at,
                "created_at": t.created_at,
                "status": "REVOKED"
                if t.revoked_at
                else "EXPIRED"
                if (t.expires_at.replace(tzinfo=timezone.utc) if t.expires_at.tzinfo is None else t.expires_at) <= now
                else "ACTIVE",
            }
            for t in shares
        ]
    return data


@router.get("/{offer_id}/pdf")
def download_offer_pdf(
    offer_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    offer = db.query(Offer).filter(Offer.id == offer_id).first()
    if not offer or not offer.file_storage_path:
        raise HTTPException(status_code=404, detail="Offer PDF not found")
    _authorize_offer_read(db, offer, current_user)

    pdf_bytes = read_private_document(offer.file_storage_path)
    record_audit_event(
        db,
        action="OFFER_PDF_DOWNLOADED",
        resource_type="offer",
        resource_id=offer.id,
        actor_id=current_user.id,
        organization_id=offer.organization_id,
        event_metadata={"offer_reference": offer.offer_reference},
    )
    db.commit()
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{offer.offer_reference}.pdf"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


def _require_offer_manager(db: Session, offer: Offer, user: User, *, signer: bool = False):
    membership = require_membership_of(db, user, offer.organization_id)
    if membership.member_role == "HR_VIEWER":
        raise HTTPException(status_code=403, detail="Read-only organization members cannot change offers")
    if signer and not membership.can_sign_offers:
        raise HTTPException(status_code=403, detail="Only authorized signers can revoke offers")
    return membership


@router.patch("/{offer_id}/status")
def update_offer_status(
    offer_id: str,
    payload: UpdateOfferStatusRequest,
    current_user: User = Depends(require_roles("COMPANY_ADMIN", "HR")),
    db: Session = Depends(get_db),
):
    offer = _get_offer_or_404(db, offer_id)
    _require_offer_manager(db, offer, current_user)

    new_status = payload.offer_status.upper()
    if new_status not in {"ACCEPTED", "DECLINED", "WITHDRAWN", "JOINED", "EXPIRED"}:
        raise HTTPException(status_code=400, detail="Status must be ACCEPTED, DECLINED, WITHDRAWN, JOINED or EXPIRED")
    if offer.offer_status in {"REVOKED", "DECLINED", "WITHDRAWN", "EXPIRED"}:
        # Terminal states cannot transition further.
        raise HTTPException(status_code=409, detail=f"Offer is {offer.offer_status} and can no longer change status")
    if new_status == "JOINED" and offer.offer_status not in {"ACTIVE", "ACCEPTED"}:
        raise HTTPException(status_code=409, detail="Only ACTIVE or ACCEPTED offers can be marked JOINED")

    offer.offer_status = new_status
    record_audit_event(
        db,
        action="OFFER_STATUS_UPDATED",
        resource_type="offer",
        resource_id=offer.id,
        actor_id=current_user.id,
        organization_id=offer.organization_id,
        event_metadata={"offer_status": new_status},
    )
    db.commit()
    db.refresh(offer)
    return serialize_offer(db, offer)


@router.post("/{offer_id}/respond")
def respond_to_offer(
    offer_id: str,
    payload: RespondToOfferRequest,
    current_user: User = Depends(require_roles("CANDIDATE")),
    db: Session = Depends(get_db),
):
    offer = _get_offer_or_404(db, offer_id)
    if not _is_owner(offer, current_user):
        raise HTTPException(status_code=403, detail="Not authorized to access this offer")

    decision = payload.decision.upper()
    if decision not in {"ACCEPTED", "DECLINED", "WITHDRAWN", "JOINED"}:
        raise HTTPException(status_code=400, detail="Decision must be ACCEPTED, DECLINED, WITHDRAWN or JOINED")
    registry = evaluate_offer_record(db, offer)
    if not registry.has_signed_record or registry.is_expired:
        raise HTTPException(status_code=409, detail="Only unexpired issuer-signed offers can be updated")
    if decision in {"ACCEPTED", "DECLINED"} and offer.offer_status != "ACTIVE":
        raise HTTPException(status_code=409, detail="Only ACTIVE offers can be accepted or declined")
    if decision in {"WITHDRAWN", "JOINED"} and offer.offer_status not in {"ACTIVE", "ACCEPTED"}:
        raise HTTPException(status_code=409, detail="Only ACTIVE or ACCEPTED offers can be marked WITHDRAWN or JOINED")

    offer.offer_status = decision
    offer.candidate_id = current_user.id
    record_audit_event(
        db,
        action=f"OFFER_{decision}_BY_CANDIDATE",
        resource_type="offer",
        resource_id=offer.id,
        actor_id=current_user.id,
        organization_id=offer.organization_id,
        event_metadata={"offer_reference": offer.offer_reference},
    )
    db.commit()
    db.refresh(offer)
    return serialize_offer(db, offer)


@router.post("/{offer_id}/revoke")
def revoke_offer(
    offer_id: str,
    payload: RevokeOfferRequest,
    current_user: User = Depends(require_roles("COMPANY_ADMIN", "HR")),
    db: Session = Depends(get_db),
):
    offer = _get_offer_or_404(db, offer_id)
    _require_offer_manager(db, offer, current_user, signer=True)
    if offer.offer_status == "REVOKED":
        raise HTTPException(status_code=409, detail="Offer is already revoked")

    offer.offer_status = "REVOKED"
    offer.revoked_at = datetime.now(timezone.utc)
    offer.revocation_reason = payload.reason.strip()
    if offer.candidate_id:
        db.add(
            Notification(
                user_id=offer.candidate_id,
                notification_type="OFFER_REVOKED",
                title="An offer was revoked",
                message=f"Offer {offer.offer_reference} was revoked by the issuing organization.",
            )
        )
    record_audit_event(
        db,
        action="OFFER_REVOKED",
        resource_type="offer",
        resource_id=offer.id,
        actor_id=current_user.id,
        organization_id=offer.organization_id,
        event_metadata={"offer_reference": offer.offer_reference, "reason": offer.revocation_reason},
    )
    db.commit()
    db.refresh(offer)
    return serialize_offer(db, offer)


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_offer_to_vault(
    file: UploadFile = File(...),
    current_user: User = Depends(require_roles("CANDIDATE")),
    db: Session = Depends(get_db),
):
    """Verify a PDF and keep it in the candidate's vault.

    A matched issuer record is returned only when it belongs to the uploader. Otherwise the file is
    stored as the candidate's own UNVERIFIED copy; it never becomes a trusted record.
    """
    enforce_rate_limit("verify", current_user.id, limit=30, window_seconds=300)
    pdf_bytes = await read_upload_limited(file)
    filename = safe_display_filename(file.filename, "offer.pdf")
    validate_pdf_upload(pdf_bytes, filename)

    report = run_verification_pipeline(db=db, pdf_bytes=pdf_bytes, filename=filename, actor_user=current_user)
    report_data = serialize_report(db, report)

    matched = db.query(Offer).filter(Offer.id == report.offer_id).first() if report.offer_id else None
    if matched is not None:
        if _is_owner(matched, current_user):
            if not matched.candidate_id:
                matched.candidate_id = current_user.id
                db.commit()
            return {"offer": serialize_offer(db, matched), "saved_to_vault": False, "report": report_data}
        # The document references someone else's offer: report the verdict, disclose nothing else.
        return {"offer": None, "saved_to_vault": False, "report": report_data}

    existing = (
        db.query(Offer)
        .filter(
            Offer.candidate_id == current_user.id,
            Offer.file_sha256 == report.uploaded_file_hash,
            Offer.offer_status == "UNREGISTERED_UPLOAD",
        )
        .first()
    )
    if existing:
        return {"offer": serialize_offer(db, existing), "saved_to_vault": False, "report": report_data}

    detected_ctc = Decimal(str((report.extracted_fields or {}).get("detected_fixed_ctc") or 0))
    vault_offer = Offer(
        organization_id=None,
        candidate_id=current_user.id,
        issuer_id=None,
        offer_reference=f"UNVER-{secrets.token_hex(5).upper()}",
        candidate_name=current_user.full_name,
        candidate_email=current_user.email,
        role_title=f"Uploaded document: {filename}"[:250],
        fixed_ctc=min(detected_ctc, MAX_CTC),
        currency="INR",
        offer_status="UNREGISTERED_UPLOAD",
        file_sha256=report.uploaded_file_hash,
        file_storage_path=save_private_document(pdf_bytes, ext=".pdf"),
    )
    db.add(vault_offer)
    db.flush()
    record_audit_event(
        db,
        action="UNVERIFIED_DOCUMENT_SAVED",
        resource_type="offer",
        resource_id=vault_offer.id,
        actor_id=current_user.id,
        event_metadata={"file_sha256": report.uploaded_file_hash},
    )
    db.commit()
    db.refresh(vault_offer)
    return {"offer": serialize_offer(db, vault_offer), "saved_to_vault": True, "report": report_data}
