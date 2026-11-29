from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import desc
from sqlalchemy.orm import Session

from app.audit.service import record_audit_event
from app.auth.security import get_current_user
from app.core.rate_limit import enforce_rate_limit
from app.core.storage import (
    read_private_document,
    read_upload_limited,
    safe_display_filename,
    save_private_document,
    validate_evidence_upload,
)
from app.database.models import ForensicReport, FraudReport, ModerationAction, User
from app.database.session import get_db

router = APIRouter(prefix="/api/v1/fraud-reports", tags=["Fraud Reports"])

REPORT_CATEGORIES = {
    "FAKE_JOB_OFFER": "Fake job offer",
    "PAYMENT_DEMAND": "Payment / deposit demand",
    "RECRUITER_IMPERSONATION": "Recruiter impersonation",
    "COMPANY_IMPERSONATION": "Company impersonation",
    "SUSPICIOUS_DOMAIN": "Suspicious company domain",
    "MANIPULATED_DOCUMENT": "Manipulated document",
    "OTHER": "Other recruitment fraud",
    # Categories kept from the first version of the schema.
    "FAKE_RECRUITER": "Fake recruiter",
    "FRAUDULENT_CONSULTANCY": "Fraudulent consultancy",
    "FORGED_OFFER_DOCUMENT": "Forged offer document",
    "SUSPICIOUS_COMMUNICATION": "Suspicious communication",
}
TARGET_TYPES = {
    "RECRUITER": "Recruiter (person)",
    "COMPANY": "Company",
    "CONSULTANCY": "Consultancy",
    "DOMAIN": "Domain / website",
    "EMAIL": "Email address",
    "PHONE": "Phone number",
    "OFFER_DOCUMENT": "Offer document",
    "OTHER": "Other",
}
MAX_EVIDENCE_FILES = 5
EVIDENCE_MEDIA_TYPES = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".txt": "text/plain; charset=utf-8",
    ".eml": "text/plain; charset=utf-8",
}
# The reporter may add evidence while the report is still open.
OPEN_STATUSES = {"SUBMITTED", "UNDER_REVIEW", "NEEDS_MORE_INFORMATION", "RESPONSE_REQUESTED", "APPEALED"}
APPEALABLE_STATUSES = {"REJECTED"}


class CreateFraudReportRequest(BaseModel):
    target_type: str = Field(default="RECRUITER", max_length=64)
    target_identifier: str = Field(min_length=2, max_length=250)
    report_category: str = Field(max_length=64)
    description: str = Field(min_length=10, max_length=4000)
    forensic_report_id: Optional[str] = Field(default=None, max_length=36)


class AppealRequest(BaseModel):
    reason: str = Field(min_length=10, max_length=2000)


def serialize_evidence(report: FraudReport) -> list[dict]:
    """Evidence listing without internal storage keys."""
    return [
        {
            "index": idx,
            "filename": ref.get("filename"),
            "size_bytes": ref.get("size_bytes"),
            "uploaded_by": ref.get("uploaded_by"),
            "uploaded_at": ref.get("uploaded_at"),
        }
        for idx, ref in enumerate(report.evidence_references or [])
    ]


def serialize_action(db: Session, action: ModerationAction, *, for_moderator: bool) -> dict:
    data = {
        "id": action.id,
        "action_type": action.action_type,
        "decision_reason": action.decision_reason,
        "created_at": action.created_at,
    }
    if for_moderator:
        moderator = db.query(User).filter(User.id == action.moderator_id).first()
        data["moderator_email"] = moderator.email if moderator else None
        data["evidence_summary"] = action.evidence_summary
    return data


def serialize_fraud_report(report: FraudReport) -> dict:
    return {
        "id": report.id,
        "reporter_id": report.reporter_id,
        "target_type": report.target_type,
        "target_identifier": report.target_identifier,
        "report_category": report.report_category,
        "description": report.description,
        "evidence": serialize_evidence(report),
        "forensic_report_id": report.forensic_report_id,
        "report_status": report.report_status,
        "can_appeal": report.report_status in APPEALABLE_STATUSES,
        "can_add_evidence": report.report_status in OPEN_STATUSES,
        "created_at": report.created_at,
        "updated_at": report.updated_at,
    }


def _get_report_for(db: Session, report_id: str, user: User, *, allow_moderator: bool) -> FraudReport:
    report = db.query(FraudReport).filter(FraudReport.id == report_id).first()
    is_moderator = allow_moderator and user.role == "MODERATOR"
    if not report or (report.reporter_id != user.id and not is_moderator):
        # 404 rather than 403 so report IDs cannot be probed.
        raise HTTPException(status_code=404, detail="Fraud report not found")
    return report


@router.get("/options")
def get_report_options(current_user: User = Depends(get_current_user)):
    return {
        "categories": [{"key": k, "label": v} for k, v in list(REPORT_CATEGORIES.items())[:7]],
        "target_types": [{"key": k, "label": v} for k, v in TARGET_TYPES.items()],
        "max_evidence_files": MAX_EVIDENCE_FILES,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def submit_fraud_report(
    payload: CreateFraudReportRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    enforce_rate_limit("fraud-report", current_user.id, limit=10, window_seconds=3600)
    category = payload.report_category.upper().strip()
    if category not in REPORT_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"Invalid report_category. Allowed: {', '.join(REPORT_CATEGORIES)}")
    target_type = payload.target_type.upper().strip()
    if target_type not in TARGET_TYPES:
        raise HTTPException(status_code=400, detail=f"Invalid target_type. Allowed: {', '.join(TARGET_TYPES)}")

    if payload.forensic_report_id:
        linked = db.query(ForensicReport).filter(ForensicReport.id == payload.forensic_report_id).first()
        if not linked or linked.uploaded_by != current_user.id:
            raise HTTPException(status_code=400, detail="You can only attach a verification report you created")

    report = FraudReport(
        reporter_id=current_user.id,
        target_type=target_type,
        target_identifier=payload.target_identifier.strip(),
        report_category=category,
        description=payload.description.strip(),
        evidence_references=[],
        forensic_report_id=payload.forensic_report_id,
        # A report is only an allegation. Nothing is restricted or listed until a moderator decides.
        report_status="SUBMITTED",
    )
    db.add(report)
    db.flush()

    record_audit_event(
        db,
        action="FRAUD_REPORT_SUBMITTED",
        resource_type="fraud_report",
        resource_id=report.id,
        actor_id=current_user.id,
        event_metadata={"category": category, "target_type": target_type},
    )
    db.commit()
    db.refresh(report)
    return serialize_fraud_report(report)


@router.get("")
def list_my_fraud_reports(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    reports = (
        db.query(FraudReport)
        .filter(FraudReport.reporter_id == current_user.id)
        .order_by(desc(FraudReport.created_at))
        .all()
    )
    return [serialize_fraud_report(r) for r in reports]


@router.get("/{report_id}")
def get_fraud_report(
    report_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report = _get_report_for(db, report_id, current_user, allow_moderator=True)
    is_moderator = current_user.role == "MODERATOR"
    actions = (
        db.query(ModerationAction)
        .filter(ModerationAction.report_id == report.id)
        .order_by(desc(ModerationAction.created_at))
        .all()
    )
    # Internal moderator notes are not shown to the reporter.
    visible = [a for a in actions if is_moderator or a.action_type != "NOTE"]
    return {
        "report": serialize_fraud_report(report),
        "moderation_actions": [serialize_action(db, a, for_moderator=is_moderator) for a in visible],
    }


@router.post("/{report_id}/evidence")
async def attach_evidence(
    report_id: str,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report = _get_report_for(db, report_id, current_user, allow_moderator=False)
    if report.report_status not in OPEN_STATUSES:
        raise HTTPException(status_code=409, detail="Evidence can no longer be added to this report")
    refs = list(report.evidence_references or [])
    if len(refs) >= MAX_EVIDENCE_FILES:
        raise HTTPException(status_code=400, detail=f"A report can hold at most {MAX_EVIDENCE_FILES} evidence files")

    content = await read_upload_limited(file)
    filename = safe_display_filename(file.filename, "evidence")
    ext = validate_evidence_upload(content, filename)
    storage_key = save_private_document(content, ext=ext)

    refs.append(
        {
            "filename": filename,
            "storage_key": storage_key,
            "size_bytes": len(content),
            "uploaded_by": current_user.id,
            "uploaded_at": datetime.now(timezone.utc).isoformat(),
        }
    )
    report.evidence_references = refs
    if report.report_status in {"NEEDS_MORE_INFORMATION", "RESPONSE_REQUESTED"}:
        report.report_status = "UNDER_REVIEW"

    record_audit_event(
        db,
        action="FRAUD_REPORT_EVIDENCE_ATTACHED",
        resource_type="fraud_report",
        resource_id=report.id,
        actor_id=current_user.id,
        event_metadata={"filename": filename, "size_bytes": len(content)},
    )
    db.commit()
    db.refresh(report)
    return serialize_fraud_report(report)


@router.get("/{report_id}/evidence/{index}")
def download_evidence(
    report_id: str,
    index: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Evidence is private: only the reporter and moderators can open it."""
    report = _get_report_for(db, report_id, current_user, allow_moderator=True)
    refs = list(report.evidence_references or [])
    if index < 0 or index >= len(refs):
        raise HTTPException(status_code=404, detail="Evidence file not found")
    ref = refs[index]
    content = read_private_document(ref["storage_key"])
    ext = "." + ref["storage_key"].rsplit(".", 1)[-1].lower()

    if current_user.role == "MODERATOR":
        record_audit_event(
            db,
            action="FRAUD_REPORT_EVIDENCE_VIEWED",
            resource_type="fraud_report",
            resource_id=report.id,
            actor_id=current_user.id,
            event_metadata={"index": index},
        )
        db.commit()

    safe_name = "".join(ch if ch.isalnum() or ch in "._-" else "_" for ch in (ref.get("filename") or "evidence"))
    return Response(
        content=content,
        media_type=EVIDENCE_MEDIA_TYPES.get(ext, "application/octet-stream"),
        headers={
            # Always a download: evidence is untrusted content and must never render inline.
            "Content-Disposition": f'attachment; filename="{safe_name}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post("/{report_id}/appeal")
def submit_appeal(
    report_id: str,
    payload: AppealRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """The reporter can ask for a rejected report to be looked at again."""
    report = _get_report_for(db, report_id, current_user, allow_moderator=False)
    if report.report_status not in APPEALABLE_STATUSES:
        raise HTTPException(status_code=409, detail="Only rejected reports can be appealed")

    report.report_status = "APPEALED"
    record_audit_event(
        db,
        action="FRAUD_REPORT_APPEALED",
        resource_type="fraud_report",
        resource_id=report.id,
        actor_id=current_user.id,
        event_metadata={"reason": payload.reason.strip()},
    )
    db.commit()
    db.refresh(report)
    return serialize_fraud_report(report)


@router.get("/registry/check")
def check_confirmed_restricted_registry(
    q: str = Query(min_length=2, max_length=200),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Allow authenticated candidates and HR to check if a recruiter/domain/entity
    has been CONFIRMED in the human-reviewed Restricted Registry.
    Never exposes unverified or pending reports.
    """
    from app.database.models import BlacklistEntry

    term = q.strip()
    entries = (
        db.query(BlacklistEntry)
        .filter(
            BlacklistEntry.verification_status == "CONFIRMED_RESTRICTED",
            BlacklistEntry.display_identifier.ilike(f"%{term}%"),
        )
        .order_by(desc(BlacklistEntry.listed_at))
        .limit(20)
        .all()
    )
    return [
        {
            "id": e.id,
            "entity_type": e.entity_type,
            "display_identifier": e.display_identifier,
            "incident_count": e.incident_count,
            "evidence_summary": e.evidence_summary,
            "verification_status": e.verification_status,
            "listed_at": e.listed_at,
        }
        for e in entries
    ]
