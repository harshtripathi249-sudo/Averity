"""Role-aware dashboard figures. Every number is counted from persisted rows at request time."""
from collections import Counter
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import desc, func, or_
from sqlalchemy.orm import Session

from app.audit.service import serialize_audit_entries
from app.auth.security import get_current_user
from app.database.models import (
    AuditLog,
    BlacklistEntry,
    ConsentRequest,
    ConsentToken,
    ForensicReport,
    FraudReport,
    Offer,
    Organization,
    OrganizationMember,
    User,
)
from app.database.session import get_db
from app.organizations.service import get_active_membership
from app.verification.service import evaluate_offer_record

router = APIRouter(prefix="/api/v1/dashboard", tags=["Dashboard"])

OPEN_REPORT_STATUSES = ["SUBMITTED", "UNDER_REVIEW", "NEEDS_MORE_INFORMATION", "RESPONSE_REQUESTED", "APPEALED"]


def _offer_stats(db: Session, offers: list[Offer]) -> dict:
    verdicts = Counter(evaluate_offer_record(db, o).status for o in offers)
    lifecycle = Counter(o.offer_status for o in offers)
    return {
        "total": len(offers),
        "verified": verdicts.get("VERIFIED", 0),
        "revoked": verdicts.get("REVOKED", 0),
        "expired": verdicts.get("EXPIRED", 0),
        "unverified": verdicts.get("UNVERIFIED", 0),
        "accepted": lifecycle.get("ACCEPTED", 0),
        "declined": lifecycle.get("DECLINED", 0),
    }


def _active_share_filter(now: datetime):
    return (
        ConsentToken.revoked_at.is_(None),
        ConsentToken.expires_at > now,
        ConsentToken.successful_views < ConsentToken.max_views,
    )


def _verification_counts(db: Session, user_id: str | None) -> dict:
    query = db.query(ForensicReport.verdict, func.count(ForensicReport.id))
    if user_id:
        query = query.filter(ForensicReport.uploaded_by == user_id)
    counts = dict(query.group_by(ForensicReport.verdict).all())
    return {
        "total": sum(counts.values()),
        "verified": counts.get("VERIFIED", 0),
        "tampered": counts.get("TAMPERED", 0),
        "suspicious": counts.get("SUSPICIOUS", 0),
        "unverified": counts.get("UNVERIFIED", 0),
        "revoked_or_expired": counts.get("REVOKED", 0) + counts.get("EXPIRED", 0),
    }


def _recent_activity(db: Session, *filters) -> list[dict]:
    query = db.query(AuditLog)
    if filters:
        query = query.filter(*filters)
    entries = query.order_by(desc(AuditLog.timestamp), desc(AuditLog.id)).limit(8).all()
    return [
        {k: e[k] for k in ("id", "action", "resource_type", "actor_email", "timestamp")}
        for e in serialize_audit_entries(db, entries)
    ]


@router.get("/summary")
def get_dashboard_summary(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    my_open_reports = (
        db.query(FraudReport)
        .filter(FraudReport.reporter_id == current_user.id, FraudReport.report_status.in_(OPEN_REPORT_STATUSES))
        .count()
    )

    if current_user.role == "MODERATOR":
        report_counts = dict(
            db.query(FraudReport.report_status, func.count(FraudReport.id)).group_by(FraudReport.report_status).all()
        )
        return {
            "role": "MODERATOR",
            "generated_at": now,
            "fraud_reports": {
                "pending": report_counts.get("SUBMITTED", 0),
                "under_review": report_counts.get("UNDER_REVIEW", 0),
                "awaiting_reporter": report_counts.get("NEEDS_MORE_INFORMATION", 0)
                + report_counts.get("RESPONSE_REQUESTED", 0),
                "appealed": report_counts.get("APPEALED", 0),
                "confirmed": report_counts.get("CONFIRMED", 0),
                "rejected": report_counts.get("REJECTED", 0),
                "total": sum(report_counts.values()),
            },
            "organizations": {
                "pending_verification": db.query(Organization)
                .filter(Organization.verification_status == "PENDING")
                .count(),
                "verified": db.query(Organization).filter(Organization.verification_status == "VERIFIED").count(),
            },
            "restricted_registry_entries": db.query(BlacklistEntry).count(),
            # Platform-wide verdict totals only; moderators have no access to offer contents.
            "verifications": _verification_counts(db, None),
            "recent_activity": _recent_activity(db),
        }

    if current_user.role == "CANDIDATE":
        offers = (
            db.query(Offer)
            .filter(or_(Offer.candidate_id == current_user.id, Offer.candidate_email == current_user.email))
            .all()
        )
        return {
            "role": "CANDIDATE",
            "generated_at": now,
            "offers": _offer_stats(db, offers),
            "verifications": _verification_counts(db, current_user.id),
            "consent": {
                "active_shares": db.query(ConsentToken)
                .filter(ConsentToken.candidate_id == current_user.id, *_active_share_filter(now))
                .count(),
                "total_shares": db.query(ConsentToken).filter(ConsentToken.candidate_id == current_user.id).count(),
                "pending_requests": db.query(ConsentRequest)
                .filter(
                    or_(
                        ConsentRequest.candidate_id == current_user.id,
                        ConsentRequest.candidate_email == current_user.email,
                    ),
                    ConsentRequest.request_status == "PENDING",
                    ConsentRequest.expires_at > now,
                )
                .count(),
            },
            "fraud_reports": {"open": my_open_reports},
            "recent_activity": _recent_activity(db, AuditLog.actor_id == current_user.id),
        }

    # HR / COMPANY_ADMIN
    membership = get_active_membership(db, current_user)
    org = (
        db.query(Organization).filter(Organization.id == membership.organization_id).first() if membership else None
    )
    offers = db.query(Offer).filter(Offer.organization_id == org.id).all() if org else []
    activity_filter = (
        or_(AuditLog.organization_id == org.id, AuditLog.actor_id == current_user.id)
        if org and membership.member_role == "ADMIN"
        else AuditLog.actor_id == current_user.id
    )
    return {
        "role": current_user.role,
        "generated_at": now,
        "organization": {
            "id": org.id,
            "name": org.name,
            "verification_status": org.verification_status,
            "active_members": db.query(OrganizationMember)
            .filter(OrganizationMember.organization_id == org.id, OrganizationMember.membership_status == "ACTIVE")
            .count(),
        }
        if org
        else None,
        "offers": _offer_stats(db, offers),
        "verifications": _verification_counts(db, current_user.id),
        "consent": {
            "active_shares": db.query(ConsentToken)
            .filter(ConsentToken.recipient_email == current_user.email.lower(), *_active_share_filter(now))
            .count(),
            "total_shares": db.query(ConsentToken)
            .filter(ConsentToken.recipient_email == current_user.email.lower())
            .count(),
            "pending_requests": db.query(ConsentRequest)
            .filter(
                ConsentRequest.requester_id == current_user.id,
                ConsentRequest.request_status == "PENDING",
                ConsentRequest.expires_at > now,
            )
            .count(),
        },
        "fraud_reports": {"open": my_open_reports},
        "recent_activity": _recent_activity(db, activity_filter),
    }


@router.get("/transparency")
def get_transparency_dashboard(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Aggregated, anonymized transparency metrics by verified organization and role.
    Exposes zero candidate PII or individual confidential offer records.
    """
    verified_orgs = db.query(Organization).filter(Organization.verification_status == "VERIFIED").all()
    org_map = {o.id: o.name for o in verified_orgs}

    signed_offers = (
        db.query(Offer)
        .filter(
            Offer.organization_id.in_(list(org_map.keys())) if org_map else False,
            Offer.signature.isnot(None),
            Offer.offer_status != "REVOKED",
        )
        .all()
    )

    groups: dict[tuple[str, str], list[float]] = {}
    for o in signed_offers:
        if evaluate_offer_record(db, o).status == "VERIFIED":
            key = (org_map.get(o.organization_id or "", "Verified Issuer"), o.role_title)
            groups.setdefault(key, []).append(float(o.fixed_ctc))

    benchmarks = [
        {
            "organization_name": org_name,
            "role_title": role_title,
            "verified_offer_count": len(ctcs),
            "avg_fixed_ctc": round(sum(ctcs) / len(ctcs), 2),
            "min_fixed_ctc": min(ctcs),
            "max_fixed_ctc": max(ctcs),
            "currency": "INR",
        }
        for (org_name, role_title), ctcs in sorted(groups.items(), key=lambda item: -len(item[1]))
    ]

    return {
        "benchmarks": benchmarks,
        "verdict_trends": _verification_counts(db, None),
        "verified_organizations_count": len(verified_orgs),
    }


@router.get("/compare-offers")
def compare_candidate_offers(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Side-by-side compensation comparison for the authenticated candidate's own offers."""
    if current_user.role != "CANDIDATE":
        return []
    offers = (
        db.query(Offer)
        .filter(
            or_(
                Offer.candidate_id == current_user.id,
                func.lower(Offer.candidate_email) == current_user.email.lower().strip(),
            )
        )
        .order_by(desc(Offer.fixed_ctc))
        .all()
    )
    rows = []
    for o in offers:
        org = db.query(Organization).filter(Organization.id == o.organization_id).first() if o.organization_id else None
        fixed = float(o.fixed_ctc or 0)
        variable = float(o.variable_ctc or 0)
        bonus = float(o.bonus or 0)
        reg = evaluate_offer_record(db, o)
        rows.append(
            {
                "id": o.id,
                "offer_reference": o.offer_reference,
                "organization_name": org.name if org else "Unregistered Upload",
                "role_title": o.role_title,
                "location": o.location or "India",
                "fixed_ctc": fixed,
                "variable_ctc": variable,
                "bonus": bonus,
                "total_ctc": fixed + variable + bonus,
                "esop_details": o.esop_details,
                "joining_date": o.joining_date.isoformat() if o.joining_date else None,
                "offer_status": o.offer_status,
                "verification_verdict": reg.status,
                "currency": o.currency,
            }
        )
    return rows
