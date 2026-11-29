import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import desc, or_, update
from sqlalchemy.orm import Session

from app.audit.service import record_audit_event
from app.auth.security import get_current_user, require_roles
from app.core.rate_limit import enforce_rate_limit
from app.database.models import ConsentEvent, ConsentRequest, ConsentToken, Notification, Offer, Organization, User
from app.database.session import get_db
from app.organizations.service import get_active_membership, get_organization
from app.verification.service import evaluate_offer_record

router = APIRouter(prefix="/api/v1/consent", tags=["Consent Sharing"])

# Version of the consent terms the candidate agrees to when creating a share. Bump when they change.
CONSENT_POLICY_VERSION = 2

DISCLOSURE_FIELDS = {
    "employer_name": "Employer name",
    "company_domain": "Employer domain",
    "role_title": "Job title",
    "department": "Department",
    "employment_type": "Employment type",
    "location": "Location",
    "fixed_ctc": "Fixed CTC",
    "variable_ctc": "Variable pay",
    "bonus": "Joining bonus",
    "esop_details": "ESOP details",
    "joining_date": "Joining date",
    "expires_at": "Offer validity date",
    "offer_status": "Offer status",
    "issuer_verification_status": "Issuer verification status",
}
ALLOWED_DISCLOSURE_FIELDS = set(DISCLOSURE_FIELDS)


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


class CreateConsentRequest(BaseModel):
    candidate_email: EmailStr
    requested_fields: list[str] = Field(
        default_factory=lambda: ["fixed_ctc", "offer_status", "issuer_verification_status"], max_length=20
    )
    purpose: str = Field(min_length=3, max_length=500)
    expires_in_hours: int = Field(default=72, ge=1, le=720)


class GrantConsentRequest(BaseModel):
    offer_id: str
    allowed_fields: list[str] = Field(min_length=1, max_length=20)
    recipient_email: EmailStr
    recipient_org_name: Optional[str] = Field(default=None, max_length=200)
    purpose: Optional[str] = Field(default="Compensation verification", max_length=500)
    expiry_hours: int = Field(default=24, ge=1, le=720)
    max_views: int = Field(default=3, ge=1, le=100)


class GrantFromRequestPayload(BaseModel):
    offer_id: str
    allowed_fields: list[str] = Field(min_length=1, max_length=20)
    expiry_hours: int = Field(default=24, ge=1, le=720)
    max_views: int = Field(default=3, ge=1, le=100)


class AccessShareRequest(BaseModel):
    token: str = Field(min_length=20, max_length=200)


def _validate_fields(fields: list[str]) -> list[str]:
    unknown = sorted(set(fields) - ALLOWED_DISCLOSURE_FIELDS)
    if unknown:
        raise HTTPException(status_code=400, detail=f"Unknown disclosure field(s): {', '.join(unknown)}")
    clean = list(dict.fromkeys(fields))
    if not clean:
        raise HTTPException(status_code=400, detail="At least one disclosure field must be selected")
    return clean


def _get_shareable_offer(db: Session, offer_id: str, candidate: User) -> Offer:
    offer = db.query(Offer).filter(Offer.id == offer_id).first()
    # Same 404 for "does not exist" and "not yours" so offer IDs cannot be probed.
    if not offer or not (offer.candidate_id == candidate.id or offer.candidate_email == candidate.email):
        raise HTTPException(status_code=404, detail="Offer not found in your vault")
    if not evaluate_offer_record(db, offer).has_signed_record:
        raise HTTPException(
            status_code=400,
            detail="Only issuer-signed offers can be shared. An uploaded document has no verified compensation data.",
        )
    return offer


def _token_state(token: ConsentToken, now: Optional[datetime] = None) -> str:
    now = now or datetime.now(timezone.utc)
    if token.revoked_at is not None:
        return "REVOKED"
    if _as_utc(token.expires_at) <= now:
        return "EXPIRED"
    if token.successful_views >= token.max_views:
        return "VIEW_LIMIT_REACHED"
    return "ACTIVE"


def _create_share_token(
    *,
    db: Session,
    offer: Offer,
    candidate: User,
    requester_id: Optional[str],
    recipient_email: str,
    recipient_org_name: Optional[str],
    purpose: Optional[str],
    allowed_fields: list[str],
    expiry_hours: int,
    max_views: int,
) -> tuple[ConsentToken, str]:
    recipient_email = recipient_email.lower().strip()
    if recipient_email == candidate.email.lower():
        raise HTTPException(status_code=400, detail="The recipient must be someone other than yourself")

    # 256 bits from the OS CSPRNG. Only the SHA-256 digest is stored; the raw token is returned once.
    raw_token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(hours=expiry_hours)

    token_row = ConsentToken(
        offer_id=offer.id,
        candidate_id=candidate.id,
        requester_id=requester_id,
        recipient_email=recipient_email,
        recipient_org_name=(recipient_org_name or "").strip() or None,
        purpose=(purpose or "").strip() or None,
        token_hash=_hash_token(raw_token),
        allowed_fields=allowed_fields,
        consent_version=CONSENT_POLICY_VERSION,
        expires_at=expires_at,
        max_views=max_views,
        successful_views=0,
    )
    db.add(token_row)
    db.flush()

    db.add(
        ConsentEvent(
            consent_token_id=token_row.id,
            event_type="SHARE_LINK_CREATED",
            actor_id=candidate.id,
            relevant_metadata={
                "recipient_email": recipient_email,
                "allowed_fields": allowed_fields,
                "max_views": max_views,
                "expires_at": expires_at.isoformat(),
                "consent_version": CONSENT_POLICY_VERSION,
            },
        )
    )
    record_audit_event(
        db,
        action="CONSENT_CREATED",
        resource_type="consent_token",
        resource_id=token_row.id,
        actor_id=candidate.id,
        event_metadata={
            "offer_id": offer.id,
            "recipient_email": recipient_email,
            "allowed_fields": allowed_fields,
            "consent_version": CONSENT_POLICY_VERSION,
            "expires_at": expires_at.isoformat(),
            "max_views": max_views,
        },
    )
    return token_row, raw_token


def _grant_response(token_row: ConsentToken, raw_token: str) -> dict:
    return {
        "token_id": token_row.id,
        # Shown to the candidate exactly once; it cannot be recovered later.
        "share_token": raw_token,
        "recipient_email": token_row.recipient_email,
        "allowed_fields": token_row.allowed_fields,
        "expires_at": token_row.expires_at,
        "max_views": token_row.max_views,
        "consent_version": token_row.consent_version,
    }


@router.get("/fields")
def list_disclosure_fields(current_user: User = Depends(get_current_user)):
    return [{"key": key, "label": label} for key, label in DISCLOSURE_FIELDS.items()]


@router.post("/requests", status_code=status.HTTP_201_CREATED)
def create_consent_request(
    payload: CreateConsentRequest,
    current_user: User = Depends(require_roles("HR", "COMPANY_ADMIN")),
    db: Session = Depends(get_db),
):
    enforce_rate_limit("consent-request", current_user.id, limit=20, window_seconds=3600)
    fields = _validate_fields(payload.requested_fields)
    membership = get_active_membership(db, current_user)
    org_id = membership.organization_id if membership else None

    candidate_email = payload.candidate_email.lower().strip()
    candidate = db.query(User).filter(User.email == candidate_email, User.role == "CANDIDATE").first()
    now = datetime.now(timezone.utc)

    req = ConsentRequest(
        candidate_id=candidate.id if candidate else None,
        candidate_email=candidate_email,
        requester_id=current_user.id,
        organization_id=org_id,
        requested_fields=fields,
        purpose=payload.purpose.strip(),
        request_status="PENDING",
        expires_at=now + timedelta(hours=payload.expires_in_hours),
    )
    db.add(req)
    db.flush()

    if candidate:
        db.add(
            Notification(
                user_id=candidate.id,
                notification_type="CONSENT_REQUESTED",
                title="Compensation proof requested",
                message=f"{current_user.full_name} asked you to share offer details: {req.purpose}",
            )
        )
    record_audit_event(
        db,
        action="CONSENT_REQUESTED",
        resource_type="consent_request",
        resource_id=req.id,
        actor_id=current_user.id,
        organization_id=org_id,
        event_metadata={"candidate_email": candidate_email, "requested_fields": fields},
    )
    db.commit()
    db.refresh(req)
    return _serialize_request(db, req)


def _serialize_request(db: Session, r: ConsentRequest) -> dict:
    org = get_organization(db, r.organization_id)
    requester = db.query(User).filter(User.id == r.requester_id).first()
    state = r.request_status
    if state == "PENDING" and _as_utc(r.expires_at) <= datetime.now(timezone.utc):
        state = "EXPIRED"
    return {
        "id": r.id,
        "candidate_email": r.candidate_email,
        "requester_id": r.requester_id,
        "requester_email": requester.email if requester else "",
        "requester_name": requester.full_name if requester else "",
        "organization_name": org.name if org else "Independent Recruiter",
        "organization_verified": org.verification_status == "VERIFIED" if org else False,
        "requested_fields": r.requested_fields,
        "purpose": r.purpose,
        "request_status": state,
        "created_at": r.created_at,
        "expires_at": r.expires_at,
    }


@router.get("/requests")
def list_consent_requests(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(ConsentRequest)
    if current_user.role == "CANDIDATE":
        query = query.filter(
            or_(ConsentRequest.candidate_id == current_user.id, ConsentRequest.candidate_email == current_user.email)
        )
    elif current_user.role in {"HR", "COMPANY_ADMIN"}:
        query = query.filter(ConsentRequest.requester_id == current_user.id)
    else:
        raise HTTPException(status_code=403, detail="Not authorized")
    return [_serialize_request(db, r) for r in query.order_by(desc(ConsentRequest.created_at)).all()]


def _get_own_pending_request(db: Session, request_id: str, candidate: User) -> ConsentRequest:
    req = db.query(ConsentRequest).filter(ConsentRequest.id == request_id).first()
    if not req or not (req.candidate_id == candidate.id or req.candidate_email == candidate.email):
        raise HTTPException(status_code=404, detail="Consent request not found")
    if req.request_status != "PENDING":
        raise HTTPException(status_code=409, detail=f"Consent request is already {req.request_status}")
    if _as_utc(req.expires_at) <= datetime.now(timezone.utc):
        req.request_status = "EXPIRED"
        db.commit()
        raise HTTPException(status_code=410, detail="Consent request has expired")
    return req


@router.post("/requests/{request_id}/grant", status_code=status.HTTP_201_CREATED)
def grant_consent_request(
    request_id: str,
    payload: GrantFromRequestPayload,
    current_user: User = Depends(require_roles("CANDIDATE")),
    db: Session = Depends(get_db),
):
    req = _get_own_pending_request(db, request_id, current_user)
    offer = _get_shareable_offer(db, payload.offer_id, current_user)
    fields = _validate_fields(payload.allowed_fields)

    requester = db.query(User).filter(User.id == req.requester_id).first()
    if not requester:
        raise HTTPException(status_code=409, detail="The requesting account no longer exists")
    org = get_organization(db, req.organization_id)

    req.request_status = "GRANTED"
    req.candidate_id = current_user.id

    token_row, raw_token = _create_share_token(
        db=db,
        offer=offer,
        candidate=current_user,
        requester_id=req.requester_id,
        recipient_email=requester.email,
        recipient_org_name=org.name if org else None,
        purpose=req.purpose,
        allowed_fields=fields,
        expiry_hours=payload.expiry_hours,
        max_views=payload.max_views,
    )
    db.add(
        Notification(
            user_id=requester.id,
            notification_type="CONSENT_GRANTED",
            title="Compensation proof shared",
            message="A candidate granted your consent request. They will send you the access link.",
        )
    )
    db.commit()
    db.refresh(token_row)
    return _grant_response(token_row, raw_token)


@router.post("/requests/{request_id}/reject")
def reject_consent_request(
    request_id: str,
    current_user: User = Depends(require_roles("CANDIDATE")),
    db: Session = Depends(get_db),
):
    req = _get_own_pending_request(db, request_id, current_user)
    req.request_status = "REJECTED"
    record_audit_event(
        db,
        action="CONSENT_REJECTED",
        resource_type="consent_request",
        resource_id=req.id,
        actor_id=current_user.id,
    )
    db.commit()
    return {"id": req.id, "request_status": "REJECTED"}


@router.post("/grant", status_code=status.HTTP_201_CREATED)
def grant_direct_consent(
    payload: GrantConsentRequest,
    current_user: User = Depends(require_roles("CANDIDATE")),
    db: Session = Depends(get_db),
):
    offer = _get_shareable_offer(db, payload.offer_id, current_user)
    fields = _validate_fields(payload.allowed_fields)
    token_row, raw_token = _create_share_token(
        db=db,
        offer=offer,
        candidate=current_user,
        requester_id=None,
        recipient_email=payload.recipient_email,
        recipient_org_name=payload.recipient_org_name,
        purpose=payload.purpose,
        allowed_fields=fields,
        expiry_hours=payload.expiry_hours,
        max_views=payload.max_views,
    )
    db.commit()
    db.refresh(token_row)
    return _grant_response(token_row, raw_token)


def _deny(db: Session, token_row: ConsentToken, user: User, event_type: str, reason: str, code: int, detail: str):
    db.add(
        ConsentEvent(
            consent_token_id=token_row.id,
            event_type=event_type,
            actor_id=user.id,
            relevant_metadata={"reason": reason},
        )
    )
    record_audit_event(
        db,
        action="SHARED_LINK_ACCESS_DENIED",
        resource_type="consent_token",
        resource_id=token_row.id,
        actor_id=user.id,
        event_metadata={"reason": reason},
    )
    db.commit()
    raise HTTPException(status_code=code, detail=detail)


def _build_disclosure(db: Session, offer: Offer, allowed: set[str]) -> dict:
    """Server-side field filter: a value is read from the offer only if its field was consented to."""
    org = get_organization(db, offer.organization_id)
    disclosed: dict = {}
    if "employer_name" in allowed:
        disclosed["employer_name"] = org.name if org else None
    if "company_domain" in allowed:
        disclosed["company_domain"] = org.domain if org else None
    if "role_title" in allowed:
        disclosed["role_title"] = offer.role_title
    if "department" in allowed:
        disclosed["department"] = offer.department
    if "employment_type" in allowed:
        disclosed["employment_type"] = offer.employment_type
    if "location" in allowed:
        disclosed["location"] = offer.location
    if "fixed_ctc" in allowed:
        disclosed["fixed_ctc"] = float(offer.fixed_ctc)
    if "variable_ctc" in allowed:
        disclosed["variable_ctc"] = float(offer.variable_ctc or 0)
    if "bonus" in allowed:
        disclosed["bonus"] = float(offer.bonus or 0)
    if allowed & {"fixed_ctc", "variable_ctc", "bonus"}:
        disclosed["currency"] = offer.currency
    if "esop_details" in allowed:
        disclosed["esop_details"] = offer.esop_details
    if "joining_date" in allowed:
        disclosed["joining_date"] = offer.joining_date.isoformat() if offer.joining_date else None
    if "expires_at" in allowed:
        disclosed["offer_expires_at"] = _as_utc(offer.expires_at).isoformat() if offer.expires_at else None
    if "offer_status" in allowed:
        disclosed["offer_status"] = offer.offer_status
    if "issuer_verification_status" in allowed:
        disclosed["issuer_verification_status"] = org.verification_status if org else "UNREGISTERED"
    return disclosed


@router.post("/share/access")
def access_shared_certificate(
    payload: AccessShareRequest,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Open a candidate-authorized compensation certificate.

    The token travels in the request body, never in a URL, so it does not reach access logs.
    Recipient binding, revocation, expiry and the view limit are all enforced here on every call.
    """
    response.headers["Cache-Control"] = "no-store, private"
    response.headers["Pragma"] = "no-cache"
    response.headers["Referrer-Policy"] = "no-referrer"
    enforce_rate_limit("share-access", current_user.id, limit=30, window_seconds=300)

    token_row = db.query(ConsentToken).filter(ConsentToken.token_hash == _hash_token(payload.token)).first()
    if not token_row:
        raise HTTPException(status_code=404, detail="Invalid or unknown sharing link")

    is_owner = token_row.candidate_id == current_user.id
    if not is_owner and current_user.email.lower().strip() != token_row.recipient_email:
        _deny(
            db, token_row, current_user, "FAILED_ACCESS_UNAUTHORIZED_RECIPIENT", "recipient_mismatch",
            status.HTTP_403_FORBIDDEN, "Access denied: this sharing link was issued to a different recipient",
        )

    now = datetime.now(timezone.utc)
    if is_owner:
        # The candidate's own preview does not consume a view, but a dead link is still dead.
        state = _token_state(token_row, now)
        if state in {"REVOKED", "EXPIRED"}:
            raise HTTPException(status_code=410, detail=f"This sharing link is {state.lower()}")
    else:
        # One conditional UPDATE checks revocation, expiry and the view limit and consumes a view,
        # so concurrent requests cannot exceed the limit or slip past a revocation.
        consumed = db.execute(
            update(ConsentToken)
            .where(
                ConsentToken.id == token_row.id,
                ConsentToken.revoked_at.is_(None),
                ConsentToken.expires_at > now,
                ConsentToken.successful_views < ConsentToken.max_views,
            )
            .values(successful_views=ConsentToken.successful_views + 1)
            # Decided by the database alone; the row is re-read below instead of being synced in Python.
            .execution_options(synchronize_session=False)
        ).rowcount
        db.refresh(token_row)
        if consumed == 0:
            state = _token_state(token_row, now)
            if state == "REVOKED":
                _deny(db, token_row, current_user, "FAILED_ACCESS_REVOKED", "revoked",
                      status.HTTP_403_FORBIDDEN, "This sharing link has been revoked by the candidate")
            if state == "EXPIRED":
                _deny(db, token_row, current_user, "FAILED_ACCESS_EXPIRED", "expired",
                      status.HTTP_410_GONE, "This sharing link has expired")
            _deny(db, token_row, current_user, "FAILED_ACCESS_VIEW_LIMIT", "view_limit",
                  status.HTTP_403_FORBIDDEN, "Maximum view limit reached for this sharing link")

    offer = db.query(Offer).filter(Offer.id == token_row.offer_id).first()
    if not offer:
        raise HTTPException(status_code=404, detail="Underlying offer record not found")

    allowed = set(token_row.allowed_fields or []) & ALLOWED_DISCLOSURE_FIELDS
    disclosed = _build_disclosure(db, offer, allowed)
    registry = evaluate_offer_record(db, offer)

    db.add(
        ConsentEvent(
            consent_token_id=token_row.id,
            event_type="SHARE_PREVIEWED_BY_OWNER" if is_owner else "SHARE_VIEWED",
            actor_id=current_user.id,
            relevant_metadata={"viewer_email": current_user.email, "view_count": token_row.successful_views},
        )
    )
    if not is_owner:
        record_audit_event(
            db,
            action="SHARED_LINK_ACCESSED",
            resource_type="consent_token",
            resource_id=token_row.id,
            actor_id=current_user.id,
            event_metadata={"view_count": token_row.successful_views, "max_views": token_row.max_views},
        )
    db.commit()

    return {
        "certificate_id": token_row.id,
        "candidate_name": offer.candidate_name,
        "recipient_email": token_row.recipient_email,
        "recipient_org_name": token_row.recipient_org_name,
        "purpose": token_row.purpose,
        "is_owner_preview": is_owner,
        "allowed_fields": sorted(allowed),
        "disclosed_data": disclosed,
        # Recomputed now from the signed record. Contains no employer identity and no offer reference,
        # because either would let the recipient look up an employer the candidate chose to hide.
        "verification": {
            "status": registry.status,
            "signature_valid": registry.signature_valid and registry.record_consistent,
            "issuer_verified": registry.issuer_status == "VERIFIED",
            "checked_at": now,
        },
        "expires_at": token_row.expires_at,
        "successful_views": token_row.successful_views,
        "max_views": token_row.max_views,
        "consent_version": token_row.consent_version,
        "created_at": token_row.created_at,
    }


@router.post("/{token_id}/revoke")
def revoke_consent_token(
    token_id: str,
    current_user: User = Depends(require_roles("CANDIDATE")),
    db: Session = Depends(get_db),
):
    token_row = db.query(ConsentToken).filter(ConsentToken.id == token_id).first()
    if not token_row or token_row.candidate_id != current_user.id:
        raise HTTPException(status_code=404, detail="Consent share not found")

    if token_row.revoked_at is None:
        token_row.revoked_at = datetime.now(timezone.utc)
        db.add(ConsentEvent(consent_token_id=token_row.id, event_type="CONSENT_REVOKED", actor_id=current_user.id))
        record_audit_event(
            db,
            action="CONSENT_REVOKED",
            resource_type="consent_token",
            resource_id=token_row.id,
            actor_id=current_user.id,
            event_metadata={"recipient_email": token_row.recipient_email},
        )
        db.commit()
        db.refresh(token_row)

    return {"id": token_row.id, "revoked_at": token_row.revoked_at}


@router.get("/history")
def get_consent_history(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "CANDIDATE":
        is_owner_view = True
        tokens = db.query(ConsentToken).filter(ConsentToken.candidate_id == current_user.id)
    elif current_user.role in {"HR", "COMPANY_ADMIN"}:
        is_owner_view = False
        tokens = db.query(ConsentToken).filter(ConsentToken.recipient_email == current_user.email.lower())
    else:
        raise HTTPException(status_code=403, detail="Not authorized")

    now = datetime.now(timezone.utc)
    result = []
    for t in tokens.order_by(desc(ConsentToken.created_at)).all():
        item = {
            "id": t.id,
            "recipient_email": t.recipient_email,
            "recipient_org_name": t.recipient_org_name,
            "purpose": t.purpose,
            "allowed_fields": t.allowed_fields,
            "consent_version": t.consent_version,
            "expires_at": t.expires_at,
            "max_views": t.max_views,
            "successful_views": t.successful_views,
            "revoked_at": t.revoked_at,
            "created_at": t.created_at,
            "status": _token_state(t, now),
            "events": [],
        }
        if is_owner_view:
            # Offer identity and the access log belong to the candidate only. A recipient must not
            # learn the role or reference of an offer whose fields were withheld.
            offer = db.query(Offer).filter(Offer.id == t.offer_id).first()
            events = (
                db.query(ConsentEvent)
                .filter(ConsentEvent.consent_token_id == t.id)
                .order_by(desc(ConsentEvent.timestamp))
                .all()
            )
            item.update(
                {
                    "offer_id": t.offer_id,
                    "offer_reference": offer.offer_reference if offer else None,
                    "role_title": offer.role_title if offer else None,
                    "events": [
                        {
                            "id": e.id,
                            "event_type": e.event_type,
                            "timestamp": e.timestamp,
                            "metadata": e.relevant_metadata,
                        }
                        for e in events
                    ],
                }
            )
        result.append(item)
    return result


@router.get("/candidate-offer-check")
def check_candidate_holds_other_offer(
    candidate_email: EmailStr = Query(...),
    current_user: User = Depends(require_roles("HR", "COMPANY_ADMIN")),
    db: Session = Depends(get_db),
):
    """
    Consent-gated HR check: verifies whether a candidate has granted an active
    compensation-sharing consent token to this HR user/email.
    Never reveals unconsented offer details.
    """
    target_email = candidate_email.lower().strip()
    candidate = db.query(User).filter(User.email == target_email).first()
    if not candidate:
        return {
            "consented": False,
            "holds_other_offer": None,
            "active_share_count": 0,
            "message": "No registered candidate account or active consent found for this email. Send a consent request first.",
        }

    now = datetime.now(timezone.utc)
    hr_email = current_user.email.lower().strip()
    active_tokens = (
        db.query(ConsentToken)
        .filter(
            ConsentToken.candidate_id == candidate.id,
            ConsentToken.recipient_email == hr_email,
            ConsentToken.revoked_at.is_(None),
            ConsentToken.expires_at > now,
            ConsentToken.successful_views < ConsentToken.max_views,
        )
        .order_by(desc(ConsentToken.created_at))
        .all()
    )

    if not active_tokens:
        return {
            "consented": False,
            "holds_other_offer": None,
            "active_share_count": 0,
            "message": "Candidate has not granted active consent to you yet. Send a consent request first.",
        }

    shared_summaries = []
    for t in active_tokens:
        offer = db.query(Offer).filter(Offer.id == t.offer_id).first()
        if not offer:
            continue
        disclosed = _build_disclosure(db, offer, set(t.allowed_fields or []))
        shared_summaries.append(
            {
                "consent_token_id": t.id,
                "allowed_fields": t.allowed_fields,
                "disclosed_data": disclosed,
                "expires_at": t.expires_at,
                "views_remaining": max(0, t.max_views - t.successful_views),
            }
        )

    return {
        "consented": True,
        "holds_other_offer": len(shared_summaries) > 0,
        "active_share_count": len(shared_summaries),
        "shared_offers": shared_summaries,
        "message": "Candidate has granted consent to view selected offer details.",
    }
