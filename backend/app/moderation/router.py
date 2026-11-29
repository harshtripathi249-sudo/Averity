import hashlib
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import desc, or_
from sqlalchemy.orm import Session

from app.audit.service import record_audit_event, serialize_audit_entries, verify_audit_chain
from app.auth.security import get_current_user, require_roles
from app.database.models import (
    AuditLog,
    BlacklistEntry,
    ForensicReport,
    FraudReport,
    ModerationAction,
    Notification,
    User,
)
from app.database.session import get_db
from app.fraud_reports.router import serialize_action, serialize_fraud_report
from app.organizations.service import get_active_membership

router = APIRouter(tags=["Moderation & Audit"])

FINAL_DECISIONS = {"CONFIRMED", "REJECTED", "RESOLVED"}
DECISIONS = FINAL_DECISIONS | {"UNDER_REVIEW"}


class ModerationDecisionRequest(BaseModel):
    decision: str
    decision_reason: str = Field(min_length=10, max_length=2000)
    evidence_summary: Optional[str] = Field(default=None, max_length=2000)
    add_to_restricted_registry: bool = False


class RequestEvidencePayload(BaseModel):
    message: str = Field(min_length=10, max_length=1000)
    target_status: str = "NEEDS_MORE_INFORMATION"


class ModeratorNotePayload(BaseModel):
    note: str = Field(min_length=3, max_length=2000)


def _serialize_for_moderator(db: Session, report: FraudReport) -> dict:
    data = serialize_fraud_report(report)
    reporter = db.query(User).filter(User.id == report.reporter_id).first()
    forensic = (
        db.query(ForensicReport).filter(ForensicReport.id == report.forensic_report_id).first()
        if report.forensic_report_id
        else None
    )
    data.update(
        {
            "reporter_email": reporter.email if reporter else "",
            "reporter_role": reporter.role if reporter else "",
            "forensic_verdict": forensic.verdict if forensic else None,
            "forensic_hash": forensic.uploaded_file_hash if forensic else None,
        }
    )
    return data


def _get_report(db: Session, report_id: str) -> FraudReport:
    report = db.query(FraudReport).filter(FraudReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Fraud report not found")
    return report


def _add_action(db: Session, report: FraudReport, moderator: User, action_type: str, reason: str,
                evidence_summary: Optional[str] = None) -> ModerationAction:
    action = ModerationAction(
        report_id=report.id,
        moderator_id=moderator.id,
        action_type=action_type,
        decision_reason=reason,
        evidence_summary=evidence_summary,
    )
    db.add(action)
    db.flush()
    return action


@router.get("/api/v1/admin/reports")
def list_moderation_reports(
    status_filter: Optional[str] = Query(default=None, alias="status", max_length=32),
    current_user: User = Depends(require_roles("MODERATOR")),
    db: Session = Depends(get_db),
):
    q = db.query(FraudReport)
    if status_filter:
        q = q.filter(FraudReport.report_status == status_filter.upper())
    return [_serialize_for_moderator(db, r) for r in q.order_by(desc(FraudReport.created_at)).all()]


@router.get("/api/v1/admin/reports/{report_id}")
def get_moderation_report_detail(
    report_id: str,
    current_user: User = Depends(require_roles("MODERATOR")),
    db: Session = Depends(get_db),
):
    report = _get_report(db, report_id)
    actions = (
        db.query(ModerationAction)
        .filter(ModerationAction.report_id == report.id)
        .order_by(desc(ModerationAction.created_at))
        .all()
    )
    forensic = (
        db.query(ForensicReport).filter(ForensicReport.id == report.forensic_report_id).first()
        if report.forensic_report_id
        else None
    )
    return {
        "report": _serialize_for_moderator(db, report),
        "actions": [serialize_action(db, a, for_moderator=True) for a in actions],
        # Only the verification report the reporter chose to attach, and only its findings.
        "forensic_report": {
            "id": forensic.id,
            "uploaded_filename": forensic.uploaded_filename,
            "uploaded_file_hash": forensic.uploaded_file_hash,
            "verdict": forensic.verdict,
            "signature_valid": forensic.signature_valid,
            "hash_match": forensic.hash_match,
            "indicator_score": forensic.indicator_score,
            "risk_indicators": forensic.risk_indicators,
            "explanation": forensic.explanation,
            "created_at": forensic.created_at,
        }
        if forensic
        else None,
    }


@router.post("/api/v1/admin/reports/{report_id}/decision")
def make_moderation_decision(
    report_id: str,
    payload: ModerationDecisionRequest,
    current_user: User = Depends(require_roles("MODERATOR")),
    db: Session = Depends(get_db),
):
    report = _get_report(db, report_id)

    decision = payload.decision.upper()
    if decision not in DECISIONS:
        raise HTTPException(status_code=400, detail="Decision must be UNDER_REVIEW, CONFIRMED, REJECTED or RESOLVED")
    if report.report_status in FINAL_DECISIONS:
        raise HTTPException(
            status_code=409,
            detail=f"Report is already {report.report_status}. A decided report changes only through an appeal.",
        )
    if payload.add_to_restricted_registry and decision != "CONFIRMED":
        raise HTTPException(status_code=400, detail="Only a CONFIRMED report can add a restricted-registry entry")
    if payload.add_to_restricted_registry and not (payload.evidence_summary or "").strip():
        raise HTTPException(
            status_code=400,
            detail="An evidence summary is required to add an entry to the restricted registry",
        )

    previous_status = report.report_status
    report.report_status = decision
    action = _add_action(
        db, report, current_user, f"DECISION_{decision}", payload.decision_reason.strip(),
        (payload.evidence_summary or "").strip() or None,
    )

    # The restricted registry is an internal moderator reference, never a public blacklist.
    # An entry exists only because a named moderator explicitly asked for it with written evidence;
    # no report, score or verdict ever creates one automatically.
    registry_updated = False
    if decision == "CONFIRMED" and payload.add_to_restricted_registry:
        registry_updated = True
        id_hash = hashlib.sha256(report.target_identifier.lower().strip().encode("utf-8")).hexdigest()
        entry = db.query(BlacklistEntry).filter(BlacklistEntry.entity_identifier_hash == id_hash).first()
        if entry:
            entry.incident_count += 1
            entry.evidence_summary = payload.evidence_summary.strip()
            entry.verification_status = "CONFIRMED_RESTRICTED"
        else:
            db.add(
                BlacklistEntry(
                    entity_type=report.target_type,
                    entity_identifier_hash=id_hash,
                    display_identifier=report.target_identifier,
                    incident_count=1,
                    evidence_summary=payload.evidence_summary.strip(),
                    verification_status="CONFIRMED_RESTRICTED",
                )
            )

    db.add(
        Notification(
            user_id=report.reporter_id,
            notification_type="MODERATION_DECISION",
            title=f"Fraud report {decision.replace('_', ' ').lower()}",
            message=f"Your report about {report.target_identifier} is now {decision}: {payload.decision_reason.strip()}",
        )
    )
    record_audit_event(
        db,
        action="MODERATOR_DECISION",
        resource_type="fraud_report",
        resource_id=report.id,
        actor_id=current_user.id,
        event_metadata={
            "decision": decision,
            "previous_status": previous_status,
            "restricted_registry_updated": registry_updated,
        },
    )
    db.commit()
    db.refresh(report)
    return {
        "report": _serialize_for_moderator(db, report),
        "action": serialize_action(db, action, for_moderator=True),
    }


@router.post("/api/v1/admin/reports/{report_id}/request-evidence")
def request_more_evidence(
    report_id: str,
    payload: RequestEvidencePayload,
    current_user: User = Depends(require_roles("MODERATOR")),
    db: Session = Depends(get_db),
):
    report = _get_report(db, report_id)
    target_status = payload.target_status.upper()
    if target_status not in {"NEEDS_MORE_INFORMATION", "RESPONSE_REQUESTED"}:
        raise HTTPException(status_code=400, detail="Invalid target status")
    if report.report_status in FINAL_DECISIONS:
        raise HTTPException(status_code=409, detail=f"Report is already {report.report_status}")

    report.report_status = target_status
    action = _add_action(db, report, current_user, "REQUEST_EVIDENCE", payload.message.strip())
    db.add(
        Notification(
            user_id=report.reporter_id,
            notification_type="EVIDENCE_REQUESTED",
            title="More evidence requested for your fraud report",
            message=payload.message.strip(),
        )
    )
    record_audit_event(
        db,
        action="MODERATOR_REQUESTED_EVIDENCE",
        resource_type="fraud_report",
        resource_id=report.id,
        actor_id=current_user.id,
        event_metadata={"target_status": target_status},
    )
    db.commit()
    db.refresh(report)
    return {
        "report": _serialize_for_moderator(db, report),
        "action": serialize_action(db, action, for_moderator=True),
    }


@router.post("/api/v1/admin/reports/{report_id}/notes", status_code=201)
def add_moderator_note(
    report_id: str,
    payload: ModeratorNotePayload,
    current_user: User = Depends(require_roles("MODERATOR")),
    db: Session = Depends(get_db),
):
    """Internal note. Visible to moderators only and does not change the report status."""
    report = _get_report(db, report_id)
    action = _add_action(db, report, current_user, "NOTE", payload.note.strip())
    record_audit_event(
        db,
        action="MODERATOR_NOTE_ADDED",
        resource_type="fraud_report",
        resource_id=report.id,
        actor_id=current_user.id,
    )
    db.commit()
    return serialize_action(db, action, for_moderator=True)


@router.get("/api/v1/admin/restricted-registry")
def list_restricted_registry(
    q: Optional[str] = Query(default=None, max_length=100),
    current_user: User = Depends(require_roles("MODERATOR")),
    db: Session = Depends(get_db),
):
    query = db.query(BlacklistEntry)
    if q and q.strip():
        query = query.filter(BlacklistEntry.display_identifier.ilike(f"%{q.strip()}%"))
    return [
        {
            "id": e.id,
            "entity_type": e.entity_type,
            "entity_identifier_hash": e.entity_identifier_hash,
            "display_identifier": e.display_identifier,
            "incident_count": e.incident_count,
            "evidence_summary": e.evidence_summary,
            "verification_status": e.verification_status,
            "listed_at": e.listed_at,
        }
        for e in query.order_by(desc(BlacklistEntry.listed_at)).all()
    ]


@router.get("/api/v1/admin/audit-logs/verify")
def verify_audit_log_chain(
    current_user: User = Depends(require_roles("MODERATOR")),
    db: Session = Depends(get_db),
):
    result = verify_audit_chain(db)
    result["verified_at"] = datetime.now(timezone.utc)
    return result


@router.get("/api/v1/audit/logs")
def get_scoped_audit_logs(
    limit: int = Query(default=50, ge=1, le=200),
    action: Optional[str] = Query(default=None, max_length=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Read-only. There is no API that updates or deletes audit events.

    Moderators see every event, organization members see their organization's events and their
    own, everyone else sees only events they performed.
    """
    query = db.query(AuditLog)
    if current_user.role != "MODERATOR":
        membership = get_active_membership(db, current_user)
        if membership and membership.member_role == "ADMIN":
            query = query.filter(
                or_(AuditLog.organization_id == membership.organization_id, AuditLog.actor_id == current_user.id)
            )
        else:
            query = query.filter(AuditLog.actor_id == current_user.id)
    if action:
        query = query.filter(AuditLog.action == action.upper())
    entries = query.order_by(desc(AuditLog.timestamp), desc(AuditLog.id)).limit(limit).all()
    return serialize_audit_entries(db, entries)


@router.get("/api/v1/notifications")
def list_notifications(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Notification)
        .filter(Notification.user_id == current_user.id)
        .order_by(desc(Notification.created_at))
        .limit(30)
        .all()
    )
    return [
        {
            "id": n.id,
            "notification_type": n.notification_type,
            "title": n.title,
            "message": n.message,
            "read_at": n.read_at,
            "created_at": n.created_at,
        }
        for n in rows
    ]


@router.post("/api/v1/notifications/read-all")
def mark_notifications_read(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    updated = (
        db.query(Notification)
        .filter(Notification.user_id == current_user.id, Notification.read_at.is_(None))
        .update({Notification.read_at: now}, synchronize_session=False)
    )
    db.commit()
    return {"marked_read": updated}
